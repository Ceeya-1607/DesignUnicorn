import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  buildVibeSignPrompt,
  getVibeScoreTone,
  scanVibeCodedSigns,
  VIBE_SCORE_CAPTION,
  VIBE_SIGN_DEFINITIONS,
  type VibeSourceFile,
} from '../shared/vibeCodedScanner.ts';
import { VibeCodedSection } from '../src/components/VibeCodedSection';
import { FindingsView } from '../src/components/FindingsView';
import { runDeterministicAudit } from './analyzer.ts';
import type { AuditRecord, FindingRecord } from '../src/lib/types';

function makeBigUiFile(filePath: string, bodyLines: string[]): VibeSourceFile {
  const padding = Array.from({ length: 26 }, (_, i) => `  const row${i} = ${i};`);
  const content = ['export function Screen() {', ...padding, '  return (', ...bodyLines, '  );', '}'].join('\n');
  return { path: filePath, language: 'tsx', content };
}

describe('Deterministic Vibe score (0–100) and generic signs scanner', () => {
  it('maps Vibe score into 4 distinct color bands (29 green, middle good yellow, middle bad orange, 84 red)', () => {
    expect(getVibeScoreTone(null).band).toBe('insufficient');
    expect(getVibeScoreTone(0).band).toBe('green');
    expect(getVibeScoreTone(29).band).toBe('green');
    expect(getVibeScoreTone(29).textClass).toContain('#15803d');

    expect(getVibeScoreTone(30).band).toBe('yellow');
    expect(getVibeScoreTone(44).band).toBe('yellow');
    expect(getVibeScoreTone(49).band).toBe('yellow');
    expect(getVibeScoreTone(40).textClass).toContain('#a16207');

    expect(getVibeScoreTone(50).band).toBe('orange');
    expect(getVibeScoreTone(64).band).toBe('orange');
    expect(getVibeScoreTone(74).band).toBe('orange');
    expect(getVibeScoreTone(64).textClass).toContain('#c2410c');

    expect(getVibeScoreTone(75).band).toBe('red');
    expect(getVibeScoreTone(84).band).toBe('red');
    expect(getVibeScoreTone(100).band).toBe('red');
    expect(getVibeScoreTone(84).textClass).toContain('#b91c1c');
  });

  it('defines fixed weights totaling 100 and counts each sign type only once', () => {
    const totalWeight = VIBE_SIGN_DEFINITIONS.reduce((s, d) => s + d.weight, 0);
    expect(totalWeight).toBe(100);

    const repeatedOneSign = [
      makeBigUiFile('src/One.tsx', [
        '    <div className="from-purple-500 to-indigo-500">One</div>',
        '    <div className="from-purple-600 to-pink-500">Two</div>',
        '    <div className="from-blue-500 to-cyan-500">Three</div>',
      ]),
      makeBigUiFile('src/Two.tsx', [
        '    <div className="from-violet-500 to-fuchsia-500">Four</div>',
        '    <div className="from-purple-400 to-blue-400">Five</div>',
      ]),
    ];

    const report = scanVibeCodedSigns(repeatedOneSign);
    expect(report.enoughToScore).toBe(true);
    expect(report.score).toBe(12); // decorative-gradients weight = 12, counted once despite 5 occurrences across 2 files
    expect(report.caption).toBe(VIBE_SCORE_CAPTION);
    expect(report.activeSigns).toHaveLength(1);
    expect(report.activeSigns[0].id).toBe('decorative-gradients');
    expect(report.activeSigns[0].totalOccurrences).toBeGreaterThanOrEqual(5);
    expect(report.activeSigns[0].pointsContributed).toBe(12);
  });

  it('returns "Not enough to score" when too little UI code could be checked', () => {
    const emptyReport = scanVibeCodedSigns([]);
    expect(emptyReport.enoughToScore).toBe(false);
    expect(emptyReport.score).toBeNull();
    expect(emptyReport.scoreStatusLabel).toBe('Not enough to score');

    const nonUiReport = scanVibeCodedSigns([
      { path: 'server/db.ts', language: 'typescript', content: 'export const x = 1;\n'.repeat(40) },
    ]);
    expect(nonUiReport.enoughToScore).toBe(false);
    expect(nonUiReport.score).toBeNull();
    expect(nonUiReport.scoreStatusLabel).toBe('Not enough to score');

    const tinyUiReport = scanVibeCodedSigns([
      { path: 'src/Tiny.tsx', language: 'tsx', content: 'export const Tiny = () => <div className="from-purple-500">Hi</div>;' },
    ]);
    expect(tinyUiReport.enoughToScore).toBe(false);
    expect(tinyUiReport.score).toBeNull();
    expect(tinyUiReport.scoreStatusLabel).toBe('Not enough to score');
  });

  it('removes points when a deliberate sign is dismissed and restores them cleanly', () => {
    const files: VibeSourceFile[] = [
      makeBigUiFile('src/Hero.tsx', [
        '    <section className="from-purple-500 to-blue-500 backdrop-blur-xl">',
        '      <h1>Welcome back!</h1>',
        '      <Sparkles />',
        '    </section>',
      ]),
      {
        path: 'src/theme.css',
        language: 'css',
        content: [
          "body { font-family: 'Inter', sans-serif; color: #111; background: #fff; }",
          '.dot-grid { background-image: radial-gradient(#ddd 1px, transparent 1px); }',
          ...Array.from({ length: 15 }, (_, i) => `.u${i} { padding: ${i}px; }`),
        ].join('\n'),
      },
    ];

    const initial = scanVibeCodedSigns(files);
    expect(initial.enoughToScore).toBe(true);
    expect(initial.score).toBeGreaterThan(0);
    expect(initial.score).toBeLessThanOrEqual(100);

    const firstSign = initial.activeSigns[0];
    const afterDismiss = scanVibeCodedSigns(files, [firstSign.id]);
    expect(afterDismiss.score).toBe((initial.score ?? 0) - firstSign.weight);
    expect(afterDismiss.dismissedSigns.some((s) => s.id === firstSign.id && s.pointsContributed === 0)).toBe(true);
    expect(afterDismiss.activeSigns.some((s) => s.id === firstSign.id)).toBe(false);
  });

  it('never claims the app was made by AI and redacts secrets from Copy prompt output', () => {
    const leakKey = 'sk-proj-' + 'TestLeakSecretValue9876543210';
    const secretFile = makeBigUiFile('src/Leak.tsx', [
      `    // OPENAI_API_KEY=${leakKey}`,
      '    <div className="from-purple-500 to-pink-500">Welcome back!</div>',
    ]);
    const report = scanVibeCodedSigns([secretFile]);
    expect(report.enoughToScore).toBe(true);
    const sign = report.activeSigns[0];
    expect(sign).toBeDefined();

    const prompt = buildVibeSignPrompt('Acme App', sign);
    expect(prompt).toContain(sign.title);
    expect(prompt).toContain('Why it feels generic:');
    expect(prompt).toContain('What to try instead:');
    expect(prompt).toContain('src/Leak.tsx');
    expect(prompt).not.toContain(leakKey);

    const serializedCopy = [
      report.caption,
      report.methodologyNote,
      ...VIBE_SIGN_DEFINITIONS.map((d) => `${d.title} ${d.whyGeneric} ${d.whatToTryInstead}`),
    ]
      .join(' ')
      .toLowerCase();
    expect(serializedCopy).not.toContain('made by ai');
    expect(serializedCopy).not.toContain('written by ai');
    expect(serializedCopy).not.toContain('ai-generated');
  });
});

describe('VibeCodedSection UI and separation from audit findings', () => {
  it('renders Looks vibe coded?, Vibe score, caption, Copy prompt, Dismiss, and Not enough to score', () => {
    const richFiles: VibeSourceFile[] = [
      makeBigUiFile('src/Landing.tsx', [
        '    <div className="from-purple-500 to-indigo-500">',
        '      <h1>AI-powered workspace</h1>',
        '    </div>',
      ]),
      makeBigUiFile('src/Nav.tsx', [
        '    <aside className="backdrop-blur-xl shadow-xl">Nav</aside>',
      ]),
    ];

    const htmlCollapsed = renderToStaticMarkup(
      React.createElement(VibeCodedSection, {
        projectId: 'p1',
        projectName: 'Studio',
        files: richFiles,
      }),
    );
    expect(htmlCollapsed).toContain('Looks vibe coded?');
    expect(htmlCollapsed).toContain('Vibe score');
    expect(htmlCollapsed).toContain(VIBE_SCORE_CAPTION);
    expect(htmlCollapsed).toContain('View patterns (');
    expect(htmlCollapsed).not.toContain('Why it feels generic:');

    const htmlWithScore = renderToStaticMarkup(
      React.createElement(VibeCodedSection, {
        projectId: 'p1',
        projectName: 'Studio',
        files: richFiles,
        defaultExpanded: true,
      }),
    );

    expect(htmlWithScore).toContain('Looks vibe coded?');
    expect(htmlWithScore).toContain('Vibe score');
    expect(htmlWithScore).toContain(VIBE_SCORE_CAPTION);
    expect(htmlWithScore).toContain('Why it feels generic:');
    expect(htmlWithScore).toContain('What to try instead:');
    expect(htmlWithScore).toContain('Copy prompt');
    expect(htmlWithScore).toContain('Dismiss');
    expect(htmlWithScore).not.toContain('Few signs');
    expect(htmlWithScore).not.toContain('Some signs');
    expect(htmlWithScore).not.toContain('Many signs');

    const htmlInsufficient = renderToStaticMarkup(
      React.createElement(VibeCodedSection, {
        projectId: 'p2',
        projectName: 'Tiny',
        files: [],
      }),
    );
    expect(htmlInsufficient).toContain('Looks vibe coded?');
    expect(htmlInsufficient).toContain('Not enough to score');
    expect(htmlInsufficient).toContain(VIBE_SCORE_CAPTION);
  });

  it('keeps Generic AI Patterns excluded from FindingsView audit counts and prompt lists', () => {
    const sampleAudit: AuditRecord = {
      id: 'aud-1',
      ownerId: 'u1',
      projectId: 'p1',
      label: 'Run #1',
      mode: 'deterministic',
      status: 'completed',
      sourceFileCount: 2,
      assignedBibleIds: [],
      totalFindings: 2,
      passedCount: 1,
      failedCount: 1,
      needsReviewCount: 1,
      notApplicableCount: 0,
      unableToVerifyCount: 0,
      overriddenCount: 0,
      criticalCount: 0,
      highCount: 1,
      mediumCount: 0,
      lowCount: 1,
      compliancePct: 50,
      scoreFormula: '',
      visualVerificationStatus: 'Not run',
      aiTokensUsed: 0,
    };

    const items: FindingRecord[] = [
      {
        id: 'f-vibe',
        ownerId: 'u1',
        projectId: 'p1',
        auditId: 'aud-1',
        findingCode: 'FND-001',
        category: 'Generic AI Patterns',
        ruleTitle: 'Decorative radial glow / purple gradient',
        severity: 'low',
        classification: 'DEFAULT',
        checkSource: 'deterministic',
        description: 'Potential generic AI pattern: Decorative radial glow / purple gradient.',
        evidenceFile: 'src/Hero.tsx',
        evidenceLine: 12,
        evidenceExcerpt: '<div className="from-purple-500">',
        affectedComponent: 'Hero',
        expectedResult: 'Intentional palette.',
        observedResult: 'Decorative radial glow / purple gradient',
        recommendedCorrection: 'Use tonal surface.',
        verificationStatus: 'Needs review',
        overrideReason: '',
      },
      {
        id: 'f-real',
        ownerId: 'u1',
        projectId: 'p1',
        auditId: 'aud-1',
        findingCode: 'FND-002',
        category: 'Accessibility',
        ruleTitle: 'Images must include alt text',
        severity: 'high',
        classification: 'REQUIRED',
        checkSource: 'deterministic',
        description: 'Image tag lacks alt attribute.',
        evidenceFile: 'src/Hero.tsx',
        evidenceLine: 20,
        evidenceExcerpt: '<img src="hero.png" />',
        affectedComponent: 'Hero',
        expectedResult: 'Alt text present.',
        observedResult: 'Missing alt.',
        recommendedCorrection: 'Add descriptive alt attribute.',
        verificationStatus: 'Failed',
        overrideReason: '',
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(FindingsView, {
        projectName: 'Demo',
        files: [],
        audits: [sampleAudit],
        selectedAudit: sampleAudit,
        items,
        health: null,
        aiConfigured: false,
        aiEnabled: true,
        aiBusyKey: null,
        onSelectAudit: async () => {},
        onUpdateItemStatus: async () => {},
        onBuildPrompt: () => 'prompt',
        onRunAiBulk: async () => {},
        onRunAiSingle: async () => undefined,
        onNotify: () => {},
      }),
    );

    expect(html).toContain('Image has no alt description');
    expect(html).not.toContain('Decorative radial glow / purple gradient');
    expect(html).not.toContain('Generic AI Patterns');

    // Confirm audit compliancePct stays independent of Generic AI Patterns
    const audit = runDeterministicAudit([
      {
        path: 'src/Hero.tsx',
        language: 'tsx',
        size: 180,
        lineCount: 6,
        content: `
          export function Hero() {
            return <main><div className="from-purple-500 animate-pulse backdrop-blur-xl">Welcome back!</div><h1>Hi</h1></main>;
          }
        `,
      },
    ]);
    const hasVibeReview = audit.findings.some((f) => f.category === 'Generic AI Patterns');
    expect(hasVibeReview).toBe(true);
    expect(audit.findings.filter((f) => f.category === 'Generic AI Patterns').every((f) => f.verificationStatus === 'Needs review')).toBe(true);

    // Ensure App.tsx does not store dismissal keys directly inside its localStorage calls
    const appSrc = fs.readFileSync(path.join(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSrc).not.toContain('du-vibe-dismissed');
  });
});
