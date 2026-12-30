import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Button,
  Dialog,
  EmptyState,
  Field,
  Input,
  Select,
  SkeletonRows,
  StatusText,
  Switch,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '../components/ui';
import { Icon } from '../components/Icon';
import { CHECK_MODE_LABELS, classifyRuleCheckMode } from '../../shared/ruleCoverage';
import type {
  DesignBibleRecord,
  DesignRuleRecord,
  RuleClassification,
  RuleSeverity,
} from '../lib/types';

interface DesignBiblesViewProps {
  loading: boolean;
  bibles: DesignBibleRecord[];
  selectedBibleId: string | null;
  rules: DesignRuleRecord[];
  rulesLoading: boolean;
  aiConfigured: boolean;
  aiUnavailableReason?: string;
  onSelectBible: (bibleId: string | null) => void;
  onCreateBible: (payload: {
    name: string;
    description: string;
    sourceType: 'text' | 'markdown' | 'json' | 'file';
    sourceName: string;
    rawText: string;
  }) => Promise<void>;
  onDeleteBible: (bibleId: string) => Promise<void>;
  onUpdateRule: (
    bibleId: string,
    ruleId: string,
    updates: Partial<
      Pick<DesignRuleRecord, 'category' | 'title' | 'description' | 'classification' | 'severity' | 'checkType' | 'status'>
    >,
  ) => Promise<void>;
  onAddRule: (
    bibleId: string,
    rule: {
      title: string;
      category: string;
      description: string;
      originalWording: string;
      sourceReference: string;
      classification: RuleClassification;
      severity: RuleSeverity;
      checkType: 'deterministic' | 'visual' | 'subjective';
    },
  ) => Promise<void>;
  onInterpretWithAi: (bible: DesignBibleRecord) => Promise<string>;
}

export function DesignBiblesView({
  loading,
  bibles,
  selectedBibleId,
  rules,
  rulesLoading,
  aiConfigured,
  aiUnavailableReason,
  onSelectBible,
  onCreateBible,
  onDeleteBible,
  onUpdateRule,
  onAddRule,
  onInterpretWithAi,
}: DesignBiblesViewProps) {
  const [importOpen, setImportOpen] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [sourceType, setSourceType] = useState<'text' | 'markdown' | 'json' | 'file'>('markdown');
  const [sourceName, setSourceName] = useState('pasted-guidelines.md');
  const [rawText, setRawText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [classFilter, setClassFilter] = useState<'ALL' | RuleClassification>('ALL');
  const [search, setSearch] = useState('');
  const [editingRule, setEditingRule] = useState<DesignRuleRecord | null>(null);
  const [ruleSaving, setRuleSaving] = useState(false);
  const [ruleEditError, setRuleEditError] = useState('');
  const [addRuleOpen, setAddRuleOpen] = useState(false);
  const [ruleAdding, setRuleAdding] = useState(false);
  const [ruleAddError, setRuleAddError] = useState('');
  const [deleteBibleOpen, setDeleteBibleOpen] = useState(false);
  const [deletingBible, setDeletingBible] = useState(false);
  const [aiResult, setAiResult] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');

  // Manual rule draft
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleCategory, setNewRuleCategory] = useState('Accessibility');
  const [newRuleDesc, setNewRuleDesc] = useState('');
  const [newRuleClass, setNewRuleClass] = useState<RuleClassification>('DEFAULT');
  const [newRuleSev, setNewRuleSev] = useState<RuleSeverity>('medium');
  const [newRuleCheck, setNewRuleCheck] = useState<'deterministic' | 'visual' | 'subjective'>('subjective');

  const selectedBible = bibles.find((b) => b.id === selectedBibleId) || null;

  useEffect(() => {
    setAiResult('');
    setAiError('');
  }, [selectedBibleId]);

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (classFilter !== 'ALL' && r.classification !== classFilter) return false;
      if (!q) return true;
      return (
        r.title.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.ruleKey.toLowerCase().includes(q)
      );
    });
  }, [rules, classFilter, search]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 400_000) {
      setImportError('Document exceeds 400 KB limit.');
      return;
    }
    try {
      const text = await file.text();
      setImportError('');
      setRawText(text);
      setSourceName(file.name);
      if (!name.trim()) setName(file.name.replace(/\.(md|txt|json)$/i, ''));
      if (file.name.endsWith('.json')) setSourceType('json');
      else if (file.name.endsWith('.md')) setSourceType('markdown');
      else setSourceType('file');
    } catch {
      setImportError('Could not read the selected file.');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rawText.trim()) {
      setImportError('Provide both a name and design guideline content.');
      return;
    }
    setImportError('');
    setImporting(true);
    try {
      await onCreateBible({ name: name.trim(), description: description.trim(), sourceType, sourceName, rawText });
      setName('');
      setDescription('');
      setRawText('');
      setImportOpen(false);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to process rule set.');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveRuleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRule || !selectedBible || ruleSaving) return;
    setRuleEditError('');
    setRuleSaving(true);
    try {
      await onUpdateRule(selectedBible.id, editingRule.id, {
        title: editingRule.title,
        category: editingRule.category,
        description: editingRule.description,
        classification: editingRule.classification,
        severity: editingRule.severity,
        checkType: editingRule.checkType,
        status: editingRule.status,
      });
      setEditingRule(null);
    } catch (err) {
      setRuleEditError(err instanceof Error ? err.message : 'Failed to update rule.');
    } finally {
      setRuleSaving(false);
    }
  };

  const handleCreateManualRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBible || !newRuleTitle.trim() || ruleAdding) return;
    setRuleAddError('');
    setRuleAdding(true);
    try {
      await onAddRule(selectedBible.id, {
        title: newRuleTitle.trim(),
        category: newRuleCategory.trim() || 'General',
        description: newRuleDesc.trim(),
        originalWording: newRuleDesc.trim() || newRuleTitle.trim(),
        sourceReference: 'Manual entry',
        classification: newRuleClass,
        severity: newRuleSev,
        checkType: newRuleCheck,
      });
      setNewRuleTitle('');
      setNewRuleDesc('');
      setAddRuleOpen(false);
    } catch (err) {
      setRuleAddError(err instanceof Error ? err.message : 'Failed to add rule.');
    } finally {
      setRuleAdding(false);
    }
  };

  const handleAiInterpret = async () => {
    if (!selectedBible) return;
    setAiLoading(true);
    setAiError('');
    try {
      const output = await onInterpretWithAi(selectedBible);
      setAiResult(output);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI summary failed.');
    } finally {
      setAiLoading(false);
    }
  };

  // Detail view
  if (selectedBible) {
    const reqCount = rules.filter((r) => r.classification === 'REQUIRED').length;
    const defCount = rules.filter((r) => r.classification === 'DEFAULT').length;
    const optCount = rules.filter((r) => r.classification === 'OPTIONAL').length;
    const conflictRules = rules.filter((r) => Boolean(r.conflictNote));

    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <Button variant="subtle" size="sm" icon="arrow-left" onClick={() => onSelectBible(null)}>
              Design rules
            </Button>
            <h1 className="font-display text-[24px] font-semibold tracking-tight truncate">{selectedBible.name}</h1>
            <button
              type="button"
              onClick={() => setDeleteBibleOpen(true)}
              aria-label="Delete rule set"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--status-fail-soft)] hover:text-[var(--status-fail)] transition-colors cursor-pointer"
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
          <Button
            variant="secondary"
            icon="cpu"
            loading={aiLoading}
            disabled={!aiConfigured}
            onClick={handleAiInterpret}
          >
            Summarize with AI
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[13px] text-[var(--text-secondary)] tabular-nums">
          <span>{selectedBible.sourceName}</span>
          <span aria-hidden="true">·</span>
          <span>{reqCount} Required</span>
          <span aria-hidden="true">·</span>
          <span>{defCount} Default</span>
          <span aria-hidden="true">·</span>
          <span>{optCount} Optional</span>
          {conflictRules.length > 0 ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[var(--status-warn)] font-medium">{conflictRules.length} conflicts or duplicates</span>
            </>
          ) : null}
        </div>

        {!aiConfigured && aiUnavailableReason ? (
          <p className="text-[13px] text-[var(--text-muted)]">{aiUnavailableReason}</p>
        ) : null}

        {aiError ? (
          <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-3 text-[13px] text-[var(--status-fail)]">
            {aiError}
          </div>
        ) : null}

        {aiResult ? (
          <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-[15px] font-semibold">AI summary</h2>
              <Button variant="subtle" size="sm" onClick={() => setAiResult('')}>
                Dismiss
              </Button>
            </div>
            <pre className="whitespace-pre-wrap font-body text-[13px] text-[var(--text-secondary)] leading-relaxed">
              {aiResult}
            </pre>
          </div>
        ) : null}

        <Tabs defaultValue="rules">
          <TabsList>
            <TabsTrigger value="rules">Rules ({rules.length})</TabsTrigger>
            <TabsTrigger value="conflicts">Conflicts ({conflictRules.length})</TabsTrigger>
            <TabsTrigger value="source">Source text</TabsTrigger>
          </TabsList>

          <TabsContent value="rules" className="mt-4 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] p-1">
                {(['ALL', 'REQUIRED', 'DEFAULT', 'OPTIONAL'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setClassFilter(lvl)}
                    className={`h-11 px-3.5 text-[13px] font-medium rounded-[var(--radius-sm)] transition-colors cursor-pointer ${
                      classFilter === lvl
                        ? 'bg-[var(--surface)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {lvl === 'ALL' ? 'All' : lvl}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 w-full sm:w-auto">
                <div className="relative flex-1 sm:w-64">
                  <Icon name="search" size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                  <Input
                    aria-label="Search rules"
                    placeholder="Search rules"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    className="pl-9"
                  />
                </div>
                <Button variant="primary" size="sm" icon="plus" onClick={() => setAddRuleOpen(true)}>
                  Add rule
                </Button>
              </div>
            </div>

            {rulesLoading ? (
              <SkeletonRows count={5} />
            ) : filteredRules.length === 0 ? (
              <EmptyState title="No matching rules" icon="book-2" />
            ) : (
              <div className="overflow-x-auto rounded-[var(--radius-lg)] bg-[var(--surface)]">
                <table className="w-full text-left text-[13px]">
                  <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                    <tr>
                      <th className="px-4 py-3 font-medium">ID</th>
                      <th className="px-4 py-3 font-medium">Principle</th>
                      <th className="px-4 py-3 font-medium">Category</th>
                      <th className="px-4 py-3 font-medium">Classification</th>
                      <th className="px-4 py-3 font-medium">Check</th>
                      <th className="px-4 py-3 font-medium text-right">Active</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--divider)]">
                    {filteredRules.map((rule) => (
                      <tr
                        key={rule.id}
                        onClick={() => setEditingRule(rule)}
                        className="hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                      >
                        <td className="px-4 py-3 font-mono-code text-[12px] text-[var(--text-muted)] whitespace-nowrap">
                          {rule.ruleKey}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-medium text-[var(--text-primary)]">{rule.title}</span>
                            <button
                              type="button"
                              aria-label={`Edit ${rule.ruleKey}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingRule(rule);
                              }}
                              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-active)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                            >
                              <Icon name="pencil" size={14} />
                            </button>
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--text-muted)] line-clamp-1">
                            {rule.sourceReference}
                            {rule.conflictNote ? ` · ${rule.conflictNote}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">{rule.category}</td>
                        <td className="px-4 py-3"><StatusText status={rule.classification} /></td>
                        <td className="px-4 py-3 text-[var(--text-secondary)] whitespace-nowrap">
                          {CHECK_MODE_LABELS[classifyRuleCheckMode(rule)]}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <Switch
                            checked={rule.status === 'active'}
                            label={`Toggle ${rule.ruleKey}`}
                            onCheckedChange={(checked) =>
                              void onUpdateRule(selectedBible.id, rule.id, { status: checked ? 'active' : 'disabled' })
                            }
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </TabsContent>

          <TabsContent value="conflicts" className="mt-4">
            {conflictRules.length === 0 ? (
              <div className="rounded-[var(--radius-lg)] bg-[var(--surface)] px-5 py-8 text-[13px] text-[var(--text-muted)]">
                No conflicting or duplicate rules detected.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {conflictRules.map((rule) => (
                  <div key={rule.id} className="rounded-[var(--radius-lg)] bg-[var(--surface)] p-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="font-medium text-[var(--text-primary)]">
                        {rule.ruleKey} · {rule.title}
                      </div>
                      <Button variant="secondary" size="sm" onClick={() => setEditingRule(rule)}>
                        Edit Rule
                      </Button>
                    </div>
                    <p className="mt-2 text-[13px] text-[var(--status-warn)]">{rule.conflictNote}</p>
                    <p className="mt-2 text-[12px] text-[var(--text-muted)]">{rule.originalWording}</p>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="source" className="mt-4">
            <pre className="max-h-[560px] overflow-auto rounded-[var(--radius-lg)] bg-[var(--surface)] p-5 font-mono-code text-[12px] leading-relaxed text-[var(--text-secondary)] whitespace-pre-wrap">
              {selectedBible.rawText}
            </pre>
          </TabsContent>
        </Tabs>

        {/* Edit Rule Dialog */}
        <Dialog
          open={Boolean(editingRule)}
          onOpenChange={(o) => {
            if (!o) {
              setEditingRule(null);
              setRuleEditError('');
            }
          }}
          title="Review & Edit Rule"
        >
          {editingRule ? (
            <form onSubmit={handleSaveRuleEdit} className="flex flex-col gap-4">
              <div className="border-b border-[var(--divider)] pb-3 text-[13px] text-[var(--text-secondary)]">
                <div className="font-mono-code text-[12px] text-[var(--text-muted)]">{editingRule.sourceReference}</div>
                <div className="mt-1">{editingRule.originalWording}</div>
              </div>
              {ruleEditError ? (
                <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-2.5 text-[13px] text-[var(--status-fail)]">
                  {ruleEditError}
                </div>
              ) : null}
              <Field label="Title">
                <Input
                  value={editingRule.title}
                  onChange={(e) => setEditingRule({ ...editingRule, title: e.target.value })}
                />
              </Field>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <Field label="Classification">
                  <Select
                    ariaLabel="Classification"
                    value={editingRule.classification}
                    onValueChange={(v) => setEditingRule({ ...editingRule, classification: v as RuleClassification })}
                    options={[
                      { value: 'REQUIRED', label: 'REQUIRED' },
                      { value: 'DEFAULT', label: 'DEFAULT' },
                      { value: 'OPTIONAL', label: 'OPTIONAL' },
                    ]}
                    className="w-full"
                  />
                </Field>
                <Field label="Severity">
                  <Select
                    ariaLabel="Severity"
                    value={editingRule.severity}
                    onValueChange={(v) => setEditingRule({ ...editingRule, severity: v as RuleSeverity })}
                    options={[
                      { value: 'critical', label: 'Critical' },
                      { value: 'high', label: 'High' },
                      { value: 'medium', label: 'Medium' },
                      { value: 'low', label: 'Low' },
                    ]}
                    className="w-full"
                  />
                </Field>
                <Field label="Check Type">
                  <Select
                    ariaLabel="Check Type"
                    value={editingRule.checkType}
                    onValueChange={(v) =>
                      setEditingRule({ ...editingRule, checkType: v as 'deterministic' | 'visual' | 'subjective' })
                    }
                    options={[
                      { value: 'deterministic', label: 'Deterministic' },
                      { value: 'visual', label: 'Visual' },
                      { value: 'subjective', label: 'Subjective' },
                    ]}
                    className="w-full"
                  />
                </Field>
              </div>
              <Field label="Description">
                <Textarea
                  rows={3}
                  value={editingRule.description}
                  onChange={(e) => setEditingRule({ ...editingRule, description: e.target.value })}
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button variant="subtle" onClick={() => setEditingRule(null)}>Cancel</Button>
                <Button variant="primary" type="submit" loading={ruleSaving}>Save Rule</Button>
              </div>
            </form>
          ) : null}
        </Dialog>

        {/* Add Rule Dialog */}
        <Dialog
          open={addRuleOpen}
          onOpenChange={(open) => {
            if (!open) setRuleAddError('');
            setAddRuleOpen(open);
          }}
          title="Add Rule"
        >
          <form onSubmit={handleCreateManualRule} className="flex flex-col gap-4">
            {ruleAddError ? (
              <div className="rounded-[var(--radius-md)] bg-[var(--status-fail-soft)] px-4 py-2.5 text-[13px] text-[var(--status-fail)]">
                {ruleAddError}
              </div>
            ) : null}
            <Field label="Rule Title">
              <Input value={newRuleTitle} onChange={(e) => setNewRuleTitle(e.target.value)} required />
            </Field>
            <Field label="Category">
              <Input value={newRuleCategory} onChange={(e) => setNewRuleCategory(e.target.value)} />
            </Field>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Field label="Classification">
                <Select
                  ariaLabel="New rule classification"
                  value={newRuleClass}
                  onValueChange={(v) => setNewRuleClass(v as RuleClassification)}
                  options={[
                    { value: 'REQUIRED', label: 'REQUIRED' },
                    { value: 'DEFAULT', label: 'DEFAULT' },
                    { value: 'OPTIONAL', label: 'OPTIONAL' },
                  ]}
                  className="w-full"
                />
              </Field>
              <Field label="Severity">
                <Select
                  ariaLabel="New rule severity"
                  value={newRuleSev}
                  onValueChange={(v) => setNewRuleSev(v as RuleSeverity)}
                  options={[
                    { value: 'critical', label: 'Critical' },
                    { value: 'high', label: 'High' },
                    { value: 'medium', label: 'Medium' },
                    { value: 'low', label: 'Low' },
                  ]}
                  className="w-full"
                />
              </Field>
              <Field label="Check Type">
                <Select
                  ariaLabel="New rule check type"
                  value={newRuleCheck}
                  onValueChange={(v) => setNewRuleCheck(v as 'deterministic' | 'visual' | 'subjective')}
                  options={[
                    { value: 'deterministic', label: 'Deterministic' },
                    { value: 'visual', label: 'Visual' },
                    { value: 'subjective', label: 'Subjective' },
                  ]}
                  className="w-full"
                />
              </Field>
            </div>
            <Field label="Description">
              <Textarea rows={3} value={newRuleDesc} onChange={(e) => setNewRuleDesc(e.target.value)} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="subtle" onClick={() => setAddRuleOpen(false)}>Cancel</Button>
              <Button variant="primary" type="submit" loading={ruleAdding}>Add Rule</Button>
            </div>
          </form>
        </Dialog>

        {/* Delete rule set confirmation */}
        <Dialog
          open={deleteBibleOpen}
          onOpenChange={(open) => {
            if (!open && !deletingBible) setDeleteBibleOpen(false);
          }}
          title="Delete rule set?"
          widthClass="max-w-md"
        >
          <div className="flex flex-col gap-4">
            <p className="text-[15px] text-[var(--text-secondary)]">
              Delete <strong className="font-semibold text-[var(--text-primary)]">{selectedBible.name}</strong> and all {rules.length} rules?
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" disabled={deletingBible} onClick={() => setDeleteBibleOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                icon="trash"
                loading={deletingBible}
                onClick={async () => {
                  setDeletingBible(true);
                  try {
                    await onDeleteBible(selectedBible.id);
                    setDeleteBibleOpen(false);
                  } finally {
                    setDeletingBible(false);
                  }
                }}
              >
                Delete rule set
              </Button>
            </div>
          </div>
        </Dialog>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-[26px] font-semibold tracking-tight">Design rules</h1>
        <Button variant="primary" icon="upload" onClick={() => setImportOpen(true)}>
          Import rules
        </Button>
      </div>

      {loading ? (
        <SkeletonRows count={4} />
      ) : bibles.length === 0 ? (
        <EmptyState
          title="No design rules yet"
          description="Load the built-in rule set or import your own markdown, text, or JSON guidelines to audit projects against."
          icon="book-2"
          actionLabel="Import rules"
          onAction={() => setImportOpen(true)}
        />
      ) : (
        <>
          <div className="lg:hidden rounded-[var(--radius-xl)] bg-[var(--surface)] divide-y divide-[var(--divider)] overflow-hidden">
            {bibles.map((bible) => (
              <button
                key={bible.id}
                type="button"
                onClick={() => onSelectBible(bible.id)}
                className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[16px] font-semibold text-[var(--text-primary)] truncate">
                    {bible.name}
                  </div>
                  <div className="mt-0.5 text-[13px] text-[var(--text-muted)] tabular-nums truncate">
                    {bible.ruleCount} rules
                    {bible.conflictCount > 0 ? ` · ${bible.conflictCount} conflicts` : ''}
                  </div>
                </div>
                <Icon name="chevron-right" size={17} className="shrink-0 text-[var(--text-muted)]" />
              </button>
            ))}
          </div>

          <div className="hidden lg:block overflow-x-auto rounded-[var(--radius-xl)] bg-[var(--surface)]">
            <table className="w-full text-left text-[14px]">
              <thead className="text-[12px] font-medium text-[var(--text-muted)]">
                <tr>
                  <th className="px-5 py-3.5 font-medium">Name</th>
                  <th className="px-4 py-3.5 font-medium">Source</th>
                  <th className="px-4 py-3.5 font-medium text-right">Rules</th>
                  <th className="px-4 py-3.5 font-medium text-right">Conflicts</th>
                  <th className="px-5 py-3.5 font-medium text-right">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--divider)]">
                {bibles.map((bible) => (
                  <tr
                    key={bible.id}
                    onClick={() => onSelectBible(bible.id)}
                    className="h-14 hover:bg-[var(--surface-subtle)] transition-colors cursor-pointer"
                  >
                    <td className="px-5">
                      <div className="font-medium text-[var(--text-primary)]">{bible.name}</div>
                      {bible.description ? (
                        <div className="max-w-sm truncate text-[12px] text-[var(--text-muted)]">{bible.description}</div>
                      ) : null}
                    </td>
                    <td className="px-4 text-[var(--text-secondary)]">{bible.sourceName}</td>
                    <td className="px-4 text-right font-mono-code text-[var(--text-primary)]">{bible.ruleCount}</td>
                    <td className={`px-4 text-right font-mono-code ${bible.conflictCount > 0 ? 'text-[var(--status-warn)]' : 'text-[var(--text-muted)]'}`}>
                      {bible.conflictCount}
                    </td>
                    <td className="px-5 text-right">
                      <Icon name="chevron-right" size={16} className="inline text-[var(--text-muted)]" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <Dialog open={importOpen} onOpenChange={setImportOpen} title="Import rule set" widthClass="max-w-2xl">
        <form onSubmit={handleImportSubmit} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileRef}
              type="file"
              accept=".md,.txt,.json"
              onChange={handleFileUpload}
              className="hidden"
            />
            <Button variant="secondary" size="sm" icon="file-upload" onClick={() => fileRef.current?.click()}>
              Upload .md / .txt / .json
            </Button>
            <Button
              variant="subtle"
              size="sm"
              onClick={async () => {
                try {
                  const res = await fetch('/api/bible/official');
                  const data = await res.json();
                  if (!res.ok) throw new Error(data.error || 'Could not load built-in rules.');
                  setName(data.title);
                  setDescription('Built-in DesignUnicorn UI/UX rule set (required rules, defaults, UX laws, and screen patterns).');
                  setSourceType('markdown');
                  setSourceName(data.sourceName);
                  setRawText(data.rawText);
                } catch {
                  setImportError('Failed to load the built-in DesignUnicorn rules.');
                }
              }}
            >
              Load built-in rules
            </Button>
          </div>

          <Field label="Name" htmlFor="bible-name" error={importError}>
            <Input
              id="bible-name"
              placeholder="Brand & Accessibility Rules"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </Field>
          <Field label="Description" htmlFor="bible-desc">
            <Input
              id="bible-desc"
              placeholder="Scope and intended products"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </Field>
          <Field label="Guideline Content" htmlFor="bible-text">
            <Textarea
              id="bible-text"
              rows={9}
              placeholder="Paste markdown, bulleted design principles, or JSON rule definitions..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              className="font-mono-code"
              required
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="subtle" onClick={() => setImportOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" loading={importing}>
              Extract Rules
            </Button>
          </div>
        </form>
      </Dialog>
    </div>
  );
}
