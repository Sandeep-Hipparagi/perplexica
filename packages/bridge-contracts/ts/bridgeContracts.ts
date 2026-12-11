export type ModelConfig = {
  providerType: string;
  providerId: string;
  modelKey: string;
  baseURL?: string | null;
  apiKey?: string | null;
  embeddingProviderId?: string | null;
  embeddingModelKey?: string | null;
};

export type VaneSourceType =
  | 'web'
  | 'academic'
  | 'discussions'
  | 'uploads'
  | 'scrape';

export type VaneCitation = {
  index: number;
  title: string;
  url: string;
  content: string;
  score?: number | null;
  sourceType: VaneSourceType;
};

export type VaneSearchToolRequest = {
  queries: string[];
  sources: Array<'web' | 'academic' | 'discussions'>;
  mode: 'speed' | 'balanced' | 'quality';
  fileIds: string[];
  urls: string[];
  topK: number;
  embeddingProviderId?: string | null;
  embeddingModelKey?: string | null;
};

export type VaneSearchToolResponse = {
  ok: boolean;
  toolName: string;
  results: VaneCitation[];
  latencyMs: number;
  error?: string | null;
};

export type HarnessExecuteRequest = {
  chatId: string;
  messageId: string;
  query: string;
  standaloneQuery?: string | null;
  history: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
  }>;
  sources: Array<'web' | 'academic' | 'discussions'>;
  fileIds: string[];
  recursionMode: 'parallel' | 'sequential' | 'direct';
  k: number;
  enableWebSearch: boolean;
  systemInstructions?: string | null;
  modelConfig: ModelConfig;
  vaneCallbackUrl?: string | null;
};

export type HarnessEventType =
  | 'phase'
  | 'reasoning'
  | 'tool_call'
  | 'tool_result'
  | 'candidate'
  | 'selection'
  | 'text'
  | 'sources'
  | 'trajectory'
  | 'done'
  | 'error';

export type HarnessStreamEvent = {
  type: HarnessEventType;
  runId: string;
  timestamp: string;
  phase?: string | null;
  content?: string | null;
  toolName?: string | null;
  toolArgs?: Record<string, unknown> | null;
  citations?: VaneCitation[];
  metadata?: Record<string, unknown> | null;
};

export type TrajectoryRecord = {
  runId: string;
  chatId: string;
  messageId: string;
  recursionMode: string;
  k: number;
  status: 'running' | 'completed' | 'error';
  trajectoryDir: string;
  steps: Array<Record<string, unknown>>;
  citations: VaneCitation[];
  adoptedHarness?: Record<string, unknown> | null;
  experience?: Record<string, unknown> | null;
  finalAnswer?: string | null;
  startedAt: string;
  completedAt?: string | null;
};
