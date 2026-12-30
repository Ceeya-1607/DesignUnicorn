import type { RuleCheckMode, RuleCoverageSummary } from '../shared/ruleCoverage.ts';

export type RuleClassification = 'REQUIRED' | 'DEFAULT' | 'OPTIONAL';
export type RuleSeverity = 'critical' | 'high' | 'medium' | 'low';
export type CheckType = 'deterministic' | 'visual' | 'subjective';
export type VerificationStatus =
  | 'Passed'
  | 'Failed'
  | 'Needs review'
  | 'Not applicable'
  | 'Unable to verify'
  | 'Intentionally overridden';

export interface SourceFileInput {
  path: string;
  language: string;
  size: number;
  lineCount: number;
  content: string;
}

export interface ParsedRule {
  ruleKey: string;
  category: string;
  title: string;
  description: string;
  originalWording: string;
  sourceReference: string;
  classification: RuleClassification;
  severity: RuleSeverity;
  checkType: CheckType;
  checkMode?: RuleCheckMode;
  automatedCheckId: string;
  conflictNote: string;
  duplicateOfKey: string;
}

export interface AssignedRuleInput {
  id: string;
  bibleId: string;
  ruleKey: string;
  category: string;
  title: string;
  description: string;
  originalWording: string;
  classification: RuleClassification;
  severity: RuleSeverity;
  checkType: CheckType;
  automatedCheckId?: string;
  status: 'active' | 'disabled';
}

export type ConfidenceLevel = 'confirmed' | 'needs review';

export interface AuditFindingResult {
  findingCode: string;
  category: string;
  ruleId?: string;
  ruleTitle: string;
  severity: RuleSeverity;
  confidence: ConfidenceLevel;
  classification: RuleClassification;
  checkSource: 'deterministic' | 'axe-core' | 'visual' | 'ai';
  description: string;
  evidenceFile: string;
  evidenceLine: number;
  evidenceExcerpt: string;
  affectedComponent: string;
  expectedResult: string;
  observedResult: string;
  recommendedCorrection: string;
  mustNotBreak: string;
  verificationStatus: VerificationStatus;
}

export interface AuditRunResult {
  findings: AuditFindingResult[];
  counts: {
    total: number;
    passed: number;
    failed: number;
    needsReview: number;
    notApplicable: number;
    unableToVerify: number;
    overridden: number;
    critical: number;
    high: number;
    medium: number;
    low: number;
  };
  compliancePct: number | null;
  scoreFormula: string;
  visualVerificationStatus: string;
  skippedFilesCount?: number;
  tokenSummary: {
    cssTokensDeclared: number;
    cssTokensUsed: number;
    uniqueRawColors: number;
    uniqueFontFamilies: number;
    unusedFontFamilies?: number;
    uniqueRadiusValues: number;
    offGridSpacingCount: number;
  };
  ruleCoverage?: RuleCoverageSummary;
}
