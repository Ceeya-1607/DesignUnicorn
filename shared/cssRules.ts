export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..1
  l: number; // 0..1
}

export interface ParsedCssDeclaration {
  property: string;
  value: string;
  startOffset: number;
  endOffset: number;
  line: number;
}

export interface ParsedCssRule {
  selector: string;
  body: string;
  rawRule: string;
  startOffset: number;
  endOffset: number;
  bodyStartOffset: number;
  bodyEndOffset: number;
  startLine: number;
  endLine: number;
  atRuleContext?: string;
  declarations: ParsedCssDeclaration[];
}

export interface ParseCssOptions {
  skipFontFace?: boolean;
  skipKeyframes?: boolean;
}

export function lineNumberAtOffset(content: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, content.length);
  for (let i = 0; i < limit; i++) {
    if (content[i] === '\n') line += 1;
  }
  return line;
}

function skipWhitespaceAndComments(source: string, start: number): number {
  let i = start;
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
  return i;
}

function stripCommentsPreserveLines(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
}

function parseDeclarations(
  source: string,
  bodyStartOffset: number,
  bodyEndOffset: number,
): ParsedCssDeclaration[] {
  const decls: ParsedCssDeclaration[] = [];
  let i = bodyStartOffset;

  while (i < bodyEndOffset) {
    i = skipWhitespaceAndComments(source, i);
    if (i >= bodyEndOffset) break;

    const declStart = i;
    let quote: string | null = null;
    let parenDepth = 0;
    let colonIdx = -1;

    while (i < bodyEndOffset) {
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
        i = close === -1 ? bodyEndOffset : Math.min(bodyEndOffset, close + 2);
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
        i += 1;
        continue;
      }
      if (ch === ':' && parenDepth === 0 && colonIdx === -1) {
        colonIdx = i;
        i += 1;
        continue;
      }
      if (ch === ';' && parenDepth === 0) {
        break;
      }
      i += 1;
    }

    const declEnd = Math.min(i, bodyEndOffset);
    if (colonIdx > declStart) {
      const prop = stripCommentsPreserveLines(source.slice(declStart, colonIdx)).trim().toLowerCase();
      const val = stripCommentsPreserveLines(source.slice(colonIdx + 1, declEnd)).trim();
      if (prop && val && /^[a-z_-][a-z0-9_-]*$/i.test(prop)) {
        decls.push({
          property: prop,
          value: val,
          startOffset: declStart,
          endOffset: declEnd,
          line: lineNumberAtOffset(source, declStart),
        });
      }
    }

    i = declEnd + 1;
  }

  return decls;
}

const WRAPPER_AT_RULE_RE = /^@(?:media|supports|layer|container|scope|document)\b/i;

/**
 * Parses CSS/SCSS text into exact rule spans with accurate selector, body,
 * line range, and declaration offsets. Skips leading whitespace and comments
 * before each selector and descends cleanly into @media / @supports / @layer / @container.
 */
export function parseCssRules(
  rawSource: string,
  options: ParseCssOptions = {},
): ParsedCssRule[] {
  const source = rawSource.replace(/\r\n/g, '\n');
  const rules: ParsedCssRule[] = [];

  const walk = (start: number, end: number, atRuleContext?: string) => {
    let i = start;
    while (i < end) {
      i = skipWhitespaceAndComments(source, i);
      if (i >= end) break;

      const ruleStart = i;
      let openBrace = -1;
      let quote: string | null = null;
      let semiBeforeBrace = -1;

      while (i < end) {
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
          i = close === -1 ? end : Math.min(end, close + 2);
          continue;
        }
        if (ch === '{') {
          openBrace = i;
          break;
        }
        if (ch === ';') {
          semiBeforeBrace = i;
          break;
        }
        if (ch === '}') {
          // Stray closing brace
          i += 1;
          semiBeforeBrace = i;
          break;
        }
        i += 1;
      }

      if (semiBeforeBrace !== -1) {
        i = semiBeforeBrace + 1;
        continue;
      }
      if (openBrace === -1) break;

      const rawSelector = source.slice(ruleStart, openBrace);
      const selector = stripCommentsPreserveLines(rawSelector).replace(/\s+/g, ' ').trim();

      let depth = 1;
      i = openBrace + 1;
      quote = null;
      while (i < end && depth > 0) {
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
          i = close === -1 ? end : Math.min(end, close + 2);
          continue;
        }
        if (ch === '{') depth += 1;
        else if (ch === '}') depth -= 1;
        i += 1;
      }

      const closeBrace = depth === 0 ? i - 1 : end;
      const ruleEnd = depth === 0 ? i : end;
      const bodyStartOffset = openBrace + 1;
      const bodyEndOffset = Math.max(bodyStartOffset, closeBrace);

      if (selector && WRAPPER_AT_RULE_RE.test(selector)) {
        const nestedCtx = atRuleContext ? `${atRuleContext} > ${selector}` : selector;
        walk(bodyStartOffset, bodyEndOffset, nestedCtx);
        i = ruleEnd;
        continue;
      }

      if (selector && /^@font-face\b/i.test(selector) && options.skipFontFace) {
        i = ruleEnd;
        continue;
      }
      if (selector && /^@(?:-\w+-)?keyframes\b/i.test(selector) && options.skipKeyframes) {
        i = ruleEnd;
        continue;
      }

      if (selector) {
        const rawRule = source.slice(ruleStart, ruleEnd);
        const startLine = lineNumberAtOffset(source, ruleStart);
        const endLine = lineNumberAtOffset(source, Math.max(ruleStart, ruleEnd - 1));
        rules.push({
          selector,
          body: source.slice(bodyStartOffset, bodyEndOffset),
          rawRule,
          startOffset: ruleStart,
          endOffset: ruleEnd,
          bodyStartOffset,
          bodyEndOffset,
          startLine,
          endLine,
          atRuleContext,
          declarations: parseDeclarations(source, bodyStartOffset, bodyEndOffset),
        });
      }

      i = ruleEnd;
    }
  };

  walk(0, source.length);
  return rules;
}

/**
 * Finds the exact parsed CSS rule enclosing a given 1-based line number.
 * Matches strict line containment first; if a selector hint is provided, verifies
 * it matches the rule selector so adjacent rules never bleed into each other.
 */
export function findCssRuleForLine(
  rules: ParsedCssRule[],
  targetLine: number,
  selectorHint?: string,
): ParsedCssRule | null {
  const cleanHint = selectorHint ? normalizeSelectorText(selectorHint) : '';

  if (cleanHint) {
    const exactMatch = rules.find(
      (r) =>
        targetLine >= r.startLine &&
        targetLine <= r.endLine &&
        normalizeSelectorText(r.selector) === cleanHint,
    );
    if (exactMatch) return exactMatch;

    const hintMatch = rules.find(
      (r) =>
        normalizeSelectorText(r.selector) === cleanHint &&
        Math.abs(r.startLine - targetLine) <= 2,
    );
    if (hintMatch) return hintMatch;

    // Last-resort selector-only match when unique
    const bySelector = rules.filter((r) => normalizeSelectorText(r.selector) === cleanHint);
    if (bySelector.length === 1) return bySelector[0];
  }

  return rules.find((r) => targetLine >= r.startLine && targetLine <= r.endLine) || null;
}

export function normalizeSelectorText(sel: string): string {
  return stripCommentsPreserveLines(sel).replace(/\s+/g, ' ').trim();
}

export function extractSelectorFromExcerpt(excerpt: string): string | null {
  const m = (excerpt || '').trim().match(/^([^{;\n]+?)\s*\{/);
  return m ? normalizeSelectorText(m[1]) : null;
}

/**
 * Collects CSS custom property tokens (--foo: value) across stylesheets.
 */
export function collectCssVariables(cssSources: string[]): Map<string, string> {
  const vars = new Map<string, string>();
  for (const src of cssSources) {
    const rules = parseCssRules(src, { skipFontFace: true, skipKeyframes: true });
    for (const rule of rules) {
      for (const decl of rule.declarations) {
        if (decl.property.startsWith('--') && !vars.has(decl.property)) {
          vars.set(decl.property, decl.value);
        }
      }
    }
  }
  return vars;
}

export function resolveCssValue(raw: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 4) return raw.trim();
  return raw
    .trim()
    .replace(/var\(\s*(--[a-zA-Z0-9_-]+)\s*(?:,\s*([^)]+))?\)/g, (_m, name: string, fallback?: string) => {
      const found = vars.get(name);
      if (found) return resolveCssValue(found, vars, depth + 1);
      if (fallback) return resolveCssValue(fallback, vars, depth + 1);
      return `var(${name})`;
    });
}

// --- Color parsing, WCAG 2.1 luminance & closest accessible text shade ---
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

export function rgbToHex(rgb: RgbColor): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    clamp(rgb.r).toString(16).padStart(2, '0') +
    clamp(rgb.g).toString(16).padStart(2, '0') +
    clamp(rgb.b).toString(16).padStart(2, '0')
  );
}

function rgbToHsl(rgb: RgbColor): HslColor {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = (g - b) / d + (g < b ? 6 : 0);
        break;
      case g:
        h = (b - r) / d + 2;
        break;
      case b:
        h = (r - g) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s, l };
}

function hslToRgb(hsl: HslColor): RgbColor {
  const h = ((hsl.h % 360) + 360) % 360;
  const s = Math.max(0, Math.min(1, hsl.s));
  const l = Math.max(0, Math.min(1, hsl.l));

  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (h < 60) [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(rgb: RgbColor): number {
  return 0.2126 * channelToLinear(rgb.r) + 0.7152 * channelToLinear(rgb.g) + 0.0722 * channelToLinear(rgb.b);
}

export function contrastRatioRgb(fg: RgbColor, bg: RgbColor): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function computeWcagContrast(fgRaw: string, bgRaw: string): number | null {
  const fg = parseColorToRgb(fgRaw);
  const bg = parseColorToRgb(bgRaw);
  if (!fg || !bg) return null;
  return contrastRatioRgb(fg, bg);
}

/**
 * Finds the closest accessible shade of `fgRaw` (preserving hue & saturation)
 * that achieves at least `targetRatio` (default 4.5:1) against `bgRaw`.
 * Tests both darkening and lightening and picks whichever stays closer to the original lightness.
 */
export function findClosestAccessibleTextColor(
  fgRaw: string,
  bgRaw: string,
  targetRatio = 4.5,
): { hex: string; ratio: number; direction: 'darker' | 'lighter' | 'unchanged' } | null {
  const fgRgb = parseColorToRgb(fgRaw);
  const bgRgb = parseColorToRgb(bgRaw);
  if (!fgRgb || !bgRgb) return null;

  const currentRatio = contrastRatioRgb(fgRgb, bgRgb);
  if (currentRatio >= targetRatio) {
    return { hex: rgbToHex(fgRgb), ratio: currentRatio, direction: 'unchanged' };
  }

  const baseHsl = rgbToHsl(fgRgb);

  const searchDirection = (dir: 'darker' | 'lighter'): { hex: string; ratio: number; distance: number } | null => {
    const endL = dir === 'darker' ? 0 : 1;
    const endRgb = hslToRgb({ h: baseHsl.h, s: baseHsl.s, l: endL });
    if (contrastRatioRgb(endRgb, bgRgb) < targetRatio) {
      return null;
    }

    let low = baseHsl.l;
    let high = endL;
    let bestHex = rgbToHex(endRgb);
    let bestRatio = contrastRatioRgb(endRgb, bgRgb);
    let bestL = endL;

    // 24 binary search iterations give < 0.000001 lightness precision
    for (let step = 0; step < 24; step++) {
      const mid = (low + high) / 2;
      const candRgb = hslToRgb({ h: baseHsl.h, s: baseHsl.s, l: mid });
      const r = contrastRatioRgb(candRgb, bgRgb);
      if (r >= targetRatio) {
        bestHex = rgbToHex(candRgb);
        bestRatio = r;
        bestL = mid;
        high = mid; // Move back toward original lightness
      } else {
        low = mid; // Need more contrast
      }
    }

    // Integer RGB rounding safeguard: nudge by 1/255 steps if rounded hex dipped below targetRatio
    let safety = 0;
    while (computeWcagContrast(bestHex, bgRaw)! < targetRatio && safety < 12) {
      safety += 1;
      const nudgeL = dir === 'darker' ? Math.max(0, bestL - safety * 0.004) : Math.min(1, bestL + safety * 0.004);
      const rgb = hslToRgb({ h: baseHsl.h, s: baseHsl.s, l: nudgeL });
      bestHex = rgbToHex(rgb);
      bestRatio = contrastRatioRgb(rgb, bgRgb);
    }

    return {
      hex: bestHex,
      ratio: bestRatio,
      distance: Math.abs(bestL - baseHsl.l),
    };
  };

  const darker = searchDirection('darker');
  const lighter = searchDirection('lighter');

  if (darker && lighter) {
    return darker.distance <= lighter.distance
      ? { hex: darker.hex, ratio: darker.ratio, direction: 'darker' }
      : { hex: lighter.hex, ratio: lighter.ratio, direction: 'lighter' };
  }
  if (darker) return { hex: darker.hex, ratio: darker.ratio, direction: 'darker' };
  if (lighter) return { hex: lighter.hex, ratio: lighter.ratio, direction: 'lighter' };

  // Fallback to pure black or white if saturation/bg is extreme
  const blackRatio = contrastRatioRgb({ r: 0, g: 0, b: 0 }, bgRgb);
  const whiteRatio = contrastRatioRgb({ r: 255, g: 255, b: 255 }, bgRgb);
  if (blackRatio >= whiteRatio && blackRatio >= targetRatio) {
    return { hex: '#000000', ratio: blackRatio, direction: 'darker' };
  }
  if (whiteRatio >= targetRatio) {
    return { hex: '#ffffff', ratio: whiteRatio, direction: 'lighter' };
  }
  return null;
}

/**
 * Verifies that a CSS snippet genuinely matches the reported selector and
 * foreground/background color declarations before displaying or copying it.
 */
export function verifyCssSnippetMatchesFinding(opts: {
  snippet: string;
  selector: string | null;
  fg?: string | null;
  bg?: string | null;
}): { ok: boolean; reason?: string } {
  const { snippet, selector, fg, bg } = opts;
  const normalizedSnippet = stripCommentsPreserveLines(snippet).replace(/\s+/g, ' ').toLowerCase();

  if (selector) {
    const normSel = normalizeSelectorText(selector).toLowerCase();
    // Require exact selector token followed by whitespace or `{` so `.card` doesn't match `.card-caption`
    const escaped = normSel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const selRe = new RegExp(`(?:^|[},;\\s])${escaped}\\s*\\{`, 'i');
    if (!selRe.test(normalizedSnippet)) {
      return {
        ok: false,
        reason: `Extracted snippet did not match reported selector "${selector}".`,
      };
    }
  }

  if (fg) {
    const fgNorm = fg.trim().toLowerCase();
    const colorDeclRe = /(?:^|[;{\s])color\s*:\s*([^;}\n]+)/i;
    const cm = normalizedSnippet.match(colorDeclRe);
    if (!cm || !cm[1].toLowerCase().includes(fgNorm)) {
      return {
        ok: false,
        reason: `Extracted snippet did not contain reported text color "${fg}".`,
      };
    }
  }

  if (bg) {
    const bgNorm = bg.trim().toLowerCase();
    const bgDeclRe = /background(?:-color)?\s*:\s*([^;}\n]+)/i;
    const bm = normalizedSnippet.match(bgDeclRe);
    if (!bm || !bm[1].toLowerCase().includes(bgNorm)) {
      return {
        ok: false,
        reason: `Extracted snippet did not contain reported background "${bg}".`,
      };
    }
  }

  return { ok: true };
}
