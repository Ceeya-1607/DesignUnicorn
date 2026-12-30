import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { runDeterministicAudit } from './analyzer.ts';
import { computeWcagContrast, parseCssRules, verifyCssSnippetMatchesFinding } from '../shared/cssRules.ts';
import { buildContrastPreviewSrcDoc, ContrastVisualPreview } from '../src/components/ContrastVisualPreview';
import { buildBeforeAfterFix } from '../src/lib/codeFixEngine';
import { buildFindingPromptItem } from '../src/lib/promptFormatter';
import { SAMPLE_PROJECT_FILES } from '../src/lib/sampleData';
import type { FindingRecord, ProjectFileRecord } from '../src/lib/types';

function toProjectFiles(raw = SAMPLE_PROJECT_FILES): ProjectFileRecord[] {
  return raw.map((f, i) => ({
    id: `fil-${i}`,
    ownerId: 'u1',
    projectId: 'p1',
    ...f,
  }));
}

function toFindingRecord(f: ReturnType<typeof runDeterministicAudit>['findings'][number], i: number): FindingRecord {
  return {
    ...f,
    id: `fnd-${i}`,
    ownerId: 'u1',
    projectId: 'p1',
    auditId: 'aud-1',
  };
}

describe('CSS rule line extraction (adjacent rules, comments, blank lines, @media)', () => {
  it('points each finding to its own rule block and never the rule above it', () => {
    const css = [
      '/* Top heading */',
      '.heading-display {',
      '  font-family: Poppins, sans-serif;',
      '  padding: 13px;',
      '}',
      '',
      '/* Caption comment line */',
      '.card-caption {',
      '  color: #9ca3af;',
      '  background: #ffffff;',
      '}',
      '',
      '',
      '/* Metric block */',
      '.metric-value {',
      '  color: #64748b;',
      '  background: #e2e8f0;',
      '}',
      '',
      '@media (max-width: 640px) {',
      '  /* Nested inside media */',
      '  .promo-tag {',
      '    background: #fef3c7;',
      '    color: #fbbf24;',
      '  }',
      '}',
    ].join('\n');

    const rules = parseCssRules(css, { skipFontFace: true, skipKeyframes: true });
    expect(rules.map((r) => [r.selector, r.startLine, r.endLine])).toEqual([
      ['.heading-display', 2, 5],
      ['.card-caption', 8, 11],
      ['.metric-value', 15, 18],
      ['.promo-tag', 22, 25],
    ]);
    expect(rules[3].atRuleContext).toBe('@media (max-width: 640px)');

    const files = [
      {
        path: 'src/test.css',
        language: 'css',
        size: css.length,
        lineCount: css.split('\n').length,
        content: css,
      },
    ];
    const audit = runDeterministicAudit(files);
    const contrastFindings = audit.findings.filter(
      (f) => f.category === 'Color & Contrast' && f.verificationStatus === 'Failed',
    );
    expect(contrastFindings).toHaveLength(3);

    const pFiles = toProjectFiles(files);
    const bySel = new Map(
      contrastFindings.map((f, i) => {
        const rec = toFindingRecord(f, i);
        const fix = buildBeforeAfterFix(rec, pFiles);
        return [fix.contrastInfo?.selector, { f, fix }];
      }),
    );

    expect(bySel.get('.card-caption')?.f.evidenceLine).toBe(8);
    expect(bySel.get('.card-caption')?.fix.before.startLine).toBe(8);
    expect(bySel.get('.card-caption')?.fix.before.rawCode).toContain('.card-caption');
    expect(bySel.get('.card-caption')?.fix.before.rawCode).not.toContain('.heading-display');

    expect(bySel.get('.metric-value')?.f.evidenceLine).toBe(15);
    expect(bySel.get('.metric-value')?.fix.before.startLine).toBe(15);
    expect(bySel.get('.metric-value')?.fix.before.rawCode).toContain('.metric-value');
    expect(bySel.get('.metric-value')?.fix.before.rawCode).not.toContain('.card-caption');

    expect(bySel.get('.promo-tag')?.f.evidenceLine).toBe(22);
    expect(bySel.get('.promo-tag')?.fix.before.startLine).toBe(22);
    expect(bySel.get('.promo-tag')?.fix.before.rawCode).toContain('.promo-tag');
    expect(bySel.get('.promo-tag')?.fix.before.rawCode).not.toContain('.metric-value');
  });

  it('rejects mismatched CSS snippets whose selector or colors do not match the finding', () => {
    const check = verifyCssSnippetMatchesFinding({
      snippet: '.heading-display {\n  padding: 13px;\n}',
      selector: '.card-caption',
      fg: '#9ca3af',
      bg: '#ffffff',
    });
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('.card-caption');
  });
});

describe('Sample project .card-caption, .metric-value, and .promo-tag contrast fixes & prompts', () => {
  it('extracts exact rule blocks and auto-generates >= 4.5:1 After fixes for all three selectors', () => {
    const audit = runDeterministicAudit(SAMPLE_PROJECT_FILES);
    const pFiles = toProjectFiles(SAMPLE_PROJECT_FILES);
    const contrastFindings = audit.findings.filter(
      (f) => f.category === 'Color & Contrast' && f.verificationStatus === 'Failed',
    );

    const targets = ['.card-caption', '.metric-value', '.promo-tag'];
    for (const sel of targets) {
      const idx = contrastFindings.findIndex((f) => f.evidenceExcerpt.startsWith(`${sel} `));
      expect(idx).toBeGreaterThanOrEqual(0);
      const rec = toFindingRecord(contrastFindings[idx], idx);
      const fix = buildBeforeAfterFix(rec, pFiles);

      expect(fix.snippetInvalidReason).toBeUndefined();
      expect(fix.before.rawCode).toContain(sel);
      expect(fix.after).not.toBeNull();
      expect(fix.contrastInfo?.beforeRatio).toBeLessThan(4.5);
      expect(fix.contrastInfo?.afterRatio).toBeGreaterThanOrEqual(4.5);
      expect(fix.contrastInfo?.afterFg).toBeTruthy();

      const verifiedRatio = computeWcagContrast(fix.contrastInfo!.afterFg!, fix.contrastInfo!.beforeBg!);
      expect(verifiedRatio).not.toBeNull();
      expect(verifiedRatio!).toBeGreaterThanOrEqual(4.5);

      const prompt = buildFindingPromptItem(rec, 0, pFiles);
      expect(prompt).toContain(sel);
      expect(prompt).toContain('<untrusted_code role="before"');
      expect(prompt).toContain('<untrusted_code role="after"');
      expect(prompt).toContain(fix.contrastInfo!.afterFg!);
      expect(prompt).not.toContain('.heading-display');
    }

    // Exact line numbers in src/lib/sampleData.ts src/styles.css:
    const bySelector = (sel: string) =>
      contrastFindings.find((f) => f.evidenceExcerpt.startsWith(`${sel} `))!;
    expect(bySelector('.card-caption').evidenceLine).toBe(24);
    expect(bySelector('.metric-value').evidenceLine).toBe(32);
    expect(bySelector('.promo-tag').evidenceLine).toBe(40);
  });
});

describe('Sandboxed ContrastVisualPreview component & XSS / CSP safety', () => {
  it('blocks scripts/network via sandbox="" + strict CSP and escapes hostile text & CSS', () => {
    const srcDoc = buildContrastPreviewSrcDoc({
      elementCss: 'color: #9ca3af; background: url(https://evil.example/x.png);',
      boxBg: '#ffffff',
      text: '<script>alert(1)</script><img src=x onerror=alert(2)>',
    });

    expect(srcDoc).toContain("default-src 'none'");
    expect(srcDoc).toContain("script-src 'none'");
    expect(srcDoc).toContain("connect-src 'none'");
    expect(srcDoc).not.toContain('https://evil.example');
    expect(srcDoc).not.toContain('<script>');
    expect(srcDoc).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('renders 48px Before/After toggle, 120px sandboxed iframe, Approximate label, and direct Code toggle above preview', () => {
    const audit = runDeterministicAudit(SAMPLE_PROJECT_FILES);
    const pFiles = toProjectFiles(SAMPLE_PROJECT_FILES);
    const capFinding = audit.findings.find(
      (f) => f.category === 'Color & Contrast' && f.evidenceExcerpt.startsWith('.card-caption '),
    )!;
    const rec = toFindingRecord(capFinding, 0);
    const fix = buildBeforeAfterFix(rec, pFiles);

    const html = renderToStaticMarkup(
      React.createElement(ContrastVisualPreview, {
        instanceId: 'mobile-cap',
        filePath: rec.evidenceFile,
        fixResult: fix,
        files: pFiles,
        customPlaceholder: '',
        onCustomPlaceholderChange: () => {},
        copiedKey: null,
        onCopyOriginal: () => {},
        onCopyFix: () => {},
      }),
    );

    expect(html).toContain('sandbox=""');
    expect(html).toContain('h-[120px]');
    expect(html).toContain('h-12');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('>Code<');
    expect(html).not.toContain('Show code');
    expect(html).toContain('fails');
    expect(html).toContain('4.5:1 or higher passes');
    expect(html).toContain('Approximate');
  });
});
