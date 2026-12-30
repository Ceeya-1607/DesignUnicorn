import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import FOG, { type VantaEffectInstance } from 'vanta/dist/vanta.fog.min';

interface AmbientBackgroundProps {
  theme: 'light' | 'dark';
}

/**
 * Login-only animated WebGL background powered by Vanta.js FOG (open-source, Three.js).
 * Configured with high clarity in both Light mode and Dark mode, respecting prefers-reduced-motion.
 */
export function AmbientBackground({ theme }: AmbientBackgroundProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const effectRef = useRef<VantaEffectInstance | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const reducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const palette =
      theme === 'dark'
        ? {
            baseColor: 0x0b0e13,
            lowlightColor: 0x0f1f40,
            midtoneColor: 0x1d4ed8,
            highlightColor: 0x60a5fa,
            blurFactor: 0.62,
          }
        : {
            baseColor: 0xeef0f4,
            lowlightColor: 0xcbd5e1,
            midtoneColor: 0x3b82f6,
            highlightColor: 0x93c5fd,
            blurFactor: 0.58,
          };

    try {
      effectRef.current?.destroy();
      effectRef.current = FOG({
        el,
        THREE,
        mouseControls: !reducedMotion,
        touchControls: !reducedMotion,
        gyroControls: false,
        minHeight: 200,
        minWidth: 200,
        speed: reducedMotion ? 0 : 1.15,
        zoom: 1.0,
        ...palette,
      });
    } catch {
      effectRef.current = null;
    }

    const handleResize = () => {
      effectRef.current?.resize?.();
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      effectRef.current?.destroy();
      effectRef.current = null;
    };
  }, [theme]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden"
    />
  );
}
