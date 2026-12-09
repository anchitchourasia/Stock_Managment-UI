import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, ViewChild, inject } from '@angular/core';
import { ThemeService } from '../../services/theme.service';
import { createEngine, type Engine } from '../aquarium/engine';

@Component({
  selector: 'app-aquarium-toggle',
  standalone: true,
  template: `
    <div class="aq-shell" [title]="themeService.isDark() ? 'Night mode — click to switch to Bright mode' : 'Bright mode — click to switch to Night mode'">
      <div #wrap class="aq-wrap">
        <div #tank class="aq-tank">
          <canvas #canvas aria-hidden="true"></canvas>
          <button
            #hit
            class="aq-hit"
            type="button"
            role="switch"
            aria-checked="false"
            aria-label="Night mode"
          ></button>
          <span #status class="aq-vh" role="status" aria-live="polite"></span>
        </div>
      </div>

      <button type="button" class="aq-label-btn" (click)="triggerToggle()">
        <span class="aq-mode">{{ themeService.isDark() ? 'Night Mode' : 'Bright Mode' }}</span>
        <span class="aq-hint">Click to switch</span>
      </button>
    </div>
  `,
  styles: [`
    :host {
      display: inline-flex;
      align-items: center;
      flex-shrink: 0;
    }
    .aq-shell {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 3px 10px 3px 4px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.04);
      border: 1px solid rgba(15, 23, 42, 0.08);
    }
    :host-context([data-theme="dark"]) .aq-shell {
      background: rgba(255, 255, 255, 0.06);
      border-color: rgba(255, 255, 255, 0.12);
    }
    .aq-wrap {
      width: 88px;
      height: 46px;
      display: grid;
      place-items: center;
    }
    .aq-tank {
      position: relative;
      max-width: 100%;
    }
    .aq-tank canvas {
      display: block;
      max-width: 100%;
    }
    .aq-hit {
      position: absolute;
      margin: 0;
      padding: 0;
      border: 0;
      background: transparent;
      cursor: grab;
      touch-action: pan-y;
      user-select: none;
      -webkit-user-select: none;
      -webkit-tap-highlight-color: transparent;
    }
    .aq-hit:active {
      cursor: grabbing;
    }
    .aq-hit:focus {
      outline: none;
    }
    .aq-hit:focus-visible {
      outline: 2px solid #3b82f6;
      outline-offset: 4px;
    }
    .aq-label-btn {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      border: 0;
      background: transparent;
      padding: 2px 0;
      cursor: pointer;
      text-align: left;
      line-height: 1.15;
    }
    .aq-mode {
      font-size: 12px;
      font-weight: 700;
      color: #1e293b;
      white-space: nowrap;
    }
    .aq-hint {
      font-size: 10.5px;
      font-weight: 500;
      color: #64748b;
      white-space: nowrap;
    }
    :host-context([data-theme="dark"]) .aq-mode {
      color: #f1f5f9;
    }
    :host-context([data-theme="dark"]) .aq-hint {
      color: #94a3b8;
    }
    @media (max-width: 640px) {
      .aq-label-btn {
        display: none;
      }
      .aq-shell {
        padding: 2px;
      }
    }
    .aq-vh {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  `]
})
export class AquariumToggleComponent implements AfterViewInit, OnDestroy {
  private readonly ngZone = inject(NgZone);
  readonly themeService = inject(ThemeService);

  @ViewChild('wrap', { static: true }) wrapRef!: ElementRef<HTMLDivElement>;
  @ViewChild('tank', { static: true }) tankRef!: ElementRef<HTMLDivElement>;
  @ViewChild('canvas', { static: true }) canvasRef!: ElementRef<HTMLCanvasElement>;
  @ViewChild('hit', { static: true }) hitRef!: ElementRef<HTMLButtonElement>;
  @ViewChild('status', { static: true }) statusRef!: ElementRef<HTMLSpanElement>;

  private engine: Engine | null = null;

  triggerToggle(): void {
    this.hitRef?.nativeElement.click();
  }

  ngAfterViewInit(): void {
    const initialLight = !this.themeService.isDark();
    this.ngZone.runOutsideAngular(() => {
      this.engine = createEngine(
        {
          wrap: this.wrapRef.nativeElement,
          tank: this.tankRef.nativeElement,
          canvas: this.canvasRef.nativeElement,
          hit: this.hitRef.nativeElement,
          status: this.statusRef.nativeElement
        },
        {
          initialLight,
          onThemeChange: (lightOn) => {
            this.ngZone.run(() => this.themeService.setTheme(lightOn ? 'light' : 'dark'));
          }
        }
      );
      this.engine.start();
    });
  }

  ngOnDestroy(): void {
    this.engine?.dispose();
    this.engine = null;
  }
}
