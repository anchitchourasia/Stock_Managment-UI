// Small math helpers shared by the timeline, the glows and the cat. Every curve takes and returns 0..1.

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 before a, 1 after b, linear in between. */
export const seg = (t: number, a: number, b: number) => clamp((t - a) / (b - a));
/** Cubic ease-out. */
export const eo = (t: number) => 1 - Math.pow(1 - t, 3);
/** Cubic ease-in-out. */
export const eio = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Ease-out with a 1.5 overshoot ("back"): the cards rise a little past their spot and settle. */
export const back = (t: number) => {
  const c = 1.5;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};
/** A soft bump: 1 when `d` (time from the peak) is 0, falling off like a Gaussian of width `w`. Presses and landings. */
export const bump = (d: number, w: number) => Math.exp(-Math.pow(d / w, 2));
