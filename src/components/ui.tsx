import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import * as SelectPrimitive from '@radix-ui/react-select';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import * as AccordionPrimitive from '@radix-ui/react-accordion';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import * as ToastPrimitive from '@radix-ui/react-toast';
import { Icon, type IconName } from './Icon';

// --- Button ---
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'subtle' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: IconName;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap shrink-0 rounded-[var(--radius-md)] transition-colors duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed';
  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]',
    secondary: 'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
    subtle: 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
    danger: 'bg-[var(--status-fail-soft)] text-[var(--status-fail)] hover:opacity-90',
    ghost: 'bg-transparent text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]',
  };
  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-11 px-3.5 text-[14px]',
    md: 'h-11 px-4 text-[15px]',
    lg: 'h-12 px-6 text-[16px]',
  };

  return (
    <button
      type={props.type ?? 'button'}
      disabled={disabled || loading}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {loading ? (
        <Icon name="refresh" size={16} className="animate-spin" />
      ) : icon ? (
        <Icon name={icon} size={16} />
      ) : null}
      {children}
    </button>
  );
}

// --- Inputs ---
export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className = '', ...props }, ref) => (
    <input
      ref={ref}
      className={`h-11 w-full rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3.5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:bg-[var(--surface)] disabled:opacity-50 ${className}`}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className = '', ...props }, ref) => (
    <textarea
      ref={ref}
      className={`w-full rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3.5 py-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:bg-[var(--surface)] disabled:opacity-50 ${className}`}
      {...props}
    />
  ),
);
Textarea.displayName = 'Textarea';

export function Field({
  label,
  htmlFor,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={htmlFor} className="text-[14px] font-medium text-[var(--text-secondary)]">
        {label}
      </label>
      {children}
      {error ? (
        <span className="text-[13px] text-[var(--status-fail)]" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

// --- Dialog (Radix) ---
export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  widthClass = 'max-w-xl',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: React.ReactNode;
  widthClass?: string;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/45 transition-opacity" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className={`fixed left-1/2 top-1/2 z-50 w-[calc(100vw-32px)] ${widthClass} max-h-[88vh] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 shadow-[var(--elevation-overlay)]`}
        >
          <div className="mb-5 flex items-center justify-between gap-4">
            <DialogPrimitive.Title className="font-display text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-11 w-11 items-center justify-center rounded-[var(--radius-md)] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Icon name="x" size={18} />
              </button>
            </DialogPrimitive.Close>
          </div>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

// --- Tabs (Radix) ---
export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <TabsPrimitive.List
      className={`flex items-center gap-1 overflow-x-auto pb-1 ${className}`}
    >
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="h-11 px-4 text-[14px] font-medium whitespace-nowrap shrink-0 rounded-[var(--radius-md)] text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] data-[state=active]:bg-[var(--surface-active)] data-[state=active]:text-[var(--text-primary)] cursor-pointer"
    >
      {children}
    </TabsPrimitive.Trigger>
  );
}

// --- Select (Radix) ---
export function Select({
  value,
  onValueChange,
  options,
  ariaLabel,
  placeholder = 'Select',
  className = '',
}: {
  value: string;
  onValueChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
  ariaLabel: string;
  placeholder?: string;
  className?: string;
}) {
  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={`inline-flex h-11 items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--surface-subtle)] px-3.5 text-[14px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer whitespace-nowrap shrink-0 ${className}`}
      >
        <SelectPrimitive.Value placeholder={placeholder} />
        <SelectPrimitive.Icon>
          <Icon name="chevron-down" size={15} className="text-[var(--text-muted)]" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-50 max-h-64 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-[var(--radius-lg)] bg-[var(--surface)] p-1 shadow-[var(--elevation-popover)]"
        >
          <SelectPrimitive.Viewport>
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                className="flex h-11 items-center justify-between gap-3 rounded-[var(--radius-sm)] px-3 text-[14px] text-[var(--text-primary)] outline-none cursor-pointer data-[highlighted]:bg-[var(--surface-subtle)]"
              >
                <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator>
                  <Icon name="check" size={14} className="text-[var(--accent)]" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

// --- DropdownMenu (Radix) ---
export function DropdownMenu({
  trigger,
  items,
}: {
  trigger: React.ReactNode;
  items: Array<{ label: string; icon?: IconName; danger?: boolean; onSelect: () => void }>;
}) {
  return (
    <DropdownPrimitive.Root>
      <DropdownPrimitive.Trigger asChild>{trigger}</DropdownPrimitive.Trigger>
      <DropdownPrimitive.Portal>
        <DropdownPrimitive.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-[180px] rounded-[var(--radius-lg)] bg-[var(--surface)] p-1 shadow-[var(--elevation-popover)]"
        >
          {items.map((item) => (
            <DropdownPrimitive.Item
              key={item.label}
              onSelect={item.onSelect}
              className={`flex h-11 items-center gap-2.5 rounded-[var(--radius-sm)] px-3 text-[14px] outline-none cursor-pointer data-[highlighted]:bg-[var(--surface-subtle)] ${
                item.danger ? 'text-[var(--status-fail)]' : 'text-[var(--text-primary)]'
              }`}
            >
              {item.icon ? <Icon name={item.icon} size={15} /> : null}
              <span>{item.label}</span>
            </DropdownPrimitive.Item>
          ))}
        </DropdownPrimitive.Content>
      </DropdownPrimitive.Portal>
    </DropdownPrimitive.Root>
  );
}

// --- Accordion (Radix) ---
export const Accordion = AccordionPrimitive.Root;
export const AccordionItem = AccordionPrimitive.Item;

export function AccordionTrigger({ children }: { children: React.ReactNode }) {
  return (
    <AccordionPrimitive.Header>
      <AccordionPrimitive.Trigger className="group flex w-full items-center justify-between gap-4 py-3 text-left text-[14px] font-medium text-[var(--text-primary)] cursor-pointer hover:text-[var(--accent)]">
        <span className="min-w-0 flex-1">{children}</span>
        <Icon
          name="chevron-down"
          size={16}
          className="text-[var(--text-muted)] transition-transform duration-150 group-data-[state=open]:rotate-180"
        />
      </AccordionPrimitive.Trigger>
    </AccordionPrimitive.Header>
  );
}

export function AccordionContent({ children }: { children: React.ReactNode }) {
  return (
    <AccordionPrimitive.Content className="pb-4 text-[13px] text-[var(--text-secondary)]">
      {children}
    </AccordionPrimitive.Content>
  );
}

// --- Switch (Radix) ---
export function Switch({
  checked,
  onCheckedChange,
  label,
}: {
  checked: boolean;
  onCheckedChange: (val: boolean) => void;
  label: string;
}) {
  return (
    <SwitchPrimitive.Root
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={label}
      className="relative inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-[var(--radius-md)] bg-transparent cursor-pointer"
    >
      <span
        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
          checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-active)]'
        }`}
      >
        <SwitchPrimitive.Thumb className="block h-5 w-5 translate-x-0.5 rounded-full bg-white transition-transform data-[state=checked]:translate-x-[22px]" />
      </span>
    </SwitchPrimitive.Root>
  );
}

// --- Tooltip (Radix) ---
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return <TooltipPrimitive.Provider delayDuration={250}>{children}</TooltipPrimitive.Provider>;
}

export function Tooltip({ content, children }: { content: string; children: React.ReactNode }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          sideOffset={6}
          className="z-50 rounded-[var(--radius-sm)] bg-[var(--surface-inverted)] px-2.5 py-1.5 text-[12px] text-[var(--text-inverted)] shadow-[var(--elevation-popover)]"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

// --- Popover (Radix) ---
export function Popover({
  trigger,
  children,
}: {
  trigger: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>{trigger}</PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="end"
          sideOffset={6}
          className="z-50 w-72 rounded-[var(--radius-lg)] bg-[var(--surface)] p-4 shadow-[var(--elevation-popover)]"
        >
          {children}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

// --- Toast (Radix) ---
export function ToastBanner({
  open,
  onOpenChange,
  title,
  tone = 'neutral',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  tone?: 'neutral' | 'success' | 'error';
}) {
  const toneClass =
    tone === 'success'
      ? 'bg-[var(--status-pass-soft)] text-[var(--status-pass)]'
      : tone === 'error'
        ? 'bg-[var(--status-fail-soft)] text-[var(--status-fail)]'
        : 'bg-[var(--surface-inverted)] text-[var(--text-inverted)]';
  return (
    <ToastPrimitive.Root
      open={open}
      onOpenChange={onOpenChange}
      duration={3500}
      className={`fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-[var(--radius-lg)] px-4 py-3 text-[13px] font-medium shadow-[var(--elevation-overlay)] ${toneClass}`}
    >
      <ToastPrimitive.Title>{title}</ToastPrimitive.Title>
      <ToastPrimitive.Close asChild>
        <button type="button" aria-label="Dismiss notification" className="cursor-pointer opacity-75 hover:opacity-100">
          <Icon name="x" size={14} />
        </button>
      </ToastPrimitive.Close>
    </ToastPrimitive.Root>
  );
}

export const ToastProvider = ToastPrimitive.Provider;
export const ToastViewport = () => <ToastPrimitive.Viewport />;

// --- Status Text (Unboxed, Zero Pills, Color + Text Label) ---
export function StatusText({ status }: { status: string }) {
  const lower = status.toLowerCase();
  const colorClass =
    lower === 'passed' || lower === 'approved' || lower === 'applied' || lower === 'active' || lower === 'ok'
      ? 'text-[var(--status-pass)]'
      : lower === 'failed' || lower === 'critical' || lower === 'rejected'
        ? 'text-[var(--status-fail)]'
        : lower === 'needs review' || lower === 'high' || lower === 'warning' || lower === 'default'
          ? 'text-[var(--status-warn)]'
          : lower === 'intentionally overridden' || lower === 'required'
            ? 'text-[var(--status-info)]'
            : 'text-[var(--status-neutral)]';

  return <span className={`font-medium whitespace-nowrap ${colorClass}`}>{status}</span>;
}

// --- Progress Bar ---
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className="h-2 w-full overflow-hidden rounded-[var(--radius-sm)] bg-[var(--surface-subtle)]"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="h-full bg-[var(--accent)] transition-transform duration-200 origin-left"
        style={{ transform: `scaleX(${pct / 100})` }}
      />
    </div>
  );
}

// --- Empty State ---
export function EmptyState({
  title,
  actionLabel,
  onAction,
  icon = 'folders',
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: IconName;
}) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-[var(--radius-lg)] bg-[var(--surface)] px-6 py-10">
      <Icon name={icon} size={22} className="text-[var(--text-muted)]" />
      <p className="font-display text-[16px] font-semibold text-[var(--text-primary)]">{title}</p>
      {actionLabel && onAction ? (
        <Button variant="primary" size="md" onClick={onAction}>
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
}

// --- Skeleton Rows ---
export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-11 w-full rounded-[var(--radius-md)] bg-[var(--surface-subtle)]" />
      ))}
    </div>
  );
}

// --- Error Boundary ---
export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected application error.' };
  }

  render() {
    if (this.state.hasError) {
      let readable = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed.error && parsed.operationType) {
          readable = `Database ${parsed.operationType} error at ${parsed.path || 'unknown'}: ${parsed.error}`;
        }
      } catch {
        // Keep raw message.
      }
      return (
        <div className="min-h-screen bg-[var(--canvas)] p-8 text-[var(--text-primary)]">
          <div className="mx-auto max-w-xl rounded-[var(--radius-lg)] bg-[var(--surface)] p-6">
            <h1 className="font-display text-[20px] font-semibold">Application Error</h1>
            <p className="mt-2 font-mono-code text-[13px] text-[var(--status-fail)] break-words">{readable}</p>
            <Button className="mt-5" variant="primary" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
