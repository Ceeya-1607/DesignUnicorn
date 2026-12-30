import { redactSecrets } from '../../shared/secretRedaction';
import {
  collectCssVariables,
  computeWcagContrast,
  extractSelectorFromExcerpt,
  findClosestAccessibleTextColor,
  findCssRuleForLine,
  parseCssRules,
  resolveCssValue,
  verifyCssSnippetMatchesFinding,
} from '../../shared/cssRules';
import type { FindingRecord, ProjectFileRecord } from './types';

export interface ExtractedSnippet {
  rawCode: string;
  lines: string[];
  originalLines: string[];
  indentPrefix: string;
  startLine: number;
  endLine: number;
  targetLine: number;
  language: string;
  fromSourceFile: boolean;
}

export interface DiffLine {
  type: 'context' | 'del' | 'add';
  text: string;
  beforeLineNum?: number;
  afterLineNum?: number;
  isTargetLine?: boolean;
}

export interface PlaceholderSpec {
  key: 'label' | 'color';
  title: string;
  inputPlaceholder: string;
  defaultToken: string;
  helperNote?: string;
}

export type RuleKind =
  | 'missing-input-label'
  | 'missing-button-label'
  | 'missing-img-alt'
  | 'off-grid-spacing'
  | 'input-font-16'
  | 'small-target'
  | 'clickable-non-semantic'
  | 'color-contrast'
  | 'other';

export interface ContrastInfo {
  selector: string | null;
  beforeFg: string | null;
  beforeBg: string | null;
  beforeRatio: number | null;
  afterFg: string | null;
  afterRatio: number | null;
  afterDirection?: 'darker' | 'lighter' | 'unchanged';
}

export interface BeforeAfterFixResult {
  ruleKind: RuleKind;
  before: ExtractedSnippet;
  after: {
    code: string;
    lines: string[];
    startLine: number;
    source: 'deterministic' | 'ai';
    label?: string;
  } | null;
  diffLines: DiffLine[];
  placeholderSpec: PlaceholderSpec | null;
  validationMessage?: string;
  snippetInvalidReason?: string;
  contrastInfo?: ContrastInfo;
}

// --- Shared color / contrast helpers matching analyzer.ts ---
function parseColorToRgb(raw: string): { r: number; g: number; b: number } | null {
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

function channelToLinear(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function computeContrastRatio(fgRaw: string, bgRaw: string): number | null {
  const fg = parseColorToRgb(fgRaw);
  const bg = parseColorToRgb(bgRaw);
  if (!fg || !bg) return null;
  const l1 = 0.2126 * channelToLinear(fg.r) + 0.7152 * channelToLinear(fg.g) + 0.0722 * channelToLinear(fg.b);
  const l2 = 0.2126 * channelToLinear(bg.r) + 0.7152 * channelToLinear(bg.g) + 0.0722 * channelToLinear(bg.b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

// --- Rule classification ---
export function detectRuleKind(item: FindingRecord): RuleKind {
  const desc = item.description.toLowerCase();
  const obs = item.observedResult.toLowerCase();
  const title = item.ruleTitle.toLowerCase();
  const excerpt = (item.evidenceExcerpt || '').trim();

  if (
    desc.includes('form control has no id') ||
    obs.includes('missing id / aria-label') ||
    (/^<(?:input|select|textarea)\b/i.test(excerpt) && title.includes('accessible'))
  ) {
    return 'missing-input-label';
  }
  if (
    desc.includes('icon-only button') ||
    obs.includes('icon button') ||
    (/^<button\b/i.test(excerpt) && title.includes('accessible'))
  ) {
    return 'missing-button-label';
  }
  if (desc.includes('<img> element is missing an alt') || obs.includes('missing alt')) {
    return 'missing-img-alt';
  }
  if (item.category === 'Spacing' && item.verificationStatus !== 'Passed') {
    return 'off-grid-spacing';
  }
  if (title.includes('16px') || desc.includes('16px')) {
    return 'input-font-16';
  }
  if (title.includes('tap target') || desc.includes('44px') || obs.includes('compact tailwind size')) {
    return 'small-target';
  }
  if (
    (desc.includes('non-semantic <') || obs.includes('without role')) &&
    !desc.includes('interactive child') &&
    !desc.includes('click-outside backdrop')
  ) {
    return 'clickable-non-semantic';
  }
  if (item.category === 'Color & Contrast' && item.verificationStatus === 'Failed') {
    return 'color-contrast';
  }
  return 'other';
}

// --- Dedent & line utilities ---
function dedentLines(rawLines: string[]): { lines: string[]; indentPrefix: string } {
  const nonEmpty = rawLines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0) return { lines: rawLines.map((l) => l.trimEnd()), indentPrefix: '' };

  let minIndent = Infinity;
  for (const l of nonEmpty) {
    const m = l.match(/^[ \t]*/);
    const len = m ? m[0].length : 0;
    if (len < minIndent) minIndent = len;
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return { lines: rawLines, indentPrefix: '' };
  }
  const prefix = nonEmpty[0].slice(0, minIndent);
  return {
    lines: rawLines.map((l) => (l.length >= minIndent ? l.slice(minIndent) : l.trimStart())),
    indentPrefix: prefix,
  };
}

function lineNumberAtOffset(content: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < content.length; i++) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

function offsetAtLineNumber(lines: string[], targetLine: number): number {
  const clamped = Math.max(1, Math.min(lines.length, targetLine));
  let offset = 0;
  for (let i = 0; i < clamped - 1; i++) {
    offset += lines[i].length + 1;
  }
  return offset;
}

function readOpeningTagEnd(source: string, startAfterTag: number): { endIdx: number; selfClosing: boolean } | null {
  let i = startAfterTag;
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
      while (j >= startAfterTag && /\s/.test(source[j])) j -= 1;
      return { endIdx: i, selfClosing: source[j] === '/' };
    }
    i += 1;
  }
  return null;
}

const VOID_HTML_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

function findBalancedElementSpan(source: string, tagOpenIdx: number, tagName: string): { start: number; end: number } | null {
  const lower = source.toLowerCase();
  const tagLower = tagName.toLowerCase();
  const openInfo = readOpeningTagEnd(source, tagOpenIdx + 1 + tagName.length);
  if (!openInfo) return null;

  if (openInfo.selfClosing || VOID_HTML_TAGS.has(tagLower)) {
    return { start: tagOpenIdx, end: openInfo.endIdx + 1 };
  }

  let depth = 1;
  let cursor = openInfo.endIdx + 1;
  while (cursor < source.length && depth > 0) {
    const nextLt = source.indexOf('<', cursor);
    if (nextLt === -1) break;
    if (lower.startsWith(`</${tagLower}`, nextLt)) {
      const after = nextLt + 2 + tagLower.length;
      if (/\s|>/.test(source[after] || '')) {
        const gt = source.indexOf('>', after);
        if (gt !== -1) {
          depth -= 1;
          if (depth === 0) return { start: tagOpenIdx, end: gt + 1 };
          cursor = gt + 1;
          continue;
        }
      }
    } else if (lower.startsWith(`<${tagLower}`, nextLt)) {
      const after = nextLt + 1 + tagLower.length;
      if (/\s|>|\//.test(source[after] || '')) {
        const nested = readOpeningTagEnd(source, after);
        if (nested) {
          if (!nested.selfClosing) depth += 1;
          cursor = nested.endIdx + 1;
          continue;
        }
      }
    }
    cursor = nextLt + 1;
  }

  // Fallback to opening tag if unclosed wrapper
  return { start: tagOpenIdx, end: openInfo.endIdx + 1 };
}

function findCssRuleSpan(source: string, targetOffset: number): { start: number; end: number } | null {
  // Walk all top-level CSS rule blocks `selector { ... }`
  let i = 0;
  while (i < source.length) {
    // Skip comments and whitespace before selector
    while (i < source.length) {
      if (/\s/.test(source[i])) {
        i += 1;
        continue;
      }
      if (source[i] === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        i = close === -1 ? source.length : close + 2;
        continue;
      }
      break;
    }
    if (i >= source.length) break;

    const ruleStart = i;
    let openBrace = -1;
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
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        i = close === -1 ? source.length : close + 2;
        continue;
      }
      if (ch === '{') {
        openBrace = i;
        break;
      }
      if (ch === ';') {
        // Standalone at-rule like @import ...;
        if (targetOffset >= ruleStart && targetOffset <= i) {
          return { start: ruleStart, end: i + 1 };
        }
        i += 1;
        openBrace = -2;
        break;
      }
      i += 1;
    }
    if (openBrace === -2) continue;
    if (openBrace === -1) break;

    let depth = 1;
    i = openBrace + 1;
    quote = null;
    while (i < source.length && depth > 0) {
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
      if (ch === '"' || ch === "'") {
        quote = ch;
        i += 1;
        continue;
      }
      if (ch === '/' && source[i + 1] === '*') {
        const close = source.indexOf('*/', i + 2);
        i = close === -1 ? source.length : close + 2;
        continue;
      }
      if (ch === '{') depth += 1;
      else if (ch === '}') depth -= 1;
      i += 1;
    }
    const ruleEnd = i;
    if (targetOffset >= ruleStart && targetOffset <= ruleEnd) {
      // If it's a wrapper like @media, check inside it first for inner rule!
      const header = source.slice(ruleStart, openBrace).trim();
      if (header.startsWith('@media') || header.startsWith('@supports')) {
        const inner = findCssRuleSpan(source.slice(openBrace + 1, ruleEnd - 1), targetOffset - (openBrace + 1));
        if (inner) {
          return { start: openBrace + 1 + inner.start, end: openBrace + 1 + inner.end };
        }
      }
      return { start: ruleStart, end: ruleEnd };
    }
  }
  return null;
}

function findSourceFile(files: ProjectFileRecord[], evidenceFile: string): ProjectFileRecord | undefined {
  if (!evidenceFile || files.length === 0) return undefined;
  const norm = evidenceFile.replace(/^\.\//, '');
  return (
    files.find((f) => f.path === evidenceFile) ||
    files.find((f) => f.path.replace(/^\.\//, '') === norm) ||
    files.find((f) => f.path.endsWith(`/${norm}`))
  );
}

/**
 * Extracts exact Before source lines from the uploaded/linked source file
 * covering the full affected JSX/HTML element or CSS rule, stripped of shared leading indent.
 */
export function extractBeforeSnippet(
  item: FindingRecord,
  files: ProjectFileRecord[],
): ExtractedSnippet {
  const file = findSourceFile(files, item.evidenceFile);
  if (file && item.evidenceLine > 0) {
    // Normalize CRLF cleanly and mask any likely secrets (preserving exact line count)
    const normalized = redactSecrets(file.content.replace(/\r\n/g, '\n'));
    const allLines = normalized.split('\n');
    const targetLine = Math.max(1, Math.min(allLines.length, item.evidenceLine));
    const targetOffset = offsetAtLineNumber(allLines, targetLine);
    const lang = (file.language || '').toLowerCase();

    if (lang === 'css' || lang === 'scss' || /\.(?:css|scss)$/i.test(file.path)) {
      const parsedRules = parseCssRules(normalized, { skipFontFace: true, skipKeyframes: true });
      const selectorHint = extractSelectorFromExcerpt(item.evidenceExcerpt);
      const matchedRule = findCssRuleForLine(parsedRules, targetLine, selectorHint || undefined);
      if (matchedRule) {
        const startLine = matchedRule.startLine;
        const endLine = Math.min(allLines.length, matchedRule.endLine);
        if (endLine - startLine <= 36) {
          const slice = allLines.slice(startLine - 1, endLine);
          const { lines, indentPrefix } = dedentLines(slice);
          return {
            rawCode: lines.join('\n'),
            lines,
            originalLines: slice,
            indentPrefix,
            startLine,
            endLine,
            targetLine: startLine,
            language: lang || 'css',
            fromSourceFile: true,
          };
        }
      }
      // Keep unused helper reference suppressed
      void findCssRuleSpan;
    } else if (['tsx', 'jsx', 'html'].includes(lang) || /\.(?:tsx|jsx|html)$/i.test(file.path)) {
      const lineStr = allLines[targetLine - 1] || '';
      const excerptTagMatch = (item.evidenceExcerpt || '').trim().match(/^<([A-Za-z][A-Za-z0-9_.-]*)/);
      const hintTag = excerptTagMatch ? excerptTagMatch[1] : null;

      // 1. Check opening tag directly on targetLine
      const openTagsOnLine: Array<{ idx: number; tag: string }> = [];
      const tagOpenRe = /<([A-Za-z][A-Za-z0-9_.-]*)(?=[\s/>]|$)/g;
      let m: RegExpExecArray | null;
      while ((m = tagOpenRe.exec(lineStr)) !== null) {
        if (m.index > 0 && lineStr[m.index - 1] === '/') continue;
        openTagsOnLine.push({ idx: targetOffset + m.index, tag: m[1] });
      }

      let chosenSpan: { start: number; end: number } | null = null;
      const preferred = hintTag
        ? openTagsOnLine.find((t) => t.tag.toLowerCase() === hintTag.toLowerCase()) || openTagsOnLine[0]
        : openTagsOnLine[0];

      if (preferred) {
        chosenSpan = findBalancedElementSpan(normalized, preferred.idx, preferred.tag);
      } else {
        // Scan backward up to 2000 chars for the enclosing opening tag matching hintTag (or closest tag)
        const searchFrom = Math.max(0, targetOffset - 2000);
        const prefixSlice = normalized.slice(searchFrom, targetOffset + lineStr.length);
        const candidates: Array<{ idx: number; tag: string }> = [];
        let cm: RegExpExecArray | null;
        while ((cm = tagOpenRe.exec(prefixSlice)) !== null) {
          if (cm.index > 0 && prefixSlice[cm.index - 1] === '/') continue;
          if (!hintTag || cm[1].toLowerCase() === hintTag.toLowerCase()) {
            candidates.push({ idx: searchFrom + cm.index, tag: cm[1] });
          }
        }
        for (let k = candidates.length - 1; k >= 0; k--) {
          const span = findBalancedElementSpan(normalized, candidates[k].idx, candidates[k].tag);
          if (span && span.end >= targetOffset) {
            chosenSpan = span;
            break;
          }
        }
      }

      if (chosenSpan) {
        const startLine = lineNumberAtOffset(normalized, chosenSpan.start);
        let endLine = Math.min(allLines.length, lineNumberAtOffset(normalized, Math.max(chosenSpan.start, chosenSpan.end - 1)));
        // If a massive container div spans > 32 lines, show only its opening tag lines cleanly
        if (endLine - startLine > 32) {
          const tagOpenOnly = readOpeningTagEnd(normalized, chosenSpan.start + 1);
          if (tagOpenOnly) {
            endLine = Math.min(
              allLines.length,
              lineNumberAtOffset(normalized, tagOpenOnly.endIdx),
            );
          }
        }
        const slice = allLines.slice(startLine - 1, endLine);
        const { lines, indentPrefix } = dedentLines(slice);
        return {
          rawCode: lines.join('\n'),
          lines,
          originalLines: slice,
          indentPrefix,
          startLine,
          endLine,
          targetLine,
          language: lang || 'tsx',
          fromSourceFile: true,
        };
      }
    }

    // Line-window fallback from real source file when element/rule span wasn't bounded
    const startLine = Math.max(1, targetLine - 1);
    const endLine = Math.min(allLines.length, targetLine + 2);
    const slice = allLines.slice(startLine - 1, endLine);
    const { lines, indentPrefix } = dedentLines(slice);
    return {
      rawCode: lines.join('\n'),
      lines,
      originalLines: slice,
      indentPrefix,
      startLine,
      endLine,
      targetLine,
      language: lang || 'tsx',
      fromSourceFile: true,
    };
  }

  // Fallback when source files aren't loaded
  const raw = redactSecrets((item.evidenceExcerpt || 'No source snippet available.').replace(/\r\n/g, '\n'));
  const rawLines = raw.split('\n');
  const { lines, indentPrefix } = dedentLines(rawLines);
  const startLine = Math.max(1, item.evidenceLine || 1);
  return {
    rawCode: lines.join('\n'),
    lines,
    originalLines: rawLines,
    indentPrefix,
    startLine,
    endLine: startLine + lines.length - 1,
    targetLine: startLine,
    language: /\.(?:css|scss)$/i.test(item.evidenceFile || '') ? 'css' : 'tsx',
    fromSourceFile: false,
  };
}

// --- Structural Parsers (verify After parses cleanly without syntax errors) ---
export function validateJsxHtmlSnippet(code: string): { ok: boolean; reason?: string } {
  let i = 0;
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;

  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return { ok: false, reason: 'Unclosed block comment' };
      i = close + 2;
      continue;
    }
    if (ch === '/' && code[i + 1] === '/') {
      const nl = code.indexOf('\n', i + 2);
      i = nl === -1 ? code.length : nl + 1;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === quote) {
          closed = true;
          i += 1;
          break;
        }
        if ((quote === '"' || quote === "'") && code[i] === '\n') {
          return { ok: false, reason: 'Unclosed string literal' };
        }
        i += 1;
      }
      if (!closed) return { ok: false, reason: 'Unclosed string literal' };
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) return { ok: false, reason: 'Unmatched closing brace' };
    } else if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) return { ok: false, reason: 'Unmatched closing parenthesis' };
    } else if (ch === '[') bracketDepth += 1;
    else if (ch === ']') {
      bracketDepth -= 1;
      if (bracketDepth < 0) return { ok: false, reason: 'Unmatched closing bracket' };
    }
    i += 1;
  }

  if (braceDepth !== 0 || parenDepth !== 0 || bracketDepth !== 0) {
    return { ok: false, reason: 'Unbalanced braces or parentheses' };
  }

  // Verify opening tags cleanly close with > or /> and have no attribute gluing like "type=
  const openTagRe = /<([A-Za-z][A-Za-z0-9_.-]*)(?=[\s/>])/g;
  const tagStack: string[] = [];
  let m: RegExpExecArray | null;
  const allTagRe = /<\/?([A-Za-z][A-Za-z0-9_.-]*)(?=[\s/>])/g;
  while ((m = allTagRe.exec(code)) !== null) {
    const isClosing = code[m.index + 1] === '/';
    const tag = m[1];
    if (isClosing) {
      const gt = code.indexOf('>', m.index + 2 + tag.length);
      if (gt === -1) return { ok: false, reason: `Unclosed closing tag </${tag}>` };
      const top = tagStack.pop();
      if (top && top.toLowerCase() !== tag.toLowerCase()) {
        return { ok: false, reason: `Mismatched closing tag </${tag}>` };
      }
    } else {
      const openEnd = readOpeningTagEnd(code, m.index + 1 + tag.length);
      if (!openEnd) return { ok: false, reason: `Unclosed tag <${tag}>` };
      const attrs = code.slice(m.index + 1 + tag.length, openEnd.selfClosing ? openEnd.endIdx - 1 : openEnd.endIdx);
      // Guard against glued attributes like `aria-label="x"type="text"`
      if (/["'](?=[A-Za-z_-]+=)/.test(attrs)) {
        return { ok: false, reason: 'Missing whitespace between JSX attributes' };
      }
      if (!openEnd.selfClosing && !VOID_HTML_TAGS.has(tag.toLowerCase())) {
        tagStack.push(tag);
      }
    }
  }
  void openTagRe;
  if (tagStack.length > 0) {
    return { ok: false, reason: `Unclosed <${tagStack[tagStack.length - 1]}> element` };
  }
  return { ok: true };
}

export function validateCssSnippet(code: string): { ok: boolean; reason?: string } {
  let braceDepth = 0;
  let parenDepth = 0;
  let i = 0;
  while (i < code.length) {
    const ch = code[i];
    if (ch === '/' && code[i + 1] === '*') {
      const close = code.indexOf('*/', i + 2);
      if (close === -1) return { ok: false, reason: 'Unclosed CSS comment' };
      i = close + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch;
      i += 1;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\') {
          i += 2;
          continue;
        }
        if (code[i] === q) {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) return { ok: false, reason: 'Unclosed CSS string' };
      continue;
    }
    if (ch === '{') braceDepth += 1;
    else if (ch === '}') {
      braceDepth -= 1;
      if (braceDepth < 0) return { ok: false, reason: 'Unmatched closing brace' };
    } else if (ch === '(') parenDepth += 1;
    else if (ch === ')') {
      parenDepth -= 1;
      if (parenDepth < 0) return { ok: false, reason: 'Unmatched closing parenthesis' };
    }
    i += 1;
  }
  if (braceDepth !== 0 || parenDepth !== 0) {
    return { ok: false, reason: 'Unbalanced CSS braces or parentheses' };
  }
  // Check property declarations have non-empty values
  const bodies = code.match(/\{([^{}]+)\}/g) || [];
  for (const block of bodies) {
    const inner = block.slice(1, -1);
    const decls = inner.split(';').map((s) => s.trim()).filter(Boolean);
    for (const d of decls) {
      const clean = d.replace(/\/\*[\s\S]*?\*\//g, '').trim();
      if (!clean) continue;
      const colonIdx = clean.indexOf(':');
      if (colonIdx <= 0) return { ok: false, reason: 'Malformed CSS declaration' };
      const prop = clean.slice(0, colonIdx).trim();
      const val = clean.slice(colonIdx + 1).trim();
      if (!/^[A-Za-z_-][A-Za-z0-9_-]*$/.test(prop) || !val) {
        return { ok: false, reason: `Invalid CSS property "${prop}"` };
      }
    }
  }
  return { ok: true };
}

export function validateSnippetSyntax(code: string, language: string): { ok: boolean; reason?: string } {
  if (!code.trim()) return { ok: false, reason: 'Empty snippet' };
  const lang = language.toLowerCase();
  if (lang === 'css' || lang === 'scss') return validateCssSnippet(code);
  return validateJsxHtmlSnippet(code);
}

/**
 * Re-runs the exact rule condition that produced the finding on the After snippet.
 * Returns true if the original rule would NO LONGER flag it.
 */
export function verifyRuleResolved(ruleKind: RuleKind, afterCode: string, item?: FindingRecord): boolean {
  switch (ruleKind) {
    case 'missing-input-label': {
      const m = afterCode.match(/<(?:input|select|textarea)\b([^>]*)\/?>/i);
      if (!m) return false;
      const attrs = m[1];
      const labelMatch = attrs.match(/\b(?:aria-label|aria-labelledby|id)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]+)\})/);
      if (!labelMatch) return false;
      const val = (labelMatch[1] ?? labelMatch[2] ?? labelMatch[3] ?? '').trim();
      return val.length > 0;
    }
    case 'missing-button-label': {
      const openEnd = readOpeningTagEnd(afterCode, afterCode.indexOf('<button') + 7);
      if (!openEnd) return false;
      const attrs = afterCode.slice(afterCode.indexOf('<button') + 7, openEnd.endIdx);
      const labelMatch = attrs.match(/\b(?:aria-label|aria-labelledby|title)\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([^}]+)\})/);
      if (!labelMatch) return false;
      const val = (labelMatch[1] ?? labelMatch[2] ?? labelMatch[3] ?? '').trim();
      return val.length > 0;
    }
    case 'missing-img-alt': {
      const m = afterCode.match(/<img\b([^>]*)\/?>/i);
      if (!m) return false;
      return /\balt\s*=/.test(m[1]);
    }
    case 'off-grid-spacing': {
      // Check CSS spacing declarations, inline styles, and Tailwind arbitrary pixel classes
      const cssSpacingRe = /(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block))?\s*:\s*([^;}\n]+)/gi;
      let cm: RegExpExecArray | null;
      while ((cm = cssSpacingRe.exec(afterCode)) !== null) {
        const pxMatches = cm[1].match(/\b(\d+(?:\.\d+)?)px\b/g) || [];
        for (const px of pxMatches) {
          const n = parseFloat(px);
          if (n > 2 && n % 4 !== 0) return false;
        }
      }
      const inlineSpacingRe = /\b(?:padding(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|margin(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|gap|rowGap|columnGap)\s*:\s*(?:['"]([^'"]+)['"]|(\d+(?:\.\d+)?)\b)/g;
      let im: RegExpExecArray | null;
      while ((im = inlineSpacingRe.exec(afterCode)) !== null) {
        if (im[1]) {
          const pxMatches = im[1].match(/\b(\d+(?:\.\d+)?)px\b/g) || [];
          for (const px of pxMatches) {
            const n = parseFloat(px);
            if (n > 2 && n % 4 !== 0) return false;
          }
        } else if (im[2]) {
          const n = parseFloat(im[2]);
          if (n > 2 && n % 4 !== 0) return false;
        }
      }
      const twSpacingRe = /\b(?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-\[(\d+(?:\.\d+)?)px\]/g;
      let tm: RegExpExecArray | null;
      while ((tm = twSpacingRe.exec(afterCode)) !== null) {
        const n = parseFloat(tm[1]);
        if (n > 2 && n % 4 !== 0) return false;
      }
      return true;
    }
    case 'input-font-16': {
      return !/<(?:input|select|textarea)\b[^>]*class(?:Name)?=["'][^"']*\b(?:text-xs|text-sm|text-\[1[0-5]px\])[^"']*["'][^>]*>/i.test(
        afterCode,
      );
    }
    case 'small-target': {
      const m = afterCode.match(/<button\b([^>]*)>/i);
      if (!m) return false;
      const attrs = m[1];
      const stillCompact = /\b(?:h-4|h-5|h-6|w-4|w-5|w-6|p-0\.5|p-1)\b/.test(attrs);
      const hasMinTarget = /\b(?:min-h-\[4|min-h-11|min-h-12|h-10|h-11|h-12|py-2\.5|py-3)\b/.test(attrs);
      return !stillCompact || hasMinTarget;
    }
    case 'clickable-non-semantic': {
      const trimmed = afterCode.trim();
      if (/^<button\b/i.test(trimmed)) return true;
      return /\brole\s*=/.test(trimmed) && /\bonKey(?:Down|Up|Press)\s*=/.test(trimmed);
    }
    case 'color-contrast': {
      const colorMatch = afterCode.match(/(?:^|[;\s])color\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)/i);
      const bgMatch = afterCode.match(/background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)/i);
      if (!colorMatch || !bgMatch) {
        // Check if user provided a contrast info via item and replaced with non-literal var? Wait: require verified literal ratio >= 4.5 for CSS color contrast!
        void item;
        return false;
      }
      const ratio = computeContrastRatio(colorMatch[1], bgMatch[1]);
      return ratio !== null && ratio >= 4.5;
    }
    default:
      return false;
  }
}

// --- Deterministic Code Transforms (NO AI, NO invented domain strings/colors) ---
function insertAttributeIntoTag(lines: string[], attrName: string, attrValue: string): string[] | null {
  const full = lines.join('\n');
  const tagRe = /^(\s*<[A-Za-z][A-Za-z0-9_.-]*)/;
  const firstLineMatch = lines[0]?.match(tagRe);
  if (!firstLineMatch) return null;

  // Replace existing empty attr if somehow present? No, only insert when absent.
  const attrPair = `${attrName}="${attrValue.replace(/"/g, '&quot;')}"`;

  if (lines.length === 1) {
    // Single-line tag: insert right before /> or >
    const openEnd = readOpeningTagEnd(full, firstLineMatch[1].length);
    if (!openEnd) return null;
    const insertPos = openEnd.selfClosing ? openEnd.endIdx - 1 : openEnd.endIdx;
    // Trim trailing space before /> if needed
    const before = full.slice(0, insertPos).replace(/\s+$/, '');
    const after = full.slice(insertPos);
    return [`${before} ${attrPair}${openEnd.selfClosing ? ' ' : ''}${after}`];
  }

  // Multi-line tag: insert cleanly on the second line using sibling attribute indentation
  const siblingIndentMatch = lines.slice(1).find((l) => l.trim() && !l.trim().startsWith('/>') && !l.trim().startsWith('>'));
  const attrIndent = siblingIndentMatch ? (siblingIndentMatch.match(/^(\s*)/)?.[1] || '  ') : '  ';
  const next = [...lines];
  next.splice(1, 0, `${attrIndent}${attrPair}`);
  return next;
}

function snapTo4px(num: number): number {
  if (num <= 2) return num;
  return Math.max(4, Math.round(num / 4) * 4);
}

function replaceOffGridSpacingInLines(lines: string[], targetIdx: number): string[] | null {
  const next = [...lines];
  let changed = false;

  const transformLine = (line: string): string => {
    let updated = line;
    // 1. CSS property spacing
    updated = updated.replace(
      /((?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block))?\s*:\s*)([^;}\n]+)/gi,
      (_, prefix: string, expr: string) => {
        const fixedExpr = expr.replace(/\b(\d+(?:\.\d+)?)px\b/g, (m, numStr: string) => {
          const n = parseFloat(numStr);
          if (n > 2 && n % 4 !== 0) {
            changed = true;
            return `${snapTo4px(n)}px`;
          }
          return m;
        });
        return `${prefix}${fixedExpr}`;
      },
    );

    // 2. Inline React spacing string or numeric
    updated = updated.replace(
      /(\b(?:padding(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|margin(?:Top|Right|Bottom|Left|Inline|Block|Horizontal|Vertical)?|gap|rowGap|columnGap)\s*:\s*)(?:(['"])([^'"]+)\2|(\d+(?:\.\d+)?)\b)/g,
      (full, prefix: string, quote: string | undefined, strVal: string | undefined, numStr: string | undefined) => {
        if (quote && strVal) {
          const fixedStr = strVal.replace(/\b(\d+(?:\.\d+)?)px\b/g, (m, pxStr: string) => {
            const n = parseFloat(pxStr);
            if (n > 2 && n % 4 !== 0) {
              changed = true;
              return `${snapTo4px(n)}px`;
            }
            return m;
          });
          return `${prefix}${quote}${fixedStr}${quote}`;
        }
        if (numStr) {
          const n = parseFloat(numStr);
          if (n > 2 && n % 4 !== 0) {
            changed = true;
            return `${prefix}${snapTo4px(n)}`;
          }
        }
        return full;
      },
    );

    // 3. Tailwind arbitrary pixel classes: p-[13px], gap-[6px], mt-[10px]
    updated = updated.replace(
      /\b((?:p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-\[)(\d+(?:\.\d+)?)(px\])/g,
      (full, prefix: string, numStr: string, suffix: string) => {
        const n = parseFloat(numStr);
        if (n > 2 && n % 4 !== 0) {
          changed = true;
          return `${prefix}${snapTo4px(n)}${suffix}`;
        }
        return full;
      },
    );

    return updated;
  };

  if (targetIdx >= 0 && targetIdx < next.length) {
    next[targetIdx] = transformLine(next[targetIdx]);
  }
  // If target line didn't contain the spacing (e.g., multi-line block), transform matching lines
  if (!changed) {
    for (let i = 0; i < next.length; i++) {
      next[i] = transformLine(next[i]);
    }
  }

  return changed ? next : null;
}

// --- LCS Line Diff ---
export function computeLineDiff(
  beforeLines: string[],
  afterLines: string[],
  startLine: number,
  targetLine: number,
): DiffLine[] {
  const m = beforeLines.length;
  const n = afterLines.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (beforeLines[i] === afterLines[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let bLine = startLine;
  let aLine = startLine;

  while (i < m && j < n) {
    if (beforeLines[i] === afterLines[j]) {
      out.push({
        type: 'context',
        text: beforeLines[i],
        beforeLineNum: bLine,
        afterLineNum: aLine,
        isTargetLine: bLine === targetLine,
      });
      i += 1;
      j += 1;
      bLine += 1;
      aLine += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({
        type: 'del',
        text: beforeLines[i],
        beforeLineNum: bLine,
        isTargetLine: bLine === targetLine,
      });
      i += 1;
      bLine += 1;
    } else {
      out.push({
        type: 'add',
        text: afterLines[j],
        afterLineNum: aLine,
      });
      j += 1;
      aLine += 1;
    }
  }
  while (i < m) {
    out.push({
      type: 'del',
      text: beforeLines[i],
      beforeLineNum: bLine,
      isTargetLine: bLine === targetLine,
    });
    i += 1;
    bLine += 1;
  }
  while (j < n) {
    out.push({
      type: 'add',
      text: afterLines[j],
      afterLineNum: aLine,
    });
    j += 1;
    aLine += 1;
  }
  return out;
}

/**
 * Builds verified Before & After snippets for a finding.
 * Simple cases are generated deterministically with code (never inventing copy/colors).
 * Candidates must BOTH parse cleanly AND stop triggering the original rule; otherwise After is omitted.
 */
export function buildBeforeAfterFix(
  item: FindingRecord,
  files: ProjectFileRecord[],
  customPlaceholders?: { label?: string; color?: string },
): BeforeAfterFixResult {
  const before = extractBeforeSnippet(item, files);
  const ruleKind = detectRuleKind(item);
  const lines = before.lines;
  const targetIdx = Math.max(0, Math.min(lines.length - 1, before.targetLine - before.startLine));

  let candidateLines: string[] | null = null;
  let placeholderSpec: PlaceholderSpec | null = null;
  let validationMessage: string | undefined;
  let snippetInvalidReason: string | undefined;
  let contrastInfo: ContrastInfo | undefined;

  if (ruleKind === 'missing-input-label') {
    placeholderSpec = {
      key: 'label',
      title: 'Accessible label',
      inputPlaceholder: 'Describe this field (e.g. Search)',
      defaultToken: 'Add label',
      helperNote: 'Editable placeholder — customize before pasting into your code.',
    };
    const labelText = customPlaceholders?.label?.trim() || placeholderSpec.defaultToken;
    candidateLines = insertAttributeIntoTag(lines, 'aria-label', labelText);
  } else if (ruleKind === 'missing-button-label') {
    placeholderSpec = {
      key: 'label',
      title: 'Button label',
      inputPlaceholder: 'Describe button action (e.g. Close)',
      defaultToken: 'Add label',
      helperNote: 'Editable placeholder — customize before pasting into your code.',
    };
    const labelText = customPlaceholders?.label?.trim() || placeholderSpec.defaultToken;
    candidateLines = insertAttributeIntoTag(lines, 'aria-label', labelText);
  } else if (ruleKind === 'missing-img-alt') {
    placeholderSpec = {
      key: 'label',
      title: 'Image alt text',
      inputPlaceholder: 'Describe this image',
      defaultToken: 'Add description',
      helperNote: 'Editable placeholder — use "" if the image is purely decorative.',
    };
    const altText = customPlaceholders?.label?.trim() || placeholderSpec.defaultToken;
    candidateLines = insertAttributeIntoTag(lines, 'alt', altText);
  } else if (ruleKind === 'off-grid-spacing') {
    candidateLines = replaceOffGridSpacingInLines(lines, targetIdx);
  } else if (ruleKind === 'input-font-16') {
    const joined = lines.join('\n');
    const replaced = joined.replace(/\b(?:text-xs|text-sm|text-\[1[0-5]px\])\b/g, 'text-base');
    if (replaced !== joined) candidateLines = replaced.split('\n');
  } else if (ruleKind === 'small-target') {
    const joined = lines.join('\n');
    const replaced = joined.replace(
      /\bclass(Name)?\s*=\s*(["'])([^"']*)\2/,
      (full, nameSuffix: string | undefined, q: string, val: string) => {
        if (/\bmin-h-11\b/.test(val)) return full;
        return `class${nameSuffix || ''}=${q}${val.trim()} min-h-11 min-w-11${q}`;
      },
    );
    if (replaced !== joined) candidateLines = replaced.split('\n');
  } else if (ruleKind === 'clickable-non-semantic') {
    const joined = lines.join('\n');
    const tagM = joined.match(/^(\s*)<(div|span)\b([\s\S]*)/i);
    if (tagM) {
      const origTag = tagM[2];
      let converted = joined.replace(new RegExp(`^(\\s*)<${origTag}\\b`, 'i'), '$1<button type="button"');
      const closeRe = new RegExp(`</${origTag}>\\s*$`, 'i');
      if (closeRe.test(converted)) {
        converted = converted.replace(closeRe, '</button>');
      }
      if (converted !== joined) candidateLines = converted.split('\n');
    }
  } else if (ruleKind === 'color-contrast') {
    const selector = extractSelectorFromExcerpt(item.evidenceExcerpt);
    const pairMatch = item.observedResult.match(/\(([^)\s]+)\s+on\s+([^)\s]+)\)/i);
    const expectedFg = pairMatch ? pairMatch[1] : null;
    const expectedBg = pairMatch ? pairMatch[2] : null;

    // Strict guard: never display or copy a CSS snippet that doesn't contain the reported selector & colors
    const snippetMatch = verifyCssSnippetMatchesFinding({
      snippet: before.rawCode,
      selector,
      fg: expectedFg,
      bg: expectedBg,
    });
    if (!snippetMatch.ok) {
      snippetInvalidReason = snippetMatch.reason || 'Extracted CSS snippet does not match the reported finding.';
      return {
        ruleKind,
        before,
        after: null,
        diffLines: [],
        placeholderSpec: null,
        snippetInvalidReason,
        validationMessage: snippetInvalidReason,
      };
    }

    const cssVars = collectCssVariables(
      files.filter((f) => ['css', 'scss'].includes((f.language || '').toLowerCase()) || /\.(?:css|scss)$/i.test(f.path)).map((f) => f.content),
    );
    const joined = lines.join('\n');
    const colorMatch = joined.match(/(^|[;{\s])(color\s*:\s*)([^;}\n]+)/im);
    const bgMatch = joined.match(/background(?:-color)?\s*:\s*([^;}\n]+)/i);

    const rawFg = colorMatch ? colorMatch[3].trim() : expectedFg || '';
    const rawBg = bgMatch ? bgMatch[1].trim() : expectedBg || '';
    const resolvedFg = rawFg ? resolveCssValue(rawFg, cssVars) : '';
    const resolvedBg = rawBg ? resolveCssValue(rawBg, cssVars) : '';
    const fgTokenMatch = resolvedFg.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)/i);
    const bgTokenMatch = resolvedBg.match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]+\)|white|black)/i);
    const beforeFg = fgTokenMatch ? fgTokenMatch[1] : expectedFg;
    const beforeBg = bgTokenMatch ? bgTokenMatch[1] : expectedBg;
    const beforeRatio = beforeFg && beforeBg ? computeWcagContrast(beforeFg, beforeBg) : null;

    contrastInfo = {
      selector,
      beforeFg,
      beforeBg,
      beforeRatio,
      afterFg: null,
      afterRatio: null,
    };

    placeholderSpec = {
      key: 'color',
      title: 'Text color (>= 4.5:1)',
      inputPlaceholder: 'Override hex color (optional)',
      defaultToken: '',
      helperNote: 'Auto-calculated closest shade reaching 4.5:1. Enter a hex color to override.',
    };

    const userColor = customPlaceholders?.color?.trim();
    if (userColor) {
      if (!beforeBg) {
        validationMessage = 'No resolved background color found to verify contrast.';
      } else {
        const userRatio = computeWcagContrast(userColor, beforeBg);
        if (userRatio === null) {
          validationMessage = 'Enter a valid hex, rgb(), black, or white color.';
        } else if (userRatio < 4.5) {
          validationMessage = `Contrast is ${userRatio.toFixed(2)}:1 — needs at least 4.5:1 against ${beforeBg}.`;
        } else if (colorMatch) {
          const updated = joined.replace(
            /(^|[;{\s])(color\s*:\s*)([^;}\n]+)/im,
            `$1$2${userColor}`,
          );
          if (updated !== joined) {
            candidateLines = updated.split('\n');
            contrastInfo = {
              ...contrastInfo,
              afterFg: userColor,
              afterRatio: userRatio,
            };
          }
        }
      }
    } else if (beforeFg && beforeBg && colorMatch) {
      const closest = findClosestAccessibleTextColor(beforeFg, beforeBg, 4.5);
      if (!closest) {
        validationMessage = `Could not calculate an accessible text color reaching 4.5:1 against ${beforeBg}.`;
      } else {
        const updated = joined.replace(
          /(^|[;{\s])(color\s*:\s*)([^;}\n]+)/im,
          `$1$2${closest.hex}`,
        );
        if (updated !== joined) {
          candidateLines = updated.split('\n');
          contrastInfo = {
            ...contrastInfo,
            afterFg: closest.hex,
            afterRatio: closest.ratio,
            afterDirection: closest.direction,
          };
        } else {
          validationMessage = 'Could not replace the color declaration safely in this CSS block.';
        }
      }
    } else {
      validationMessage = !beforeBg
        ? 'No literal background color found on this rule to compute a 4.5:1 fix.'
        : 'Could not locate a parseable text color declaration to adjust.';
    }
  }

  if (candidateLines) {
    const candidateCode = redactSecrets(candidateLines.join('\n'));
    const maskedCandidateLines = candidateCode.split('\n');
    const syntax = validateSnippetSyntax(candidateCode, before.language);
    const resolved = syntax.ok ? verifyRuleResolved(ruleKind, candidateCode, item) : false;

    if (syntax.ok && resolved) {
      const diffLines = computeLineDiff(before.lines, maskedCandidateLines, before.startLine, before.targetLine);
      return {
        ruleKind,
        before,
        after: {
          code: candidateCode,
          lines: maskedCandidateLines,
          startLine: before.startLine,
          source: 'deterministic',
        },
        diffLines,
        placeholderSpec,
        contrastInfo,
      };
    }

    // Either parse check or original rule re-check failed -> do not show as a fix
    validationMessage = syntax.ok
      ? 'Automatic edit did not clear the original check, so no After fix is shown.'
      : `Automatic edit failed syntax check (${syntax.reason || 'invalid syntax'}).`;
  }

  return {
    ruleKind,
    before,
    after: null,
    diffLines: [],
    placeholderSpec,
    validationMessage,
    snippetInvalidReason,
    contrastInfo,
  };
}

/**
 * Validates an AI-proposed code block before ever displaying it as an After fix.
 * Returns null if no valid snippet is present, syntax fails, or the original rule still flags it.
 */
export function verifyAiAfterCandidate(
  item: FindingRecord,
  aiOutput: string,
  before: ExtractedSnippet,
): { code: string; lines: string[]; diffLines: DiffLine[]; label: string } | null {
  const blockMatch = aiOutput.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  if (!blockMatch) return null;
  const candidate = redactSecrets(blockMatch[1].replace(/\r\n/g, '\n')).trimEnd();
  if (!candidate.trim() || candidate.trim() === before.rawCode.trim()) return null;

  const syntax = validateSnippetSyntax(candidate, before.language);
  if (!syntax.ok) return null;

  const ruleKind = detectRuleKind(item);
  if (ruleKind !== 'other' && !verifyRuleResolved(ruleKind, candidate, item)) {
    return null;
  }

  const lines = candidate.split('\n');
  const diffLines = computeLineDiff(before.lines, lines, before.startLine, before.targetLine);
  return {
    code: candidate,
    lines,
    diffLines,
    label: 'AI suggestion, check before using',
  };
}
