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
import { captureOrigin, getDialogOriginOffset } from '../lib/originTracker';

// --- Button ---
export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'subtle' | 'danger' | 'ghost';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  icon?: IconName;
  iconClassName?: string;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  iconClassName = '',
  disabled,
  className = '',
  children,
  ...props
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium whitespace-nowrap shrink-0 rounded-full transition-[background-color,color,transform] duration-150 active:scale-[0.98] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100';
  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary: 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]',
    secondary: 'bg-[var(--surface-subtle)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]',
    subtle: 'bg-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)]',
    danger: 'bg-[var(--status-fail-soft)] text-[var(--status-fail)] hover:opacity-90',
    ghost: 'bg-transparent text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]',
  };
  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    sm: 'h-12 px-5 text-[14px]',
    md: 'h-12 px-6 text-[15px]',
    lg: 'h-14 px-7 text-[16px]',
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
        <Icon name={icon} size={16} className={iconClassName} />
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
      className={`h-12 w-full rounded-full bg-[var(--surface-subtle)] px-5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:bg-[var(--surface)] disabled:opacity-50 ${className}`}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  ({ className = '', ...props }, ref) => (
    <textarea
      ref={ref}
      className={`w-full rounded-[var(--radius-lg)] bg-[var(--surface-subtle)] px-4 py-3 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus:bg-[var(--surface)] disabled:opacity-50 ${className}`}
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

// --- Dialog (Radix, origin-aware from triggering button on desktop and mobile) ---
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
  const originOffsetRef = React.useRef<{ x: number; y: number }>({ x: 0, y: 16 });
  const prevOpenRef = React.useRef(false);

  // Compute trigger origin synchronously on open so frame 0 launches from the exact tapped button.
  if (open && !prevOpenRef.current) {
    originOffsetRef.current = getDialogOriginOffset(captureOrigin());
  }
  prevOpenRef.current = open;
  const originOffset = originOffsetRef.current;

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="du-overlay fixed inset-0 z-50 bg-black/45 transition-opacity" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          style={
            {
              '--du-dialog-origin-x': `${originOffset.x}px`,
              '--du-dialog-origin-y': `${originOffset.y}px`,
              transformOrigin: 'center center',
            } as React.CSSProperties
          }
          className={`du-dialog fixed inset-0 z-50 m-auto h-fit w-[calc(100vw-32px)] ${widthClass} max-h-[88dvh] overflow-y-auto rounded-[var(--radius-xl)] bg-[var(--surface)] p-6 shadow-[var(--elevation-overlay)]`}
        >
          <div className="mb-5 flex items-center justify-between gap-4">
            <DialogPrimitive.Title className="font-display text-[18px] font-semibold tracking-tight text-[var(--text-primary)]">
              {title}
            </DialogPrimitive.Title>
            <DialogPrimitive.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-12 w-12 items-center justify-center rounded-full text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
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
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = React.useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  React.useEffect(() => {
    const el = listRef.current;
    if (!el) return;

    const measure = () => {
      const active = el.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
      if (!active) {
        setIndicator((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      setIndicator({
        left: active.offsetLeft,
        width: active.offsetWidth,
        ready: true,
      });
    };

    measure();

    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(el, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-state'],
      childList: true,
      characterData: true,
    });

    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    resizeObserver?.observe(el);
    window.addEventListener('resize', measure);

    return () => {
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  return (
    <TabsPrimitive.List
      ref={listRef}
      className={`relative flex items-center gap-1 overflow-x-auto pb-1 ${className}`}
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-0 h-12 rounded-full bg-[var(--surface-active)] transition-[transform,width,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
        style={{
          transform: `translateX(${indicator.left}px)`,
          width: `${indicator.width}px`,
          opacity: indicator.ready ? 1 : 0,
        }}
      />
      {children}
    </TabsPrimitive.List>
  );
}

export function TabsTrigger({ value, children }: { value: string; children: React.ReactNode }) {
  return (
    <TabsPrimitive.Trigger
      value={value}
      className="relative z-10 h-12 px-3.5 sm:px-5 text-[14px] sm:text-[15px] font-medium whitespace-nowrap shrink-0 rounded-full text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)] data-[state=active]:bg-transparent data-[state=active]:text-[var(--text-primary)] cursor-pointer"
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
        className={`inline-flex h-12 min-w-0 max-w-full items-center justify-between gap-2 overflow-hidden rounded-full bg-[var(--surface-subtle)] px-5 text-[15px] font-medium text-[var(--text-primary)] hover:bg-[var(--surface-hover)] cursor-pointer whitespace-nowrap ${className}`}
      >
        <span className="min-w-0 flex-1 truncate text-left">
          <SelectPrimitive.Value placeholder={placeholder} />
        </span>
        <SelectPrimitive.Icon className="shrink-0">
          <Icon name="chevron-down" size={16} className="text-[var(--text-muted)]" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={6}
          collisionPadding={12}
          style={{ transformOrigin: 'var(--radix-select-content-transform-origin, top center)' }}
          className="du-menu z-50 max-h-72 min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-24px)] overflow-hidden rounded-[var(--radius-lg)] bg-[var(--surface)] p-1.5 shadow-[var(--elevation-popover)]"
        >
          <SelectPrimitive.Viewport className="w-full overflow-y-auto overflow-x-hidden">
            {options.map((opt) => (
              <SelectPrimitive.Item
                key={opt.value}
                value={opt.value}
                className="flex min-h-11 items-center justify-between gap-3 rounded-full px-4 py-2 text-[14px] text-[var(--text-primary)] outline-none cursor-pointer data-[highlighted]:bg-[var(--surface-subtle)]"
              >
                <span className="min-w-0 flex-1 truncate">
                  <SelectPrimitive.ItemText>{opt.label}</SelectPrimitive.ItemText>
                </span>
                <SelectPrimitive.ItemIndicator className="shrink-0">
                  <Icon name="check" size={15} className="text-[var(--accent)]" />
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
          collisionPadding={12}
          style={{ transformOrigin: 'var(--radix-dropdown-menu-content-transform-origin, top right)' }}
          className="du-menu z-50 min-w-[180px] rounded-[var(--radius-lg)] bg-[var(--surface)] p-1 shadow-[var(--elevation-popover)]"
        >
          {items.map((item) => (
            <DropdownPrimitive.Item
              key={item.label}
              onSelect={item.onSelect}
              className={`flex h-12 items-center gap-2.5 rounded-full px-4 text-[15px] outline-none cursor-pointer data-[highlighted]:bg-[var(--surface-subtle)] ${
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
      className="relative inline-flex h-12 w-14 shrink-0 items-center justify-center rounded-full bg-transparent cursor-pointer"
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
          collisionPadding={10}
          style={{ transformOrigin: 'var(--radix-tooltip-content-transform-origin, bottom center)' }}
          className="du-menu z-50 rounded-[var(--radius-sm)] bg-[var(--surface-inverted)] px-2.5 py-1.5 text-[12px] text-[var(--text-inverted)] shadow-[var(--elevation-popover)]"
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
          collisionPadding={12}
          style={{ transformOrigin: 'var(--radix-popover-content-transform-origin, top right)' }}
          className="du-menu z-50 w-72 rounded-[var(--radius-lg)] bg-[var(--surface)] p-4 shadow-[var(--elevation-popover)]"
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
      duration={tone === 'error' ? 8000 : 3500}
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
    lower === 'passed' || lower === 'approved' || lower === 'applied' || lower === 'active' || lower === 'ok' || lower === 'verified'
      ? 'text-[var(--status-pass)]'
      : lower === 'failed' || lower === 'critical' || lower === 'rejected' || lower === 'invalid key' || lower === 'out of credits' || lower === 'provider error'
        ? 'text-[var(--status-fail)]'
        : lower === 'needs review' || lower === 'high' || lower === 'warning' || lower === 'default' || lower === 'rate limited' || lower === 'model unavailable' || lower === 'saved (not tested)'
          ? 'text-[var(--status-warn)]'
          : lower === 'intentionally overridden' || lower === 'required'
            ? 'text-[var(--status-info)]'
            : 'text-[var(--status-neutral)]';

  return <span className={`font-medium whitespace-nowrap ${colorClass}`}>{status}</span>;
}

// --- Rolling Number (Design Bible Section 6 signature detail, < 500ms, respects reduced motion) ---
export function RollingNumber({
  value,
  prefix = '',
  suffix = '',
  duration = 360,
  className = '',
}: {
  value: number;
  prefix?: string;
  suffix?: string;
  duration?: number;
  className?: string;
}) {
  const safeTarget = Number.isFinite(value) ? value : 0;
  const [display, setDisplay] = React.useState(safeTarget);
  const currentRef = React.useRef(0);
  const didMountRef = React.useRef(false);

  React.useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || duration <= 0) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      didMountRef.current = true;
      return;
    }

    const from = didMountRef.current ? currentRef.current : 0;
    didMountRef.current = true;
    if (from === safeTarget) {
      currentRef.current = safeTarget;
      setDisplay(safeTarget);
      return;
    }

    const clampedDuration = Math.min(480, duration);
    let rafId = 0;
    const start = performance.now();

    const step = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / clampedDuration);
      const eased = 1 - Math.pow(1 - t, 3);
      const next = Math.round(from + (safeTarget - from) * eased);
      currentRef.current = next;
      setDisplay(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        currentRef.current = safeTarget;
        setDisplay(safeTarget);
      }
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [safeTarget, duration]);

  return (
    <span className={`tabular-nums ${className}`}>
      {prefix}
      {display}
      {suffix}
    </span>
  );
}

// --- Progress Bar ---
export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div
      className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="h-full rounded-full bg-[var(--accent)] transition-transform duration-200 origin-left"
        style={{ transform: `scaleX(${pct / 100})` }}
      />
    </div>
  );
}

// --- Empty State ---
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  icon = 'folders',
}: {
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: IconName;
}) {
  return (
    <div className="flex flex-col items-start gap-4 rounded-[var(--radius-lg)] bg-[var(--surface)] px-6 py-10">
      <Icon name={icon} size={22} className="text-[var(--text-muted)]" />
      <div className="flex flex-col gap-1.5">
        <p className="font-display text-[16px] font-semibold text-[var(--text-primary)]">{title}</p>
        {description ? (
          <p className="max-w-lg text-[14px] leading-relaxed text-[var(--text-secondary)]">{description}</p>
        ) : null}
      </div>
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
