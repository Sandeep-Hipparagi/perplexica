import { getSearxngURL } from '@/lib/config/serverRegistry';
import { getHarness2Settings } from '@/lib/integrations/harness2/config';
import db from '@/lib/db';
import { sql } from 'drizzle-orm';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async () => {
  const settings = getHarness2Settings();
  let dbOk = false;
  try {
    db.get(sql`SELECT 1`);
    dbOk = true;
  } catch {
    dbOk = false;
  }

  let harness2Status: Record<string, any> = { status: 'unreachable' };
  let harness2Ok = false;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`${settings.harness2Url}/health`, {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      harness2Status = await res.json();
      harness2Ok = harness2Status.status === 'ok';
    } else {
      harness2Status = { status: 'error', httpStatus: res.status };
    }
  } catch (err: any) {
    harness2Status = {
      status: 'unreachable',
      error: err?.message || 'Connection failed',
    };
  }

  const ok = dbOk && harness2Ok;
  return Response.json(
    {
      ok,
      vane: {
        status: dbOk ? 'ok' : 'error',
        searxngConfigured: Boolean(getSearxngURL()),
        internalUrl: settings.vaneInternalUrl,
      },
      harness2: {
        url: settings.harness2Url,
        ...harness2Status,
      },
    },
    { status: ok ? 200 : 503 },
  );
};
