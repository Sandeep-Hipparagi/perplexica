import Scraper from '@/lib/scraper';
import z from 'zod';
import { VaneCitation } from '@/lib/integrations/harness2/contracts';
import { verifyHarness2BridgeRequest } from '@/lib/integrations/harness2/auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const scrapeBodySchema = z.object({
  urls: z.array(z.string().url()).min(1).max(3),
});

export const POST = async (req: Request) => {
  const started = Date.now();
  if (!verifyHarness2BridgeRequest(req)) {
    return Response.json(
      {
        ok: false,
        toolName: 'vane_scrape_url',
        results: [],
        latencyMs: Date.now() - started,
        error: 'Unauthorized Harness2 bridge request',
      },
      { status: 401 },
    );
  }
  try {
    const raw = await req.json();
    const parsed = scrapeBodySchema.safeParse(raw);
    if (!parsed.success) {
      return Response.json(
        {
          ok: false,
          toolName: 'vane_scrape_url',
          results: [],
          latencyMs: Date.now() - started,
          error: parsed.error.issues.map((i) => i.message).join('; '),
        },
        { status: 400 },
      );
    }

    const scraped = await Promise.all(
      parsed.data.urls.map(async (url, idx): Promise<VaneCitation> => {
        const res = await Scraper.scrape(url);
        return {
          index: idx + 1,
          title: res.title || url,
          url,
          content: res.content.slice(0, 12000),
          sourceType: 'scrape',
        };
      }),
    );

    return Response.json(
      {
        ok: true,
        toolName: 'vane_scrape_url',
        results: scraped,
        latencyMs: Date.now() - started,
      },
      { status: 200 },
    );
  } catch (err: any) {
    return Response.json(
      {
        ok: false,
        toolName: 'vane_scrape_url',
        results: [],
        latencyMs: Date.now() - started,
        error: err?.message || 'Failed to scrape URLs',
      },
      { status: 500 },
    );
  }
};
