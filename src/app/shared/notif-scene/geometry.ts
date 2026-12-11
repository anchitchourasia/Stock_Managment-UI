export const PX = 2; // canvas px per logical px
export const SCENE = { w: 420, h: 300, cx: 330, cy: 70 };

export interface Pod {
  cx: number;
  cy: number;
  r: number;
  top: number;
}

export const pod = (r: number): Pod => ({ cx: SCENE.cx, cy: SCENE.cy, r, top: SCENE.cy - r });

/** All relative to the pod centre */
export const SHEET = { w: 44, h: 34, from: [-215, 84], ctrl: [-120, -78], land: [-6, -17] } as const;
export const GLOW = { stroke: 9, blur: 8, reach: 40 }; // logical px
export const CAT_REACH = 56; // logical px around the cat read by grain()

export const quad = (
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  u: number
): [number, number] => {
  const m = 1 - u;
  return [m * m * a[0] + 2 * m * u * b[0] + u * u * c[0], m * m * a[1] + 2 * m * u * b[1] + u * u * c[1]];
};
