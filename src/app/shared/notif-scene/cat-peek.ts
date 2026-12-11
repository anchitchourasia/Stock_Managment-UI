import { clamp, eo, lerp, seg } from './ease';
import type { Theme } from './theme';

export interface PeekPose {
  rise: number;
  tilt: number;
  blink: number;
  flick: number;
  lookX?: number;
  lookY?: number;
}

export interface CatGeom {
  x: number;
  top: number;
  s: number;
}

function ear(c: CanvasRenderingContext2D, sx: -1 | 1, rot: number) {
  c.save();
  c.translate(sx * 11, -8);
  c.rotate(rot * sx);
  c.beginPath();
  c.moveTo(-sx * 2, 2);
  c.lineTo(0, -14);
  c.lineTo(sx * 8, 0);
  c.closePath();
  c.fill();
  c.restore();
}

/** Front-facing head peeking over the pod's top edge. Drawn on the UNDER canvas (behind the glass). */
export function drawPeekCat(c: CanvasRenderingContext2D, p: PeekPose, th: Theme, g: CatGeom) {
  if (p.rise <= 0.001) return;
  const hy = g.top + 24 * g.s - p.rise * 30 * g.s; // rise 0 hidden, 0.2 ears, 1 peeking
  c.save();
  c.translate(g.x, hy);
  c.rotate(p.tilt);
  c.scale(g.s, g.s);
  c.fillStyle = th.fur;
  c.lineJoin = 'round';
  if (th.edge) {
    c.shadowColor = th.edge;
    c.shadowBlur = 3 / g.s;
  }
  ear(c, -1, 0);
  ear(c, 1, p.flick * 0.45);
  c.beginPath();
  c.ellipse(0, 0, 15, 12.5, 0, 0, Math.PI * 2);
  c.fill();
  c.shadowBlur = 0;
  c.fillStyle = th.eye;
  const lx = (p.lookX ?? 0) * 1.4;
  const ly = (p.lookY ?? 0) * 0.9;
  c.beginPath();
  c.ellipse(-6 + lx, 1 + ly, 2.1, 2.9 * p.blink, 0, 0, 7);
  c.fill();
  c.beginPath();
  c.ellipse(6 + lx, 1 + ly, 2.1, 2.9 * p.blink, 0, 0, 7);
  c.fill();
  if (p.blink > 0.4) {
    c.fillStyle = th.eyeHighlight;
    c.beginPath();
    c.arc(-6.6 + lx * 1.15, 0.1 + ly * 1.15, 0.85, 0, 7);
    c.arc(5.4 + lx * 1.15, 0.1 + ly * 1.15, 0.85, 0, 7);
    c.fill();
  }
  c.restore();
}

/** 0 -> 1 -> 0 : paw rises until 0.08 s before `at`, then slams down. */
export const pawLift = (t: number, at: number) => eo(seg(t, at - 0.3, at - 0.08)) * (1 - seg(t, at - 0.08, at));

const paw = (c: CanvasRenderingContext2D, x: number, y: number, s: number) => {
  c.beginPath();
  c.ellipse(x, y, 5.2 * s, 3.6 * s, 0, 0, Math.PI * 2);
  c.fill();
};

/** Paws gripping the top edge, drawn on the OVER canvas. The left paw is the tapping one. */
export function drawPaws(c: CanvasRenderingContext2D, rise: number, lift: number, th: Theme, g: CatGeom, landX: number) {
  const a = clamp(seg(rise, 0.55, 0.9));
  if (a <= 0) return;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = th.fur;
  if (th.edge) {
    c.shadowColor = th.edge;
    c.shadowBlur = 3;
  }
  const y = g.top + 1.2 * g.s;
  paw(c, g.x + 10 * g.s, y, g.s);
  paw(c, lerp(g.x - 10 * g.s, g.x + landX, lift), y - lift * 15 * g.s, g.s);
  c.restore();
}

function rrect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

export interface SheetPose {
  x: number;
  y: number;
  rot: number;
  scale: number;
  alpha: number;
  stamp: number;
}

/** The flying requisition sheet + stage stamp (OVER canvas). `stamp` 0..1 (back-eased). */
export function drawSheet(
  c: CanvasRenderingContext2D,
  p: SheetPose,
  th: Theme,
  rgb: string,
  label: string,
  fontFamily = 'system-ui, sans-serif'
) {
  if (p.alpha <= 0.01) return;
  c.save();
  c.globalAlpha = p.alpha;
  c.translate(p.x, p.y);
  c.rotate(p.rot);
  c.scale(p.scale, p.scale);
  c.shadowColor = `rgba(${rgb},.55)`;
  c.shadowBlur = 8;
  c.fillStyle = th.sheetFill;
  rrect(c, -22, -17, 44, 34, 4);
  c.fill();
  c.shadowBlur = 0;
  c.save();
  rrect(c, -22, -17, 44, 34, 4);
  c.clip();
  c.fillStyle = `rgb(${rgb})`;
  c.fillRect(-22, -17, 44, 6);
  c.fillStyle = th.sheetRule;
  c.fillRect(-16, -5, 26, 2.4);
  c.fillRect(-16, 1, 32, 2.4);
  c.fillRect(-16, 7, 20, 2.4);
  c.restore();
  if (p.stamp > 0) {
    c.save();
    c.translate(7, 7);
    c.rotate(-0.21);
    c.scale(lerp(2.6, 1, p.stamp), lerp(2.6, 1, p.stamp));
    c.globalAlpha = p.alpha * clamp(p.stamp * 3);
    c.strokeStyle = `rgb(${rgb})`;
    c.lineWidth = 1.4;
    rrect(c, -17, -6, 34, 12, 2.5);
    c.stroke();
    c.fillStyle = `rgb(${rgb})`;
    c.font = `800 7.5px ${fontFamily}`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, 0, 0.5);
    c.restore();
  }
  c.restore();
}

/** Grainy sparks trailing the sheet (OVER canvas). */
export function drawSparks(c: CanvasRenderingContext2D, pts: Array<[number, number, number]>, th: Theme, rgb: string) {
  for (const [x, y, a] of pts) {
    c.globalAlpha = a;
    c.fillStyle = `rgba(${rgb},.55)`;
    c.beginPath();
    c.arc(x, y, 5, 0, 7);
    c.fill();
    c.fillStyle = th.spark;
    c.beginPath();
    c.arc(x, y, 1.6, 0, 7);
    c.fill();
  }
  c.globalAlpha = 1;
}

/** A diagonal sheen sweeping across the pod; k 0..1 (OVER canvas, clipped to the pod circle). */
export function drawSheen(c: CanvasRenderingContext2D, cx: number, cy: number, r: number, k: number, th: Theme) {
  if (k <= 0 || k >= 1) return;
  c.save();
  c.beginPath();
  c.arc(cx, cy, r, 0, 7);
  c.clip();
  const x = lerp(cx - r * 1.6, cx + r * 1.6, k);
  const g = c.createLinearGradient(x - 12, cy - r, x + 12, cy + r);
  const tint = th.edge ? '124,108,255' : '230,225,255';
  g.addColorStop(0, `rgba(${tint},0)`);
  g.addColorStop(0.5, `rgba(${tint},${th.edge ? 0.22 : 0.3})`);
  g.addColorStop(1, `rgba(${tint},0)`);
  c.fillStyle = g;
  c.fillRect(cx - r, cy - r, r * 2, r * 2);
  c.restore();
}
