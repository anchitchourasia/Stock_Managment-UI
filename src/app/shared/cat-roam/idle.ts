import type { NgZone } from '@angular/core';
import { effectiveIdleMs } from './config';

/**
 * Watches user activity outside Angular's zone and triggers onIdle/onWake without per-event timers.
 */
export class IdleWatcher {
  private last = performance.now();
  private idle = false;
  private lx = -1;
  private ly = -1;
  private iv = 0;
  private active = false;

  constructor(
    private readonly zone: NgZone,
    private readonly canRoam: () => boolean,
    private readonly onIdle: () => void,
    private readonly onWake: () => void
  ) {}

  private readonly bump = () => {
    this.last = performance.now();
    if (this.idle) {
      this.idle = false;
      this.onWake();
    }
  };

  private readonly onMove = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - this.lx, e.clientY - this.ly) < 2) return;
    this.lx = e.clientX;
    this.ly = e.clientY;
    this.bump();
  };

  start(): void {
    if (this.active || typeof window === 'undefined') return;
    this.active = true;
    this.last = performance.now();
    this.idle = false;

    this.zone.runOutsideAngular(() => {
      window.addEventListener('pointermove', this.onMove, { passive: true });
      for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
        window.addEventListener(ev, this.bump, { passive: true });
      }
      window.addEventListener('scroll', this.bump, { passive: true, capture: true });
      this.iv = window.setInterval(() => {
        if (!this.idle && performance.now() - this.last >= effectiveIdleMs() && this.canRoam()) {
          this.idle = true;
          this.onIdle();
        }
      }, 1000);
    });
  }

  forceIdle(): void {
    this.last = performance.now() - effectiveIdleMs() - 100;
    if (!this.idle && this.canRoam()) {
      this.idle = true;
      this.onIdle();
    }
  }

  markActivity(): void {
    this.bump();
  }

  resetIdleTimer(): void {
    this.last = performance.now();
    this.idle = false;
  }

  stop(): void {
    if (!this.active || typeof window === 'undefined') return;
    this.active = false;
    window.clearInterval(this.iv);
    this.iv = 0;
    window.removeEventListener('pointermove', this.onMove);
    for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
      window.removeEventListener(ev, this.bump);
    }
    window.removeEventListener('scroll', this.bump, true);
  }
}
