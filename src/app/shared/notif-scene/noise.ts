// One fixed table of pseudo-random values (a Park–Miller generator, seed 11) that every grainy surface reads.
// Indexed by pixel (y · 1080 + x), so the same pixel always gets the same value and every frame renders the same.

import { clamp } from './ease';

const STAGE = 1080;
const N = STAGE * STAGE + 8192;
const NZ = new Float32Array(N);
{
  let s = 11;
  for (let i = 0; i < N; i++) {
    s = (s * 16807) % 2147483647;
    NZ[i] = s / 2147483647;
  }
}

/** The table value at index i; indices outside the table wrap around. */
export const noise = (i: number) => NZ[i >= 0 && i < N ? i : ((i % N) + N) % N];

/** A box of canvas pixels. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Turns the soft edges of whatever is drawn in `box` into grain: semi-transparent pixels become randomly on or off
 * (denser where the alpha is higher) and every lit pixel's brightness is jittered by ±13·amt levels. The pattern
 * shifts with t, so the grain crawls. `top` is how many canvas rows sit above the stage's top edge.
 */
export function grain(ctx: CanvasRenderingContext2D, t: number, amt: number, box: Box, top = 0) {
  const { x, y, w, h } = box;
  if (w <= 0 || h <= 0) return;
  const img = ctx.getImageData(x, y, w, h);
  const d = img.data;
  const o = Math.floor((t * 7919) % 8192);
  for (let row = 0, i = 0; row < h; row++) {
    let p = (y + row - top) * STAGE + x + o;
    for (let col = 0; col < w; col++, i += 4, p++) {
      const a = d[i + 3];
      if (!a) continue;
      const av = a / 255;
      const n = noise(p);
      const k = av >= 0.9 ? 1 : clamp((av * 1.5 - n * 0.9) * 2.6);
      d[i + 3] = 255 * clamp(av * 1.3) * k;
      const lift = (noise(p + 131) - 0.5) * 26 * amt;
      d[i] = clamp(d[i] + lift, 0, 255);
      d[i + 1] = clamp(d[i + 1] + lift, 0, 255);
      d[i + 2] = clamp(d[i + 2] + lift, 0, 255);
    }
  }
  ctx.putImageData(img, x, y);
}
