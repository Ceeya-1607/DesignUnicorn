import { describe, expect, it } from 'vitest';
import {
  contrastRatio,
  isIconFont,
  parseColorToRgb,
  runDeterministicAudit,
} from './analyzer.ts';
import { parseDesignBible } from './bibleParser.ts';
import { OFFICIAL_DESIGN_BIBLE_TEXT } from './designBibleReference.ts';
import { filterSourceFiles } from './sourceFilter.ts';
import { parseGitHubRepoUrl, sanitizeArchivePath } from './zipIngest.ts';

describe('WCAG 2.1 contrast calculation', () => {
  it('computes 21:1 for black on white', () => {
    const black = parseColorToRgb('#000000')!;
    const white = parseColorToRgb('#ffffff')!;
    expect(contrastRatio(black, white)).toBeCloseTo(21, 1);
  });

  it('flags low-contrast CSS pairs deterministically', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/app.css',
        language: 'css',
        size: 120,
        lineCount: 4,
        content: '.muted { color: #cbd5e1; background: #ffffff; }',
      },
    ]);
    const contrastFinding = result.findings.find(
      (f) => f.category === 'Color & Contrast' && f.verificationStatus === 'Failed',
    );
    expect(contrastFinding).toBeDefined();
    expect(contrastFinding?.evidenceFile).toBe('src/app.css');
    expect(contrastFinding?.confidence).toBe('confirmed');
  });
});

describe('Official DesignUnicorn Design Bible checks', () => {
  it('parses REQUIRED, DEFAULT, OPTIONAL rules and UX law table rows', () => {
    const rules = parseDesignBible(OFFICIAL_DESIGN_BIBLE_TEXT, 'markdown');
    expect(rules.length).toBeGreaterThan(40);
    expect(rules.some((r) => r.classification === 'REQUIRED' && r.automatedCheckId === 'color-contrast')).toBe(true);
    expect(rules.some((r) => r.classification === 'REQUIRED' && r.automatedCheckId === 'reduced-motion')).toBe(true);
    expect(rules.some((r) => r.classification === 'DEFAULT' && r.automatedCheckId === 'input-font-size-16')).toBe(true);
    expect(rules.some((r) => r.category === 'UX Laws' && r.title.includes('Jakob'))).toBe(true);
    expect(rules.some((r) => r.classification === 'OPTIONAL')).toBe(true);
  });

  it('detects missing prefers-reduced-motion, small input text, and generic AI signals', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/App.tsx',
        language: 'tsx',
        size: 280,
        lineCount: 8,
        content: `
          export function Demo() {
            return (
              <div className="animate-pulse backdrop-blur-lg from-purple-500">
                <h1>Welcome back!</h1>
                <input className="text-sm" aria-label="Search" />
              </div>
            );
          }
        `,
      },
      {
        path: 'src/styles.css',
        language: 'css',
        size: 80,
        lineCount: 3,
        content: `body { font-family: 'Inter', sans-serif; color: #111111; background: #ffffff; }`,
      },
    ]);
    expect(result.findings.some((f) => f.ruleTitle.includes('prefers-reduced-motion') && f.verificationStatus === 'Failed')).toBe(true);
    expect(result.findings.some((f) => f.ruleTitle.includes('16px') && f.verificationStatus === 'Needs review')).toBe(true);
    expect(result.findings.some((f) => f.category === 'Generic AI Patterns' && f.verificationStatus === 'Needs review')).toBe(true);
  });
});

describe('Design Bible parser conflict detection', () => {
  it('distinguishes REQUIRED, DEFAULT, and OPTIONAL classifications', () => {
    const text = `
## Accessibility
- All images must include alt text.
- Form labels should be visibly placed above fields.
- Consider optional high-density views for desktop tables.
`;
    const rules = parseDesignBible(text, 'markdown');
    expect(rules.length).toBe(3);
    expect(rules[0].classification).toBe('REQUIRED');
    expect(rules[1].classification).toBe('DEFAULT');
    expect(rules[2].classification).toBe('OPTIONAL');
    expect(rules[0].automatedCheckId).toBe('missing-alt-text');
  });

  it('detects spacing grid conflicts', () => {
    const rules = parseDesignBible(
      '- Use a 4px grid spacing system everywhere.\n- Always apply an 8px grid spacing rhythm across panels.',
      'markdown',
    );
    expect(rules.some((r) => r.conflictNote.includes('Spacing grid conflict'))).toBe(true);
  });
});

describe('Archive & GitHub input validation', () => {
  it('rejects path traversal and node_modules paths', () => {
    expect(sanitizeArchivePath('../../etc/passwd')).toBeNull();
    expect(sanitizeArchivePath('node_modules/react/index.js')).toBeNull();
    expect(sanitizeArchivePath('src/components/Button.tsx')).toBe('src/components/Button.tsx');
  });

  it('parses valid GitHub URLs and rejects non-GitHub hosts', () => {
    expect(parseGitHubRepoUrl('https://github.com/vercel/next.js')).toEqual({
      owner: 'vercel',
      repo: 'next.js',
      branch: undefined,
    });
    expect(() => parseGitHubRepoUrl('http://127.0.0.1/owner/repo')).toThrow();
  });
});

describe('1. Source-only scanning, built CSS bundle, .gitignore, and native UI', () => {
  it('skips node_modules, dist, build, bundled native assets, minified files, built CSS bundle, and .gitignore entries while scanning hand-written native UI', () => {
    const files = [
      { path: '.gitignore', language: 'text', size: 40, lineCount: 2, content: 'generated/\n*.gen.tsx\n' },
      { path: 'node_modules/pkg/index.css', language: 'css', size: 60, lineCount: 1, content: '.x { padding: 13px; }' },
      { path: 'dist/index.css', language: 'css', size: 60, lineCount: 1, content: '.x { padding: 13px; }' },
      { path: 'build/app.css', language: 'css', size: 60, lineCount: 1, content: '.x { padding: 13px; }' },
      { path: 'generated/cache.css', language: 'css', size: 60, lineCount: 1, content: '.x { padding: 13px; }' },
      { path: 'src/theme.gen.tsx', language: 'tsx', size: 60, lineCount: 1, content: '<img src="a.png" />' },
      { path: 'src/vendor.min.css', language: 'css', size: 60, lineCount: 1, content: '.x{padding:13px;color:#ccc;background:#fff}' },
      {
        path: 'src/output.css',
        language: 'css',
        size: 160,
        lineCount: 2,
        content: '/*! tailwindcss v3.4.0 | MIT License | https://tailwindcss.com */\n.p-3{padding:.75rem}.bad{color:#ddd;background:#fff}',
      },
      {
        path: 'assets/index-Ab12Cd34.css',
        language: 'css',
        size: 100,
        lineCount: 1,
        content: '.bundled{color:#ddd;background:#fff;padding:13px}',
      },
      {
        path: 'android/app/src/main/assets/public/app.css',
        language: 'css',
        size: 60,
        lineCount: 1,
        content: '.web-bundle { padding: 13px; color: #ddd; background: #fff; }',
      },
      {
        path: 'ios/App/App/public/index.html',
        language: 'html',
        size: 60,
        lineCount: 1,
        content: '<img src="x.png" />',
      },
      {
        path: 'android/app/src/main/res/layout/activity_main.xml',
        language: 'xml',
        size: 120,
        lineCount: 3,
        content: '<LinearLayout>\n  <ImageView android:id="@+id/logo" android:src="@drawable/logo" />\n</LinearLayout>',
      },
      {
        path: 'ios/App/App/ContentView.swift',
        language: 'swift',
        size: 120,
        lineCount: 3,
        content: 'struct ContentView: View {\n  var body: some View { Image(systemName: "gear") }\n}',
      },
      {
        path: 'src/App.tsx',
        language: 'tsx',
        size: 90,
        lineCount: 2,
        content: 'export function App() { return <main><h1>Home</h1><img src="hero.png" alt="Hero" /></main>; }',
      },
    ];

    const filtered = filterSourceFiles(files);
    const keptPaths = filtered.scannableFiles.map((f) => f.path);
    expect(keptPaths).toEqual([
      'android/app/src/main/res/layout/activity_main.xml',
      'ios/App/App/ContentView.swift',
      'src/App.tsx',
    ]);

    const result = runDeterministicAudit(files);
    expect(result.skippedFilesCount).toBe(11);
    expect(result.findings.some((f) => f.evidenceFile === 'src/output.css')).toBe(false);
    expect(result.findings.some((f) => f.evidenceFile === 'assets/index-Ab12Cd34.css')).toBe(false);
    expect(result.findings.some((f) => f.evidenceFile === 'generated/cache.css')).toBe(false);
    expect(result.findings.some((f) => f.evidenceFile === 'android/app/src/main/assets/public/app.css')).toBe(false);
    expect(result.findings.some((f) => f.evidenceFile === 'ios/App/App/public/index.html')).toBe(false);
    expect(result.findings.some((f) => f.evidenceFile === 'android/app/src/main/res/layout/activity_main.xml')).toBe(true);
    expect(result.findings.some((f) => f.evidenceFile === 'ios/App/App/ContentView.swift')).toBe(true);
  });
});

describe('2. Clickable card with nested button', () => {
  it('never suggests wrapping parent in <button> or role="button" and suggests sibling controls instead', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/Card.tsx',
        language: 'tsx',
        size: 260,
        lineCount: 10,
        content: `
export function Card({ onOpen, onDelete }: { onOpen: () => void; onDelete: () => void }) {
  return (
    <div onClick={onOpen} className="card">
      <h3>Project Alpha</h3>
      <button type="button" onClick={(e) => { e.stopPropagation(); onDelete(); }}>
        Delete
      </button>
    </div>
  );
}
`,
      },
    ]);

    const nested = result.findings.find(
      (f) =>
        f.evidenceFile === 'src/Card.tsx' &&
        f.verificationStatus === 'Failed' &&
        f.description.toLowerCase().includes('interactive child'),
    );
    expect(nested).toBeDefined();
    expect(nested?.evidenceLine).toBe(4);
    expect(nested?.recommendedCorrection.toLowerCase()).toContain('sibling');
    expect(nested?.recommendedCorrection.toLowerCase()).not.toContain('replace with a semantic <button');
    expect(nested?.recommendedCorrection.toLowerCase()).not.toContain('role="button"');
    expect(nested?.mustNotBreak.length).toBeGreaterThan(10);
  });
});

describe('3. Click-outside backdrops', () => {
  it('never suggests a focusable <button> and recommends Escape handling when missing', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/ModalNoEscape.tsx',
        language: 'tsx',
        size: 180,
        lineCount: 7,
        content: `
export function Modal({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop fixed inset-0 bg-black/50" onClick={onClose} />
  );
}
`,
      },
    ]);

    const backdrop = result.findings.find(
      (f) => f.evidenceFile === 'src/ModalNoEscape.tsx' && f.ruleTitle.toLowerCase().includes('backdrop'),
    );
    expect(backdrop).toBeDefined();
    expect(backdrop?.verificationStatus).toBe('Failed');
    expect(backdrop?.recommendedCorrection.toLowerCase()).toContain('escape');
    expect(backdrop?.recommendedCorrection.toLowerCase()).toContain('non-focusable');
    expect(backdrop?.recommendedCorrection.toLowerCase()).not.toContain('replace with a semantic <button');
  });

  it('passes honestly when Escape key handling is already present', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/ModalWithEscape.tsx',
        language: 'tsx',
        size: 280,
        lineCount: 12,
        content: `
import { useEffect } from 'react';
export function Modal({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="fixed inset-0 bg-black/40" aria-hidden="true" onClick={onClose} />;
}
`,
      },
    ]);

    const backdrop = result.findings.find(
      (f) => f.evidenceFile === 'src/ModalWithEscape.tsx' && f.ruleTitle.toLowerCase().includes('backdrop'),
    );
    expect(backdrop).toBeDefined();
    expect(backdrop?.verificationStatus).toBe('Passed');
  });
});

describe('4. Report every matching instance', () => {
  it('reports all 3 missing-alt images and all 7 unlabeled buttons individually', () => {
    const buttons = Array.from({ length: 7 }, (_, i) => `      <button><svg id="icon-${i}" /></button>`).join('\n');
    const result = runDeterministicAudit([
      {
        path: 'src/Gallery.tsx',
        language: 'tsx',
        size: 400,
        lineCount: 15,
        content: [
          'export function Gallery() {',
          '  return (',
          '    <div>',
          '      <img src="one.png" />',
          '      <img src="two.png" />',
          '      <img src="three.png" />',
          buttons,
          '    </div>',
          '  );',
          '}',
        ].join('\n'),
      },
    ]);

    const missingAlts = result.findings.filter(
      (f) => f.category === 'Accessibility' && f.verificationStatus === 'Failed' && f.ruleTitle.toLowerCase().includes('alt'),
    );
    const unlabeledButtons = result.findings.filter(
      (f) =>
        f.category === 'Accessibility' &&
        f.verificationStatus === 'Failed' &&
        f.description.toLowerCase().includes('icon-only button'),
    );
    expect(missingAlts.map((f) => f.evidenceLine)).toEqual([4, 5, 6]);
    expect(unlabeledButtons.length).toBe(7);
  });
});

describe('5. Font check: exclude icon fonts/fallbacks and report unused loaded fonts', () => {
  it('excludes icon fonts and system fallbacks and reports Playfair Display as loaded-but-unused', () => {
    expect(isIconFont('Font Awesome 6 Free')).toBe(true);
    expect(isIconFont('Material Icons')).toBe(true);
    expect(isIconFont('tabler-icons')).toBe(true);
    expect(isIconFont('DM Sans')).toBe(false);

    const result = runDeterministicAudit([
      {
        path: 'index.html',
        language: 'html',
        size: 200,
        lineCount: 4,
        content: `<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;600&family=Playfair+Display:wght@700&display=swap" rel="stylesheet">`,
      },
      {
        path: 'src/app.css',
        language: 'css',
        size: 220,
        lineCount: 8,
        content: `
body { font-family: "DM Sans", system-ui, -apple-system, Arial, sans-serif; }
.fa { font-family: "Font Awesome 6 Free"; }
.icon { font-family: "Material Icons"; }
@font-face { font-family: "UnusedLocal"; src: url('/unused.woff2'); }
`,
      },
    ]);

    expect(result.tokenSummary.uniqueFontFamilies).toBe(1);
    expect(result.tokenSummary.unusedFontFamilies).toBe(2);

    const unused = result.findings.filter(
      (f) => f.verificationStatus === 'Needs review' && f.ruleTitle.toLowerCase().includes('unused'),
    );
    expect(unused.map((f) => f.observedResult).join(' ')).toContain('playfair display');
    expect(unused.map((f) => f.observedResult).join(' ')).toContain('unusedlocal');
    expect(unused.every((f) => f.classification === 'DEFAULT' && f.confidence === 'needs review')).toBe(true);
  });
});

describe('6. Spacing check: inline styles, CSS, Tailwind utilities, ignoring third-party CSS', () => {
  it('catches off-grid values in inline styles, first-party CSS, and arbitrary utilities while ignoring normalize.css', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/normalize.css',
        language: 'css',
        size: 120,
        lineCount: 3,
        content: '/*! normalize.css v8.0.1 */\nhtml { padding: 13px; margin: 7px; }',
      },
      {
        path: 'src/panel.css',
        language: 'css',
        size: 80,
        lineCount: 2,
        content: '.panel { padding: 13px; }',
      },
      {
        path: 'src/Panel.tsx',
        language: 'tsx',
        size: 200,
        lineCount: 5,
        content: `
export function Panel() {
  return <div className="gap-[6px]" style={{ padding: 13, marginTop: '10px' }}>Content</div>;
}
`,
      },
    ]);

    const spacingFindings = result.findings.filter(
      (f) => f.category === 'Spacing' && f.verificationStatus === 'Needs review',
    );
    expect(spacingFindings.some((f) => f.evidenceFile === 'src/normalize.css')).toBe(false);
    expect(spacingFindings.some((f) => f.evidenceFile === 'src/panel.css' && f.observedResult.includes('13px'))).toBe(true);
    expect(spacingFindings.some((f) => f.evidenceFile === 'src/Panel.tsx' && f.observedResult.includes('13px'))).toBe(true);
    expect(spacingFindings.some((f) => f.evidenceFile === 'src/Panel.tsx' && f.observedResult.includes('10px'))).toBe(true);
    expect(spacingFindings.some((f) => f.evidenceFile === 'src/Panel.tsx' && f.observedResult.includes('6px'))).toBe(true);
  });
});

describe('7. Confidence separate from severity and style preference classification ceiling', () => {
  it('assigns confidence to every finding and never labels style preferences REQUIRED', () => {
    const result = runDeterministicAudit(
      [
        {
          path: 'src/style.css',
          language: 'css',
          size: 80,
          lineCount: 2,
          content: '.box { padding: 13px; }',
        },
      ],
      [
        {
          id: 'r-style',
          bibleId: 'b-1',
          ruleKey: 'spacing-override',
          category: 'Spacing',
          title: 'Strict 4px spacing rule',
          description: 'Must use 4px grid.',
          originalWording: 'Must use 4px grid.',
          classification: 'REQUIRED',
          severity: 'high',
          checkType: 'deterministic',
          automatedCheckId: 'inconsistent-spacing',
          status: 'active',
        },
      ],
    );

    expect(result.findings.length).toBeGreaterThan(0);
    for (const f of result.findings) {
      expect(['confirmed', 'needs review']).toContain(f.confidence);
    }

    const spacingFinding = result.findings.find((f) => f.ruleId === 'r-style');
    expect(spacingFinding).toBeDefined();
    expect(spacingFinding?.classification).toBe('DEFAULT');
    expect(spacingFinding?.severity).toBe('high');
  });
});

describe('8. Prompt metadata completeness', () => {
  it('includes file, line, reason, and what must not break on every actionable finding', () => {
    const result = runDeterministicAudit([
      {
        path: 'src/Form.tsx',
        language: 'tsx',
        size: 160,
        lineCount: 5,
        content: `
export function Form() {
  return (
    <div>
      <img src="banner.png" />
      <input type="text" placeholder="Email" />
    </div>
  );
}
`,
      },
    ]);

    const actionable = result.findings.filter((f) => f.verificationStatus === 'Failed' || f.verificationStatus === 'Needs review');
    expect(actionable.length).toBeGreaterThan(0);
    for (const f of actionable) {
      expect(f.evidenceFile.length).toBeGreaterThan(0);
      expect(typeof f.evidenceLine).toBe('number');
      expect(f.description.length).toBeGreaterThan(10);
      expect(f.mustNotBreak.length).toBeGreaterThan(10);
    }
  });
});
