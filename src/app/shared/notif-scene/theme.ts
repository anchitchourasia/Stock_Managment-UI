export type ThemeKey = 'dark' | 'light';

export interface Theme {
  fur: string;
  eye: string;
  eyeHighlight: string;
  halo: string;
  haloAlpha: number;
  /** soft outline used if needed for contrast */
  edge: string | null;
  glowMul: number;
  grain: number;
  sheetFill: string;
  sheetInk: string;
  sheetRule: string;
  spark: string;
}

export const THEMES: Record<ThemeKey, Theme> = {
  dark: {
    fur: '#f3f1ff',
    eye: '#120f2a',
    eyeHighlight: '#fbbf24',
    halo: '#f3f1ff',
    haloAlpha: 0.55,
    edge: null,
    glowMul: 1,
    grain: 1,
    sheetFill: '#fffdf6',
    sheetInk: '#1e1b4b',
    sheetRule: '#cfc9b3',
    spark: '#ffffff',
  },
  light: {
    fur: '#18182b',
    eye: '#fbbf24',
    eyeHighlight: '#fffbeb',
    halo: '#7c6cff',
    haloAlpha: 0.26,
    edge: null,
    glowMul: 0.75,
    grain: 0.7,
    sheetFill: '#ffffff',
    sheetInk: '#1e1b4b',
    sheetRule: '#d9dbf2',
    spark: '#7c6cff',
  },
};
