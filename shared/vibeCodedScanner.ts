import { isMinifiedOrBuiltBundle, isThirdPartyCssFile } from '../server/sourceFilter';
import { redactSecrets } from './secretRedaction';
import { sanitizeInlineUntrustedText, wrapUntrustedCodeFence } from './untrustedPrompt';

export interface VibeSourceFile {
  path: string;
  language: string;
  content: string;
}

export interface VibeSignLocation {
  file: string;
  line: number;
  excerpt: string;
}

export interface VibeSignDefinition {
  id: string;
  title: string;
  weight: number;
  whyGeneric: string;
  whatToTryInstead: string;
  bibleRef: string;
}

export interface VibeDetectedSign extends VibeSignDefinition {
  locations: VibeSignLocation[];
  totalOccurrences: number;
  dismissed: boolean;
  pointsContributed: number;
}

export interface VibeScoreReport {
  score: number | null;
  enoughToScore: boolean;
  scoreStatusLabel: string;
  insufficientReason: string;
  caption: string;
  methodologyNote: string;
  maxPossibleScore: number;
  scannableFileCount: number;
  scannableLineCount: number;
  signs: VibeDetectedSign[];
  activeSigns: VibeDetectedSign[];
  dismissedSigns: VibeDetectedSign[];
}

export const VIBE_SCORE_CAPTION = 'Measures common vibe-coded patterns, not who made it.';

export const VIBE_SCORE_METHODOLOGY =
  'Each Design Bible pattern type has a fixed weight (100 max) and counts once toward the Vibe score, so repeats across files do not inflate it.';

const SCANNABLE_LANGUAGES = new Set([
  'tsx',
  'jsx',
  'html',
  'css',
  'scss',
  'sass',
  'less',
  'vue',
  'svelte',
  'typescript',
  'javascript',
]);

const UI_LANGUAGES = new Set(['tsx', 'jsx', 'html', 'css', 'scss', 'sass', 'less', 'vue', 'svelte']);

/**
 * 10 pattern families derived strictly from Section 2 of the Design Bible
 * ("Signs of generic AI design"), with fixed weights summing to 100.
 */
export const VIBE_SIGN_DEFINITIONS: VibeSignDefinition[] = [
  {
    id: 'decorative-gradients',
    title: 'Decorative purple, blue, or rainbow gradients',
    weight: 12,
    bibleRef: 'Section 2: Colour and surface / Type (decorative gradients, gradient text)',
    whyGeneric:
      'Saturated multi-stop gradients and gradient headlines are common starter defaults when a screen lacks an intentional brand palette.',
    whatToTryInstead:
      'Use flat tonal surfaces from your palette and solid, high-contrast heading text unless a gradient serves a specific brand role.',
  },
  {
    id: 'glow-orbs-and-dot-grids',
    title: 'Decorative radial glow orbs, dot grids, or stripe accents',
    weight: 12,
    bibleRef: 'Section 2: Colour and surface (radial glow orbs, dot grids, coloured accent stripes)',
    whyGeneric:
      'Blurred radial blobs, dot-matrix backdrops, and thick colored card stripes often fill empty canvas space without adding hierarchy.',
    whatToTryInstead:
      'Remove ornamental backdrop blobs and grids so whitespace, spacing rhythm, and real product UI carry visual interest.',
  },
  {
    id: 'heavy-blur-or-shadow-walls',
    title: 'Heavy glass blur or drop shadows on every surface',
    weight: 10,
    bibleRef: 'Section 2: Colour and surface (heavy liquid glass or blur, drop shadows on everything)',
    whyGeneric:
      'Stacking frosted blur and deep box-shadows across static cards mimics template mockups instead of showing clear elevation levels.',
    whatToTryInstead:
      'Save blur for transient overlays over scrolling content and separate static sections with subtle surface tone steps.',
  },
  {
    id: 'reflexive-ai-fonts',
    title: 'Reflexive Inter, Geist, or Space Grotesk typeface',
    weight: 10,
    bibleRef: 'Section 2: Type and icons (reflexive use of Inter, Geist or Space Grotesk)',
    whyGeneric:
      'Inter, Geist, and Space Grotesk appear in most uncustomized code-generator templates when typography has not been chosen for the brand.',
    whatToTryInstead:
      'Choose fonts that fit your product character, or dismiss this suggestion if the typeface was picked intentionally.',
  },
  {
    id: 'sparkle-or-emoji-icons',
    title: 'Sparkle icons or emojis standing in for UI icons',
    weight: 10,
    bibleRef: 'Section 2: Type and icons (sparkles icons, emojis in place of icons)',
    whyGeneric:
      'Sparkle glyphs and raw emojis inside buttons or headings feel stock and rarely align with one consistent icon stroke weight.',
    whatToTryInstead:
      'Use crisp vector icons from a single icon set where an icon adds clarity, or drop decorative icons next to clear labels.',
  },
  {
    id: 'reflexive-lucide-icons',
    title: 'Default Lucide icon import',
    weight: 6,
    bibleRef: 'Section 2: Type and icons (reflexive use of Lucide icons)',
    whyGeneric:
      'Starter templates almost always import Lucide by default without checking whether it matches the product tone.',
    whatToTryInstead:
      'Keep and dismiss this if Lucide is deliberately your single icon set, or switch to a custom/matching icon family.',
  },
  {
    id: 'bento-or-nested-cards',
    title: 'Bento grid, three-card feature row, or nested cards',
    weight: 10,
    bibleRef: 'Section 2: Layout (three feature cards in a row, bento grids, cards inside cards)',
    whyGeneric:
      'Three-column teaser cards, bento boxes, and cards-inside-cards copy familiar template shells regardless of what the screen needs.',
    whatToTryInstead:
      'Flatten nested boxes into one container using spacing or dividers, and pick a layout shaped around real content.',
  },
  {
    id: 'cliche-ai-copy',
    title: 'Template headlines, slogans, or checkmark walls',
    weight: 12,
    bibleRef: 'Section 2: Copy ("AI-powered", "Welcome back!", "it\'s not X, it\'s Y", checkmark walls)',
    whyGeneric:
      'Lines like "AI-powered", "Welcome back!", contrast slogans, and checkmark bullet lists sound generic instead of explaining what the product does.',
    whatToTryInstead:
      'Replace filler slogans with plain, concrete statements describing the user action or real product state.',
  },
  {
    id: 'overused-em-dashes',
    title: 'Frequent em dashes (—) in interface copy',
    weight: 6,
    bibleRef: 'Section 2: Copy (overused em dashes)',
    whyGeneric:
      'Long chains of em-dash clauses in headings and helper copy are a common prose habit in template marketing text.',
    whatToTryInstead:
      'Break long thoughts into crisp standalone sentences or standard punctuation.',
  },
  {
    id: 'endless-loops-or-hover-everywhere',
    title: 'Endless idle animations, sliding arrows, or hover lift on everything',
    weight: 12,
    bibleRef: 'Section 2: Motion (hover effects on everything, animated arrows, endless loops)',
    whyGeneric:
      'Idle pulsing badges, bouncing arrows, and hover-zoom on every card add constant visual chatter without functional feedback.',
    whatToTryInstead:
      'Reserve motion for real state changes and direct taps, and keep static content calm.',
  },
];

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

function excerptAt(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  const target = lines[Math.max(0, lineNumber - 1)] || '';
  return redactSecrets(target.trim().slice(0, 220));
}

function isScannableUiFile(file: VibeSourceFile): boolean {
  const lang = (file.language || '').toLowerCase();
  const pathLower = file.path.toLowerCase();
  const looksLikeUiPath =
    /\.(tsx|jsx|html?|css|scss|sass|less|vue|svelte)$/.test(pathLower) ||
    /(?:tailwind\.config|index\.html)/i.test(pathLower);
  if (!SCANNABLE_LANGUAGES.has(lang) && !looksLikeUiPath) return false;
  if (!UI_LANGUAGES.has(lang) && !looksLikeUiPath) return false;
  if (isMinifiedOrBuiltBundle(file.path, file.content)) return false;
  if (['css', 'scss', 'sass', 'less'].includes(lang) && isThirdPartyCssFile(file.path, file.content)) {
    return false;
  }
  if (/^(?:node_modules|dist|build|coverage|\.next)\//i.test(file.path)) return false;
  return true;
}

function findPatternHits(
  files: VibeSourceFile[],
  regexFactory: () => RegExp,
  options?: { maxPerFile?: number; skipFileIf?: (file: VibeSourceFile) => boolean },
): { locations: VibeSignLocation[]; totalOccurrences: number } {
  const locations: VibeSignLocation[] = [];
  let totalOccurrences = 0;
  const maxPerFile = options?.maxPerFile ?? 3;

  for (const file of files) {
    if (options?.skipFileIf?.(file)) continue;
    const re = regexFactory();
    let hitCountInFile = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(file.content)) !== null) {
      totalOccurrences += 1;
      if (hitCountInFile < maxPerFile) {
        const line = lineNumberAt(file.content, m.index);
        if (!locations.some((loc) => loc.file === file.path && loc.line === line)) {
          locations.push({
            file: file.path,
            line,
            excerpt: excerptAt(file.content, line),
          });
        }
        hitCountInFile += 1;
      }
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }

  return { locations, totalOccurrences };
}

function detectFileSignals(fileList: VibeSourceFile[]): Map<string, { locations: VibeSignLocation[]; totalOccurrences: number }> {
  const results = new Map<string, { locations: VibeSignLocation[]; totalOccurrences: number }>();

  const markupFiles = fileList.filter((f) => /\.(tsx|jsx|html?|vue|svelte)$/i.test(f.path) || ['tsx', 'jsx', 'html', 'vue', 'svelte'].includes(f.language.toLowerCase()));

  // 1. Decorative purple / blue / rainbow gradients & gradient text
  results.set(
    'decorative-gradients',
    findPatternHits(
      fileList,
      () =>
        /(?:\b(?:from|via|to)-(?:purple|violet|fuchsia|indigo|blue|cyan|pink)-\d{2,3}\b|\bbg-gradient-to-(?:r|l|tr|br|bl|tl|t|b)\b[^"'`\n]{0,80}\b(?:purple|violet|indigo|blue|pink|fuchsia|cyan)\b|\bbg-clip-text\b[^"'`\n]{0,50}\btext-transparent\b|\blinear-gradient\([^)]*(?:#[0-9a-f]{3,8}|purple|indigo|violet|blue|cyan|magenta|hsl\())/gi,
      { maxPerFile: 2 },
    ),
  );

  // 2. Radial glow orbs, dot grids, colored accent stripes
  results.set(
    'glow-orbs-and-dot-grids',
    findPatternHits(
      fileList,
      () =>
        /(?:\bradial-gradient\s*\(|\bbg-\[radial-gradient|\b(?:dot-grid|bg-grid|bg-dots)\b|\bbg-[a-z-]+-(?:400|500)\/\d{1,2}\b[^"\n]{0,80}\bblur-(?:2xl|3xl|\[)|\b(?:border-l-4|border-t-4)\s+border-(?:purple|indigo|blue|violet|emerald|amber|pink)-\d{3}\b)/gi,
      { maxPerFile: 2 },
    ),
  );

  // 3. Heavy glassmorphism / widespread shadows
  results.set(
    'heavy-blur-or-shadow-walls',
    findPatternHits(
      fileList,
      () =>
        /(?:\bbackdrop-blur-(?:md|lg|xl|2xl|3xl)\b|backdrop-filter\s*:\s*blur\s*\(|(?:\bshadow-(?:lg|xl|2xl)\b))/gi,
      {
        maxPerFile: 2,
        skipFileIf: (file) => {
          // Only trigger shadow-lg/xl if blur is used OR >= 3 shadow-md/lg/xl classes exist in the file
          const hasBlur = /\bbackdrop-blur-(?:md|lg|xl|2xl|3xl)\b|backdrop-filter\s*:\s*blur\s*\(/i.test(file.content);
          if (hasBlur) return false;
          const shadows = file.content.match(/\bshadow-(?:md|lg|xl|2xl)\b/g) || [];
          return shadows.length < 3;
        },
      },
    ),
  );

  // 4. Reflexive Inter / Geist / Space Grotesk font declaration
  results.set(
    'reflexive-ai-fonts',
    findPatternHits(
      fileList,
      () => /(?:font-family\s*:\s*['"]?(?:Inter|Geist|Space Grotesk)\b|\bfont-\[(?:['"]?(?:Inter|Geist|Space_Grotesk|Space Grotesk))|\b(?:Inter|Geist|Space_Grotesk)\s*\(\s*\{)/gi,
      { maxPerFile: 2 },
    ),
  );

  // 5. Sparkle icons or emojis in UI
  results.set(
    'sparkle-or-emoji-icons',
    findPatternHits(
      markupFiles,
      () => /(?:<\s*(?:Sparkles|Sparkle)\b|\bfa-sparkles?\b|[✨🚀⚡🎯🔥🪄💡🎉])/g,
      { maxPerFile: 2 },
    ),
  );

  // 6. Reflexive Lucide icon import
  results.set(
    'reflexive-lucide-icons',
    findPatternHits(
      fileList,
      () => /\bfrom\s+['"]lucide-react['"]/g,
      { maxPerFile: 1 },
    ),
  );

  // 7. Bento grids / 3-column feature rows / nested cards
  results.set(
    'bento-or-nested-cards',
    findPatternHits(
      markupFiles,
      () => /(?:\bbento[-_a-z]*\b|\b(?:lg:|md:)?grid-cols-3\b[^"\n]{0,80}\bgap-|(?:card|rounded-(?:lg|xl|2xl))[^>\n]{0,120}(?:shadow|border)[\s\S]{0,220}?(?:rounded-(?:lg|xl|2xl))[^>\n]{0,120}(?:shadow|border))/gi,
      { maxPerFile: 2 },
    ),
  );

  // 8. Template AI copy clichés ("AI-powered", "Welcome back!", "it's not X, it's Y", checkmark walls, repeated CTAs)
  const copyHits = findPatternHits(
    markupFiles,
    () =>
      /(?:\bAI-powered\b|\bWelcome back!\b|\b[Ii]t['’]s not\b[^.<\n]{2,40}\bit['’]s\b|(?:[✓✅✔]\s*[A-Za-z][^\n<]{2,60}(?:\n\s*[^\n<]*[✓✅✔]){2,}))/g,
    { maxPerFile: 2 },
  );
  // Also check repeated identical CTA button labels across 3-tier cards ("Get Started" / "Start Free" x3+)
  for (const file of markupFiles) {
    const ctaMatches = file.content.match(/>\s*(?:Get Started|Start Free|Choose Plan)\s*<\//gi) || [];
    if (ctaMatches.length >= 3) {
      const idx = file.content.search(/>\s*(?:Get Started|Start Free|Choose Plan)\s*<\//i);
      const line = idx >= 0 ? lineNumberAt(file.content, idx) : 1;
      copyHits.totalOccurrences += ctaMatches.length;
      if (!copyHits.locations.some((l) => l.file === file.path && l.line === line)) {
        copyHits.locations.push({
          file: file.path,
          line,
          excerpt: excerptAt(file.content, line),
        });
      }
    }
  }
  results.set('cliche-ai-copy', copyHits);

  // 9. Overused em dashes in markup text nodes (only when >= 3 in a file or project)
  const emDashHits = findPatternHits(
    markupFiles,
    () => />\s*[^<>{}\n]{0,80}—[^<>{}\n]{1,80}</g,
    { maxPerFile: 3 },
  );
  if (emDashHits.totalOccurrences < 3) {
    results.set('overused-em-dashes', { locations: [], totalOccurrences: 0 });
  } else {
    results.set('overused-em-dashes', emDashHits);
  }

  // 10. Endless loops (outside skeletons), animated arrows, hover lift on everything
  const motionHits: VibeSignLocation[] = [];
  let motionCount = 0;
  for (const file of fileList) {
    const isSkeletonContext = /\b(?:skeleton|loading|placeholder|spinner|shimmer)\b/i.test(
      `${file.path} ${file.content}`,
    );
    const matches: Array<{ idx: number }> = [];
    const loopRe = /\banimate-(?:pulse|bounce)\b|animation\s*:[^;\n]*\binfinite\b/gi;
    let m: RegExpExecArray | null;
    while ((m = loopRe.exec(file.content)) !== null) {
      if (isSkeletonContext && /animate-pulse/i.test(m[0])) continue;
      matches.push({ idx: m.index });
    }
    const arrowRe = /\bgroup-hover:translate-x-|\bhover:-translate-y-|\bhover:scale-10[2-9]\b/g;
    while ((m = arrowRe.exec(file.content)) !== null) {
      matches.push({ idx: m.index });
    }
    for (const hit of matches.slice(0, 2)) {
      const line = lineNumberAt(file.content, hit.idx);
      if (!motionHits.some((l) => l.file === file.path && l.line === line)) {
        motionHits.push({
          file: file.path,
          line,
          excerpt: excerptAt(file.content, line),
        });
      }
    }
    motionCount += matches.length;
  }
  results.set('endless-loops-or-hover-everywhere', {
    locations: motionHits,
    totalOccurrences: motionCount,
  });

  return results;
}

export function scanVibeCodedSigns(
  files: VibeSourceFile[],
  dismissedIds: Iterable<string> = [],
): VibeScoreReport {
  const dismissedSet = new Set(dismissedIds);
  const scannableFiles = files.filter(isScannableUiFile);
  const scannableFileCount = scannableFiles.length;
  const scannableLineCount = scannableFiles.reduce((sum, f) => {
    const nonEmpty = f.content
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0).length;
    return sum + nonEmpty;
  }, 0);

  const maxPossibleScore = VIBE_SIGN_DEFINITIONS.reduce((sum, d) => sum + d.weight, 0);

  // Require enough UI/style code to evaluate honestly instead of scoring a stub or non-UI repo
  const enoughToScore =
    (scannableFileCount >= 2 && scannableLineCount >= 15) ||
    (scannableFileCount === 1 && scannableLineCount >= 25);

  if (!enoughToScore) {
    const insufficientReason =
      scannableFileCount === 0
        ? 'No UI markup or stylesheet files were found to inspect.'
        : `Only ${scannableLineCount} line${scannableLineCount === 1 ? '' : 's'} across ${scannableFileCount} UI file${scannableFileCount === 1 ? '' : 's'} could be checked.`;

    return {
      score: null,
      enoughToScore: false,
      scoreStatusLabel: 'Not enough to score',
      insufficientReason,
      caption: VIBE_SCORE_CAPTION,
      methodologyNote: VIBE_SCORE_METHODOLOGY,
      maxPossibleScore,
      scannableFileCount,
      scannableLineCount,
      signs: [],
      activeSigns: [],
      dismissedSigns: [],
    };
  }

  const hitsBySign = detectFileSignals(scannableFiles);
  const signs: VibeDetectedSign[] = [];

  for (const def of VIBE_SIGN_DEFINITIONS) {
    const hit = hitsBySign.get(def.id);
    if (!hit || hit.locations.length === 0) continue;
    const dismissed = dismissedSet.has(def.id);
    signs.push({
      ...def,
      locations: hit.locations,
      totalOccurrences: hit.totalOccurrences,
      dismissed,
      pointsContributed: dismissed ? 0 : def.weight,
    });
  }

  const rawScore = signs.reduce((sum, s) => sum + s.pointsContributed, 0);
  const score = Math.max(0, Math.min(100, rawScore));

  return {
    score,
    enoughToScore: true,
    scoreStatusLabel: `${score}`,
    insufficientReason: '',
    caption: VIBE_SCORE_CAPTION,
    methodologyNote: VIBE_SCORE_METHODOLOGY,
    maxPossibleScore,
    scannableFileCount,
    scannableLineCount,
    signs,
    activeSigns: signs.filter((s) => !s.dismissed),
    dismissedSigns: signs.filter((s) => s.dismissed),
  };
}

export function formatSignWhereSummary(sign: VibeDetectedSign): string {
  const uniqueFiles = new Set(sign.locations.map((l) => l.file));
  if (sign.locations.length === 1) {
    const only = sign.locations[0];
    return `${only.file}:${only.line}`;
  }
  if (uniqueFiles.size === 1) {
    return `${sign.locations[0].file} · ${sign.totalOccurrences} places`;
  }
  return `${uniqueFiles.size} files · ${sign.totalOccurrences} places`;
}

export function buildVibeSignPrompt(projectName: string, sign: VibeDetectedSign): string {
  const safeProject = sanitizeInlineUntrustedText(projectName);
  const safeTitle = sanitizeInlineUntrustedText(sign.title);
  const whereLines = sign.locations.map(
    (loc) => `  - \`${sanitizeInlineUntrustedText(loc.file)}:${loc.line}\``,
  );
  const excerptBlocks = sign.locations
    .filter((loc) => loc.excerpt.trim().length > 0)
    .slice(0, 4)
    .map(
      (loc) =>
        `- \`${sanitizeInlineUntrustedText(loc.file)}:${loc.line}\`:\n${wrapUntrustedCodeFence(
          loc.file,
          redactSecrets(loc.excerpt),
          '',
        )}`,
    );

  return redactSecrets(
    [
      `# DesignUnicorn Suggestion: ${safeTitle} (${safeProject})`,
      '',
      `- Where: ${whereLines.length > 1 ? '\n' + whereLines.join('\n') : whereLines[0]?.trim() || 'Project UI'}`,
      `- Why it feels generic: ${sanitizeInlineUntrustedText(sign.whyGeneric)}`,
      `- What to try instead: ${sanitizeInlineUntrustedText(sign.whatToTryInstead)}`,
      '- Keep working: Only update this if it is not a deliberate brand choice; preserve layout alignment and interactive state.',
      ...(excerptBlocks.length > 0 ? ['', ...excerptBlocks] : []),
      '',
    ].join('\n'),
  );
}

export type VibeScoreBand = 'insufficient' | 'green' | 'yellow' | 'orange' | 'red';

export interface VibeScoreTone {
  band: VibeScoreBand;
  textClass: string;
  softBgClass: string;
  hoverBgClass: string;
}

export function getVibeScoreTone(score: number | null): VibeScoreTone {
  if (score === null || !Number.isFinite(score)) {
    return {
      band: 'insufficient',
      textClass: 'text-[var(--text-primary)]',
      softBgClass: 'bg-[var(--surface-subtle)]',
      hoverBgClass: 'hover:bg-[var(--surface-hover)]',
    };
  }
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  if (clamped <= 29) {
    return {
      band: 'green',
      textClass: 'text-[#15803d] dark:text-[#4ade80]',
      softBgClass: 'bg-[#e8f5ec] dark:bg-[#13281c]',
      hoverBgClass: 'hover:bg-[#d8eedf] dark:hover:bg-[#1a3525]',
    };
  }
  if (clamped <= 49) {
    return {
      band: 'yellow',
      textClass: 'text-[#a16207] dark:text-[#facc15]',
      softBgClass: 'bg-[#fef9c3] dark:bg-[#2d2508]',
      hoverBgClass: 'hover:bg-[#fef08a] dark:hover:bg-[#3a300b]',
    };
  }
  if (clamped <= 74) {
    return {
      band: 'orange',
      textClass: 'text-[#c2410c] dark:text-[#fb923c]',
      softBgClass: 'bg-[#ffedd5] dark:bg-[#331a08]',
      hoverBgClass: 'hover:bg-[#fed7aa] dark:hover:bg-[#41210a]',
    };
  }
  return {
    band: 'red',
    textClass: 'text-[#b91c1c] dark:text-[#f87171]',
    softBgClass: 'bg-[#fceceb] dark:bg-[#31171a]',
    hoverBgClass: 'hover:bg-[#fadbd8] dark:hover:bg-[#3e1d21]',
  };
}

