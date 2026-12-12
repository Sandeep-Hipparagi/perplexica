import { getHarness2Settings } from '@/lib/integrations/harness2/config';
import { getHarness2AuthHeaders } from '@/lib/integrations/harness2/auth';
import { getTrajectoryByIdentifier } from '@/lib/integrations/harness2/trajectories';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = async (
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) => {
  try {
    const { id } = await params;
    const link = await getTrajectoryByIdentifier(id);
    if (!link) {
      return Response.json(
        { message: `Trajectory not found for identifier ${id}` },
        { status: 404 },
      );
    }

    const settings = getHarness2Settings();
    let remoteRun: Record<string, any> | null = null;
    try {
      const res = await fetch(`${settings.harness2Url}/v1/runs/${link.runId}`, {
        headers: {
          ...getHarness2AuthHeaders(),
        },
      });
      if (res.ok) {
        remoteRun = await res.json();
      }
    } catch {
      remoteRun = null;
    }

    return Response.json(
      {
        link: {
          ...link,
          summaryJson: (() => {
            try {
              return JSON.parse(link.summaryJson || '{}');
            } catch {
              return {};
            }
          })(),
        },
        trajectory: remoteRun,
      },
      { status: 200 },
    );
  } catch (err: any) {
    return Response.json(
      { message: err?.message || 'Failed to load trajectory' },
      { status: 500 },
    );
  }
};
