import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  ProgressBar,
  Select,
  SkeletonRows,
  StatusText,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../components/ui';
import { Icon } from '../components/Icon';
import { SAMPLE_PROJECT_FILES } from '../lib/sampleData';
import { extractZipFileFast } from '../lib/zipClient';
import type {
  ApprovalStatus,
  AuditRecord,
  DesignBibleRecord,
  FindingRecord,
  ImprovementRecord,
  ProjectFileRecord,
  ProjectRecord,
  ServerHealth,
  SourceType,
  VerificationStatus,
} from '../lib/types';

interface ProjectDetailViewProps {
  project: ProjectRecord;
  files: ProjectFileRecord[];
  bibles: DesignBibleRecord[];
  audits: AuditRecord[];
  selectedAuditId: string | null;
  findings: FindingRecord[];
  improvements: ImprovementRecord[];
  loadingDetails: boolean;
  aiConfigured: boolean;
  aiEnabled: boolean;
  health: ServerHealth | null;
  onBack: () => void;
  onIngestFiles: (
    sourceType: SourceType,
    files: Array<{ path: string; language: string; size: number; lineCount: number; content: string }>,
    repoUrl?: string,
    onProgress?: (pct: number, stage: string) => void,
  ) => Promise<void>;
  onAssignBibles: (bibleIds: string[]) => Promise<void>;
  onRunAudit: (label: string) => Promise<void>;
  onSelectAudit: (auditId: string) => Promise<void>;
  onLoadFindingsForAudit: (auditId: string) => Promise<FindingRecord[]>;
  onUpdateFindingStatus: (findingId: string, status: VerificationStatus, reason: string) => Promise<void>;
  onRunAiAction: (
    operation: 'evaluate-hierarchy' | 'propose-alternatives' | 'generate-instructions',
    title: string,
    kind: 'instruction' | 'alternative' | 'patch',
    findingIds: string[],
    context: string,
    targetFile?: string,
  ) => Promise<string>;
  onUpdateImprovementStatus: (improvementId: string, status: ApprovalStatus) => Promise<void>;
  onNotify: (message: string, tone?: 'neutral' | 'success' | 'error') => void;
}

const STATUS_OPTIONS: VerificationStatus[] = [
  'Passed',
  'Failed',
  'Needs review',
  'Not applicable',
  'Unable to verify',
  'Intentionally overridden',
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProjectDetailView({
  project,
  files,
  bibles,
  audits,
  selectedAuditId,
  findings,
  improvements,
  loadingDetails,
  aiConfigured,
  aiEnabled,
  health,
  onBack,
  onIngestFiles,
  onAssignBibles,
  onRunAudit,
  onSelectAudit,
  onLoadFindingsForAudit,
  onUpdateFindingStatus,
  onRunAiAction,
  onUpdateImprovementStatus,
  onNotify,
}: ProjectDetailViewProps) {
  const [activeTab, setActiveTab] = useState('audits');
  const [auditRunning, setAuditRunning] = useState(false);
  const [auditLabel, setAuditLabel] = useState('');
  const [zipLoading, setZipLoading] = useState(false);
  const [zipProgress, setZipProgress] = useState<{ pct: number; stage: string }>({ pct: 0, stage: '' });
  const [zipReadyToAudit, setZipReadyToAudit] = useState(false);
  const [publicGithubUrl, setPublicGithubUrl] = useState(project.repoUrl || '');
  const [privateGithubUrl, setPrivateGithubUrl] = useState('');
  const [activeGithubMode, setActiveGithubMode] = useState<'public' | 'private' | null>(null);
  const [githubLoading, setGithubLoading] = useState(false);
  const [githubProgress, setGithubProgress] = useState<{ pct: number; stage: string }>({ pct: 0, stage: '' });
  const [githubReadyToAudit, setGithubReadyToAudit] = useState(false);
  const [githubAuth, setGithubAuth] = useState<{
    checked: boolean;
    connected: boolean;
    login: string | null;
    configured: boolean;
  }>({ checked: false, connected: false, login: null, configured: Boolean(health?.githubOAuthConfigured) });
  const [githubConnecting, setGithubConnecting] = useState(false);
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPollRef = useRef<number | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [fileSearch, setFileSearch] = useState('');
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const stopOAuthPolling = () => {
    if (oauthPollRef.current !== null) {
      window.clearInterval(oauthPollRef.current);
      oauthPollRef.current = null;
    }
  };

  const refreshGitHubAuth = async () => {
    try {
      const res = await fetch('/api/auth/status', { credentials: 'include' });
      if (!res.ok) return;
      const data = (await res.json()) as { connected: boolean; login: string | null; configured: boolean };
      setGithubAuth({
        checked: true,
        connected: Boolean(data.connected),
        login: data.login || null,
        configured: Boolean(data.configured),
      });
    } catch {
      setGithubAuth((prev) => ({ ...prev, checked: true }));
    }
  };

  useEffect(() => {
    void refreshGitHubAuth();
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!oauthPopupRef.current || event.source !== oauthPopupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopOAuthPolling();
        oauthPopupRef.current = null;
        setGithubConnecting(false);
        setSourceError('');
        void refreshGitHubAuth();
        onNotify('GitHub connected. You can now import private repositories.', 'success');
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopOAuthPolling();
        oauthPopupRef.current = null;
        setGithubConnecting(false);
        setSourceError(event.data?.error || 'GitHub connection failed.');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopOAuthPolling();
    };
  }, []);

  useEffect(() => {
    setZipReadyToAudit(false);
    setGithubReadyToAudit(false);
    setActiveGithubMode(null);
    setZipProgress({ pct: 0, stage: '' });
    setGithubProgress({ pct: 0, stage: '' });
    setPublicGithubUrl(project.repoUrl || '');
    setPrivateGithubUrl('');
    setSourceError('');
  }, [project.id]);

  // Finding filters
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [findingSearch, setFindingSearch] = useState('');
  const [selectedFindingIds, setSelectedFindingIds] = useState<string[]>([]);
  const [activeFinding, setActiveFinding] = useState<FindingRecord | null>(null);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideStatus, setOverrideStatus] = useState<VerificationStatus>('Intentionally overridden');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiOutputModal, setAiOutputModal] = useState<{ title: string; content: string } | null>(null);

  // Comparison state
  const [compareBaseId, setCompareBaseId] = useState<string>('');
  const [compareTargetId, setCompareTargetId] = useState<string>('');
  const [compareResult, setCompareResult] = useState<{
    base: AuditRecord;
    target: AuditRecord;
    resolved: FindingRecord[];
    introduced: FindingRecord[];
  } | null>(null);
  const [comparing, setComparing] = useState(false);

  // Playwright script state
  const [stagingUrl, setStagingUrl] = useState('http://localhost:3000');
  const [pwScript, setPwScript] = useState('');
  const [pwFilename, setPwFilename] = useState('');

  const selectedAudit = audits.find((a) => a.id === selectedAuditId) || audits[0] || null;
  const activeFile = files.find((f) => f.id === selectedFileId) || files[0] || null;

  const categories = useMemo(() => {
    const set = new Set(findings.map((f) => f.category));
    return ['ALL', ...Array.from(set).sort()];
  }, [findings]);

  const filteredFindings = useMemo(() => {
    const q = findingSearch.trim().toLowerCase();
    return findings.filter((f) => {
      if (categoryFilter !== 'ALL' && f.category !== categoryFilter) return false;
      if (severityFilter !== 'ALL' && f.severity !== severityFilter) return false;
      if (statusFilter !== 'ALL' && f.verificationStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        f.ruleTitle.toLowerCase().includes(q) ||
        f.description.toLowerCase().includes(q) ||
        f.findingCode.toLowerCase().includes(q) ||
        f.evidenceFile.toLowerCase().includes(q)
      );
    });
  }, [findings, categoryFilter, severityFilter, statusFilter, findingSearch]);

  const filteredFiles = useMemo(() => {
    const q = fileSearch.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, fileSearch]);

  const handleConnectGitHub = async () => {
    setSourceError('');
    setGithubConnecting(true);
    try {
      const res = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        throw new Error(data.error || 'Could not start GitHub sign-in.');
      }
      const popup = window.open(data.url, 'oauth_popup', 'width=600,height=700');
      if (!popup) {
        setGithubConnecting(false);
        setSourceError('Please allow popups for this site to connect your GitHub account.');
        return;
      }
      oauthPopupRef.current = popup;
      stopOAuthPolling();
      oauthPollRef.current = window.setInterval(() => {
        if (!popup.closed) return;
        stopOAuthPolling();
        oauthPopupRef.current = null;
        setGithubConnecting(false);
        void refreshGitHubAuth();
      }, 500);
    } catch (err) {
      setGithubConnecting(false);
      setSourceError(err instanceof Error ? err.message : 'GitHub connection failed.');
    }
  };

  const handleDisconnectGitHub = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      setGithubAuth((prev) => ({ ...prev, connected: false, login: null }));
      onNotify('Disconnected GitHub account.', 'neutral');
    } catch {
      setSourceError('Could not disconnect GitHub account.');
    }
  };

  const handleZipChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSourceError('');
    setZipReadyToAudit(false);
    setGithubReadyToAudit(false);
    setZipLoading(true);
    setZipProgress({ pct: 5, stage: 'Reading ZIP' });
    try {
      const data = await extractZipFileFast(file, (pct, stage) => {
        setZipProgress({ pct, stage });
      });
      await onIngestFiles('zip', data.files, undefined, (pct, stage) => {
        setZipProgress({ pct, stage });
      });
      setZipProgress({ pct: 100, stage: 'Ready' });
      setZipReadyToAudit(true);
      onNotify(`Imported ${data.files.length} source files from ZIP (${data.skippedCount} skipped).`, 'success');
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Unable to process ZIP file.');
      setZipProgress({ pct: 0, stage: '' });
    } finally {
      setZipLoading(false);
      if (zipInputRef.current) zipInputRef.current.value = '';
    }
  };

  const handleGithubImport = async (e: React.FormEvent, mode: 'public' | 'private') => {
    e.preventDefault();
    const targetUrl = (mode === 'private' ? privateGithubUrl : publicGithubUrl).trim();
    if (!targetUrl) return;
    if (mode === 'private' && !githubAuth.connected) {
      setSourceError('Complete Step 1 (Connect GitHub) in the Private GitHub Repo section before importing.');
      return;
    }
    setSourceError('');
    setGithubReadyToAudit(false);
    setZipReadyToAudit(false);
    setActiveGithubMode(mode);
    setGithubLoading(true);
    setGithubProgress({ pct: 15, stage: 'Fetching repo' });
    try {
      const res = await fetch('/api/github/fetch', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ repoUrl: targetUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'GitHub import failed.');
      setGithubProgress({ pct: 52, stage: 'Saving files' });
      await onIngestFiles('github', data.files, data.repoCanonical, (pct, stage) => {
        setGithubProgress({ pct, stage });
      });
      setGithubProgress({ pct: 100, stage: 'Ready' });
      setGithubReadyToAudit(true);
      onNotify(
        `Imported ${data.files.length} files from ${mode === 'private' || data.authenticated ? 'private/authenticated' : 'public'} GitHub repo.`,
        'success',
      );
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'GitHub import failed.');
      setGithubProgress({ pct: 0, stage: '' });
      setActiveGithubMode(null);
    } finally {
      setGithubLoading(false);
    }
  };

  const handleLoadSample = async () => {
    setSourceError('');
    setZipReadyToAudit(false);
    setZipLoading(true);
    setZipProgress({ pct: 40, stage: 'Loading sample' });
    try {
      await onIngestFiles('sample', SAMPLE_PROJECT_FILES, undefined, (pct, stage) => {
        setZipProgress({ pct, stage });
      });
      setZipProgress({ pct: 100, stage: 'Ready' });
      setZipReadyToAudit(true);
      onNotify(`Loaded ${SAMPLE_PROJECT_FILES.length} sample source files.`, 'success');
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Failed to load sample files.');
      setZipProgress({ pct: 0, stage: '' });
    } finally {
      setZipLoading(false);
    }
  };

  const handleTriggerAudit = async () => {
    if (files.length === 0) {
      setActiveTab('source');
      onNotify('Upload source files before running an audit.', 'error');
      return;
    }
    setAuditRunning(true);
    try {
      const label = auditLabel.trim() || `Audit #${audits.length + 1}`;
      await onRunAudit(label);
      setAuditLabel('');
      setZipReadyToAudit(false);
      setGithubReadyToAudit(false);
      setActiveTab('audits');
    } finally {
      setAuditRunning(false);
    }
  };

  const handleToggleBible = async (bibleId: string) => {
    const next = project.assignedBibleIds.includes(bibleId)
      ? project.assignedBibleIds.filter((id) => id !== bibleId)
      : [...project.assignedBibleIds, bibleId].slice(0, 12);
    await onAssignBibles(next);
  };

  const handleToggleFindingSelect = (id: string) => {
    setSelectedFindingIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const buildLocalInstructions = (subset: FindingRecord[]) => {
    const lines = [
      `# DesignUnicorn Improvement Instructions: ${project.name}`,
      project.intendedDirection ? `Intended direction: ${project.intendedDirection}` : '',
      '',
      'Apply only the minimal changes required for the selected findings below:',
      '',
      ...subset.map((f, i) => [
        `## ${i + 1}. [${f.findingCode}] ${f.ruleTitle} (${f.severity.toUpperCase()} · ${f.classification} · ${f.confidence || 'needs review'})`,
        `- File: \`${f.evidenceFile || 'Global'}\``,
        `- Line: ${f.evidenceLine || 0}`,
        `- Reason: ${f.description}`,
        `- Observed: ${f.observedResult}`,
        `- Expected: ${f.expectedResult}`,
        `- Recommended fix: ${f.recommendedCorrection}`,
        `- What must not break: ${f.mustNotBreak || 'Preserve existing functionality, event handlers, routing, and layout structure outside this change.'}`,
        f.evidenceExcerpt ? `- Evidence excerpt:\n\`\`\`\n${f.evidenceExcerpt}\n\`\`\`` : '',
        '',
      ].filter(Boolean).join('\n')),
    ].filter((l) => l !== null);
    return lines.join('\n');
  };

  const handleCopyDeterministicInstructions = async () => {
    const subset = findings.filter((f) => selectedFindingIds.includes(f.id));
    if (subset.length === 0) return;
    const text = buildLocalInstructions(subset);
    await navigator.clipboard.writeText(text);
    onNotify(`Copied instructions for ${subset.length} finding(s).`, 'success');
  };

  const handleAiBulkInstructions = async () => {
    const subset = findings.filter((f) => selectedFindingIds.includes(f.id)).slice(0, 10);
    if (subset.length === 0) return;
    setAiBusy(true);
    try {
      const ctx = [
        `Project: ${project.name} (${project.framework})`,
        `Intended direction: ${project.intendedDirection || 'Not specified'}`,
        'Selected findings (include File, Line, Reason, and What must not break for every finding):',
        ...subset.map(
          (f) =>
            `- [${f.findingCode}] ${f.ruleTitle} | severity=${f.severity} | confidence=${f.confidence || 'needs review'} | class=${f.classification}\n  File: ${f.evidenceFile || 'Global'}\n  Line: ${f.evidenceLine || 0}\n  Reason: ${f.description}\n  Observed: ${f.observedResult}\n  Expected: ${f.expectedResult}\n  What must not break: ${f.mustNotBreak || 'Preserve existing functionality, event handlers, routing, and layout structure.'}\n  Excerpt: ${f.evidenceExcerpt}`,
        ),
      ].join('\n');
      const output = await onRunAiAction(
        'generate-instructions',
        `Improvement plan (${subset.length} findings)`,
        'instruction',
        subset.map((f) => f.id),
        ctx,
        subset[0]?.evidenceFile,
      );
      setAiOutputModal({ title: 'Generated Improvement Instructions', content: output });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI instruction generation failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleSingleAiAction = async (
    op: 'evaluate-hierarchy' | 'propose-alternatives' | 'generate-instructions',
    finding: FindingRecord,
  ) => {
    setAiBusy(true);
    try {
      const kind = op === 'propose-alternatives' ? 'alternative' : 'instruction';
      const title =
        op === 'propose-alternatives'
          ? `Alternatives: ${finding.ruleTitle}`
          : op === 'evaluate-hierarchy'
            ? `Review: ${finding.ruleTitle}`
            : `Fix: ${finding.ruleTitle}`;
      const ctx = [
        `Project: ${project.name} (${project.framework})`,
        `Intended direction: ${project.intendedDirection || 'Not specified'}`,
        `Finding: [${finding.findingCode}] ${finding.ruleTitle} (${finding.category}, severity=${finding.severity}, confidence=${finding.confidence || 'needs review'}, ${finding.classification})`,
        `File: ${finding.evidenceFile || 'Global'}`,
        `Line: ${finding.evidenceLine || 0}`,
        `Reason: ${finding.description}`,
        `Observed: ${finding.observedResult}`,
        `Expected: ${finding.expectedResult}`,
        `What must not break: ${finding.mustNotBreak || 'Preserve existing functionality, event handlers, routing, and layout structure.'}`,
        `Excerpt:\n${finding.evidenceExcerpt}`,
      ].join('\n');
      const output = await onRunAiAction(op, title, kind, [finding.id], ctx, finding.evidenceFile);
      setAiOutputModal({ title, content: output });
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI request failed.', 'error');
    } finally {
      setAiBusy(false);
    }
  };

  const handleCompare = async () => {
    if (!compareBaseId || !compareTargetId || compareBaseId === compareTargetId) return;
    const base = audits.find((a) => a.id === compareBaseId);
    const target = audits.find((a) => a.id === compareTargetId);
    if (!base || !target) return;
    setComparing(true);
    try {
      const [baseFindings, targetFindings] = await Promise.all([
        onLoadFindingsForAudit(base.id),
        onLoadFindingsForAudit(target.id),
      ]);
      const baseKey = (f: FindingRecord) => `${f.ruleTitle}::${f.evidenceFile}`;
      const baseFailed = new Map(baseFindings.filter((f) => f.verificationStatus === 'Failed').map((f) => [baseKey(f), f]));
      const targetFailed = new Map(targetFindings.filter((f) => f.verificationStatus === 'Failed').map((f) => [baseKey(f), f]));

      const resolved: FindingRecord[] = [];
      for (const [k, f] of baseFailed.entries()) {
        if (!targetFailed.has(k)) resolved.push(f);
      }
      const introduced: FindingRecord[] = [];
      for (const [k, f] of targetFailed.entries()) {
        if (!baseFailed.has(k)) introduced.push(f);
      }
      setCompareResult({ base, target, resolved, introduced });
    } finally {
      setComparing(false);
    }
  };

  const handleGeneratePlaywrightScript = async () => {
    try {
      const res = await fetch('/api/playwright/script', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUrl: stagingUrl.trim(),
          projectName: project.name,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not generate script.');
      setPwScript(data.script);
      setPwFilename(data.filename);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Script generation failed.', 'error');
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

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Button variant="subtle" size="sm" icon="arrow-left" onClick={onBack}>
            Projects
          </Button>
          <div className="min-w-0">
            <h1 className="font-display text-[24px] font-semibold tracking-tight truncate">{project.name}</h1>
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
              <span className="capitalize">{project.framework}</span>
              <span aria-hidden="true">·</span>
              <span>{files.length} files</span>
              <span aria-hidden="true">·</span>
              <span>{project.assignedBibleIds.length} bibles</span>
              <span aria-hidden="true">·</span>
              <span>{audits.length} audits</span>
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Input
            aria-label="Audit run label"
            placeholder="Run label (optional)"
            value={auditLabel}
            onChange={(e) => setAuditLabel(e.target.value)}
            className="hidden sm:block w-48"
          />
          <Button
            variant="primary"
            icon="player-play"
            loading={auditRunning}
            onClick={handleTriggerAudit}
          >
            Run Audit
          </Button>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="audits">Audits &amp; Findings</TabsTrigger>
          <TabsTrigger value="source">Source ({files.length})</TabsTrigger>
          <TabsTrigger value="standards">Standards ({project.assignedBibleIds.length})</TabsTrigger>
          <TabsTrigger value="improvements">Improvements ({improvements.length})</TabsTrigger>
          <TabsTrigger value="compare">Compare</TabsTrigger>
          <TabsTrigger value="visual">Visual Checks</TabsTrigger>
        </TabsList>

        {/* TAB 1: AUDITS & FINDINGS */}
        <TabsContent value="audits" className="mt-5 flex flex-col gap-5">
          {loadingDetails ? (
            <SkeletonRows count={5} />
          ) : !selectedAudit ? (
            <EmptyState
              title={files.length === 0 ? 'Upload source files to begin auditing' : 'Ready to run your first deterministic audit'}
              icon={files.length === 0 ? 'file-upload' : 'checklist'}
              actionLabel={files.length === 0 ? 'Go to Source' : 'Run Deterministic Audit'}
              onAction={() => (files.length === 0 ? setActiveTab('source') : void handleTriggerAudit())}
            />
          ) : (
            <>
              {/* Audit Summary Strip */}
              <div className="grid grid-cols-1 gap-4 rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 lg:grid-cols-12 lg:items-center">
                <div className="lg:col-span-4 flex flex-col gap-2">
                  <Select
                    ariaLabel="Select audit run"
                    value={selectedAudit.id}
                    onValueChange={(id) => {
                      setSelectedFindingIds([]);
                      void onSelectAudit(id);
                    }}
                    options={audits.map((a) => ({
                      value: a.id,
                      label: `${a.label} (${a.failedCount} failed)`,
                    }))}
                    className="w-full"
                  />
                  <div className="text-[12px] text-[var(--text-muted)]">
                    {selectedAudit.mode} · {selectedAudit.aiTokensUsed} AI tokens used
                  </div>
                </div>
                <div className="lg:col-span-5 grid grid-cols-4 gap-3 text-center">
                  <div>
                    <div className="font-display text-[22px] font-semibold tabular-nums text-[var(--status-pass)]">
                      {selectedAudit.passedCount}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">Passed</div>
                  </div>
                  <div>
                    <div className="font-display text-[22px] font-semibold tabular-nums text-[var(--status-fail)]">
                      {selectedAudit.failedCount}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">Failed</div>
                  </div>
                  <div>
                    <div className="font-display text-[22px] font-semibold tabular-nums text-[var(--status-warn)]">
                      {selectedAudit.needsReviewCount}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">Review</div>
                  </div>
                  <div>
                    <div className="font-display text-[22px] font-semibold tabular-nums text-[var(--status-neutral)]">
                      {selectedAudit.unableToVerifyCount}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">Unverified</div>
                  </div>
                </div>
                <div className="lg:col-span-3 flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-[var(--text-muted)]">Compliance</span>
                    <span className="font-mono-code font-medium">
                      {selectedAudit.compliancePct != null ? `${selectedAudit.compliancePct}%` : '—'}
                    </span>
                  </div>
                  {selectedAudit.compliancePct != null ? (
                    <ProgressBar value={selectedAudit.compliancePct} label="Audit deterministic compliance" />
                  ) : null}
                </div>
              </div>

              <p className="text-[12px] text-[var(--text-muted)]">{selectedAudit.scoreFormula}</p>

              {/* Filters & Bulk Actions */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    ariaLabel="Filter category"
                    value={categoryFilter}
                    onValueChange={setCategoryFilter}
                    options={categories.map((c) => ({ value: c, label: c === 'ALL' ? 'All categories' : c }))}
                  />
                  <Select
                    ariaLabel="Filter severity"
                    value={severityFilter}
                    onValueChange={setSeverityFilter}
                    options={[
                      { value: 'ALL', label: 'All severities' },
                      { value: 'critical', label: 'Critical' },
                      { value: 'high', label: 'High' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'low', label: 'Low' },
                    ]}
                  />
                  <Select
                    ariaLabel="Filter status"
                    value={statusFilter}
                    onValueChange={setStatusFilter}
                    options={[
                      { value: 'ALL', label: 'All statuses' },
                      ...STATUS_OPTIONS.map((s) => ({ value: s, label: s })),
                    ]}
                  />
                </div>
                <div className="relative w-full sm:w-64">
                  <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <Input
                    aria-label="Search findings"
                    placeholder="Search findings"
                    value={findingSearch}
                    onChange={(e) => setFindingSearch(e.target.value)}
                    className="pl-9"
                  />
                </div>
              </div>

              {selectedFindingIds.length > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[var(--radius-md)] bg-[var(--accent-soft)] px-4 py-2.5 text-[13px]">
                  <span className="font-medium text-[var(--accent-text)] tabular-nums">
                    {selectedFindingIds.length} finding(s) selected
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="secondary" size="sm" icon="copy" onClick={() => void handleCopyDeterministicInstructions()}>
                      Copy Agent Instructions
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      icon="cpu"
                      loading={aiBusy}
                      disabled={!aiConfigured || !aiEnabled}
                      onClick={() => void handleAiBulkInstructions()}
                    >
                      AI Plan
                    </Button>
                    <Button variant="subtle" size="sm" onClick={() => setSelectedFindingIds([])}>
                      Clear
                    </Button>
                  </div>
                </div>
              ) : null}

              {/* Findings Table */}
              <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                    <tr>
                      <th className="w-10 px-4 py-3">
                        <span className="sr-only">Select</span>
                      </th>
                      <th className="px-3 py-3 font-medium">ID</th>
                      <th className="px-3 py-3 font-medium">Finding</th>
                      <th className="px-3 py-3 font-medium">Category</th>
                      <th className="px-3 py-3 font-medium">Severity</th>
                      <th className="px-3 py-3 font-medium">Confidence</th>
                      <th className="px-3 py-3 font-medium">Class</th>
                      <th className="px-3 py-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--divider)]">
                    {filteredFindings.map((finding) => {
                      const checked = selectedFindingIds.includes(finding.id);
                      return (
                        <tr
                          key={finding.id}
                          onClick={() => {
                            setActiveFinding(finding);
                            setOverrideStatus(finding.verificationStatus);
                            setOverrideReason(finding.overrideReason || '');
                          }}
                          className="hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                        >
                          <td className="p-0" onClick={(e) => e.stopPropagation()}>
                            <label className="flex h-11 w-11 cursor-pointer items-center justify-center">
                              <input
                                type="checkbox"
                                aria-label={`Select ${finding.findingCode}`}
                                checked={checked}
                                onChange={() => handleToggleFindingSelect(finding.id)}
                                className="h-4 w-4 accent-[var(--accent)]"
                              />
                            </label>
                          </td>
                          <td className="px-3 py-3 font-mono-code text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                            {finding.findingCode}
                          </td>
                          <td className="px-3 py-3">
                            <div className="font-medium text-[var(--text-primary)]">{finding.ruleTitle}</div>
                            {finding.evidenceFile ? (
                              <div className="font-mono-code text-[12px] text-[var(--text-muted)]">
                                {finding.evidenceFile}:{finding.evidenceLine}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3 py-3 text-[var(--text-secondary)] whitespace-nowrap">{finding.category}</td>
                          <td className="px-3 py-3 capitalize"><StatusText status={finding.severity} /></td>
                          <td className="px-3 py-3 text-[12px] text-[var(--text-secondary)] whitespace-nowrap capitalize">
                            {finding.confidence || 'needs review'}
                          </td>
                          <td className="px-3 py-3 text-[12px] text-[var(--text-secondary)] whitespace-nowrap">{finding.classification}</td>
                          <td className="px-3 py-3"><StatusText status={finding.verificationStatus} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </TabsContent>

        {/* TAB 2: SOURCE CODE */}
        <TabsContent value="source" className="mt-5 flex flex-col gap-5">
          <div className="flex flex-col gap-4">
            <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-3">
              <h2 className="font-display text-[16px] font-semibold">Upload ZIP Archive</h2>
              <input
                ref={zipInputRef}
                type="file"
                accept=".zip"
                onChange={handleZipChange}
                className="hidden"
              />
              <div className="flex flex-wrap items-center gap-2">
                {zipLoading ? (
                  <div
                    role="progressbar"
                    aria-valuenow={zipProgress.pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={zipProgress.stage || 'Uploading ZIP'}
                    className="relative h-11 min-w-[208px] overflow-hidden rounded-[var(--radius-md)] bg-[var(--surface-subtle)] select-none"
                  >
                    <div
                      className="absolute inset-0 bg-[var(--accent)] transition-transform duration-150 ease-out origin-left"
                      style={{ transform: `scaleX(${Math.max(0.03, Math.min(1, zipProgress.pct / 100))})` }}
                    />
                    <div className="relative z-10 flex h-full items-center justify-center px-4 text-[14px] font-medium tabular-nums text-[var(--text-primary)]">
                      {zipProgress.stage || 'Processing'} · {zipProgress.pct}%
                    </div>
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-4 text-[14px] font-medium tabular-nums text-white"
                      style={{
                        clipPath: `inset(0 ${Math.max(0, 100 - Math.max(3, zipProgress.pct))}% 0 0)`,
                      }}
                    >
                      {zipProgress.stage || 'Processing'} · {zipProgress.pct}%
                    </div>
                  </div>
                ) : zipReadyToAudit ? (
                  <>
                    <Button
                      variant="primary"
                      icon="player-play"
                      loading={auditRunning}
                      onClick={() => void handleTriggerAudit()}
                    >
                      Run Audit
                    </Button>
                    <Button variant="secondary" icon="file-upload" onClick={() => zipInputRef.current?.click()}>
                      Replace .zip
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="primary" icon="file-upload" onClick={() => zipInputRef.current?.click()}>
                      Select .zip file
                    </Button>
                    <Button variant="secondary" onClick={() => void handleLoadSample()}>
                      Load sample React app
                    </Button>
                  </>
                )}
              </div>
              <p className="text-[12px] text-[var(--text-muted)]">
                Filtered directly in your browser. Skips node_modules, dist, .git, and binaries before saving (max 120 source files).
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <form
                onSubmit={(e) => void handleGithubImport(e, 'public')}
                className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-3"
              >
                <h2 className="font-display text-[16px] font-semibold">Public GitHub Repo</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="Public GitHub repository URL"
                    placeholder="https://github.com/owner/public-repo"
                    value={publicGithubUrl}
                    onChange={(e) => {
                      setPublicGithubUrl(e.target.value);
                      if (githubReadyToAudit && activeGithubMode === 'public') setGithubReadyToAudit(false);
                    }}
                    className="flex-1 min-w-[200px]"
                  />
                  {githubLoading && activeGithubMode === 'public' ? (
                    <div
                      role="progressbar"
                      aria-valuenow={githubProgress.pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={githubProgress.stage || 'Fetching repository'}
                      className="relative h-11 min-w-[168px] overflow-hidden rounded-[var(--radius-md)] bg-[var(--surface-subtle)] select-none"
                    >
                      <div
                        className="absolute inset-0 bg-[var(--accent)] transition-transform duration-150 ease-out origin-left"
                        style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, githubProgress.pct / 100))})` }}
                      />
                      <div className="relative z-10 flex h-full items-center justify-center px-3 text-[14px] font-medium tabular-nums text-[var(--text-primary)]">
                        {githubProgress.stage || 'Fetching'} · {githubProgress.pct}%
                      </div>
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-3 text-[14px] font-medium tabular-nums text-white"
                        style={{
                          clipPath: `inset(0 ${Math.max(0, 100 - Math.max(5, githubProgress.pct))}% 0 0)`,
                        }}
                      >
                        {githubProgress.stage || 'Fetching'} · {githubProgress.pct}%
                      </div>
                    </div>
                  ) : githubReadyToAudit && activeGithubMode === 'public' ? (
                    <Button
                      variant="primary"
                      icon="player-play"
                      loading={auditRunning}
                      onClick={() => void handleTriggerAudit()}
                    >
                      Run Audit
                    </Button>
                  ) : (
                    <Button variant="secondary" icon="brand-github" type="submit" disabled={githubLoading}>
                      Fetch Public Repo
                    </Button>
                  )}
                </div>
                <p className="text-[12px] text-[var(--text-muted)]">
                  No GitHub sign-in needed. Imports up to 120 UI source files read-only.
                </p>
              </form>

              <form
                onSubmit={(e) => void handleGithubImport(e, 'private')}
                className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-4"
              >
                <h2 className="font-display text-[16px] font-semibold">Private GitHub Repo</h2>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[14px] font-medium text-[var(--text-primary)]">
                    1. Connect GitHub
                  </span>
                  {githubAuth.connected ? (
                    <div className="flex items-center gap-2 text-[13px]">
                      <span className="text-[var(--status-pass)] font-medium">
                        {githubAuth.login ? `Connected as @${githubAuth.login}` : 'Connected'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleDisconnectGitHub()}
                        className="h-11 px-2 text-[13px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        Disconnect
                      </button>
                    </div>
                  ) : (
                    <Button
                      variant="primary"
                      icon="brand-github"
                      loading={githubConnecting}
                      disabled={githubAuth.checked && !githubAuth.configured}
                      onClick={() => void handleConnectGitHub()}
                    >
                      Connect GitHub
                    </Button>
                  )}
                </div>

                {githubAuth.checked && !githubAuth.configured ? (
                  <p className="text-[12px] text-[var(--status-fail)]">
                    GitHub OAuth is not configured on this server. Add GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET in Settings &gt; Secrets to enable private repos.
                  </p>
                ) : null}

                <div className="border-t border-[var(--divider)] pt-4 flex flex-col gap-2">
                  <span className="text-[14px] font-medium text-[var(--text-primary)]">
                    2. Import private repository
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      aria-label="Private GitHub repository URL"
                      placeholder="https://github.com/owner/private-repo"
                      value={privateGithubUrl}
                      disabled={!githubAuth.connected}
                      onChange={(e) => {
                        setPrivateGithubUrl(e.target.value);
                        if (githubReadyToAudit && activeGithubMode === 'private') setGithubReadyToAudit(false);
                      }}
                      className="flex-1 min-w-[200px]"
                    />
                    {githubLoading && activeGithubMode === 'private' ? (
                      <div
                        role="progressbar"
                        aria-valuenow={githubProgress.pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label={githubProgress.stage || 'Fetching repository'}
                        className="relative h-11 min-w-[168px] overflow-hidden rounded-[var(--radius-md)] bg-[var(--surface-subtle)] select-none"
                      >
                        <div
                          className="absolute inset-0 bg-[var(--accent)] transition-transform duration-150 ease-out origin-left"
                          style={{ transform: `scaleX(${Math.max(0.05, Math.min(1, githubProgress.pct / 100))})` }}
                        />
                        <div className="relative z-10 flex h-full items-center justify-center px-3 text-[14px] font-medium tabular-nums text-[var(--text-primary)]">
                          {githubProgress.stage || 'Fetching'} · {githubProgress.pct}%
                        </div>
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-3 text-[14px] font-medium tabular-nums text-white"
                          style={{
                            clipPath: `inset(0 ${Math.max(0, 100 - Math.max(5, githubProgress.pct))}% 0 0)`,
                          }}
                        >
                          {githubProgress.stage || 'Fetching'} · {githubProgress.pct}%
                        </div>
                      </div>
                    ) : githubReadyToAudit && activeGithubMode === 'private' ? (
                      <Button
                        variant="primary"
                        icon="player-play"
                        loading={auditRunning}
                        onClick={() => void handleTriggerAudit()}
                      >
                        Run Audit
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        icon="brand-github"
                        type="submit"
                        disabled={!githubAuth.connected || githubLoading}
                      >
                        Fetch Private Repo
                      </Button>
                    )}
                  </div>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    {githubAuth.connected
                      ? 'Read-only access. Imports up to 120 UI source files.'
                      : 'Connect your GitHub account in step 1 first to unlock private repo import.'}
                  </p>
                </div>
              </form>
            </div>
          </div>

          {sourceError ? (
            <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-3 text-[13px] text-[var(--status-fail)]">
              {sourceError}
            </div>
          ) : null}

          {files.length === 0 ? (
            <EmptyState title="No source files imported yet" icon="file-code" />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="lg:col-span-4 rounded-[var(--radius-lg)] bg-[var(--surface)] p-3 flex flex-col gap-2">
                <Input
                  aria-label="Filter files"
                  placeholder="Filter files"
                  value={fileSearch}
                  onChange={(e) => setFileSearch(e.target.value)}
                />
                <div className="max-h-[460px] overflow-y-auto flex flex-col gap-1">
                  {filteredFiles.map((file) => {
                    const selected = activeFile?.id === file.id;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => setSelectedFileId(file.id)}
                        className={`flex min-h-11 items-center justify-between gap-2 rounded-[var(--radius-sm)] px-3 py-2 text-left text-[13px] cursor-pointer ${
                          selected
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]'
                        }`}
                      >
                        <span className="truncate font-mono-code">{file.path}</span>
                        <span className="shrink-0 tabular-nums text-[var(--text-muted)]">{formatBytes(file.size)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-8 rounded-[var(--radius-lg)] bg-[var(--surface)] p-4 overflow-hidden">
                {activeFile ? (
                  <>
                    <div className="mb-3 flex items-center justify-between gap-2 text-[12px] text-[var(--text-muted)]">
                      <span className="font-mono-code text-[var(--text-primary)]">{activeFile.path}</span>
                      <span className="tabular-nums">{activeFile.lineCount} lines · {formatBytes(activeFile.size)}</span>
                    </div>
                    <pre className="max-h-[460px] overflow-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-mono-code text-[12px] leading-relaxed text-[var(--text-primary)]">
                      {activeFile.content.split('\n').map((line, idx) => (
                        <div key={idx} className="flex gap-4">
                          <span className="w-8 shrink-0 select-none text-right text-[var(--text-muted)]">
                            {idx + 1}
                          </span>
                          <span className="whitespace-pre">{line}</span>
                        </div>
                      ))}
                    </pre>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </TabsContent>

        {/* TAB 3: STANDARDS */}
        <TabsContent value="standards" className="mt-5 flex flex-col gap-4">
          {bibles.length === 0 ? (
            <EmptyState title="No Design Bibles available yet" icon="book-2" />
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {bibles.map((bible) => {
                const assigned = project.assignedBibleIds.includes(bible.id);
                return (
                  <div
                    key={bible.id}
                    className="flex items-center justify-between gap-4 rounded-[var(--radius-lg)] bg-[var(--surface)] p-5"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)] truncate">{bible.name}</div>
                      <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
                        {bible.ruleCount} rules · {bible.conflictCount} conflicts
                      </div>
                    </div>
                    <Button
                      variant={assigned ? 'primary' : 'secondary'}
                      size="sm"
                      onClick={() => void handleToggleBible(bible.id)}
                    >
                      {assigned ? 'Assigned' : 'Assign'}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 4: IMPROVEMENTS & ALTERNATIVES */}
        <TabsContent value="improvements" className="mt-5 flex flex-col gap-4">
          {improvements.length === 0 ? (
            <EmptyState
              title="No improvement instructions or design alternatives saved yet"
              icon="arrows-split"
            />
          ) : (
            <div className="flex flex-col gap-4">
              {improvements.map((imp) => (
                <div key={imp.id} className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
                        {imp.title}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
                        <span className="capitalize">{imp.kind}</span>
                        <span aria-hidden="true">·</span>
                        <span>{imp.provider}</span>
                        <span aria-hidden="true">·</span>
                        <span>{imp.cached ? '0 tokens (cached)' : `${imp.tokensUsed} tokens`}</span>
                        <span aria-hidden="true">·</span>
                        <StatusText status={imp.approvalStatus} />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon="copy"
                        onClick={async () => {
                          await navigator.clipboard.writeText(imp.content);
                          onNotify('Copied to clipboard.', 'success');
                        }}
                      >
                        Copy
                      </Button>
                      <Button
                        variant="subtle"
                        size="sm"
                        onClick={() => void onUpdateImprovementStatus(imp.id, 'approved')}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="subtle"
                        size="sm"
                        onClick={() => void onUpdateImprovementStatus(imp.id, 'rejected')}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                  <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-body text-[13px] leading-relaxed text-[var(--text-secondary)]">
                    {imp.content}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </TabsContent>

        {/* TAB 5: COMPARE AUDITS */}
        <TabsContent value="compare" className="mt-5 flex flex-col gap-5">
          {audits.length < 2 ? (
            <EmptyState
              title="Run at least two audits to compare progress across iterations"
              icon="git-compare"
            />
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-3 rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                <Field label="Baseline Audit">
                  <Select
                    ariaLabel="Select baseline audit"
                    value={compareBaseId}
                    onValueChange={setCompareBaseId}
                    placeholder="Choose baseline"
                    options={audits.map((a) => ({ value: a.id, label: `${a.label} (${a.failedCount} failed)` }))}
                    className="w-60"
                  />
                </Field>
                <Field label="Target Audit">
                  <Select
                    ariaLabel="Select target audit"
                    value={compareTargetId}
                    onValueChange={setCompareTargetId}
                    placeholder="Choose target"
                    options={audits.map((a) => ({ value: a.id, label: `${a.label} (${a.failedCount} failed)` }))}
                    className="w-60"
                  />
                </Field>
                <Button
                  variant="primary"
                  icon="git-compare"
                  loading={comparing}
                  disabled={!compareBaseId || !compareTargetId || compareBaseId === compareTargetId}
                  onClick={() => void handleCompare()}
                >
                  Compare Runs
                </Button>
              </div>

              {compareResult ? (
                <div className="flex flex-col gap-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                      <div className="text-[12px] text-[var(--text-muted)]">Compliance Delta</div>
                      <div className="mt-1 font-display text-[26px] font-semibold tabular-nums">
                        {(compareResult.target.compliancePct ?? 0) - (compareResult.base.compliancePct ?? 0) >= 0 ? '+' : ''}
                        {(compareResult.target.compliancePct ?? 0) - (compareResult.base.compliancePct ?? 0)}%
                      </div>
                    </div>
                    <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                      <div className="text-[12px] text-[var(--text-muted)]">Resolved Failures</div>
                      <div className="mt-1 font-display text-[26px] font-semibold tabular-nums text-[var(--status-pass)]">
                        {compareResult.resolved.length}
                      </div>
                    </div>
                    <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                      <div className="text-[12px] text-[var(--text-muted)]">Newly Introduced</div>
                      <div className="mt-1 font-display text-[26px] font-semibold tabular-nums text-[var(--status-fail)]">
                        {compareResult.introduced.length}
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                    <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                      <h3 className="font-display text-[15px] font-semibold text-[var(--status-pass)]">Resolved</h3>
                      {compareResult.resolved.length === 0 ? (
                        <p className="mt-2 text-[13px] text-[var(--text-muted)]">None resolved between selected runs.</p>
                      ) : (
                        <ul className="mt-2 divide-y divide-[var(--divider)] text-[13px]">
                          {compareResult.resolved.map((f) => (
                            <li key={f.id} className="py-2">{f.ruleTitle}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                      <h3 className="font-display text-[15px] font-semibold text-[var(--status-fail)]">Introduced</h3>
                      {compareResult.introduced.length === 0 ? (
                        <p className="mt-2 text-[13px] text-[var(--text-muted)]">No new failures detected.</p>
                      ) : (
                        <ul className="mt-2 divide-y divide-[var(--divider)] text-[13px]">
                          {compareResult.introduced.map((f) => (
                            <li key={f.id} className="py-2">{f.ruleTitle}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </TabsContent>

        {/* TAB 6: VISUAL VERIFICATION & PLAYWRIGHT */}
        <TabsContent value="visual" className="mt-5 flex flex-col gap-5">
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-[16px] font-semibold">Playwright &amp; axe-core Runtime</h2>
              <StatusText status={health?.playwrightAvailable ? 'Available' : 'Unable to verify'} />
            </div>
            <p className="text-[13px] text-[var(--text-secondary)]">
              {health?.playwrightReason ||
                'Uploaded ZIP archives are evaluated statically and are never executed on the host. Visual issues are never marked Passed without a real browser render.'}
            </p>
          </div>

          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 flex flex-col gap-4">
            <h2 className="font-display text-[16px] font-semibold">Generate Isolated Browser Verification Script</h2>
            <div className="grid grid-cols-1 gap-3 border-y border-[var(--divider)] py-3 sm:grid-cols-3 text-[14px] text-[var(--text-secondary)] tabular-nums">
              <div className="flex items-center gap-2">
                <Icon name="device-mobile" size={16} />
                <span>Mobile · 390 × 844</span>
              </div>
              <div className="flex items-center gap-2">
                <Icon name="device-tablet" size={16} />
                <span>Tablet · 768 × 1024</span>
              </div>
              <div className="flex items-center gap-2">
                <Icon name="device-desktop" size={16} />
                <span>Desktop · 1440 × 900</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Staging target URL"
                placeholder="https://staging.example.com"
                value={stagingUrl}
                onChange={(e) => setStagingUrl(e.target.value)}
                className="flex-1 min-w-[220px]"
              />
              <Button variant="primary" icon="code" onClick={() => void handleGeneratePlaywrightScript()}>
                Generate Script
              </Button>
              {pwScript ? (
                <Button variant="secondary" icon="download" onClick={downloadScript}>
                  Download .mjs
                </Button>
              ) : null}
            </div>
            {pwScript ? (
              <pre className="max-h-80 overflow-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-mono-code text-[12px] text-[var(--text-secondary)]">
                {pwScript}
              </pre>
            ) : null}
          </div>
        </TabsContent>
      </Tabs>

      {/* Finding Inspector Dialog */}
      <Dialog
        open={Boolean(activeFinding)}
        onOpenChange={(o) => !o && setActiveFinding(null)}
        title={activeFinding ? `${activeFinding.findingCode} · ${activeFinding.ruleTitle}` : 'Finding'}
        widthClass="max-w-2xl"
      >
        {activeFinding ? (
          <div className="flex flex-col gap-5 text-[13px]">
            <div className="flex flex-wrap items-center gap-3">
              <StatusText status={activeFinding.verificationStatus} />
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="capitalize font-medium"><StatusText status={activeFinding.severity} /></span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-secondary)] capitalize">
                Confidence: {activeFinding.confidence || 'needs review'}
              </span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-secondary)]">{activeFinding.classification}</span>
              <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
              <span className="text-[var(--text-secondary)]">{activeFinding.category}</span>
            </div>

            <p className="text-[var(--text-primary)] leading-relaxed">{activeFinding.description}</p>

            <div className="grid grid-cols-1 gap-4 border-y border-[var(--divider)] py-4 sm:grid-cols-2">
              <div>
                <div className="text-[12px] font-medium text-[var(--text-muted)]">Expected Result</div>
                <div className="mt-1 text-[14px] text-[var(--text-primary)]">{activeFinding.expectedResult}</div>
              </div>
              <div>
                <div className="text-[12px] font-medium text-[var(--text-muted)]">Observed Result</div>
                <div className="mt-1 text-[14px] text-[var(--text-primary)]">{activeFinding.observedResult}</div>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-[12px] font-medium text-[var(--text-muted)]">
                Evidence {activeFinding.evidenceFile ? `· ${activeFinding.evidenceFile}:${activeFinding.evidenceLine}` : ''}
              </div>
              <pre className="overflow-x-auto rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-3 font-mono-code text-[12px] text-[var(--text-primary)] whitespace-pre-wrap">
                {activeFinding.evidenceExcerpt || 'No source line excerpt.'}
              </pre>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="text-[12px] font-medium text-[var(--text-muted)]">Recommended Correction</div>
              <p className="text-[var(--text-primary)]">{activeFinding.recommendedCorrection}</p>
            </div>

            {activeFinding.mustNotBreak ? (
              <div className="flex flex-col gap-1.5">
                <div className="text-[12px] font-medium text-[var(--text-muted)]">What Must Not Break</div>
                <p className="text-[var(--text-primary)]">{activeFinding.mustNotBreak}</p>
              </div>
            ) : null}

            {/* On-demand AI exploration */}
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button
                variant="secondary"
                size="sm"
                icon="arrows-split"
                loading={aiBusy}
                disabled={!aiConfigured || !aiEnabled}
                onClick={() => void handleSingleAiAction('propose-alternatives', activeFinding)}
              >
                Propose Alternatives
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="cpu"
                loading={aiBusy}
                disabled={!aiConfigured || !aiEnabled}
                onClick={() => void handleSingleAiAction('evaluate-hierarchy', activeFinding)}
              >
                AI Evaluate
              </Button>
              <Button
                variant="secondary"
                size="sm"
                icon="copy"
                onClick={async () => {
                  await navigator.clipboard.writeText(buildLocalInstructions([activeFinding]));
                  onNotify('Copied finding instructions.', 'success');
                }}
              >
                Copy Fix Prompt
              </Button>
            </div>

            {/* Status / Override Controls */}
            <div className="flex flex-col gap-3 border-t border-[var(--divider)] pt-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Verification Status">
                  <Select
                    ariaLabel="Update verification status"
                    value={overrideStatus}
                    onValueChange={(v) => setOverrideStatus(v as VerificationStatus)}
                    options={STATUS_OPTIONS.map((s) => ({ value: s, label: s }))}
                    className="w-full"
                  />
                </Field>
                <Field label="Override / Review Note">
                  <Input
                    placeholder="Reason for override"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                  />
                </Field>
              </div>
              <div className="flex justify-end">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={async () => {
                    await onUpdateFindingStatus(activeFinding.id, overrideStatus, overrideReason);
                    setActiveFinding({ ...activeFinding, verificationStatus: overrideStatus, overrideReason });
                  }}
                >
                  Save Status
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* AI Result Dialog */}
      <Dialog
        open={Boolean(aiOutputModal)}
        onOpenChange={(o) => !o && setAiOutputModal(null)}
        title={aiOutputModal?.title || 'AI Output'}
        widthClass="max-w-2xl"
      >
        {aiOutputModal ? (
          <div className="flex flex-col gap-4">
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-[var(--radius-md)] bg-[var(--surface-subtle)] p-4 font-body text-[13px] leading-relaxed text-[var(--text-primary)]">
              {aiOutputModal.content}
            </pre>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                icon="copy"
                onClick={async () => {
                  await navigator.clipboard.writeText(aiOutputModal.content);
                  onNotify('Copied AI output to clipboard.', 'success');
                }}
              >
                Copy
              </Button>
              <Button variant="primary" onClick={() => setAiOutputModal(null)}>
                Done
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
