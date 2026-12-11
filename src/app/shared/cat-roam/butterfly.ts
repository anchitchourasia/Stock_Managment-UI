import { eio, lerp, seg } from '../notif-scene/ease';
import type { PerchRef } from './director';
import { edgeOf } from './perches';

export interface FlyAnchor {
  t: number;
  x: number;
  y: number;
  ref?: PerchRef;
  oy?: number;
}

export interface Fly {
  seed: number;
  born: number;
  anchors: FlyAnchor[];
  palette: [string, string];
  gone?: number;
}

function resolveAnchor(a: FlyAnchor): { x: number; y: number } {
  if (a.ref && a.ref.perch.el.isConnected) {
    const e = edgeOf(a.ref.perch);
    return { x: lerp(e.x0, e.x1, a.ref.u), y: e.y + (a.oy ?? -36) };
  }
  return { x: a.x, y: a.y };
}

function anchorAt(f: Fly, now: number): { x: number; y: number } {
  let idx = 0;
  for (let i = 1; i < f.anchors.length; i++) {
    if (now >= f.anchors[i].t) idx = i;
    else break;
  }
  const curr = f.anchors[idx];
  const prev = f.anchors[Math.max(0, idx - 1)];
  const p0 = resolveAnchor(prev);
  const p1 = resolveAnchor(curr);
  const k = idx === 0 ? 1 : eio(seg(now, curr.t, curr.t + 0.9));
  return { x: lerp(p0.x, p1.x, k), y: lerp(p0.y, p1.y, k) };
}

export function flyAt(f: Fly, now: number): { x: number; y: number; heading: number; flap: number } {
  const t = now - f.born + f.seed * 10;
  const a = anchorAt(f, now);
  const at = (tt: number) => ({
    x: a.x + 38 * Math.sin(tt * 1.7 + f.seed) + 14 * Math.sin(tt * 4.1),
    y: a.y + 26 * Math.sin(tt * 2.3 + f.seed * 2) + 10 * Math.sin(tt * 5.3) - 10 * Math.abs(Math.sin(tt * 3)),
  });
  const p0 = at(t);
  const p1 = at(t + 0.03);
  return { x: p0.x, y: p0.y, heading: Math.atan2(p1.y - p0.y, p1.x - p0.x), flap: t * 22 };
}

export function drawButterfly(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  heading: number,
  flap: number,
  scale: number,
  alpha: number,
  palette: [string, string],
  isDark: boolean
): void {
  if (alpha <= 0.01 || scale <= 0.01) return;
  const wingScaleX = 0.2 + 0.8 * Math.abs(Math.cos(flap));

  c.save();
  c.globalAlpha = alpha;
  c.translate(x, y);
  c.rotate(heading + Math.PI / 2);
  c.scale(scale, scale);

  if (isDark) {
    c.shadowColor = palette[0];
    c.shadowBlur = 10;
  }

  // Wings (symmetric)
  c.save();
  c.scale(wingScaleX, 1);
  for (const sx of [-1, 1] as const) {
    c.save();
    c.scale(sx, 1);
    // Upper wing lobe
    const g = c.createLinearGradient(0, -8, 9, 2);
    g.addColorStop(0, palette[0]);
    g.addColorStop(1, palette[1]);
    c.fillStyle = g;
    c.beginPath();
    c.moveTo(0, -1);
    c.bezierCurveTo(4, -10, 12, -8, 9, 0);
    c.bezierCurveTo(7, 2, 2, 2, 0, 1);
    c.closePath();
    c.fill();
    if (!isDark) {
      c.strokeStyle = 'rgba(20, 19, 34, 0.55)';
      c.lineWidth = 0.8;
      c.stroke();
    }

    // Lower wing lobe
    c.fillStyle = palette[1];
    c.beginPath();
    c.moveTo(0, 1);
    c.bezierCurveTo(5, 1, 8, 5, 5, 8);
    c.bezierCurveTo(2, 9, 1, 5, 0, 3);
    c.closePath();
    c.fill();
    if (!isDark) {
      c.strokeStyle = 'rgba(20, 19, 34, 0.55)';
      c.lineWidth = 0.8;
      c.stroke();
    }
    c.restore();
  }
  c.restore();

  c.shadowBlur = 0;
  // Body + antennae
  c.fillStyle = isDark ? '#f8fafc' : '#141322';
  c.beginPath();
  c.ellipse(0, 0.5, 1.1, 4.4, 0, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = isDark ? '#e2e8f0' : '#141322';
  c.lineWidth = 0.7;
  c.beginPath();
  c.moveTo(-0.4, -3.5);
  c.quadraticCurveTo(-2.2, -6.5, -3.2, -7.2);
  c.moveTo(0.4, -3.5);
  c.quadraticCurveTo(2.2, -6.5, 3.2, -7.2);
  c.stroke();

  c.restore();
}
