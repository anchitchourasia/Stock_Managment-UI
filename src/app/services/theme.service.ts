import { Injectable, computed, effect, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark';

const STORAGE_KEY = 'ims_theme';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>(this.readInitialTheme());
  readonly isDark = computed(() => this.mode() === 'dark');

  constructor() {
    effect(() => {
      const m = this.mode();
      const root = document.documentElement;
      root.setAttribute('data-theme', m);
      root.style.colorScheme = m;
      try {
        localStorage.setItem(STORAGE_KEY, m);
      } catch {
        // Ignore storage errors in restricted contexts
      }
    });
  }

  setTheme(mode: ThemeMode): void {
    this.mode.set(mode);
  }

  toggle(): void {
    this.mode.update((m) => (m === 'dark' ? 'light' : 'dark'));
  }

  private readInitialTheme(): ThemeMode {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  }
}
