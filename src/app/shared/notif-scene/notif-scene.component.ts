import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  NgZone,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
  inject,
  isDevMode,
} from '@angular/core';
import { clamp, lerp } from './ease';
import { createLayer, type Layer } from './glow';
import { STAGES, type StageKey } from './stages';
import type { ThemeKey } from './theme';
import { render, type Model, type Phase, type SceneEls, type Seq } from './timeline';

export interface NotifPeekInput {
  title: string;
  detail: string;
  more: number;
}

declare global {
  interface Window {
    __notifScene?: {
      render: (t: number, state?: Partial<Model>) => void;
      demo: (stage?: StageKey) => void;
    };
  }
}

const SEQ_DUR: Record<Seq['kind'], number> = {
  none: 0,
  arrive: 2.3,
  nudge: 0.9,
  duck: 0.5,
  roll: 0.5,
};

@Component({
  selector: 'app-notif-scene',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <canvas #under class="np-canvas np-under" aria-hidden="true"></canvas>
    <canvas #over class="np-canvas np-over" aria-hidden="true"></canvas>

    <span #pip class="np-pip" aria-hidden="true">
      <b #cur></b>
      <b #nxt></b>
    </span>

    <div
      #peekEl
      *ngIf="peek && !popoverOpen"
      class="np-peek"
      tabindex="0"
      role="button"
      [attr.aria-label]="peek.title + '. ' + peek.detail"
      (click)="onPeekActivate()"
      (keydown.enter)="onPeekActivate()"
      (keydown.space)="$event.preventDefault(); onPeekActivate()"
      (keydown.escape)="onPeekClose($event)"
      (pointerenter)="onPeekHover(true)"
      (pointerleave)="onPeekHover(false)"
    >
      <span class="np-peek-edge" aria-hidden="true"></span>
      <div class="np-peek-body">
        <div class="np-peek-head">
          <span class="np-peek-tag">{{ stageLabel }}</span>
          <span class="np-peek-more" *ngIf="peek.more > 0">+{{ peek.more }} more</span>
        </div>
        <strong class="np-peek-title">{{ peek.title }}</strong>
        <small class="np-peek-detail">{{ peek.detail }}</small>
      </div>
      <button
        type="button"
        class="np-peek-close"
        aria-label="Close notification preview"
        (click)="onPeekClose($event)"
      >
        ×
      </button>
    </div>
  `,
  styleUrl: './notif-scene.component.css',
})
export class NotifSceneComponent implements AfterViewInit, OnChanges, OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly host = inject(ElementRef<HTMLElement>);

  @Input() count = 0;
  @Input() unseen = false;
  @Input() stage: StageKey = 'hod';
  @Input() arrivalSeq = 0;
  @Input() nudgeSeq = 0;
  @Input() popoverOpen = false;
  @Input() peek: NotifPeekInput | null = null;
  @Input() buttonEl: HTMLElement | null = null;
  @Input() forceRise: number | null = null;
  @Input() forceLook: { x: number; y: number } | null = null;

  @Output() peekOpen = new EventEmitter<void>();
  @Output() peekClose = new EventEmitter<void>();

  @ViewChild('under', { static: true }) private underRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('over', { static: true }) private overRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('pip', { static: true }) private pipRef!: ElementRef<HTMLSpanElement>;
  @ViewChild('cur', { static: true }) private curRef!: ElementRef<HTMLElement>;
  @ViewChild('nxt', { static: true }) private nxtRef!: ElementRef<HTMLElement>;
  @ViewChild('peekEl') private peekRef?: ElementRef<HTMLDivElement>;

  private els: SceneEls | null = null;
  private offCanvas: HTMLCanvasElement | null = null;
  private rafId: number | null = null;
  private lastTickMs = 0;
  private peekHovered = false;
  private podHovered = false;
  private targetLookX = 0;
  private targetLookY = 0;
  private initialized = false;
  private devFrozen = false;

  private prevArrivalSeq = 0;
  private prevNudgeSeq = 0;
  private prevCount = 0;
  private prevPhase: Phase = 'none';

  private themeObserver?: MutationObserver;
  private resizeObserver?: ResizeObserver;
  private themeMq?: MediaQueryList;
  private onVisChange = () => this.handleVisibility();
  private onThemeMqChange = () => {
    this.model.theme = this.readTheme();
    this.syncLoop();
  };

  private model: Model = {
    phase: 'none',
    theme: 'light',
    stage: 'hod',
    shown: 0,
    next: 0,
    seq: { kind: 'none', t0: 0, from: 0, to: 0, dir: 1 },
    peekUntil: 0,
    catScale: 0.7,
    podR: 19,
    reduced: false,
    fontFamily: 'system-ui, sans-serif',
    hover: 0,
    lookX: 0,
    lookY: 0,
    forceRise: null,
    forceLook: null,
  };

  get stageLabel(): string {
    return STAGES[this.stage]?.label ?? 'NEW';
  }

  ngAfterViewInit(): void {
    const anchor = this.host.nativeElement.closest('.popover-anchor') as HTMLElement | null;
    const button = this.buttonEl ?? (anchor?.querySelector('.notification') as HTMLElement | null);
    const glyph = (button?.querySelector('.np-glyph') as HTMLElement | null) ?? button;
    if (!button || !glyph) return;

    this.offCanvas = document.createElement('canvas');
    const under: Layer = createLayer(this.underRef.nativeElement, true, true);
    const over: Layer = createLayer(this.overRef.nativeElement, false, false);
    const off: Layer = createLayer(this.offCanvas, true, false);

    this.els = {
      button,
      glyph,
      pip: this.pipRef.nativeElement,
      cur: this.curRef.nativeElement,
      nxt: this.nxtRef.nativeElement,
      peek: this.peekRef?.nativeElement ?? null,
      under,
      over,
      off,
    };

    const cs = window.getComputedStyle(button);
    this.model.fontFamily = cs.fontFamily || 'system-ui, sans-serif';
    this.model.theme = this.readTheme();
    // Keep the bell cat live even when OS power-saver/RDP enables prefers-reduced-motion (matches Issue-28).
    this.model.reduced = false;

    this.themeMq = window.matchMedia?.('(prefers-color-scheme: dark)');
    this.themeMq?.addEventListener?.('change', this.onThemeMqChange);

    this.themeObserver = new MutationObserver(() => {
      const nextTheme = this.readTheme();
      if (nextTheme !== this.model.theme) {
        this.model.theme = nextTheme;
        this.drawOnce();
      }
    });
    this.themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });

    this.measurePod(button);
    this.resizeObserver = new ResizeObserver(() => {
      this.measurePod(button);
      this.drawOnce();
    });
    this.resizeObserver.observe(button);
    window.addEventListener('resize', this.onWindowResize, { passive: true });
    document.addEventListener('visibilitychange', this.onVisChange);

    this.ngZone.runOutsideAngular(() => {
      button.addEventListener('pointerenter', this.onPodEnter, { passive: true });
      button.addEventListener('pointermove', this.onPodMove, { passive: true });
      button.addEventListener('pointerleave', this.onPodLeave, { passive: true });
    });

    this.prevArrivalSeq = this.arrivalSeq;
    this.prevNudgeSeq = this.nudgeSeq;
    this.prevCount = this.count;
    this.model.shown = this.count;
    this.model.next = this.count;
    this.model.stage = this.stage;
    this.model.phase = this.computePhase();
    this.prevPhase = this.model.phase;
    this.initialized = true;

    this.installDevHook();
    this.syncLoop();
  }

  /** Allows CatRoamService to drive the peeking cat directly outside Angular's zone. */
  setForceState(rise: number | null, look: { x: number; y: number } | null = null): void {
    this.model.forceRise = rise;
    this.model.forceLook = look;
    if (this.els) {
      this.drawFrame(performance.now() / 1000);
    }
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.initialized || !this.els) return;
    if (changes['forceRise']) this.model.forceRise = this.forceRise;
    if (changes['forceLook']) this.model.forceLook = this.forceLook;
    this.els.peek = this.peekRef?.nativeElement ?? null;
    const now = performance.now() / 1000;
    const nextPhase = this.computePhase();
    this.model.stage = this.stage;

    const arrivalChanged = !!changes['arrivalSeq'] && this.arrivalSeq !== this.prevArrivalSeq;
    const nudgeChanged = !!changes['nudgeSeq'] && this.nudgeSeq !== this.prevNudgeSeq;
    const countChanged = !!changes['count'] && this.count !== this.prevCount;
    const phaseChanged = nextPhase !== this.prevPhase;

    if (arrivalChanged) {
      this.prevArrivalSeq = this.arrivalSeq;
      const sinceArrive = this.model.seq.kind === 'arrive' ? now - this.model.seq.t0 : 99;
      if (this.popoverOpen || sinceArrive < 2.3) {
        this.model.seq = { kind: 'roll', t0: now, from: 1, to: 1, dir: 1 };
        this.model.shown = this.prevCount;
        this.model.next = this.count;
      } else {
        const curRise = this.model.phase === 'waiting' ? 1 : this.model.phase === 'seen' ? 0.2 : 0;
        this.model.seq = { kind: 'arrive', t0: now, from: curRise, to: 1, dir: 1 };
        this.model.shown = this.prevCount;
        this.model.next = this.count;
        this.model.peekUntil = now + 2.25 + 5;
      }
    } else if (nudgeChanged) {
      this.prevNudgeSeq = this.nudgeSeq;
      if (nextPhase === 'waiting' && this.model.seq.kind === 'none') {
        this.model.seq = { kind: 'nudge', t0: now, from: 1, to: 1, dir: 1 };
      }
    } else if (phaseChanged) {
      if (this.prevPhase === 'waiting' && nextPhase === 'seen') {
        this.model.seq = { kind: 'duck', t0: now, from: 1, to: 0.2, dir: 1 };
      } else if (nextPhase === 'none' && this.prevPhase !== 'none') {
        const from = this.prevPhase === 'waiting' ? 1 : 0.2;
        this.model.seq = { kind: 'duck', t0: now, from, to: 0, dir: -1 };
      }
    }

    if (countChanged && !arrivalChanged) {
      const dir: 1 | -1 = this.count >= this.prevCount ? 1 : -1;
      if (this.model.seq.kind === 'none') {
        this.model.seq = { kind: 'roll', t0: now, from: 1, to: 1, dir };
      }
      this.model.shown = this.prevCount;
      this.model.next = this.count;
    }

    if (changes['peek']) {
      if (this.peek && this.model.peekUntil <= now) {
        this.model.peekUntil = now + 5;
      } else if (!this.peek) {
        this.model.peekUntil = 0;
        this.peekHovered = false;
      }
    }

    this.prevCount = this.count;
    this.model.phase = nextPhase;
    this.prevPhase = nextPhase;
    this.devFrozen = false;
    this.syncLoop();
  }

  ngOnDestroy(): void {
    this.stopLoop();
    this.themeObserver?.disconnect();
    this.resizeObserver?.disconnect();
    this.themeMq?.removeEventListener?.('change', this.onThemeMqChange);
    window.removeEventListener('resize', this.onWindowResize);
    document.removeEventListener('visibilitychange', this.onVisChange);
    if (this.els?.button) {
      this.els.button.removeEventListener('pointerenter', this.onPodEnter);
      this.els.button.removeEventListener('pointermove', this.onPodMove);
      this.els.button.removeEventListener('pointerleave', this.onPodLeave);
    }
    if (isDevMode() && typeof window !== 'undefined' && window.__notifScene) {
      delete window.__notifScene;
    }
  }

  onPeekActivate(): void {
    this.peekOpen.emit();
  }

  onPeekClose(event?: Event): void {
    event?.stopPropagation();
    this.peekClose.emit();
  }

  onPeekHover(hovered: boolean): void {
    this.peekHovered = hovered;
    if (hovered) {
      this.syncLoop();
    }
  }

  private onWindowResize = () => {
    if (this.els) {
      this.measurePod(this.els.button);
      this.drawOnce();
    }
  };

  private computePhase(): Phase {
    if (this.count <= 0) return 'none';
    return this.unseen ? 'waiting' : 'seen';
  }

  private readTheme(): ThemeKey {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'dark' || attr === 'light') return attr;
    return this.themeMq?.matches ? 'dark' : 'light';
  }

  private onPodEnter = (e: PointerEvent) => {
    this.podHovered = true;
    this.updatePointerTarget(e);
    this.syncLoop();
  };

  private onPodMove = (e: PointerEvent) => {
    if (!this.podHovered) this.podHovered = true;
    this.updatePointerTarget(e);
    this.syncLoop();
  };

  private onPodLeave = () => {
    this.podHovered = false;
    this.targetLookX = 0;
    this.targetLookY = 0;
    this.syncLoop();
  };

  private updatePointerTarget(e: PointerEvent): void {
    const btn = this.els?.button;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    this.targetLookX = clamp(nx, -1, 1);
    this.targetLookY = clamp(ny, -1, 1);
  }

  private measurePod(button: HTMLElement): void {
    const rect = button.getBoundingClientRect();
    this.model.podR = Math.max(14, Math.round(rect.width / 2) || 19);
    const headroom = rect.top;
    this.model.catScale = headroom < 12 ? 0.48 : clamp((headroom - 2) / 23, 0.52, 0.92);
  }

  private handleVisibility(): void {
    if (document.hidden) {
      this.stopLoop();
    } else {
      this.syncLoop();
    }
  }

  private needsLoop(now: number): boolean {
    if (this.devFrozen || this.model.reduced || document.hidden) return false;
    return (
      this.model.phase === 'waiting' ||
      this.model.seq.kind !== 'none' ||
      now < this.model.peekUntil ||
      this.peekHovered ||
      this.podHovered ||
      this.model.hover > 0.01
    );
  }

  private syncLoop(): void {
    if (!this.els) return;
    this.els.peek = this.peekRef?.nativeElement ?? null;
    const now = performance.now() / 1000;
    if (!this.needsLoop(now)) {
      this.stopLoop();
      this.drawFrame(now);
      return;
    }
    if (this.rafId !== null) return;

    this.ngZone.runOutsideAngular(() => {
      const tick = (nowMs: number) => {
        if (!this.els || document.hidden || this.devFrozen) {
          this.rafId = null;
          return;
        }
        const t = nowMs / 1000;
        const seqActive = this.model.seq.kind !== 'none';
        const peekActive = t < this.model.peekUntil || this.peekHovered;
        const hoverActive = this.podHovered || this.model.hover > 0.01;

        // Throttle calm waiting idle to ~30 fps; full 60 fps during sequences, hover, & peek transitions
        if (!seqActive && !peekActive && !hoverActive && nowMs - this.lastTickMs < 32) {
          this.rafId = requestAnimationFrame(tick);
          return;
        }
        this.lastTickMs = nowMs;

        // Smooth mouse-reactive peek & eye-tracking outside Angular zone
        const hTarget = this.podHovered ? 1 : 0;
        this.model.hover = Math.abs(hTarget - this.model.hover) < 0.005 ? hTarget : lerp(this.model.hover, hTarget, 0.16);
        this.model.lookX = lerp(this.model.lookX, this.targetLookX, 0.22);
        this.model.lookY = lerp(this.model.lookY, this.targetLookY, 0.22);

        if (this.peekHovered && this.peek) {
          this.model.peekUntil = Math.max(this.model.peekUntil, t + 1.5);
        }

        if (seqActive && t - this.model.seq.t0 >= SEQ_DUR[this.model.seq.kind]) {
          this.model.shown = this.model.next;
          this.model.seq = { kind: 'none', t0: t, from: 0, to: 0, dir: 1 };
        }

        this.drawFrame(t);

        if (this.needsLoop(t)) {
          this.rafId = requestAnimationFrame(tick);
        } else {
          this.rafId = null;
        }
      };
      this.rafId = requestAnimationFrame(tick);
    });
  }

  private drawOnce(): void {
    if (!this.els) return;
    this.els.peek = this.peekRef?.nativeElement ?? null;
    this.drawFrame(performance.now() / 1000);
  }

  private drawFrame(now: number): void {
    if (!this.els) return;
    render(now, this.model, this.els);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private installDevHook(): void {
    if (!isDevMode() || typeof window === 'undefined') return;
    window.__notifScene = {
      render: (t: number, state?: Partial<Model>) => {
        if (!this.els) return;
        this.devFrozen = true;
        this.stopLoop();
        this.els.peek = this.peekRef?.nativeElement ?? null;
        const m: Model = {
          ...this.model,
          phase: 'waiting',
          shown: Math.max(0, this.count - 1),
          next: Math.max(1, this.count),
          seq: { kind: 'arrive', t0: 0, from: 0, to: 1, dir: 1 },
          peekUntil: 7.25,
          ...state,
        };
        render(t, m, this.els);
      },
      demo: (stage: StageKey = 'hod') => {
        if (!this.els) return;
        this.devFrozen = false;
        const now = performance.now() / 1000;
        this.model.stage = stage;
        this.model.phase = 'waiting';
        this.model.shown = Math.max(0, this.count);
        this.model.next = this.count + 1;
        this.model.seq = { kind: 'arrive', t0: now, from: 0, to: 1, dir: 1 };
        this.model.peekUntil = now + 7.25;
        this.syncLoop();
      },
    };
  }
}
