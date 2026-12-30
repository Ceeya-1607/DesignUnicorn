import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Field, Input, ProgressBar, Select, StatusText, Switch } from '../components/ui';
import { Icon } from '../components/Icon';
import { ModelPicker } from '../components/ModelPicker';
import {
  AI_MODEL_OPTIONS,
  extractOfficialBillingUrl,
  formatAiErrorSummary,
  getAiModelOption,
  type AiKeyVerificationState,
  type AiKeyVerificationStatus,
  type AiProviderId,
  type DiscoveredAiModel,
} from '../../shared/aiModels';
import type { AiUsageLogRecord, ServerHealth, UserPreference } from '../lib/types';

interface AiUsageViewProps {
  preferences: UserPreference | null;
  health: ServerHealth | null;
  logs: AiUsageLogRecord[];
  selectedAiProvider: AiProviderId;
  sessionApiKeys: Partial<Record<AiProviderId, string>>;
  selectedModels?: Partial<Record<AiProviderId, string>>;
  availableModelsByProvider?: Partial<Record<AiProviderId, DiscoveredAiModel[]>>;
  modelsLoadingByProvider?: Partial<Record<AiProviderId, boolean>>;
  modelsErrorByProvider?: Partial<Record<AiProviderId, string>>;
  aiKeyStatuses?: Partial<Record<AiProviderId, AiKeyVerificationState>>;
  aiLastError?: string;
  onSelectAiProvider: (provider: AiProviderId) => void;
  onSetSessionApiKey: (provider: AiProviderId, apiKey: string) => void;
  onRemoveSessionApiKey: (provider: AiProviderId) => void;
  onChangeProviderModel?: (provider: AiProviderId, modelId: string) => void;
  onFetchProviderModels?: (provider: AiProviderId, overrideKey?: string) => Promise<void>;
  onTestAiConnection?: (
    provider: AiProviderId,
    overrideKey?: string,
    overrideModelId?: string,
  ) => Promise<void>;
  onClearAiError?: () => void;
  onSavePreferences: (updates: Partial<Pick<UserPreference, 'aiEnabled' | 'aiDailyTokenLimit'>>) => Promise<void>;
}

function isCostReported(log: AiUsageLogRecord): boolean {
  if (typeof log.costEstimated === 'boolean') return log.costEstimated;
  return log.provider === 'gemini';
}

export function AiUsageView({
  preferences,
  health,
  logs,
  selectedAiProvider,
  sessionApiKeys,
  selectedModels = {},
  availableModelsByProvider = {},
  modelsLoadingByProvider = {},
  modelsErrorByProvider = {},
  aiKeyStatuses = {},
  aiLastError = '',
  onSelectAiProvider,
  onSetSessionApiKey,
  onRemoveSessionApiKey,
  onChangeProviderModel,
  onFetchProviderModels,
  onTestAiConnection,
  onClearAiError,
  onSavePreferences,
}: AiUsageViewProps) {
  const [limitInput, setLimitInput] = useState(String(preferences?.aiDailyTokenLimit ?? 100000));
  const [saving, setSaving] = useState(false);
  const [draftKey, setDraftKey] = useState(() => sessionApiKeys[selectedAiProvider] || '');
  const [draftModel, setDraftModel] = useState(() => selectedModels[selectedAiProvider] || '');
  const [historyFilter, setHistoryFilter] = useState('ALL');
  const [testing, setTesting] = useState(false);
  const [shaking, setShaking] = useState(false);
  const [showVerified, setShowVerified] = useState(false);
  const autoFetchedRef = useRef<Set<string>>(new Set());
  const lastVerifiedAtRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    setLimitInput(String(preferences?.aiDailyTokenLimit ?? 100000));
  }, [preferences?.aiDailyTokenLimit]);

  useEffect(() => {
    setDraftKey(sessionApiKeys[selectedAiProvider] || '');
  }, [selectedAiProvider, sessionApiKeys]);

  useEffect(() => {
    setDraftModel(selectedModels[selectedAiProvider] || '');
  }, [selectedAiProvider, selectedModels]);

  const activeModel = getAiModelOption(selectedAiProvider);
  const savedTabKey = (sessionApiKeys[selectedAiProvider] || '').trim();
  const hasTabKey = savedTabKey.length > 0;
  const hasServerKey = Boolean(
    health?.configuredProviders?.[selectedAiProvider] ??
      (selectedAiProvider === 'gemini' && health?.aiConfigured),
  );
  const hasAnyKey = hasTabKey || hasServerKey;
  const discoveredModels = availableModelsByProvider[selectedAiProvider] || [];
  const modelsLoading = Boolean(modelsLoadingByProvider[selectedAiProvider]);
  const modelsError = modelsErrorByProvider[selectedAiProvider] || '';
  const savedModelId = (selectedModels[selectedAiProvider] || '').trim();
  const effectiveModelId = draftModel.trim() || savedModelId || activeModel.modelId;

  useEffect(() => {
    if (!onFetchProviderModels || !hasAnyKey || discoveredModels.length > 0 || modelsLoading || modelsError) {
      return;
    }
    const fetchKey = `${selectedAiProvider}:${hasTabKey ? 'tab' : 'server'}`;
    if (autoFetchedRef.current.has(fetchKey)) return;
    autoFetchedRef.current.add(fetchKey);
    void onFetchProviderModels(selectedAiProvider, savedTabKey || undefined);
  }, [
    onFetchProviderModels,
    hasAnyKey,
    hasTabKey,
    savedTabKey,
    selectedAiProvider,
    discoveredModels.length,
    modelsLoading,
    modelsError,
  ]);

  const historyModelOptions = useMemo(() => {
    const models = Array.from(new Set(logs.map((l) => l.model).filter(Boolean))).sort();
    return [
      { value: 'ALL', label: `All models (${logs.length})` },
      ...models.map((m) => ({
        value: m,
        label: `${m} (${logs.filter((l) => l.model === m).length})`,
      })),
    ];
  }, [logs]);

  const visibleLogs = useMemo(
    () => (historyFilter === 'ALL' ? logs : logs.filter((l) => l.model === historyFilter)),
    [logs, historyFilter],
  );

  const trimmedDraft = draftKey.trim();
  const isDraftDirty = trimmedDraft !== savedTabKey;
  const isModelDirty = draftModel.trim() !== savedModelId;

  const rawStatus = aiKeyStatuses[selectedAiProvider];
  const resolvedStatus: AiKeyVerificationStatus = testing
    ? 'testing'
    : rawStatus?.status
      ? rawStatus.status
      : hasAnyKey
        ? 'untested'
        : 'not-set';
  const statusIsError =
    resolvedStatus === 'invalid_key' ||
    resolvedStatus === 'quota_exhausted' ||
    resolvedStatus === 'rate_limited' ||
    resolvedStatus === 'model_not_found' ||
    resolvedStatus === 'provider_error';
  const statusMessage = rawStatus?.message || '';
  const showErrorOnField = statusIsError && !isDraftDirty && !isModelDirty && !testing;
  const cleanKeyError =
    showErrorOnField && statusMessage
      ? formatAiErrorSummary(resolvedStatus, activeModel.providerLabel, statusMessage)
      : '';
  const billingUrl =
    showErrorOnField && resolvedStatus === 'quota_exhausted'
      ? extractOfficialBillingUrl(statusMessage)
      : undefined;
  const checkedAt = rawStatus?.checkedAt;

  // Shake the API key field (not the button) whenever a test fails.
  useEffect(() => {
    if (!statusIsError || !checkedAt) return;
    setShaking(false);
    const raf = window.requestAnimationFrame(() => setShaking(true));
    const timer = window.setTimeout(() => setShaking(false), 420);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [statusIsError, checkedAt, selectedAiProvider]);

  // Briefly show green outline + Verified button with checkmark, then fade back to Test connection.
  useEffect(() => {
    if (resolvedStatus !== 'verified' || !checkedAt || isDraftDirty || isModelDirty || testing) {
      setShowVerified(false);
      return;
    }
    if (lastVerifiedAtRef.current === checkedAt) return;
    lastVerifiedAtRef.current = checkedAt;
    setShowVerified(true);
    const timer = window.setTimeout(() => setShowVerified(false), 2600);
    return () => window.clearTimeout(timer);
  }, [resolvedStatus, checkedAt, isDraftDirty, isModelDirty, testing, selectedAiProvider]);

  useEffect(() => {
    setShowVerified(false);
    setShaking(false);
  }, [selectedAiProvider]);

  const totalTokens = logs.reduce((s, l) => s + l.totalTokens, 0);
  const freshLogs = logs.filter((l) => !l.cached);
  const reportedCostLogs = logs.filter((l) => isCostReported(l));
  const unreportedCostLogs = freshLogs.filter((l) => !isCostReported(l));
  const totalCost = reportedCostLogs.reduce((s, l) => s + l.estimatedCostUsd, 0);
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

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (testing) return;
    if (onChangeProviderModel) {
      onChangeProviderModel(selectedAiProvider, draftModel.trim());
    }
    if (trimmedDraft) {
      onSetSessionApiKey(selectedAiProvider, trimmedDraft);
    }
    if (!onTestAiConnection) return;
    setTesting(true);
    try {
      await onTestAiConnection(
        selectedAiProvider,
        trimmedDraft || undefined,
        draftModel.trim() || undefined,
      );
    } finally {
      setTesting(false);
    }
  };

  const handlePickModel = (modelId: string) => {
    setDraftModel(modelId);
    onChangeProviderModel?.(selectedAiProvider, modelId);
  };

  const handleRemoveKey = () => {
    setDraftKey('');
    autoFetchedRef.current.delete(`${selectedAiProvider}:tab`);
    onRemoveSessionApiKey(selectedAiProvider);
  };

  const spendDisplay =
    freshLogs.length > 0 && reportedCostLogs.filter((l) => !l.cached).length === 0
      ? 'Not reported'
      : unreportedCostLogs.length > 0
        ? `$${totalCost.toFixed(4)}+`
        : `$${totalCost.toFixed(4)}`;

  const spendCaption =
    unreportedCostLogs.length > 0 && reportedCostLogs.filter((l) => !l.cached).length > 0
      ? 'Gemini calls only'
      : unreportedCostLogs.length > 0
        ? 'Check provider dashboard'
        : 'Estimated from tokens';

  const hasOtherModelsInHistory = logs.some((l) => l.model !== effectiveModelId);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-display text-[20px] font-semibold tracking-tight">AI models &amp; keys</h2>
      </div>

      <form
        onSubmit={handleSaveAndTest}
        className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-4"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Provider" htmlFor="ai-provider-select">
            <Select
              ariaLabel="AI provider"
              value={selectedAiProvider}
              onValueChange={(value) => onSelectAiProvider(value as AiProviderId)}
              options={AI_MODEL_OPTIONS.map((opt) => ({
                value: opt.provider,
                label: opt.label,
              }))}
              className="w-full"
            />
          </Field>

          <Field label="Model" htmlFor="ai-model-picker">
            <ModelPicker
              id="ai-model-picker"
              ariaLabel="AI model"
              value={effectiveModelId}
              defaultModelId={activeModel.modelId}
              models={discoveredModels}
              loading={modelsLoading}
              canRefresh={hasAnyKey || Boolean(trimmedDraft)}
              onSelect={handlePickModel}
              onRefresh={
                onFetchProviderModels
                  ? () => void onFetchProviderModels(selectedAiProvider, trimmedDraft || undefined)
                  : undefined
              }
              className="w-full"
            />
          </Field>
        </div>

        <Field label={activeModel.keyLabel} htmlFor="ai-provider-api-key">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
            <div
              onAnimationEnd={() => setShaking(false)}
              className={`min-w-0 flex-1 rounded-full transition-shadow duration-300 ${
                showErrorOnField
                  ? `ring-2 ring-[var(--status-fail)]${shaking ? ' du-shake' : ''}`
                  : showVerified
                    ? 'ring-2 ring-[var(--status-pass)]'
                    : ''
              }`}
            >
              <Input
                id="ai-provider-api-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={showErrorOnField || undefined}
                placeholder={hasServerKey && !hasTabKey ? 'App default key active' : activeModel.keyPlaceholder}
                value={draftKey}
                onChange={(e) => {
                  setDraftKey(e.target.value);
                  setShowVerified(false);
                }}
                className="!h-14 w-full px-5 text-[16px]"
              />
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="primary"
                size="lg"
                type="submit"
                loading={testing}
                disabled={!trimmedDraft && !hasAnyKey && !isModelDirty}
                className={`transition-colors duration-300 ${
                  showVerified
                    ? '!bg-[#15803d] !text-white hover:!bg-[#166534]'
                    : ''
                }`}
              >
                {showVerified ? (
                  <span className="du-check-in inline-flex items-center gap-1.5">
                    <Icon name="check" size={16} />
                    <span>Verified</span>
                  </span>
                ) : isDraftDirty || isModelDirty || !hasAnyKey ? (
                  'Save & test'
                ) : (
                  'Test connection'
                )}
              </Button>
              {hasTabKey ? (
                <Button variant="secondary" size="lg" type="button" onClick={handleRemoveKey}>
                  Remove key
                </Button>
              ) : null}
            </div>
          </div>
          {cleanKeyError ? (
            <p role="alert" className="text-[13px] text-[var(--status-fail)]">
              {cleanKeyError}
              {billingUrl ? (
                <>
                  {' '}
                  <a
                    href={billingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline underline-offset-2 font-medium"
                  >
                    Add credits
                  </a>
                </>
              ) : null}
            </p>
          ) : modelsError ? (
            <p role="alert" className="text-[13px] text-[var(--status-fail)]">
              {formatAiErrorSummary('provider_error', activeModel.providerLabel, modelsError)}
            </p>
          ) : (
            <p className="text-[12px] text-[var(--text-muted)]">Clears on refresh.</p>
          )}
        </Field>

        {aiLastError && aiLastError !== statusMessage ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-[var(--status-fail)]"
          >
            <span className="min-w-0 flex-1 break-words">
              {formatAiErrorSummary(
                /token cap/i.test(aiLastError) ? 'provider_error' : resolvedStatus,
                activeModel.providerLabel,
                aiLastError,
              )}
            </span>
            {onClearAiError ? (
              <Button variant="subtle" size="sm" type="button" onClick={onClearAiError}>
                Dismiss
              </Button>
            ) : null}
          </div>
        ) : null}
      </form>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Next request</div>
          <div className="mt-2 font-display text-[20px] font-semibold">
            {hasAnyKey ? activeModel.providerLabel : 'Not set'}
          </div>
          <div className="mt-1 font-mono-code text-[12px] text-[var(--text-muted)] break-all">
            {effectiveModelId}
          </div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Tokens logged</div>
          <div className="mt-2 font-display text-[24px] font-semibold tabular-nums">{totalTokens.toLocaleString()}</div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">{pct}% of cap</div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Cache hits</div>
          <div className="mt-2 font-display text-[24px] font-semibold tabular-nums text-[var(--status-pass)]">
            {cachedCount}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
            {logs.length} total requests
          </div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] text-[var(--text-muted)]">Estimated spend</div>
          <div className="mt-2 font-display text-[22px] font-semibold tabular-nums">{spendDisplay}</div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)]">{spendCaption}</div>
        </div>
      </div>

      {health?.officialBibleTitle ? (
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-4 flex flex-wrap items-center justify-between gap-2 text-[13px]">
          <span className="text-[var(--text-secondary)]">Built-in rule set</span>
          <span className="font-medium text-[var(--text-primary)]">{health.officialBibleTitle}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex items-center justify-between gap-4">
          <div>
            <div className="font-medium text-[var(--text-primary)]">Enable optional AI actions</div>
            <div className="text-[12px] text-[var(--text-muted)]">
              Regular audits always run without an API key or usage cost.
            </div>
          </div>
          <Switch
            checked={preferences?.aiEnabled ?? true}
            label="Enable optional AI actions"
            onCheckedChange={(checked) => void onSavePreferences({ aiEnabled: checked })}
          />
        </div>

        <form onSubmit={handleSaveLimit} className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <Field label="Token cap">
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
            Save cap
          </Button>
          <div className="w-full pt-1">
            <ProgressBar value={pct} label="AI token budget consumption" />
          </div>
        </form>
      </div>

      <section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="font-display text-[17px] font-semibold">AI request history</h2>
            {hasOtherModelsInHistory ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                Past requests keep the model they ran with. Next request uses {effectiveModelId}.
              </p>
            ) : null}
          </div>
          {historyModelOptions.length > 2 ? (
            <div className="w-full sm:w-56">
              <Select
                ariaLabel="Filter history by model"
                value={historyFilter}
                onValueChange={setHistoryFilter}
                options={historyModelOptions}
                className="w-full"
              />
            </div>
          ) : null}
        </div>
        {visibleLogs.length === 0 ? (
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-8 text-[13px] text-[var(--text-muted)]">
            {logs.length === 0
              ? 'No AI requests yet. Regular audits run locally with zero API cost.'
              : `No requests logged for ${historyFilter} yet.`}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Model</th>
                  <th className="px-4 py-3 font-medium">Cache</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                  <th className="px-4 py-3 font-medium text-right">Est. cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {visibleLogs.map((log) => (
                  <tr key={log.id} className="h-11">
                    <td className="px-4 font-medium text-[var(--text-primary)]">{log.operation}</td>
                    <td className="px-4 font-mono-code text-[12px] text-[var(--text-secondary)]">{log.model}</td>
                    <td className="px-4">
                      <StatusText status={log.cached ? 'Cached' : 'Fresh'} />
                    </td>
                    <td className="px-4 text-right font-mono-code tabular-nums">{log.totalTokens}</td>
                    <td className="px-4 text-right font-mono-code tabular-nums text-[var(--text-secondary)]">
                      {log.cached
                        ? '$0.00000'
                        : isCostReported(log)
                          ? `$${log.estimatedCostUsd.toFixed(5)}`
                          : 'Not reported'}
                    </td>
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

