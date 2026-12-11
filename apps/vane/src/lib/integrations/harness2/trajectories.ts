import db from '@/lib/db';
import { harnessTrajectories } from '@/lib/db/schema';
import { desc, eq } from 'drizzle-orm';

export async function upsertTrajectoryLink(input: {
  runId: string;
  chatId: string;
  messageId: string;
  recursionMode: string;
  k: number;
  status: 'running' | 'completed' | 'error';
  trajectoryDir?: string;
  summaryJson?: Record<string, any>;
}) {
  const now = new Date().toISOString();
  const existing = await db.query.harnessTrajectories.findFirst({
    where: eq(harnessTrajectories.runId, input.runId),
  });

  if (!existing) {
    await db.insert(harnessTrajectories).values({
      runId: input.runId,
      chatId: input.chatId,
      messageId: input.messageId,
      recursionMode: input.recursionMode,
      k: input.k,
      status: input.status,
      trajectoryDir: input.trajectoryDir ?? '',
      summaryJson: JSON.stringify(input.summaryJson ?? {}),
      createdAt: now,
      updatedAt: now,
    });
    return;
  }

  await db
    .update(harnessTrajectories)
    .set({
      status: input.status,
      trajectoryDir: input.trajectoryDir ?? existing.trajectoryDir,
      summaryJson: input.summaryJson
        ? JSON.stringify(input.summaryJson)
        : existing.summaryJson,
      updatedAt: now,
    })
    .where(eq(harnessTrajectories.runId, input.runId))
    .execute();
}

export async function getTrajectoryByIdentifier(id: string) {
  const byRun = await db.query.harnessTrajectories.findFirst({
    where: eq(harnessTrajectories.runId, id),
  });
  if (byRun) return byRun;

  const byMsg = await db.query.harnessTrajectories.findFirst({
    where: eq(harnessTrajectories.messageId, id),
    orderBy: [desc(harnessTrajectories.id)],
  });
  if (byMsg) return byMsg;

  return db.query.harnessTrajectories.findFirst({
    where: eq(harnessTrajectories.chatId, id),
    orderBy: [desc(harnessTrajectories.id)],
  });
}
