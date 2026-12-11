import { clamp } from './ease';
import { CAT_REACH, GLOW, PX, SCENE, type Pod } from './geometry';
import { grain, type Box } from './noise';
import type { Theme } from './theme';

export interface Layer {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  scratch?: HTMLCanvasElement;
  scratchCtx?: CanvasRenderingContext2D;
  lastBox?: Box | null;
  clear(): void;
}

export function createLayer(canvas: HTMLCanvasElement, willReadFrequently = false, withScratch = false): Layer {
  canvas.width = SCENE.w * PX;
  canvas.height = SCENE.h * PX;
  const ctx = canvas.getContext('2d', willReadFrequently ? { willReadFrequently: true } : undefined);
  if (!ctx) throw new Error('notif-scene: no 2D canvas');
  ctx.setTransform(PX, 0, 0, PX, 0, 0);

  let scratch: HTMLCanvasElement | undefined;
  let scratchCtx: CanvasRenderingContext2D | undefined;
  if (withScratch) {
    scratch = document.createElement('canvas');
    scratch.width = SCENE.w * PX;
    scratch.height = SCENE.h * PX;
    const sc = scratch.getContext('2d');
    if (sc) {
      sc.setTransform(PX, 0, 0, PX, 0, 0);
      scratchCtx = sc;
    }
  }

  return {
    canvas,
    ctx,
    scratch,
    scratchCtx,
    lastBox: null,
    clear() {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.restore();
    },
  };
}

function roundRect(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.arcTo(x + w, y, x + w, y + h, r);
  c.arcTo(x + w, y + h, x, y + h, r);
  c.arcTo(x, y + h, x, y, r);
  c.arcTo(x, y, x + w, y, r);
  c.closePath();
}

function clampBox(x0: number, y0: number, x1: number, y1: number): Box {
  const cx0 = clamp(Math.floor(x0), 0, SCENE.w * PX);
  const cy0 = clamp(Math.floor(y0), 0, SCENE.h * PX);
  const cx1 = clamp(Math.ceil(x1), 0, SCENE.w * PX);
  const cy1 = clamp(Math.ceil(y1), 0, SCENE.h * PX);
  return { x: cx0, y: cy0, w: Math.max(0, cx1 - cx0), h: Math.max(0, cy1 - cy0) };
}

export function drawGlow(under: Layer, pod: Pod, a: number, rgb: string, now: number, th: Theme) {
  under.clear();
  if (a <= 0.01 || !under.scratch || !under.scratchCtx) return;

  const sc = under.scratchCtx;
  sc.save();
  sc.setTransform(1, 0, 0, 1, 0, 0);
  sc.clearRect(0, 0, under.scratch.width, under.scratch.height);
  sc.restore();

  const x = pod.cx - pod.r;
  const y = pod.cy - pod.r;
  const w = pod.r * 2;
  const h = pod.r * 2;
  const r = pod.r;

  sc.lineWidth = GLOW.stroke;
  sc.strokeStyle = `rgba(${rgb},${Math.min(1, a * 1.5)})`;
  roundRect(sc, x, y, w, h, r);
  sc.stroke();

  sc.fillStyle = `rgba(${rgb},${a * 0.45})`;
  roundRect(sc, x + 4, y + h * 0.52, w - 8, h * 0.55, r);
  sc.fill();

  const out = under.ctx;
  out.save();
  out.setTransform(1, 0, 0, 1, 0, 0);
  out.filter = `blur(${GLOW.blur * PX}px)`;
  out.drawImage(under.scratch, 0, 0);
  out.filter = 'none';
  out.restore();

  const box = clampBox(
    (x - GLOW.reach) * PX,
    (y - GLOW.reach) * PX,
    (x + w + GLOW.reach) * PX,
    (y + h + GLOW.reach) * PX
  );
  grain(out, now, th.grain, box);
}

export function compositeCat(
  under: Layer,
  off: Layer,
  now: number,
  th: Theme,
  drawFn: (c: CanvasRenderingContext2D) => void,
  g: { x: number; top: number }
) {
  const oc = off.ctx;
  if (off.lastBox && off.lastBox.w > 0 && off.lastBox.h > 0) {
    oc.save();
    oc.setTransform(1, 0, 0, 1, 0, 0);
    oc.clearRect(off.lastBox.x, off.lastBox.y, off.lastBox.w, off.lastBox.h);
    oc.restore();
  }

  drawFn(oc);

  const box = clampBox(
    (g.x - CAT_REACH) * PX,
    (g.top - CAT_REACH) * PX,
    (g.x + CAT_REACH) * PX,
    (g.top + CAT_REACH) * PX
  );
  off.lastBox = box;
  if (box.w <= 0 || box.h <= 0) return;

  grain(oc, now + 0.37, 0.6 * th.grain, box);

  const out = under.ctx;
  out.save();
  out.setTransform(1, 0, 0, 1, 0, 0);

  // Soft halo (in light mode, tint via scratch using source-atop so halo is violet)
  if (th.edge && under.scratch && under.scratchCtx) {
    const sc = under.scratchCtx;
    sc.save();
    sc.setTransform(1, 0, 0, 1, 0, 0);
    sc.clearRect(box.x, box.y, box.w, box.h);
    sc.drawImage(off.canvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    sc.globalCompositeOperation = 'source-atop';
    sc.fillStyle = th.halo;
    sc.fillRect(box.x, box.y, box.w, box.h);
    sc.globalCompositeOperation = 'source-over';
    sc.restore();

    out.save();
    out.filter = `blur(${5 * PX}px)`;
    out.globalAlpha = th.haloAlpha;
    out.drawImage(under.scratch, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    out.restore();
  } else {
    out.save();
    out.filter = `blur(${5 * PX}px)`;
    out.globalAlpha = th.haloAlpha;
    out.drawImage(off.canvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    out.restore();
  }

  // Crisp cat copy
  out.drawImage(off.canvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
  out.restore();
}
