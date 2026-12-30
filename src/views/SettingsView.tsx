import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Button, Tabs, TabsContent, TabsList, TabsTrigger } from '../components/ui';
import { AiUsageView } from './AiUsageView';
import { captureOrigin, getViewportOriginPoint } from '../lib/originTracker';
import type {
  AiKeyVerificationState,
  AiProviderId,
  DiscoveredAiModel,
} from '../../shared/aiModels';
import type { AiUsageLogRecord, ServerHealth, UserPreference } from '../lib/types';

type SettingsSection = 'general' | 'ai';

interface SettingsViewProps {
  theme: 'light' | 'dark';
  accountLabel: string;
  isSignedIn: boolean;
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
  resetSignal?: number;
  onToggleTheme: (event?: React.MouseEvent<HTMLElement>) => Promise<void> | void;
  onSignOutOrIn: () => Promise<void>;
  onOpenLegal: (kind: 'privacy' | 'terms') => void;
  onSavePreferences: (
    updates: Partial<Pick<UserPreference, 'aiEnabled' | 'aiDailyTokenLimit'>>,
  ) => Promise<void>;
}

const SECTIONS: Array<{ id: SettingsSection; label: string; icon: IconName }> = [
  { id: 'general', label: 'General', icon: 'adjustments' },
  { id: 'ai', label: 'AI models & keys', icon: 'cpu' },
];

export function SettingsView({
  theme,
  accountLabel,
  isSignedIn,
  preferences,
  health,
  logs,
  selectedAiProvider,
  sessionApiKeys,
  selectedModels,
  availableModelsByProvider,
  modelsLoadingByProvider,
  modelsErrorByProvider,
  aiKeyStatuses,
  aiLastError,
  onSelectAiProvider,
  onSetSessionApiKey,
  onRemoveSessionApiKey,
  onChangeProviderModel,
  onFetchProviderModels,
  onTestAiConnection,
  onClearAiError,
  resetSignal,
  onToggleTheme,
  onSignOutOrIn,
  onOpenLegal,
  onSavePreferences,
}: SettingsViewProps) {
  const [desktopTab, setDesktopTab] = useState<SettingsSection>('general');
  const [mobileSection, setMobileSection] = useState<SettingsSection | null>(null);
  const pushedSettingsRef = useRef(false);

  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as { duSettings?: SettingsSection } | null;
      if (state?.duSettings === 'general' || state?.duSettings === 'ai') {
        pushedSettingsRef.current = true;
        setMobileSection(state.duSettings);
      } else {
        pushedSettingsRef.current = false;
        setMobileSection(null);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!resetSignal) return;
    setMobileSection(null);
    if (
      pushedSettingsRef.current &&
      typeof window !== 'undefined' &&
      (window.history.state as { duSettings?: string } | null)?.duSettings
    ) {
      pushedSettingsRef.current = false;
      window.history.back();
    } else {
      pushedSettingsRef.current = false;
    }
  }, [resetSignal]);

  const [mobileOrigin, setMobileOrigin] = useState<{ x: number; y: number }>({ x: 180, y: 180 });

  const openMobileSection = (sec: SettingsSection, event?: React.MouseEvent<HTMLElement>) => {
    const pt = getViewportOriginPoint(captureOrigin(event));
    setMobileOrigin(pt);
    if (typeof window !== 'undefined') {
      const currentState = window.history.state as { duSettings?: string } | null;
      if (!currentState?.duSettings) {
        window.history.pushState({ duSettings: sec }, '');
        pushedSettingsRef.current = true;
      } else {
        window.history.replaceState({ duSettings: sec }, '');
      }
    }
    setMobileSection(sec);
  };

  const closeMobileSection = () => {
    setMobileSection(null);
    if (
      pushedSettingsRef.current &&
      typeof window !== 'undefined' &&
      (window.history.state as { duSettings?: string } | null)?.duSettings
    ) {
      pushedSettingsRef.current = false;
      window.history.back();
    } else {
      pushedSettingsRef.current = false;
    }
  };

  const renderGeneral = () => (
    <div className="flex flex-col gap-4">
      <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)]">
        <div className="flex min-h-[68px] items-center justify-between gap-4 px-5 py-3">
          <div className="min-w-0">
            <div className="text-[12px] text-[var(--text-muted)]">Account</div>
            <div className="text-[15px] font-medium text-[var(--text-primary)] truncate">
              {accountLabel}
            </div>
          </div>
          <Button variant="secondary" size="sm" onClick={() => void onSignOutOrIn()}>
            {isSignedIn ? 'Sign out' : 'Sign in'}
          </Button>
        </div>

        <div className="flex min-h-[68px] items-center justify-between gap-4 px-5 py-3">
          <div>
            <div className="text-[15px] font-medium text-[var(--text-primary)]">Appearance</div>
            <div className="text-[13px] text-[var(--text-muted)]">
              {theme === 'light' ? 'Light mode' : 'Dark mode'}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            icon={theme === 'light' ? 'moon' : 'sun'}
            onClick={(e) => void onToggleTheme(e)}
          >
            {theme === 'light' ? 'Dark' : 'Light'}
          </Button>
        </div>
      </div>

      <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)]">
        <button
          type="button"
          onClick={() => onOpenLegal('privacy')}
          className="flex h-14 w-full items-center justify-between px-5 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
        >
          <span>Privacy Policy</span>
          <Icon name="chevron-right" size={16} className="text-[var(--text-muted)]" />
        </button>
        <button
          type="button"
          onClick={() => onOpenLegal('terms')}
          className="flex h-14 w-full items-center justify-between px-5 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
        >
          <span>Terms of Service</span>
          <Icon name="chevron-right" size={16} className="text-[var(--text-muted)]" />
        </button>
      </div>
    </div>
  );

  const renderSection = (sec: SettingsSection) => {
    if (sec === 'general') return renderGeneral();
    return (
      <AiUsageView
        preferences={preferences}
        health={health}
        logs={logs}
        selectedAiProvider={selectedAiProvider}
        sessionApiKeys={sessionApiKeys}
        selectedModels={selectedModels}
        availableModelsByProvider={availableModelsByProvider}
        modelsLoadingByProvider={modelsLoadingByProvider}
        modelsErrorByProvider={modelsErrorByProvider}
        aiKeyStatuses={aiKeyStatuses}
        aiLastError={aiLastError}
        onSelectAiProvider={onSelectAiProvider}
        onSetSessionApiKey={onSetSessionApiKey}
        onRemoveSessionApiKey={onRemoveSessionApiKey}
        onChangeProviderModel={onChangeProviderModel}
        onFetchProviderModels={onFetchProviderModels}
        onTestAiConnection={onTestAiConnection}
        onClearAiError={onClearAiError}
        onSavePreferences={onSavePreferences}
      />
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Phone drill-down view */}
      <div className="lg:hidden flex flex-col gap-5">
        {mobileSection ? (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Back to settings"
                onClick={closeMobileSection}
                className="inline-flex h-12 items-center gap-1.5 rounded-full bg-[var(--surface-subtle)] px-4 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
              >
                <Icon name="arrow-left" size={18} />
                <span>Settings</span>
              </button>
              <h1 className="font-display text-[22px] font-semibold tracking-tight">
                {SECTIONS.find((s) => s.id === mobileSection)?.label}
              </h1>
            </div>
            <div
              key={mobileSection}
              className="du-origin-panel"
              style={
                {
                  '--du-panel-origin-x': `${mobileOrigin.x}px`,
                  '--du-panel-origin-y': `${mobileOrigin.y}px`,
                } as React.CSSProperties
              }
            >
              {renderSection(mobileSection)}
            </div>
          </>
        ) : (
          <>
            <h1 className="font-display text-[26px] font-semibold tracking-tight">Settings</h1>
            <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)] overflow-hidden">
              {SECTIONS.map((sec) => (
                <button
                  key={sec.id}
                  type="button"
                  onClick={(e) => openMobileSection(sec.id, e)}
                  className="flex h-16 w-full items-center justify-between gap-4 px-5 text-left hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-3 text-[16px] font-medium text-[var(--text-primary)]">
                    <Icon name={sec.icon} size={19} className="text-[var(--text-secondary)]" />
                    <span>{sec.label}</span>
                  </span>
                  <Icon name="chevron-right" size={17} className="text-[var(--text-muted)]" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Desktop tabbed Settings */}
      <div className="hidden lg:flex flex-col gap-6">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Settings</h1>
        <Tabs value={desktopTab} onValueChange={(v) => setDesktopTab(v as SettingsSection)}>
          <TabsList>
            {SECTIONS.map((sec) => (
              <TabsTrigger key={sec.id} value={sec.id}>
                {sec.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {SECTIONS.map((sec) => (
            <TabsContent key={sec.id} value={sec.id} className="du-panel-enter mt-5">
              {renderSection(sec.id)}
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </div>
  );
}
