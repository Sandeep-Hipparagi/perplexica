'use client';

import { useState, useId } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Clock,
  Cpu,
  ExternalLink,
  Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type TrajectoryStep = {
  stepIndex?: number;
  phase?: string;
  title?: string;
  summary?: string;
  iteration?: number;
  durationMs?: number;
};

type TrajectoryResponse = {
  link?: {
    runId: string;
    chatId: string;
    messageId: string;
    mode?: string;
    status?: string;
    createdAt?: string;
    summaryJson?: Record<string, unknown>;
  };
  trajectory?: {
    run_id?: string;
    status?: string;
    elapsed_ms?: number;
    steps?: TrajectoryStep[];
    citations?: Array<{ url?: string; title?: string }>;
  } | null;
};

const TrajectoryInspector = ({ messageId }: { messageId: string }) => {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<TrajectoryResponse | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const panelId = useId();

  const toggleOpen = async () => {
    const next = !open;
    setOpen(next);
    if (!next || data || notFound) return;

    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/harness2/trajectories/${encodeURIComponent(messageId)}`,
        { cache: 'no-store' },
      );
      if (res.status === 404) {
        setNotFound(true);
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as TrajectoryResponse;
      setData(json);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load Harness² run.',
      );
    } finally {
      setLoading(false);
    }
  };

  const steps = data?.trajectory?.steps ?? [];

  return (
    <div className="vane-enter rounded-lg border border-light-200 dark:border-dark-200 bg-light-secondary/70 dark:bg-dark-secondary/70 overflow-hidden">
      <button
        type="button"
        onClick={toggleOpen}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center justify-between px-3 py-2 text-xs text-black/75 dark:text-white/75 hover:bg-light-200/70 dark:hover:bg-dark-200/70 transition-colors min-h-[36px]"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Cpu size={14} className="text-[#A855F7]" aria-hidden="true" />
          <span>Harness² Execution Trace</span>
          {data?.link?.runId && (
            <code className="rounded bg-light-200 dark:bg-dark-200 px-1.5 py-0.5 text-[11px] font-mono">
              {data.link.runId.slice(0, 12)}
            </code>
          )}
        </span>
        {open ? (
          <ChevronUp size={15} aria-hidden="true" />
        ) : (
          <ChevronDown size={15} aria-hidden="true" />
        )}
      </button>

      {open && (
        <div
          id={panelId}
          role="region"
          aria-label="Harness² trajectory details"
          className="vane-enter border-t border-light-200 dark:border-dark-200 px-3 py-2.5 text-xs space-y-2.5"
        >
          {loading && (
            <div className="flex items-center gap-2 text-black/60 dark:text-white/60">
              <Loader2
                size={14}
                className="motion-safe:animate-spin"
                aria-hidden="true"
              />
              <span>Loading persisted trajectory...</span>
            </div>
          )}

          {!loading && notFound && (
            <p className="text-black/60 dark:text-white/60">
              This response ran with Vane&apos;s native pipeline. Switch
              Optimization mode to <strong>Harness²</strong> to record and
              inspect recursive agent trajectories.
            </p>
          )}

          {!loading && error && (
            <p className="text-red-500 dark:text-red-400">
              Could not retrieve trajectory: {error}
            </p>
          )}

          {!loading && data?.link && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-black/70 dark:text-white/70">
                <span
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium',
                    data.link.status === 'completed'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
                  )}
                >
                  <Activity size={11} aria-hidden="true" />
                  {data.link.status || 'recorded'}
                </span>
                {data.link.mode && (
                  <span className="rounded-full bg-light-200 dark:bg-dark-200 px-2 py-0.5">
                    Mode: {data.link.mode}
                  </span>
                )}
                {typeof data.trajectory?.elapsed_ms === 'number' && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-light-200 dark:bg-dark-200 px-2 py-0.5">
                    <Clock size={11} aria-hidden="true" />
                    {(data.trajectory.elapsed_ms / 1000).toFixed(2)}s
                  </span>
                )}
                <a
                  href={`/api/harness2/trajectories/${encodeURIComponent(messageId)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[#24A0ED] hover:underline ml-auto"
                >
                  <span>Raw JSON</span>
                  <ExternalLink size={11} aria-hidden="true" />
                </a>
              </div>

              {steps.length > 0 ? (
                <ol className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                  {steps.map((step, idx) => (
                    <li
                      key={`${step.stepIndex ?? idx}-${step.phase ?? 'step'}`}
                      className="rounded-md bg-light-primary/70 dark:bg-dark-primary/70 border border-light-200/70 dark:border-dark-200/70 px-2.5 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-medium text-black/80 dark:text-white/80">
                        <span>
                          {step.phase ? `[${step.phase}] ` : ''}
                          {step.title || `Step ${idx + 1}`}
                        </span>
                        {typeof step.durationMs === 'number' && (
                          <span className="text-[11px] text-black/50 dark:text-white/50">
                            {step.durationMs}ms
                          </span>
                        )}
                      </div>
                      {step.summary && (
                        <p className="mt-0.5 text-[11px] text-black/65 dark:text-white/65 line-clamp-2">
                          {step.summary}
                        </p>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-[11px] text-black/60 dark:text-white/60">
                  Run metadata linked (`{data.link.runId}`), awaiting remote
                  Harness² trace details.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TrajectoryInspector;
