import type React from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Button,
  Dialog,
  Input,
  ProgressBar,
  RollingNumber,
  Select,
  StatusText,
  Switch,
} from './ui';
import { Icon } from './Icon';
import { CodeComparisonBlock } from './CodeComparisonBlock';
import { ContrastVisualPreview } from './ContrastVisualPreview';
import { ModelPicker } from './ModelPicker';
import { copyTextSafe } from '../lib/clipboard';
import { captureOrigin, getViewportOriginPoint } from '../lib/originTracker';
import {
  buildBeforeAfterFix,
  verifyAiAfterCandidate,
  type BeforeAfterFixResult,
  type DiffLine,
} from '../lib/codeFixEngine';
import { redactSecrets } from '../../shared/secretRedaction';
import { buildRuleCoverageSummary } from '../../shared/ruleCoverage';
import {
  getFindingFixText,
  getFindingKeepWorkingNote,
  getFindingProblemSentence,
  getFindingTitle,
} from '../lib/findingDisplay';
import { groupFindings, type CompiledFindingGroup } from '../lib/findingGroups';
import {
  AI_MODEL_OPTIONS,
  extractOfficialBillingUrl,
  formatAiErrorSummary,
  getAiModelOption,
  type AiProviderId,
  type DiscoveredAiModel,
} from '../../shared/aiModels';
import type {
  AuditRecord,
  DesignRuleRecord,
  FindingRecord,
  ProjectFileRecord,
  RuleSeverity,
  ServerHealth,
  VerificationStatus,
} from '../lib/types';

type GroupKey = 'fix-now' | 'suggestions' | 'manual' | 'passed';
type DetailTab = 'detail' | 'prompt';

const SEVERITY_ORDER: Record<RuleSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const STATUS_OPTIONS: VerificationStatus[] = [
  'Passed',
  'Failed',
  'Needs review',
  'Not applicable',
  'Unable to verify',
  'Intentionally overridden',
];

function classifyGroup(item: FindingRecord): GroupKey {
  if (item.verificationStatus === 'Failed') return 'fix-now';
  if (item.verificationStatus === 'Needs review') return 'suggestions';
  if (item.verificationStatus === 'Unable to verify') return 'manual';
  return 'passed';
}

function sortByUrgency(list: FindingRecord[]): FindingRecord[] {
  return [...list].sort((a, b) => {
    const sevDiff = (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9);
    if (sevDiff !== 0) return sevDiff;
    const confA = a.confidence === 'confirmed' ? 0 : 1;
    const confB = b.confidence === 'confirmed' ? 0 : 1;
    if (confA !== confB) return confA - confB;
    return a.ruleTitle.localeCompare(b.ruleTitle);
  });
}

const GROUP_META: Array<{ key: GroupKey; label: string }> = [
  { key: 'fix-now', label: 'Fix now' },
  { key: 'suggestions', label: 'Suggestions' },
  { key: 'manual', label: 'Manual' },
  { key: 'passed', label: 'Passed' },
];

export interface FindingsViewProps {
  projectName: string;
  files: ProjectFileRecord[];
  audits: AuditRecord[];
  selectedAudit: AuditRecord;
  items: FindingRecord[];
  assignedRules?: DesignRuleRecord[];
  health: ServerHealth | null;
  aiConfigured: boolean;
  aiEnabled: boolean;
  aiModelLabel?: string;
  selectedAiProvider?: AiProviderId;
  selectedModels?: Partial<Record<AiProviderId, string>>;
  availableModelsByProvider?: Partial<Record<AiProviderId, DiscoveredAiModel[]>>;
  onSelectAiProvider?: (provider: AiProviderId) => void;
  onChangeProviderModel?: (provider: AiProviderId, modelId: string) => void;
  aiLastError?: string;
  onClearAiError?: () => void;
  aiUnavailableReason?: string;
  aiBusyKey: string | null;
  onSelectAudit: (auditId: string) => Promise<void>;
  onUpdateItemStatus: (itemId: string, status: VerificationStatus, reason: string) => Promise<void>;
  onBuildPrompt: (
    subset: FindingRecord[],
    scopeLabel?: string,
    customPlaceholders?: Record<string, { label?: string; color?: string }>,
  ) => string;
  onRunAiBulk: (subset: FindingRecord[]) => Promise<void>;
  onRunAiSingle: (
    op: 'evaluate-hierarchy' | 'propose-alternatives' | 'generate-instructions',
    item: FindingRecord,
  ) => Promise<string | undefined>;
  onNotify: (message: string, tone?: 'neutral' | 'success' | 'error') => void;
  onMobileFullscreenChange?: (open: boolean) => void;
}

export function FindingsView({
  projectName,
  files,
  audits,
  selectedAudit,
  items,
  assignedRules = [],
  health,
  aiConfigured,
  aiEnabled,
  aiModelLabel,
  selectedAiProvider,
  selectedModels = {},
  availableModelsByProvider = {},
  onSelectAiProvider,
  onChangeProviderModel,
  aiLastError,
  onClearAiError,
  aiUnavailableReason: aiUnavailableReasonProp,
  aiBusyKey,
  onSelectAudit,
  onUpdateItemStatus,
  onBuildPrompt,
  onRunAiBulk,
  onRunAiSingle,
  onNotify,
  onMobileFullscreenChange,
}: FindingsViewProps) {
  // List state
  const [groupFilter, setGroupFilter] = useState<'ALL' | GroupKey>('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);

  // Collapsible secondary sections (hidden until asked)
  const [openGroups, setOpenGroups] = useState<Record<GroupKey, boolean>>({
    'fix-now': true,
    suggestions: false,
    manual: false,
    passed: false,
  });
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [browserChecksOpen, setBrowserChecksOpen] = useState(false);
  const [notCheckedOpen, setNotCheckedOpen] = useState(false);

  const ruleCoverage = useMemo(
    () => (assignedRules.length > 0 ? buildRuleCoverageSummary(assignedRules, items) : null),
    [assignedRules, items],
  );

  // Merged Browser / Visual Checks state
  const [stagingUrl, setStagingUrl] = useState('http://localhost:3000');
  const [pwScript, setPwScript] = useState('');
  const [pwFilename, setPwFilename] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  // Desktop side-by-side detail state + Phone full-screen detail / prompt state
  const [activeId, setActiveId] = useState<string | null>(null);
  const [desktopTab, setDesktopTab] = useState<DetailTab>('detail');
  const [mobileOverlay, setMobileOverlay] = useState<'none' | 'detail' | 'prompt'>('none');
  const [mobileOrigin, setMobileOrigin] = useState<{ x: number; y: number }>({ x: 180, y: 520 });
  const [promptModal, setPromptModal] = useState<
    { mode: 'single'; groupKey: string } | { mode: 'batch' } | null
  >(null);
  const pushedHistoryRef = useRef(false);
  const prevMobileOverlayRef = useRef<'none' | 'detail'>('none');
  const listScrollRef = useRef(0);

  // Prompt batch state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [includeSuggestions, setIncludeSuggestions] = useState(false);

  // Inline override editor state
  const [draftStatus, setDraftStatus] = useState<VerificationStatus>('Failed');
  const [draftReason, setDraftReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  // Editable label/color placeholders + verified AI After fixes per finding
  const [customPlaceholders, setCustomPlaceholders] = useState<
    Record<string, { label?: string; color?: string }>
  >({});
  const [aiVerifiedFixes, setAiVerifiedFixes] = useState<
    Record<string, { code: string; lines: string[]; diffLines: DiffLine[]; label: string }>
  >({});

  // Reactive copy feedback
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
      copyTimerRef.current = null;
    }, 1600);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  // Inform parent shell when phone full-screen overlay is active and lock background scroll
  useEffect(() => {
    const active = mobileOverlay !== 'none';
    onMobileFullscreenChange?.(active);
    if (active && typeof document !== 'undefined') {
      const prevOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = prevOverflow;
        onMobileFullscreenChange?.(false);
      };
    }
    return () => onMobileFullscreenChange?.(false);
  }, [mobileOverlay, onMobileFullscreenChange]);

  // Reset on audit switch
  useEffect(() => {
    setSelectedIds([]);
    setCustomPlaceholders({});
    setAiVerifiedFixes({});
    setGroupFilter('ALL');
    setCategoryFilter('ALL');
    setSeverityFilter('ALL');
    setSearch('');
    setMobileOverlay('none');
    setPromptModal(null);
    setOverrideOpen(false);
  }, [selectedAudit.id]);

  // Android Back button support + exact scroll restoration
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const state = event.state as { duOverlay?: string; duFindingId?: string } | null;
      if (state?.duOverlay === 'detail' && state.duFindingId) {
        setActiveId(state.duFindingId);
        setMobileOverlay('detail');
      } else if (state?.duOverlay === 'prompt') {
        setMobileOverlay('prompt');
      } else {
        pushedHistoryRef.current = false;
        setMobileOverlay('none');
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: listScrollRef.current, behavior: 'auto' });
        });
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const openMobileDetail = (itemId: string, event?: React.MouseEvent<HTMLElement>) => {
    setMobileOrigin(getViewportOriginPoint(captureOrigin(event)));
    prevMobileOverlayRef.current = 'none';
    if (typeof window !== 'undefined') {
      listScrollRef.current = window.scrollY;
      window.history.pushState({ duOverlay: 'detail', duFindingId: itemId }, '');
      pushedHistoryRef.current = true;
    }
    setActiveId(itemId);
    setOverrideOpen(false);
    setMobileOverlay('detail');
  };

  const openMobilePrompt = (event?: React.MouseEvent<HTMLElement>) => {
    setMobileOrigin(getViewportOriginPoint(captureOrigin(event)));
    prevMobileOverlayRef.current = mobileOverlay === 'detail' ? 'detail' : 'none';
    if (typeof window !== 'undefined') {
      if (mobileOverlay === 'none') {
        listScrollRef.current = window.scrollY;
      }
      window.history.pushState({ duOverlay: 'prompt' }, '');
      pushedHistoryRef.current = true;
    }
    setMobileOverlay('prompt');
  };

  const closeMobileOverlay = () => {
    const fallbackTarget = mobileOverlay === 'prompt' ? prevMobileOverlayRef.current : 'none';
    setMobileOverlay(fallbackTarget);
    if (
      pushedHistoryRef.current &&
      typeof window !== 'undefined' &&
      (window.history.state as { duOverlay?: string } | null)?.duOverlay
    ) {
      pushedHistoryRef.current = false;
      window.history.back();
    } else {
      pushedHistoryRef.current = false;
    }
    if (fallbackTarget === 'none' && typeof window !== 'undefined') {
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: listScrollRef.current, behavior: 'auto' });
      });
    }
  };

  // Keep audit findings strictly separate from vibe-coded signs ("Looks vibe coded?")
  const auditItems = useMemo(
    () => items.filter((item) => item.category !== 'Generic AI Patterns'),
    [items],
  );

  // Compiled groups across all audit items (for honest summary counts)
  const allGroupsByBucket = useMemo(() => {
    const buckets: Record<GroupKey, FindingRecord[]> = {
      'fix-now': [],
      suggestions: [],
      manual: [],
      passed: [],
    };
    for (const item of auditItems) {
      buckets[classifyGroup(item)].push(item);
    }
    return {
      'fix-now': groupFindings(buckets['fix-now']),
      suggestions: groupFindings(buckets.suggestions),
      manual: groupFindings(buckets.manual),
      passed: groupFindings(buckets.passed),
    };
  }, [auditItems]);

  // Counts reflect compiled unique problems/suggestions
  const counts = useMemo(
    () => ({
      fixNow: allGroupsByBucket['fix-now'].length,
      suggestions: allGroupsByBucket.suggestions.length,
      manual: allGroupsByBucket.manual.length,
      passed: allGroupsByBucket.passed.length,
    }),
    [allGroupsByBucket],
  );

  // Open suggestions automatically if there are zero failing items
  useEffect(() => {
    if (counts.fixNow === 0 && counts.suggestions > 0) {
      setOpenGroups((prev) => (prev.suggestions ? prev : { ...prev, suggestions: true }));
    }
  }, [counts.fixNow, counts.suggestions]);

  const allCategories = useMemo(() => {
    const set = new Set(auditItems.map((i) => i.category));
    return ['ALL', ...Array.from(set).sort()];
  }, [auditItems]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return auditItems.filter((item) => {
      if (groupFilter !== 'ALL' && classifyGroup(item) !== groupFilter) return false;
      if (categoryFilter !== 'ALL' && item.category !== categoryFilter) return false;
      if (severityFilter !== 'ALL' && item.severity !== severityFilter) return false;
      if (!q) return true;
      return (
        item.ruleTitle.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.findingCode.toLowerCase().includes(q) ||
        item.evidenceFile.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [auditItems, groupFilter, categoryFilter, severityFilter, search]);

  const grouped = useMemo(() => {
    const buckets: Record<GroupKey, FindingRecord[]> = {
      'fix-now': [],
      suggestions: [],
      manual: [],
      passed: [],
    };
    for (const item of filteredItems) {
      buckets[classifyGroup(item)].push(item);
    }
    return {
      'fix-now': groupFindings(buckets['fix-now']),
      suggestions: groupFindings(buckets.suggestions),
      manual: groupFindings(buckets.manual),
      passed: groupFindings(buckets.passed),
    };
  }, [filteredItems]);

  const flatOrderedGroups = useMemo(() => {
    const out: CompiledFindingGroup[] = [];
    for (const meta of GROUP_META) {
      const list = grouped[meta.key];
      const expanded = groupFilter !== 'ALL' || openGroups[meta.key];
      if (expanded) out.push(...list);
    }
    if (out.length === 0) {
      for (const meta of GROUP_META) out.push(...grouped[meta.key]);
    }
    return out;
  }, [grouped, groupFilter, openGroups]);

  const flatOrdered = useMemo(
    () => flatOrderedGroups.map((g) => g.primary),
    [flatOrderedGroups],
  );

  const allGroupsFlat = useMemo(
    () => [
      ...allGroupsByBucket['fix-now'],
      ...allGroupsByBucket.suggestions,
      ...allGroupsByBucket.manual,
      ...allGroupsByBucket.passed,
    ],
    [allGroupsByBucket],
  );

  // Keep active desktop item valid (either inside an active compiled group or fallback to first group)
  useEffect(() => {
    if (flatOrderedGroups.length === 0) {
      setActiveId(null);
      return;
    }
    if (!activeId || !flatOrderedGroups.some((g) => g.items.some((i) => i.id === activeId))) {
      setActiveId(flatOrderedGroups[0].primary.id);
    }
  }, [flatOrderedGroups, activeId]);

  const activeGroup = useMemo(() => {
    if (activeId) {
      const match =
        flatOrderedGroups.find((g) => g.items.some((i) => i.id === activeId)) ||
        allGroupsFlat.find((g) => g.items.some((i) => i.id === activeId));
      if (match) return match;
    }
    return flatOrderedGroups[0] || null;
  }, [activeId, flatOrderedGroups, allGroupsFlat]);

  const activeItem = useMemo(
    () =>
      (activeGroup && activeGroup.items.find((i) => i.id === activeId)) ||
      activeGroup?.primary ||
      null,
    [activeGroup, activeId],
  );

  const activeIndex = activeGroup
    ? flatOrderedGroups.findIndex((g) => g.groupKey === activeGroup.groupKey)
    : -1;

  // Related suggestions inside the detail view (compiled, excluding active group)
  const relatedSuggestions = useMemo(() => {
    if (!activeItem || classifyGroup(activeItem) === 'suggestions') return [];
    const activeIds = new Set(activeGroup?.items.map((i) => i.id) || [activeItem.id]);
    const pool = auditItems.filter((i) => !activeIds.has(i.id) && classifyGroup(i) === 'suggestions');
    const sameFile = activeItem.evidenceFile
      ? pool.filter((i) => i.evidenceFile && i.evidenceFile === activeItem.evidenceFile)
      : [];
    const sameCategory = pool.filter(
      (i) => i.category === activeItem.category && !sameFile.some((sf) => sf.id === i.id),
    );
    return groupFindings([...sameFile, ...sameCategory]).slice(0, 3);
  }, [activeItem, activeGroup, auditItems]);

  // Sync draft editor when active item changes
  useEffect(() => {
    if (!activeItem) return;
    setDraftStatus(activeItem.verificationStatus);
    setDraftReason(activeItem.overrideReason || '');
    setOverrideOpen(false);
  }, [activeItem?.id, activeItem?.verificationStatus, activeItem?.overrideReason]);

  // Desktop keyboard navigation (ArrowUp/ArrowDown/j/k)
  useEffect(() => {
    if (flatOrdered.length <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (mobileOverlay !== 'none') return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'j') {
        const nextIdx = activeIndex < flatOrdered.length - 1 ? activeIndex + 1 : 0;
        if (flatOrdered[nextIdx]) {
          e.preventDefault();
          setActiveId(flatOrdered[nextIdx].id);
          setDesktopTab('detail');
        }
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        const prevIdx = activeIndex > 0 ? activeIndex - 1 : flatOrdered.length - 1;
        if (flatOrdered[prevIdx]) {
          e.preventDefault();
          setActiveId(flatOrdered[prevIdx].id);
          setDesktopTab('detail');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flatOrdered, activeIndex, mobileOverlay]);

  // Prompt batch (defaults to Fix now only so suggestions never bloat a prompt)
  const autoBatch = useMemo(() => {
    const candidates = filteredItems.filter((item) => {
      const g = classifyGroup(item);
      if (g === 'passed' || g === 'manual') return false;
      if (groupFilter === 'suggestions') return g === 'suggestions';
      if (groupFilter === 'fix-now') return g === 'fix-now';
      if (g === 'suggestions' && !includeSuggestions && counts.fixNow > 0) return false;
      return true;
    });
    return sortByUrgency(candidates);
  }, [filteredItems, groupFilter, includeSuggestions, counts.fixNow]);

  const validSelectedIds = useMemo(
    () => selectedIds.filter((id) => auditItems.some((i) => i.id === id)),
    [selectedIds, auditItems],
  );

  const batchItems = useMemo(() => {
    if (validSelectedIds.length > 0) {
      return sortByUrgency(auditItems.filter((i) => validSelectedIds.includes(i.id)));
    }
    return autoBatch;
  }, [validSelectedIds, auditItems, autoBatch]);

  const batchGroups = useMemo(() => groupFindings(batchItems), [batchItems]);

  const batchLabel = useMemo(() => {
    if (validSelectedIds.length > 0) return `Picked for prompt (${batchGroups.length})`;
    if (groupFilter === 'suggestions') return `Suggestions prompt (${batchGroups.length})`;
    if (categoryFilter !== 'ALL') return `${categoryFilter} fixes (${batchGroups.length})`;
    return includeSuggestions
      ? `All fixes & suggestions (${batchGroups.length})`
      : `All fixes (${batchGroups.length})`;
  }, [validSelectedIds.length, groupFilter, categoryFilter, includeSuggestions, batchGroups.length]);

  const batchPromptText = useMemo(
    () => (batchItems.length > 0 ? onBuildPrompt(batchItems, batchLabel, customPlaceholders) : ''),
    [batchItems, batchLabel, customPlaceholders, onBuildPrompt],
  );

  const toggleSelectGroup = (ids: string[]) => {
    setSelectedIds((prev) => {
      const allSelected = ids.every((id) => prev.includes(id));
      if (allSelected) return prev.filter((x) => !ids.includes(x));
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return Array.from(next);
    });
  };

  const handleCopyBatch = async (buttonKey: string) => {
    if (batchItems.length === 0) return;
    const ok = await copyTextSafe(batchPromptText);
    if (!ok) {
      onNotify('Could not copy to clipboard.', 'error');
      return;
    }
    markCopied(buttonKey);
    const label =
      batchGroups.length === batchItems.length
        ? `${batchGroups.length} item(s)`
        : `${batchGroups.length} problem(s) across ${batchItems.length} place(s)`;
    onNotify(`Copied prompt for ${label}.`, 'success');
  };

  const handleCopyGroup = async (group: CompiledFindingGroup, buttonKey: string) => {
    const ok = await copyTextSafe(
      onBuildPrompt(group.items, group.title, customPlaceholders),
    );
    if (!ok) {
      onNotify('Could not copy to clipboard.', 'error');
      return;
    }
    markCopied(buttonKey);
    onNotify(
      group.occurrenceCount > 1
        ? `Copied prompt (${group.locationLabel}).`
        : `Copied prompt for ${group.primary.findingCode}.`,
      'success',
    );
  };

  const handleSaveOverride = async (item: FindingRecord) => {
    setSavingStatus(true);
    try {
      await onUpdateItemStatus(item.id, draftStatus, draftReason);
      setOverrideOpen(false);
    } finally {
      setSavingStatus(false);
    }
  };

  const handleGenerateScript = async () => {
    setPwBusy(true);
    try {
      const res = await fetch('/api/playwright/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetUrl: stagingUrl.trim(), projectName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate script.');
      setPwScript(data.script);
      setPwFilename(data.filename);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Script generation failed.', 'error');
    } finally {
      setPwBusy(false);
    }
  };

  const downloadScript = () => {
    if (!pwScript) return;
    const blob = new Blob([pwScript], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = pwFilename || 'designunicorn-verify.mjs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasActiveFilter =
    groupFilter !== 'ALL' ||
    categoryFilter !== 'ALL' ||
    severityFilter !== 'ALL' ||
    search.trim().length > 0;

  const resetFilters = () => {
    setGroupFilter('ALL');
    setCategoryFilter('ALL');
    setSeverityFilter('ALL');
    setSearch('');
  };

  const stepDesktop = (delta: number) => {
    if (flatOrdered.length <= 1) return;
    const nextIdx = (activeIndex + delta + flatOrdered.length) % flatOrdered.length;
    if (flatOrdered[nextIdx]) {
      setActiveId(flatOrdered[nextIdx].id);
      setOverrideOpen(false);
    }
  };

  const handleRunAiAndCaptureFix = async (
    op: 'evaluate-hierarchy' | 'propose-alternatives' | 'generate-instructions',
    item: FindingRecord,
    currentFixResult: BeforeAfterFixResult,
  ) => {
    const output = await onRunAiSingle(op, item);
    if (!output || currentFixResult.after) return;
    const verified = verifyAiAfterCandidate(item, output, currentFixResult.before);
    if (verified) {
      setAiVerifiedFixes((prev) => ({ ...prev, [item.id]: verified }));
    }
  };

  // Shared Detail Body (used inside Phone full-screen AND Desktop right pane)
  const renderDetailBody = (group: CompiledFindingGroup, item: FindingRecord, isMobile: boolean) => {
    const groupIds = group.items.map((i) => i.id);
    const inPrompt = groupIds.every((id) => validSelectedIds.includes(id));
    const title = group.occurrenceCount > 1 ? group.title : getFindingTitle(item);
    const problemText = getFindingProblemSentence(item);
    const fixText = getFindingFixText(item);
    const keepWorking = getFindingKeepWorkingNote(item);

    const baseFixResult = buildBeforeAfterFix(item, files, customPlaceholders[item.id]);
    const aiFix = !baseFixResult.after ? aiVerifiedFixes[item.id] : undefined;
    const fixResult: BeforeAfterFixResult = aiFix
      ? {
          ...baseFixResult,
          after: {
            code: aiFix.code,
            lines: aiFix.lines,
            startLine: baseFixResult.before.startLine,
            source: 'ai',
            label: aiFix.label,
          },
          diffLines: aiFix.diffLines,
        }
      : baseFixResult;

    const placeholderValue =
      fixResult.placeholderSpec?.key === 'color'
        ? customPlaceholders[item.id]?.color || ''
        : customPlaceholders[item.id]?.label || '';

    const aiAvailable = aiConfigured && aiEnabled;
    const aiUnavailableReason =
      aiUnavailableReasonProp ||
      (!aiEnabled
        ? 'Options and AI review are turned off in Settings.'
        : !aiConfigured
          ? 'Add an API key in Settings to use AI actions.'
          : '');

    return (
      <div className="flex min-w-0 flex-col gap-6 text-[15px]">
        {/* Header: Quiet metadata -> Large title -> Quiet file:line or compiled locations */}
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="font-mono-code text-[var(--text-muted)]">
              {group.occurrenceCount > 1 ? group.locationLabel : item.findingCode}
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <StatusText status={group.verificationStatus} />
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span className="capitalize">
              <StatusText status={group.severity} />
            </span>
            <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
            <span className="text-[var(--text-muted)]">{group.category}</span>
          </div>
          <h2 className="font-display text-[22px] sm:text-[24px] font-semibold leading-snug text-[var(--text-primary)] break-words">
            {title}
          </h2>
          {group.occurrenceCount > 1 ? (
            <div className="mt-1 flex flex-col gap-1">
              <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                Locations ({group.locationLabel})
              </span>
              <div className="flex flex-col divide-y divide-[var(--divider)] rounded-[var(--radius-md)] bg-[var(--surface-subtle)] overflow-hidden max-h-48 overflow-y-auto">
                {group.items.map((occ) => {
                  const isSelectedOcc = occ.id === item.id;
                  const occLoc = occ.evidenceFile
                    ? `${occ.evidenceFile}:${occ.evidenceLine}`
                    : occ.findingCode;
                  return (
                    <button
                      key={occ.id}
                      type="button"
                      onClick={() => setActiveId(occ.id)}
                      className={`flex min-h-11 items-center justify-between gap-2 px-3 py-1.5 text-left text-[12px] font-mono-code transition-colors cursor-pointer ${
                        isSelectedOcc
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <span className="truncate">{occLoc}</span>
                      <span className="shrink-0 text-[var(--text-muted)]">{occ.findingCode}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : item.evidenceFile ? (
            <div className="font-mono-code text-[12px] text-[var(--text-muted)] break-all">
              {item.evidenceFile}:{item.evidenceLine}
            </div>
          ) : null}
        </div>

        {/* 1. Problem */}
        <section className="flex min-w-0 flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]">Problem</h3>
          <p className="text-[15px] leading-relaxed text-[var(--text-primary)] break-words">
            {problemText}
          </p>
        </section>

        {/* 2. Preview (CSS contrast findings) or Code (all other findings) */}
        {fixResult.ruleKind === 'color-contrast' ? (
          <section className="flex min-w-0 flex-col gap-2">
            <ContrastVisualPreview
              instanceId={isMobile ? `mobile-${item.id}` : `desktop-${item.id}`}
              filePath={item.evidenceFile}
              fixResult={fixResult}
              files={files}
              customPlaceholder={placeholderValue}
              onCustomPlaceholderChange={(val) => {
                setCustomPlaceholders((prev) => ({
                  ...prev,
                  [item.id]: { ...prev[item.id], color: val },
                }));
              }}
              copiedKey={copiedKey}
              onCopyOriginal={async (code, copyKey) => {
                const ok = await copyTextSafe(redactSecrets(code));
                if (!ok) {
                  onNotify('Could not copy to clipboard.', 'error');
                  return;
                }
                markCopied(copyKey);
                onNotify('Copied original snippet.', 'success');
              }}
              onCopyFix={async (code, copyKey) => {
                const ok = await copyTextSafe(redactSecrets(code));
                if (!ok) {
                  onNotify('Could not copy to clipboard.', 'error');
                  return;
                }
                markCopied(copyKey);
                onNotify('Copied fixed snippet.', 'success');
              }}
            />
          </section>
        ) : (
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]">Code</h3>
            <CodeComparisonBlock
              instanceId={isMobile ? `mobile-${item.id}` : `desktop-${item.id}`}
              filePath={item.evidenceFile}
              fixResult={fixResult}
              customPlaceholder={placeholderValue}
              onCustomPlaceholderChange={(val) => {
                const key = fixResult.placeholderSpec?.key || 'label';
                setCustomPlaceholders((prev) => ({
                  ...prev,
                  [item.id]: { ...prev[item.id], [key]: val },
                }));
              }}
              copiedKey={copiedKey}
              onCopyOriginal={async (code, copyKey) => {
                const ok = await copyTextSafe(redactSecrets(code));
                if (!ok) {
                  onNotify('Could not copy to clipboard.', 'error');
                  return;
                }
                markCopied(copyKey);
                onNotify('Copied original snippet.', 'success');
              }}
              onCopyFix={async (code, copyKey) => {
                const ok = await copyTextSafe(redactSecrets(code));
                if (!ok) {
                  onNotify('Could not copy to clipboard.', 'error');
                  return;
                }
                markCopied(copyKey);
                onNotify('Copied fixed snippet.', 'success');
              }}
            />
          </section>
        )}

        {/* 3. Fix + small Keep working note */}
        <section className="flex min-w-0 flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold text-[var(--text-secondary)]">Fix</h3>
          <p className="text-[15px] leading-relaxed text-[var(--text-primary)] break-words">
            {fixText}
          </p>
          {keepWorking ? (
            <p className="pt-0.5 text-[13px] leading-relaxed text-[var(--text-muted)] break-words">
              Keep working: {keepWorking}
            </p>
          ) : null}
        </section>

        {/* Actions */}
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {!isMobile ? (
              <>
                <Button
                  variant="primary"
                  icon={copiedKey === `single-inline-${group.groupKey}` ? 'check' : 'copy'}
                  iconClassName={copiedKey === `single-inline-${group.groupKey}` ? 'du-icon-react text-white' : ''}
                  onClick={() => void handleCopyGroup(group, `single-inline-${group.groupKey}`)}
                >
                  {copiedKey === `single-inline-${group.groupKey}` ? 'Copied prompt' : 'Copy prompt'}
                </Button>
                <Button
                  variant="secondary"
                  icon="file-code"
                  onClick={(e) => {
                    captureOrigin(e);
                    setPromptModal({ mode: 'single', groupKey: group.groupKey });
                  }}
                >
                  Prompt
                </Button>
              </>
            ) : null}
            <Button
              variant="secondary"
              icon={inPrompt ? 'check' : 'plus'}
              iconClassName={inPrompt ? 'du-icon-react text-[var(--status-pass)]' : ''}
              onClick={() => toggleSelectGroup(groupIds)}
            >
              {inPrompt
                ? 'In prompt'
                : group.occurrenceCount > 1
                  ? `Add all (${group.occurrenceCount})`
                  : 'Add to prompt'}
            </Button>
            <Button
              variant="secondary"
              icon="arrows-split"
              disabled={!aiAvailable}
              loading={aiBusyKey === `propose-alternatives-${item.id}`}
              onClick={() => void handleRunAiAndCaptureFix('propose-alternatives', item, baseFixResult)}
            >
              Options
            </Button>
            <Button
              variant="secondary"
              icon="cpu"
              disabled={!aiAvailable}
              loading={aiBusyKey === `evaluate-hierarchy-${item.id}`}
              onClick={() => void handleRunAiAndCaptureFix('evaluate-hierarchy', item, baseFixResult)}
            >
              AI review
            </Button>
          </div>
          {onSelectAiProvider && selectedAiProvider ? (() => {
            const curOption = getAiModelOption(selectedAiProvider);
            const curDiscovered = availableModelsByProvider[selectedAiProvider] || [];
            const curModelId = (selectedModels[selectedAiProvider] || '').trim() || curOption.modelId;
            return (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 min-w-0">
                <div className="w-40 shrink-0">
                  <Select
                    ariaLabel="Switch AI provider"
                    value={selectedAiProvider}
                    onValueChange={(v) => onSelectAiProvider(v as AiProviderId)}
                    options={AI_MODEL_OPTIONS.map((o) => ({ value: o.provider, label: o.label }))}
                    className="w-full"
                  />
                </div>
                <div className="min-w-0 flex-1 max-w-xs">
                  <ModelPicker
                    ariaLabel="Switch AI model"
                    value={curModelId}
                    defaultModelId={curOption.modelId}
                    models={curDiscovered}
                    onSelect={(v) => onChangeProviderModel?.(selectedAiProvider, v)}
                    className="w-full"
                  />
                </div>
              </div>
            );
          })() : null}
          {!aiAvailable && aiUnavailableReason ? (
            <p className="text-[13px] text-[var(--text-muted)]">{aiUnavailableReason}</p>
          ) : aiAvailable && aiModelLabel && !onSelectAiProvider ? (
            <p className="text-[12px] text-[var(--text-muted)]">Using {aiModelLabel}</p>
          ) : null}
          {aiLastError ? (() => {
            const pLabel = selectedAiProvider ? getAiModelOption(selectedAiProvider).providerLabel : 'AI';
            const lower = aiLastError.toLowerCase();
            const inferred =
              lower.includes('no credits') || lower.includes('insufficient_quota') || lower.includes('402') || lower.includes('credit balance')
                ? 'quota_exhausted'
                : lower.includes('401') || lower.includes('invalid api key') || lower.includes('unauthorized')
                  ? 'invalid_key'
                  : lower.includes('429') || lower.includes('rate limit')
                    ? 'rate_limited'
                    : 'provider_error';
            const billUrl = inferred === 'quota_exhausted' ? extractOfficialBillingUrl(aiLastError) : undefined;
            return (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--status-fail)]"
              >
                <span className="min-w-0 flex-1 break-words">
                  {formatAiErrorSummary(inferred, pLabel, aiLastError)}
                  {billUrl ? (
                    <>
                      {' '}
                      <a
                        href={billUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 font-medium"
                      >
                        Add credits
                      </a>
                    </>
                  ) : null}
                </span>
                {onClearAiError ? (
                  <Button variant="subtle" size="sm" onClick={onClearAiError}>
                    Dismiss
                  </Button>
                ) : null}
              </div>
            );
          })() : null}
        </div>

        {/* Hidden-until-asked Override section */}
        <div className="border-t border-[var(--divider)] pt-3">
          <button
            type="button"
            onClick={() => setOverrideOpen((v) => !v)}
            className="flex min-h-12 w-full items-center justify-between text-left text-[14px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <span>Change status</span>
            <Icon name={overrideOpen ? 'chevron-down' : 'chevron-right'} size={16} />
          </button>
          {overrideOpen ? (
            <div className="du-panel-enter mt-2 grid grid-cols-1 gap-3 pb-2 sm:grid-cols-12 sm:items-end">
              <div className="sm:col-span-5">
                <div className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">Status</div>
                <Select
                  ariaLabel="Update status"
                  value={draftStatus}
                  onValueChange={(v) => setDraftStatus(v as VerificationStatus)}
                  options={STATUS_OPTIONS.map((s) => ({ value: s, label: s }))}
                  className="w-full"
                />
              </div>
              <div className="sm:col-span-5">
                <div className="mb-1.5 text-[12px] font-medium text-[var(--text-muted)]">Note</div>
                <Input
                  placeholder="Optional reason"
                  value={draftReason}
                  onChange={(e) => setDraftReason(e.target.value)}
                />
              </div>
              <div className="sm:col-span-2">
                <Button
                  variant="secondary"
                  loading={savingStatus}
                  className="w-full"
                  onClick={() => void handleSaveOverride(item)}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {/* Related suggestions tucked inside Detail (each named specifically) */}
        {relatedSuggestions.length > 0 ? (
          <div className="border-t border-[var(--divider)] pt-4 flex flex-col gap-1">
            <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
              Related suggestions ({relatedSuggestions.length})
            </h3>
            <div className="divide-y divide-[var(--divider)]">
              {relatedSuggestions.map((sugGroup) => {
                const sugIds = sugGroup.items.map((i) => i.id);
                const sugInPrompt = sugIds.every((id) => validSelectedIds.includes(id));
                return (
                  <div
                    key={sugGroup.groupKey}
                    className="flex items-center justify-between gap-2 py-2"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        if (isMobile) openMobileDetail(sugGroup.primary.id, e);
                        else setActiveId(sugGroup.primary.id);
                      }}
                      className="min-h-12 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                        {sugGroup.title}
                      </div>
                      <div className="font-mono-code text-[12px] text-[var(--text-muted)] truncate">
                        {sugGroup.locationLabel}
                      </div>
                    </button>
                    <button
                      type="button"
                      aria-label={sugInPrompt ? `Remove ${sugGroup.title} from prompt` : `Add ${sugGroup.title} to prompt`}
                      onClick={() => toggleSelectGroup(sugIds)}
                      className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--text-primary)] cursor-pointer"
                    >
                      <Icon
                        name={sugInPrompt ? 'check' : 'plus'}
                        size={17}
                        className={sugInPrompt ? 'du-icon-react text-[var(--status-pass)]' : ''}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  // Shared Prompt Builder body
  const renderPromptBody = (copyButtonKey: string, hideHeading = false) => (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!hideHeading ? (
          <h2 className="font-display text-[19px] font-semibold text-[var(--text-primary)]">
            {batchLabel}
          </h2>
        ) : (
          <span className="text-[13px] text-[var(--text-muted)] tabular-nums">{batchLabel}</span>
        )}
        {validSelectedIds.length === 0 && counts.fixNow > 0 && counts.suggestions > 0 && groupFilter === 'ALL' ? (
          <div className="flex items-center gap-2 text-[14px] text-[var(--text-secondary)]">
            <span>Include suggestions</span>
            <Switch
              checked={includeSuggestions}
              onCheckedChange={setIncludeSuggestions}
              label="Include suggestions in prompt"
            />
          </div>
        ) : validSelectedIds.length > 0 ? (
          <Button variant="secondary" size="sm" onClick={() => setSelectedIds([])}>
            Use all fixes ({autoBatch.length})
          </Button>
        ) : null}
      </div>

      {batchItems.length === 0 ? (
        <p className="py-6 text-[15px] text-[var(--text-muted)]">Nothing selected for the prompt yet.</p>
      ) : (
        <>
          <div className="divide-y divide-[var(--divider)] max-h-56 overflow-y-auto">
            {batchGroups.map((group) => {
              const groupIds = group.items.map((i) => i.id);
              return (
                <div key={group.groupKey} className="flex min-h-12 items-center justify-between gap-3 py-1.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-[14px] font-medium text-[var(--text-primary)] truncate">
                      {group.title}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)] truncate">
                      {classifyGroup(group.primary) === 'suggestions' ? 'Suggestion' : group.severity}
                      {group.locationLabel ? ` · ${group.locationLabel}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${group.title} from prompt`}
                    onClick={() => {
                      if (validSelectedIds.length > 0) toggleSelectGroup(groupIds);
                      else setSelectedIds(batchItems.filter((x) => !groupIds.includes(x.id)).map((x) => x.id));
                    }}
                    className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Icon name="x" size={16} />
                  </button>
                </div>
              );
            })}
          </div>

          <pre className="max-h-80 overflow-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-mono-code text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap">
            {batchPromptText}
          </pre>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="primary"
              icon={copiedKey === copyButtonKey ? 'check' : 'copy'}
              iconClassName={copiedKey === copyButtonKey ? 'du-icon-react text-white' : ''}
              onClick={() => void handleCopyBatch(copyButtonKey)}
            >
              {copiedKey === copyButtonKey ? 'Copied' : `Copy prompt (${batchGroups.length})`}
            </Button>
            <Button
              variant="secondary"
              icon="cpu"
              disabled={!(aiConfigured && aiEnabled)}
              loading={aiBusyKey === 'bulk-plan'}
              onClick={() => void onRunAiBulk(batchItems)}
            >
              AI plan
            </Button>
          </div>
          {onSelectAiProvider && selectedAiProvider ? (() => {
            const curOption = getAiModelOption(selectedAiProvider);
            const curDiscovered = availableModelsByProvider[selectedAiProvider] || [];
            const curModelId = (selectedModels[selectedAiProvider] || '').trim() || curOption.modelId;
            return (
              <div className="flex flex-wrap items-center gap-2 pt-0.5 min-w-0">
                <div className="w-40 shrink-0">
                  <Select
                    ariaLabel="Switch AI provider for prompt"
                    value={selectedAiProvider}
                    onValueChange={(v) => onSelectAiProvider(v as AiProviderId)}
                    options={AI_MODEL_OPTIONS.map((o) => ({ value: o.provider, label: o.label }))}
                    className="w-full"
                  />
                </div>
                <div className="min-w-0 flex-1 max-w-xs">
                  <ModelPicker
                    ariaLabel="Switch AI model for prompt"
                    value={curModelId}
                    defaultModelId={curOption.modelId}
                    models={curDiscovered}
                    onSelect={(v) => onChangeProviderModel?.(selectedAiProvider, v)}
                    className="w-full"
                  />
                </div>
              </div>
            );
          })() : null}
          {!(aiConfigured && aiEnabled) && aiUnavailableReasonProp ? (
            <p className="text-[13px] text-[var(--text-muted)]">{aiUnavailableReasonProp}</p>
          ) : aiConfigured && aiEnabled && aiModelLabel && !onSelectAiProvider ? (
            <p className="text-[12px] text-[var(--text-muted)]">Using {aiModelLabel}</p>
          ) : null}
          {aiLastError ? (() => {
            const pLabel = selectedAiProvider ? getAiModelOption(selectedAiProvider).providerLabel : 'AI';
            const lower = aiLastError.toLowerCase();
            const inferred =
              lower.includes('no credits') || lower.includes('insufficient_quota') || lower.includes('402') || lower.includes('credit balance')
                ? 'quota_exhausted'
                : lower.includes('401') || lower.includes('invalid api key') || lower.includes('unauthorized')
                  ? 'invalid_key'
                  : lower.includes('429') || lower.includes('rate limit')
                    ? 'rate_limited'
                    : 'provider_error';
            const billUrl = inferred === 'quota_exhausted' ? extractOfficialBillingUrl(aiLastError) : undefined;
            return (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[var(--status-fail)]"
              >
                <span className="min-w-0 flex-1 break-words">
                  {formatAiErrorSummary(inferred, pLabel, aiLastError)}
                  {billUrl ? (
                    <>
                      {' '}
                      <a
                        href={billUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline underline-offset-2 font-medium"
                      >
                        Add credits
                      </a>
                    </>
                  ) : null}
                </span>
                {onClearAiError ? (
                  <Button variant="subtle" size="sm" onClick={onClearAiError}>
                    Dismiss
                  </Button>
                ) : null}
              </div>
            );
          })() : null}
        </>
      )}
    </div>
  );

  const modalSingleGroup =
    promptModal?.mode === 'single'
      ? allGroupsFlat.find((g) => g.groupKey === promptModal.groupKey) || null
      : null;
  const modalSinglePromptText = modalSingleGroup
    ? onBuildPrompt(modalSingleGroup.items, modalSingleGroup.title, customPlaceholders)
    : '';

  const promptReviewDialog = (
    <Dialog
      open={Boolean(promptModal)}
      onOpenChange={(open) => {
        if (!open) setPromptModal(null);
      }}
      title="Prompt"
      widthClass="max-w-2xl"
    >
      {promptModal?.mode === 'single' && modalSingleGroup ? (
        <div className="flex flex-col gap-4">
          <pre className="max-h-[60vh] overflow-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-mono-code text-[12px] leading-relaxed text-[var(--text-primary)] whitespace-pre-wrap break-words">
            {modalSinglePromptText}
          </pre>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              variant="primary"
              icon={copiedKey === `single-popup-${modalSingleGroup.groupKey}` ? 'check' : 'copy'}
              iconClassName={copiedKey === `single-popup-${modalSingleGroup.groupKey}` ? 'du-icon-react text-white' : ''}
              onClick={() => void handleCopyGroup(modalSingleGroup, `single-popup-${modalSingleGroup.groupKey}`)}
            >
              {copiedKey === `single-popup-${modalSingleGroup.groupKey}` ? 'Copied prompt' : 'Copy prompt'}
            </Button>
            <Button variant="secondary" onClick={() => setPromptModal(null)}>
              Done
            </Button>
          </div>
        </div>
      ) : promptModal?.mode === 'batch' ? (
        renderPromptBody('batch-popup', true)
      ) : null}
    </Dialog>
  );

  // Full-screen Phone Overlay (Portaled to document.body so parent wrappers never clip or offset it)
  if (mobileOverlay === 'detail' && activeGroup && activeItem && typeof document !== 'undefined') {
    return (
      <>
        {createPortal(
          <div
            key={`mobile-detail-${activeGroup.groupKey}`}
            role="dialog"
            aria-modal="true"
            aria-label={activeItem.ruleTitle}
            style={
              {
                '--du-sheet-origin-x': `${mobileOrigin.x}px`,
                '--du-sheet-origin-y': `${mobileOrigin.y}px`,
              } as React.CSSProperties
            }
            className="du-origin-sheet lg:hidden fixed inset-0 z-50 flex h-[100dvh] w-full max-w-full flex-col overflow-hidden bg-[var(--canvas)] text-[var(--text-primary)]"
          >
            <header className="flex h-16 shrink-0 items-center justify-between gap-2 bg-[var(--surface)] px-3">
              <div className="flex items-center gap-1 min-w-0 flex-1">
                <button
                  type="button"
                  aria-label="Back to findings"
                  onClick={closeMobileOverlay}
                  className="inline-flex h-12 shrink-0 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                >
                  <Icon name="arrow-left" size={19} />
                  <span>Findings</span>
                </button>
                <span className="truncate text-[13px] font-medium text-[var(--text-muted)]">
                  {projectName}
                </span>
              </div>

              {flatOrdered.length > 1 ? (
                <div className="flex items-center gap-1 shrink-0">
                  <span className="font-mono-code text-[13px] text-[var(--text-muted)] tabular-nums pr-1">
                    {activeIndex + 1}/{flatOrdered.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Previous finding"
                    onClick={() => {
                      const prevIdx = activeIndex > 0 ? activeIndex - 1 : flatOrdered.length - 1;
                      if (flatOrdered[prevIdx]) setActiveId(flatOrdered[prevIdx].id);
                    }}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Icon name="arrow-left" size={17} />
                  </button>
                  <button
                    type="button"
                    aria-label="Next finding"
                    onClick={() => {
                      const nextIdx = activeIndex < flatOrdered.length - 1 ? activeIndex + 1 : 0;
                      if (flatOrdered[nextIdx]) setActiveId(flatOrdered[nextIdx].id);
                    }}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--text-primary)] cursor-pointer"
                  >
                    <Icon name="arrow-right" size={17} />
                  </button>
                </div>
              ) : null}
            </header>

            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-4">
              <div className="min-w-0 w-full rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
                {renderDetailBody(activeGroup, activeItem, true)}
              </div>
            </div>

            {/* Fixed-within-viewport bottom Copy prompt bar within thumb reach */}
            <footer className="shrink-0 flex items-center gap-2 bg-[var(--surface)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[var(--elevation-overlay)]">
              <Button
                variant="primary"
                size="lg"
                className="flex-1 min-w-0"
                icon={copiedKey === `single-footer-${activeGroup.groupKey}` ? 'check' : 'copy'}
                iconClassName={copiedKey === `single-footer-${activeGroup.groupKey}` ? 'du-icon-react text-white' : ''}
                onClick={() => void handleCopyGroup(activeGroup, `single-footer-${activeGroup.groupKey}`)}
              >
                {copiedKey === `single-footer-${activeGroup.groupKey}` ? 'Copied prompt' : 'Copy prompt'}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                icon="file-code"
                onClick={(e) => {
                  captureOrigin(e);
                  setPromptModal({ mode: 'single', groupKey: activeGroup.groupKey });
                }}
              >
                Prompt
              </Button>
            </footer>
          </div>,
          document.body,
        )}
        {promptReviewDialog}
      </>
    );
  }

  if (mobileOverlay === 'prompt' && typeof document !== 'undefined') {
    return (
      <>
        {createPortal(
          <div
            key="mobile-prompt-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Prompt"
            style={
              {
                '--du-sheet-origin-x': `${mobileOrigin.x}px`,
                '--du-sheet-origin-y': `${mobileOrigin.y}px`,
              } as React.CSSProperties
            }
            className="du-origin-sheet lg:hidden fixed inset-0 z-50 flex h-[100dvh] w-full max-w-full flex-col overflow-hidden bg-[var(--canvas)] text-[var(--text-primary)]"
          >
            <header className="flex h-16 shrink-0 items-center justify-between gap-2 bg-[var(--surface)] px-3">
              <button
                type="button"
                onClick={closeMobileOverlay}
                className="inline-flex h-12 items-center gap-1.5 rounded-full px-3 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <Icon name="arrow-left" size={19} />
                <span>Back</span>
              </button>
              <span className="pr-3 font-display text-[16px] font-semibold">Prompt</span>
            </header>

            <div className="flex-1 min-h-0 min-w-0 overflow-y-auto overscroll-contain px-4 py-4">
              <div className="min-w-0 w-full rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
                {renderPromptBody('batch-mobile-body', true)}
              </div>
            </div>

            <footer className="shrink-0 bg-[var(--surface)] px-4 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-[var(--elevation-overlay)]">
              <Button
                variant="primary"
                size="lg"
                className="w-full"
                disabled={batchItems.length === 0}
                icon={copiedKey === 'batch-mobile-footer' ? 'check' : 'copy'}
                iconClassName={copiedKey === 'batch-mobile-footer' ? 'du-icon-react text-white' : ''}
                onClick={() => void handleCopyBatch('batch-mobile-footer')}
              >
                {copiedKey === 'batch-mobile-footer' ? 'Copied prompt' : `Copy prompt (${batchGroups.length})`}
              </Button>
            </footer>
          </div>,
          document.body,
        )}
        {promptReviewDialog}
      </>
    );
  }

  return (
    <div className="flex min-w-0 w-full flex-col gap-4 pb-24 lg:pb-0">
      {/* Compact Run & Counts Bar */}
      <div className="min-w-0 rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-col gap-1.5 lg:w-64 min-w-0">
          <div className="text-[12px] font-medium text-[var(--text-muted)] truncate">
            {projectName}
          </div>
          <Select
            ariaLabel="Select audit run"
            value={selectedAudit.id}
            onValueChange={(id) => void onSelectAudit(id)}
            options={audits.map((a) => ({
              value: a.id,
              label: `${a.label} (${a.failedCount})`,
            }))}
            className="w-full"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 lg:flex-1 lg:max-w-lg">
          {[
            { key: 'fix-now' as const, label: 'Fix now', value: counts.fixNow, color: 'text-[var(--status-fail)]' },
            { key: 'suggestions' as const, label: 'Suggestions', value: counts.suggestions, color: 'text-[var(--status-warn)]' },
            { key: 'manual' as const, label: 'Manual', value: counts.manual, color: 'text-[var(--status-neutral)]' },
            { key: 'passed' as const, label: 'Passed', value: counts.passed, color: 'text-[var(--status-pass)]' },
          ].map((stat) => {
            const active = groupFilter === stat.key;
            return (
              <button
                key={stat.key}
                type="button"
                onClick={() => setGroupFilter((prev) => (prev === stat.key ? 'ALL' : stat.key))}
                className={`flex min-h-[60px] flex-col items-center justify-center rounded-[var(--radius-lg)] px-2 py-2 transition-colors cursor-pointer ${
                  active ? 'bg-[var(--surface-active)]' : 'hover:bg-[var(--surface-subtle)]'
                }`}
              >
                <span className={`font-display text-[21px] font-semibold leading-none ${stat.color}`}>
                  <RollingNumber value={stat.value} />
                </span>
                <span className="mt-1 text-[12px] font-medium text-[var(--text-secondary)] whitespace-nowrap">
                  {stat.label}
                </span>
              </button>
            );
          })}
        </div>

        <div className="hidden lg:flex lg:w-44 flex-col gap-1.5">
          <div className="flex items-center justify-between text-[12px]">
            <span className="text-[var(--text-muted)]">Pass rate</span>
            <span className="font-mono-code font-medium">
              {selectedAudit.compliancePct != null ? (
                <RollingNumber value={selectedAudit.compliancePct} suffix="%" />
              ) : (
                '—'
              )}
            </span>
          </div>
          {selectedAudit.compliancePct != null ? (
            <ProgressBar value={selectedAudit.compliancePct} label="Audit pass rate" />
          ) : null}
        </div>
      </div>

      {/* Honest Bible rule coverage count */}
      {ruleCoverage ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[13px] text-[var(--text-secondary)] tabular-nums">
          <span className="font-medium text-[var(--text-primary)]">
            {ruleCoverage.automaticChecked} of {ruleCoverage.total} rules checked automatically
          </span>
          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
          <span>{ruleCoverage.aiReviewCount} AI review</span>
          <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
          <span>{ruleCoverage.manualCount} Manual</span>
          {ruleCoverage.notCheckedCount > 0 ? (
            <>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span>{ruleCoverage.notCheckedCount} not checked</span>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Quiet Filter Toggle + Desktop Main Action */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button
            variant={filtersOpen || hasActiveFilter ? 'secondary' : 'subtle'}
            size="sm"
            icon="adjustments"
            onClick={() => setFiltersOpen((v) => !v)}
          >
            {hasActiveFilter ? 'Filtered' : 'Filter'}
          </Button>
          {hasActiveFilter ? (
            <Button variant="subtle" size="sm" onClick={resetFilters}>
              Clear
            </Button>
          ) : null}
        </div>

        <div className="hidden lg:flex items-center gap-2">
          <Button
            variant="secondary"
            icon="file-code"
            disabled={batchItems.length === 0}
            onClick={(e) => {
              captureOrigin(e);
              setPromptModal({ mode: 'batch' });
            }}
          >
            Prompt
          </Button>
          <Button
            variant="primary"
            icon={copiedKey === 'batch-top' ? 'check' : 'copy'}
            iconClassName={copiedKey === 'batch-top' ? 'du-icon-react text-white' : ''}
            disabled={batchItems.length === 0}
            onClick={() => void handleCopyBatch('batch-top')}
          >
            {copiedKey === 'batch-top' ? 'Copied' : `Copy prompt (${batchGroups.length})`}
          </Button>
        </div>
      </div>

      {/* Hidden-until-asked Filter Drawer */}
      {filtersOpen ? (
        <div className="du-panel-enter rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Icon
              name="search"
              size={16}
              className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
            />
            <Input
              aria-label="Search findings"
              placeholder="Search title or file"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-11"
            />
          </div>
          <Select
            ariaLabel="Filter category"
            value={categoryFilter}
            onValueChange={setCategoryFilter}
            options={allCategories.map((c) => ({ value: c, label: c === 'ALL' ? 'All topics' : c }))}
          />
          <Select
            ariaLabel="Filter severity"
            value={severityFilter}
            onValueChange={setSeverityFilter}
            options={[
              { value: 'ALL', label: 'All levels' },
              { value: 'critical', label: 'Critical' },
              { value: 'high', label: 'High' },
              { value: 'medium', label: 'Medium' },
              { value: 'low', label: 'Low' },
            ]}
          />
        </div>
      ) : null}

      {/* Main Content: Phone = clean single list | Desktop = side-by-side list + detail */}
      {filteredItems.length === 0 ? (
        <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 flex flex-col items-start gap-4">
          <p className="font-display text-[17px] font-semibold">No findings match this filter</p>
          <Button variant="secondary" onClick={resetFilters}>
            Show all findings
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* Findings List */}
          <div className="lg:col-span-5 rounded-[var(--radius-xl)] bg-[var(--surface)] overflow-hidden">
            {GROUP_META.map((meta) => {
              const list = grouped[meta.key];
              if (list.length === 0) return null;
              const isOpen = groupFilter !== 'ALL' || openGroups[meta.key];
              return (
                <section key={meta.key} className="flex flex-col">
                  <button
                    type="button"
                    onClick={() => setOpenGroups((prev) => ({ ...prev, [meta.key]: !prev[meta.key] }))}
                    className="flex min-h-12 w-full items-center justify-between gap-2 bg-[var(--surface-subtle)] px-4 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 text-[14px] font-semibold text-[var(--text-primary)]">
                      <Icon
                        name={isOpen ? 'chevron-down' : 'chevron-right'}
                        size={16}
                        className="text-[var(--text-muted)]"
                      />
                      <span>{meta.label}</span>
                    </span>
                    <span className="font-mono-code text-[13px] text-[var(--text-muted)] tabular-nums">
                      {list.length}
                    </span>
                  </button>

                  {isOpen ? (
                    <div className="divide-y divide-[var(--divider)]">
                      {list.map((group) => {
                        const groupIds = group.items.map((i) => i.id);
                        const isActiveDesktop = activeGroup?.groupKey === group.groupKey;
                        const isChecked = groupIds.every((id) => validSelectedIds.includes(id));
                        return (
                          <div
                            key={group.groupKey}
                            className={`flex items-stretch transition-colors ${
                              isActiveDesktop
                                ? 'lg:bg-[var(--accent-soft)]'
                                : 'hover:bg-[var(--surface-subtle)]'
                            }`}
                          >
                            <label className="hidden lg:flex w-12 min-h-12 shrink-0 cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                aria-label={`Include ${group.title} in prompt`}
                                checked={isChecked}
                                onChange={() => toggleSelectGroup(groupIds)}
                                className="h-4 w-4 accent-[var(--accent)]"
                              />
                            </label>
                            <button
                              type="button"
                              onClick={(e) => {
                                if (typeof window !== 'undefined' && window.innerWidth < 1024) {
                                  openMobileDetail(group.primary.id, e);
                                } else {
                                  setActiveId(group.primary.id);
                                  setDesktopTab('detail');
                                }
                              }}
                              className="flex min-h-[60px] min-w-0 flex-1 items-center justify-between gap-3 px-4 py-3 lg:pl-1 text-left cursor-pointer"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="text-[15px] font-medium leading-snug text-[var(--text-primary)] line-clamp-2 lg:line-clamp-1">
                                  {group.title}
                                </div>
                                <div className="mt-0.5 font-mono-code text-[12px] text-[var(--text-muted)] truncate tabular-nums">
                                  {group.locationLabel}
                                </div>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[12px] capitalize">
                                  <StatusText status={group.severity} />
                                </span>
                                <Icon
                                  name="chevron-right"
                                  size={16}
                                  className="lg:hidden text-[var(--text-muted)]"
                                />
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>

          {/* Desktop Side-by-Side Detail & Prompt Pane */}
          <div className="hidden lg:flex lg:col-span-7 lg:sticky lg:top-6 rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 flex-col gap-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] p-1">
                <button
                  type="button"
                  onClick={() => setDesktopTab('detail')}
                  className={`min-h-12 rounded-full px-5 text-[14px] font-medium transition-colors cursor-pointer ${
                    desktopTab === 'detail'
                      ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Details
                </button>
                <button
                  type="button"
                  onClick={() => setDesktopTab('prompt')}
                  className={`min-h-12 rounded-full px-5 text-[14px] font-medium transition-colors cursor-pointer ${
                    desktopTab === 'prompt'
                      ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Prompt
                </button>
              </div>

              {desktopTab === 'detail' && flatOrdered.length > 1 ? (
                <div className="flex items-center gap-1.5">
                  <span className="pr-1 font-mono-code text-[12px] text-[var(--text-muted)] tabular-nums">
                    {activeIndex + 1} / {flatOrdered.length}
                  </span>
                  <button
                    type="button"
                    aria-label="Previous finding"
                    onClick={() => stepDesktop(-1)}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Icon name="chevron-down" size={16} className="rotate-180" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next finding"
                    onClick={() => stepDesktop(1)}
                    className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer"
                  >
                    <Icon name="chevron-down" size={16} />
                  </button>
                </div>
              ) : null}
            </div>

            {desktopTab === 'detail' && activeGroup && activeItem ? (
              <div key={activeGroup.groupKey} className="du-panel-enter">
                {renderDetailBody(activeGroup, activeItem, false)}
              </div>
            ) : (
              <div className="du-panel-enter">{renderPromptBody('batch-panel', true)}</div>
            )}
          </div>
        </div>
      )}

      {/* Separate Not Checked Bible Rules Section (never shown as finding or pass) */}
      {ruleCoverage && ruleCoverage.notChecked.length > 0 ? (
        <section className="rounded-[var(--radius-xl)] bg-[var(--surface)] overflow-hidden">
          <button
            type="button"
            onClick={() => setNotCheckedOpen((v) => !v)}
            className="flex min-h-14 w-full items-center justify-between gap-3 px-5 text-left cursor-pointer hover:bg-[var(--surface-subtle)] transition-colors"
          >
            <span className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
              <Icon
                name={notCheckedOpen ? 'chevron-down' : 'chevron-right'}
                size={17}
                className="text-[var(--text-muted)]"
              />
              <span>Not checked</span>
            </span>
            <span className="font-mono-code text-[13px] text-[var(--text-muted)] tabular-nums">
              {ruleCoverage.notChecked.length}
            </span>
          </button>

          {notCheckedOpen ? (
            <div className="du-panel-enter divide-y divide-[var(--divider)] border-t border-[var(--divider)]">
              {ruleCoverage.notChecked.map((entry, idx) => (
                <div
                  key={`${entry.ruleKey}-${entry.ruleId || idx}`}
                  className="flex flex-col gap-1 px-5 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-mono-code text-[12px] text-[var(--text-muted)]">
                        {entry.ruleKey}
                      </span>
                      <span className="text-[14px] font-medium text-[var(--text-primary)] break-words">
                        {entry.title}
                      </span>
                    </div>
                  </div>
                  <span className="shrink-0 text-[12px] text-[var(--text-secondary)]">
                    {entry.checkModeLabel}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Merged Visual / Browser Checks Section (hidden until opened) */}
      <section className="rounded-[var(--radius-xl)] bg-[var(--surface)] overflow-hidden">
        <button
          type="button"
          onClick={() => setBrowserChecksOpen((v) => !v)}
          className="flex min-h-14 w-full items-center justify-between gap-3 px-5 text-left cursor-pointer hover:bg-[var(--surface-subtle)] transition-colors"
        >
          <span className="flex items-center gap-2.5 text-[15px] font-semibold text-[var(--text-primary)]">
            <Icon name={browserChecksOpen ? 'chevron-down' : 'chevron-right'} size={17} className="text-[var(--text-muted)]" />
            <span>Browser checks</span>
          </span>
          <StatusText status={health?.playwrightAvailable ? 'Ready' : 'Manual'} />
        </button>

        {browserChecksOpen ? (
          <div className="du-panel-enter px-5 pb-5 flex flex-col gap-4 text-[14px]">
            <p className="text-[var(--text-secondary)]">
              {health?.playwrightReason ||
                'Visual checks run outside the host using an isolated script across phone (390×844), tablet (768×1024), and desktop (1440×900).'}
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                aria-label="Live site URL"
                placeholder="https://staging.example.com"
                value={stagingUrl}
                onChange={(e) => setStagingUrl(e.target.value)}
                className="flex-1"
              />
              <Button variant="secondary" icon="code" loading={pwBusy} onClick={() => void handleGenerateScript()}>
                Create script
              </Button>
              {pwScript ? (
                <Button variant="subtle" icon="download" onClick={downloadScript}>
                  Download
                </Button>
              ) : null}
            </div>
            {pwScript ? (
              <pre className="max-h-72 overflow-x-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-mono-code text-[12px] text-[var(--text-secondary)]">
                {pwScript}
              </pre>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Phone-only Sticky Bottom Thumb Action Bar (portaled so parent containers never crop it) */}
      {batchItems.length > 0 && typeof document !== 'undefined'
        ? createPortal(
            <div className="lg:hidden fixed bottom-16 inset-x-0 z-20 flex items-center gap-2 bg-[var(--surface)] px-4 py-2.5 shadow-[var(--elevation-popover)]">
              <Button
                variant="primary"
                size="md"
                className="flex-1 min-w-0"
                icon={copiedKey === 'batch-mobile-bar' ? 'check' : 'copy'}
                iconClassName={copiedKey === 'batch-mobile-bar' ? 'du-icon-react text-white' : ''}
                onClick={() => void handleCopyBatch('batch-mobile-bar')}
              >
                {copiedKey === 'batch-mobile-bar' ? 'Copied prompt' : `Copy prompt (${batchGroups.length})`}
              </Button>
              <Button variant="secondary" size="md" icon="file-code" onClick={(e) => openMobilePrompt(e)}>
                Prompt
              </Button>
            </div>,
            document.body,
          )
        : null}
      {promptReviewDialog}
    </div>
  );
}
