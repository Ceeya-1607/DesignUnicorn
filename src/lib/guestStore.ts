import type {
  AiUsageLogRecord,
  AuditRecord,
  DesignBibleRecord,
  DesignRuleRecord,
  FindingRecord,
  ImprovementRecord,
  ProjectFileRecord,
  ProjectRecord,
  UserPreference,
} from './types';

export interface GuestWorkspace {
  preferences: UserPreference;
  projects: ProjectRecord[];
  filesByProject: Record<string, ProjectFileRecord[]>;
  auditsByProject: Record<string, AuditRecord[]>;
  findingsByAudit: Record<string, FindingRecord[]>;
  improvementsByProject: Record<string, ImprovementRecord[]>;
  bibles: DesignBibleRecord[];
  rulesByBible: Record<string, DesignRuleRecord[]>;
  aiLogs: AiUsageLogRecord[];
}

const STORAGE_KEY = 'du-guest-workspace-v1';

export function makeGuestId(prefix: string): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return `${prefix}-${rand}`;
}

export function createEmptyGuestWorkspace(): GuestWorkspace {
  return {
    preferences: {
      userId: 'guest',
      displayName: 'Guest',
      theme: typeof window !== 'undefined' && window.localStorage.getItem('du-theme') === 'dark' ? 'dark' : 'light',
      aiEnabled: true,
      aiProvider: 'gemini',
      aiDailyTokenLimit: 100000,
      defaultViewport: 'desktop',
    },
    projects: [],
    filesByProject: {},
    auditsByProject: {},
    findingsByAudit: {},
    improvementsByProject: {},
    bibles: [],
    rulesByBible: {},
    aiLogs: [],
  };
}

export function loadGuestWorkspace(): GuestWorkspace {
  if (typeof window === 'undefined') return createEmptyGuestWorkspace();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyGuestWorkspace();
    const parsed = JSON.parse(raw) as Partial<GuestWorkspace>;
    const base = createEmptyGuestWorkspace();
    return {
      ...base,
      ...parsed,
      preferences: { ...base.preferences, ...(parsed.preferences || {}) },
      projects: Array.isArray(parsed.projects) ? parsed.projects : [],
      filesByProject: parsed.filesByProject || {},
      auditsByProject: parsed.auditsByProject || {},
      findingsByAudit: parsed.findingsByAudit || {},
      improvementsByProject: parsed.improvementsByProject || {},
      bibles: Array.isArray(parsed.bibles) ? parsed.bibles : [],
      rulesByBible: parsed.rulesByBible || {},
      aiLogs: Array.isArray(parsed.aiLogs) ? parsed.aiLogs : [],
    };
  } catch {
    return createEmptyGuestWorkspace();
  }
}

export function saveGuestWorkspace(ws: GuestWorkspace): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(ws));
  } catch {
    // Ignore quota errors in restricted browser storage.
  }
}
