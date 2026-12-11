import { Injectable, NgZone, inject } from '@angular/core';
import Lenis from 'lenis';

/**
 * Manages a single shared Lenis smooth-inertia scroll instance on window,
 * running its RAF loop outside Angular's zone for 60fps performance.
 */
@Injectable({
  providedIn: 'root'
})
export class SmoothScrollService {
  private readonly ngZone = inject(NgZone);
  private readonly activeKeys = new Set<string>();
  private lenis: Lenis | null = null;
  private rafId: number | null = null;

  acquire(key: string): void {
    this.activeKeys.add(key);
    if (!this.lenis) {
      this.start();
    }
  }

  release(key: string): void {
    this.activeKeys.delete(key);
    if (this.activeKeys.size === 0) {
      this.stop();
    }
  }

  private start(): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    this.ngZone.runOutsideAngular(() => {
      this.lenis = new Lenis({
        lerp: 0.1,
        smoothWheel: true,
        prevent: (node: HTMLElement) => {
          if (node === document.documentElement || node === document.body) {
            return false;
          }
          const style = window.getComputedStyle(node);
          const oy = style.overflowY;
          return (oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight;
        }
      });

      const raf = (time: number) => {
        if (!this.lenis) return;
        this.lenis.raf(time);
        this.rafId = requestAnimationFrame(raf);
      };
      this.rafId = requestAnimationFrame(raf);
    });
  }

  private stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.lenis) {
      this.lenis.destroy();
      this.lenis = null;
    }
  }
}
