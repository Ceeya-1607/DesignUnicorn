import { useState } from 'react';
import { Button, Input } from './ui';
import { redactSecrets } from '../../shared/secretRedaction';
import { SYNTAX_CLASS_MAP, tokenizeCodeLines } from '../lib/codeHighlight';
import type { BeforeAfterFixResult, DiffLine } from '../lib/codeFixEngine';

interface CodeComparisonBlockProps {
  instanceId?: string;
  filePath?: string;
  fixResult: BeforeAfterFixResult;
  customPlaceholder: string;
  onCustomPlaceholderChange: (val: string) => void;
  copiedKey: string | null;
  onCopyOriginal: (code: string, copyKey: string) => void;
  onCopyFix: (code: string, copyKey: string) => void;
  mobileSide?: 'before' | 'after';
  onMobileSideChange?: (side: 'before' | 'after') => void;
}

function HighlightedTokens({ text, language }: { text: string; language: string }) {
  const lineTokens = tokenizeCodeLines(text, language)[0] || [];
  if (lineTokens.length === 0) return <span>{' '}</span>;
  return (
    <>
      {lineTokens.map((tok, idx) => (
        <span key={idx} className={SYNTAX_CLASS_MAP[tok.type]}>
          {tok.text}
        </span>
      ))}
    </>
  );
}

function renderBeforePanel(fixResult: BeforeAfterFixResult, highlightDeleted: boolean) {
  const { before, diffLines } = fixResult;
  const deletedNums = new Set(
    diffLines.filter((d) => d.type === 'del' && d.beforeLineNum != null).map((d) => d.beforeLineNum!),
  );
  const tokenLines = tokenizeCodeLines(before.rawCode, before.language);

  return (
    <div className="min-w-0 rounded-[var(--radius-md)] bg-[var(--code-bg)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5 text-[12px] text-[var(--text-muted)]">
        <span className="font-medium text-[var(--text-secondary)]">Before</span>
        <span className="font-mono-code truncate tabular-nums">
          {before.startLine === before.endLine
            ? `Line ${before.startLine}`
            : `Lines ${before.startLine}–${before.endLine}`}
        </span>
      </div>
      <pre className="w-full max-w-full overflow-x-auto pb-3 pt-1 font-mono-code text-[13px] leading-relaxed">
        <code className="block min-w-max">
          {before.lines.map((lineText, idx) => {
            const lineNum = before.startLine + idx;
            const isTarget = lineNum === before.targetLine;
            const isDeleted = highlightDeleted && deletedNums.has(lineNum);
            const tokens = tokenLines[idx] || [];
            const rowBg = isDeleted
              ? 'bg-[var(--diff-del-bg)]'
              : isTarget
                ? 'bg-[var(--code-line-hi)]'
                : '';

            return (
              <div key={lineNum} className={`flex items-baseline gap-2.5 px-3.5 ${rowBg}`}>
                <span className="w-8 shrink-0 select-none text-right text-[12px] text-[var(--text-muted)] tabular-nums">
                  {lineNum}
                </span>
                {highlightDeleted ? (
                  <span
                    className={`w-3 shrink-0 select-none text-center font-semibold ${
                      isDeleted ? 'text-[var(--diff-del-gutter)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {isDeleted ? '-' : ' '}
                  </span>
                ) : null}
                <span className="whitespace-pre">
                  {tokens.length > 0 ? (
                    tokens.map((tok, tIdx) => (
                      <span key={tIdx} className={SYNTAX_CLASS_MAP[tok.type]}>
                        {tok.text}
                      </span>
                    ))
                  ) : (
                    ' '
                  )}
                </span>
              </div>
            );
          })}
        </code>
      </pre>
    </div>
  );
}

function renderAfterDiffPanel(
  fixResult: BeforeAfterFixResult,
  unifiedMode: boolean,
) {
  const { before, after, diffLines } = fixResult;
  if (!after) return null;

  const addedNums = new Set(
    diffLines.filter((d) => d.type === 'add' && d.afterLineNum != null).map((d) => d.afterLineNum!),
  );
  const afterTokenLines = tokenizeCodeLines(after.code, before.language);

  const renderDiffRow = (d: DiffLine, idx: number) => {
    const isAdd = d.type === 'add';
    const isDel = d.type === 'del';
    const rowBg = isAdd
      ? 'bg-[var(--diff-add-bg)]'
      : isDel
        ? 'bg-[var(--diff-del-bg)]'
        : d.isTargetLine
          ? 'bg-[var(--code-line-hi)]'
          : '';
    const gutterColor = isAdd
      ? 'text-[var(--diff-add-gutter)]'
      : isDel
        ? 'text-[var(--diff-del-gutter)]'
        : 'text-[var(--text-muted)]';
    const displayNum = d.afterLineNum ?? d.beforeLineNum ?? '';

    return (
      <div key={`${d.type}-${idx}`} className={`flex items-baseline gap-2.5 px-3.5 ${rowBg}`}>
        <span className="w-8 shrink-0 select-none text-right text-[12px] text-[var(--text-muted)] tabular-nums">
          {displayNum}
        </span>
        <span className={`w-3 shrink-0 select-none text-center font-semibold ${gutterColor}`}>
          {isAdd ? '+' : isDel ? '-' : ' '}
        </span>
        <span className="whitespace-pre">
          <HighlightedTokens text={d.text} language={before.language} />
        </span>
      </div>
    );
  };

  return (
    <div className="min-w-0 rounded-[var(--radius-md)] bg-[var(--code-bg)] overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5 text-[12px] text-[var(--text-muted)]">
        <span className="font-medium text-[var(--text-secondary)]">
          {after.label ? after.label : 'After'}
        </span>
        <span className="font-mono-code truncate tabular-nums">
          {after.lines.length === 1
            ? `Line ${after.startLine}`
            : `Lines ${after.startLine}–${after.startLine + after.lines.length - 1}`}
        </span>
      </div>
      <pre className="w-full max-w-full overflow-x-auto pb-3 pt-1 font-mono-code text-[13px] leading-relaxed">
        <code className="block min-w-max">
          {unifiedMode
            ? diffLines.map((d, idx) => renderDiffRow(d, idx))
            : after.lines.map((lineText, idx) => {
                const lineNum = after.startLine + idx;
                const isAdded = addedNums.has(lineNum);
                const tokens = afterTokenLines[idx] || [];
                const rowBg = isAdded ? 'bg-[var(--diff-add-bg)]' : '';
                return (
                  <div key={lineNum} className={`flex items-baseline gap-2.5 px-3.5 ${rowBg}`}>
                    <span className="w-8 shrink-0 select-none text-right text-[12px] text-[var(--text-muted)] tabular-nums">
                      {lineNum}
                    </span>
                    <span
                      className={`w-3 shrink-0 select-none text-center font-semibold ${
                        isAdded ? 'text-[var(--diff-add-gutter)]' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {isAdded ? '+' : ' '}
                    </span>
                    <span className="whitespace-pre">
                      {tokens.length > 0 ? (
                        tokens.map((tok, tIdx) => (
                          <span key={tIdx} className={SYNTAX_CLASS_MAP[tok.type]}>
                            {tok.text}
                          </span>
                        ))
                      ) : (
                        ' '
                      )}
                    </span>
                  </div>
                );
              })}
        </code>
      </pre>
    </div>
  );
}

export function CodeComparisonBlock({
  instanceId = 'default',
  filePath,
  fixResult,
  customPlaceholder,
  onCustomPlaceholderChange,
  copiedKey,
  onCopyOriginal,
  onCopyFix,
  mobileSide,
  onMobileSideChange,
}: CodeComparisonBlockProps) {
  const [internalMobileView, setInternalMobileView] = useState<'before' | 'after'>('before');
  const mobileView = mobileSide ?? internalMobileView;
  const setMobileView = onMobileSideChange ?? setInternalMobileView;
  const hasAfter = Boolean(fixResult.after);
  const originalKey = `copy-original-${instanceId}`;
  const fixKey = `copy-fix-${instanceId}`;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {filePath ? (
        <div className="font-mono-code text-[12px] text-[var(--text-muted)] break-all">
          {filePath}
          {!fixResult.before.fromSourceFile ? ' (excerpt)' : ''}
        </div>
      ) : null}

      {/* Editable placeholder input for label / color when needed (never invent copy or colors) */}
      {fixResult.placeholderSpec ? (
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="du-fix-placeholder-input"
            className="text-[13px] font-medium text-[var(--text-secondary)]"
          >
            {fixResult.placeholderSpec.title}
          </label>
          <Input
            id="du-fix-placeholder-input"
            value={customPlaceholder}
            onChange={(e) => onCustomPlaceholderChange(e.target.value)}
            placeholder={fixResult.placeholderSpec.inputPlaceholder}
          />
          {fixResult.validationMessage ? (
            <span className="text-[13px] text-[var(--status-warn)] font-medium">
              {fixResult.validationMessage}
            </span>
          ) : fixResult.placeholderSpec.helperNote ? (
            <span className="text-[12px] text-[var(--text-muted)]">
              {fixResult.placeholderSpec.helperNote}
            </span>
          ) : null}
        </div>
      ) : fixResult.validationMessage ? (
        <div className="text-[13px] text-[var(--text-muted)]">{fixResult.validationMessage}</div>
      ) : null}

      {/* Phone (< lg): Before / After toggle instead of two columns */}
      {hasAfter ? (
        <div className="lg:hidden flex flex-col gap-3">
          <div
            role="tablist"
            aria-label="Compare before and after code"
            className="inline-flex w-full items-center gap-1 rounded-full bg-[var(--surface-subtle)] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === 'before'}
              onClick={() => setMobileView('before')}
              className={`min-h-12 flex-1 rounded-full px-4 text-[14px] font-medium transition-colors cursor-pointer ${
                mobileView === 'before'
                  ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              Before
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === 'after'}
              onClick={() => setMobileView('after')}
              className={`min-h-12 flex-1 rounded-full px-4 text-[14px] font-medium transition-colors cursor-pointer ${
                mobileView === 'after'
                  ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              After
            </button>
          </div>

          {mobileView === 'before'
            ? renderBeforePanel(fixResult, true)
            : renderAfterDiffPanel(fixResult, true)}
        </div>
      ) : (
        <div className="lg:hidden">{renderBeforePanel(fixResult, false)}</div>
      )}

      {/* Desktop (lg+): Two columns when After exists, full width Before otherwise */}
      <div className={`hidden lg:grid gap-3 ${hasAfter ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {renderBeforePanel(fixResult, hasAfter)}
        {hasAfter ? renderAfterDiffPanel(fixResult, false) : null}
      </div>

      {/* Copy original / Copy fix */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="secondary"
          icon={copiedKey === originalKey ? 'check' : 'copy'}
          iconClassName={copiedKey === originalKey ? 'du-icon-react text-[var(--status-pass)]' : ''}
          onClick={() => onCopyOriginal(redactSecrets(fixResult.before.rawCode), originalKey)}
        >
          {copiedKey === originalKey ? 'Copied original' : 'Copy original'}
        </Button>

        {fixResult.after ? (
          <Button
            variant="secondary"
            icon={copiedKey === fixKey ? 'check' : 'copy'}
            iconClassName={copiedKey === fixKey ? 'du-icon-react text-[var(--status-pass)]' : ''}
            onClick={() => onCopyFix(redactSecrets(fixResult.after!.code), fixKey)}
          >
            {copiedKey === fixKey ? 'Copied fix' : 'Copy fix'}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
