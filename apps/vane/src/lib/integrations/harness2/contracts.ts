import z from 'zod';
import type {
  HarnessExecuteRequest,
  HarnessStreamEvent,
  ModelConfig,
  TrajectoryRecord,
  VaneCitation,
  VaneSearchToolRequest,
  VaneSearchToolResponse,
} from '@bridge-contracts/bridgeContracts';

export type {
  HarnessExecuteRequest,
  HarnessStreamEvent,
  ModelConfig,
  TrajectoryRecord,
  VaneCitation,
  VaneSearchToolRequest,
  VaneSearchToolResponse,
};

export const ModelConfigSchema: z.ZodType<ModelConfig> = z.object({
  providerType: z.string(),
  providerId: z.string(),
  modelKey: z.string(),
  baseURL: z.string().nullable().optional(),
  apiKey: z.string().nullable().optional(),
  embeddingProviderId: z.string().nullable().optional(),
  embeddingModelKey: z.string().nullable().optional(),
});

export const VaneCitationSchema: z.ZodType<VaneCitation> = z.object({
  index: z.number().int().min(1),
  title: z.string(),
  url: z.string(),
  content: z.string(),
  score: z.number().nullable().optional(),
  sourceType: z
    .enum(['web', 'academic', 'discussions', 'uploads', 'scrape'])
    .default('web'),
});

export const VaneSearchToolRequestSchema: z.ZodType<VaneSearchToolRequest> =
  z.object({
    queries: z.array(z.string()).default([]),
    sources: z.array(z.enum(['web', 'academic', 'discussions'])).default(['web']),
    mode: z.enum(['speed', 'balanced', 'quality']).default('balanced'),
    fileIds: z.array(z.string()).default([]),
    urls: z.array(z.string()).default([]),
    topK: z.number().int().min(1).max(20).default(8),
    embeddingProviderId: z.string().nullable().optional(),
    embeddingModelKey: z.string().nullable().optional(),
  });

export const VaneSearchToolResponseSchema: z.ZodType<VaneSearchToolResponse> =
  z.object({
    ok: z.boolean(),
    toolName: z.string(),
    results: z.array(VaneCitationSchema),
    latencyMs: z.number(),
    error: z.string().nullable().optional(),
  });

export const HarnessExecuteRequestSchema: z.ZodType<HarnessExecuteRequest> =
  z.object({
    chatId: z.string().min(1),
    messageId: z.string().min(1),
    query: z.string().min(1),
    standaloneQuery: z.string().nullable().optional(),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant', 'system']),
          content: z.string(),
        }),
      )
      .default([]),
    sources: z.array(z.enum(['web', 'academic', 'discussions'])).default(['web']),
    fileIds: z.array(z.string()).default([]),
    recursionMode: z
      .enum(['parallel', 'sequential', 'direct'])
      .default('parallel'),
    k: z.number().int().min(1).max(4).default(1),
    enableWebSearch: z.boolean().default(true),
    systemInstructions: z.string().nullable().optional(),
    modelConfig: ModelConfigSchema,
    vaneCallbackUrl: z.string().nullable().optional(),
  });
