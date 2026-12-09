import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * Compact 22px 3D rotating frosted-glass cube accent for the Sidebar Brand Header.
 * Pure CSS 3D transform (no WebGL/JS loops); automatically hides when sidebar collapses.
 */
@Component({
  selector: 'app-glass-cube',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="gc-scene" aria-hidden="true">
      <div class="gc-cube">
        <span class="gc-face f1"></span>
        <span class="gc-face f2"></span>
        <span class="gc-face f3"></span>
        <span class="gc-face f4"></span>
        <span class="gc-face f5"></span>
        <span class="gc-face f6"></span>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-left: auto;
        flex-shrink: 0;
        pointer-events: none;
      }
      :host-context(.dashboard.sidebar-collapsed) {
        display: none;
      }
      .gc-scene {
        width: 22px;
        height: 22px;
        perspective: 110px;
      }
      .gc-cube {
        width: 100%;
        height: 100%;
        position: relative;
        transform-style: preserve-3d;
        animation: gcSpin 14s linear infinite;
      }
      .gc-face {
        position: absolute;
        inset: 2px;
        border-radius: 3px;
        border: 1px solid rgba(147, 197, 253, 0.45);
        background: linear-gradient(135deg, rgba(96, 165, 250, 0.24), rgba(56, 189, 248, 0.08));
        box-shadow: inset 0 0 6px rgba(255, 255, 255, 0.16);
      }
      .f1 { transform: rotateY(0deg) translateZ(9px); }
      .f2 { transform: rotateY(90deg) translateZ(9px); }
      .f3 { transform: rotateY(180deg) translateZ(9px); }
      .f4 { transform: rotateY(-90deg) translateZ(9px); }
      .f5 { transform: rotateX(90deg) translateZ(9px); }
      .f6 { transform: rotateX(-90deg) translateZ(9px); }

      @keyframes gcSpin {
        0% { transform: rotateX(-22deg) rotateY(0deg); }
        50% { transform: rotateX(18deg) rotateY(180deg); }
        100% { transform: rotateX(-22deg) rotateY(360deg); }
      }
    `
  ]
})
export class GlassCube {}
