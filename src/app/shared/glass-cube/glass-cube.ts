import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * 3D rotating HEG Brand Glass Cube for the Sidebar Brand Header.
 * Combines the HEG logo across the 4 side faces with frosted-glass top/bottom caps in pure CSS 3D.
 */
@Component({
  selector: 'app-glass-cube',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="gc-scene" aria-label="HEG Logo">
      <div class="gc-cube">
        <span class="gc-face gc-logo-face f1"><img src="/heg-logo.png" alt="HEG" class="gc-logo" /></span>
        <span class="gc-face gc-logo-face f2"><img src="/heg-logo.png" alt="" class="gc-logo" /></span>
        <span class="gc-face gc-logo-face f3"><img src="/heg-logo.png" alt="" class="gc-logo" /></span>
        <span class="gc-face gc-logo-face f4"><img src="/heg-logo.png" alt="" class="gc-logo" /></span>
        <span class="gc-face gc-cap f5"></span>
        <span class="gc-face gc-cap f6"></span>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 40px;
        height: 40px;
        min-width: 40px;
        flex-shrink: 0;
      }
      .gc-scene {
        width: 32px;
        height: 32px;
        perspective: 180px;
        transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
      }
      :host:hover .gc-scene {
        transform: scale(1.08);
      }
      .gc-cube {
        width: 100%;
        height: 100%;
        position: relative;
        transform-style: preserve-3d;
        animation: gcSpin 16s linear infinite;
      }
      :host:hover .gc-cube {
        animation-play-state: paused;
      }
      .gc-face {
        position: absolute;
        inset: 0;
        border-radius: 7px;
        backface-visibility: visible;
      }
      .gc-logo-face {
        background: rgba(255, 255, 255, 0.95);
        border: 1px solid rgba(191, 219, 254, 0.75);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 0 10px rgba(59, 130, 246, 0.2);
        display: grid;
        place-items: center;
        padding: 3px;
        overflow: hidden;
      }
      .gc-logo {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }
      .gc-cap {
        border: 1px solid rgba(147, 197, 253, 0.5);
        background: linear-gradient(135deg, rgba(96, 165, 250, 0.34), rgba(56, 189, 248, 0.14));
        box-shadow: inset 0 0 8px rgba(255, 255, 255, 0.24);
      }
      .f1 { transform: rotateY(0deg) translateZ(16px); }
      .f2 { transform: rotateY(90deg) translateZ(16px); }
      .f3 { transform: rotateY(180deg) translateZ(16px); }
      .f4 { transform: rotateY(-90deg) translateZ(16px); }
      .f5 { transform: rotateX(90deg) translateZ(16px); }
      .f6 { transform: rotateX(-90deg) translateZ(16px); }

      @keyframes gcSpin {
        0%   { transform: rotateX(-14deg) rotateY(0deg); }
        50%  { transform: rotateX(12deg) rotateY(180deg); }
        100% { transform: rotateX(-14deg) rotateY(360deg); }
      }
    `
  ]
})
export class GlassCube {}
