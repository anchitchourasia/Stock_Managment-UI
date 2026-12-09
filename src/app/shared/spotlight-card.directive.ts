import { Directive, ElementRef, HostBinding, Input, NgZone, OnDestroy, OnInit, inject } from '@angular/core';

export type SpotlightGlowColor = 'blue' | 'purple' | 'green' | 'red' | 'orange';

const GLOW_COLOR_MAP: Record<SpotlightGlowColor, { base: number; spread: number }> = {
  blue: { base: 220, spread: 180 },
  purple: { base: 280, spread: 220 },
  green: { base: 140, spread: 140 },
  red: { base: 0, spread: 160 },
  orange: { base: 28, spread: 160 }
};

/**
 * Adds a cursor-tracking spotlight surface & border glow using CSS custom properties.
 * Runs pointermove outside Angular's zone to avoid unnecessary change detection.
 */
@Directive({
  selector: '[appSpotlightCard]',
  standalone: true
})
export class SpotlightCardDirective implements OnInit, OnDestroy {
  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly ngZone = inject(NgZone);

  @Input('appSpotlightCard') glowColor: SpotlightGlowColor = 'blue';

  @HostBinding('attr.data-glow') readonly dataGlow = 'true';

  private removeListener: (() => void) | null = null;

  ngOnInit(): void {
    const host = this.el.nativeElement;
    const { base, spread } = GLOW_COLOR_MAP[this.glowColor] ?? GLOW_COLOR_MAP.blue;
    host.style.setProperty('--base', String(base));
    host.style.setProperty('--spread', String(spread));

    this.ngZone.runOutsideAngular(() => {
      const onPointerMove = (e: PointerEvent) => {
        host.style.setProperty('--x', e.clientX.toFixed(2));
        host.style.setProperty('--xp', (e.clientX / window.innerWidth).toFixed(2));
        host.style.setProperty('--y', e.clientY.toFixed(2));
        host.style.setProperty('--yp', (e.clientY / window.innerHeight).toFixed(2));
      };
      document.addEventListener('pointermove', onPointerMove, { passive: true });
      this.removeListener = () => document.removeEventListener('pointermove', onPointerMove);
    });
  }

  ngOnDestroy(): void {
    this.removeListener?.();
    this.removeListener = null;
  }
}
