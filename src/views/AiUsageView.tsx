import { useState } from 'react';
import { Button, Field, Input, ProgressBar, StatusText, Switch } from '../components/ui';
import type { AiUsageLogRecord, ServerHealth, UserPreference } from '../lib/types';

interface AiUsageViewProps {
  preferences: UserPreference | null;
  health: ServerHealth | null;
  logs: AiUsageLogRecord[];
  onSavePreferences: (updates: Partial<Pick<UserPreference, 'aiEnabled' | 'aiDailyTokenLimit'>>) => Promise<void>;
}

export function AiUsageView({ preferences, health, logs, onSavePreferences }: AiUsageViewProps) {
  const [limitInput, setLimitInput] = useState(String(preferences?.aiDailyTokenLimit ?? 100000));
  const [saving, setSaving] = useState(false);

  const totalTokens = logs.reduce((s, l) => s + l.totalTokens, 0);
  const totalCost = logs.reduce((s, l) => s + l.estimatedCostUsd, 0);
  const cachedCount = logs.filter((l) => l.cached).length;
  const dailyLimit = preferences?.aiDailyTokenLimit ?? 100000;
  const pct = dailyLimit > 0 ? Math.min(100, Math.round((totalTokens / dailyLimit) * 100)) : 0;

  const handleSaveLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Math.max(0, Math.min(1000000, Number(limitInput) || 0));
    setSaving(true);
    try {
      await onSavePreferences({ aiDailyTokenLimit: parsed });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">AI Usage &amp; Cost Controls</h1>
        <StatusText status={health?.aiConfigured ? 'Connected' : 'Optional · Offline'} />
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Provider</div>
          <div className="mt-2 font-display text-[20px] font-semibold capitalize">
            {health?.aiConfigured ? health.aiProvider : 'None'}
          </div>
          <div className="mt-1 font-mono-code text-[12px] text-[var(--text-muted)]">
            {health?.aiModel || 'Deterministic only'}
          </div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Tokens Logged</div>
          <div className="mt-2 font-display text-[24px] font-semibold tabular-nums">{totalTokens.toLocaleString()}</div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">{pct}% of cap</div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Cache Hits</div>
          <div className="mt-2 font-display text-[24px] font-semibold tabular-nums text-[var(--status-pass)]">
            {cachedCount}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
            {logs.length} total requests
          </div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Estimated Spend</div>
          <div className="mt-2 font-display text-[24px] font-semibold tabular-nums">${totalCost.toFixed(4)}</div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)]">Server-side tracked</div>
        </div>
      </div>

      {health?.officialBibleTitle ? (
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-4 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="text-[var(--text-secondary)]">Active AI Design Bible</span>
          <span className="font-medium text-[var(--text-primary)]">{health.officialBibleTitle}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex items-center justify-between gap-4">
          <div>
            <div className="font-medium text-[var(--text-primary)]">Enable on-demand AI features</div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Deterministic checks always run locally with zero API usage.
            </div>
          </div>
          <Switch
            checked={preferences?.aiEnabled ?? true}
            label="Enable on-demand AI features"
            onCheckedChange={(checked) => void onSavePreferences({ aiEnabled: checked })}
          />
        </div>

        <form onSubmit={handleSaveLimit} className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <Field label="Token Budget Cap">
              <Input
                type="number"
                min={0}
                max={1000000}
                value={limitInput}
                onChange={(e) => setLimitInput(e.target.value)}
              />
            </Field>
          </div>
          <Button variant="primary" type="submit" loading={saving}>
            Save Cap
          </Button>
          <div className="w-full pt-1">
            <ProgressBar value={pct} label="AI token budget consumption" />
          </div>
        </form>
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="font-display text-[17px] font-semibold">AI Request History</h2>
        {logs.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-8 text-[13px] text-[var(--text-muted)]">
            No AI calls recorded. Ordinary audits run deterministically with zero API cost.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Operation</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Cache</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                  <th className="px-4 py-3 font-medium text-right">Est. Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {logs.map((log) => (
                  <tr key={log.id} className="h-11">
                    <td className="px-4 font-medium text-[var(--text-primary)]">{log.operation}</td>
                    <td className="px-4 font-mono-code text-[12px] text-[var(--text-secondary)]">{log.model}</td>
                    <td className="px-4">
                      <StatusText status={log.cached ? 'Cached' : 'Fresh'} />
                    </td>
                    <td className="px-4 text-right font-mono-code tabular-nums">{log.totalTokens}</td>
                    <td className="px-4 text-right font-mono-code tabular-nums">${log.estimatedCostUsd.toFixed(5)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
