import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  QueryList,
  SimpleChanges,
  ViewChild,
  ViewChildren
} from '@angular/core';
import { CommonModule } from '@angular/common';

export interface SpotlightTabItem {
  value: string;
  label: string;
  count?: number;
}

interface EdgeSpring {
  x: number;
  v: number;
  k: number;
}

@Component({
  selector: 'app-spotlight-tabs',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './spotlight-tabs.html',
  styleUrl: './spotlight-tabs.css'
})
export class SpotlightTabs implements AfterViewInit, OnChanges, OnDestroy {
  @Input({ required: true }) tabs: SpotlightTabItem[] = [];
  @Input({ required: true }) activeValue = '';
  @Output() tabChange = new EventEmitter<string>();

  @ViewChild('barEl', { static: true }) barEl!: ElementRef<HTMLDivElement>;
  @ViewChild('activePillEl', { static: true }) activePillEl!: ElementRef<HTMLDivElement>;
  @ViewChild('hoverPillEl', { static: true }) hoverPillEl!: ElementRef<HTMLDivElement>;
  @ViewChild('rimLightEl', { static: true }) rimLightEl!: ElementRef<HTMLDivElement>;
  @ViewChildren('tabBtn') tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;

  hoveredIndex = -1;

  private activeIndex = 0;
  private dirK = 0;
  private leftSpring: EdgeSpring = { x: 4, v: 0, k: 300 };
  private rightSpring: EdgeSpring = { x: 80, v: 0, k: 300 };
  private hoverLeft = 4;
  private hoverRight = 80;
  private hoverOpacity = 0;
  private raf = 0;
  private lastTs = 0;
  private initialized = false;

  ngAfterViewInit() {
    this.syncActiveIndex();
    this.snapToActive();
    this.initialized = true;
    this.lastTs = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  ngOnChanges(changes: SimpleChanges) {
    if ((changes['activeValue'] || changes['tabs']) && this.initialized) {
      const prev = this.activeIndex;
      this.syncActiveIndex();
      if (this.activeIndex !== prev) {
        this.dirK = this.activeIndex > prev ? 1 : -1;
      }
    }
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.raf);
  }

  selectTab(index: number, value: string) {
    if (index !== this.activeIndex) {
      this.dirK = index > this.activeIndex ? 1 : -1;
      this.activeIndex = index;
    }
    this.tabChange.emit(value);
  }

  onEnter(index: number) {
    this.hoveredIndex = index;
  }

  onLeave() {
    this.hoveredIndex = -1;
  }

  onKeyDown(event: KeyboardEvent) {
    const count = this.tabs.length;
    if (!count) return;
    let next = -1;
    if (event.key === 'ArrowRight') next = (this.activeIndex + 1) % count;
    else if (event.key === 'ArrowLeft') next = (this.activeIndex + count - 1) % count;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = count - 1;

    if (next >= 0) {
      event.preventDefault();
      const targetTab = this.tabs[next];
      this.selectTab(next, targetTab.value);
      this.tabBtns.get(next)?.nativeElement.focus();
    }
  }

  private syncActiveIndex() {
    const idx = this.tabs.findIndex((t) => t.value === this.activeValue);
    this.activeIndex = idx >= 0 ? idx : 0;
  }

  private getTabBounds(index: number): { left: number; right: number } | null {
    const btn = this.tabBtns?.get(index)?.nativeElement;
    if (!btn) return null;
    return { left: btn.offsetLeft, right: btn.offsetLeft + btn.offsetWidth };
  }

  private snapToActive() {
    const bounds = this.getTabBounds(this.activeIndex);
    if (!bounds) return;
    this.leftSpring.x = bounds.left;
    this.rightSpring.x = bounds.right;
    this.hoverLeft = bounds.left;
    this.hoverRight = bounds.right;
    this.applyDom(0);
  }

  private tick = (now: number) => {
    const dt = Math.min(0.04, Math.max(0.001, (now - this.lastTs) / 1000));
    this.lastTs = now;

    const bounds = this.getTabBounds(this.activeIndex);
    if (bounds) {
      const kLead = 230;
      const kTrail = 150;
      const targetKL = this.dirK < 0 ? kLead : kTrail;
      const targetKR = this.dirK > 0 ? kLead : kTrail;

      this.leftSpring.k += (targetKL - this.leftSpring.k) * Math.min(1, dt * 6);
      this.rightSpring.k += (targetKR - this.rightSpring.k) * Math.min(1, dt * 6);

      const cL = 2 * Math.sqrt(this.leftSpring.k);
      const cR = 2 * Math.sqrt(this.rightSpring.k);

      this.leftSpring.v += (this.leftSpring.k * (bounds.left - this.leftSpring.x) - cL * this.leftSpring.v) * dt;
      this.leftSpring.x += this.leftSpring.v * dt;

      this.rightSpring.v += (this.rightSpring.k * (bounds.right - this.rightSpring.x) - cR * this.rightSpring.v) * dt;
      this.rightSpring.x += this.rightSpring.v * dt;
    }

    const showHover = this.hoveredIndex >= 0 && this.hoveredIndex !== this.activeIndex;
    if (showHover) {
      const hBounds = this.getTabBounds(this.hoveredIndex);
      if (hBounds) {
        this.hoverLeft += (hBounds.left - this.hoverLeft) * Math.min(1, dt * 16);
        this.hoverRight += (hBounds.right - this.hoverRight) * Math.min(1, dt * 16);
      }
    }
    this.hoverOpacity += ((showHover ? 1 : 0) - this.hoverOpacity) * Math.min(1, dt * 14);

    this.applyDom(Math.abs(this.leftSpring.v) + Math.abs(this.rightSpring.v));
    this.raf = requestAnimationFrame(this.tick);
  };

  private applyDom(speed: number) {
    const w = Math.max(24, this.rightSpring.x - this.leftSpring.x);
    const activeEl = this.activePillEl.nativeElement;
    activeEl.style.left = `${this.leftSpring.x}px`;
    activeEl.style.width = `${w}px`;

    const rimEl = this.rimLightEl.nativeElement;
    const focus = speed > 35 ? 0.45 : 1;
    const rw = w * (0.4 + 0.5 * focus);
    rimEl.style.left = `${this.leftSpring.x + w / 2 - rw / 2}px`;
    rimEl.style.width = `${rw}px`;
    rimEl.style.opacity = String(0.55 + 0.45 * focus);

    const hoverEl = this.hoverPillEl.nativeElement;
    hoverEl.style.left = `${this.hoverLeft}px`;
    hoverEl.style.width = `${Math.max(24, this.hoverRight - this.hoverLeft)}px`;
    hoverEl.style.opacity = this.hoverOpacity.toFixed(3);
  }
}
