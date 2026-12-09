import {
  AfterViewInit,
  Component,
  ElementRef,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild,
  inject
} from '@angular/core';
import { bitmap, cl, drawLED, Expr, isGazeFree, L, SCREEN, sm, TAU } from './pip-led';

const RED = {
  glow: 'radial-gradient(circle at 36% 32%,#fff1ef 0 16%,#ff7a6e 52%,#e5484d 100%)',
  halo: 'radial-gradient(circle,rgba(255,110,100,.55),rgba(255,110,100,0) 70%)',
  ear: '#ff6b61',
  earGreen: '#8ff0c2'
};

@Component({
  selector: 'app-pip-companion',
  standalone: true,
  templateUrl: './pip-companion.html',
  styleUrl: './pip-companion.css'
})
export class PipCompanion implements AfterViewInit, OnChanges, OnDestroy {
  private readonly ngZone = inject(NgZone);
  @Input() focusedField: 'none' | 'text' | 'password' = 'none';
  @Input() typedLength = 0;
  @Input() peeking = false;
  @Input() hoverSubmit = false;
  @Input() submitState: 'idle' | 'loading' | 'success' | 'error' = 'idle';

  @ViewChild('pipRoot') pipRootRef?: ElementRef<HTMLElement>;
  @ViewChild('pipBody') pipBodyRef?: ElementRef<HTMLElement>;
  @ViewChild('antenna') antennaRef?: ElementRef<HTMLElement>;
  @ViewChild('glow') glowRef?: ElementRef<HTMLElement>;
  @ViewChild('halo') haloRef?: ElementRef<HTMLElement>;
  @ViewChild('earL') earLRef?: ElementRef<HTMLElement>;
  @ViewChild('earR') earRRef?: ElementRef<HTMLElement>;
  @ViewChild('handL') handLRef?: ElementRef<HTMLElement>;
  @ViewChild('handR') handRRef?: ElementRef<HTMLElement>;
  @ViewChild('ledCanvas') ledCanvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('ledGlowCanvas') ledGlowCanvasRef?: ElementRef<HTMLCanvasElement>;

  private ledCtx: CanvasRenderingContext2D | null = null;
  private glowCtx: CanvasRenderingContext2D | null = null;
  private rafId = 0;
  private destroyed = false;
  private pointerX = 0;
  private pointerY = 0;
  private lastActivity = performance.now() / 1000;
  private lastTypingAt = -9;
  private errAt = -9;
  private successAt = -9;
  private hoverAt = -9;
  private expr: Expr = 'idle';
  private prevExpr: Expr = 'idle';
  private exprAt = 0;

  // Smoothed motion state for lag-free antenna & body transitions
  private smoothTy = 0;
  private smoothRot = 0;
  private prevTy = 0;
  private prevRot = 0;

  private readonly onPointerMove = (e: PointerEvent) => {
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
    this.lastActivity = performance.now() / 1000;
  };

  ngOnChanges(changes: SimpleChanges): void {
    const now = performance.now() / 1000;
    if (changes['typedLength'] && !changes['typedLength'].firstChange) {
      this.lastTypingAt = now;
      this.lastActivity = now;
    }
    if (changes['hoverSubmit']) {
      this.lastActivity = now;
      if (this.hoverSubmit) {
        this.hoverAt = now;
      }
    }
    if (changes['focusedField'] || changes['peeking']) {
      this.lastActivity = now;
      if (this.submitState === 'idle') {
        this.errAt = -9;
      }
    }
    if (changes['submitState']) {
      this.lastActivity = now;
      if (this.submitState === 'error') {
        this.errAt = now;
      } else if (this.submitState === 'success') {
        this.errAt = -9;
        this.successAt = now;
      } else if (this.submitState === 'idle') {
        this.errAt = -9;
      }
    }
  }

  ngAfterViewInit(): void {
    const ledEl = this.ledCanvasRef?.nativeElement;
    const glowEl = this.ledGlowCanvasRef?.nativeElement;
    if (!ledEl || !glowEl) return;

    this.ledCtx = ledEl.getContext('2d');
    this.glowCtx = glowEl.getContext('2d');

    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    }

    // Always run Pip's animation loop outside Angular zone (do not freeze on OS prefers-reduced-motion).
    const tick = (nowMs: number) => {
      if (this.destroyed) return;
      this.renderFrame(nowMs / 1000, false);
      this.rafId = requestAnimationFrame(tick);
    };
    this.ngZone.runOutsideAngular(() => {
      this.rafId = requestAnimationFrame(tick);
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.onPointerMove);
    }
  }

  private renderFrame(n: number, staticMode: boolean): void {
    const root = this.pipRootRef?.nativeElement;
    const body = this.pipBodyRef?.nativeElement;
    const antenna = this.antennaRef?.nativeElement;
    const glow = this.glowRef?.nativeElement;
    const halo = this.haloRef?.nativeElement;
    const earL = this.earLRef?.nativeElement;
    const earR = this.earRRef?.nativeElement;
    const handL = this.handLRef?.nativeElement;
    const handR = this.handRRef?.nativeElement;
    if (!root || !body || !antenna || !glow || !halo || !earL || !earR || !handL || !handR) {
      return;
    }

    const rect = root.getBoundingClientRect();
    const eyeCx = rect.left + rect.width * 0.5;
    const eyeCy = rect.top + rect.height * 0.48;
    const dx = this.pointerX - eyeCx;
    const dy = this.pointerY - eyeCy;
    const dist = Math.hypot(dx, dy);

    let gx = staticMode ? 0 : (dx / Math.max(dist, 1)) * Math.min(1, dist / 220) * 2.4;
    let gy = staticMode ? 0 : (dy / Math.max(dist, 1)) * Math.min(1, dist / 220) * 2.4;

    const isReading = this.focusedField === 'text' && n - this.lastTypingAt < 1.25;
    if (isReading) {
      gx = -2 + Math.min(1, this.typedLength / 13) * 3.4;
      gy = 2;
    }

    const errElapsed = n - this.errAt;
    const isErr = this.submitState === 'error' || (this.errAt > 0 && errElapsed < 1.7);
    const isLoad = this.submitState === 'loading';
    const isSuccess = this.submitState === 'success';
    const isCover = this.focusedField === 'password';

    const want: Expr = isErr
      ? 'cross'
      : isLoad
        ? 'load'
        : isSuccess
          ? 'heart'
          : isCover
            ? 'shy'
            : isReading
              ? 'read'
              : this.hoverSubmit
                ? 'star'
                : !staticMode && n - this.lastActivity > 5
                  ? 'sleepy'
                  : !staticMode && Math.floor(n * 10) % 41 === 0
                    ? 'blink'
                    : 'idle';

    if (want !== this.expr) {
      this.prevExpr = this.expr;
      this.expr = want;
      this.exprAt = n;
    }

    if (this.ledCtx && this.glowCtx) {
      const since = n - this.exprAt;
      const shift = (e: Expr): [number, number] => (isGazeFree(e) ? [Math.round(gx), Math.round(gy)] : [0, 0]);
      const A = bitmap(this.prevExpr, ...shift(this.prevExpr), n);
      let B = bitmap(this.expr, ...shift(this.expr), n);

      if (isCover && this.peeking) {
        const peekEye = bitmap('idle', -1, 2, n, [1, 0]);
        const shyEye = bitmap('shy', 0, 0, n, [0, 1]);
        B = B.map((_, i) => Math.max(peekEye[i], shyEye[i]));
      }

      const fadeK =
        want === 'blink' || this.prevExpr === 'blink' ? cl(since / 0.08) * 1.5 : cl(since / 0.34);
      drawLED(this.ledCtx, this.glowCtx, A, B, fadeK);
    }

    // Target body motion matching pip-login's headMotion & live.ts
    let targetTy = staticMode ? 0 : 2 * Math.sin((n * TAU) / 2);
    let targetRot = staticMode ? 0 : Math.max(-1, Math.min(1, dx / 400)) * 5;
    let sx = 1;
    let sy = 1;

    if (this.hoverSubmit) {
      targetTy -= 12 * sm(cl((n - this.hoverAt) / 0.25));
    }
    if (isLoad) {
      targetTy -= 12;
      targetRot += 3 * Math.sin(n * TAU * 1.4);
    }
    if (isSuccess) {
      const su = Math.max(0, n - this.successAt);
      let h = -14 - 36 * Math.sin(Math.PI * cl(su / 0.46));
      if (su > 0.46) {
        h = -14 + 12 * Math.exp(-5 * (su - 0.46)) * Math.sin((su - 0.46) * 14);
      }
      targetTy += L(h, 0, sm(cl((su - 0.65) / 0.45)));
      const sq = su < 0.08 ? su / 0.08 : su > 0.44 && su < 0.56 ? 1 - (su - 0.44) / 0.12 : 0;
      sx = 1 + 0.05 * sq;
      sy = 1 - 0.05 * sq;
    }
    if (this.expr === 'sleepy') {
      const sink = sm(cl((n - this.exprAt) / 0.6));
      targetTy += 24 * sink;
      targetRot *= 1 - sink;
    }
    if (isCover) {
      targetTy += 8;
    }
    if (!staticMode && n - this.lastTypingAt < 0.15) {
      const hopK = (n - this.lastTypingAt) / 0.12;
      targetTy -= 3 * Math.max(0, Math.sin(hopK * Math.PI));
    }
    if (isErr && errElapsed < 1.2) {
      targetRot += 9 * Math.sin(errElapsed * TAU * 2.2) * Math.exp(-2.2 * errElapsed);
      targetTy += 6 * sm(cl(errElapsed / 0.2)) * (1 - sm(cl((errElapsed - 0.8) / 0.3)));
    }

    // Smoothly ease body & compute velocity for antenna lag
    const ease = staticMode ? 1 : 0.24;
    this.prevTy = this.smoothTy;
    this.prevRot = this.smoothRot;
    this.smoothTy = L(this.smoothTy, targetTy, ease);
    this.smoothRot = L(this.smoothRot, targetRot, ease);

    const velY = this.smoothTy - this.prevTy;
    const velRot = this.smoothRot - this.prevRot;
    const sway = staticMode ? 0 : 2.5 * Math.sin((n * TAU) / 2 + 1);

    body.style.transform = `translateY(${this.smoothTy}px) rotate(${this.smoothRot}deg) scale(${sx},${sy})`;
    antenna.style.transform = `rotate(${-velRot * 4 - velY * 0.9 - this.smoothRot * 0.8 + sway}deg)`;

    const greenOn = this.hoverSubmit || isSuccess || isLoad;
    const pulse = isLoad ? 0.6 + 0.4 * Math.sin(n * TAU * 2.4) : 1;
    const glowOn = isErr ? 1 : greenOn ? pulse : 0;
    glow.style.opacity = String(glowOn);
    halo.style.opacity = String(glowOn * 0.9);
    glow.style.background = isErr ? RED.glow : '';
    halo.style.background = isErr ? RED.halo : '';

    [earL, earR].forEach((ear) => {
      ear.style.opacity = String(glowOn);
      ear.style.background = isErr ? RED.ear : RED.earGreen;
    });

    // Hands ride on the card's top edge (lifting slightly with Pip), or cover the screen
    const coverK = isCover ? 1 : 0;
    const rightLift = isCover && this.peeking ? 0.45 : coverK;
    const restCoords: [number, number][] = [
      [8, 128],
      [144, 128]
    ];
    const coverCoords: [number, number][] = [
      [42, 60],
      [110, 60]
    ];

    [handL, handR].forEach((hand, i) => {
      const k = i === 1 ? rightLift : coverK;
      const lift = Math.min(0, this.smoothTy * 0.1) * (1 - k);
      const hx = L(restCoords[i][0], coverCoords[i][0], k) + this.smoothRot * 0.6 * (1 - k);
      const hy = L(restCoords[i][1], coverCoords[i][1], k) + lift + this.smoothTy * k;
      const hrot = (i ? -1 : 1) * -14 * k;
      const hscale = 1 + 0.35 * k;
      hand.style.transform = `translate(${hx}px, ${hy}px) rotate(${hrot}deg) scale(${hscale})`;
    });
  }

  readonly screenW = SCREEN.w * SCREEN.dpr;
  readonly screenH = SCREEN.h * SCREEN.dpr;
}
