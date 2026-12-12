'use client';

import { useEffect, useState, useCallback } from 'react';
import { Cpu, RefreshCw, Sparkles } from 'lucide-react';
import { useChat } from '@/lib/hooks/useChat';
import { cn } from '@/lib/utils';

type BridgeHealth = {
  ok: boolean;
  vane?: {
    status?: string;
    searxngConfigured?: boolean;
  };
  harness2?: {
    status?: string;
    url?: string;
    recursion?: {
      mode?: string;
      k?: number;
    };
  };
};

const BridgeStatusPill = () => {
  const { optimizationMode, setOptimizationMode } = useChat();
  const [health, setHealth] = useState<BridgeHealth | null>(null);
  const [checking, setChecking] = useState(true);

  const checkHealth = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/harness2/health', { cache: 'no-store' });
      const data = (await res.json()) as BridgeHealth;
      setHealth(data);
    } catch {
      setHealth({ ok: false, harness2: { status: 'unreachable' } });
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    checkHealth();
  }, [checkHealth]);

  const harnessOnline = health?.harness2?.status === 'ok';
  const isHarnessMode = optimizationMode === 'harness2';

  return (
    <div
      className="vane-enter inline-flex items-center gap-1.5 rounded-full border border-light-200 dark:border-dark-200 bg-light-secondary/90 dark:bg-dark-secondary/90 px-3 py-1 text-xs shadow-sm backdrop-blur-sm"
      aria-live="polite"
    >
      <span
        className={cn(
          'inline-block h-2 w-2 rounded-full',
          checking
            ? 'bg-amber-400 motion-safe:animate-pulse'
            : harnessOnline
              ? 'bg-emerald-500'
              : 'bg-zinc-400 dark:bg-zinc-500',
        )}
        aria-hidden="true"
      />
      <Cpu size={13} className="text-[#A855F7]" aria-hidden="true" />
      <span className="text-black/75 dark:text-white/75 font-medium">
        {checking
          ? 'Checking Harness²...'
          : harnessOnline
            ? `Harness² Ready${health?.harness2?.recursion?.mode ? ` · ${health.harness2.recursion.mode}` : ''}`
            : 'Vane Local Mode'}
      </span>

      {harnessOnline && (
        <button
          type="button"
          onClick={() =>
            setOptimizationMode(isHarnessMode ? 'balanced' : 'harness2')
          }
          className={cn(
            'ml-1 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors min-h-[24px]',
            isHarnessMode
              ? 'bg-[#A855F7]/15 text-[#A855F7] border border-[#A855F7]/30'
              : 'bg-light-200/80 dark:bg-dark-200/80 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white',
          )}
          aria-pressed={isHarnessMode}
          title={
            isHarnessMode
              ? 'Harness² recursive mode active (click to switch to Balanced)'
              : 'Click to enable Harness² recursive agent mode'
          }
        >
          <Sparkles size={11} aria-hidden="true" />
          <span>{isHarnessMode ? 'Active' : 'Use Harness²'}</span>
        </button>
      )}

      <button
        type="button"
        onClick={checkHealth}
        disabled={checking}
        aria-label="Refresh Harness² bridge status"
        className="ml-0.5 inline-flex items-center justify-center rounded-full p-1 text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors min-w-[24px] min-h-[24px] disabled:opacity-50"
      >
        <RefreshCw
          size={11}
          className={cn(checking && 'motion-safe:animate-spin')}
          aria-hidden="true"
        />
      </button>
    </div>
  );
};

export default BridgeStatusPill;
