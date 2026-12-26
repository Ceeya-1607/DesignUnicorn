import { Button, EmptyState, ProgressBar, SkeletonRows, StatusText } from '../components/ui';
import type { AuditRecord, DesignBibleRecord, ImprovementRecord, ProjectRecord } from '../lib/types';

function formatDate(ts?: { toDate?: () => Date }): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

interface DashboardViewProps {
  loading: boolean;
  projects: ProjectRecord[];
  bibles: DesignBibleRecord[];
  recentAudits: Array<{ audit: AuditRecord; projectName: string }>;
  recentImprovements: Array<{ improvement: ImprovementRecord; projectName: string }>;
  onOpenProject: (projectId: string) => void;
  onCreateProject: () => void;
  onNavigateBibles: () => void;
}

export function DashboardView({
  loading,
  projects,
  bibles,
  recentAudits,
  recentImprovements,
  onOpenProject,
  onCreateProject,
  onNavigateBibles,
}: DashboardViewProps) {
  const activeProjects = projects.filter((p) => p.status === 'active');
  const openFindings = activeProjects.reduce((sum, p) => sum + (p.openFindingsCount || 0), 0);
  const highPriority = activeProjects.reduce((sum, p) => sum + (p.highPriorityCount || 0), 0);
  const totalRules = bibles.reduce((sum, b) => sum + (b.ruleCount || 0), 0);

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 rounded-[var(--radius-lg)] bg-[var(--surface)]" />
          ))}
        </div>
        <SkeletonRows count={5} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Overview</h1>
        <div className="flex items-center gap-2">
          <Button variant="secondary" icon="book-2" onClick={onNavigateBibles}>
            Design Bibles
          </Button>
          <Button variant="primary" icon="folder-plus" onClick={onCreateProject}>
            New Project
          </Button>
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] font-medium text-[var(--text-muted)]">Active Projects</div>
          <div className="mt-2 font-display text-[30px] font-semibold tabular-nums text-[var(--text-primary)]">
            {activeProjects.length}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
            {projects.length - activeProjects.length} archived
          </div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] font-medium text-[var(--text-muted)]">Open Findings</div>
          <div className="mt-2 font-display text-[30px] font-semibold tabular-nums text-[var(--text-primary)]">
            {openFindings}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)]">Failed + Needs review</div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] font-medium text-[var(--text-muted)]">High Priority</div>
          <div className="mt-2 font-display text-[30px] font-semibold tabular-nums text-[var(--status-fail)]">
            {highPriority}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)]">Critical + High severity</div>
        </div>
        <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
          <div className="text-[12px] font-medium text-[var(--text-muted)]">Design Bible Rules</div>
          <div className="mt-2 font-display text-[30px] font-semibold tabular-nums text-[var(--text-primary)]">
            {totalRules}
          </div>
          <div className="mt-1 text-[12px] text-[var(--text-muted)] tabular-nums">
            {bibles.length} bible{bibles.length === 1 ? '' : 's'}
          </div>
        </div>
      </div>

      {/* Main Content Grid */}
      {projects.length === 0 ? (
        <EmptyState
          title="No projects yet"
          icon="folders"
          actionLabel="Create first project"
          onAction={onCreateProject}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* Recent Audits */}
          <section className="xl:col-span-7 flex flex-col gap-3">
            <h2 className="font-display text-[17px] font-semibold">Recent Audits</h2>
            {recentAudits.length === 0 ? (
              <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-8 text-[13px] text-[var(--text-muted)]">
                Run an audit inside any project to populate audit history.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-3 font-medium">Project</th>
                      <th className="px-4 py-3 font-medium">Run</th>
                      <th className="px-4 py-3 font-medium text-right">Passed</th>
                      <th className="px-4 py-3 font-medium text-right">Failed</th>
                      <th className="px-4 py-3 font-medium text-right">Compliance</th>
                      <th className="px-4 py-3 font-medium text-right">Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--divider)]">
                    {recentAudits.slice(0, 8).map(({ audit, projectName }) => (
                      <tr
                        key={audit.id}
                        onClick={() => onOpenProject(audit.projectId)}
                        className="h-11 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                      >
                        <td className="px-4 font-medium text-[var(--text-primary)] whitespace-nowrap">{projectName}</td>
                        <td className="px-4 text-[var(--text-secondary)] max-w-[180px] truncate">{audit.label}</td>
                        <td className="px-4 text-right font-mono-code text-[var(--status-pass)]">{audit.passedCount}</td>
                        <td className="px-4 text-right font-mono-code text-[var(--status-fail)]">{audit.failedCount}</td>
                        <td className="px-4 text-right font-mono-code text-[var(--text-primary)]">
                          {audit.compliancePct != null ? `${audit.compliancePct}%` : '—'}
                        </td>
                        <td className="px-4 text-right text-[var(--text-muted)] whitespace-nowrap tabular-nums">
                          {formatDate(audit.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Deterministic Compliance by Project */}
          <section className="xl:col-span-5 flex flex-col gap-3">
            <h2 className="font-display text-[17px] font-semibold">Deterministic Compliance</h2>
            <div className="flex flex-col gap-4 rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
              {activeProjects.slice(0, 6).map((p) => {
                const pct = p.compliancePct ?? null;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => onOpenProject(p.id)}
                    className="flex flex-col gap-2 text-left rounded-[var(--radius-md)] p-2 -mx-2 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-3 text-[13px]">
                      <span className="font-medium text-[var(--text-primary)] truncate">{p.name}</span>
                      <span className="font-mono-code text-[12px] text-[var(--text-secondary)] shrink-0">
                        {pct !== null ? `${pct}%` : 'Not audited'}
                      </span>
                    </div>
                    {pct !== null ? (
                      <ProgressBar value={pct} label={`${p.name} deterministic compliance`} />
                    ) : (
                      <div className="h-2 w-full rounded-[var(--radius-sm)] bg-[var(--surface-subtle)]" />
                    )}
                    <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)] tabular-nums">
                      <span>{p.fileCount} files</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.openFindingsCount} open</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.assignedBibleIds.length} bibles</span>
                    </div>
                  </button>
                );
              })}
              <p className="text-[12px] text-[var(--text-muted)] pt-2">
                Compliance = Passed ÷ (Passed + Failed) deterministic checks only. Visual checks excluded until rendered.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* Recent Improvements */}
      {recentImprovements.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="font-display text-[17px] font-semibold">Recent Improvements</h2>
          <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
            <table className="w-full text-left text-[13px]">
              <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Title</th>
                  <th className="px-4 py-3 font-medium">Project</th>
                  <th className="px-4 py-3 font-medium">Type</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Tokens</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {recentImprovements.slice(0, 6).map(({ improvement, projectName }) => (
                  <tr
                    key={improvement.id}
                    onClick={() => onOpenProject(improvement.projectId)}
                    className="h-11 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                  >
                    <td className="px-4 font-medium text-[var(--text-primary)]">{improvement.title}</td>
                    <td className="px-4 text-[var(--text-secondary)] whitespace-nowrap">{projectName}</td>
                    <td className="px-4 text-[var(--text-muted)] capitalize">{improvement.kind}</td>
                    <td className="px-4"><StatusText status={improvement.approvalStatus} /></td>
                    <td className="px-4 text-right font-mono-code text-[var(--text-muted)]">
                      {improvement.cached ? '0 (cached)' : improvement.tokensUsed}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
