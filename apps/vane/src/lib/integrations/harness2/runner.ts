import SessionManager from '@/lib/session';
import { SearchAgentInput } from '@/lib/agents/search/types';
import { Chunk, ResearchBlock, TextBlock } from '@/lib/types';
import db from '@/lib/db';
import { messages } from '@/lib/db/schema';
import { and, eq, gt } from 'drizzle-orm';
import {
  getHarness2Settings,
  resolveModelConfigForHarness2,
} from './config';
import { getHarness2AuthHeaders } from './auth';
import { upsertTrajectoryLink } from './trajectories';
import type {
  HarnessExecuteRequest,
  HarnessStreamEvent,
  VaneCitation,
} from './contracts';

function toChunks(citations: VaneCitation[]): Chunk[] {
  return citations.map((c) => ({
    content: c.content,
    metadata: {
      title: c.title,
      url: c.url,
      sourceType: c.sourceType,
      score: c.score ?? undefined,
    },
  }));
}

export async function runHarness2Agent(
  session: SessionManager,
  input: SearchAgentInput,
  options?: {
    emitSessionBlocks?: boolean;
    persistToDb?: boolean;
  },
): Promise<void> {
  const emitBlocks = options?.emitSessionBlocks ?? true;
  const persistToDb = options?.persistToDb ?? true;
  const settings = getHarness2Settings();

  if (persistToDb) {
    const exists = await db.query.messages.findFirst({
      where: and(
        eq(messages.chatId, input.chatId),
        eq(messages.messageId, input.messageId),
      ),
    });

    if (!exists) {
      await db.insert(messages).values({
        chatId: input.chatId,
        messageId: input.messageId,
        backendId: session.id,
        query: input.followUp,
        createdAt: new Date().toISOString(),
        status: 'answering',
        responseBlocks: [],
      });
    } else {
      await db
        .delete(messages)
        .where(
          and(eq(messages.chatId, input.chatId), gt(messages.id, exists.id)),
        )
        .execute();
      await db
        .update(messages)
        .set({
          status: 'answering',
          backendId: session.id,
          responseBlocks: [],
        })
        .where(
          and(
            eq(messages.chatId, input.chatId),
            eq(messages.messageId, input.messageId),
          ),
        )
        .execute();
    }
  }

  const modelRef = input.config.harness2Models;
  if (!modelRef) {
    throw new Error('Missing model provider references for Harness2 execution');
  }

  const modelConfig = resolveModelConfigForHarness2(modelRef);
  const executeReq: HarnessExecuteRequest = {
    chatId: input.chatId,
    messageId: input.messageId,
    query: input.followUp,
    history: input.chatHistory.map((m) => ({
      role: m.role,
      content: m.content,
    })),
    sources: input.config.sources,
    fileIds: input.config.fileIds,
    recursionMode: settings.recursionMode,
    k: settings.k,
    enableWebSearch:
      settings.enableWebSearch && input.config.sources.length > 0,
    systemInstructions:
      input.config.systemInstructions &&
      input.config.systemInstructions !== 'None'
        ? input.config.systemInstructions
        : null,
    modelConfig,
    vaneCallbackUrl: settings.vaneInternalUrl,
  };

  const researchBlockId = crypto.randomUUID();
  const researchBlock: ResearchBlock = {
    id: researchBlockId,
    type: 'research',
    data: { subSteps: [] },
  };
  if (emitBlocks) {
    session.emitBlock(researchBlock);
  }

  let responseBlockId = '';
  let latestRunId = '';
  let latestCitations: Chunk[] = [];
  let researchCompleted = false;

  const pushSubStep = (subStep: ResearchBlock['data']['subSteps'][number]) => {
    if (!emitBlocks) return;
    researchBlock.data.subSteps.push(subStep);
    session.updateBlock(researchBlockId, [
      {
        op: 'replace',
        path: '/data/subSteps',
        value: researchBlock.data.subSteps,
      },
    ]);
  };

  const res = await fetch(`${settings.harness2Url}/v1/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getHarness2AuthHeaders(),
    },
    body: JSON.stringify(executeReq),
  });

  if (!res.ok || !res.body) {
    const errText = await res.text().catch(() => res.statusText);
    session.emit('error', {
      data: `Harness2 bridge error (${res.status}): ${errText}`,
    });
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const handleEvent = async (ev: HarnessStreamEvent) => {
    if (ev.runId && !latestRunId) {
      latestRunId = ev.runId;
      if (persistToDb) {
        await upsertTrajectoryLink({
          runId: ev.runId,
          chatId: input.chatId,
          messageId: input.messageId,
          recursionMode: settings.recursionMode,
          k: settings.k,
          status: 'running',
        });
      }
    }

    if (
      ev.type === 'phase' ||
      ev.type === 'reasoning' ||
      ev.type === 'candidate' ||
      ev.type === 'selection'
    ) {
      if (ev.content) {
        pushSubStep({
          id: crypto.randomUUID(),
          type: 'reasoning',
          reasoning: ev.content,
        });
      }
    } else if (ev.type === 'tool_call') {
      const queries = Array.isArray(ev.toolArgs?.queries)
        ? (ev.toolArgs?.queries as string[])
        : [ev.content || ev.toolName || 'search'];
      pushSubStep({
        id: crypto.randomUUID(),
        type: 'searching',
        searching: queries,
      });
    } else if (ev.type === 'tool_result') {
      const chunks = toChunks(ev.citations || []);
      if (chunks.length > 0) {
        pushSubStep({
          id: crypto.randomUUID(),
          type: 'search_results',
          reading: chunks,
        });
      } else if (ev.content) {
        pushSubStep({
          id: crypto.randomUUID(),
          type: 'reasoning',
          reasoning: ev.content,
        });
      }
    } else if (ev.type === 'sources') {
      latestCitations = toChunks(ev.citations || []);
      if (emitBlocks) {
        session.emitBlock({
          id: crypto.randomUUID(),
          type: 'source',
          data: latestCitations,
        });
      } else {
        session.emit('data', {
          type: 'searchResults',
          data: latestCitations,
        });
      }
    } else if (ev.type === 'text') {
      if (!researchCompleted) {
        researchCompleted = true;
        session.emit('data', { type: 'researchComplete' });
      }
      const chunkText = ev.content ?? '';
      if (emitBlocks) {
        if (!responseBlockId) {
          const textBlock: TextBlock = {
            id: crypto.randomUUID(),
            type: 'text',
            data: chunkText,
          };
          session.emitBlock(textBlock);
          responseBlockId = textBlock.id;
        } else {
          const existing = session.getBlock(responseBlockId) as TextBlock | undefined;
          if (existing) {
            existing.data += chunkText;
            session.updateBlock(responseBlockId, [
              { op: 'replace', path: '/data', value: existing.data },
            ]);
          }
        }
      } else {
        session.emit('data', {
          type: 'response',
          data: chunkText,
        });
      }
    } else if (ev.type === 'trajectory') {
      if (persistToDb && ev.runId) {
        await upsertTrajectoryLink({
          runId: ev.runId,
          chatId: input.chatId,
          messageId: input.messageId,
          recursionMode: settings.recursionMode,
          k: settings.k,
          status: 'completed',
          trajectoryDir: String(ev.metadata?.trajectoryDir || ''),
          summaryJson: ev.metadata ?? {},
        });
      }
    } else if (ev.type === 'error') {
      if (persistToDb && ev.runId) {
        await upsertTrajectoryLink({
          runId: ev.runId,
          chatId: input.chatId,
          messageId: input.messageId,
          recursionMode: settings.recursionMode,
          k: settings.k,
          status: 'error',
          summaryJson: { error: ev.content },
        });
      }
      session.emit('error', { data: ev.content || 'Harness2 execution failed' });
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const ev = JSON.parse(trimmed) as HarnessStreamEvent;
      await handleEvent(ev);
    }
  }

  if (buffer.trim()) {
    await handleEvent(JSON.parse(buffer.trim()) as HarnessStreamEvent);
  }

  if (!researchCompleted) {
    session.emit('data', { type: 'researchComplete' });
  }

  session.emit('end', {});

  if (persistToDb) {
    await db
      .update(messages)
      .set({
        status: 'completed',
        responseBlocks: session.getAllBlocks(),
      })
      .where(
        and(
          eq(messages.chatId, input.chatId),
          eq(messages.messageId, input.messageId),
        ),
      )
      .execute();
  }
}
