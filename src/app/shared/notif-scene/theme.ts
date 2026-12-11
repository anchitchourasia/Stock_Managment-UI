import { CAT_STYLE, type CatLook } from '../cat-roam/config';

export type ThemeKey = 'dark' | 'light';

export interface Theme {
  cat: CatLook;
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
    cat: CAT_STYLE.dark,
    fur: CAT_STYLE.dark.fur,
    eye: CAT_STYLE.dark.iris,
    eyeHighlight: CAT_STYLE.dark.highlight,
    halo: CAT_STYLE.dark.halo,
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
    cat: CAT_STYLE.light,
    fur: CAT_STYLE.light.fur,
    eye: CAT_STYLE.light.iris,
    eyeHighlight: CAT_STYLE.light.highlight,
    halo: CAT_STYLE.light.halo,
    haloAlpha: 0.26,
    edge: CAT_STYLE.light.rim,
    glowMul: 0.75,
    grain: 0.7,
    sheetFill: '#ffffff',
    sheetInk: '#1e1b4b',
    sheetRule: '#d9dbf2',
    spark: '#7c6cff',
  },
};
