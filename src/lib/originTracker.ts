export interface TriggerOrigin {
  x: number;
  y: number;
  left: number;
  top: number;
  width: number;
  height: number;
  timestamp: number;
}

let lastOrigin: TriggerOrigin | null = null;
let listenerBound = false;

function recordElement(el: Element | null | undefined): TriggerOrigin | null {
  if (!el || typeof window === 'undefined') return null;
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return null;
  const origin: TriggerOrigin = {
    x: Math.round(rect.left + rect.width / 2),
    y: Math.round(rect.top + rect.height / 2),
    left: Math.round(rect.left),
    top: Math.round(rect.top),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
    timestamp: Date.now(),
  };
  lastOrigin = origin;
  return origin;
}

function handleGlobalPointer(event: Event): void {
  const rawTarget = event.target as HTMLElement | null;
  const trigger = rawTarget?.closest?.('button, a, [role="button"], [role="tab"], [role="menuitem"]');
  if (trigger) {
    recordElement(trigger);
  }
}

export function ensureOriginListener(): void {
  if (listenerBound || typeof window === 'undefined') return;
  listenerBound = true;
  window.addEventListener('pointerdown', handleGlobalPointer, { capture: true, passive: true });
  window.addEventListener('touchstart', handleGlobalPointer, { capture: true, passive: true });
  window.addEventListener('click', handleGlobalPointer, { capture: true, passive: true });
}

// Bind immediately when imported on the client so even the very first tap is captured.
ensureOriginListener();

export function captureOrigin(source?: HTMLElement | Event | { currentTarget?: EventTarget | null } | null): TriggerOrigin | null {
  ensureOriginListener();
  if (!source) return lastOrigin;
  if (typeof HTMLElement !== 'undefined' && source instanceof HTMLElement) {
    return recordElement(source) ?? lastOrigin;
  }
  const current = (source as { currentTarget?: EventTarget | null }).currentTarget;
  if (current && typeof Element !== 'undefined' && current instanceof Element) {
    return recordElement(current) ?? lastOrigin;
  }
  const target = (source as Event).target;
  if (target && typeof Element !== 'undefined' && target instanceof Element) {
    const trigger = target.closest('button, a, [role="button"], [role="tab"], [role="menuitem"]') ?? target;
    return recordElement(trigger) ?? lastOrigin;
  }
  return lastOrigin;
}

export function getLastTriggerOrigin(maxAgeMs = 1500): TriggerOrigin | null {
  if (!lastOrigin) return null;
  if (Date.now() - lastOrigin.timestamp > maxAgeMs) return null;
  return lastOrigin;
}

export function getDialogOriginOffset(origin?: TriggerOrigin | null): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 0, y: 12 };
  const resolved = origin ?? getLastTriggerOrigin();
  if (!resolved) return { x: 0, y: 12 };
  const vw = window.innerWidth || 360;
  const vh = window.innerHeight || 640;
  const dx = Math.round(resolved.x - vw / 2);
  const dy = Math.round(resolved.y - vh / 2);
  return {
    x: Math.max(-vw * 0.48, Math.min(vw * 0.48, dx)),
    y: Math.max(-vh * 0.48, Math.min(vh * 0.48, dy)),
  };
}

export function getViewportOriginPoint(origin?: TriggerOrigin | null): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 180, y: 320 };
  const resolved = origin ?? getLastTriggerOrigin();
  if (!resolved) {
    return { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) };
  }
  return {
    x: Math.max(0, Math.min(window.innerWidth, resolved.x)),
    y: Math.max(0, Math.min(window.innerHeight, resolved.y)),
  };
}
