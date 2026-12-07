import gsap from 'gsap';
import { useEffect, type RefObject } from 'react';

/**
 * Staged entrance animation on mount/view switch.
 * Always wrapped in gsap.matchMedia() so reduced-motion users get a crisp opacity fade
 * and React StrictMode cleanups never leave elements stuck hidden.
 */
export function useStagedEntrance(
  containerRef: RefObject<HTMLElement | null>,
  triggerKey: string,
  selector = '[data-gsap-enter]',
): void {
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const targets = root.querySelectorAll(selector);
      if (targets.length === 0) return;

      gsap.from(targets, {
        y: 12,
        opacity: 0,
        filter: 'blur(4px)',
        duration: 0.3,
        stagger: 0.08,
        ease: 'power2.out',
        clearProps: 'transform,filter,opacity',
      });
    });

    mm.add('(prefers-reduced-motion: reduce)', () => {
      const targets = root.querySelectorAll(selector);
      if (targets.length === 0) return;

      gsap.from(targets, {
        opacity: 0,
        duration: 0.15,
        clearProps: 'opacity',
      });
    });

    return () => {
      mm.revert();
    };
  }, [containerRef, selector, triggerKey]);
}

/**
 * Smoothly tweens a numeric KPI counter from 0 to targetValue.
 */
export function useAnimatedCounter(
  elRef: RefObject<HTMLElement | null>,
  targetValue: number,
): void {
  useEffect(() => {
    const el = elRef.current;
    if (!el) return;

    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      const counter = { value: 0 };
      gsap.to(counter, {
        value: targetValue,
        duration: 0.45,
        ease: 'power2.out',
        onUpdate: () => {
          el.textContent = String(Math.round(counter.value));
        },
      });
    });

    mm.add('(prefers-reduced-motion: reduce)', () => {
      el.textContent = String(targetValue);
    });

    return () => {
      mm.revert();
    };
  }, [elRef, targetValue]);
}

/**
 * Drawer slide-in entrance when opened.
 */
export function useDrawerEntrance(
  panelRef: RefObject<HTMLElement | null>,
  isOpen: boolean,
  triggerKey: string | null,
): void {
  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !isOpen) return;

    const mm = gsap.matchMedia();

    mm.add('(prefers-reduced-motion: no-preference)', () => {
      gsap.from(panel, {
        x: 32,
        opacity: 0,
        duration: 0.24,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
    });

    mm.add('(prefers-reduced-motion: reduce)', () => {
      gsap.from(panel, {
        opacity: 0,
        duration: 0.12,
        clearProps: 'opacity',
      });
    });

    return () => {
      mm.revert();
    };
  }, [panelRef, isOpen, triggerKey]);
}
