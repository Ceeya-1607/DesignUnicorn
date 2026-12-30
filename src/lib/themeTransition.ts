import { flushSync } from 'react-dom';
import type React from 'react';

export interface RippleOrigin {
  x: number;
  y: number;
}

export function resolveRippleOrigin(event?: React.MouseEvent<HTMLElement> | null): RippleOrigin {
  if (typeof window === 'undefined') {
    return { x: 0, y: 0 };
  }
  if (event) {
    if (event.clientX > 0 || event.clientY > 0) {
      return { x: event.clientX, y: event.clientY };
    }
    const rect = event.currentTarget?.getBoundingClientRect?.();
    if (rect && (rect.width > 0 || rect.height > 0)) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
  }
  return { x: window.innerWidth - 40, y: 32 };
}

export function computeMaxRippleRadius(origin: RippleOrigin, viewportWidth: number, viewportHeight: number): number {
  const dx = Math.max(origin.x, viewportWidth - origin.x);
  const dy = Math.max(origin.y, viewportHeight - origin.y);
  return Math.ceil(Math.hypot(dx, dy));
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function applyThemeClassImmediate(nextTheme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (nextTheme === 'dark') root.classList.add('dark');
  else root.classList.remove('dark');
}

function playFallbackRipple(origin: RippleOrigin, maxRadius: number, nextTheme: 'light' | 'dark'): void {
  if (typeof document === 'undefined') return;
  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  const tint = nextTheme === 'dark' ? 'rgba(11, 14, 19, 0.42)' : 'rgba(238, 240, 244, 0.48)';
  overlay.style.cssText = [
    'position:fixed',
    'inset:0',
    'z-index:9998',
    'pointer-events:none',
    `background:${tint}`,
    `clip-path:circle(0px at ${origin.x}px ${origin.y}px)`,
  ].join(';');
  document.body.appendChild(overlay);

  const anim = overlay.animate(
    [
      { clipPath: `circle(0px at ${origin.x}px ${origin.y}px)`, opacity: 0.9 },
      { clipPath: `circle(${maxRadius}px at ${origin.x}px ${origin.y}px)`, opacity: 0 },
    ],
    { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
  );
  anim.onfinish = () => overlay.remove();
  anim.oncancel = () => overlay.remove();
}

export function triggerThemeRipple(
  nextTheme: 'light' | 'dark',
  commitTheme: () => void,
  event?: React.MouseEvent<HTMLElement> | null,
): void {
  if (typeof document === 'undefined' || typeof window === 'undefined' || prefersReducedMotion()) {
    applyThemeClassImmediate(nextTheme);
    commitTheme();
    return;
  }

  const origin = resolveRippleOrigin(event);
  const maxRadius = computeMaxRippleRadius(origin, window.innerWidth, window.innerHeight);

  const docWithTransition = document as Document & {
    startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> };
  };

  if (typeof docWithTransition.startViewTransition === 'function') {
    const transition = docWithTransition.startViewTransition(() => {
      flushSync(() => {
        commitTheme();
      });
      applyThemeClassImmediate(nextTheme);
    });

    void transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${origin.x}px ${origin.y}px)`,
              `circle(${maxRadius}px at ${origin.x}px ${origin.y}px)`,
            ],
          },
          {
            duration: 500,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      })
      .catch(() => {
        // Ignore interrupted view transitions (e.g., rapid double clicks).
      });
    return;
  }

  applyThemeClassImmediate(nextTheme);
  commitTheme();
  if (typeof Element.prototype.animate === 'function') {
    playFallbackRipple(origin, maxRadius, nextTheme);
  }
}
