import { clamp, eio, lerp, seg } from '../notif-scene/ease';

export interface Pt {
  x: number;
  y: number;
}

export const TAU = Math.PI * 2;

/** Two-bone IK (hip -> knee -> paw) relative to the hip. */
export function ik(l1: number, l2: number, tx: number, ty: number, bend: 1 | -1): [number, number] {
  const d = Math.min(Math.hypot(tx, ty), l1 + l2 - 0.01);
  if (d <= 0.001) return [0, l1];
  const a = Math.atan2(ty, tx);
  const c1 = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const k = a + bend * c1;
  return [Math.cos(k) * l1, Math.sin(k) * l1];
}

/** Foot target for one leg: stance slides back on the ground, swing lifts and carries forward. */
export function foot(phase: number, stride: number, lift: number): [number, number] {
  const p = ((phase % TAU) + TAU) % TAU;
  if (p < Math.PI) return [lerp(stride / 2, -stride / 2, p / Math.PI), 0];
  const q = (p - Math.PI) / Math.PI;
  return [lerp(-stride / 2, stride / 2, eio(q)), -Math.sin(q * Math.PI) * lift];
}

export type TailMode = 'up' | 'neutral' | 'low' | 'twitch' | 'bottle';

/** Pure travelling-wave tail angles (no spring state needed). */
export function tailAngles(t: number, mode: TailMode, n = 5): number[] {
  const base = { up: -1.0, neutral: -0.45, low: 0.15, twitch: -0.5, bottle: -1.15 }[mode];
  const amp = mode === 'twitch' ? 0.55 : mode === 'bottle' ? 0.12 : 0.22;
  return Array.from(
    { length: n },
    (_, i) =>
      base * (0.6 + (0.4 * i) / (n - 1)) +
      amp * Math.sin(t * 3.1 - i * 0.65) * (0.35 + (0.65 * i) / (n - 1))
  );
}

export function leapParams(a: Pt, b: Pt): { dur: number; peak: number } {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dist = Math.hypot(dx, dy);
  return {
    dur: clamp(0.42 + dist * 0.0009, 0.42, 0.9),
    peak: clamp(0.26 * dist + Math.max(0, -dy) * 0.4, 36, 190),
  };
}

export function leapAt(u: number, a: Pt, b: Pt, peak: number) {
  const x = lerp(a.x, b.x, u);
  const y = lerp(a.y, b.y, u) - peak * 4 * u * (1 - u);
  const vx = b.x - a.x;
  const vy = b.y - a.y - peak * 4 * (1 - 2 * u);
  const tilt = clamp(Math.atan2(vy, Math.abs(vx)) * 0.7, -0.9, 0.9) * (Math.sign(vx) || 1);
  return { x, y, tilt, reach: u, flip: vx < 0 };
}

/** Damped landing squash curve (0 -> peak -> 0). */
export function squashCurve(t: number, at: number, dur = 0.35): number {
  const l = seg(t, at, at + dur);
  return l > 0 && l < 1 ? Math.sin(l * Math.PI) * Math.exp(-l * 2.2) : 0;
}
