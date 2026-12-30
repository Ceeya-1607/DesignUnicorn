import type { CheckType, ParsedRule, RuleClassification, RuleSeverity } from './types.ts';
import { classifyRuleCheckMode } from '../shared/ruleCoverage.ts';

const CHECK_MATCHERS: Array<{ id: string; category: string; keywords: RegExp }> = [
  { id: 'color-contrast', category: 'Color & Contrast', keywords: /\b(contrast|wcag|luminance|4\.5:1|3:1|legib|readab.*color)\b/i },
  { id: 'inconsistent-spacing', category: 'Spacing', keywords: /\b((?:4|8)px\s*(?:grid|base|scale|spacing|increment|module)|spacing\s+grid|modular\s+spacing\s+scale)\b/i },
  { id: 'input-font-size-16', category: 'Typography', keywords: /\b(16px|iphone browsers to zoom|body text and inputs)\b/i },
  { id: 'inconsistent-typography', category: 'Typography', keywords: /\b(font|typography|type scale|line[- ]height|letter[- ]spacing|tabular|inter,?\s*geist|space grotesk)\b/i },
  { id: 'unused-font', category: 'Typography', keywords: /\b(unused\s+(?:loaded\s+)?fonts?|loaded[- ]but[- ]unused\s+fonts?)\b/i },
  { id: 'inconsistent-border-radius', category: 'Border Radius', keywords: /\b(radius|rounded|corner|pill|sharp edge|inner corner radius)\b/i },
  { id: 'missing-accessible-labels', category: 'Accessibility', keywords: /\b(aria[- ]label|accessible name|form label|screen reader|label.*input|keyboard|check contrast, labels)\b/i },
  { id: 'missing-alt-text', category: 'Accessibility', keywords: /\b(alt text|alt attribute|alternative text|image.*alt)\b/i },
  { id: 'small-interactive-targets', category: 'Accessibility', keywords: /\b(target size|touch target|tap target|40px|44pt|44px|48px|hit area|click area)\b/i },
  { id: 'reduced-motion', category: 'Accessibility', keywords: /\b(reduce motion|reduced[- ]motion|prefers-reduced-motion)\b/i },
  { id: 'generic-ai-signals', category: 'Generic AI Patterns', keywords: /(?<!goal-)\bgradients?\b|\b(purple|glow orbs?|dot grids?|sparkles?|liquid glass|bento(?:\s+grid)?s?|fake terminal|endless loops?|emojis in place)\b/i },
  { id: 'excessive-color-usage', category: 'Color & Contrast', keywords: /\b(raw hex|hex literals?|too many colors|max(?:imum)?\s+\d+\s+hex|scattered hex)\b/i },
  { id: 'missing-responsive-breakpoints', category: 'Responsive', keywords: /\b(responsive\s+breakpoint|@media\s+quer|media\s+queries|mobile[- ]first\s+breakpoint)\b/i },
  { id: 'missing-loading-empty-states', category: 'Components', keywords: /\b(loading\s+(?:and|&|or)\s+empty\s+states?|empty\s+state\s+handling|empty[- ]state\s+branch|zero\s+state)\b/i },
  { id: 'incorrect-semantic-html', category: 'Accessibility', keywords: /\b(semantic html|heading hierarchy|h1|landmark|<main>|<nav>|button.*div|div.*onclick)\b/i },
  { id: 'backdrop-escape', category: 'Accessibility', keywords: /\b(backdrop.*escape|escape\s+key.*(?:overlay|modal|backdrop|dialog))\b/i },
  { id: 'excessive-nested-containers', category: 'Layout', keywords: /\b(nested|cards inside cards|card sandwich|container depth|wrapper|box nesting|no nested cards)\b/i },
  { id: 'unused-duplicate-tokens', category: 'Tokens', keywords: /\b(duplicate token|unused token|unused css variable|duplicate css custom property)\b/i },
  { id: 'shared-button-feedback', category: 'Motion & Polish', keywords: /\b(isolated button|shared.*button|sibling control|pressed button|button.*loading.*state)\b/i },
  { id: 'menu-transform-origin', category: 'Motion & Polish', keywords: /\b(origin[- ]aware|transform[- ]origin|trigger edge|trigger anchor|dropdown.*origin|popover.*origin)\b/i },
];

const VISUAL_KEYWORDS = /\b(screenshot|alignment|balance|visual hierarchy|composition|density|squint|five seconds|above the fold|untilted|thumb height)\b/i;
const REQUIRED_WORDS = /\b(required|must|shall|mandatory|never|always|prohibit|forbidden|wcag\s*aa|wcag\s*aaa|strictly)\b/i;
const OPTIONAL_WORDS = /\b(optional|may|could|consider|experiment|nice to have|alternatively|when appropriate|explore)\b/i;
const DEFAULT_WORDS = /\b(default|should|recommended|prefer|avoid|typically|aim to|encourage|generally|consistent|pick about)\b/i;

function classifyPrinciple(text: string, sectionHint: string): RuleClassification {
  // Explicit inline marker takes highest priority.
  if (/\bREQUIRED\b\s*[:)]/i.test(text) || /^REQUIRED\b/i.test(text.trim())) return 'REQUIRED';
  if (/\bOPTIONAL\b\s*[:)]/i.test(text) || /^OPTIONAL\b/i.test(text.trim())) return 'OPTIONAL';
  if (/\bDEFAULT\b\s*[:)]/i.test(text) || /^DEFAULT\b/i.test(text.trim())) return 'DEFAULT';

  // Section-level marker (e.g., "### Accessibility (REQUIRED)" or "## 6. Motion and interaction (DEFAULT)")
  if (/\(\s*REQUIRED\s*\)/i.test(sectionHint)) return 'REQUIRED';
  if (/\(\s*OPTIONAL\b/i.test(sectionHint)) return 'OPTIONAL';
  if (/\(\s*DEFAULT\b/i.test(sectionHint)) return 'DEFAULT';

  if (REQUIRED_WORDS.test(text)) return 'REQUIRED';
  if (OPTIONAL_WORDS.test(text)) return 'OPTIONAL';
  if (DEFAULT_WORDS.test(text)) return 'DEFAULT';
  return 'DEFAULT';
}

function inferSeverity(classification: RuleClassification, category: string, text: string): RuleSeverity {
  if (/\b(critical|blocker|wcag|contrast|unreadable|missing alt|reduce motion)\b/i.test(text) && classification === 'REQUIRED') {
    return 'critical';
  }
  if (classification === 'REQUIRED') {
    return category === 'Accessibility' || category === 'Color & Contrast' ? 'high' : 'high';
  }
  if (classification === 'OPTIONAL') return 'low';
  return 'medium';
}

function detectCategoryAndCheck(text: string, sectionHint: string): {
  category: string;
  checkType: CheckType;
  automatedCheckId: string;
} {
  const combined = `${sectionHint} ${text}`;
  for (const matcher of CHECK_MATCHERS) {
    if (matcher.keywords.test(text)) {
      return {
        category: matcher.category,
        checkType: 'deterministic',
        automatedCheckId: matcher.id,
      };
    }
  }
  if (VISUAL_KEYWORDS.test(combined)) {
    return {
      category: 'Visual Hierarchy',
      checkType: 'visual',
      automatedCheckId: '',
    };
  }
  if (/\b(ux law|jakob|hick|von restorff|fitts|proximity|common region|miller|serial position|tesler|doherty|zeigarnik|peak-end|goal-gradient|aesthetic-usability)\b/i.test(combined)) {
    return {
      category: 'UX Laws',
      checkType: 'subjective',
      automatedCheckId: '',
    };
  }
  if (/\b(sign-in|sign-up|dashboard|pricing|paywall|landing page|app store)\b/i.test(combined)) {
    return {
      category: sectionHint.replace(/\s*\([^)]*\)/g, '').trim().slice(0, 48) || 'Screen Patterns',
      checkType: 'subjective',
      automatedCheckId: '',
    };
  }
  if (/\b(motion|animation|transition|haptic|easing|rolling numbers)\b/i.test(combined)) {
    return {
      category: 'Motion',
      checkType: 'subjective',
      automatedCheckId: '',
    };
  }
  if (/\b(nav|navigation|breadcrumb|sidebar|menu|header|top bar)\b/i.test(combined)) {
    return {
      category: 'Navigation',
      checkType: 'visual',
      automatedCheckId: '',
    };
  }
  const cleanSection = sectionHint.replace(/^\d+\.\s*/, '').replace(/\s*\([^)]*\)/g, '').trim();
  return {
    category: cleanSection ? cleanSection.slice(0, 48) : 'General',
    checkType: 'subjective',
    automatedCheckId: '',
  };
}

function normalizeForSimilarity(text: string): Set<string> {
  const stop = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'not', 'all', 'use', 'must', 'should', 'can', 'will', 'have', 'been', 'into', 'than', 'only', 'default', 'required', 'optional']);
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w));
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersect = 0;
  for (const item of a) {
    if (b.has(item)) intersect += 1;
  }
  const union = a.size + b.size - intersect;
  return union === 0 ? 0 : intersect / union;
}

function makeTitle(raw: string): string {
  const cleaned = raw
    .replace(/^[-*•\d.)\s]+/, '')
    .replace(/\*\*/g, '')
    .trim();
  const colonIdx = cleaned.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 64) {
    return cleaned.slice(0, colonIdx).trim();
  }
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned;
  return firstSentence.length > 84 ? `${firstSentence.slice(0, 81).trim()}...` : firstSentence;
}

function normalizeConcatenatedMarkdown(raw: string): string {
  // Repair pasted markdown where headings or bullets got glued onto the previous line.
  return raw
    .replace(/([^\n])(#{1,4}\s+)/g, '$1\n\n$2')
    .replace(/([.:)!|])(\s*-\s+)/g, '$1\n- ')
    .replace(/([.:)])(\*\*[A-Z][^*]{2,36}:\*\*)/g, '$1\n- $2');
}

export function parseDesignBible(rawText: string, sourceType: string): ParsedRule[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];

  const rules: ParsedRule[] = [];

  if (sourceType === 'json' || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.rules)
          ? parsed.rules
          : Array.isArray(parsed.principles)
            ? parsed.principles
            : [];
      if (list.length > 0) {
        list.slice(0, 120).forEach((item: Record<string, unknown>, idx: number) => {
          const text = String(item.description ?? item.wording ?? item.rule ?? item.text ?? item.title ?? '').trim();
          if (!text) return;
          const title = String(item.title ?? makeTitle(text)).slice(0, 180);
          const section = String(item.category ?? item.section ?? '').trim();
          const detected = detectCategoryAndCheck(text, section);
          const explicitClass = String(item.classification ?? item.level ?? '').toUpperCase();
          const classification: RuleClassification =
            explicitClass === 'REQUIRED' || explicitClass === 'DEFAULT' || explicitClass === 'OPTIONAL'
              ? explicitClass
              : classifyPrinciple(text, section);
          rules.push({
            ruleKey: `RULE-${String(idx + 1).padStart(3, '0')}`,
            category: section || detected.category,
            title,
            description: text.slice(0, 1000),
            originalWording: String(item.originalWording ?? text).slice(0, 1500),
            sourceReference: String(item.sourceReference ?? `JSON entry #${idx + 1}`).slice(0, 200),
            classification,
            severity: inferSeverity(classification, section || detected.category, text),
            checkType: detected.checkType,
            checkMode: classifyRuleCheckMode({
              ruleKey: `RULE-${String(idx + 1).padStart(3, '0')}`,
              title,
              category: section || detected.category,
              description: text.slice(0, 1000),
              checkType: detected.checkType,
              automatedCheckId: detected.automatedCheckId,
            }),
            automatedCheckId: detected.automatedCheckId,
            conflictNote: '',
            duplicateOfKey: '',
          });
        });
        return detectDuplicatesAndConflicts(rules);
      }
    } catch {
      // Fall through to plain text/markdown extraction.
    }
  }

  const normalized = normalizeConcatenatedMarkdown(trimmed);
  const lines = normalized.split(/\r?\n/);
  let currentSection = '';
  let inVocabularySection = false;
  let inHowToReadSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    const headingMatch = line.match(/^#{1,4}\s+(.+)/);
    if (headingMatch) {
      currentSection = headingMatch[1].replace(/\*\*/g, '').trim();
      inVocabularySection = /component vocabulary/i.test(currentSection);
      inHowToReadSection = /how to read this/i.test(currentSection);
      continue;
    }

    if (inVocabularySection || inHowToReadSection) continue;

    // Handle Markdown table rows (e.g., UX laws or Motion details)
    if (line.startsWith('|') && line.endsWith('|')) {
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      if (cells.length < 2) continue;
      // Skip separator rows (|---|---|) and header rows (Law / Detail / Name)
      if (cells.every((c) => /^:?-{2,}:?$/.test(c))) continue;
      if (/^(law|detail|name)$/i.test(cells[0])) continue;

      if (rules.length >= 120) break;
      const label = cells[0].replace(/\*\*/g, '');
      const detail = cells[1].replace(/\*\*/g, '');
      const combinedText = `${label}: ${detail}`;
      const detected = detectCategoryAndCheck(combinedText, currentSection);
      const classification = classifyPrinciple(combinedText, currentSection);
      const ruleIdx = rules.length + 1;
      rules.push({
        ruleKey: `RULE-${String(ruleIdx).padStart(3, '0')}`,
        category: detected.category,
        title: `${label}`.slice(0, 180),
        description: detail.slice(0, 1000),
        originalWording: line.slice(0, 1500),
        sourceReference: currentSection ? `Line ${i + 1} · ${currentSection.slice(0, 60)}` : `Line ${i + 1}`,
        classification: /optional/i.test(currentSection) ? 'OPTIONAL' : classification,
        severity: inferSeverity(classification, detected.category, combinedText),
        checkType: detected.checkType,
        checkMode: classifyRuleCheckMode({
          ruleKey: `RULE-${String(ruleIdx).padStart(3, '0')}`,
          title: `${label}`.slice(0, 180),
          category: detected.category,
          description: detail.slice(0, 1000),
          checkType: detected.checkType,
          automatedCheckId: detected.automatedCheckId,
        }),
        automatedCheckId: detected.automatedCheckId,
        conflictNote: '',
        duplicateOfKey: '',
      });
      continue;
    }

    if (line.length < 18 && !line.startsWith('-') && !line.startsWith('*') && !/^\d+[.)]/.test(line)) {
      if (line.endsWith(':')) {
        currentSection = line.slice(0, -1).trim();
      }
      continue;
    }

    const isBullet = /^([-*•]|\d+[.)])\s+/.test(line);
    const cleaned = line.replace(/^([-*•]|\d+[.)])\s+/, '').replace(/\*\*/g, '').trim();
    if (cleaned.length < 16) continue;

    // Preserve explicit bold-label bullets as a single cohesive rule.
    const isLabelled = /^[A-Z][a-zA-Z\s&-]{2,32}:/.test(cleaned);
    const candidates = isBullet || isLabelled
      ? [cleaned]
      : cleaned.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length >= 20);

    for (const candidate of candidates) {
      if (rules.length >= 120) break;
      const detected = detectCategoryAndCheck(candidate, currentSection);
      const isOptionalLine = /^optional\s+/i.test(candidate);
      const classification = isOptionalLine ? 'OPTIONAL' : classifyPrinciple(candidate, currentSection);
      const ruleIdx = rules.length + 1;
      const sourceRef = currentSection
        ? `Line ${i + 1} · ${currentSection.slice(0, 60)}`
        : `Line ${i + 1}`;
      rules.push({
        ruleKey: `RULE-${String(ruleIdx).padStart(3, '0')}`,
        category: detected.category,
        title: makeTitle(candidate),
        description: candidate.slice(0, 1000),
        originalWording: line.slice(0, 1500),
        sourceReference: sourceRef,
        classification,
        severity: inferSeverity(classification, detected.category, candidate),
        checkType: detected.checkType,
        checkMode: classifyRuleCheckMode({
          ruleKey: `RULE-${String(ruleIdx).padStart(3, '0')}`,
          title: makeTitle(candidate),
          category: detected.category,
          description: candidate.slice(0, 1000),
          checkType: detected.checkType,
          automatedCheckId: detected.automatedCheckId,
        }),
        automatedCheckId: detected.automatedCheckId,
        conflictNote: '',
        duplicateOfKey: '',
      });
    }
  }

  return detectDuplicatesAndConflicts(rules);
}

function detectDuplicatesAndConflicts(rules: ParsedRule[]): ParsedRule[] {
  const tokenSets = rules.map((r) => normalizeForSimilarity(`${r.title} ${r.description}`));

  // Duplicate detection
  for (let i = 0; i < rules.length; i++) {
    for (let j = i + 1; j < rules.length; j++) {
      const sim = jaccardSimilarity(tokenSets[i], tokenSets[j]);
      if (sim >= 0.75 && !rules[j].duplicateOfKey) {
        rules[j].duplicateOfKey = rules[i].ruleKey;
        if (!rules[j].conflictNote) {
          rules[j].conflictNote = `Possible duplicate of ${rules[i].ruleKey} (${Math.round(sim * 100)}% wording overlap).`;
        }
      }
    }
  }

  // Domain-specific conflict detection
  const gridRules: Array<{ idx: number; base: string }> = [];
  const radiusRules: Array<{ idx: number; style: string }> = [];
  const fontCountRules: Array<{ idx: number; count: number }> = [];
  const pillRules: Array<{ idx: number; stance: 'allow' | 'ban' }> = [];

  rules.forEach((rule, idx) => {
    const t = rule.description.toLowerCase();
    const gridMatch = t.match(/\b(4|5|6|8|10|12)\s*px\s*(?:grid|base|scale|spacing|increment)/);
    if (gridMatch) gridRules.push({ idx, base: `${gridMatch[1]}px` });

    if (/\b(sharp|square|0px|no rounded|unrounded)\b.*\b(corner|radius|card|button)\b|\bborder[- ]radius:\s*0/.test(t)) {
      radiusRules.push({ idx, style: 'sharp' });
    } else if (/\b(pill|fully rounded|rounded[- ]full|large radius|16px radius|24px radius)\b/.test(t) && !/\b(no|never|avoid|ban|prohibit)\b/.test(t)) {
      radiusRules.push({ idx, style: 'rounded' });
    }

    const fontMatch = t.match(/\b(?:max(?:imum)?|at most|no more than|limit to)\s*(\d+)\s*font(?:s|\s+famil)/);
    if (fontMatch) fontCountRules.push({ idx, count: Number(fontMatch[1]) });

    if (/\bpill/.test(t)) {
      if (/\b(no|never|avoid|ban|prohibit|do not)\b/.test(t)) {
        pillRules.push({ idx, stance: 'ban' });
      } else if (/\b(use|prefer|allow|must use)\b/.test(t)) {
        pillRules.push({ idx, stance: 'allow' });
      }
    }
  });

  if (new Set(gridRules.map((g) => g.base)).size > 1) {
    const summary = gridRules.map((g) => `${rules[g.idx].ruleKey} (${g.base})`).join(', ');
    for (const g of gridRules) {
      rules[g.idx].conflictNote = `Spacing grid conflict across ${summary}.`;
    }
  }

  if (radiusRules.some((r) => r.style === 'sharp') && radiusRules.some((r) => r.style === 'rounded')) {
    const summary = radiusRules.map((r) => `${rules[r.idx].ruleKey} (${r.style})`).join(', ');
    for (const r of radiusRules) {
      rules[r.idx].conflictNote = `Corner radius direction conflict: ${summary}.`;
    }
  }

  if (new Set(fontCountRules.map((f) => f.count)).size > 1) {
    const summary = fontCountRules.map((f) => `${rules[f.idx].ruleKey} (max ${f.count})`).join(', ');
    for (const f of fontCountRules) {
      rules[f.idx].conflictNote = `Font family limit conflict: ${summary}.`;
    }
  }

  if (pillRules.some((p) => p.stance === 'ban') && pillRules.some((p) => p.stance === 'allow')) {
    const summary = pillRules.map((p) => `${rules[p.idx].ruleKey} (${p.stance})`).join(', ');
    for (const p of pillRules) {
      rules[p.idx].conflictNote = `Pill styling conflict: ${summary}.`;
    }
  }

  return rules;
}
