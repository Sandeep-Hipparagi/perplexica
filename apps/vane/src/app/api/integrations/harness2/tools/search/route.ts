import { searchSearxng } from '@/lib/searxng';
import { getSearxngURL } from '@/lib/config/serverRegistry';
import ModelRegistry from '@/lib/models/registry';
import UploadStore from '@/lib/uploads/store';
import computeSimilarity from '@/lib/utils/computeSimilarity';
import {
  VaneCitation,
  VaneSearchToolRequestSchema,
} from '@/lib/integrations/harness2/contracts';
import { verifyHarness2BridgeRequest } from '@/lib/integrations/harness2/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = async (req: Request) => {
  const started = Date.now();
  if (!verifyHarness2BridgeRequest(req)) {
    return Response.json(
      {
        ok: false,
        toolName: 'vane_search',
        results: [],
        latencyMs: Date.now() - started,
        error: 'Unauthorized Harness2 bridge request',
      },
      { status: 401 },
    );
  }
  try {
    const raw = await req.json();
    const parsed = VaneSearchToolRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json(
        {
          ok: false,
          toolName: 'vane_search',
          results: [],
          latencyMs: Date.now() - started,
          error: parsed.error.issues.map((i) => i.message).join('; '),
        },
        { status: 400 },
      );
    }

    const body = parsed.data;
    const queries = (body.queries || []).slice(0, 3);
    const citations: VaneCitation[] = [];
    const seenUrls = new Set<string>();

    let embeddingModel = null;
    if (body.embeddingProviderId && body.embeddingModelKey) {
      try {
        const registry = new ModelRegistry();
        embeddingModel = await registry.loadEmbeddingModel(
          body.embeddingProviderId,
          body.embeddingModelKey,
        );
      } catch {
        embeddingModel = null;
      }
    }

    if (body.fileIds.length > 0 && embeddingModel && queries.length > 0) {
      const store = new UploadStore({
        embeddingModel,
        fileIds: body.fileIds,
      });
      const uploadChunks = await store.query(queries, body.topK);
      for (const ch of uploadChunks) {
        const url = String(ch.metadata?.url || '');
        if (url && seenUrls.has(url)) continue;
        if (url) seenUrls.add(url);
        citations.push({
          index: citations.length + 1,
          title: String(ch.metadata?.title || 'Uploaded Document'),
          url,
          content: ch.content,
          sourceType: 'uploads',
        });
      }
    }

    const searxUrl = getSearxngURL();
    if (body.sources.length > 0 && queries.length > 0) {
      if (!searxUrl && citations.length === 0) {
        return Response.json(
          {
            ok: false,
            toolName: 'vane_search',
            results: [],
            latencyMs: Date.now() - started,
            error:
              'SearXNG URL is not configured (set SEARXNG_API_URL or Settings -> Search -> SearXNG URL).',
          },
          { status: 200 },
        );
      }

      if (searxUrl) {
        const engineMap: Record<string, string[] | undefined> = {
          web: undefined,
          academic: ['arxiv', 'google scholar', 'pubmed'],
          discussions: ['reddit'],
        };

        const rawChunks: Array<{
          title: string;
          url: string;
          content: string;
          sourceType: 'web' | 'academic' | 'discussions';
          score: number;
        }> = [];

        await Promise.all(
          body.sources.flatMap((src) =>
            queries.map(async (q) => {
              const res = await searchSearxng(
                q,
                engineMap[src] ? { engines: engineMap[src] } : undefined,
              );
              let qVec: number[] | null = null;
              if (embeddingModel) {
                try {
                  qVec = (await embeddingModel.embedText([q]))[0] ?? null;
                } catch {
                  qVec = null;
                }
              }

              for (const r of res.results || []) {
                const content = r.content || r.title || '';
                let score = 1;
                if (qVec && content) {
                  try {
                    const cVec = (await embeddingModel!.embedText([content]))[0];
                    if (cVec) score = computeSimilarity(qVec, cVec);
                  } catch {
                    score = 1;
                  }
                }
                rawChunks.push({
                  title: r.title || r.url,
                  url: r.url,
                  content,
                  sourceType: src,
                  score,
                });
              }
            }),
          ),
        );

        rawChunks.sort((a, b) => b.score - a.score);
        for (const item of rawChunks) {
          if (citations.length >= body.topK) break;
          if (!item.url || seenUrls.has(item.url)) continue;
          seenUrls.add(item.url);
          citations.push({
            index: citations.length + 1,
            title: item.title,
            url: item.url,
            content: item.content,
            score: item.score,
            sourceType: item.sourceType,
          });
        }
      }
    }

    return Response.json(
      {
        ok: true,
        toolName: 'vane_search',
        results: citations.slice(0, body.topK),
        latencyMs: Date.now() - started,
      },
      { status: 200 },
    );
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        toolName: 'vane_search',
        results: [],
        latencyMs: Date.now() - started,
        error: err?.message || 'Unknown error executing Vane search tool',
      },
      { status: 500 },
    );
  }
};
