export type RuleCheckMode = 'automatic' | 'ai_review' | 'manual';

export const CHECK_MODE_LABELS: Record<RuleCheckMode, string> = {
  automatic: 'Automatic (code)',
  ai_review: 'AI review',
  manual: 'Manual',
};

export const SUPPORTED_AUTO_CHECK_IDS = new Set([
  'color-contrast',
  'inconsistent-spacing',
  'input-font-size-16',
  'inconsistent-typography',
  'unused-font',
  'inconsistent-border-radius',
  'missing-accessible-labels',
  'missing-alt-text',
  'small-interactive-targets',
  'reduced-motion',
  'generic-ai-signals',
  'excessive-color-usage',
  'missing-responsive-breakpoints',
  'missing-loading-empty-states',
  'incorrect-semantic-html',
  'backdrop-escape',
  'excessive-nested-containers',
  'unused-duplicate-tokens',
  'shared-button-feedback',
  'menu-transform-origin',
]);

const MANUAL_CHECK_TEXT_RE =
  /\b(screenshot|squint|five seconds|blurred|alignment|visual hierarchy|composition|density|above the fold|thumb height|untilted|angled phones|real artwork|real product demo|haptics|confetti|celebration|ratings must be real|social proof|app store|restore purchases|legal|privacy policy|terms of service|reminder must actually be sent|no fake countdowns|billed price|cancel anytime)\b/i;

export interface RuleLikeForCoverage {
  id?: string;
  ruleKey: string;
  title: string;
  category?: string;
  description?: string;
  checkType: 'deterministic' | 'visual' | 'subjective';
  automatedCheckId?: string;
  status?: 'active' | 'disabled';
}

export interface RuleCoverageEntry {
  ruleId?: string;
  ruleKey: string;
  title: string;
  category: string;
  checkMode: RuleCheckMode;
  checkModeLabel: string;
  automatedCheckId?: string;
  status: 'checked' | 'not_checked';
  findingCount: number;
}

export interface RuleCoverageSummary {
  total: number;
  automaticTotal: number;
  automaticChecked: number;
  aiReviewCount: number;
  manualCount: number;
  notCheckedCount: number;
  entries: RuleCoverageEntry[];
  notChecked: RuleCoverageEntry[];
}

export function classifyRuleCheckMode(rule: RuleLikeForCoverage): RuleCheckMode {
  const autoId = rule.automatedCheckId?.trim() || '';
  if (autoId && SUPPORTED_AUTO_CHECK_IDS.has(autoId) && rule.checkType === 'deterministic') {
    return 'automatic';
  }
  if (rule.checkType === 'visual') {
    return 'manual';
  }
  const combined = `${rule.category || ''} ${rule.title || ''} ${rule.description || ''}`;
  if (MANUAL_CHECK_TEXT_RE.test(combined)) {
    return 'manual';
  }
  return 'ai_review';
}

export function buildRuleCoverageSummary(
  rules: RuleLikeForCoverage[],
  findings: Array<{ ruleId?: string; ruleTitle?: string }>,
): RuleCoverageSummary {
  const activeRules = rules.filter((r) => (r.status ?? 'active') === 'active');

  const findingCountsByRuleId = new Map<string, number>();
  for (const f of findings) {
    if (f.ruleId) {
      findingCountsByRuleId.set(f.ruleId, (findingCountsByRuleId.get(f.ruleId) || 0) + 1);
    }
  }

  const entries: RuleCoverageEntry[] = activeRules.map((rule) => {
    const checkMode = classifyRuleCheckMode(rule);
    const findingCount = rule.id ? findingCountsByRuleId.get(rule.id) || 0 : 0;
    const isChecked = checkMode === 'automatic' && findingCount > 0;
    return {
      ruleId: rule.id,
      ruleKey: rule.ruleKey,
      title: rule.title,
      category: rule.category || 'General',
      checkMode,
      checkModeLabel: CHECK_MODE_LABELS[checkMode],
      automatedCheckId: rule.automatedCheckId || undefined,
      status: isChecked ? 'checked' : 'not_checked',
      findingCount,
    };
  });

  const automaticTotal = entries.filter((e) => e.checkMode === 'automatic').length;
  const automaticChecked = entries.filter((e) => e.status === 'checked').length;
  const aiReviewCount = entries.filter((e) => e.checkMode === 'ai_review').length;
  const manualCount = entries.filter((e) => e.checkMode === 'manual').length;
  const notChecked = entries.filter((e) => e.status === 'not_checked');

  return {
    total: entries.length,
    automaticTotal,
    automaticChecked,
    aiReviewCount,
    manualCount,
    notCheckedCount: notChecked.length,
    entries,
    notChecked,
  };
}
