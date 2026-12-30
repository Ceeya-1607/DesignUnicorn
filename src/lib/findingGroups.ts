import {
  getFindingFixText,
  getFindingKeepWorkingNote,
  getFindingProblemSentence,
  getFindingTitle,
} from './findingDisplay';
import type {
  FindingRecord,
  RuleClassification,
  RuleSeverity,
  VerificationStatus,
} from './types';

export interface CompiledFindingGroup {
  groupKey: string;
  items: FindingRecord[];
  primary: FindingRecord;
  title: string;
  problemText: string;
  fixText: string;
  keepWorking: string;
  severity: RuleSeverity;
  classification: RuleClassification;
  verificationStatus: VerificationStatus;
  category: string;
  fileCount: number;
  occurrenceCount: number;
  locationLabel: string;
}

const SEVERITY_ORDER: Record<RuleSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const CLASSIFICATION_ORDER: Record<RuleClassification, number> = {
  REQUIRED: 0,
  DEFAULT: 1,
  OPTIONAL: 2,
};

function normalizeWhitespace(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getStatusBucket(status: VerificationStatus): string {
  if (status === 'Failed') return 'fix-now';
  if (status === 'Needs review') return 'suggestions';
  if (status === 'Unable to verify') return 'manual';
  return 'passed';
}

function cleanGroupTitle(rawTitle: string, primary: FindingRecord, multipleOccurrences: boolean): string {
  if (!multipleOccurrences) return rawTitle;
  const titleLower = primary.ruleTitle.toLowerCase();
  const descLower = primary.description.toLowerCase();
  if (
    titleLower.includes('tap target') ||
    descLower.includes('44px') ||
    primary.observedResult.toLowerCase().includes('compact tailwind size')
  ) {
    return 'Button smaller than 44px tap target';
  }
  if (titleLower.includes('16px') || descLower.includes('16px')) {
    return 'Input font smaller than 16px';
  }
  return rawTitle;
}

/**
 * Computes a stable grouping key so findings sharing the exact same problem
 * and fix across multiple files/occurrences compile into one group.
 *
 * Distinct contrast fixes (different selector/ratio/color) and distinct
 * generic AI pattern labels stay separate so every preview and code fix
 * remains accurate.
 */
export function getFindingGroupKey(item: FindingRecord): string {
  const bucket = getStatusBucket(item.verificationStatus);
  const category = normalizeWhitespace(item.category);
  const ruleKeyBase = normalizeWhitespace(
    item.ruleTitle.replace(/\s*\((?:DEFAULT|REQUIRED|OPTIONAL)\)\s*$/i, ''),
  );
  const fixText = normalizeWhitespace(getFindingFixText(item));

  // Keep distinct CSS contrast failures separate so each keeps its own calculated shade & preview.
  if (item.category === 'Color & Contrast' && item.verificationStatus === 'Failed') {
    const observed = normalizeWhitespace(item.observedResult);
    return `${bucket}::${category}::contrast::${ruleKeyBase}::${observed}::${fixText}`;
  }

  // Keep distinct generic AI pattern observations separate (e.g. neon glow vs purple gradient).
  if (item.category === 'Generic AI Patterns') {
    const observed = normalizeWhitespace(item.observedResult);
    return `${bucket}::${category}::ai-tell::${observed}::${fixText}`;
  }

  return `${bucket}::${category}::${ruleKeyBase}::${fixText}`;
}

export function formatGroupLocationLabel(items: FindingRecord[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) {
    const only = items[0];
    return only.evidenceFile ? `${only.evidenceFile}:${only.evidenceLine}` : only.category;
  }
  const uniqueFiles = new Set(items.map((i) => i.evidenceFile).filter(Boolean));
  const occLabel = `${items.length} places`;
  if (uniqueFiles.size === 0) return occLabel;
  if (uniqueFiles.size === 1) {
    const onlyFile = Array.from(uniqueFiles)[0];
    return `${onlyFile} · ${occLabel}`;
  }
  return `${uniqueFiles.size} files · ${occLabel}`;
}

function sortOccurrences(items: FindingRecord[]): FindingRecord[] {
  return [...items].sort((a, b) => {
    const sevDiff = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sevDiff !== 0) return sevDiff;
    const fileDiff = (a.evidenceFile || '').localeCompare(b.evidenceFile || '');
    if (fileDiff !== 0) return fileDiff;
    return (a.evidenceLine || 0) - (b.evidenceLine || 0);
  });
}

/**
 * Compiles findings that share the exact same problem and fix into a single
 * group while preserving every underlying occurrence (file, line, snippet).
 */
export function groupFindings(items: FindingRecord[]): CompiledFindingGroup[] {
  const map = new Map<string, FindingRecord[]>();
  for (const item of items) {
    const key = getFindingGroupKey(item);
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  }

  const groups: CompiledFindingGroup[] = [];
  for (const [groupKey, rawItems] of map.entries()) {
    const sorted = sortOccurrences(rawItems);
    const primary = sorted[0];
    let bestSeverity = primary.severity;
    let bestClassification = primary.classification;
    for (const item of sorted) {
      if ((SEVERITY_ORDER[item.severity] ?? 9) < (SEVERITY_ORDER[bestSeverity] ?? 9)) {
        bestSeverity = item.severity;
      }
      if (
        (CLASSIFICATION_ORDER[item.classification] ?? 9) <
        (CLASSIFICATION_ORDER[bestClassification] ?? 9)
      ) {
        bestClassification = item.classification;
      }
    }
    const uniqueFiles = new Set(sorted.map((i) => i.evidenceFile).filter(Boolean));
    const hasDistinctTitles =
      sorted.length > 1 &&
      new Set(sorted.map((i) => getFindingTitle(i))).size > 1;
    const rawTitle = getFindingTitle(primary);
    const title = hasDistinctTitles
      ? cleanGroupTitle(rawTitle, primary, true)
      : rawTitle;

    groups.push({
      groupKey,
      items: sorted,
      primary,
      title,
      problemText: getFindingProblemSentence(primary),
      fixText: getFindingFixText(primary),
      keepWorking: getFindingKeepWorkingNote(primary),
      severity: bestSeverity,
      classification: bestClassification,
      verificationStatus: primary.verificationStatus,
      category: primary.category,
      fileCount: uniqueFiles.size,
      occurrenceCount: sorted.length,
      locationLabel: formatGroupLocationLabel(sorted),
    });
  }

  return groups.sort((a, b) => {
    const sevDiff = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sevDiff !== 0) return sevDiff;
    const countDiff = b.occurrenceCount - a.occurrenceCount;
    if (countDiff !== 0) return countDiff;
    return a.title.localeCompare(b.title);
  });
}
