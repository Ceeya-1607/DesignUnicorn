import { useState } from 'react';
import { CodeComparisonBlock } from './CodeComparisonBlock';
import {
  collectCssVariables,
  parseColorToRgb,
  parseCssRules,
  resolveCssValue,
} from '../../shared/cssRules';
import { redactSecrets } from '../../shared/secretRedaction';
import type { BeforeAfterFixResult } from '../lib/codeFixEngine';
import type { ProjectFileRecord } from '../lib/types';

const ALLOWED_PREVIEW_PROPS = new Set([
  'color',
  'background',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'text-decoration',
  'text-align',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding-inline',
  'padding-block',
  'border',
  'border-width',
  'border-style',
  'border-color',
  'border-radius',
  'display',
  'align-items',
  'justify-content',
  'gap',
  'white-space',
]);

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeCssValue(raw: string): string {
  return raw
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .replace(/expression\s*\([^)]*\)/gi, 'none')
    .replace(/@import\b/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/<\/?/g, '')
    .replace(/[;{}]/g, '')
    .trim();
}

function sanitizeDeclarationsForPreview(
  ruleCode: string,
  cssVars: Map<string, string>,
  overrideColor?: string,
): { cssText: string; hasColor: boolean; background: string | null } {
  const parsed = parseCssRules(ruleCode, { skipFontFace: true, skipKeyframes: true });
  const rule = parsed[0];
  if (!rule) return { cssText: '', hasColor: false, background: null };

  const out: string[] = [];
  let hasColor = false;
  let background: string | null = null;

  for (const decl of rule.declarations) {
    if (!ALLOWED_PREVIEW_PROPS.has(decl.property)) continue;
    const rawVal = decl.property === 'color' && overrideColor ? overrideColor : decl.value;
    const resolved = resolveCssValue(rawVal, cssVars);
    const safeVal = sanitizeCssValue(resolved);
    if (!safeVal) continue;

    if (decl.property === 'color') hasColor = true;
    if (decl.property === 'background' || decl.property === 'background-color') {
      const colorToken = safeVal.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)\b/i);
      if (colorToken && parseColorToRgb(colorToken[1])) {
        background = colorToken[1];
      }
    }
    out.push(`${decl.property}: ${safeVal};`);
  }

  return { cssText: out.join(' '), hasColor, background };
}

function extractRealTextForSelector(
  selector: string | null,
  files: ProjectFileRecord[],
): { text: string; isApproximate: boolean } {
  if (!selector) return { text: 'Sample text', isApproximate: true };

  const classMatch = selector.match(/\.([A-Za-z_-][A-Za-z0-9_-]*)/);
  const idMatch = !classMatch ? selector.match(/#([A-Za-z_-][A-Za-z0-9_-]*)/) : null;
  const tagMatch =
    !classMatch && !idMatch ? selector.trim().match(/^([a-z][a-z0-9-]*)(?:[:.\s#]|$)/i) : null;

  const markupFiles = files.filter(
    (f) =>
      ['tsx', 'jsx', 'html'].includes((f.language || '').toLowerCase()) ||
      /\.(?:tsx|jsx|html)$/i.test(f.path),
  );

  for (const file of markupFiles) {
    const content = redactSecrets(file.content);

    if (classMatch) {
      const cls = classMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(
        `<([A-Za-z][A-Za-z0-9_.-]*)\\b[^>]*\\bclass(?:Name)?\\s*=\\s*["'][^"']*\\b${cls}\\b[^"']*["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
        'i',
      );
      const m = content.match(re);
      if (m) {
        const plain = m[2].replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
        if (plain.length > 0 && plain.length <= 80) {
          return { text: plain, isApproximate: false };
        }
      }
    } else if (idMatch) {
      const id = idMatch[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(
        `<([A-Za-z][A-Za-z0-9_.-]*)\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*>([\\s\\S]*?)<\\/\\1>`,
        'i',
      );
      const m = content.match(re);
      if (m) {
        const plain = m[2].replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
        if (plain.length > 0 && plain.length <= 80) {
          return { text: plain, isApproximate: false };
        }
      }
    } else if (tagMatch) {
      const tag = tagMatch[1].toLowerCase();
      if (tag !== 'body' && tag !== 'html' && tag !== 'div' && tag !== 'span') {
        const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i');
        const m = content.match(re);
        if (m) {
          const plain = m[1].replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
          if (plain.length > 0 && plain.length <= 80) {
            return { text: plain, isApproximate: false };
          }
        }
      }
    }
  }

  return { text: 'Sample text', isApproximate: true };
}

function resolveBoxBackground(
  ruleBg: string | null,
  cssFiles: ProjectFileRecord[],
  cssVars: Map<string, string>,
): { color: string; assumed: boolean } {
  if (ruleBg && parseColorToRgb(ruleBg)) {
    return { color: ruleBg, assumed: false };
  }
  for (const file of cssFiles) {
    const rules = parseCssRules(file.content, { skipFontFace: true, skipKeyframes: true });
    const bodyRule = rules.find((r) => /^(?:body|:root|html)$/i.test(r.selector.trim()));
    if (bodyRule) {
      const bgDecl = bodyRule.declarations.find(
        (d) => d.property === 'background-color' || d.property === 'background',
      );
      if (bgDecl) {
        const resolved = resolveCssValue(bgDecl.value, cssVars);
        const token = resolved.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)\b/i);
        if (token && parseColorToRgb(token[1])) {
          return { color: token[1], assumed: false };
        }
      }
    }
  }
  return { color: '#ffffff', assumed: true };
}

export function buildContrastPreviewSrcDoc(opts: {
  elementCss: string;
  boxBg: string;
  text: string;
  cssVars?: Map<string, string>;
}): string {
  const safeBg = sanitizeCssValue(opts.boxBg) || '#ffffff';
  const safeVars: string[] = [];
  if (opts.cssVars) {
    for (const [k, v] of opts.cssVars.entries()) {
      if (!/^--[a-zA-Z0-9_-]+$/.test(k)) continue;
      const sv = sanitizeCssValue(v);
      if (sv) safeVars.push(`${k}: ${sv};`);
    }
  }
  const safeRuleCss = opts.elementCss
    .replace(/url\s*\([^)]*\)/gi, 'none')
    .replace(/expression\s*\([^)]*\)/gi, 'none')
    .replace(/@import\b/gi, '')
    .replace(/javascript\s*:/gi, '')
    .replace(/<\/?/g, '');
  const escapedText = escapeHtml(redactSecrets(opts.text));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'; img-src 'none'; font-src 'none'; connect-src 'none';" />
<style>
  :root { ${safeVars.join(' ')} }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    background: ${safeBg};
    font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
    overflow: hidden;
  }
  body {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 12px;
  }
  .du-preview-el {
    display: inline-block;
    max-width: 100%;
    max-height: 96px;
    overflow: hidden;
    text-overflow: ellipsis;
    ${safeRuleCss}
  }
</style>
</head>
<body>
  <div class="du-preview-el">${escapedText}</div>
</body>
</html>`;
}

interface ContrastVisualPreviewProps {
  instanceId: string;
  filePath?: string;
  fixResult: BeforeAfterFixResult;
  files: ProjectFileRecord[];
  customPlaceholder: string;
  onCustomPlaceholderChange: (val: string) => void;
  copiedKey: string | null;
  onCopyOriginal: (code: string, copyKey: string) => void;
  onCopyFix: (code: string, copyKey: string) => void;
}

export function ContrastVisualPreview({
  instanceId,
  filePath,
  fixResult,
  files,
  customPlaceholder,
  onCustomPlaceholderChange,
  copiedKey,
  onCopyOriginal,
  onCopyFix,
}: ContrastVisualPreviewProps) {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [mobileTab, setMobileTab] = useState<'before' | 'after'>('before');

  const cssFiles = files.filter(
    (f) =>
      ['css', 'scss'].includes((f.language || '').toLowerCase()) ||
      /\.(?:css|scss)$/i.test(f.path),
  );
  const cssVars = collectCssVariables(cssFiles.map((f) => f.content));

  const selector = fixResult.contrastInfo?.selector || null;
  const beforePreview = sanitizeDeclarationsForPreview(fixResult.before.rawCode, cssVars);
  const afterSourceCode = fixResult.after ? fixResult.after.code : null;
  const afterPreview = afterSourceCode
    ? sanitizeDeclarationsForPreview(afterSourceCode, cssVars)
    : null;

  const canRender =
    !fixResult.snippetInvalidReason &&
    beforePreview.hasColor &&
    beforePreview.cssText.length > 0;

  const unavailableReason = fixResult.snippetInvalidReason
    ? fixResult.snippetInvalidReason
    : !beforePreview.hasColor
      ? 'Not enough styling to render this element (missing color declaration).'
      : 'Not enough styling to render this element.';

  const boxBgInfo = resolveBoxBackground(beforePreview.background, cssFiles, cssVars);
  const textInfo = extractRealTextForSelector(selector, files);

  const beforeRatio = fixResult.contrastInfo?.beforeRatio;
  const afterRatio = fixResult.contrastInfo?.afterRatio;

  const beforeCaption =
    beforeRatio != null ? `${beforeRatio.toFixed(2)}:1 fails` : 'Below 4.5:1 fails';
  const afterCaption =
    afterRatio != null
      ? `${afterRatio.toFixed(2)}:1 — 4.5:1 or higher passes`
      : fixResult.validationMessage || 'No accessible After fix could be generated.';

  const metaNotes: string[] = [];
  if (textInfo.isApproximate) metaNotes.push('Approximate');
  if (boxBgInfo.assumed) metaNotes.push('Background assumed');

  const beforeDoc = canRender
    ? buildContrastPreviewSrcDoc({
        elementCss: beforePreview.cssText,
        boxBg: boxBgInfo.color,
        text: textInfo.text,
        cssVars,
      })
    : '';

  const afterDoc =
    canRender && afterPreview && afterPreview.hasColor
      ? buildContrastPreviewSrcDoc({
          elementCss: afterPreview.cssText,
          boxBg: boxBgInfo.color,
          text: textInfo.text,
          cssVars,
        })
      : '';

  const renderBox = (srcDoc: string, label: string, caption: string, tone: 'fail' | 'pass' | 'muted') => {
    const captionColor =
      tone === 'fail'
        ? 'text-[var(--status-fail)]'
        : tone === 'pass'
          ? 'text-[var(--status-pass)]'
          : 'text-[var(--text-muted)]';

    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        {srcDoc ? (
          <div className="h-[120px] w-full overflow-hidden rounded-[8px] border border-[var(--divider)]">
            <iframe
              sandbox=""
              title={label}
              srcDoc={srcDoc}
              className="block h-full w-full border-0"
            />
          </div>
        ) : (
          <div className="flex h-[120px] w-full items-center justify-center rounded-[8px] border border-[var(--divider)] px-4 text-center text-[13px] text-[var(--text-muted)]">
            {fixResult.validationMessage || 'After preview not available.'}
          </div>
        )}
        <div className={`text-[13px] font-medium tabular-nums ${captionColor}`}>{caption}</div>
      </div>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {/* Small Preview / Code switch directly above the preview area */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-[var(--text-secondary)]">
          {viewMode === 'preview' ? 'Preview' : 'Code'}
        </span>
        <button
          type="button"
          aria-pressed={viewMode === 'code'}
          onClick={() => setViewMode((m) => (m === 'preview' ? 'code' : 'preview'))}
          className="inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-4 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
        >
          {viewMode === 'preview' ? 'Code' : 'Preview'}
        </button>
      </div>

      {viewMode === 'code' ? (
        fixResult.snippetInvalidReason ? (
          <p className="text-[13px] text-[var(--status-warn)]">{fixResult.snippetInvalidReason}</p>
        ) : (
          <CodeComparisonBlock
            instanceId={instanceId}
            filePath={filePath}
            fixResult={fixResult}
            customPlaceholder={customPlaceholder}
            onCustomPlaceholderChange={onCustomPlaceholderChange}
            copiedKey={copiedKey}
            onCopyOriginal={onCopyOriginal}
            onCopyFix={onCopyFix}
            mobileSide={mobileTab}
            onMobileSideChange={setMobileTab}
          />
        )
      ) : !canRender ? (
        <div className="flex flex-col gap-1 text-[14px]">
          <div className="font-medium text-[var(--text-primary)]">Preview not available</div>
          <div className="text-[13px] text-[var(--text-muted)]">{unavailableReason}</div>
        </div>
      ) : (
        <>
          {/* Phone (< lg): two-option 48px toggle, opens on Before, single 120px box */}
          <div className="lg:hidden flex flex-col gap-2.5">
            <div
              role="tablist"
              aria-label="Preview before and after"
              className="inline-flex h-12 w-full items-center rounded-[8px] border border-[var(--divider)] bg-[var(--surface-subtle)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'before'}
                onClick={() => setMobileTab('before')}
                className={`h-full flex-1 rounded-[6px] text-[14px] font-medium cursor-pointer ${
                  mobileTab === 'before'
                    ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Before
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileTab === 'after'}
                onClick={() => setMobileTab('after')}
                className={`h-full flex-1 rounded-[6px] text-[14px] font-medium cursor-pointer ${
                  mobileTab === 'after'
                    ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                After
              </button>
            </div>

            {mobileTab === 'before'
              ? renderBox(beforeDoc, 'Before contrast preview', beforeCaption, 'fail')
              : renderBox(
                  afterDoc,
                  'After contrast preview',
                  afterCaption,
                  afterDoc ? 'pass' : 'muted',
                )}
          </div>

          {/* Desktop (lg+): side-by-side 120px boxes, no toggle */}
          <div className="hidden lg:grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">Before</span>
              {renderBox(beforeDoc, 'Before contrast preview', beforeCaption, 'fail')}
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">After</span>
              {renderBox(
                afterDoc,
                'After contrast preview',
                afterCaption,
                afterDoc ? 'pass' : 'muted',
              )}
            </div>
          </div>

          {metaNotes.length > 0 ? (
            <div className="text-[12px] text-[var(--text-muted)]">{metaNotes.join(' · ')}</div>
          ) : null}
        </>
      )}
    </div>
  );
}
