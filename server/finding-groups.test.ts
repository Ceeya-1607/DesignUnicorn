import { describe, expect, it } from 'vitest';
import { groupFindings } from '../src/lib/findingGroups';
import { buildFindingInstructions } from '../src/lib/promptFormatter';
import type { FindingRecord, ProjectFileRecord } from '../src/lib/types';

function makeFinding(overrides: Partial<FindingRecord>): FindingRecord {
  return {
    id: 'f-1',
    ownerId: 'u1',
    projectId: 'p1',
    auditId: 'a1',
    findingCode: 'FND-001',
    category: 'Accessibility',
    ruleTitle: 'Icon buttons require accessible labels',
    severity: 'high',
    classification: 'REQUIRED',
    checkSource: 'deterministic',
    description: 'Icon-only button is missing an accessible label.',
    evidenceFile: 'src/Header.tsx',
    evidenceLine: 10,
    evidenceExcerpt: '<button><Icon /></button>',
    affectedComponent: 'button',
    expectedResult: 'Button has an aria-label.',
    observedResult: 'No aria-label, title, or text content found inside icon button.',
    recommendedCorrection: 'Add aria-label describing the action (e.g., aria-label="Close dialog").',
    mustNotBreak: 'Preserve the button onClick handler, disabled state, and icon rendering.',
    verificationStatus: 'Failed',
    ...overrides,
  };
}

describe('Compiled finding groups across multiple files', () => {
  it('merges identical fixes across multiple files and lines into one group and one prompt item', () => {
    const f1 = makeFinding({
      id: 'f-1',
      findingCode: 'FND-001',
      evidenceFile: 'src/Header.tsx',
      evidenceLine: 12,
      evidenceExcerpt: '<button onClick={onClose}><CloseIcon /></button>',
    });
    const f2 = makeFinding({
      id: 'f-2',
      findingCode: 'FND-002',
      evidenceFile: 'src/Header.tsx',
      evidenceLine: 28,
      evidenceExcerpt: '<button onClick={onMenu}><MenuIcon /></button>',
    });
    const f3 = makeFinding({
      id: 'f-3',
      findingCode: 'FND-003',
      evidenceFile: 'src/Modal.tsx',
      evidenceLine: 9,
      evidenceExcerpt: '<button onClick={dismiss}><XIcon /></button>',
    });

    const files: ProjectFileRecord[] = [
      {
        id: 'file-1',
        ownerId: 'u1',
        projectId: 'p1',
        path: 'src/Header.tsx',
        language: 'tsx',
        size: 300,
        lineCount: 35,
        content: [
          ...Array.from({ length: 11 }, (_, i) => `// line ${i + 1}`),
          '<button onClick={onClose}><CloseIcon /></button>',
          ...Array.from({ length: 15 }, (_, i) => `// line ${i + 13}`),
          '<button onClick={onMenu}><MenuIcon /></button>',
        ].join('\n'),
      },
      {
        id: 'file-2',
        ownerId: 'u1',
        projectId: 'p1',
        path: 'src/Modal.tsx',
        language: 'tsx',
        size: 200,
        lineCount: 15,
        content: [
          ...Array.from({ length: 8 }, (_, i) => `// line ${i + 1}`),
          '<button onClick={dismiss}><XIcon /></button>',
        ].join('\n'),
      },
    ];

    const groups = groupFindings([f1, f2, f3]);
    expect(groups).toHaveLength(1);
    expect(groups[0].fileCount).toBe(2);
    expect(groups[0].occurrenceCount).toBe(3);
    expect(groups[0].locationLabel).toBe('2 files · 3 places');
    expect(groups[0].title).toBe('Icon button has no accessible label');

    const prompt = buildFindingInstructions('DemoApp', 'Accessible UI', [f1, f2, f3], files);
    const headings = prompt.match(/^### \d+\./gm) || [];
    expect(headings).toHaveLength(1);
    expect(prompt).toContain('### 1. [FND-001, FND-002, FND-003] Icon button has no accessible label');
    expect(prompt).toContain('Locations (3 places in 2 files)');
    expect(prompt).toContain('src/Header.tsx:12');
    expect(prompt).toContain('src/Header.tsx:28');
    expect(prompt).toContain('src/Modal.tsx:9');
    expect(prompt).toContain('untrusted_code');
  });

  it('normalizes title when different compact tap-target classes share the same fix', () => {
    const t1 = makeFinding({
      id: 't-1',
      findingCode: 'FND-010',
      category: 'Touch Targets',
      ruleTitle: 'Minimum 44px tap targets',
      description: 'Button may be smaller than 44px tap target.',
      observedResult: 'Detected compact Tailwind size/padding classes on <button>.',
      recommendedCorrection: 'Increase hit area with min-h-11 min-w-11 (or generous padding) while keeping the visual icon crisp.',
      evidenceFile: 'src/Toolbar.tsx',
      evidenceLine: 5,
      evidenceExcerpt: '<button className="h-8 w-8">A</button>',
    });
    const t2 = makeFinding({
      id: 't-2',
      findingCode: 'FND-011',
      category: 'Touch Targets',
      ruleTitle: 'Minimum 44px tap targets',
      description: 'Button may be smaller than 44px tap target.',
      observedResult: 'Detected compact Tailwind size/padding classes on <button>.',
      recommendedCorrection: 'Increase hit area with min-h-11 min-w-11 (or generous padding) while keeping the visual icon crisp.',
      evidenceFile: 'src/Card.tsx',
      evidenceLine: 18,
      evidenceExcerpt: '<button className="h-6 w-6">B</button>',
    });

    const groups = groupFindings([t1, t2]);
    expect(groups).toHaveLength(1);
    expect(groups[0].title).toBe('Button smaller than 44px tap target');
    expect(groups[0].locationLabel).toBe('2 files · 2 places');
  });

  it('formats same-file repeated occurrences cleanly without saying 1 files', () => {
    const a = makeFinding({ id: 'a', findingCode: 'FND-1', evidenceFile: 'src/Nav.tsx', evidenceLine: 4 });
    const b = makeFinding({ id: 'b', findingCode: 'FND-2', evidenceFile: 'src/Nav.tsx', evidenceLine: 12 });
    const groups = groupFindings([a, b]);
    expect(groups).toHaveLength(1);
    expect(groups[0].locationLabel).toBe('src/Nav.tsx · 2 places');
  });

  it('keeps distinct CSS contrast failures and distinct Generic AI tells separate', () => {
    const c1 = makeFinding({
      id: 'c-1',
      findingCode: 'FND-20',
      category: 'Color & Contrast',
      ruleTitle: 'Minimum text contrast 4.5:1',
      description: 'Color contrast ratio of 2.54:1 is below 4.5:1.',
      observedResult: '.promo-tag has 2.54:1 contrast.',
      evidenceFile: 'src/styles.css',
      evidenceLine: 4,
      evidenceExcerpt: '.promo-tag { color: #aaa; background: #fff; }',
      recommendedCorrection: 'Darken text color to at least 4.5:1.',
    });
    const c2 = makeFinding({
      id: 'c-2',
      findingCode: 'FND-21',
      category: 'Color & Contrast',
      ruleTitle: 'Minimum text contrast 4.5:1',
      description: 'Color contrast ratio of 3.10:1 is below 4.5:1.',
      observedResult: '.card-caption has 3.10:1 contrast.',
      evidenceFile: 'src/styles.css',
      evidenceLine: 12,
      evidenceExcerpt: '.card-caption { color: #888; background: #eee; }',
      recommendedCorrection: 'Darken text color to at least 4.5:1.',
    });

    expect(groupFindings([c1, c2])).toHaveLength(2);

    const g1 = makeFinding({
      id: 'g-1',
      findingCode: 'FND-30',
      category: 'Generic AI Patterns',
      verificationStatus: 'Needs review',
      ruleTitle: 'Avoid generic AI visual tells',
      observedResult: 'Neon glow box-shadow',
      recommendedCorrection: 'Keep if intentional, or swap for a quieter surface or custom brand treatment.',
    });
    const g2 = makeFinding({
      id: 'g-2',
      findingCode: 'FND-31',
      category: 'Generic AI Patterns',
      verificationStatus: 'Needs review',
      ruleTitle: 'Avoid generic AI visual tells',
      observedResult: 'Default purple gradient',
      recommendedCorrection: 'Keep if intentional, or swap for a quieter surface or custom brand treatment.',
    });

    expect(groupFindings([g1, g2])).toHaveLength(2);
  });

  it('never merges Failed and Needs review items into the same group', () => {
    const failed = makeFinding({ id: 's-1', verificationStatus: 'Failed' });
    const suggestion = makeFinding({ id: 's-2', verificationStatus: 'Needs review' });
    expect(groupFindings([failed, suggestion])).toHaveLength(2);
  });
});
