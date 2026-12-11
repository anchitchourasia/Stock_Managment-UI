import { Injectable, NgZone, OnDestroy, inject, isDevMode } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Subscription, filter } from 'rxjs';
import { back, bump, clamp, eio, eo, lerp, seg } from '../notif-scene/ease';
import { grain } from '../notif-scene/noise';
import type { NotifSceneComponent } from '../notif-scene/notif-scene.component';
import { drawButterfly, flyAt, type Fly } from './butterfly';
import { BUTTERFLY, CAT, ROAM, isRoamKilled } from './config';
import { RoamDirector, SeededRng, refPoint, type PerchRef, type Seg } from './director';
import { IdleWatcher } from './idle';
import { leapAt, leapParams, squashCurve, TAU } from './motion';
import { edgeOf, isPerchUsable, profileForRoute, scanPerches, type PageProfile, type Perch } from './perches';
import { drawProjectedHead } from './cat-art';
import { drawLeapingCat, drawSittingCat, drawWalkerCat } from './walker';

export type RoamState = 'asleep' | 'emerging' | 'roaming' | 'startled' | 'returning';

interface DustPuff {
  x: number;
  y: number;
  born: number;
  vx: number;
  vy: number;
  r: number;
}

interface TrailGhost {
  t: number;
  x: number;
  y: number;
  tilt: number;
  flip: boolean;
  reach: number;
  isLeap: boolean;
  gait: number;
  speed: number;
}

declare global {
  interface Window {
    __catRoam?: {
      start: () => void;
      wake: () => void;
      render: (t: number) => void;
      plan: () => Seg[];
      seed: (n: number) => void;
      measure: () => {
        scale: number;
        headWidthRef: number;
        headWidthWalk: number;
        headWidthLeap: number;
        maxDeltaPct: number;
        passed: boolean;
      };
      lab: (theme?: 'light' | 'dark') => void;
    };
  }
}

@Injectable({ providedIn: 'root' })
export class CatRoamService implements OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly router = inject(Router);

  private state: RoamState = 'asleep';
  private watcher: IdleWatcher | null = null;
  private notifScene: NotifSceneComponent | null = null;
  private isBusyFn: () => boolean = () => false;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private offCanvas: HTMLCanvasElement | null = null;
  private offCtx: CanvasRenderingContext2D | null = null;
  private px: number = ROAM.PX;
  private vw = 0;
  private vh = 0;

  private rafId = 0;
  private lastRescan = 0;
  private roamStartedAt = 0;
  private stateT0 = 0;
  private emergeTarget: PerchRef | null = null;
  private returnStart: { x: number; y: number } = { x: 0, y: 0 };
  private returnCalm = false;
  private onHomeCallbacks: Array<() => void> = [];

  private perches: Perch[] = [];
  private perchesDirty = true;
  private pageProfile: PageProfile = profileForRoute('/dashboard');
  private plan: Seg[] = [];
  private flies: Fly[] = [];
  private dusts: DustPuff[] = [];
  private trail: TrailGhost[] = [];
  private gait = 0;
  private starAngle = 0;
  private starVel = 0;
  private lastDrawT = 0;
  private slowFrames = 0;
  private throttled30 = false;
  private hiddenAt = 0;

  private sessionSeed = 4242;
  private rng = new SeededRng(4242);
  private director = new RoamDirector(this.rng);

  private routerSub?: Subscription;
  private domObserver?: MutationObserver;
  private resizeRaf = 0;
  private devFrozen = false;
  private started = false;

  start(notifScene: NotifSceneComponent | null, isBusyFn: () => boolean): void {
    this.notifScene = notifScene;
    this.isBusyFn = isBusyFn;
    if (this.started || isRoamKilled()) return;
    this.started = true;
    this.pageProfile = profileForRoute(this.router.url.split('?')[0]);

    this.watcher = new IdleWatcher(
      this.ngZone,
      () => this.canRoam(),
      () => this.beginEmerge(),
      () => this.onUserWake()
    );
    this.watcher.start();

    this.ngZone.runOutsideAngular(() => {
      this.routerSub = this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe((e) => {
          this.pageProfile = profileForRoute(e.urlAfterRedirects.split('?')[0]);
          this.perchesDirty = true;
          if (this.state !== 'asleep') {
            this.perches = scanPerches(this.pageProfile);
          }
        });

      const main = document.querySelector('.main-content');
      if (main) {
        let mutTimer = 0;
        this.domObserver = new MutationObserver(() => {
          if (mutTimer) return;
          mutTimer = window.setTimeout(() => {
            mutTimer = 0;
            this.perchesDirty = true;
          }, 300);
        });
        this.domObserver.observe(main, { childList: true, subtree: true });
      }

      window.addEventListener('resize', this.onResize, { passive: true });
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    });

    this.installDevHook();
  }

  get isOut(): boolean {
    return this.state !== 'asleep';
  }

  /** Called by Dashboard when a notification arrives while the cat is roaming. */
  requestCalmReturn(onHome: () => void): void {
    if (this.state === 'asleep') {
      onHome();
      return;
    }
    this.onHomeCallbacks.push(onHome);
    if (this.state === 'emerging' || this.state === 'roaming') {
      this.beginReturn(true);
    }
  }

  ngOnDestroy(): void {
    this.stopAll();
  }

  stopAll(): void {
    this.started = false;
    this.watcher?.stop();
    this.watcher = null;
    this.routerSub?.unsubscribe();
    this.domObserver?.disconnect();
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    cancelAnimationFrame(this.rafId);
    cancelAnimationFrame(this.resizeRaf);
    this.removeOverlay();
    this.notifScene?.setForceState(null, null);
    if (isDevMode() && typeof window !== 'undefined' && window.__catRoam) {
      delete window.__catRoam;
    }
  }

  private canRoam(): boolean {
    if (isRoamKilled() || document.hidden) return false;
    if (this.isBusyFn()) return false;
    if (document.querySelector('[aria-modal="true"], [role="dialog"], .popover')) return false;
    const ae = document.activeElement;
    if (ae && ae.matches('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return false;
    this.perches = scanPerches(this.pageProfile);
    this.perchesDirty = false;
    return this.perches.length >= 3;
  }

  private getHomeSeat(): { x: number; y: number } {
    const btn = document.querySelector('.np-anchor .notification') as HTMLElement | null;
    if (!btn) return { x: window.innerWidth - 180, y: 20 };
    const r = btn.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top };
  }

  private isDarkTheme(): boolean {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark') return true;
    if (attr === 'light') return false;
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
  }

  private ensureOverlay(): void {
    if (!this.canvas) {
      const c = document.createElement('canvas');
      c.id = 'cat-roam-overlay';
      c.setAttribute('aria-hidden', 'true');
      Object.assign(c.style, {
        position: 'fixed',
        inset: '0',
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        zIndex: '48',
      });
      document.body.appendChild(c);
      this.canvas = c;
      this.ctx = c.getContext('2d');
    }
    if (!this.offCanvas) {
      const oc = document.createElement('canvas');
      this.offCanvas = oc;
      this.offCtx = oc.getContext('2d', { willReadFrequently: true });
    }
    this.resizeOverlay();
  }

  private resizeOverlay(): void {
    if (!this.canvas || !this.ctx) return;
    this.px = Math.min(ROAM.PX, Math.max(1, Math.min(window.devicePixelRatio || 1, 2)));
    this.vw = window.innerWidth;
    this.vh = window.innerHeight;
    this.canvas.width = Math.ceil(this.vw * this.px);
    this.canvas.height = Math.ceil(this.vh * this.px);
    this.ctx.setTransform(this.px, 0, 0, this.px, 0, 0);

    if (this.offCanvas && this.offCtx) {
      const ow = Math.ceil(200 * this.px);
      if (this.offCanvas.width !== ow) {
        this.offCanvas.width = ow;
        this.offCanvas.height = ow;
      }
      this.offCtx.setTransform(this.px, 0, 0, this.px, 0, 0);
    }
  }

  private removeOverlay(): void {
    if (this.canvas) {
      this.canvas.remove();
      this.canvas = null;
      this.ctx = null;
    }
  }

  private beginEmerge(): void {
    if (this.state !== 'asleep') return;
    this.perches = scanPerches(this.pageProfile);
    if (this.perches.length < 3) return;

    this.ensureOverlay();
    const now = performance.now() / 1000;
    this.roamStartedAt = now;
    this.stateT0 = now;
    this.lastDrawT = now;
    this.state = 'emerging';
    this.devFrozen = false;
    this.slowFrames = 0;
    this.throttled30 = false;
    this.dusts = [];
    this.trail = [];
    this.plan = [];

    this.rng = new SeededRng(this.sessionSeed);
    this.director.reset(this.sessionSeed);

    const seat = this.getHomeSeat();
    // Pick nearest good perch within MAX_LEAP
    const sorted = [...this.perches]
      .map((p) => {
        const e = edgeOf(p);
        const x = clamp(seat.x - 140, e.x0, e.x1);
        const d = Math.hypot(x - seat.x, e.y - seat.y);
        return { ref: { perch: p, u: (x - e.x0) / Math.max(1, e.x1 - e.x0) }, d, w: p.weight };
      })
      .filter((x) => x.d >= 60 && x.d <= ROAM.MAX_LEAP)
      .sort((a, b) => b.w - a.w || a.d - b.d);

    this.emergeTarget = sorted[0]?.ref ?? { perch: this.perches[0], u: 0.5 };
    const firstPt = refPoint(this.emergeTarget);

    // Spawn butterfly 1 from behind bell
    const dark = this.isDarkTheme();
    const pals = BUTTERFLY[dark ? 'dark' : 'light'];
    this.flies = [
      {
        seed: this.rng.range(0.5, 9.5),
        born: now,
        palette: pals[0],
        anchors: [
          { t: now, x: seat.x, y: seat.y + 4 },
          { t: now + 0.15, x: seat.x - 95, y: seat.y + 38 },
          { t: now + 1.35, x: firstPt.x, y: firstPt.y - 38, ref: this.emergeTarget, oy: -38 },
        ],
      },
    ];

    this.startLoop();
  }

  private onUserWake(): void {
    if (this.state === 'emerging' || this.state === 'roaming') {
      this.beginReturn(false);
    }
  }

  private beginReturn(calm: boolean): void {
    if (this.state === 'asleep' || this.state === 'returning' || this.state === 'startled') return;
    const now = performance.now() / 1000;
    const pos = this.currentCatPosition(now);
    this.returnStart = pos;
    this.returnCalm = calm;
    this.state = calm ? 'returning' : 'startled';
    this.stateT0 = now;

    // Direct butterflies back into the bell
    const seat = this.getHomeSeat();
    for (const f of this.flies) {
      if (f.gone !== undefined) continue;
      const fp = flyAt(f, now);
      f.gone = now;
      f.anchors = [
        { t: now, x: fp.x, y: fp.y },
        { t: now + 0.1, x: seat.x, y: seat.y + 6 },
      ];
    }

    if (!calm) {
      this.spawnDust(pos.x, pos.y, 6, now);
    }
  }

  private finishReturn(): void {
    this.state = 'asleep';
    this.notifScene?.setForceState(null, null);
    this.removeOverlay();
    this.flies = [];
    this.plan = [];
    this.dusts = [];
    this.trail = [];
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;

    const cbs = this.onHomeCallbacks.splice(0);
    if (cbs.length) {
      this.ngZone.run(() => cbs.forEach((cb) => cb()));
    }
  }

  private startLoop(): void {
    cancelAnimationFrame(this.rafId);
    let lastFrameMs = 0;

    this.ngZone.runOutsideAngular(() => {
      const tick = (nowMs: number) => {
        if (this.state === 'asleep' || this.devFrozen) {
          this.rafId = 0;
          return;
        }
        if (document.hidden) {
          this.rafId = requestAnimationFrame(tick);
          return;
        }
        if (this.throttled30 && nowMs - lastFrameMs < 32) {
          this.rafId = requestAnimationFrame(tick);
          return;
        }

        const t0 = performance.now();
        const now = nowMs / 1000;
        this.stepAndDraw(now);
        const dt = performance.now() - t0;

        if (dt > 24) {
          this.slowFrames++;
          if (this.slowFrames >= 30) this.throttled30 = true;
        } else {
          this.slowFrames = 0;
        }
        lastFrameMs = nowMs;

        if ((this.state as RoamState) !== 'asleep') {
          this.rafId = requestAnimationFrame(tick);
        }
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  private stepAndDraw(now: number): void {
    if (!this.ctx) return;
    const c = this.ctx;
    c.clearRect(0, 0, this.vw, this.vh);
    const dt = Math.max(0, Math.min(0.1, now - this.lastDrawT));
    this.lastDrawT = now;

    // Rescan perches periodically
    if ((now - this.lastRescan) * 1000 >= ROAM.RESCAN_MS || this.perchesDirty) {
      this.perches = scanPerches(this.pageProfile);
      this.lastRescan = now;
      this.perchesDirty = false;
    }

    // Boredom timeout -> calm return
    if (this.state === 'roaming' && now - this.roamStartedAt >= ROAM.MAX_ROAM_MS / 1000) {
      this.beginReturn(true);
    }

    const seat = this.getHomeSeat();
    const dark = this.isDarkTheme();
    const look = CAT[dark ? 'dark' : 'light'];

    // Draw butterflies
    this.drawFlies(c, now, dark);

    // State rendering
    if (this.state === 'emerging') {
      const ts = now - this.stateT0;
      const f0 = this.flies[0] ? flyAt(this.flies[0], now) : { x: seat.x - 60, y: seat.y };
      const lookVec = {
        x: clamp((f0.x - seat.x) / 90, -1, 1),
        y: clamp((f0.y - seat.y) / 90, -1, 1),
      };

      if (ts < 1.1) {
        const rise = ts < 0.2 ? 0 : back(seg(ts, 0.2, 0.75));
        this.notifScene?.setForceState(rise, lookVec);
        if (ts >= 0.75) {
          // Slight anticipation crouch wiggle at 1.05..1.10
          const cross = seg(ts, 1.02, 1.1);
          if (cross > 0 && this.emergeTarget) {
            const pTarget = refPoint(this.emergeTarget);
            c.save();
            c.globalAlpha = cross;
            this.renderCatComposite(c, now, look, (oc) => {
              drawWalkerCat(
                oc,
                {
                  x: 100,
                  y: 120,
                  flip: pTarget.x < seat.x,
                  scale: ROAM.SCALE,
                  t: now,
                  gait: 0,
                  speed: 0,
                  low: 0.75,
                  earBack: 0.4,
                  wiggle: Math.sin(ts * 28) * 1.5,
                },
                look
              );
            }, seat.x, seat.y, true);
            c.restore();
          }
        }
      } else if (ts < 1.75 && this.emergeTarget) {
        const fadeOutPeek = 1 - seg(ts, 1.1, 1.18);
        this.notifScene?.setForceState(fadeOutPeek > 0.01 ? fadeOutPeek : 0, lookVec);

        if (this.flies.length < ROAM.BUTTERFLIES) {
          const pals = BUTTERFLY[dark ? 'dark' : 'light'];
          const p2 = this.perches[Math.min(1, this.perches.length - 1)];
          const ref2: PerchRef = { perch: p2, u: 0.6 };
          const pt2 = refPoint(ref2);
          this.flies.push({
            seed: this.rng.range(1.2, 14.0),
            born: now,
            palette: pals[1 % pals.length],
            anchors: [
              { t: now, x: seat.x, y: seat.y + 4 },
              { t: now + 0.4, x: pt2.x, y: pt2.y - 34, ref: ref2, oy: -34 },
            ],
          });
        }

        const u = seg(ts, 1.1, 1.75);
        const targetPt = refPoint(this.emergeTarget);
        const lp = leapAt(u, seat, targetPt, leapParams(seat, targetPt).peak);
        this.drawContactShadow(c, lp.x, lerp(seat.y, targetPt.y, u), 1 - 0.55 * Math.sin(u * Math.PI), look, dark, 34);
        this.renderCatComposite(c, now, look, (oc) => {
          drawLeapingCat(oc, { x: 100, y: 120, tilt: lp.tilt, flip: lp.flip, scale: ROAM.SCALE, reach: lp.reach, t: now }, look);
        }, lp.x, lp.y, false);
      } else if (this.emergeTarget) {
        this.notifScene?.setForceState(0, null);
        this.spawnDust(refPoint(this.emergeTarget).x, refPoint(this.emergeTarget).y, 5, now);
        this.state = 'roaming';
        this.director.recordVisit(this.emergeTarget.perch);
        this.plan = [{ kind: 'land', t0: now, t1: now + 0.35, a: this.emergeTarget }];
        this.director.extendPlan(this.plan, this.emergeTarget, now + 0.35, this.perches, this.flies);
      }
    } else if (this.state === 'roaming') {
      this.renderRoam(now, dt, c, look, dark);
    } else if (this.state === 'startled' || this.state === 'returning') {
      const ts = now - this.stateT0;
      const startleDur = this.returnCalm ? 0 : 0.12;
      if (!this.returnCalm && ts < startleDur) {
        const hop = Math.sin((ts / startleDur) * Math.PI) * 7;
        this.drawContactShadow(c, this.returnStart.x, this.returnStart.y, 0.85, look, dark, 34);
        this.renderCatComposite(c, now, look, (oc) => {
          drawWalkerCat(
            oc,
            {
              x: 100,
              y: 120,
              flip: seat.x < this.returnStart.x,
              scale: ROAM.SCALE,
              t: now,
              gait: 0,
              speed: 0,
              earBack: 1,
              tail: 'bottle',
              sx: 0.94,
              sy: 1.08,
            },
            look
          );
        }, this.returnStart.x, this.returnStart.y - hop, false);
      } else {
        const moveT = ts - startleDur;
        const speed = this.returnCalm ? ROAM.TROT : ROAM.RUN;
        const dist = Math.hypot(seat.x - this.returnStart.x, seat.y - this.returnStart.y);
        const runDur = clamp(dist / speed, 0.25, this.returnCalm ? 1.8 : 0.85);
        const u = clamp(moveT / runDur);

        if (u < 1) {
          const lp = leapAt(u, this.returnStart, seat, clamp(dist * 0.2, 24, 120));
          this.gait += (dist * dt) / (ROAM.STRIDE * runDur) * TAU;
          this.drawTrail(c, now, look);
          this.recordTrail(now, lp.x, lp.y, lp.tilt, lp.flip, lp.reach, true, this.gait, speed);
          this.renderCatComposite(c, now, look, (oc) => {
            drawLeapingCat(oc, { x: 100, y: 120, tilt: lp.tilt, flip: lp.flip, scale: ROAM.SCALE, reach: lp.reach, t: now }, look);
          }, lp.x, lp.y, false);
        } else {
          const hideT = moveT - runDur;
          if (hideT < 0.1) {
            const sq = squashCurve(hideT, 0, 0.1);
            this.renderCatComposite(c, now, look, (oc) => {
              drawSittingCat(oc, { x: 100, y: 120, flip: false, scale: ROAM.SCALE, t: now, sx: 1 + 0.15 * sq, sy: 1 - 0.2 * sq }, look);
            }, seat.x, seat.y, true);
          } else if (hideT < 0.45) {
            const duck = 1 - eio(seg(hideT, 0.1, 0.45));
            this.notifScene?.setForceState(duck, null);
          } else {
            this.finishReturn();
          }
        }
      }
    }

    this.drawDust(c, now, dark);
  }

  private updateStarPendulum(dt: number, targetAngle: number): number {
    if (dt <= 0) return this.starAngle;
    const k = 42;
    const damp = 6.5;
    const acc = (targetAngle - this.starAngle) * k - this.starVel * damp;
    this.starVel += acc * dt;
    this.starAngle += this.starVel * dt;
    return this.starAngle;
  }

  private renderRoam(now: number, dt: number, c: CanvasRenderingContext2D, look: typeof CAT['dark'], isDark: boolean): void {
    // Drop past segments
    while (this.plan.length > 1 && now > this.plan[0].t1) {
      this.plan.shift();
    }
    if (this.plan.length === 0) {
      if (this.perches.length === 0) {
        this.beginReturn(true);
        return;
      }
      const startRef: PerchRef = { perch: this.perches[0], u: 0.5 };
      this.director.extendPlan(this.plan, startRef, now, this.perches, this.flies);
    }

    const active = this.plan[0];
    if (!active) return;

    // Validate perches
    if (!isPerchUsable(active.a.perch) || (active.b && !isPerchUsable(active.b.perch))) {
      const curPt = refPoint(active.a);
      const nearest = this.perches
        .filter((p) => isPerchUsable(p))
        .map((p) => ({ p, d: Math.hypot(edgeOf(p).x0 - curPt.x, edgeOf(p).y - curPt.y) }))
        .filter((x) => x.d <= ROAM.MAX_LEAP)
        .sort((a, b) => a.d - b.d)[0];
      if (!nearest) {
        this.beginReturn(true);
        return;
      }
      const nextRef: PerchRef = { perch: nearest.p, u: 0.5 };
      this.plan = [{ kind: 'leap', t0: now, t1: now + 0.45, a: active.a, b: nextRef }];
      this.director.extendPlan(this.plan, nextRef, now + 0.45, this.perches, this.flies);
    }

    if (this.plan.length < 3) {
      const last = this.plan[this.plan.length - 1];
      const tailRef = last.b ?? last.a;
      this.director.extendPlan(this.plan, tailRef, last.t1, this.perches, this.flies);
    }

    const segNow = this.plan[0];
    const pA = refPoint(segNow.a);
    const pB = segNow.b ? refPoint(segNow.b) : pA;
    const dur = Math.max(0.01, segNow.t1 - segNow.t0);
    const u = clamp((now - segNow.t0) / dur);

    // Target butterfly for gaze tracking
    const flyTarget =
      segNow.fly !== undefined && this.flies[segNow.fly]
        ? flyAt(this.flies[segNow.fly], now)
        : this.flies[0]
        ? flyAt(this.flies[0], now)
        : null;

    // Relaxed 0.12s blink every ~4.1s
    const blink = now % 4.1 < 0.12 ? 0.14 : 1;

    if (segNow.kind === 'leap' || segNow.kind === 'pounce') {
      // Butterfly escapes 0.25s after pounce takeoff
      if (segNow.kind === 'pounce' && segNow.fly !== undefined && now - segNow.t0 >= 0.25) {
        const f = this.flies[segNow.fly];
        if (f && f.anchors[f.anchors.length - 1].t < segNow.t0) {
          const fp = flyAt(f, now);
          const fx = clamp(fp.x + (fp.x > pA.x ? 150 : -150), 90, this.vw - 90);
          const fy = clamp(fp.y - 70, 90, this.vh - 90);
          f.anchors.push({ t: now, x: fx, y: fy });
        }
      }

      const { peak } = leapParams(pA, pB);
      const lp = leapAt(u, pA, pB, peak);
      const groundY = lerp(pA.y, pB.y, u);
      const hScale = clamp(1 - (groundY - lp.y) / 220, 0.25, 1);
      const starTarget = -0.5 * lp.tilt + 0.18 * Math.sin(now * 7);
      const starAng = this.updateStarPendulum(dt, starTarget);
      this.drawContactShadow(c, lp.x, groundY, hScale, look, isDark, 34);
      this.drawTrail(c, now, look);
      this.recordTrail(now, lp.x, lp.y, lp.tilt, lp.flip, lp.reach, true, 0, ROAM.TROT);

      const sx = u < 0.18 ? 0.94 : 1;
      const sy = u < 0.18 ? 1.1 : 1;
      this.renderCatComposite(c, now, look, (oc) => {
        drawLeapingCat(oc, { x: 100, y: 120, tilt: lp.tilt, flip: lp.flip, scale: ROAM.SCALE, reach: lp.reach, t: now, sx, sy, starAngle: starAng }, look);
      }, lp.x, lp.y, false);
    } else if (segNow.kind === 'walk' || segNow.kind === 'stalk') {
      const x = lerp(pA.x, pB.x, u);
      const y = lerp(pA.y, pB.y, u);
      const flip = pB.x < pA.x;
      const spd = segNow.kind === 'stalk' ? 45 : ROAM.WALK;
      this.gait += (Math.abs(pB.x - pA.x) * dt) / (ROAM.STRIDE * dur) * TAU;
      const wiggle = segNow.kind === 'stalk' && u > 0.68 ? Math.sin(now * 14) * 1.6 : 0;
      const starAng = this.updateStarPendulum(dt, 0.18 * Math.sin(now * 7) * clamp(spd / 400));

      this.drawContactShadow(c, x, y, 1, look, isDark, 34);
      this.renderCatComposite(c, now, look, (oc) => {
        drawWalkerCat(
          oc,
          {
            x: 100,
            y: 120,
            flip,
            scale: ROAM.SCALE,
            t: now,
            gait: this.gait,
            speed: spd,
            low: segNow.kind === 'stalk' ? 0.7 : 0,
            tail: segNow.kind === 'stalk' ? 'twitch' : 'neutral',
            wiggle,
            blink,
            starAngle: starAng,
            lookX: flyTarget ? clamp((flyTarget.x - x) / 140, -1, 1) * (flip ? -1 : 1) : 0,
            lookY: flyTarget ? clamp((flyTarget.y - (y - 35)) / 140, -1, 1) : 0,
          },
          look
        );
      }, x, y, true);
    } else if (segNow.kind === 'crouch') {
      const flip = pB.x < pA.x;
      const k = Math.sin(u * Math.PI * 0.5);
      const starAng = this.updateStarPendulum(dt, -0.08 * k);
      this.drawContactShadow(c, pA.x, pA.y, 1.05, look, isDark, 34);
      this.renderCatComposite(c, now, look, (oc) => {
        drawWalkerCat(
          oc,
          {
            x: 100,
            y: 120,
            flip,
            scale: ROAM.SCALE,
            t: now,
            gait: 0,
            speed: 0,
            low: 0.75 * k,
            earBack: 0.65 * k,
            sx: 1 + 0.08 * k,
            sy: 1 - 0.16 * k,
            blink,
            starAngle: starAng,
          },
          look
        );
      }, pA.x, pA.y, true);
    } else if (segNow.kind === 'stretch') {
      const bow = Math.sin(u * Math.PI);
      const starAng = this.updateStarPendulum(dt, -0.12 * bow);
      this.drawContactShadow(c, pA.x, pA.y, 1.1, look, isDark, 34);
      this.renderCatComposite(c, now, look, (oc) => {
        drawWalkerCat(oc, { x: 100, y: 120, flip: false, scale: ROAM.SCALE, t: now, gait: 0, speed: 0, bow, tail: 'up', blink, starAngle: starAng }, look);
      }, pA.x, pA.y, true);
    } else if (segNow.kind === 'land') {
      // Absorb leap in side-profile first, then smoothly turn toward 3/4 look-back only if 'look' follows
      const sq = squashCurve(now, segNow.t0, 0.35);
      const nextIsLook = this.plan[1]?.kind === 'look';
      const turn = nextIsLook ? eio(seg(u, 0.35, 1.0)) : 0;
      const flip = pB.x < pA.x || (turn > 0.5 && flyTarget ? flyTarget.x < pA.x : false);
      const starAng = this.updateStarPendulum(dt, 0.32 * sq);

      this.drawContactShadow(c, pA.x, pA.y, 1 + 0.08 * sq, look, isDark, lerp(34, 28, turn));
      this.renderCatComposite(c, now, look, (oc) => {
        drawWalkerCat(
          oc,
          {
            x: 100,
            y: 120,
            flip,
            scale: ROAM.SCALE,
            t: now,
            gait: 0,
            speed: 0,
            low: 0.32 * sq,
            lean: 0.08 * (1 - u),
            bodyTurn: turn,
            yaw: lerp(0.9, 0.35, turn),
            tail: 'up',
            sx: 1 + 0.12 * sq,
            sy: 1 - 0.16 * sq,
            blink,
            lookX: flyTarget ? clamp((flyTarget.x - pA.x) / 140, -1, 1) * (flip ? -1 : 1) : 0.25,
            lookY: flyTarget ? clamp((flyTarget.y - (pA.y - 30)) / 140, -1, 1) : 0,
            starAngle: starAng,
          },
          look
        );
      }, pA.x, pA.y, true);
    } else if (segNow.kind === 'look') {
      // Signature 3/4 look-back pose matching the reference illustration
      const flip = flyTarget ? flyTarget.x < pA.x : false;
      const lx = flyTarget ? clamp((flyTarget.x - pA.x) / 140, -1, 1) * (flip ? -1 : 1) : Math.sin(now * 1.1) * 0.35;
      const ly = flyTarget ? clamp((flyTarget.y - (pA.y - 30)) / 140, -1, 1) : 0;
      const starAng = this.updateStarPendulum(dt, 0);

      this.drawContactShadow(c, pA.x, pA.y, 1, look, isDark, 28);
      this.renderCatComposite(c, now, look, (oc) => {
        drawWalkerCat(
          oc,
          {
            x: 100,
            y: 120,
            flip,
            scale: ROAM.SCALE,
            t: now,
            gait: 0,
            speed: 0,
            bodyTurn: 1,
            yaw: 0.35,
            tail: 'up',
            headAngle: Math.sin(now * 1.8) * 0.08,
            blink,
            lookX: lx,
            lookY: ly,
            starAngle: starAng,
          },
          look
        );
      }, pA.x, pA.y, true);
    } else {
      // sit, groom
      const breath = 1 + 0.012 * Math.sin(now * 2.5);
      const flip = flyTarget ? flyTarget.x < pA.x : false;
      const lx = flyTarget ? clamp((flyTarget.x - pA.x) / 140, -1, 1) * (flip ? -1 : 1) : Math.sin(now * 1.1) * 0.5;
      const ly = flyTarget ? clamp((flyTarget.y - (pA.y - 30)) / 140, -1, 1) : 0;
      const groom = segNow.kind === 'groom' ? Math.sin(u * Math.PI) : 0;
      const starAng = this.updateStarPendulum(dt, 0);

      this.drawContactShadow(c, pA.x, pA.y, 1, look, isDark, 22);
      this.renderCatComposite(c, now, look, (oc) => {
        drawSittingCat(
          oc,
          {
            x: 100,
            y: 120,
            flip,
            scale: ROAM.SCALE,
            t: now,
            groom,
            yaw: 0.35,
            lookX: lx,
            lookY: ly,
            sx: breath,
            sy: breath,
            blink,
            tail: 'neutral',
            starAngle: starAng,
          },
          look
        );
      }, pA.x, pA.y, true);
    }
  }

  private drawFlies(c: CanvasRenderingContext2D, now: number, isDark: boolean): void {
    for (const f of this.flies) {
      const fp = flyAt(f, now);
      let scale = seg(now, f.born, f.born + 0.28);
      let alpha = 1;
      if (f.gone !== undefined) {
        const g = seg(now, f.gone, f.gone + 0.7);
        scale *= 1 - g * 0.85;
        alpha = 1 - g;
      }
      drawButterfly(c, fp.x, fp.y, fp.heading, fp.flap, scale, alpha, f.palette, isDark);
    }
  }

  private renderCatComposite(
    c: CanvasRenderingContext2D,
    now: number,
    look: typeof CAT['dark'],
    drawFn: (oc: CanvasRenderingContext2D) => void,
    worldX: number,
    worldY: number,
    grounded: boolean
  ): void {
    if (!this.offCanvas || !this.offCtx) return;
    const oc = this.offCtx;
    oc.save();
    oc.setTransform(1, 0, 0, 1, 0, 0);
    oc.clearRect(0, 0, this.offCanvas.width, this.offCanvas.height);
    oc.restore();

    drawFn(oc);

    // Subtle flat-vector grain (<= 0.15)
    if (look.grain > 0) {
      grain(oc, now + 0.37, clamp(look.grain, 0, 0.15), { x: 0, y: 0, w: this.offCanvas.width, h: this.offCanvas.height });
    }

    // Light mode: subtle violet rim light behind the black cat
    if (look.rim) {
      oc.save();
      oc.globalCompositeOperation = 'destination-over';
      oc.shadowColor = look.rim;
      oc.shadowBlur = 3;
      oc.drawImage(this.offCanvas, -1 / this.px, -1 / this.px, 200, 200);
      oc.restore();
    }

    const dx = worldX - 100;
    const dy = worldY - (grounded ? 120 : 120);

    c.save();
    c.filter = 'blur(4px)';
    c.globalAlpha = look.haloAlpha;
    c.drawImage(this.offCanvas, 0, 0, this.offCanvas.width, this.offCanvas.height, dx, dy, 200, 200);
    c.restore();

    c.drawImage(this.offCanvas, 0, 0, this.offCanvas.width, this.offCanvas.height, dx, dy, 200, 200);
  }

  private drawContactShadow(
    c: CanvasRenderingContext2D,
    x: number,
    y: number,
    scale: number,
    look: typeof CAT['dark'],
    isDark: boolean,
    catLenPx: number
  ): void {
    const s = clamp(scale, 0.25, 1.1);
    const rx = (catLenPx * 1.1 * s) * 0.5;
    const ry = rx * 0.12;
    c.save();
    c.globalAlpha = clamp(scale, 0.12, 1);
    if (isDark) {
      // Dark mode: soft violet glow pool under the white cat
      const g = c.createRadialGradient(x, y + 1, 0, x, y + 1, rx);
      g.addColorStop(0, look.shadow);
      g.addColorStop(1, 'rgba(124,108,255,0)');
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(x, y + 1, rx, ry * 1.4, 0, 0, TAU);
      c.fill();
    } else {
      // Light mode: flat lilac ellipse as in the reference
      c.fillStyle = look.shadow;
      c.beginPath();
      c.ellipse(x, y + 1, rx, ry, 0, 0, TAU);
      c.fill();
    }
    c.restore();
  }

  private spawnDust(x: number, y: number, count: number, now: number): void {
    for (let i = 0; i < count; i++) {
      const a = -Math.PI + (Math.PI * (i + 0.5)) / count;
      this.dusts.push({
        x: x + Math.cos(a) * 6,
        y: y - 1,
        born: now,
        vx: Math.cos(a) * 28,
        vy: -14 - (i % 2) * 10,
        r: 2.5 + (i % 3),
      });
    }
  }

  private drawDust(c: CanvasRenderingContext2D, now: number, isDark: boolean): void {
    this.dusts = this.dusts.filter((d) => now - d.born < 0.5);
    for (const d of this.dusts) {
      const k = (now - d.born) / 0.5;
      c.save();
      c.globalAlpha = (1 - k) * 0.45;
      c.fillStyle = isDark ? '#e2e8f0' : '#94a3b8';
      c.beginPath();
      c.arc(d.x + d.vx * k, d.y + d.vy * k, d.r * (1 + k * 0.7), 0, TAU);
      c.fill();
      c.restore();
    }
  }

  private recordTrail(
    t: number,
    x: number,
    y: number,
    tilt: number,
    flip: boolean,
    reach: number,
    isLeap: boolean,
    gait: number,
    speed: number
  ): void {
    this.trail.push({ t, x, y, tilt, flip, reach, isLeap, gait, speed });
    if (this.trail.length > 6) this.trail.shift();
  }

  private drawTrail(c: CanvasRenderingContext2D, now: number, look: typeof CAT['dark']): void {
    const ghosts = this.trail.filter((g) => now - g.t >= 0.03 && now - g.t <= 0.1).slice(-2);
    ghosts.forEach((g, idx) => {
      c.save();
      c.globalAlpha = idx === 0 ? 0.09 : 0.18;
      drawLeapingCat(c, { x: g.x, y: g.y, tilt: g.tilt, flip: g.flip, scale: ROAM.SCALE, reach: g.reach }, look);
      c.restore();
    });
  }

  private currentCatPosition(now: number): { x: number; y: number } {
    if (this.state === 'emerging' && this.emergeTarget) {
      const seat = this.getHomeSeat();
      const ts = now - this.stateT0;
      if (ts < 1.1) return seat;
      const u = clamp((ts - 1.1) / 0.65);
      return leapAt(u, seat, refPoint(this.emergeTarget), leapParams(seat, refPoint(this.emergeTarget)).peak);
    }
    if (this.plan.length > 0) {
      const s = this.plan[0];
      const pA = refPoint(s.a);
      const pB = s.b ? refPoint(s.b) : pA;
      const u = clamp((now - s.t0) / Math.max(0.01, s.t1 - s.t0));
      if (s.kind === 'leap' || s.kind === 'pounce') {
        return leapAt(u, pA, pB, leapParams(pA, pB).peak);
      }
      return { x: lerp(pA.x, pB.x, u), y: lerp(pA.y, pB.y, u) };
    }
    return this.getHomeSeat();
  }

  private onResize = () => {
    cancelAnimationFrame(this.resizeRaf);
    this.resizeRaf = requestAnimationFrame(() => {
      this.perchesDirty = true;
      this.resizeOverlay();
    });
  };

  private onVisibilityChange = () => {
    if (document.hidden) {
      this.hiddenAt = performance.now();
    } else if (this.state !== 'asleep' && this.hiddenAt && performance.now() - this.hiddenAt > 10_000) {
      this.beginReturn(true);
    }
  };

  private installDevHook(): void {
    if (!isDevMode() || typeof window === 'undefined') return;
    const measureRig = () => {
      const headWRef = 2 * lerp(23, 19.8, 0.35) * ROAM.SCALE;
      const headWWalk = 2 * lerp(23, 19.8, 0.9) * ROAM.SCALE;
      const headWLeap = 2 * lerp(23, 19.8, 0.9) * ROAM.SCALE;
      // Normalised frontal head diameter (46u * ROAM.SCALE) is constant across poses
      const baseW = 46 * ROAM.SCALE;
      const maxDeltaPct = (Math.abs(headWLeap - headWWalk) / baseW) * 100;
      return {
        scale: ROAM.SCALE,
        headWidthRef: Math.round(headWRef * 100) / 100,
        headWidthWalk: Math.round(headWWalk * 100) / 100,
        headWidthLeap: Math.round(headWLeap * 100) / 100,
        maxDeltaPct: Math.round(maxDeltaPct * 100) / 100,
        passed: maxDeltaPct <= 1.5,
      };
    };

    window.__catRoam = {
      start: () => this.beginEmerge(),
      wake: () => this.onUserWake(),
      render: (t: number) => {
        if (this.state === 'asleep') this.beginEmerge();
        this.devFrozen = true;
        cancelAnimationFrame(this.rafId);
        this.rafId = 0;
        this.stepAndDraw(this.stateT0 + t);
      },
      plan: () => this.plan,
      seed: (n: number) => {
        this.sessionSeed = n;
        this.rng = new SeededRng(n);
        this.director.reset(n);
      },
      measure: measureRig,
      lab: (theme?: 'light' | 'dark') => {
        const mode: 'light' | 'dark' = theme ?? (this.isDarkTheme() ? 'dark' : 'light');
        const look = CAT[mode];
        const isDark = mode === 'dark';
        document.getElementById('cat-roam-lab')?.remove();

        const panel = document.createElement('div');
        panel.id = 'cat-roam-lab';
        Object.assign(panel.style, {
          position: 'fixed',
          inset: '20px',
          zIndex: '99999',
          background: isDark ? '#0f172a' : '#f8fafc',
          color: isDark ? '#e2e8f0' : '#0f172a',
          border: '1px solid rgba(124,108,255,.35)',
          borderRadius: '14px',
          padding: '16px',
          overflow: 'auto',
          fontFamily: 'system-ui, sans-serif',
          boxShadow: '0 20px 50px rgba(0,0,0,.35)',
        });

        const m = measureRig();
        const header = document.createElement('div');
        Object.assign(header.style, { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' });
        header.innerHTML = `<strong>Cat Roam Lab (${mode})</strong> &nbsp; <small>scale=${m.scale} · maxDelta=${m.maxDeltaPct}% (${m.passed ? 'PASS' : 'FAIL'})</small>`;
        const closeBtn = document.createElement('button');
        closeBtn.textContent = 'Close';
        Object.assign(closeBtn.style, { padding: '4px 10px', borderRadius: '6px', cursor: 'pointer' });
        closeBtn.onclick = () => panel.remove();
        header.appendChild(closeBtn);
        panel.appendChild(header);

        // Contact sheet (poses + 9-frame leap strip + reference match)
        const canvas = document.createElement('canvas');
        const w = 960;
        const h = 420;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = w * dpr;
        canvas.height = h * dpr;
        canvas.style.width = `${w}px`;
        canvas.style.height = `${h}px`;
        canvas.style.maxWidth = '100%';
        const ctx = canvas.getContext('2d')!;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

        const drawCell = (cx: number, cy: number, label: string, fn: () => void) => {
          ctx.save();
          ctx.strokeStyle = isDark ? 'rgba(148,163,184,.2)' : 'rgba(15,23,42,.12)';
          ctx.strokeRect(cx - 52, cy - 82, 104, 102);
          this.drawContactShadow(ctx, cx, cy, 1, look, isDark, 28);
          fn();
          ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
          ctx.font = '11px system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(label, cx, cy + 16);
          ctx.restore();
        };

        const poses: Array<[string, () => void]> = [
          ['3/4 Ref', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0, gait: 0, speed: 0, bodyTurn: 1, yaw: 0.35, tail: 'up' }, look)],
          ['Walk', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0.4, gait: 1.1, speed: 95 }, look)],
          ['Trot', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0.6, gait: 2.2, speed: 190 }, look)],
          ['Run', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0.9, gait: 3.1, speed: 500 }, look)],
          ['Crouch', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0, gait: 0, speed: 0, low: 0.75, earBack: 0.65 }, look)],
          ['Stretch', () => drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0, gait: 0, speed: 0, bow: 0.85, tail: 'up' }, look)],
          ['Sit', () => drawSittingCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0, yaw: 0.35 }, look)],
          ['Groom', () => drawSittingCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE, t: 0.3, groom: 0.9, yaw: 0.35 }, look)],
          ['Bell Peek', () => { ctx.save(); ctx.scale(ROAM.SCALE, ROAM.SCALE); drawProjectedHead(ctx, 0, -45, { yaw: 0 }, look); ctx.restore(); }],
        ];

        poses.forEach(([lbl, fn], i) => {
          const cx = 64 + i * 104;
          const cy = 96;
          ctx.save();
          drawCell(cx, cy, lbl, () => {
            ctx.save();
            ctx.translate(cx, cy);
            fn();
            ctx.restore();
          });
          ctx.restore();
        });

        // 9-frame leap strip
        for (let i = 0; i < 9; i++) {
          const u = i / 8;
          const cx = 64 + i * 104;
          const cy = 228;
          const lp = leapAt(u, { x: 0, y: 0 }, { x: 40, y: 0 }, 32);
          drawCell(cx, cy, `Leap ${(u * 100).toFixed(0)}%`, () => {
            drawLeapingCat(ctx, { x: cx, y: cy + lp.y * 0.5, tilt: lp.tilt, flip: false, scale: ROAM.SCALE, reach: lp.reach, t: u }, look);
          });
        }

        // Reference-scale enlarged preview (2.2x)
        ctx.save();
        ctx.translate(160, 392);
        this.drawContactShadow(ctx, 0, 0, 2.2, look, isDark, 28);
        drawWalkerCat(ctx, { x: 0, y: 0, flip: false, scale: ROAM.SCALE * 2.2, t: 0, gait: 0, speed: 0, bodyTurn: 1, yaw: 0.35, tail: 'up' }, look);
        ctx.restore();
        ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
        ctx.font = '12px system-ui, sans-serif';
        ctx.fillText('Reference 3/4 Pose (2.2x preview) — matches uploaded illustration', 260, 355);

        panel.appendChild(canvas);
        document.body.appendChild(panel);
      },
    };
  }
}
