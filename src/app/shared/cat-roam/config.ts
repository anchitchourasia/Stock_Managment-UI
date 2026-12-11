import { isDevMode } from '@angular/core';

export const ROAM = {
  IDLE_MS: 120_000,       // 2 minutes without activity
  MAX_ROAM_MS: 300_000,   // after 5 minutes of play the cat calmly goes home
  WHEN_UNSEEN: false,
  MAX_LEAP: 520,
  WALK: 95,
  TROT: 190,
  RUN: 1250,
  STRIDE: 26,
  /** Normalised rig height H = 100 -> ~46 px on screen across all poses */
  SCALE: 0.46,
  BUTTERFLIES: 2,
  RESCAN_MS: 1500,
  PX: 1.5,
  KEY: 'ims_cat_roam',
} as const;

export function effectiveIdleMs(): number {
  if (typeof window !== 'undefined' && isDevMode()) {
    const raw = new URLSearchParams(window.location.search).get('idle');
    const parsed = raw ? Number(raw) : NaN;
    if (Number.isFinite(parsed) && parsed >= 500) return parsed;
  }
  return ROAM.IDLE_MS;
}

export interface CatLook {
  fur: string;
  furFar: string;
  contour: string;
  earInner: string;
  iris: string;
  irisRim: string;
  pupil: string;
  highlight: string;
  nose: string;
  whisker: string;
  collar: string;
  collarEdge: string;
  star: string;
  shadow: string;
  rim: string;
  halo: string;
  haloAlpha: number;
  grain: number;
}

export const CAT_STYLE = {
  // light mode: the black (aubergine) cat from the reference
  light: {
    fur: '#2f2733',
    furFar: '#221c28',
    contour: '#4a3f56',
    earInner: '#f08d84',
    iris: '#f2b705',
    irisRim: '#e3a000',
    pupil: '#1b1620',
    highlight: '#ffffff',
    nose: '#e0707a',
    whisker: '#e8c547',
    collar: '#6c3aa8',
    collarEdge: '#8a5bc7',
    star: '#c9a0e8',
    shadow: 'rgba(212,184,224,.75)',
    rim: 'rgba(140,125,255,.35)',
    halo: '#7c6cff',
    haloAlpha: 0.14,
    grain: 0.08,
  },
  // dark mode: the same cat in white
  dark: {
    fur: '#f4f2fb',
    furFar: '#cfcae6',
    contour: '#b9b3d6',
    earInner: '#f3a6b3',
    iris: '#f2b705',
    irisRim: '#e3a000',
    pupil: '#1b1620',
    highlight: '#ffffff',
    nose: '#ee8a9a',
    whisker: '#cfc8ff',
    collar: '#7c4dd8',
    collarEdge: '#9a74ec',
    star: '#d9b8f5',
    shadow: 'rgba(124,108,255,.28)',
    rim: 'rgba(255,255,255,.0)',
    halo: '#f4f2fb',
    haloAlpha: 0.28,
    grain: 0.08,
  },
} as const satisfies Record<'dark' | 'light', CatLook>;

export const CAT: Record<'dark' | 'light', CatLook> = CAT_STYLE;

export const BUTTERFLY: Record<'dark' | 'light', Array<[string, string]>> = {
  dark: [
    ['#a78bfa', '#67e8f9'],
    ['#e6f26a', '#4ade80'],
    ['#f0abfc', '#60a5fa'],
  ],
  light: [
    ['#7c3aed', '#2dd4bf'],
    ['#ea580c', '#f59e0b'],
    ['#2563eb', '#db2777'],
  ],
};

export function isRoamKilled(): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  try {
    if (localStorage.getItem(ROAM.KEY) === 'off') return true;
  } catch {
    // Ignore storage access errors
  }
  if (new URLSearchParams(window.location.search).has('nocat')) return true;
  // Keep cat-roam live even when OS power-saver/RDP enables prefers-reduced-motion (matches Issue-28).
  if (
    window.matchMedia &&
    !window.matchMedia('(any-pointer: fine)').matches &&
    !window.matchMedia('(pointer: fine)').matches
  ) {
    return true;
  }
  return false;
}
