import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  DropdownMenu,
  EmptyState,
  Field,
  Input,
  ProgressBar,
  RollingNumber,
  Select,
  SkeletonRows,
  StatusText,
  Textarea,
} from '../components/ui';
import { Icon } from '../components/Icon';
import { SAMPLE_PROJECT_FILES } from '../lib/sampleData';
import type {
  AuditRecord,
  DesignBibleRecord,
  FrameworkType,
  ProjectRecord,
} from '../lib/types';

function formatDate(ts?: { toDate?: () => Date }): string {
  if (!ts || typeof ts.toDate !== 'function') return 'Just now';
  return ts.toDate().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface ProjectsViewProps {
  loading: boolean;
  projects: ProjectRecord[];
  bibles: DesignBibleRecord[];
  recentAudits: Array<{ audit: AuditRecord; projectName: string }>;
  defaultOfficialBibleId?: string | null;
  onEnsureOfficialBible?: () => Promise<string | null>;
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
  onCreateProject: (data: {
    name: string;
    description: string;
    intendedDirection: string;
    framework: FrameworkType;
    assignedBibleIds: string[];
    loadSample: boolean;
  }) => Promise<void>;
  onUpdateProject?: (
    project: ProjectRecord,
    data: {
      name: string;
      description: string;
      intendedDirection: string;
      framework: FrameworkType;
      assignedBibleIds: string[];
    },
  ) => Promise<void>;
  onOpenProject: (projectId: string) => void;
  onToggleArchive: (project: ProjectRecord) => Promise<void>;
  onDeleteProject: (project: ProjectRecord) => Promise<void>;
}

const FRAMEWORK_OPTIONS = [
  { value: 'react', label: 'React' },
  { value: 'nextjs', label: 'Next.js' },
  { value: 'html-css', label: 'HTML / CSS' },
  { value: 'vue', label: 'Vue' },
  { value: 'svelte', label: 'Svelte' },
  { value: 'other', label: 'Other' },
];

export function ProjectsView({
  loading,
  projects,
  bibles,
  recentAudits,
  defaultOfficialBibleId,
  onEnsureOfficialBible,
  createOpen,
  onCreateOpenChange,
  onCreateProject,
  onUpdateProject,
  onOpenProject,
  onToggleArchive,
  onDeleteProject,
}: ProjectsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('active');
  const [showFilters, setShowFilters] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [direction, setDirection] = useState('');
  const [framework, setFramework] = useState<FrameworkType>('react');
  const [selectedBibles, setSelectedBibles] = useState<string[]>([]);
  const [loadSample, setLoadSample] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [editTarget, setEditTarget] = useState<ProjectRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editDirection, setEditDirection] = useState('');
  const [editFramework, setEditFramework] = useState<FrameworkType>('react');
  const [editBibles, setEditBibles] = useState<string[]>([]);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState('');
  const userTouchedBiblesRef = useRef(false);

  useEffect(() => {
    if (!createOpen) {
      userTouchedBiblesRef.current = false;
      return;
    }
    if (defaultOfficialBibleId) {
      if (!userTouchedBiblesRef.current) {
        setSelectedBibles([defaultOfficialBibleId]);
      }
      return;
    }
    if (onEnsureOfficialBible) {
      let cancelled = false;
      void onEnsureOfficialBible().then((id) => {
        if (!cancelled && id && !userTouchedBiblesRef.current) {
          setSelectedBibles([id]);
        }
      });
      return () => {
        cancelled = true;
      };
    }
  }, [createOpen, defaultOfficialBibleId, onEnsureOfficialBible]);

  const activeProjects = useMemo(() => projects.filter((p) => p.status === 'active'), [projects]);
  const openFindings = useMemo(
    () => activeProjects.reduce((sum, p) => sum + (p.openFindingsCount || 0), 0),
    [activeProjects],
  );
  const highPriority = useMemo(
    () => activeProjects.reduce((sum, p) => sum + (p.highPriorityCount || 0), 0),
    [activeProjects],
  );
  const totalRules = useMemo(
    () => bibles.reduce((sum, b) => sum + (b.ruleCount || 0), 0),
    [bibles],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return projects.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.framework.toLowerCase().includes(q)
      );
    });
  }, [projects, search, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('Project name is required.');
      return;
    }
    setFormError('');
    setSubmitting(true);
    try {
      await onCreateProject({
        name: name.trim(),
        description: description.trim(),
        intendedDirection: direction.trim(),
        framework,
        assignedBibleIds: selectedBibles,
        loadSample,
      });
      setName('');
      setDescription('');
      setDirection('');
      setFramework('react');
      setSelectedBibles([]);
      setLoadSample(false);
      onCreateOpenChange(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to create project.');
    } finally {
      setSubmitting(false);
    }
  };

  const toggleBibleSelection = (id: string) => {
    userTouchedBiblesRef.current = true;
    setSelectedBibles((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : prev.length < 12 ? [...prev, id] : prev,
    );
  };

  const openEditDialog = (project: ProjectRecord) => {
    setEditTarget(project);
    setEditName(project.name);
    setEditDescription(project.description || '');
    setEditDirection(project.intendedDirection || '');
    setEditFramework(project.framework);
    setEditBibles(project.assignedBibleIds || []);
    setEditError('');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !onUpdateProject) return;
    if (!editName.trim()) {
      setEditError('Project name is required.');
      return;
    }
    setEditError('');
    setEditSubmitting(true);
    try {
      await onUpdateProject(editTarget, {
        name: editName.trim(),
        description: editDescription.trim(),
        intendedDirection: editDirection.trim(),
        framework: editFramework,
        assignedBibleIds: editBibles,
      });
      setEditTarget(null);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update project.');
    } finally {
      setEditSubmitting(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header with ONE main action */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Projects</h1>
        <Button variant="primary" icon="plus" onClick={() => onCreateOpenChange(true)}>
          Add project
        </Button>
      </div>

      {/* Folded Overview Summary Strip */}
      {!loading && projects.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">Active</div>
            <div className="mt-1.5 font-display text-[26px] font-semibold text-[var(--text-primary)]">
              <RollingNumber value={activeProjects.length} />
            </div>
          </div>
          <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">Issues</div>
            <div className="mt-1.5 font-display text-[26px] font-semibold text-[var(--text-primary)]">
              <RollingNumber value={openFindings} />
            </div>
          </div>
          <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">High priority</div>
            <div className="mt-1.5 font-display text-[26px] font-semibold text-[var(--status-fail)]">
              <RollingNumber value={highPriority} />
            </div>
          </div>
          <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] p-4 sm:p-5">
            <div className="text-[12px] font-medium text-[var(--text-muted)]">Rules</div>
            <div className="mt-1.5 font-display text-[26px] font-semibold text-[var(--text-primary)]">
              <RollingNumber value={totalRules} />
            </div>
          </div>
        </div>
      ) : null}

      {/* Quiet filter toggle */}
      {projects.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] p-1">
            {(['active', 'archived', 'all'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`h-10 rounded-full px-4 text-[14px] font-medium capitalize transition-colors cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <Button
            variant={showFilters || search ? 'secondary' : 'subtle'}
            size="sm"
            icon="search"
            onClick={() => setShowFilters((v) => !v)}
          >
            Search
          </Button>
        </div>
      ) : null}

      {showFilters || search ? (
        <div className="du-panel-enter relative">
          <Icon
            name="search"
            size={16}
            className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <Input
            aria-label="Search projects"
            placeholder="Search projects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-11"
          />
        </div>
      ) : null}

      {loading ? (
        <SkeletonRows count={4} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={search ? 'No matching projects' : 'No projects yet'}
          description={
            search
              ? 'Try another search term or clear the filter.'
              : 'Add a GitHub repo or ZIP to scan your UI code and copy ready-made fix prompts.'
          }
          actionLabel="Add project"
          onAction={() => onCreateOpenChange(true)}
          icon="folders"
        />
      ) : (
        <>
          {/* Phone: clean stacked list cards (no horizontal scroll!) */}
          <div className="lg:hidden rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)] overflow-hidden">
            {filtered.map((project) => (
              <div key={project.id} className="flex items-center justify-between gap-2 px-4 py-3.5">
                <button
                  type="button"
                  onClick={() => onOpenProject(project.id)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[16px] font-semibold text-[var(--text-primary)] truncate">
                      {project.name}
                    </span>
                    <span className="font-mono-code text-[13px] text-[var(--text-secondary)] shrink-0">
                      {project.compliancePct != null ? `${project.compliancePct}%` : '—'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-2 text-[13px] text-[var(--text-muted)] tabular-nums">
                    <span className="capitalize">{project.framework}</span>
                    <span aria-hidden="true">·</span>
                    <span>{project.openFindingsCount} issues</span>
                    <span aria-hidden="true">·</span>
                    <span>{project.fileCount} files</span>
                  </div>
                  {project.compliancePct != null ? (
                    <div className="mt-2.5">
                      <ProgressBar value={project.compliancePct} label={`${project.name} pass rate`} />
                    </div>
                  ) : null}
                </button>
                <DropdownMenu
                  trigger={
                    <button
                      type="button"
                      aria-label={`Actions for ${project.name}`}
                      className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] cursor-pointer"
                    >
                      <Icon name="adjustments" size={17} />
                    </button>
                  }
                  items={[
                    { label: 'Open', icon: 'arrow-right', onSelect: () => onOpenProject(project.id) },
                    ...(onUpdateProject
                      ? [{ label: 'Edit', icon: 'pencil' as const, onSelect: () => openEditDialog(project) }]
                      : []),
                    {
                      label: project.status === 'active' ? 'Archive' : 'Restore',
                      icon: project.status === 'active' ? 'archive' : 'archive-off',
                      onSelect: () => void onToggleArchive(project),
                    },
                    {
                      label: 'Delete',
                      icon: 'trash',
                      danger: true,
                      onSelect: () => setDeleteTarget(project),
                    },
                  ]}
                />
              </div>
            ))}
          </div>

          {/* Desktop: clean full-width table */}
          <div className="hidden lg:block overflow-x-auto rounded-[var(--radius-xl)] bg-[var(--surface)]">
            <table className="w-full text-left text-[14px]">
              <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3.5 font-medium">Project</th>
                  <th className="px-4 py-3.5 font-medium">Framework</th>
                  <th className="px-4 py-3.5 font-medium">Status</th>
                  <th className="px-4 py-3.5 font-medium text-right">Files</th>
                  <th className="px-4 py-3.5 font-medium text-right">Issues</th>
                  <th className="px-4 py-3.5 font-medium w-44">Pass rate</th>
                  <th className="px-5 py-3.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {filtered.map((project) => (
                  <tr
                    key={project.id}
                    onClick={() => onOpenProject(project.id)}
                    className="h-14 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                  >
                    <td className="px-5">
                      <div className="flex items-center gap-1 min-w-0">
                        <span className="font-medium text-[var(--text-primary)] truncate">{project.name}</span>
                        {onUpdateProject ? (
                          <button
                            type="button"
                            aria-label={`Edit ${project.name}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              openEditDialog(project);
                            }}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                          >
                            <Icon name="pencil" size={14} />
                          </button>
                        ) : null}
                      </div>
                      {project.description ? (
                        <div className="max-w-xs truncate text-[12px] text-[var(--text-muted)]">
                          {project.description}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 text-[var(--text-secondary)] capitalize">{project.framework}</td>
                    <td className="px-4"><StatusText status={project.status} /></td>
                    <td className="px-4 text-right font-mono-code text-[var(--text-secondary)]">{project.fileCount}</td>
                    <td className="px-4 text-right font-mono-code text-[var(--text-primary)]">{project.openFindingsCount}</td>
                    <td className="px-4">
                      {project.compliancePct != null ? (
                        <div className="flex items-center gap-2.5">
                          <div className="flex-1">
                            <ProgressBar value={project.compliancePct} label={`${project.name} score`} />
                          </div>
                          <span className="font-mono-code text-[12px] text-[var(--text-primary)] w-10 text-right">
                            {project.compliancePct}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-[12px] text-[var(--text-muted)]">Not run</span>
                      )}
                    </td>
                    <td className="px-5 text-right" onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu
                        trigger={
                          <button
                            type="button"
                            aria-label={`Actions for ${project.name}`}
                            className="inline-flex h-12 w-12 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-active)] cursor-pointer"
                          >
                            <Icon name="adjustments" size={16} />
                          </button>
                        }
                        items={[
                          { label: 'Open', icon: 'arrow-right', onSelect: () => onOpenProject(project.id) },
                          ...(onUpdateProject
                            ? [{ label: 'Edit', icon: 'pencil' as const, onSelect: () => openEditDialog(project) }]
                            : []),
                          {
                            label: project.status === 'active' ? 'Archive' : 'Restore',
                            icon: project.status === 'active' ? 'archive' : 'archive-off',
                            onSelect: () => void onToggleArchive(project),
                          },
                          {
                            label: 'Delete',
                            icon: 'trash',
                            danger: true,
                            onSelect: () => setDeleteTarget(project),
                          },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* Folded Recent Audits list */}
      {recentAudits.length > 0 ? (
        <section className="flex flex-col gap-2.5 pt-2">
          <h2 className="font-display text-[17px] font-semibold">Recent audits</h2>
          <div className="rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)] overflow-hidden">
            {recentAudits.slice(0, 5).map(({ audit, projectName }) => (
              <button
                key={audit.id}
                type="button"
                onClick={() => onOpenProject(audit.projectId)}
                className="flex min-h-14 w-full items-center justify-between gap-3 px-4 sm:px-5 py-2.5 text-left hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[15px] font-medium text-[var(--text-primary)] truncate">
                    {projectName}
                  </div>
                  <div className="text-[12px] text-[var(--text-muted)] truncate">
                    {audit.label} · {formatDate(audit.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 font-mono-code text-[13px] tabular-nums">
                  <span className="text-[var(--status-fail)]">{audit.failedCount} fix</span>
                  <span className="text-[var(--text-primary)]">
                    {audit.compliancePct != null ? `${audit.compliancePct}%` : '—'}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open) setFormError('');
          onCreateOpenChange(open);
        }}
        title="Add project"
      >
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <Field label="Name" htmlFor="new-project-name" error={formError}>
            <Input
              id="new-project-name"
              placeholder="LedgerFlow Web App"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </Field>
          <Field label="Description" htmlFor="new-project-desc">
            <Textarea
              id="new-project-desc"
              rows={2}
              placeholder="What this app does"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Design goal" htmlFor="new-project-dir">
            <Textarea
              id="new-project-dir"
              rows={2}
              placeholder="Clean palette, clear contrast, mobile first"
              value={direction}
              onChange={(e) => setDirection(e.target.value)}
            />
          </Field>
          <Field label="Framework">
            <Select
              ariaLabel="Select framework"
              value={framework}
              onValueChange={(v) => setFramework(v as FrameworkType)}
              options={FRAMEWORK_OPTIONS}
              className="w-full"
            />
          </Field>

          {bibles.length > 0 ? (
            <div className="flex flex-col gap-2">
              <span className="text-[14px] font-medium text-[var(--text-secondary)]">Design rules</span>
              <div className="flex flex-col gap-1">
                {bibles.map((b) => {
                  const active = selectedBibles.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleBibleSelection(b.id)}
                      className={`flex h-12 items-center justify-between rounded-full px-4 text-[14px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                          : 'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <span className="truncate">{b.name}</span>
                      <span className="font-mono-code text-[12px] shrink-0">
                        {active ? 'Added · Remove' : `${b.ruleCount}`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <label className="flex min-h-12 items-center gap-3 pt-2 text-[14px] text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={loadSample}
              onChange={(e) => setLoadSample(e.target.checked)}
              className="h-5 w-5 shrink-0 accent-[var(--accent)]"
            />
            <span>Include sample app ({SAMPLE_PROJECT_FILES.length} files)</span>
          </label>

          <div className="mt-2 flex items-center justify-end gap-2">
            <Button variant="subtle" onClick={() => onCreateOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={submitting}>
              Create
            </Button>
          </div>
        </form>
      </Dialog>

      <Dialog
        open={Boolean(editTarget)}
        onOpenChange={(open) => {
          if (!open && !editSubmitting) setEditTarget(null);
        }}
        title="Edit project"
      >
        {editTarget ? (
          <form onSubmit={handleSaveEdit} className="flex flex-col gap-4">
            <Field label="Name" htmlFor="edit-project-name" error={editError}>
              <Input
                id="edit-project-name"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                required
              />
            </Field>
            <Field label="Description" htmlFor="edit-project-desc">
              <Textarea
                id="edit-project-desc"
                rows={2}
                placeholder="What this app does"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
              />
            </Field>
            <Field label="Design goal" htmlFor="edit-project-dir">
              <Textarea
                id="edit-project-dir"
                rows={2}
                placeholder="Clean palette, clear contrast, mobile first"
                value={editDirection}
                onChange={(e) => setEditDirection(e.target.value)}
              />
            </Field>
            <Field label="Framework">
              <Select
                ariaLabel="Edit framework"
                value={editFramework}
                onValueChange={(v) => setEditFramework(v as FrameworkType)}
                options={FRAMEWORK_OPTIONS}
                className="w-full"
              />
            </Field>
            {bibles.length > 0 ? (
              <div className="flex flex-col gap-2">
                <span className="text-[14px] font-medium text-[var(--text-secondary)]">Design rules</span>
                <div className="flex flex-col gap-1">
                  {bibles.map((b) => {
                    const active = editBibles.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() =>
                          setEditBibles((prev) =>
                            prev.includes(b.id)
                              ? prev.filter((item) => item !== b.id)
                              : prev.length < 12
                                ? [...prev, b.id]
                                : prev,
                          )
                        }
                        className={`flex h-12 items-center justify-between rounded-full px-4 text-[14px] transition-colors cursor-pointer ${
                          active
                            ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                            : 'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <span className="truncate">{b.name}</span>
                        <span className="font-mono-code text-[12px] shrink-0">
                          {active ? 'Active · Remove' : `${b.ruleCount}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
            <div className="mt-2 flex items-center justify-end gap-2">
              <Button variant="subtle" onClick={() => setEditTarget(null)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" loading={editSubmitting}>
                Save changes
              </Button>
            </div>
          </form>
        ) : null}
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deleting) setDeleteTarget(null);
        }}
        title="Delete project?"
        widthClass="max-w-md"
      >
        {deleteTarget ? (
          <div className="flex flex-col gap-4">
            <p className="text-[15px] text-[var(--text-secondary)]">
              Delete <strong className="font-semibold text-[var(--text-primary)]">{deleteTarget.name}</strong> and all its files, audits, and findings?
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                icon="trash"
                loading={deleting}
                onClick={async () => {
                  const target = deleteTarget;
                  setDeleting(true);
                  try {
                    await onDeleteProject(target);
                    setDeleteTarget(null);
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                Delete project
              </Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}
