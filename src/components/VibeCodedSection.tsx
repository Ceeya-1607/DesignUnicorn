import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, RollingNumber } from './ui';
import { Icon } from './Icon';
import { copyTextSafe } from '../lib/clipboard';
import { loadDismissedVibeSigns, saveDismissedVibeSigns } from '../lib/vibeDismissals';
import { redactSecrets } from '../../shared/secretRedaction';
import {
  buildVibeSignPrompt,
  formatSignWhereSummary,
  getVibeScoreTone,
  scanVibeCodedSigns,
  type VibeDetectedSign,
  type VibeSourceFile,
} from '../../shared/vibeCodedScanner';

export interface VibeCodedSectionProps {
  projectId: string;
  projectName: string;
  files: VibeSourceFile[];
  initialDismissedIds?: string[];
  defaultExpanded?: boolean;
  expandTrigger?: number;
  onNotify?: (message: string, tone?: 'neutral' | 'success' | 'error') => void;
}

export function VibeCodedSection({
  projectId,
  projectName,
  files,
  initialDismissedIds,
  defaultExpanded = false,
  expandTrigger = 0,
  onNotify,
}: VibeCodedSectionProps) {
  const [dismissedIds, setDismissedIds] = useState<string[]>(
    () => initialDismissedIds ?? loadDismissedVibeSigns(projectId),
  );
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [signsOpen, setSignsOpen] = useState(() => defaultExpanded || expandTrigger > 0);
  const [dismissedOpen, setDismissedOpen] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDismissedIds(initialDismissedIds ?? loadDismissedVibeSigns(projectId));
    setBreakdownOpen(false);
    setSignsOpen(defaultExpanded || expandTrigger > 0);
    setDismissedOpen(false);
  }, [projectId, initialDismissedIds, defaultExpanded]);

  useEffect(() => {
    if (expandTrigger > 0) {
      setSignsOpen(true);
    }
  }, [expandTrigger]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  const report = useMemo(() => scanVibeCodedSigns(files, dismissedIds), [files, dismissedIds]);
  const scoreTone = getVibeScoreTone(report.enoughToScore ? report.score : null);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
      copyTimerRef.current = null;
    }, 1600);
  };

  const handleCopyPrompt = async (sign: VibeDetectedSign) => {
    const buttonKey = `vibe-copy-${sign.id}`;
    const ok = await copyTextSafe(buildVibeSignPrompt(projectName, sign));
    if (!ok) {
      onNotify?.('Could not copy to clipboard.', 'error');
      return;
    }
    markCopied(buttonKey);
    onNotify?.(`Copied suggestion prompt for "${sign.title}".`, 'success');
  };

  const handleDismissSign = (sign: VibeDetectedSign) => {
    setDismissedIds((prev) => {
      if (prev.includes(sign.id)) return prev;
      const next = [...prev, sign.id];
      saveDismissedVibeSigns(projectId, next);
      return next;
    });
    onNotify?.(`Dismissed deliberate pattern (-${sign.weight} pts from Vibe score).`, 'neutral');
  };

  const handleRestoreSign = (sign: VibeDetectedSign) => {
    setDismissedIds((prev) => {
      const next = prev.filter((id) => id !== sign.id);
      saveDismissedVibeSigns(projectId, next);
      return next;
    });
    onNotify?.(`Restored pattern (+${sign.weight} pts to Vibe score).`, 'neutral');
  };

  return (
    <section
      aria-label="Looks vibe coded?"
      className="min-w-0 rounded-[var(--radius-xl)] bg-[var(--surface)] p-5 sm:p-6 flex flex-col gap-4"
    >
      {/* Header + Tappable Vibe Score */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex flex-col gap-1">
          <h2 className="font-display text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">
            Looks vibe coded?
          </h2>
          <p className="text-[13px] text-[var(--text-secondary)]">{report.caption}</p>
        </div>

        <button
          type="button"
          onClick={() => setBreakdownOpen((v) => !v)}
          aria-expanded={breakdownOpen}
          className={`flex min-h-12 shrink-0 items-center justify-between gap-3 rounded-[var(--radius-lg)] px-4 py-2 text-left transition-colors cursor-pointer ${scoreTone.softBgClass} ${scoreTone.hoverBgClass}`}
        >
          <div className="flex flex-col">
            <span className="text-[12px] font-medium text-[var(--text-muted)]">Vibe score</span>
            {report.enoughToScore && report.score !== null ? (
              <span className={`font-display text-[22px] font-semibold leading-tight tabular-nums ${scoreTone.textClass}`}>
                <RollingNumber value={report.score} />
                <span className="text-[14px] font-normal opacity-80"> / 100</span>
              </span>
            ) : (
              <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                {report.scoreStatusLabel}
              </span>
            )}
          </div>
          <Icon
            name={breakdownOpen ? 'chevron-down' : 'chevron-right'}
            size={16}
            className={report.enoughToScore && report.score !== null ? scoreTone.textClass : 'text-[var(--text-muted)]'}
          />
        </button>
      </div>

      {/* Tappable Vibe score breakdown panel */}
      {breakdownOpen ? (
        <div className="du-panel-enter rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] p-4 flex flex-col gap-3">
          <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
            {report.methodologyNote}
          </p>

          {!report.enoughToScore ? (
            <p className="text-[13px] text-[var(--text-primary)]">{report.insufficientReason}</p>
          ) : report.signs.length === 0 ? (
            <p className="text-[13px] text-[var(--text-primary)] tabular-nums">
              0 points across {report.scannableFileCount} UI files ({report.scannableLineCount} lines) — no Design Bible generic patterns found.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {report.signs.map((sign) => (
                <div
                  key={`breakdown-${sign.id}`}
                  className="flex items-baseline justify-between gap-3 text-[13px]"
                >
                  <span
                    className={`min-w-0 truncate ${
                      sign.dismissed
                        ? 'text-[var(--text-muted)] line-through'
                        : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {sign.title}
                    {sign.totalOccurrences > 1 ? ` (${sign.totalOccurrences} places, counted once)` : ''}
                  </span>
                  <span className="shrink-0 font-mono-code text-[12px] tabular-nums text-[var(--text-secondary)]">
                    {sign.dismissed ? `0 (dismissed -${sign.weight})` : `+${sign.weight}`}
                  </span>
                </div>
              ))}
              <div className="pt-1 flex items-baseline justify-between gap-3 text-[13px] font-semibold text-[var(--text-primary)] tabular-nums">
                <span>Total Vibe score</span>
                <span className={`font-mono-code ${scoreTone.textClass}`}>{report.score} / 100</span>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {/* Body */}
      {!report.enoughToScore ? (
        <p className="text-[14px] text-[var(--text-secondary)]">
          {report.insufficientReason}
        </p>
      ) : report.activeSigns.length === 0 ? (
        <p className="text-[14px] text-[var(--text-secondary)]">
          {report.dismissedSigns.length > 0
            ? 'All detected patterns have been dismissed as deliberate choices (0 / 100).'
            : 'No generic Design Bible signs found in the UI files checked.'}
        </p>
      ) : (
        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={() => setSignsOpen((v) => !v)}
            aria-expanded={signsOpen}
            className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] px-4 text-left text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
          >
            <span>
              {signsOpen
                ? `Hide patterns (${report.activeSigns.length})`
                : `View patterns (${report.activeSigns.length})`}
            </span>
            <Icon name={signsOpen ? 'chevron-down' : 'chevron-right'} size={16} className="text-[var(--text-muted)]" />
          </button>
          {signsOpen ? report.activeSigns.map((sign) => {
            const copyKey = `vibe-copy-${sign.id}`;
            const isCopied = copiedKey === copyKey;
            const firstExcerpt = sign.locations.find((l) => l.excerpt.trim().length > 0)?.excerpt || '';
            return (
              <article
                key={sign.id}
                className="min-w-0 rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] p-4 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-[15px] font-semibold text-[var(--text-primary)] break-words">
                    {sign.title}
                  </h3>
                  <span className="font-mono-code text-[12px] text-[var(--text-muted)] tabular-nums shrink-0">
                    +{sign.weight} pts
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <div className="font-mono-code text-[12px] text-[var(--text-secondary)] break-all">
                    Where: {formatSignWhereSummary(sign)}
                  </div>
                  {sign.locations.length > 1 ? (
                    <div className="font-mono-code text-[12px] text-[var(--text-muted)] break-all">
                      {sign.locations.map((loc) => `${loc.file}:${loc.line}`).join(', ')}
                    </div>
                  ) : null}
                  {firstExcerpt ? (
                    <pre className="mt-1 max-w-full overflow-x-auto rounded-[var(--radius-md)] bg-[var(--surface)] px-3 py-2 font-mono-code text-[12px] text-[var(--text-secondary)]">
                      {redactSecrets(firstExcerpt)}
                    </pre>
                  ) : null}
                </div>

                <div className="flex flex-col gap-1.5 text-[14px] leading-relaxed">
                  <p className="text-[var(--text-primary)] break-words">
                    <span className="font-medium text-[var(--text-secondary)]">Why it feels generic: </span>
                    {sign.whyGeneric}
                  </p>
                  <p className="text-[var(--text-primary)] break-words">
                    <span className="font-medium text-[var(--text-secondary)]">What to try instead: </span>
                    {sign.whatToTryInstead}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={isCopied ? 'check' : 'copy'}
                    iconClassName={isCopied ? 'du-icon-react text-[var(--status-pass)]' : ''}
                    onClick={() => void handleCopyPrompt(sign)}
                  >
                    {isCopied ? 'Copied prompt' : 'Copy prompt'}
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    icon="eye-off"
                    onClick={() => handleDismissSign(sign)}
                  >
                    Dismiss
                  </Button>
                </div>
              </article>
            );
          }) : null}
        </div>
      )}

      {/* Dismissed deliberate signs (collapsible, 0 pts) */}
      {report.dismissedSigns.length > 0 ? (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setDismissedOpen((v) => !v)}
            className="flex min-h-12 items-center justify-between gap-2 rounded-[var(--radius-lg)] px-2 text-left text-[13px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>Dismissed as deliberate ({report.dismissedSigns.length})</span>
            <Icon name={dismissedOpen ? 'chevron-down' : 'chevron-right'} size={15} />
          </button>
          {dismissedOpen ? (
            <div className="du-panel-enter flex flex-col gap-2">
              {report.dismissedSigns.map((sign) => (
                <div
                  key={`dismissed-${sign.id}`}
                  className="flex items-center justify-between gap-3 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3.5 py-2"
                >
                  <div className="min-w-0">
                    <div className="text-[14px] text-[var(--text-primary)] truncate">{sign.title}</div>
                    <div className="font-mono-code text-[12px] text-[var(--text-muted)] tabular-nums">
                      0 pts ({sign.weight} pts removed) · {formatSignWhereSummary(sign)}
                    </div>
                  </div>
                  <Button variant="subtle" size="sm" onClick={() => handleRestoreSign(sign)}>
                    Restore
                  </Button>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
