import { filterSourceFiles, isMinifiedOrBuiltBundle, isThirdPartyCssFile } from './sourceFilter.ts';
import type {
  AssignedRuleInput,
  AuditFindingResult,
  AuditRunResult,
  ConfidenceLevel,
  RuleClassification,
  RuleSeverity,
  SourceFileInput,
} from './types.ts';
import { redactSecrets } from '../shared/secretRedaction.ts';
import { lineNumberAtOffset, parseCssRules } from '../shared/cssRules.ts';
import { buildRuleCoverageSummary } from '../shared/ruleCoverage.ts';

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface ParsedElement {
  tagName: string;
  openStart: number;
  openTag: string;
  attrs: string;
  innerContent: string;
  fullElement: string;
}

interface LoadedFontRef {
  name: string;
  file: string;
  line: number;
  excerpt: string;
  source: string;
}

// Style/preference checks must never be classified as REQUIRED.
const STYLE_PREFERENCE_CHECK_IDS = new Set([
  'inconsistent-spacing',
  'inconsistent-typography',
  'inconsistent-border-radius',
  'excessive-color-usage',
  'unused-duplicate-tokens',
  'excessive-nested-containers',
  'generic-ai-signals',
  'unused-font',
  'small-interactive-targets',
  'input-font-size-16',
  'missing-responsive-breakpoints',
  'missing-loading-empty-states',
  'shared-button-feedback',
  'menu-transform-origin',
]);

const GENERIC_FALLBACK_FONTS = new Set([
  'sans-serif',
  'serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-sans-serif',
  'ui-serif',
  'ui-monospace',
  'ui-rounded',
  '-apple-system',
  'blinkmacsystemfont',
  'apple color emoji',
  'segoe ui',
  'segoe ui emoji',
  'segoe ui symbol',
  'noto color emoji',
  'helvetica',
  'helvetica neue',
  'arial',
  'times',
  'times new roman',
  'georgia',
  'courier',
  'courier new',
  'tahoma',
  'verdana',
  'inherit',
  'initial',
  'unset',
  'revert',
  'revert-layer',
  'emoji',
  'math',
  'fangsong',
]);

const ICON_FONT_PATTERNS: RegExp[] = [
  /font\s*awesome/i,
  /\bfa[-\s]?(?:brands|solid|regular|light|thin|duotone|sharp)?\b/i,
  /material[\s_-]?(?:icons|symbols)/i,
  /\bionicons\b/i,
  /\bicomoon\b/i,
  /\bglyphicons\b/i,
  /\bremixicon\b/i,
  /\btabler[\s_-]?icons?\b/i,
  /\blucide\b/i,
  /\bbootstrap[\s_-]?icons?\b/i,
  /\bfeather[\s_-]?icons?\b/i,
  /\bcodicon\b/i,
  /\bheroicons\b/i,
  /\bphosphor\b/i,
  /\bdevicon\b/i,
  /\btypicons\b/i,
  /\bthemify\b/i,
  /\bdashicons\b/i,
  /\belementor[\s_-]?icons?\b/i,
  /\bslick\b/i,
  /\bswiper[\s_-]?icons?\b/i,
  /\bsf[\s_-]?icons?\b/i,
  /\bicon(?:font|s)?$/i,
];

export function isIconFont(name: string): boolean {
  const clean = name.trim();
  if (!clean) return false;
  return ICON_FONT_PATTERNS.some((re) => re.test(clean));
}

export function normalizeFontName(raw: string): string {
  return raw.trim().replace(/^['"]+|['"]+$/g, '').replace(/\s+/g, ' ').toLowerCase();
}

function isRealFontFamily(name: string): boolean {
  const clean = normalizeFontName(name);
  if (!clean) return false;
  if (clean.startsWith('var(') || clean.startsWith('--')) return false;
  if (GENERIC_FALLBACK_FONTS.has(clean)) return false;
  if (isIconFont(clean)) return false;
  return true;
}

function pickPrimaryUsedFont(fontListExpr: string, tokenFontMap: Map<string, string>): string | null {
  const parts = fontListExpr.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    const varMatch = trimmed.match(/^var\(\s*(--[a-zA-Z0-9_-]+)/);
    if (varMatch) {
      const resolved = tokenFontMap.get(varMatch[1]);
      if (resolved && isRealFontFamily(resolved)) return resolved;
      continue;
    }
    const norm = normalizeFontName(trimmed);
    if (isIconFont(norm)) return null; // Skip icon-font declarations altogether
    if (isRealFontFamily(norm)) return norm;
  }
  return null;
}

function stripFontFaceBlocks(css: string): string {
  return css.replace(/@font-face\s*\{[\s\S]*?\}/gi, (match) => match.replace(/[^\n]/g, ' '));
}

export function parseColorToRgb(raw: string): RgbColor | null {
  const value = raw.trim().toLowerCase();
  const hexShort = value.match(/^#([0-9a-f]{3})$/);
  if (hexShort) {
    const [r, g, b] = hexShort[1].split('').map((c) => parseInt(c + c, 16));
    return { r, g, b };
  }
  const hexFull = value.match(/^#([0-9a-f]{6})([0-9a-f]{2})?$/);
  if (hexFull) {
    const hex = hexFull[1];
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
    };
  }
  const rgbMatch = value.match(/^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/);
  if (rgbMatch) {
    return {
      r: Math.min(255, Number(rgbMatch[1])),
      g: Math.min(255, Number(rgbMatch[2])),
      b: Math.min(255, Number(rgbMatch[3])),
    };
  }
  if (value === 'white') return { r: 255, g: 255, b: 255 };
  if (value === 'black') return { r: 0, g: 0, b: 0 };
  return null;
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb: RgbColor): number {
  return 0.2126 * channelToLinear(rgb.r) + 0.7152 * channelToLinear(rgb.g) + 0.0722 * channelToLinear(rgb.b);
}

export function contrastRatio(fg: RgbColor, bg: RgbColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function lineNumberAt(content: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < content.length; i++) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

function excerptAt(content: string, lineNumber: number): string {
  const lines = content.split(/\r?\n/);
  const start = Math.max(0, lineNumber - 1);
  return redactSecrets((lines[start] || '').trim().slice(0, 260));
}

function componentNameFromPath(filePath: string): string {
  const parts = filePath.split('/');
  const file = parts[parts.length - 1] || filePath;
  return file.replace(/\.(tsx|ts|jsx|js|css|scss|html|kt|java|swift|xml)$/i, '');
}

function findMatchingRule(
  assignedRules: AssignedRuleInput[],
  checkId: string,
): AssignedRuleInput | undefined {
  return assignedRules.find((r) => r.status === 'active' && r.automatedCheckId === checkId);
}

// Strict Bible enforcement: checks not written in the Official Design Bible only run when
// explicitly enabled by an active rule in the user's assigned Design Bible.
function isCustomCheckEnabled(assignedRules: AssignedRuleInput[], checkId: string): boolean {
  return Boolean(findMatchingRule(assignedRules, checkId));
}

function clampClassification(checkId: string, classification: RuleClassification): RuleClassification {
  if (STYLE_PREFERENCE_CHECK_IDS.has(checkId) && classification === 'REQUIRED') {
    return 'DEFAULT';
  }
  return classification;
}

function getRuleMeta(
  assignedRules: AssignedRuleInput[],
  checkId: string,
  fallbackTitle: string,
  fallbackClassification: RuleClassification,
  fallbackSeverity: RuleSeverity,
): { ruleId?: string; ruleTitle: string; classification: RuleClassification; severity: RuleSeverity } {
  const match = findMatchingRule(assignedRules, checkId);
  if (match) {
    return {
      ruleId: match.id,
      ruleTitle: match.title,
      classification: clampClassification(checkId, match.classification),
      severity: match.severity,
    };
  }
  return {
    ruleTitle: fallbackTitle,
    classification: clampClassification(checkId, fallbackClassification),
    severity: fallbackSeverity,
  };
}

// Balanced JSX/HTML opening-tag scanner that handles nested { ... } expressions and quotes.
function readOpeningTagEnd(source: string, startIdx: number): { endIdx: number; selfClosing: boolean } | null {
  let i = startIdx;
  let braceDepth = 0;
  let quote: string | null = null;

  while (i < source.length) {
    const ch = source[i];
    if (quote) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      i += 1;
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      i += 1;
      continue;
    }
    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      i += 1;
      continue;
    }
    if (braceDepth === 0 && ch === '>') {
      let j = i - 1;
      while (j > startIdx && /\s/.test(source[j])) j -= 1;
      return { endIdx: i, selfClosing: source[j] === '/' };
    }
    i += 1;
  }
  return null;
}

export function findTagElements(source: string, tagNames: string[]): ParsedElement[] {
  const results: ParsedElement[] = [];
  const lower = source.toLowerCase();
  const tagSet = new Set(tagNames.map((t) => t.toLowerCase()));
  const openRe = new RegExp(`<(${tagNames.join('|')})(?=[\\s/>])`, 'gi');

  let match: RegExpExecArray | null;
  while ((match = openRe.exec(source)) !== null) {
    const tagName = match[1].toLowerCase();
    if (!tagSet.has(tagName)) continue;

    // Skip JSX closing-like fragments inside comments or strings isn't perfect, guard against </
    if (match.index > 0 && source[match.index - 1] === '/') continue;

    const openEndInfo = readOpeningTagEnd(source, match.index + match[0].length);
    if (!openEndInfo) continue;

    const openTag = source.slice(match.index, openEndInfo.endIdx + 1);
    const attrsEnd = openEndInfo.selfClosing ? openEndInfo.endIdx - 1 : openEndInfo.endIdx;
    const attrs = source.slice(match.index + match[0].length, Math.max(match.index + match[0].length, attrsEnd));

    if (openEndInfo.selfClosing) {
      results.push({
        tagName,
        openStart: match.index,
        openTag,
        attrs,
        innerContent: '',
        fullElement: openTag,
      });
      continue;
    }

    // Walk forward balancing nested open/close tags of the same tagName.
    let depth = 1;
    let cursor = openEndInfo.endIdx + 1;
    let closeStart = -1;
    let closeEnd = -1;

    while (cursor < source.length && depth > 0) {
      const nextLt = source.indexOf('<', cursor);
      if (nextLt === -1) break;

      if (lower.startsWith(`</${tagName}`, nextLt)) {
        const afterName = nextLt + 2 + tagName.length;
        const ch = source[afterName] || '';
        if (/\s|>/.test(ch)) {
          const gt = source.indexOf('>', afterName);
          if (gt !== -1) {
            depth -= 1;
            if (depth === 0) {
              closeStart = nextLt;
              closeEnd = gt;
              break;
            }
            cursor = gt + 1;
            continue;
          }
        }
      } else if (lower.startsWith(`<${tagName}`, nextLt)) {
        const afterName = nextLt + 1 + tagName.length;
        const ch = source[afterName] || '';
        if (/\s|>|\//.test(ch)) {
          const nestedOpen = readOpeningTagEnd(source, afterName);
          if (nestedOpen) {
            if (!nestedOpen.selfClosing) depth += 1;
            cursor = nestedOpen.endIdx + 1;
            continue;
          }
        }
      }

      cursor = nextLt + 1;
    }

    const innerContent = closeStart !== -1 ? source.slice(openEndInfo.endIdx + 1, closeStart) : '';
    const fullElement = closeEnd !== -1 ? source.slice(match.index, closeEnd + 1) : openTag;

    results.push({
      tagName,
      openStart: match.index,
      openTag,
      attrs,
      innerContent,
      fullElement,
    });
  }

  return results;
}

function hasInteractiveDescendant(innerContent: string): boolean {
  if (!innerContent) return false;
  return (
    /<(?:button|a|input|select|textarea|summary)\b/i.test(innerContent) ||
    /<(?:Button|IconButton|Link|NavLink|TextField|Select|Checkbox|Switch)\b/.test(innerContent) ||
    /\brole\s*=\s*["'](?:button|link|checkbox|switch|menuitem|tab|radio)["']/i.test(innerContent)
  );
}

function isClickOutsideBackdrop(attrs: string, innerContent: string): boolean {
  const lowerAttrs = attrs.toLowerCase();
  const explicitName = /\b(?:backdrop|overlay|scrim|modal-bg|modal-backdrop|dialog-backdrop|dialog-overlay|drawer-backdrop|drawer-overlay|lightbox-bg|sheet-backdrop|mask)\b/i.test(
    attrs,
  );
  const fullViewportCover =
    /\b(?:fixed|absolute)\b/.test(lowerAttrs) &&
    /\binset-0\b/.test(lowerAttrs);
  const closesOverlay =
    /(?:onClose|setOpen\s*\(\s*false|setShow\s*\(\s*false|dismiss|handleClose|closeModal|closeDialog|target\s*===\s*e?\.?currentTarget|currentTarget\s*===\s*e?\.?target)/i.test(
      attrs,
    );
  const emptyOrOnlyDialog =
    innerContent.trim().length === 0 ||
    /\brole\s*=\s*["'](?:dialog|alertdialog)["']/.test(innerContent);

  if (explicitName) return true;
  if (fullViewportCover && (closesOverlay || emptyOrOnlyDialog)) return true;
  return false;
}

function fileHandlesEscapeKey(content: string): boolean {
  const checksEscapeKey =
    /(?:\.key\s*===?\s*['"](?:Escape|Esc)['"]|\.code\s*===?\s*['"]Escape['"]|case\s+['"]Escape['"]\s*:|(?:keyCode|which)\s*===?\s*27)/i.test(
      content,
    );
  const hasKeyListener =
    /(?:keydown|keyup|onKeyDown|onKeyUp|addEventListener\s*\(\s*['"]key)/i.test(content);
  return checksEscapeKey && hasKeyListener;
}

function extractInlineStyleBlocks(content: string): Array<{ body: string; startIndex: number }> {
  const blocks: Array<{ body: string; startIndex: number }> = [];
  const styleRe = /style\s*=\s*\{\{/g;
  let m: RegExpExecArray | null;
  while ((m = styleRe.exec(content)) !== null) {
    let i = m.index + m[0].length;
    let depth = 2;
    let quote: string | null = null;
    while (i < content.length && depth > 0) {
      const ch = content[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      i += 1;
    }
    if (depth === 0) {
      blocks.push({
        body: content.slice(m.index + m[0].length, i - 2),
        startIndex: m.index,
      });
    }
  }
  return blocks;
}

export function runDeterministicAudit(
  files: SourceFileInput[],
  assignedRules: AssignedRuleInput[] = [],
  options?: { playwrightAvailable?: boolean },
): AuditRunResult {
  const { scannableFiles, skippedFiles } = filterSourceFiles(files);
  const findings: AuditFindingResult[] = [];
  let seq = 1;
  const nextCode = () => `DU-${String(seq++).padStart(3, '0')}`;

  const cssFiles = scannableFiles.filter(
    (f) => ['css', 'scss'].includes(f.language) && !isThirdPartyCssFile(f.path, f.content) && !isMinifiedOrBuiltBundle(f.path, f.content),
  );
  const markupFiles = scannableFiles.filter((f) => ['tsx', 'jsx', 'html'].includes(f.language));
  const codeFiles = scannableFiles.filter((f) => ['tsx', 'jsx', 'ts', 'js'].includes(f.language));
  const nativeFiles = scannableFiles.filter((f) => ['kotlin', 'java', 'swift', 'xml'].includes(f.language));

  // Track token/style inventory
  const declaredTokens = new Map<string, { value: string; file: string; line: number }>();
  const tokenFontMap = new Map<string, string>();
  const usedTokenNames = new Set<string>();
  const rawHexLocations = new Map<string, Array<{ file: string; line: number; excerpt: string }>>();
  const loadedFonts = new Map<string, LoadedFontRef>();
  const usedFonts = new Set<string>();
  const usedFontEvidence = new Map<string, { file: string; line: number }>();
  const radiusValues = new Map<string, Array<{ file: string; line: number; excerpt: string }>>();
  const offGridSpacing: Array<{ file: string; line: number; value: string; source: string; excerpt: string }> = [];
  const lowContrastIssues: Array<{ file: string; line: number; fg: string; bg: string; ratio: number; excerpt: string }> = [];

  const recordLoadedFont = (rawName: string, file: string, line: number, excerpt: string, source: string) => {
    const norm = normalizeFontName(rawName);
    if (!isRealFontFamily(norm)) return;
    if (!loadedFonts.has(norm)) {
      loadedFonts.set(norm, { name: norm, file, line, excerpt: excerpt.slice(0, 260), source });
    }
  };

  const recordUsedFont = (fontListExpr: string, file: string, line: number) => {
    const primary = pickPrimaryUsedFont(fontListExpr, tokenFontMap);
    if (!primary) return;
    usedFonts.add(primary);
    if (!usedFontEvidence.has(primary)) {
      usedFontEvidence.set(primary, { file, line });
    }
  };

  // Pass 0: Collect CSS custom property tokens and loaded fonts first so token references resolve cleanly.
  for (const file of scannableFiles) {
    const content = file.content;

    if (['css', 'scss', 'html'].includes(file.language)) {
      const tokenRegex = /(--[a-zA-Z0-9_-]+)\s*:\s*([^;}\n]+);/g;
      let m: RegExpExecArray | null;
      while ((m = tokenRegex.exec(content)) !== null) {
        const name = m[1];
        const val = m[2].trim();
        if (!declaredTokens.has(name)) {
          declaredTokens.set(name, { value: val, file: file.path, line: lineNumberAt(content, m.index) });
        }
        if (/font/i.test(name)) {
          const primary = pickPrimaryUsedFont(val, new Map());
          if (primary) tokenFontMap.set(name, primary);
        }
      }

      // Loaded fonts via @font-face
      const fontFaceRe = /@font-face\s*\{([\s\S]*?)\}/gi;
      while ((m = fontFaceRe.exec(content)) !== null) {
        const ff = m[1].match(/font-family\s*:\s*([^;]+)/i);
        if (ff) {
          const first = ff[1].split(',')[0];
          const line = lineNumberAt(content, m.index);
          recordLoadedFont(first, file.path, line, excerptAt(content, line), '@font-face');
        }
      }

      // Loaded fonts via Google Fonts <link> or @import URLs
      const googleFontsRe = /https?:\/\/fonts\.googleapis\.com\/css2?\?[^"'\s)>]+/gi;
      while ((m = googleFontsRe.exec(content)) !== null) {
        const urlStr = m[0];
        const line = lineNumberAt(content, m.index);
        const famRe = /[?&]family=([^&:]+)/gi;
        let fm: RegExpExecArray | null;
        while ((fm = famRe.exec(urlStr)) !== null) {
          const decoded = decodeURIComponent(fm[1].replace(/\+/g, ' '));
          recordLoadedFont(decoded, file.path, line, excerptAt(content, line), 'Google Fonts');
        }
      }
    }

    // Loaded fonts via next/font/google imports
    if (['tsx', 'jsx', 'ts', 'js'].includes(file.language)) {
      const nextFontRe = /import\s*\{([^}]+)\}\s*from\s*['"]next\/font\/google['"]/g;
      let m: RegExpExecArray | null;
      while ((m = nextFontRe.exec(content)) !== null) {
        const line = lineNumberAt(content, m.index);
        const names = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/i)[0].trim());
        for (const n of names) {
          if (n) recordLoadedFont(n.replace(/_/g, ' '), file.path, line, excerptAt(content, line), 'next/font/google');
        }
      }
    }

    // Track var(--token) references across all web files
    if (['css', 'scss', 'tsx', 'jsx', 'ts', 'js', 'html'].includes(file.language)) {
      const varRef = /var\(\s*(--[a-zA-Z0-9_-]+)/g;
      let vm: RegExpExecArray | null;
      while ((vm = varRef.exec(content)) !== null) {
        usedTokenNames.add(vm[1]);
      }
    }
  }

  // Pass 1: Parse CSS/SCSS/HTML blocks with shared rule parser (skips leading whitespace/comments & handles @media)
  for (const file of scannableFiles) {
    if (!['css', 'scss', 'html'].includes(file.language)) continue;
    if (['css', 'scss'].includes(file.language) && (isThirdPartyCssFile(file.path, file.content) || isMinifiedOrBuiltBundle(file.path, file.content))) {
      continue;
    }
    const content = file.content.replace(/\r\n/g, '\n');
    const parsedRules = parseCssRules(content, { skipFontFace: true, skipKeyframes: true });

    for (const rule of parsedRules) {
      const selector = rule.selector;
      const blockLine = rule.startLine;

      // Contrast check inside CSS rule blocks (using the exact same parsed rule & declarations)
      const colorDecl = rule.declarations.find((d) => d.property === 'color');
      const bgDecl = rule.declarations.find((d) => d.property === 'background-color' || d.property === 'background');
      const colorValMatch = colorDecl?.value.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)\b/i);
      const bgValMatch = bgDecl?.value.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)\b/i);
      if (colorValMatch && bgValMatch) {
        const fg = parseColorToRgb(colorValMatch[1]);
        const bg = parseColorToRgb(bgValMatch[1]);
        if (fg && bg) {
          const ratio = contrastRatio(fg, bg);
          if (ratio < 4.5) {
            lowContrastIssues.push({
              file: file.path,
              line: blockLine,
              fg: colorValMatch[1],
              bg: bgValMatch[1],
              ratio,
              excerpt: `${selector} { color: ${colorValMatch[1]}; background: ${bgValMatch[1]}; }`.slice(0, 260),
            });
          }
        }
      }

      // Declarations for fonts, radii, and spacing taken from the same parsed rule
      for (const decl of rule.declarations) {
        if (decl.property === 'font-family') {
          recordUsedFont(decl.value, file.path, decl.line);
        } else if (decl.property === 'border-radius') {
          const val = decl.value.trim().toLowerCase();
          if (!val.startsWith('var(') && val !== 'inherit' && val !== '0' && val !== '0px') {
            const list = radiusValues.get(val) || [];
            list.push({ file: file.path, line: decl.line, excerpt: excerptAt(content, decl.line) });
            radiusValues.set(val, list);
          }
        } else if (
          /^(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block))?$/.test(decl.property)
        ) {
          const pxMatches = decl.value.match(/\b(\d+(?:\.\d+)?)px\b/g) || [];
          for (const px of pxMatches) {
            const num = parseFloat(px);
            if (num > 2 && num % 4 !== 0) {
              offGridSpacing.push({
                file: file.path,
                line: decl.line,
                value: px,
                source: 'CSS',
                excerpt: excerptAt(content, decl.line),
              });
            }
          }
        }
      }
    }
  }
  void stripFontFaceBlocks;
  void lineNumberAtOffset;

  // Pass 2: Scan TSX/JSX/JS/TS/CSS/HTML for raw hex literals, inline style spacing/fonts, and Tailwind utilities
  for (const file of scannableFiles) {
    if (!['css', 'scss', 'tsx', 'jsx', 'ts', 'js', 'html'].includes(file.language)) continue;
    const content = file.content;

    const lines = content.split(/\r?\n/);
    lines.forEach((lineText, idx) => {
      const trimmed = lineText.trim();
      if (trimmed.startsWith('--') || trimmed.startsWith('//') || trimmed.startsWith('/*')) return;
      const hexMatches = trimmed.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [];
      for (const hex of hexMatches) {
        const key = hex.toLowerCase();
        const locs = rawHexLocations.get(key) || [];
        locs.push({ file: file.path, line: idx + 1, excerpt: trimmed.slice(0, 240) });
        rawHexLocations.set(key, locs);
      }
    });

    // Inline style objects: spacing & fontFamily
    if (['tsx', 'jsx', 'ts', 'js'].includes(file.language)) {
      const styleBlocks = extractInlineStyleBlocks(content);
      for (const blk of styleBlocks) {
        // Inline spacing (numeric literals like padding: 13 or strings like marginTop: '10px')
        const inlineSpacingRe =
          /\b(?:padding(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|margin(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|gap|rowGap|columnGap)\s*:\s*(?:['"]([^'"]+)['"]|(\d+(?:\.\d+)?)\b)/g;
        let ism: RegExpExecArray | null;
        while ((ism = inlineSpacingRe.exec(blk.body)) !== null) {
          const line = lineNumberAt(content, blk.startIndex + ism.index);
          if (ism[1]) {
            const pxMatches = ism[1].match(/\b(\d+(?:\.\d+)?)px\b/g) || [];
            for (const px of pxMatches) {
              const num = parseFloat(px);
              if (num > 2 && num % 4 !== 0) {
                offGridSpacing.push({
                  file: file.path,
                  line,
                  value: px,
                  source: 'inline style',
                  excerpt: excerptAt(content, line),
                });
              }
            }
          } else if (ism[2]) {
            const num = parseFloat(ism[2]);
            if (num > 2 && num % 4 !== 0) {
              offGridSpacing.push({
                file: file.path,
                line,
                value: `${num}px`,
                source: 'inline style',
                excerpt: excerptAt(content, line),
              });
            }
          }
        }

        // Inline fontFamily
        const inlineFontRe = /\bfontFamily\s*:\s*['"]([^'"]+)['"]/g;
        let ifm: RegExpExecArray | null;
        while ((ifm = inlineFontRe.exec(blk.body)) !== null) {
          const line = lineNumberAt(content, blk.startIndex + ifm.index);
          recordUsedFont(ifm[1], file.path, line);
        }
      }
    }

    // Tailwind arbitrary font utility
    const twFontRe = /font-\[['"]?([^'"\]]+)['"]?\]/g;
    let tfm: RegExpExecArray | null;
    while ((tfm = twFontRe.exec(content)) !== null) {
      const line = lineNumberAt(content, tfm.index);
      recordUsedFont(tfm[1], file.path, line);
    }

    // Tailwind font-<token> referencing a declared --font-<token> CSS variable
    for (const [tokenName, resolvedFont] of tokenFontMap.entries()) {
      const suffix = tokenName.replace(/^--font-/, '');
      if (!suffix || suffix === tokenName) continue;
      const re = new RegExp(`\\bfont-${suffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      if (re.test(content)) {
        usedFonts.add(resolvedFont);
        usedTokenNames.add(tokenName);
      }
    }

    // Tailwind arbitrary pixel spacing classes (e.g., p-[13px], gap-[6px], mt-[10px])
    const twSpacingRe = /\b(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-\[(\d+(?:\.\d+)?)px\]/g;
    let tsm: RegExpExecArray | null;
    while ((tsm = twSpacingRe.exec(content)) !== null) {
      const num = parseFloat(tsm[1]);
      if (num > 2 && num % 4 !== 0) {
        const line = lineNumberAt(content, tsm.index);
        offGridSpacing.push({
          file: file.path,
          line,
          value: `${num}px`,
          source: 'utility class',
          excerpt: excerptAt(content, line),
        });
      }
    }

    // Border radius utilities
    const twRadiusRe = /\brounded-(?:sm|md|lg|xl|2xl|3xl|full|\[[^\]]+\])/g;
    let trm: RegExpExecArray | null;
    while ((trm = twRadiusRe.exec(content)) !== null) {
      const tr = trm[0];
      const list = radiusValues.get(tr) || [];
      list.push({ file: file.path, line: lineNumberAt(content, trm.index), excerpt: tr });
      radiusValues.set(tr, list);
    }
  }

  // Emit Contrast Check — report EVERY failing instance
  const contrastMeta = getRuleMeta(
    assignedRules,
    'color-contrast',
    'WCAG AA text contrast (minimum 4.5:1)',
    'REQUIRED',
    'critical',
  );
  if (lowContrastIssues.length > 0) {
    for (const issue of lowContrastIssues) {
      findings.push({
        findingCode: nextCode(),
        category: 'Color & Contrast',
        ...contrastMeta,
        confidence: 'confirmed',
        checkSource: 'deterministic',
        description: `Foreground ${issue.fg} against background ${issue.bg} has a computed contrast ratio of ${issue.ratio.toFixed(2)}:1, below the WCAG AA threshold of 4.5:1 for normal text.`,
        evidenceFile: issue.file,
        evidenceLine: issue.line,
        evidenceExcerpt: issue.excerpt,
        affectedComponent: componentNameFromPath(issue.file),
        expectedResult: 'Contrast ratio >= 4.5:1 for normal text (3.0:1 for large text).',
        observedResult: `Contrast ratio ${issue.ratio.toFixed(2)}:1 (${issue.fg} on ${issue.bg}).`,
        recommendedCorrection: 'Darken the foreground text token or lighten the surface background until WCAG 2.1 luminance ratio reaches at least 4.5:1.',
        mustNotBreak: 'Preserve the visual hierarchy and semantic distinction between foreground text and surrounding surfaces.',
        verificationStatus: 'Failed',
      });
    }
  } else {
    findings.push({
      findingCode: nextCode(),
      category: 'Color & Contrast',
      ...contrastMeta,
      confidence: 'needs review',
      checkSource: 'deterministic',
      description: cssFiles.length > 0
        ? 'No sub-4.5:1 foreground/background hex pairs were found in static CSS rule blocks. Verify dynamically composed styles and runtime-rendered pairs with axe-core.'
        : 'No first-party CSS files declaring paired color/background hex rules were present.',
      evidenceFile: cssFiles[0]?.path || '',
      evidenceLine: 1,
      evidenceExcerpt: cssFiles.length > 0 ? 'Scanned all first-party CSS rule blocks for paired color/background declarations.' : 'No first-party .css/.scss files ingested.',
      affectedComponent: 'Stylesheets',
      expectedResult: 'All explicit foreground/background pairs meet >= 4.5:1 ratio.',
      observedResult: cssFiles.length > 0 ? '0 failing static CSS pairs detected.' : 'No static CSS color pairs found.',
      recommendedCorrection: 'Continue validating rendered component states with axe-core in a browser environment.',
      mustNotBreak: 'Keep existing accessible color tokens intact.',
      verificationStatus: cssFiles.length > 0 ? 'Passed' : 'Not applicable',
    });
  }

  // Emit Spacing Check ONLY when explicitly requested by an assigned Design Bible rule (not in Official Bible)
  if (isCustomCheckEnabled(assignedRules, 'inconsistent-spacing')) {
    const spacingMeta = getRuleMeta(
      assignedRules,
      'inconsistent-spacing',
      'Consistent 4px/8px spacing scale',
      'DEFAULT',
      'medium',
    );
    if (offGridSpacing.length > 0) {
      for (const item of offGridSpacing) {
        findings.push({
          findingCode: nextCode(),
          category: 'Spacing',
          ...spacingMeta,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: `Off-grid spacing value ${item.value} found in ${item.source} declaration (not divisible by 4px).`,
          evidenceFile: item.file,
          evidenceLine: item.line,
          evidenceExcerpt: item.excerpt,
          affectedComponent: componentNameFromPath(item.file),
          expectedResult: 'Spacing values align to a consistent 4px or 8px modular scale (DEFAULT).',
          observedResult: `${item.value} in ${item.source}.`,
          recommendedCorrection: `Replace ${item.value} with the nearest 4px/8px spacing token or increment if not an intentional optical adjustment.`,
          mustNotBreak: 'Keep element alignment, responsive wrapping, and inner-to-outer padding balance intact.',
          verificationStatus: 'Needs review',
        });
      }
    } else {
      findings.push({
        findingCode: nextCode(),
        category: 'Spacing',
        ...spacingMeta,
        confidence: 'confirmed',
        checkSource: 'deterministic',
        description: 'No off-grid pixel spacing declarations were detected across first-party CSS, inline style objects, or arbitrary utility classes.',
        evidenceFile: cssFiles[0]?.path || markupFiles[0]?.path || '',
        evidenceLine: 1,
        evidenceExcerpt: 'All static px spacing values aligned to the 4px modular grid.',
        affectedComponent: 'Stylesheets & Components',
        expectedResult: 'Spacing values align to a 4px/8px modular scale.',
        observedResult: '0 off-grid spacing declarations found.',
        recommendedCorrection: 'No action required.',
        mustNotBreak: 'Maintain the existing spacing tokens.',
        verificationStatus: cssFiles.length > 0 || markupFiles.length > 0 ? 'Passed' : 'Not applicable',
      });
    }
  }

  // Emit Typography Check — count ONLY families actually used in app source (excluding icon fonts & fallbacks)
  const typeMeta = getRuleMeta(
    assignedRules,
    'inconsistent-typography',
    'Restrained typography system (<= 3 font families)',
    'DEFAULT',
    'medium',
  );
  if (usedFonts.size > 3) {
    const firstUsed = usedFontEvidence.get(Array.from(usedFonts)[0]);
    findings.push({
      findingCode: nextCode(),
      category: 'Typography',
      ...typeMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: `Found ${usedFonts.size} distinct font families actively used across first-party source (excluding icon fonts and fallbacks): ${Array.from(usedFonts).join(', ')}.`,
      evidenceFile: firstUsed?.file || cssFiles[0]?.path || markupFiles[0]?.path || '',
      evidenceLine: firstUsed?.line || 1,
      evidenceExcerpt: Array.from(usedFonts).join(', ').slice(0, 260),
      affectedComponent: 'Global Typography',
      expectedResult: 'At most 2 primary font families plus 1 monospace family for code/tabular data (DEFAULT).',
      observedResult: `${usedFonts.size} unique font families actively used.`,
      recommendedCorrection: 'Consolidate into one display face, one body face, and one optional monospace face mapped via CSS variables.',
      mustNotBreak: 'Preserve numeric tabular readability, icon fonts, and system fallback stacks.',
      verificationStatus: 'Needs review',
    });
  } else {
    findings.push({
      findingCode: nextCode(),
      category: 'Typography',
      ...typeMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: `Typography actively uses ${usedFonts.size} unique font famil${usedFonts.size === 1 ? 'y' : 'ies'} (excluding icon fonts, fallbacks, and unused loaded fonts).`,
      evidenceFile: cssFiles[0]?.path || markupFiles[0]?.path || '',
      evidenceLine: 1,
      evidenceExcerpt: usedFonts.size > 0 ? Array.from(usedFonts).join(', ') : 'Inherited or system font stack.',
      affectedComponent: 'Global Typography',
      expectedResult: 'At most 3 actively used font families (DEFAULT).',
      observedResult: `${usedFonts.size} actively used font famil${usedFonts.size === 1 ? 'y' : 'ies'}.`,
      recommendedCorrection: 'No consolidation needed.',
      mustNotBreak: 'Preserve existing typography variables and fallback fonts.',
      verificationStatus: 'Passed',
    });
  }

  // Track loaded-but-unused fonts for summary metrics; emit findings ONLY if explicitly requested by assigned Design Bible
  const unusedLoadedFonts: LoadedFontRef[] = [];
  for (const [norm, ref] of loadedFonts.entries()) {
    if (!usedFonts.has(norm)) {
      unusedLoadedFonts.push(ref);
    }
  }
  if (isCustomCheckEnabled(assignedRules, 'unused-font')) {
    const unusedFontMeta = getRuleMeta(
      assignedRules,
      'unused-font',
      'Remove or apply loaded-but-unused fonts',
      'DEFAULT',
      'low',
    );
    for (const ref of unusedLoadedFonts) {
      findings.push({
        findingCode: nextCode(),
        category: 'Typography',
        ...unusedFontMeta,
        confidence: 'needs review',
        checkSource: 'deterministic',
        description: `Font family "${ref.name}" is loaded via ${ref.source} but does not appear in any font-family declaration, inline fontFamily, or font utility in the scanned source.`,
        evidenceFile: ref.file,
        evidenceLine: ref.line,
        evidenceExcerpt: ref.excerpt,
        affectedComponent: componentNameFromPath(ref.file),
        expectedResult: 'Every loaded webfont is intentionally referenced in app styles to avoid wasted network payload.',
        observedResult: `"${ref.name}" loaded via ${ref.source}, 0 active references detected in source.`,
        recommendedCorrection: `Either apply "${ref.name}" via a font token/rule or remove the unused ${ref.source} declaration after confirming no dynamic runtime theme loads it.`,
        mustNotBreak: 'Do not remove actively used fonts, icon fonts, or fallback stacks.',
        verificationStatus: 'Needs review',
      });
    }
  }

  // Border Radius Consistency Check (DEFAULT, never REQUIRED)
  const radiusMeta = getRuleMeta(
    assignedRules,
    'inconsistent-border-radius',
    'Consistent border-radius system',
    'DEFAULT',
    'low',
  );
  if (radiusValues.size > 6) {
    const firstEntry = Array.from(radiusValues.entries())[0];
    findings.push({
      findingCode: nextCode(),
      category: 'Border Radius',
      ...radiusMeta,
      confidence: 'needs review',
      checkSource: 'deterministic',
      description: `Found ${radiusValues.size} distinct border-radius treatments (${Array.from(radiusValues.keys()).slice(0, 8).join(', ')}).`,
      evidenceFile: firstEntry?.[1][0]?.file || '',
      evidenceLine: firstEntry?.[1][0]?.line || 1,
      evidenceExcerpt: Array.from(radiusValues.keys()).join(', ').slice(0, 260),
      affectedComponent: 'Components',
      expectedResult: 'A restrained scale of 3–6 deliberate radius values derived from shared tokens (DEFAULT).',
      observedResult: `${radiusValues.size} distinct radius values detected.`,
      recommendedCorrection: 'Define --radius-sm, --radius-md, and --radius-lg tokens and calculate inner radius = outer radius minus padding.',
      mustNotBreak: 'Preserve intentional circular avatars/indicators and nested corner curvature.',
      verificationStatus: 'Needs review',
    });
  } else {
    findings.push({
      findingCode: nextCode(),
      category: 'Border Radius',
      ...radiusMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: `Border-radius usage is consistent (${radiusValues.size} distinct value(s)).`,
      evidenceFile: cssFiles[0]?.path || markupFiles[0]?.path || '',
      evidenceLine: 1,
      evidenceExcerpt: Array.from(radiusValues.keys()).join(', ') || 'No explicit rounded radii found.',
      affectedComponent: 'Components',
      expectedResult: '<= 4 distinct border-radius values.',
      observedResult: `${radiusValues.size} distinct value(s).`,
      recommendedCorrection: 'No action needed.',
      mustNotBreak: 'Keep shared border-radius tokens intact.',
      verificationStatus: 'Passed',
    });
  }

  // Raw Color Usage Check ONLY when explicitly requested by an assigned Design Bible rule (not in Official Bible)
  if (isCustomCheckEnabled(assignedRules, 'excessive-color-usage')) {
    const colorUsageMeta = getRuleMeta(
      assignedRules,
      'excessive-color-usage',
      'Centralized color tokens (avoid scattered hex literals)',
      'DEFAULT',
      'medium',
    );
    if (rawHexLocations.size > 14) {
      const first = Array.from(rawHexLocations.entries())[0];
      findings.push({
        findingCode: nextCode(),
        category: 'Color & Contrast',
        ...colorUsageMeta,
        confidence: 'needs review',
        checkSource: 'deterministic',
        description: `Detected ${rawHexLocations.size} unique raw hex color literals outside CSS custom property definitions.`,
        evidenceFile: first?.[1][0]?.file || '',
        evidenceLine: first?.[1][0]?.line || 1,
        evidenceExcerpt: Array.from(rawHexLocations.keys()).slice(0, 14).join(', '),
        affectedComponent: 'Color System',
        expectedResult: 'Colors flow through centralized semantic CSS variables or theme tokens (<= 14 raw literals, DEFAULT).',
        observedResult: `${rawHexLocations.size} unique raw hex color literals scattered across source files.`,
        recommendedCorrection: 'Promote repeated surface, text, and semantic colors into :root / .dark CSS variables and reference them with var(--token).',
        mustNotBreak: 'Maintain existing light/dark theme contrast ratios and brand colors.',
        verificationStatus: 'Needs review',
      });
    } else {
      findings.push({
        findingCode: nextCode(),
        category: 'Color & Contrast',
        ...colorUsageMeta,
        confidence: 'confirmed',
        checkSource: 'deterministic',
        description: `Raw color literal usage is controlled (${rawHexLocations.size} unique raw hex value(s) outside token definitions).`,
        evidenceFile: cssFiles[0]?.path || markupFiles[0]?.path || '',
        evidenceLine: 1,
        evidenceExcerpt: Array.from(rawHexLocations.keys()).join(', ') || '0 raw hex literals outside token blocks.',
        affectedComponent: 'Color System',
        expectedResult: '<= 14 raw hex color literals outside token definitions.',
        observedResult: `${rawHexLocations.size} unique raw hex literal(s).`,
        recommendedCorrection: 'No action required.',
        mustNotBreak: 'Keep semantic color variables intact.',
        verificationStatus: 'Passed',
      });
    }
  }

  // Unused & Duplicate CSS Tokens ONLY when explicitly requested by an assigned Design Bible rule (not in Official Bible)
  if (isCustomCheckEnabled(assignedRules, 'unused-duplicate-tokens')) {
    const tokenMeta = getRuleMeta(
      assignedRules,
      'unused-duplicate-tokens',
      'No unused or duplicate design tokens',
      'DEFAULT',
      'low',
    );
    const tokensByVal = new Map<string, string[]>();
    const unusedTokens: string[] = [];
    for (const [name, meta] of declaredTokens.entries()) {
      const valKey = meta.value.toLowerCase();
      const list = tokensByVal.get(valKey) || [];
      list.push(name);
      tokensByVal.set(valKey, list);
      if (!usedTokenNames.has(name) && !name.startsWith('--tw-')) {
        unusedTokens.push(name);
      }
    }
    const duplicateTokenGroups = Array.from(tokensByVal.entries()).filter(([, names]) => names.length > 1);
    if (duplicateTokenGroups.length > 0 || unusedTokens.length > 3) {
      const firstToken = unusedTokens[0]
        ? declaredTokens.get(unusedTokens[0])
        : declaredTokens.get(duplicateTokenGroups[0][1][0]);
      findings.push({
        findingCode: nextCode(),
        category: 'Tokens',
        ...tokenMeta,
        confidence: 'needs review',
        checkSource: 'deterministic',
        description: `Found ${duplicateTokenGroups.length} duplicate token value group(s) and ${unusedTokens.length} unreferenced CSS custom propert${unusedTokens.length === 1 ? 'y' : 'ies'}.`,
        evidenceFile: firstToken?.file || '',
        evidenceLine: firstToken?.line || 1,
        evidenceExcerpt: [
          duplicateTokenGroups.length > 0 ? `Duplicates: ${duplicateTokenGroups.slice(0, 3).map(([v, n]) => `${n.join('=')}: ${v}`).join('; ')}` : '',
          unusedTokens.length > 0 ? `Unused: ${unusedTokens.slice(0, 6).join(', ')}` : '',
        ].filter(Boolean).join(' | ').slice(0, 260),
        affectedComponent: 'Design Tokens',
        expectedResult: 'Tokens are uniquely named and actively consumed via var(--token) (DEFAULT).',
        observedResult: `${duplicateTokenGroups.length} duplicate group(s), ${unusedTokens.length} unused token(s).`,
        recommendedCorrection: 'Alias redundant tokens intentionally or remove unused custom properties from the stylesheet.',
        mustNotBreak: 'Do not remove CSS variables that may be referenced by third-party components or inline JS.',
        verificationStatus: 'Needs review',
      });
    } else if (declaredTokens.size > 0) {
      findings.push({
        findingCode: nextCode(),
        category: 'Tokens',
        ...tokenMeta,
        confidence: 'confirmed',
        checkSource: 'deterministic',
        description: `Inspected ${declaredTokens.size} CSS custom property definitions with ${unusedTokens.length} unused and 0 duplicate groups.`,
        evidenceFile: cssFiles[0]?.path || '',
        evidenceLine: 1,
        evidenceExcerpt: Array.from(declaredTokens.keys()).slice(0, 8).join(', '),
        affectedComponent: 'Design Tokens',
        expectedResult: 'Clean, consumed design token definitions.',
        observedResult: `${declaredTokens.size} tokens declared; ${usedTokenNames.size} referenced.`,
        recommendedCorrection: 'No action required.',
        mustNotBreak: 'Keep token names consistent.',
        verificationStatus: 'Passed',
      });
    }
  }

  // Rule metadata definitions
  const altMeta = getRuleMeta(assignedRules, 'missing-alt-text', 'Images include alternative text', 'REQUIRED', 'high');
  const labelMeta = getRuleMeta(assignedRules, 'missing-accessible-labels', 'Interactive controls have accessible names', 'REQUIRED', 'high');
  const targetMeta = getRuleMeta(assignedRules, 'small-interactive-targets', 'Interactive tap targets >= 44px', 'DEFAULT', 'medium');
  const semanticMeta = getRuleMeta(assignedRules, 'incorrect-semantic-html', 'Semantic HTML and keyboard accessibility', 'REQUIRED', 'high');
  const backdropMeta = getRuleMeta(assignedRules, 'backdrop-escape', 'Click-outside backdrop keyboard dismissal (Escape)', 'REQUIRED', 'medium');
  const nestingMeta = getRuleMeta(assignedRules, 'excessive-nested-containers', 'Avoid excessive container nesting (> 6 levels)', 'DEFAULT', 'medium');
  const responsiveMeta = getRuleMeta(assignedRules, 'missing-responsive-breakpoints', 'Responsive layout breakpoints present', 'DEFAULT', 'medium');
  const stateMeta = getRuleMeta(assignedRules, 'missing-loading-empty-states', 'Data views handle loading and empty states', 'DEFAULT', 'medium');
  const reducedMotionMeta = getRuleMeta(assignedRules, 'reduced-motion', 'Respect prefers-reduced-motion', 'REQUIRED', 'high');
  const inputSizeMeta = getRuleMeta(assignedRules, 'input-font-size-16', 'Body text and inputs at least 16px (prevents iOS zoom)', 'DEFAULT', 'medium');
  const genericAiMeta = getRuleMeta(assignedRules, 'generic-ai-signals', 'Avoid generic AI visual tells (DEFAULT)', 'DEFAULT', 'low');

  let missingAltCount = 0;
  let missingLabelCount = 0;
  let clickableIssueCount = 0;
  let backdropCount = 0;
  let maxNestingFound = 0;
  let maxNestingFile = '';
  let maxNestingLine = 1;
  let hasResponsiveSyntax = false;
  let hasMainLandmark = false;
  let h1Count = 0;
  let hasReducedMotion = false;

  // Global checks: prefers-reduced-motion, responsive breakpoints, small input fonts (EVERY instance), generic AI signals (EVERY instance)
  for (const file of scannableFiles) {
    if (/prefers-reduced-motion/i.test(file.content)) {
      hasReducedMotion = true;
    }
    if (/@media\s*\(|(?:\s|["'`])(?:sm|md|lg|xl|2xl):/.test(file.content)) {
      hasResponsiveSyntax = true;
    }

    // Small input font size (< 16px) — report EVERY matching instance
    if (['tsx', 'jsx', 'html'].includes(file.language)) {
      const smallInputRe = /<(?:input|select|textarea)\b[^>]*className=["'][^"']*\b(?:text-xs|text-sm|text-\[1[0-5]px\])[^"']*["'][^>]*>/gi;
      let sim: RegExpExecArray | null;
      while ((sim = smallInputRe.exec(file.content)) !== null) {
        const line = lineNumberAt(file.content, sim.index);
        findings.push({
          findingCode: nextCode(),
          category: 'Typography',
          ...inputSizeMeta,
          confidence: 'needs review',
          checkSource: 'deterministic',
          description: 'Form input uses a font-size utility smaller than 16px, which can trigger automatic zoom on iOS Safari.',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: sim[0].slice(0, 220),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Form inputs use at least 16px font size (DEFAULT).',
          observedResult: 'Compact text class (< 16px) found on input/select/textarea.',
          recommendedCorrection: 'Use text-base (16px) on input, select, and textarea controls unless a global CSS rule already forces 16px.',
          mustNotBreak: 'Preserve input height, placeholder legibility, and form layout alignment.',
          verificationStatus: 'Needs review',
        });
      }
    }

    // Generic AI visual & copy tells — at most 1 per pattern per file, skipping genuine skeleton loading pulses
    if (['tsx', 'jsx', 'css', 'scss', 'html'].includes(file.language)) {
      if (['css', 'scss'].includes(file.language) && (isThirdPartyCssFile(file.path, file.content) || isMinifiedOrBuiltBundle(file.path, file.content))) {
        continue;
      }
      const isSkeletonContext = /\b(?:skeleton|loading|placeholder|spinner|shimmer)\b/i.test(file.path + ' ' + file.content);
      const aiChecks: Array<{ label: string; regex: RegExp; skipIfSkeleton?: boolean }> = [
        { label: 'Endless pulse utility (animate-pulse)', regex: /\banimate-pulse\b/g, skipIfSkeleton: true },
        { label: 'Sparkle icon reference', regex: /\b(?:Sparkles|sparkle|fa-sparkles)\b/g },
        { label: 'Backdrop blur / heavy glassmorphism', regex: /\b(?:backdrop-blur-(?:md|lg|xl|2xl|3xl)|backdrop-filter\s*:\s*blur)/g },
        { label: 'Reflexive default font (Inter / Geist / Space Grotesk)', regex: /['"](?:Inter|Geist|Space Grotesk)['"]/gi },
        { label: 'Decorative radial glow / purple gradient', regex: /\b(?:radial-gradient|from-purple-|via-purple-|to-purple-)/gi },
        { label: 'Overused copy ("Welcome back!" or "AI-powered")', regex: /\b(?:Welcome back!|AI-powered)\b/gi },
      ];
      for (const check of aiChecks) {
        if (check.skipIfSkeleton && isSkeletonContext) continue;
        const hit = check.regex.exec(file.content);
        if (hit) {
          const line = lineNumberAt(file.content, hit.index);
          findings.push({
            findingCode: nextCode(),
            category: 'Generic AI Patterns',
            ...genericAiMeta,
            confidence: 'needs review',
            checkSource: 'deterministic',
            description: `Potential generic AI pattern: ${check.label}. Keep it if it fits your brand; swap it if it feels templated.`,
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: excerptAt(file.content, line),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Use intentional brand choices instead of templated styling defaults (DEFAULT).',
            observedResult: check.label,
            recommendedCorrection: 'Keep if intentional, or swap for a quieter surface or custom brand treatment.',
            mustNotBreak: 'Do not alter intentional brand identity or functional loading states.',
            verificationStatus: 'Needs review',
          });
        }
      }
    }
  }

  // Markup checks across TSX/JSX/HTML — report EVERY matching instance
  for (const file of markupFiles) {
    const content = file.content;
    if (/<main[\s>]/.test(content)) hasMainLandmark = true;
    const h1Matches = content.match(/<h1[\s>]/g);
    if (h1Matches) h1Count += h1Matches.length;

    // 1. Missing alt on <img> — EVERY instance
    const imgRegex = /<img\b[^>]*>/gi;
    let im: RegExpExecArray | null;
    while ((im = imgRegex.exec(content)) !== null) {
      if (!/\balt\s*=/.test(im[0])) {
        missingAltCount += 1;
        const line = lineNumberAt(content, im.index);
        findings.push({
          findingCode: nextCode(),
          category: 'Accessibility',
          ...altMeta,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: 'An <img> element is missing an alt attribute, leaving screen reader users without context.',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: im[0].slice(0, 260),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Every <img> has descriptive alt text (or alt="" for purely decorative media).',
          observedResult: 'Missing alt attribute.',
          recommendedCorrection: 'Add a concise alt description or alt="" with aria-hidden="true" if purely decorative.',
          mustNotBreak: 'Preserve image dimensions, src loading, and responsive sizing.',
          verificationStatus: 'Failed',
        });
      }
    }

    // 2. Icon-only <button> without aria-label/title & compact target checks — EVERY instance
    const buttonElements = findTagElements(content, ['button']);
    for (const btn of buttonElements) {
      const attrs = btn.attrs;
      const inner = btn.innerContent;
      const hasText = inner
        .replace(/<[^>]+>/g, '')
        .replace(/\{[^}]*\}/g, '')
        .trim().length > 0;
      const hasExpr = /\{[a-zA-Z0-9_?.[\]()\s'"`:+-]+\}/.test(inner) && !/^\{?\s*<(?:Icon|svg)/i.test(inner.trim());
      const hasAria = /\b(?:aria-label|aria-labelledby|title)\s*=/.test(attrs);
      if (!hasText && !hasExpr && !hasAria && /<(?:svg|Icon|i\b|[A-Z]\w*Icon)/i.test(inner)) {
        missingLabelCount += 1;
        const line = lineNumberAt(content, btn.openStart);
        findings.push({
          findingCode: nextCode(),
          category: 'Accessibility',
          ...labelMeta,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: 'Icon-only button lacks an accessible name (aria-label, aria-labelledby, or visible label).',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: btn.fullElement.replace(/\s+/g, ' ').slice(0, 240),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Every button provides an accessible name announced by assistive technology.',
          observedResult: 'No aria-label, title, or text content found inside icon button.',
          recommendedCorrection: 'Add aria-label describing the action (e.g., aria-label="Close dialog").',
          mustNotBreak: 'Preserve the button onClick handler, disabled state, and icon rendering.',
          verificationStatus: 'Failed',
        });
      }

      // Small interactive target check (DEFAULT, never REQUIRED)
      if (/\b(?:h-4|h-5|h-6|w-4|w-5|w-6|p-0\.5|p-1)\b/.test(attrs) && !/\b(?:min-h-\[4|h-10|h-11|h-12|py-2\.5|py-3)\b/.test(attrs)) {
        const line = lineNumberAt(content, btn.openStart);
        findings.push({
          findingCode: nextCode(),
          category: 'Accessibility',
          ...targetMeta,
          confidence: 'needs review',
          checkSource: 'deterministic',
          description: 'Button specifies compact sizing classes that may render below a comfortable 44px touch/click target.',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: btn.openTag.slice(0, 220),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Interactive controls aim for >= 44px target size on touch interfaces (DEFAULT).',
          observedResult: 'Detected compact Tailwind size/padding classes on <button>.',
          recommendedCorrection: 'Increase hit area with min-h-11 min-w-11 (or generous padding) while keeping the visual icon crisp.',
          mustNotBreak: 'Preserve surrounding row/toolbar alignment and icon centering.',
          verificationStatus: 'Needs review',
        });
      }
    }

    // 3. Inputs without accessible label hint — EVERY instance
    const inputRegex = /<(?:input|select|textarea)\b([^>]*)\/?>/gi;
    let inm: RegExpExecArray | null;
    while ((inm = inputRegex.exec(content)) !== null) {
      const attrs = inm[1];
      if (/type\s*=\s*["']hidden["']/.test(attrs)) continue;
      const hasAria = /\b(?:aria-label|aria-labelledby|id)\s*=/.test(attrs);
      if (!hasAria) {
        missingLabelCount += 1;
        const line = lineNumberAt(content, inm.index);
        findings.push({
          findingCode: nextCode(),
          category: 'Accessibility',
          ...labelMeta,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: 'Form control has no id (for <label htmlFor>), aria-label, or aria-labelledby attribute.',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: inm[0].slice(0, 240),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Every form field is programmatically linked to a visible label or aria-label.',
          observedResult: 'Missing id / aria-label / aria-labelledby.',
          recommendedCorrection: 'Associate a <label htmlFor="..."> or add aria-label to the input element.',
          mustNotBreak: 'Keep form value binding, validation attributes, and onChange behavior unchanged.',
          verificationStatus: 'Failed',
        });
      }
    }

    // 4. Clickable non-semantic div/span & backdrop-escape (ONLY when explicitly requested by an assigned Design Bible rule)
    const runBackdropEscapeCheck = isCustomCheckEnabled(assignedRules, 'backdrop-escape');
    const runSemanticHtmlCheck = isCustomCheckEnabled(assignedRules, 'incorrect-semantic-html');
    if (runBackdropEscapeCheck || runSemanticHtmlCheck) {
      const hasEscape = fileHandlesEscapeKey(content);
      const divAndSpanElements = findTagElements(content, ['div', 'span']);
      for (const el of divAndSpanElements) {
        if (!/\bonClick\s*=/.test(el.attrs)) continue;
        const line = lineNumberAt(content, el.openStart);

        // Case A: Click-outside backdrop / overlay scrim
        if (isClickOutsideBackdrop(el.attrs, el.innerContent)) {
          if (!runBackdropEscapeCheck) continue;
          backdropCount += 1;
          if (!hasEscape) {
            clickableIssueCount += 1;
            findings.push({
              findingCode: nextCode(),
              category: 'Accessibility',
              ...backdropMeta,
              confidence: 'confirmed',
              checkSource: 'deterministic',
              description: `Click-outside backdrop <${el.tagName}> dismisses on pointer click, but no Escape key handler was found in ${file.path}. Do not convert a backdrop into a focusable <button>.`,
              evidenceFile: file.path,
              evidenceLine: line,
              evidenceExcerpt: el.openTag.slice(0, 240),
              affectedComponent: componentNameFromPath(file.path),
              expectedResult: 'Keep click-outside backdrop non-focusable (not in tab order) and support closing the overlay with the Escape key.',
              observedResult: 'No Escape keydown/keyup handler detected in this file.',
              recommendedCorrection: 'Keep the backdrop as a non-focusable element (with aria-hidden="true") and add a keydown listener that closes the overlay when event.key === "Escape".',
              mustNotBreak: 'Preserve pointer click-outside dismissal, overlay z-index/positioning, and avoid placing the backdrop in the keyboard tab order.',
              verificationStatus: 'Failed',
            });
          } else {
            findings.push({
              findingCode: nextCode(),
              category: 'Accessibility',
              ...backdropMeta,
              confidence: 'confirmed',
              checkSource: 'deterministic',
              description: `Click-outside backdrop <${el.tagName}> is kept non-focusable and an Escape key handler is present in ${file.path}.`,
              evidenceFile: file.path,
              evidenceLine: line,
              evidenceExcerpt: el.openTag.slice(0, 240),
              affectedComponent: componentNameFromPath(file.path),
              expectedResult: 'Backdrop remains non-focusable while keyboard users can dismiss via Escape.',
              observedResult: 'Escape key handler detected in file; backdrop not flagged for conversion to <button>.',
              recommendedCorrection: 'No action required. Ensure focus returns to the trigger element when dismissed.',
              mustNotBreak: 'Do not convert this backdrop into a focusable <button>.',
              verificationStatus: 'Passed',
            });
          }
          continue;
        }

        if (!runSemanticHtmlCheck) continue;

        // Case B: Already has role + keyboard handler (unless it nests interactive descendants!)
        const hasRole = /\brole\s*=/.test(el.attrs);
        const hasKeyHandler = /\bonKey(?:Down|Up|Press)\s*=/.test(el.attrs);
        const nestedInteractive = hasInteractiveDescendant(el.innerContent);

        if (nestedInteractive) {
          clickableIssueCount += 1;
          findings.push({
            findingCode: nextCode(),
            category: 'Accessibility',
            ...semanticMeta,
            confidence: 'confirmed',
            checkSource: 'deterministic',
            description: `Clickable <${el.tagName}> contains an interactive child (<button>, <a>, or form control). Never wrap the parent in a <button> or add role="button" to the parent because nested interactive controls break HTML semantics and keyboard focus.`,
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: el.fullElement.replace(/\s+/g, ' ').slice(0, 260),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Use sibling interactive controls inside a non-interactive container instead of nesting a <button>/<a> inside another clickable element.',
            observedResult: `Clickable <${el.tagName}> encloses interactive descendant element(s).`,
            recommendedCorrection: 'Remove onClick from the parent container and expose the primary card action and secondary button/link as sibling controls (e.g., a sibling <button> or stretched <a> alongside the action button inside a plain non-interactive container).',
            mustNotBreak: 'Preserve the inner button/link click handler, keyboard focusability, and prevent accidental double-firing or blocked clicks.',
            verificationStatus: 'Failed',
          });
          continue;
        }

        if (!hasRole || !hasKeyHandler) {
          clickableIssueCount += 1;
          findings.push({
            findingCode: nextCode(),
            category: 'Accessibility',
            ...semanticMeta,
            confidence: 'confirmed',
            checkSource: 'deterministic',
            description: `Non-semantic <${el.tagName}> handles click events without proper role and keyboard handler, and contains no interactive child elements.`,
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: el.openTag.slice(0, 240),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Use a native <button type="button"> or <a> element, or provide role, tabIndex={0}, and onKeyDown.',
            observedResult: 'Found onClick on non-interactive element without role/onKeyDown.',
            recommendedCorrection: 'Replace with a semantic <button type="button"> (or <a> if navigating) for native focus and keyboard activation.',
            mustNotBreak: 'Preserve the existing onClick handler, visual layout, and disabled/active styling.',
            verificationStatus: 'Failed',
          });
        }
      }
    }

    // 5. Deep nested <div> depth
    let depth = 0;
    const tagRegex = /<\/?div\b[^>]*>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = tagRegex.exec(content)) !== null) {
      const tag = tm[0];
      if (tag.startsWith('</')) {
        depth = Math.max(0, depth - 1);
      } else if (!tag.endsWith('/>')) {
        depth += 1;
        if (depth > maxNestingFound) {
          maxNestingFound = depth;
          maxNestingFile = file.path;
          maxNestingLine = lineNumberAt(content, tm.index);
        }
      }
    }
  }

  // Hand-written native UI checks (Android XML/Kotlin/Java & iOS Swift)
  for (const file of nativeFiles) {
    if (file.language === 'xml') {
      const imgViewRe = /<Image(?:View|Button)\b[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = imgViewRe.exec(file.content)) !== null) {
        if (!/android:contentDescription\s*=/.test(m[0])) {
          missingAltCount += 1;
          const line = lineNumberAt(file.content, m.index);
          findings.push({
            findingCode: nextCode(),
            category: 'Accessibility',
            ...altMeta,
            confidence: 'confirmed',
            checkSource: 'deterministic',
            description: 'Android ImageView/ImageButton is missing android:contentDescription for TalkBack users.',
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: m[0].slice(0, 240),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Add android:contentDescription="@string/..." or @null for purely decorative images.',
            observedResult: 'Missing android:contentDescription attribute.',
            recommendedCorrection: 'Add android:contentDescription with a concise localized string (or @null if decorative).',
            mustNotBreak: 'Preserve layout constraints, drawables, and click listeners.',
            verificationStatus: 'Failed',
          });
        }
      }
    } else if (file.language === 'kotlin') {
      const composeIconBtnRe = /IconButton\s*\([^)]*\)\s*\{[\s\S]{0,200}?Icon\s*\([^)]*contentDescription\s*=\s*null/gi;
      let m: RegExpExecArray | null;
      while ((m = composeIconBtnRe.exec(file.content)) !== null) {
        missingLabelCount += 1;
        const line = lineNumberAt(file.content, m.index);
        findings.push({
          findingCode: nextCode(),
          category: 'Accessibility',
          ...labelMeta,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: 'Jetpack Compose IconButton contains an Icon with contentDescription = null and no accessible label.',
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: m[0].replace(/\s+/g, ' ').slice(0, 240),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'IconButton actions provide a non-null contentDescription for TalkBack.',
          observedResult: 'contentDescription = null inside IconButton.',
          recommendedCorrection: 'Pass a concise descriptive contentDescription string resource to Icon.',
          mustNotBreak: 'Keep IconButton onClick handler and modifier sizing intact.',
          verificationStatus: 'Failed',
        });
      }
    } else if (file.language === 'swift') {
      const swiftImgRe = /Image\s*\(\s*systemName\s*:\s*["'][^"']+["']\s*\)/g;
      let m: RegExpExecArray | null;
      while ((m = swiftImgRe.exec(file.content)) !== null) {
        const nearby = file.content.slice(m.index, m.index + 240);
        if (!/\.accessibilityLabel\b/.test(nearby) && !/\.accessibilityHidden\s*\(\s*true\s*\)/.test(nearby)) {
          missingAltCount += 1;
          const line = lineNumberAt(file.content, m.index);
          findings.push({
            findingCode: nextCode(),
            category: 'Accessibility',
            ...altMeta,
            confidence: 'needs review',
            checkSource: 'deterministic',
            description: 'SwiftUI SF Symbol Image(systemName:) lacks an adjacent .accessibilityLabel or .accessibilityHidden(true).',
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: excerptAt(file.content, line),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Decorative symbols are hidden from VoiceOver and meaningful symbols have .accessibilityLabel.',
            observedResult: 'No accessibility modifier found near Image(systemName:).',
            recommendedCorrection: 'Add .accessibilityLabel("...") if meaningful or .accessibilityHidden(true) if decorative.',
            mustNotBreak: 'Keep SwiftUI view layout, tinting, and enclosing Button action intact.',
            verificationStatus: 'Needs review',
          });
        }
      }
    }
  }

  // Loading & empty states check ONLY when explicitly requested by an assigned Design Bible rule (not in Official Bible)
  if (isCustomCheckEnabled(assignedRules, 'missing-loading-empty-states')) {
    for (const file of codeFiles) {
      const doesDataLoad = /\b(?:fetch\s*\(|onSnapshot\s*\(|getDocs\s*\(|axios\.)/.test(file.content);
      const rendersList = /\.map\s*\(/.test(file.content);
      if (doesDataLoad && rendersList) {
        const hasLoading = /\b(?:loading|isLoading|isPending|Skeleton|skeleton)\b/.test(file.content);
        const hasEmpty = /\b(?:\.length\s*===\s*0|\.length\s*<\s*1|empty|EmptyState|No\s+[a-z]+\s+found)\b/i.test(file.content);
        if (!hasLoading || !hasEmpty) {
          const matchIdx = file.content.search(/\b(?:fetch\s*\(|onSnapshot\s*\(|getDocs\s*\(|axios\.)/);
          const ln = lineNumberAt(file.content, Math.max(0, matchIdx));
          findings.push({
            findingCode: nextCode(),
            category: 'Components',
            ...stateMeta,
            confidence: 'needs review',
            checkSource: 'deterministic',
            description: `Data-loading file renders mapped collections without explicit ${!hasLoading && !hasEmpty ? 'loading and empty' : !hasLoading ? 'loading' : 'empty'} state handling.`,
            evidenceFile: file.path,
            evidenceLine: ln,
            evidenceExcerpt: excerptAt(file.content, ln),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Every asynchronous list view handles loading, empty, and error states explicitly (DEFAULT).',
            observedResult: `Missing ${!hasLoading && !hasEmpty ? 'loading & empty' : !hasLoading ? 'loading' : 'empty'} state branch.`,
            recommendedCorrection: 'Add a skeleton loading state and an explicit empty state with a primary action when collections are empty.',
            mustNotBreak: 'Keep existing data fetching logic, caching, and successful list rendering intact.',
            verificationStatus: 'Needs review',
          });
        }
      }
    }
  }

  // Passing summary findings when zero violations found
  if (missingAltCount === 0 && (markupFiles.length > 0 || nativeFiles.length > 0)) {
    findings.push({
      findingCode: nextCode(),
      category: 'Accessibility',
      ...altMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: 'All static images scanned include accessibility descriptions.',
      evidenceFile: markupFiles[0]?.path || nativeFiles[0]?.path || '',
      evidenceLine: 1,
      evidenceExcerpt: `Scanned ${markupFiles.length} web markup and ${nativeFiles.length} native UI file(s).`,
      affectedComponent: 'Images',
      expectedResult: 'Every image has alternative text.',
      observedResult: '0 missing image descriptions.',
      recommendedCorrection: 'No action required.',
      mustNotBreak: 'Keep existing alt attributes.',
      verificationStatus: 'Passed',
    });
  }

  if (missingLabelCount === 0 && markupFiles.length > 0) {
    findings.push({
      findingCode: nextCode(),
      category: 'Accessibility',
      ...labelMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: 'All static buttons and form controls scanned have accessible label attributes or inner text.',
      evidenceFile: markupFiles[0].path,
      evidenceLine: 1,
      evidenceExcerpt: `Scanned ${markupFiles.length} markup file(s).`,
      affectedComponent: 'Interactive Controls',
      expectedResult: 'Accessible names present on controls.',
      observedResult: '0 unlabeled controls detected.',
      recommendedCorrection: 'Verify dynamic names and portal elements with axe-core in a rendered browser.',
      mustNotBreak: 'Keep existing accessible labels intact.',
      verificationStatus: 'Passed',
    });
  }

  if (
    isCustomCheckEnabled(assignedRules, 'incorrect-semantic-html') &&
    clickableIssueCount === 0 &&
    backdropCount === 0 &&
    markupFiles.length > 0
  ) {
    findings.push({
      findingCode: nextCode(),
      category: 'Accessibility',
      ...semanticMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: 'No clickable non-semantic <div> or <span> handlers missing keyboard attributes were detected.',
      evidenceFile: markupFiles[0].path,
      evidenceLine: 1,
      evidenceExcerpt: `Main landmark present: ${hasMainLandmark ? 'yes' : 'not detected'}; <h1> count: ${h1Count}.`,
      affectedComponent: 'Document Structure',
      expectedResult: 'Use native interactive elements and semantic landmarks.',
      observedResult: '0 non-semantic click handlers detected.',
      recommendedCorrection: hasMainLandmark ? 'No action required.' : 'Wrap primary content in a <main> landmark element.',
      mustNotBreak: 'Preserve semantic landmark structure.',
      verificationStatus: hasMainLandmark ? 'Passed' : 'Needs review',
    });
  }

  if (maxNestingFound > 6) {
    findings.push({
      findingCode: nextCode(),
      category: 'Layout',
      ...nestingMeta,
      confidence: 'needs review',
      checkSource: 'deterministic',
      description: `Maximum nested <div> depth reached ${maxNestingFound} levels, indicating potential wrapper bloat or card-within-card nesting.`,
      evidenceFile: maxNestingFile,
      evidenceLine: maxNestingLine,
      evidenceExcerpt: excerptAt(scannableFiles.find((f) => f.path === maxNestingFile)?.content || '', maxNestingLine),
      affectedComponent: componentNameFromPath(maxNestingFile),
      expectedResult: 'Keep container nesting depth <= 6 levels (DEFAULT).',
      observedResult: `Peak depth of ${maxNestingFound} nested <div> tags.`,
      recommendedCorrection: 'Flatten redundant layout wrappers using CSS Grid/Flexbox and separate sections with whitespace instead of nested boxes.',
      mustNotBreak: 'Preserve responsive grid/flex alignment and scroll containers.',
      verificationStatus: 'Needs review',
    });
  } else if (markupFiles.length > 0) {
    findings.push({
      findingCode: nextCode(),
      category: 'Layout',
      ...nestingMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: `Container nesting depth stayed within bounds (peak depth: ${maxNestingFound}).`,
      evidenceFile: markupFiles[0].path,
      evidenceLine: 1,
      evidenceExcerpt: `Peak nested <div> depth: ${maxNestingFound}.`,
      affectedComponent: 'Layout Structure',
      expectedResult: 'Peak depth <= 6 levels.',
      observedResult: `Peak depth: ${maxNestingFound}.`,
      recommendedCorrection: 'No action required.',
      mustNotBreak: 'Keep layout hierarchy clean.',
      verificationStatus: 'Passed',
    });
  }

  // Responsive breakpoint check ONLY when explicitly requested by an assigned Design Bible rule (not in Official Bible)
  if (isCustomCheckEnabled(assignedRules, 'missing-responsive-breakpoints') && (markupFiles.length > 0 || cssFiles.length > 0)) {
    if (!hasResponsiveSyntax) {
      findings.push({
        findingCode: nextCode(),
        category: 'Responsive',
        ...responsiveMeta,
        confidence: 'needs review',
        checkSource: 'deterministic',
        description: 'No CSS @media queries or responsive utility breakpoints (sm:, md:, lg:, xl:) were detected.',
        evidenceFile: markupFiles[0]?.path || cssFiles[0]?.path || '',
        evidenceLine: 1,
        evidenceExcerpt: 'Searched all first-party web files for @media and responsive utility prefixes.',
        affectedComponent: 'Responsive Layout',
        expectedResult: 'Interfaces adapt cleanly across mobile, tablet, and desktop viewports (DEFAULT).',
        observedResult: '0 responsive breakpoint rules detected.',
        recommendedCorrection: 'Add breakpoint rules for mobile (<= 640px), tablet (768px), and desktop (>= 1024px) viewports.',
        mustNotBreak: 'Keep desktop spacing and content readability intact.',
        verificationStatus: 'Needs review',
      });
    } else {
      findings.push({
        findingCode: nextCode(),
        category: 'Responsive',
        ...responsiveMeta,
        confidence: 'confirmed',
        checkSource: 'deterministic',
        description: 'Responsive breakpoint definitions (@media or responsive utility classes) are present in the codebase.',
        evidenceFile: markupFiles[0]?.path || cssFiles[0]?.path || '',
        evidenceLine: 1,
        evidenceExcerpt: 'Detected responsive CSS/utility breakpoints.',
        affectedComponent: 'Responsive Layout',
        expectedResult: 'Responsive rules exist for multiple viewport widths.',
        observedResult: 'Responsive breakpoints detected.',
        recommendedCorrection: 'Verify rendered overflow and wrapping in Playwright across mobile/tablet/desktop viewports.',
        mustNotBreak: 'Maintain responsive breakpoints.',
        verificationStatus: 'Passed',
      });
    }
  }

  // Reduced Motion (REQUIRED per official DesignUnicorn Bible)
  if (cssFiles.length > 0 || scannableFiles.some((f) => f.language === 'html')) {
    findings.push({
      findingCode: nextCode(),
      category: 'Accessibility',
      ...reducedMotionMeta,
      confidence: 'confirmed',
      checkSource: 'deterministic',
      description: hasReducedMotion
        ? 'Stylesheets respect the prefers-reduced-motion media query.'
        : 'No prefers-reduced-motion media query was detected in first-party stylesheets.',
      evidenceFile: cssFiles[0]?.path || scannableFiles[0]?.path || '',
      evidenceLine: 1,
      evidenceExcerpt: hasReducedMotion
        ? 'Detected @media (prefers-reduced-motion) safeguard.'
        : 'Searched all first-party source files for prefers-reduced-motion.',
      affectedComponent: 'Global Styles',
      expectedResult: 'Animations and transitions honor user Reduce Motion preference.',
      observedResult: hasReducedMotion ? 'prefers-reduced-motion rule present.' : 'Not detected in source.',
      recommendedCorrection: hasReducedMotion
        ? 'No action required.'
        : 'Add @media (prefers-reduced-motion: reduce) rules to suppress non-essential motion and shorten transitions.',
      mustNotBreak: 'Keep functional state feedback (e.g., loading indicators and focus rings) clear.',
      verificationStatus: hasReducedMotion ? 'Passed' : 'Failed',
    });
  }

  // Honest visual verification finding
  const playwrightAvailable = Boolean(options?.playwrightAvailable);
  const visualStatus = playwrightAvailable
    ? 'Browser runtime available; static source run only (no isolated app render executed).'
    : 'Not verified: uploaded archives are inspected statically and are not executed on the host.';
  findings.push({
    findingCode: nextCode(),
    category: 'Visual Hierarchy',
    ruleTitle: 'Rendered screenshot, alignment & overflow inspection',
    classification: 'DEFAULT',
    severity: 'medium',
    confidence: 'needs review',
    checkSource: 'visual',
    description: 'Visual hierarchy, alignment, layout balance, horizontal overflow, and real computed contrast require rendering the target application in an isolated browser environment. Static source inspection never fabricates visual verification results.',
    evidenceFile: '',
    evidenceLine: 0,
    evidenceExcerpt: visualStatus,
    affectedComponent: 'Viewport Profiles (390×844, 768×1024, 1440×900)',
    expectedResult: 'Screenshots captured and evaluated with axe-core in an isolated Playwright environment.',
    observedResult: 'Unable to verify from static archive alone.',
    recommendedCorrection: 'Export the generated Playwright + axe-core verification script from the Visual Verification panel and run it inside an isolated container against your staging URL.',
    mustNotBreak: 'Do not mark visual checks Passed without real rendered screenshots.',
    verificationStatus: 'Unable to verify',
  });

  // Official Design Bible Section 6 checks ONLY (removed hardcoded unrequested bouncy/copy-icon/dialog suggestions).

  // 1. Shared button loading/copied state across sibling controls (Section 6: Isolated button feedback)
  const sharedButtonMeta = getRuleMeta(
    assignedRules,
    'shared-button-feedback',
    'Isolate pressed, loading, and copied state per button',
    'DEFAULT',
    'medium',
  );
  for (const file of markupFiles) {
    const btns = findTagElements(file.content, ['button', 'Button']);
    if (btns.length < 2) continue;

    // Collect shared simple busy identifiers bound to loading={ident} / isLoading={ident} / disabled={busyIdent}
    const busyCounts = new Map<string, { count: number; loadingHit: boolean; firstBtn: ParsedElement }>();
    const copyKeyCounts = new Map<string, { count: number; firstBtn: ParsedElement }>();
    const bareCopiedButtons: ParsedElement[] = [];

    for (const btn of btns) {
      const loadingMatch = btn.attrs.match(/\b(?:loading|isLoading)\s*=\s*\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\}/);
      if (loadingMatch) {
        const ident = loadingMatch[1];
        const prev = busyCounts.get(ident);
        if (prev) {
          prev.count += 1;
          prev.loadingHit = true;
        } else {
          busyCounts.set(ident, { count: 1, loadingHit: true, firstBtn: btn });
        }
      }
      const disabledMatch = btn.attrs.match(/\bdisabled\s*=\s*\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\}/);
      if (disabledMatch && /(?:busy|loading|pending|running|submitting|saving|verify)/i.test(disabledMatch[1])) {
        const ident = disabledMatch[1];
        const prev = busyCounts.get(ident);
        if (prev) {
          prev.count += 1;
        } else {
          busyCounts.set(ident, { count: 1, loadingHit: false, firstBtn: btn });
        }
      }

      const keyMatch = btn.fullElement.match(/\bcopiedKey\s*===\s*['"]([^'"]+)['"]/);
      if (keyMatch) {
        const keyLit = keyMatch[1];
        const prev = copyKeyCounts.get(keyLit);
        if (prev) prev.count += 1;
        else copyKeyCounts.set(keyLit, { count: 1, firstBtn: btn });
      } else if (/\bcopied\s*\?\s*['"][^'"]+['"]/.test(btn.fullElement)) {
        bareCopiedButtons.push(btn);
      }
    }

    let emittedSharedForFile = false;
    for (const [ident, info] of busyCounts.entries()) {
      if (info.loadingHit && info.count >= 2) {
        const line = lineNumberAt(file.content, info.firstBtn.openStart);
        findings.push({
          findingCode: nextCode(),
          category: 'Motion & Polish',
          ...sharedButtonMeta,
          ruleTitle: `Isolate "${ident}" state per button instead of sharing it`,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: `Multiple sibling buttons in ${file.path} bind to the same \`${ident}\` boolean (${info.count} controls), so pressing one button causes unpressed buttons to spin or disable together.`,
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: info.firstBtn.openTag.slice(0, 240),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Each button binds to its own scoped key (e.g., busyKey === "action-id") so only the pressed button reacts.',
          observedResult: `${info.count} sibling buttons share \`${ident}\`.`,
          recommendedCorrection: `Replace boolean \`${ident}\` with a keyed string state (e.g. \`useState<string | null>(null)\` and \`loading={busyKey === 'action'}\`) so only the clicked button updates.`,
          mustNotBreak: 'Prevent accidental double-submission inside click handlers without changing sibling button visuals.',
          verificationStatus: 'Needs review',
        });
        emittedSharedForFile = true;
        break;
      }
    }

    if (!emittedSharedForFile) {
      for (const [keyLit, info] of copyKeyCounts.entries()) {
        if (info.count >= 2) {
          const line = lineNumberAt(file.content, info.firstBtn.openStart);
          findings.push({
            findingCode: nextCode(),
            category: 'Motion & Polish',
            ...sharedButtonMeta,
            ruleTitle: `Scope copy state key "${keyLit}" per button`,
            confidence: 'confirmed',
            checkSource: 'deterministic',
            description: `${info.count} sibling buttons in ${file.path} reuse the identical \`copiedKey === '${keyLit}'\` check, making other Copy buttons animate when only one is pressed.`,
            evidenceFile: file.path,
            evidenceLine: line,
            evidenceExcerpt: info.firstBtn.openTag.slice(0, 240),
            affectedComponent: componentNameFromPath(file.path),
            expectedResult: 'Each Copy button checks its own distinct key.',
            observedResult: `Shared literal key '${keyLit}' across ${info.count} buttons.`,
            recommendedCorrection: `Give each Copy button a distinct slot key (e.g., '${keyLit}-header', '${keyLit}-footer') so only the pressed button shows confirmation.`,
            mustNotBreak: 'Keep clipboard write behavior and confirmation label timing intact.',
            verificationStatus: 'Needs review',
          });
          emittedSharedForFile = true;
          break;
        }
      }
    }

    if (!emittedSharedForFile && bareCopiedButtons.length >= 2) {
      const firstBtn = bareCopiedButtons[0];
      const line = lineNumberAt(file.content, firstBtn.openStart);
      findings.push({
        findingCode: nextCode(),
        category: 'Motion & Polish',
        ...sharedButtonMeta,
        ruleTitle: 'Scope copied feedback per button instead of sharing one boolean',
        confidence: 'needs review',
        checkSource: 'deterministic',
        description: `${bareCopiedButtons.length} buttons in ${file.path} depend on a single \`copied\` boolean, so pressing one triggers copied feedback on the others.`,
        evidenceFile: file.path,
        evidenceLine: line,
        evidenceExcerpt: firstBtn.openTag.slice(0, 240),
        affectedComponent: componentNameFromPath(file.path),
        expectedResult: 'Each copy button tracks its own identifier.',
        observedResult: `${bareCopiedButtons.length} buttons read the same \`copied\` flag.`,
        recommendedCorrection: 'Track `copiedKey: string | null` and compare each button against its own unique id.',
        mustNotBreak: 'Preserve clipboard copy feedback and icon transition timing.',
        verificationStatus: 'Needs review',
      });
    }
  }

  // 5. Floating menus, selects, and popovers missing origin-aware animation
  const menuOriginMeta = getRuleMeta(
    assignedRules,
    'menu-transform-origin',
    'Make dropdowns, selects, and popovers origin-aware',
    'DEFAULT',
    'low',
  );
  const cssHasMenuOrigin = cssFiles.some((f) =>
    /(?:transform-origin|--radix-[a-z-]+transform-origin|du-menu|origin-\[var\()/i.test(f.content),
  );
  const menuTagRe =
    /<(SelectPrimitive\.Content|DropdownPrimitive\.Content|DropdownMenuPrimitive\.Content|DropdownMenuContent|PopoverPrimitive\.Content|PopoverContent|ContextMenuContent|MenubarContent|MenuItems|Menu\.Items)(?=[\s/>])/g;
  for (const file of markupFiles) {
    let m: RegExpExecArray | null;
    menuTagRe.lastIndex = 0;
    while ((m = menuTagRe.exec(file.content)) !== null) {
      const compName = m[1];
      const openEnd = readOpeningTagEnd(file.content, m.index + m[0].length);
      if (!openEnd) continue;
      const openTag = file.content.slice(m.index, openEnd.endIdx + 1);
      const hasInlineOrigin = /(?:transformOrigin|transform-origin|--radix-[a-z-]+transform-origin|origin-\[var\()/i.test(openTag);
      const hasOriginClass = /\b(?:du-menu|origin-top|origin-bottom|origin-left|origin-right|origin-\[)/.test(openTag);
      if (!hasInlineOrigin && !(hasOriginClass && cssHasMenuOrigin)) {
        const line = lineNumberAt(file.content, m.index);
        findings.push({
          findingCode: nextCode(),
          category: 'Motion & Polish',
          ...menuOriginMeta,
          ruleTitle: `Make ${compName} open from its trigger origin`,
          confidence: 'confirmed',
          checkSource: 'deterministic',
          description: `${compName} in ${file.path} renders without a trigger transform-origin or side-aware entrance curve, so menus appear detached instead of growing from the pressed button.`,
          evidenceFile: file.path,
          evidenceLine: line,
          evidenceExcerpt: openTag.slice(0, 240),
          affectedComponent: componentNameFromPath(file.path),
          expectedResult: 'Menus anchor transform-origin to the trigger edge (e.g., var(--radix-*-content-transform-origin)) and ease in along data-side.',
          observedResult: `No transformOrigin or origin-aware menu animation detected on ${compName}.`,
          recommendedCorrection: `Set \`style={{ transformOrigin: 'var(--radix-*-content-transform-origin)' }}\` and pair with a short scale + directional \`[data-side]\` entrance animation (honoring prefers-reduced-motion).`,
          mustNotBreak: 'Keep collision flipping, portal layering, keyboard navigation, and focus trapping working.',
          verificationStatus: 'Needs review',
        });
        break;
      }
    }
  }

  // Note: Never dump un-evidenced subjective/screen-pattern Design Bible rules as forced "Suggestions".
  // Specific custom Bible checks stay summarized in Standards and available on demand via AI evaluation.

  // Tally exact counts
  const counts = {
    total: findings.length,
    passed: 0,
    failed: 0,
    needsReview: 0,
    notApplicable: 0,
    unableToVerify: 0,
    overridden: 0,
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };

  for (const f of findings) {
    if (f.evidenceExcerpt) {
      f.evidenceExcerpt = redactSecrets(f.evidenceExcerpt);
    }
    if (f.verificationStatus === 'Passed') counts.passed += 1;
    else if (f.verificationStatus === 'Failed') counts.failed += 1;
    else if (f.verificationStatus === 'Needs review') counts.needsReview += 1;
    else if (f.verificationStatus === 'Not applicable') counts.notApplicable += 1;
    else if (f.verificationStatus === 'Unable to verify') counts.unableToVerify += 1;
    else if (f.verificationStatus === 'Intentionally overridden') counts.overridden += 1;

    if (f.verificationStatus !== 'Passed' && f.verificationStatus !== 'Not applicable') {
      counts[f.severity] += 1;
    }
  }

  const evaluated = counts.passed + counts.failed;
  const compliancePct = evaluated > 0 ? Math.round((counts.passed / evaluated) * 100) : null;
  const scoreFormula = evaluated > 0
    ? `Objective Deterministic Compliance = Passed (${counts.passed}) / [Passed (${counts.passed}) + Failed (${counts.failed})] × 100 = ${compliancePct}%. Excludes ${counts.needsReview} Needs review, ${counts.unableToVerify} Unable to verify, and ${counts.notApplicable} Not applicable.`
    : 'No deterministic checks resolved to Passed or Failed.';

  return {
    findings,
    counts,
    compliancePct,
    scoreFormula,
    visualVerificationStatus: visualStatus,
    skippedFilesCount: skippedFiles.length,
    tokenSummary: {
      cssTokensDeclared: declaredTokens.size,
      cssTokensUsed: usedTokenNames.size,
      uniqueRawColors: rawHexLocations.size,
      uniqueFontFamilies: usedFonts.size,
      unusedFontFamilies: unusedLoadedFonts.length,
      uniqueRadiusValues: radiusValues.size,
      offGridSpacingCount: offGridSpacing.length,
    },
    ruleCoverage:
      assignedRules.length > 0 ? buildRuleCoverageSummary(assignedRules, findings) : undefined,
  };
}
