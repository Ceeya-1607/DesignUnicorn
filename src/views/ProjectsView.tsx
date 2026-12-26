import { useMemo, useState } from 'react';
import {
  Button,
  Dialog,
  DropdownMenu,
  EmptyState,
  Field,
  Input,
  Select,
  SkeletonRows,
  StatusText,
  Textarea,
} from '../components/ui';
import { Icon } from '../components/Icon';
import { SAMPLE_PROJECT_FILES } from '../lib/sampleData';
import type { DesignBibleRecord, FrameworkType, ProjectRecord } from '../lib/types';

interface ProjectsViewProps {
  loading: boolean;
  projects: ProjectRecord[];
  bibles: DesignBibleRecord[];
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
  createOpen,
  onCreateOpenChange,
  onCreateProject,
  onOpenProject,
  onToggleArchive,
  onDeleteProject,
}: ProjectsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'archived'>('active');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [direction, setDirection] = useState('');
  const [framework, setFramework] = useState<FrameworkType>('react');
  const [selectedBibles, setSelectedBibles] = useState<string[]>([]);
  const [loadSample, setLoadSample] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');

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
    setSelectedBibles((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : prev.length < 12 ? [...prev, id] : prev,
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Projects</h1>
        <Button variant="primary" icon="folder-plus" onClick={() => onCreateOpenChange(true)}>
          New Project
        </Button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] p-1">
          {(['active', 'archived', 'all'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setStatusFilter(tab)}
              className={`h-11 px-3.5 text-[14px] font-medium capitalize rounded-[var(--radius-sm)] transition-colors cursor-pointer ${
                statusFilter === tab
                  ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-72">
          <Icon
            name="search"
            size={15}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <Input
            aria-label="Search projects"
            placeholder="Search projects"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>

      {loading ? (
        <SkeletonRows count={4} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title={search ? 'No matching projects' : 'No projects in this view'}
          actionLabel="New Project"
          onAction={() => onCreateOpenChange(true)}
          icon="folders"
        />
      ) : (
        <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
          <table className="w-full text-left text-[13px]">
            <thead className="text-[12px] font-medium text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">Project</th>
                <th className="px-4 py-3 font-medium">Framework</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium text-right">Files</th>
                <th className="px-4 py-3 font-medium text-right">Open</th>
                <th className="px-4 py-3 font-medium text-right">Compliance</th>
                <th className="px-4 py-3 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--divider)]">
              {filtered.map((project) => (
                <tr
                  key={project.id}
                  onClick={() => onOpenProject(project.id)}
                  className="h-12 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                >
                  <td className="px-4">
                    <div className="font-medium text-[var(--text-primary)]">{project.name}</div>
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
                  <td className="px-4 text-right font-mono-code text-[var(--text-primary)]">
                    {project.compliancePct != null ? `${project.compliancePct}%` : '—'}
                  </td>
                  <td className="px-4 text-right" onClick={(e) => e.stopPropagation()}>
                    <DropdownMenu
                      trigger={
                        <button
                          type="button"
                          aria-label={`Actions for ${project.name}`}
                          className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-secondary)] hover:bg-[var(--surface-active)] cursor-pointer"
                        >
                          <Icon name="adjustments" size={16} />
                        </button>
                      }
                      items={[
                        { label: 'Open workspace', icon: 'arrow-right', onSelect: () => onOpenProject(project.id) },
                        {
                          label: project.status === 'active' ? 'Archive' : 'Restore',
                          icon: project.status === 'active' ? 'archive' : 'archive-off',
                          onSelect: () => void onToggleArchive(project),
                        },
                        {
                          label: 'Delete project',
                          icon: 'trash',
                          danger: true,
                          onSelect: () => void onDeleteProject(project),
                        },
                      ]}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={onCreateOpenChange} title="Create Project">
        <form onSubmit={handleCreate} className="flex flex-col gap-4">
          <Field label="Project Name" htmlFor="new-project-name" error={formError}>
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
              placeholder="B2B billing interface"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Intended Design Direction" htmlFor="new-project-dir">
            <Textarea
              id="new-project-dir"
              rows={2}
              placeholder="Dense financial console with restrained palette, tabular numerals, WCAG AA"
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
              <span className="text-[13px] font-medium text-[var(--text-secondary)]">Assign Design Bibles</span>
              <div className="flex flex-col gap-1">
                {bibles.map((b) => {
                  const active = selectedBibles.includes(b.id);
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => toggleBibleSelection(b.id)}
                      className={`flex h-11 items-center justify-between rounded-[var(--radius-md)] px-3 text-[13px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                          : 'text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                      }`}
                    >
                      <span className="truncate">{b.name}</span>
                      <span className="font-mono-code text-[12px] shrink-0">
                        {active ? 'Assigned' : `${b.ruleCount} rules`}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <label className="flex min-h-11 items-center gap-3 border-t border-[var(--divider)] pt-3 text-[14px] text-[var(--text-primary)] cursor-pointer">
            <input
              type="checkbox"
              checked={loadSample}
              onChange={(e) => setLoadSample(e.target.checked)}
              className="h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>Include sample React/CSS source ({SAMPLE_PROJECT_FILES.length} real files) for immediate audit testing</span>
          </label>

          <div className="mt-2 flex items-center justify-end gap-2">
            <Button variant="subtle" onClick={() => onCreateOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" loading={submitting}>
              Create Project
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
