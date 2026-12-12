import { z } from 'zod';
import ModelRegistry from '@/lib/models/registry';
import { ModelWithProvider } from '@/lib/models/types';
import SessionManager from '@/lib/session';
import { ChatTurnMessage } from '@/lib/types';
import { SearchSources } from '@/lib/agents/search/types';
import APISearchAgent from '@/lib/agents/search/api';

const searchModelRefSchema: z.ZodType<ModelWithProvider> = z.object({
  providerId: z.string().min(1, 'Model providerId is required'),
  key: z.string().min(1, 'Model key is required'),
});

const searchRequestSchema = z.object({
  optimizationMode: z
    .enum(['speed', 'balanced', 'quality', 'harness2'])
    .optional()
    .default('speed'),
  sources: z.array(z.string().min(1)).min(1, 'At least one source is required'),
  chatModel: searchModelRefSchema,
  embeddingModel: searchModelRefSchema,
  query: z.string().min(1, 'Query is required'),
  history: z
    .array(z.tuple([z.string(), z.string()]))
    .optional()
    .default([]),
  stream: z.boolean().optional().default(false),
  systemInstructions: z.string().nullable().optional().default(''),
});

export const POST = async (req: Request) => {
  try {
    const raw = await req.json();
    const parsed = searchRequestSchema.safeParse(raw);

    if (!parsed.success) {
      return Response.json(
        {
          message: 'Invalid search request body',
          errors: parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          })),
        },
        { status: 400 },
      );
    }

    const body = parsed.data;
    const sources = body.sources as SearchSources[];

    const registry = new ModelRegistry();

    const [llm, embeddings] = await Promise.all([
      registry.loadChatModel(body.chatModel.providerId, body.chatModel.key),
      registry.loadEmbeddingModel(
        body.embeddingModel.providerId,
        body.embeddingModel.key,
      ),
    ]);

    const history: ChatTurnMessage[] = body.history.map((msg) => {
      return msg[0] === 'human'
        ? { role: 'user', content: msg[1] }
        : { role: 'assistant', content: msg[1] };
    });

    const session = SessionManager.createSession();

    const agent = new APISearchAgent();

    agent
      .searchAsync(session, {
        chatHistory: history,
        config: {
          embedding: embeddings,
          llm: llm,
          sources,
          mode:
            body.optimizationMode === 'harness2'
              ? 'balanced'
              : body.optimizationMode,
          executionEngine:
            body.optimizationMode === 'harness2' ? 'harness2' : 'native',
          harness2Models: {
            chatProviderId: body.chatModel.providerId,
            chatModelKey: body.chatModel.key,
            embeddingProviderId: body.embeddingModel.providerId,
            embeddingModelKey: body.embeddingModel.key,
          },
          fileIds: [],
          systemInstructions: body.systemInstructions || '',
        },
        followUp: body.query,
        chatId: crypto.randomUUID(),
        messageId: crypto.randomUUID(),
      })
      .catch((err) => {
        console.error('APISearchAgent error:', err);
        session.emit('error', { data: err?.message || 'Search execution failed' });
      });

    if (!body.stream) {
      return new Promise(
        (
          resolve: (value: Response) => void,
          reject: (value: Response) => void,
        ) => {
          let message = '';
          let sources: any[] = [];

          session.subscribe((event: string, data: Record<string, any>) => {
            if (event === 'data') {
              try {
                if (data.type === 'response') {
                  message += data.data;
                } else if (data.type === 'searchResults') {
                  sources = data.data;
                }
              } catch (error) {
                reject(
                  Response.json(
                    { message: 'Error parsing data' },
                    { status: 500 },
                  ),
                );
              }
            }

            if (event === 'end') {
              resolve(Response.json({ message, sources }, { status: 200 }));
            }

            if (event === 'error') {
              reject(
                Response.json(
                  { message: 'Search error', error: data },
                  { status: 500 },
                ),
              );
            }
          });
        },
      );
    }

    const encoder = new TextEncoder();

    const abortController = new AbortController();
    const { signal } = abortController;

    const stream = new ReadableStream({
      start(controller) {
        let sources: any[] = [];

        controller.enqueue(
          encoder.encode(
            JSON.stringify({
              type: 'init',
              data: 'Stream connected',
            }) + '\n',
          ),
        );

        signal.addEventListener('abort', () => {
          session.removeAllListeners();

          try {
            controller.close();
          } catch (error) {}
        });

        session.subscribe((event: string, data: Record<string, any>) => {
          if (event === 'data') {
            if (signal.aborted) return;

            try {
              if (data.type === 'response') {
                controller.enqueue(
                  encoder.encode(
                    JSON.stringify({
                      type: 'response',
                      data: data.data,
                    }) + '\n',
                  ),
                );
              } else if (data.type === 'searchResults') {
                sources = data.data;
                controller.enqueue(
                  encoder.encode(
                    JSON.stringify({
                      type: 'sources',
                      data: sources,
                    }) + '\n',
                  ),
                );
              }
            } catch (error) {
              controller.error(error);
            }
          }

          if (event === 'end') {
            if (signal.aborted) return;

            controller.enqueue(
              encoder.encode(
                JSON.stringify({
                  type: 'done',
                }) + '\n',
              ),
            );
            controller.close();
          }

          if (event === 'error') {
            if (signal.aborted) return;

            controller.error(data);
          }
        });
      },
      cancel() {
        abortController.abort();
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    });
  } catch (err: any) {
    console.error(`Error in getting search results: ${err.message}`);
    return Response.json(
      { message: 'An error has occurred.' },
      { status: 500 },
    );
  }
};
