import { useMemo, useState } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Icon } from './Icon';
import { sanitizeCustomModelId, type DiscoveredAiModel } from '../../shared/aiModels';

const MAX_RENDERED_MODELS = 60;

function splitModelDisplay(model: DiscoveredAiModel): { title: string; subtitle: string } {
  const rawLabel = (model.label || '').trim();
  const id = model.id.trim();
  const suffix = ` (${id})`;
  if (rawLabel && rawLabel !== id) {
    if (rawLabel.endsWith(suffix)) {
      return { title: rawLabel.slice(0, -suffix.length).trim() || id, subtitle: id };
    }
    return { title: rawLabel, subtitle: id };
  }
  return { title: id, subtitle: '' };
}

interface ModelPickerProps {
  id?: string;
  ariaLabel: string;
  value: string;
  defaultModelId: string;
  models: DiscoveredAiModel[];
  loading?: boolean;
  canRefresh?: boolean;
  onSelect: (modelId: string) => void;
  onRefresh?: () => void;
  className?: string;
}

export function ModelPicker({
  id,
  ariaLabel,
  value,
  defaultModelId,
  models,
  loading = false,
  canRefresh = false,
  onSelect,
  onRefresh,
  className = '',
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const activeId = (value || '').trim() || defaultModelId;

  const activeDisplay = useMemo(() => {
    const match = models.find((m) => m.id === activeId);
    if (match) return splitModelDisplay(match).title;
    return activeId;
  }, [models, activeId]);

  const allEntries = useMemo(() => {
    const out: DiscoveredAiModel[] = [];
    const seen = new Set<string>();
    const add = (entry: DiscoveredAiModel) => {
      const key = entry.id.trim();
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(entry);
    };
    for (const m of models) add(m);
    if (activeId && !seen.has(activeId)) {
      add({ id: activeId, label: activeId, provider: models[0]?.provider || 'gemini' });
    }
    if (defaultModelId && !seen.has(defaultModelId)) {
      add({ id: defaultModelId, label: defaultModelId, provider: models[0]?.provider || 'gemini' });
    }
    return out;
  }, [models, activeId, defaultModelId]);

  const { visible, hiddenCount, customCandidate } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? allEntries.filter(
          (m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q),
        )
      : allEntries;
    const validCustom = sanitizeCustomModelId(query);
    const exactExists = validCustom
      ? allEntries.some((m) => m.id.toLowerCase() === validCustom.toLowerCase())
      : true;
    return {
      visible: filtered.slice(0, MAX_RENDERED_MODELS),
      hiddenCount: Math.max(0, filtered.length - MAX_RENDERED_MODELS),
      customCandidate: validCustom && !exactExists ? validCustom : undefined,
    };
  }, [allEntries, query]);

  const commit = (nextId: string) => {
    onSelect(nextId);
    setQuery('');
    setOpen(false);
  };

  return (
    <PopoverPrimitive.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery('');
      }}
    >
      <PopoverPrimitive.Trigger asChild>
        <button
          id={id}
          type="button"
          aria-label={ariaLabel}
          className={`inline-flex h-12 min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-full bg-[var(--surface-subtle)] px-5 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer ${className}`}
        >
          <span className="min-w-0 flex-1 truncate text-left font-mono-code text-[13px]">
            {loading ? 'Loading models...' : activeDisplay}
          </span>
          <Icon name="chevron-down" size={16} className="shrink-0 text-[var(--text-muted)]" />
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={6}
          collisionPadding={12}
          style={{ transformOrigin: 'var(--radix-popover-content-transform-origin, top left)' }}
          className="du-menu z-50 w-[min(420px,calc(100vw-24px))] overflow-hidden rounded-[var(--radius-lg)] bg-[var(--surface)] shadow-[var(--elevation-popover)]"
        >
          <div className="flex items-center gap-2 border-b border-[var(--divider)] px-3 py-2.5">
            <Icon name="search" size={15} className="shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (customCandidate) commit(customCandidate);
                  else if (visible[0]) commit(visible[0].id);
                }
              }}
              placeholder="Search or enter model ID"
              className="min-w-0 flex-1 bg-transparent text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none"
            />
            {onRefresh && canRefresh ? (
              <button
                type="button"
                aria-label="Refresh model list"
                disabled={loading}
                onClick={onRefresh}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                <Icon name="refresh" size={14} className={loading ? 'animate-spin' : ''} />
              </button>
            ) : null}
          </div>

          <div className="max-h-72 overflow-y-auto overflow-x-hidden p-1.5">
            {customCandidate ? (
              <button
                type="button"
                onClick={() => commit(customCandidate)}
                className="flex w-full min-w-0 items-center justify-between gap-2 rounded-[var(--radius-md)] px-3 py-2.5 text-left text-[13px] text-[var(--accent-text)] hover:bg-[var(--surface-subtle)] cursor-pointer"
              >
                <span className="min-w-0 flex-1 truncate font-mono-code">
                  Use {customCandidate}
                </span>
                <Icon name="plus" size={14} className="shrink-0" />
              </button>
            ) : null}

            {visible.map((model) => {
              const isSelected = model.id === activeId;
              const { title, subtitle } = splitModelDisplay(model);
              return (
                <button
                  key={model.id}
                  type="button"
                  onClick={() => commit(model.id)}
                  className={`flex w-full min-w-0 items-center justify-between gap-3 rounded-[var(--radius-md)] px-3 py-2 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-[var(--surface-active)] text-[var(--text-primary)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]'
                  }`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{title}</span>
                    {subtitle ? (
                      <span className="block truncate font-mono-code text-[12px] text-[var(--text-muted)]">
                        {subtitle}
                      </span>
                    ) : null}
                  </span>
                  {isSelected ? (
                    <Icon name="check" size={15} className="shrink-0 text-[var(--accent)]" />
                  ) : null}
                </button>
              );
            })}

            {visible.length === 0 && !customCandidate ? (
              <div className="px-3 py-6 text-center text-[13px] text-[var(--text-muted)]">
                No matching models.
              </div>
            ) : null}

            {hiddenCount > 0 ? (
              <div className="px-3 py-2 text-center text-[12px] text-[var(--text-muted)]">
                Type to filter {hiddenCount} more
              </div>
            ) : null}
          </div>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
