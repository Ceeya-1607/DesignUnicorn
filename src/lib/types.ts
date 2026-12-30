import type { Timestamp } from 'firebase/firestore';

export type RuleClassification = 'REQUIRED' | 'DEFAULT' | 'OPTIONAL';
export type RuleSeverity = 'critical' | 'high' | 'medium' | 'low';
export type ConfidenceLevel = 'confirmed' | 'needs review';
export type CheckType = 'deterministic' | 'visual' | 'subjective';
export type VerificationStatus =
  | 'Passed'
  | 'Failed'
  | 'Needs review'
  | 'Not applicable'
  | 'Unable to verify'
  | 'Intentionally overridden';

export type FrameworkType = 'react' | 'html-css' | 'vue' | 'svelte' | 'nextjs' | 'other';
export type ProjectStatus = 'active' | 'archived';
export type SourceType = 'none' | 'zip' | 'github' | 'sample';
export type ApprovalStatus = 'draft' | 'approved' | 'rejected' | 'applied';
export type ThemePreference = 'light' | 'dark' | 'system';
export type ViewportProfile = 'mobile' | 'tablet' | 'desktop';

export interface UserPreference {
  userId: string;
  displayName: string;
  email?: string;
  theme: ThemePreference;
  aiEnabled: boolean;
  aiProvider: 'gemini' | 'none';
  aiDailyTokenLimit: number;
  defaultViewport: ViewportProfile;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProjectRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  intendedDirection: string;
  framework: FrameworkType;
  status: ProjectStatus;
  sourceType: SourceType;
  repoUrl?: string;
  fileCount: number;
  totalBytes: number;
  assignedBibleIds: string[];
  latestAuditId?: string;
  openFindingsCount: number;
  highPriorityCount: number;
  compliancePct?: number | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ProjectFileRecord {
  id: string;
  ownerId: string;
  projectId: string;
  path: string;
  language: string;
  size: number;
  lineCount: number;
  content: string;
  createdAt?: Timestamp;
}

export interface DesignBibleRecord {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  sourceType: 'text' | 'markdown' | 'json' | 'file';
  sourceName: string;
  rawText: string;
  ruleCount: number;
  conflictCount: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface DesignRuleRecord {
  id: string;
  ownerId: string;
  bibleId: string;
  ruleKey: string;
  category: string;
  title: string;
  description: string;
  originalWording: string;
  sourceReference: string;
  classification: RuleClassification;
  severity: RuleSeverity;
  checkType: CheckType;
  automatedCheckId?: string;
  conflictNote?: string;
  duplicateOfId?: string;
  status: 'active' | 'disabled';
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AuditRecord {
  id: string;
  ownerId: string;
  projectId: string;
  label: string;
  mode: 'deterministic' | 'hybrid';
  status: 'completed' | 'partial';
  sourceFileCount: number;
  assignedBibleIds: string[];
  totalFindings: number;
  passedCount: number;
  failedCount: number;
  needsReviewCount: number;
  notApplicableCount: number;
  unableToVerifyCount: number;
  overriddenCount: number;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  compliancePct?: number | null;
  scoreFormula: string;
  visualVerificationStatus: string;
  aiTokensUsed: number;
  comparedToAuditId?: string;
  createdAt?: Timestamp;
}

export interface FindingRecord {
  id: string;
  ownerId: string;
  projectId: string;
  auditId: string;
  findingCode: string;
  category: string;
  ruleId?: string;
  ruleTitle: string;
  severity: RuleSeverity;
  confidence?: ConfidenceLevel;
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
  mustNotBreak?: string;
  verificationStatus: VerificationStatus;
  overrideReason?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ImprovementRecord {
  id: string;
  ownerId: string;
  projectId: string;
  auditId?: string;
  findingIds: string[];
  title: string;
  kind: 'instruction' | 'alternative' | 'patch';
  content: string;
  advantages?: string;
  disadvantages?: string;
  targetFile?: string;
  approvalStatus: ApprovalStatus;
  provider: string;
  tokensUsed: number;
  cached: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AiUsageLogRecord {
  id: string;
  ownerId: string;
  projectId?: string;
  operation: string;
  provider: string;
  model: string;
  cached: boolean;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedCostUsd: number;
  costEstimated?: boolean;
  contextFiles: string[];
  createdAt?: Timestamp;
}

export interface ServerHealth {
  status: string;
  aiConfigured: boolean;
  aiProvider: string;
  aiModel: string;
  aiCacheEntries: number;
  configuredProviders?: {
    gemini?: boolean;
    openai?: boolean;
    openrouter?: boolean;
    anthropic?: boolean;
  };
  playwrightAvailable: boolean;
  playwrightReason: string;
  axeCoreInstalled: boolean;
  nodeVersion: string;
  officialBibleTitle?: string;
  githubOAuthConfigured?: boolean;
}

export type AppView =
  | 'projects'
  | 'project-detail'
  | 'standards'
  | 'settings';
