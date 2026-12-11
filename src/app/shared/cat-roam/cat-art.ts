/**
 * Normalised vector cat art traced from the reference illustration.
 *
 * Unit system:
 *   H = 100 units from ear tips (y = -100) to ground contact under paws (y = 0).
 *   Origin (0, 0) is at ground level beneath the body's centre of mass; +y is down.
 *   On-screen target height is ~46 px via ROAM.SCALE = 0.46.
 *
 * Proportions (percent of H = 100):
 *   headW = 46, headH = 36, earH = 17, earBase = 14, eyeGap = 20, eyeW = 9.5,
 *   legLength = 27, tailLength ~ 70 (width 7 -> 5), torsoDepth ~ 49,
 *   torsoLength = 47 (3/4 reference pose) -> 70 (side-profile locomotion).
 */

import { clamp, lerp } from '../notif-scene/ease';
import type { CatLook } from './config';
import { TAU } from './motion';

export const CAT_METRICS = {
  H: 100,
  headW: 46,
  headH: 36,
  earH: 17,
  earBase: 14,
  eyeGap: 20,
  eyeW: 9.5,
  legLength: 27,
  tailLength: 70,
  torsoDepth: 49,
  torsoLen34: 47,
  torsoLenProfile: 70,
} as const;

/**
 * Traced SVG Path2D strings in normalised H = 100 local coordinates
 * (each part in its own local pivot so it can articulate independently).
 */
export const CAT_PATHS = {
  // 3/4 foreshortened torso (reference signature pose, origin at body centre)
  torso34:
    'M -24 6 C -26 -14 -14 -24 2 -23 C 16 -22 24 -12 24 4 C 24 18 14 23 -2 22 C -16 21 -23 15 -24 6 Z',
  // Side-profile torso (locomotion, origin at body centre, length ~70)
  torsoProfile:
    'M -35 4 C -36 -14 -20 -21 4 -20 C 24 -19 35 -12 36 2 C 36 14 24 18 0 18 C -20 18 -34 13 -35 4 Z',
  // Subtle 1px chest & shoulder contour line
  contour34: 'M -18 11 C -21 -2 -14 -14 -2 -17 M 12 -14 C 18 -6 20 6 16 15',
  contourProfile: 'M -28 8 C -28 -6 -16 -14 0 -15 M 18 -13 C 27 -7 30 3 26 11',
  // Upright S-curve tail from rump (origin at tail base)
  tail: 'M 0 0 C -4 -18 12 -36 4 -54 C -2 -64 -16 -67 -24 -64',
  // Rounded head dome with flared cheeks (origin at head centre, W=46, H=36)
  headDome:
    'M -22 2 C -23 -10 -15 -18 0 -18 C 15 -18 23 -10 22 2 C 23 11 14 18 0 18 C -14 18 -23 11 -22 2 Z',
  // Upright ear with rounded tip (origin at ear base centre, H=17, base=14)
  earOuter: 'M -7 2 C -7 -6 -4 -14 0 -17 C 4 -14 7 -6 7 2 Z',
  // Offset salmon-pink inner ear
  earInner: 'M -3.5 0 C -3.5 -5 -1.8 -10.5 0.5 -12.5 C 2.8 -10.5 4.2 -5 4.2 0 Z',
  // Almond eye (origin at eye centre, W=9.5)
  eyeAlmond: 'M -4.75 0.4 C -3.4 -4.2 3.2 -4.6 4.75 -0.4 C 3.4 4.2 -3.2 4.6 -4.75 0.4 Z',
  // Tiny pink triangle nose (origin at nose centre)
  nose: 'M -2.3 -1.2 Q 0 -1.8 2.3 -1.2 L 0.3 1.7 Q 0 2.1 -0.3 1.7 Z',
  // Angled wedge paw (origin at ankle, ~7 x 3.5)
  wedgePaw: 'M -2.5 0 L 4.5 0 L 6.2 3.5 L -1.8 3.5 Z',
  // Purple collar band (origin at neck centre)
  collar: 'M -15 -3 Q 0 5 16 -2 L 15 4 Q 0 11 -14 3 Z',
  collarEdge: 'M -15 -3 Q 0 5 16 -2',
  // Five-point lilac star charm (origin at top ring, hangs down)
  star: 'M 0 0.5 L 1.7 4.0 L 5.6 4.5 L 2.7 7.1 L 3.4 10.9 L 0 9.0 L -3.4 10.9 L -2.7 7.1 L -5.6 4.5 L -1.7 4.0 Z',
  // Tapered limb templates (hip/shoulder -> ankle)
  legFarFront: 'M -6.5 0 L 6.5 0 L 4.5 24 L -4.5 24 Z',
  legFarHind: 'M -6.5 0 L 6.5 0 L 4.5 24 L -4.5 24 Z',
  legNearFront: 'M -6.5 0 L 6.5 0 L 4.5 24 L -4.5 24 Z',
  legNearHind: 'M -6.5 0 L 6.5 0 L 4.5 24 L -4.5 24 Z',
} as const;

const pathCache = new Map<string, Path2D>();
export function getPath(d: string): Path2D | null {
  if (typeof Path2D === 'undefined') return null;
  let p = pathCache.get(d);
  if (!p) {
    p = new Path2D(d);
    pathCache.set(d, p);
  }
  return p;
}

/** Head-local features on a unit ellipsoid (x right, y down, z toward viewer). */
export const FEAT = {
  eyeL: [-0.46, -0.06, 0.86],
  eyeR: [0.46, -0.06, 0.86],
  nose: [0, 0.2, 1.0],
  mouth: [0, 0.34, 0.95],
  earL: [-0.62, -0.82, 0.1],
  earR: [0.62, -0.82, 0.1],
  whiskerL: [-0.34, 0.24, 0.9],
  whiskerR: [0.34, 0.24, 0.9],
} as const;

/**
 * Pseudo-3D projection.
 * yaw: 1 = profile looking forward, 0.35 = reference 3/4 look, 0 = frontal (bell peek).
 */
export function project(p: readonly [number, number, number], yaw: number): { x: number; y: number; depth: number } {
  const a = (clamp(yaw, 0, 1) * Math.PI) / 2; // 0 = frontal, PI/2 = profile
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  return { x: p[0] * cs + p[2] * sn, y: p[1], depth: p[2] * cs - p[0] * sn };
}

/** Draws a tapered 2-bone IK limb (13u top -> 9u ankle) ending in an angled 7 x 3.5 wedge paw. */
export function drawTaperedLimb(
  c: CanvasRenderingContext2D,
  hipX: number,
  hipY: number,
  kx: number,
  ky: number,
  tx: number,
  ty: number,
  fill: string,
  pawAngle = 0
): void {
  const x0 = hipX;
  const y0 = hipY;
  const x1 = hipX + kx;
  const y1 = hipY + ky;
  const x2 = hipX + tx;
  const y2 = hipY + ty - 2.5; // leave room for wedge paw height

  const seg1Len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const n1x = -(y1 - y0) / seg1Len;
  const n1y = (x1 - x0) / seg1Len;

  const seg2Len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const n2x = -(y2 - y1) / seg2Len;
  const n2y = (x2 - x1) / seg2Len;

  const rTop = 6.5;   // 13u wide at top
  const rKnee = 5.4;  // 10.8u at knee
  const rAnk = 4.5;   // 9u at ankle

  c.save();
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(x0 - n1x * rTop, y0 - n1y * rTop);
  c.lineTo(x1 - ((n1x + n2x) * 0.5) * rKnee, y1 - ((n1y + n2y) * 0.5) * rKnee);
  c.lineTo(x2 - n2x * rAnk, y2 - n2y * rAnk);
  c.lineTo(x2 + n2x * rAnk, y2 + n2y * rAnk);
  c.lineTo(x1 + ((n1x + n2x) * 0.5) * rKnee, y1 + ((n1y + n2y) * 0.5) * rKnee);
  c.lineTo(x0 + n1x * rTop, y0 + n1y * rTop);
  c.closePath();
  c.fill();

  // Angled wedge paw (~7 x 3.5 units)
  c.translate(hipX + tx, hipY + ty);
  c.rotate(pawAngle);
  const paw = getPath(CAT_PATHS.wedgePaw);
  if (paw) {
    c.translate(-1.5, -3.5);
    c.fill(paw);
  } else {
    c.beginPath();
    c.moveTo(-4, -3.5);
    c.lineTo(3, -3.5);
    c.lineTo(4.7, 0);
    c.lineTo(-3.3, 0);
    c.closePath();
    c.fill();
  }
  c.restore();
}

/** Draws a thick tapered S-curve tail with a rounded tip from a sequence of angles. */
export function drawTaperedTail(
  c: CanvasRenderingContext2D,
  baseX: number,
  baseY: number,
  angles: readonly number[],
  segLen: number,
  fill: string,
  bottle = false
): void {
  const pts: Array<{ x: number; y: number; r: number }> = [{ x: baseX, y: baseY, r: bottle ? 5.2 : 3.5 }];
  let px = baseX;
  let py = baseY;
  for (let i = 0; i < angles.length; i++) {
    px -= Math.cos(angles[i]) * segLen;
    py += Math.sin(angles[i]) * segLen;
    const t = (i + 1) / angles.length;
    pts.push({ x: px, y: py, r: lerp(bottle ? 5.2 : 3.5, bottle ? 4.4 : 2.5, t) });
  }

  c.save();
  c.fillStyle = fill;
  c.strokeStyle = fill;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (let i = 0; i < pts.length - 1; i++) {
    c.lineWidth = (pts[i].r + pts[i + 1].r);
    c.beginPath();
    c.moveTo(pts[i].x, pts[i].y);
    c.lineTo(pts[i + 1].x, pts[i + 1].y);
    c.stroke();
  }
  const tip = pts[pts.length - 1];
  c.beginPath();
  c.arc(tip.x, tip.y, tip.r, 0, TAU);
  c.fill();
  c.restore();
}

/** Draws the purple collar band + damped pendulum 5-point lilac star charm. */
export function drawCollarAndStar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  collarTilt: number,
  starAngle: number,
  look: CatLook,
  scaleX = 1
): void {
  c.save();
  c.translate(x, y);
  c.rotate(collarTilt);
  c.scale(scaleX, 1);

  const collarP = getPath(CAT_PATHS.collar);
  if (collarP) {
    c.fillStyle = look.collar;
    c.fill(collarP);
    const edgeP = getPath(CAT_PATHS.collarEdge);
    if (edgeP) {
      c.strokeStyle = look.collarEdge;
      c.lineWidth = 1.4;
      c.lineCap = 'round';
      c.stroke(edgeP);
    }
  }

  // Star charm pendulums from chest centre
  c.save();
  c.translate(1.5, 4.5);
  c.scale(1 / scaleX, 1);
  c.rotate(starAngle);
  c.fillStyle = look.star;
  const starP = getPath(CAT_PATHS.star);
  if (starP) {
    c.fill(starP);
  }
  c.restore();
  c.restore();
}

export interface HeadOptions {
  yaw: number;        // 0 = frontal (peek), 0.35 = 3/4 look-back, 0.9 = profile
  headAngle?: number; // head tilt/pitch
  earBack?: number;   // 0..1 flattened ears
  earFlick?: number;  // right ear twitch
  blink?: number;     // 0.15..1
  widen?: number;     // 0..0.15 stalk widen
  narrow?: number;    // 0..0.35 groom/sit narrow
  lookX?: number;     // -1..1
  lookY?: number;     // -1..1
  rimBlur?: boolean;
}

/** Draws a single ear with thick dark outer rim and offset salmon-pink inner ear. */
function drawEar(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  rot: number,
  sx: number,
  look: CatLook,
  isFar: boolean
): void {
  c.save();
  c.translate(x, y);
  c.rotate(rot);
  c.scale(sx, 1);
  c.fillStyle = isFar ? look.furFar : look.fur;
  const outer = getPath(CAT_PATHS.earOuter);
  if (outer) {
    c.fill(outer);
  } else {
    c.beginPath();
    c.moveTo(-7, 2);
    c.quadraticCurveTo(-5, -12, 0, -17);
    c.quadraticCurveTo(5, -12, 7, 2);
    c.closePath();
    c.fill();
  }
  c.fillStyle = look.earInner;
  const inner = getPath(CAT_PATHS.earInner);
  if (inner) {
    c.save();
    c.translate(0.9, -0.5);
    c.fill(inner);
    c.restore();
  }
  c.restore();
}

/** Draws one projected golden almond eye with relaxed upper lid, pupil tracking, and fixed highlight. */
function drawAlmondEye(
  c: CanvasRenderingContext2D,
  x: number,
  y: number,
  depth: number,
  slant: number,
  opts: HeadOptions,
  look: CatLook
): void {
  if (depth <= 0.06) return;
  const squashX = clamp(depth * 1.05, 0.32, 1);
  const blink = opts.blink ?? 1;
  const widen = 1 + (opts.widen ?? 0) - (opts.narrow ?? 0);
  const openY = clamp(blink * widen, 0.1, 1.12);

  c.save();
  c.translate(x, y);
  c.rotate(slant);
  c.scale(squashX, openY);

  const eyeP = getPath(CAT_PATHS.eyeAlmond);
  if (eyeP) {
    // Golden iris + darker amber rim
    c.fillStyle = look.iris;
    c.fill(eyeP);
    c.strokeStyle = look.irisRim;
    c.lineWidth = 0.85;
    c.stroke(eyeP);

    // Clip interior for pupil, highlight, and relaxed upper lid
    c.save();
    c.clip(eyeP);

    const px = clamp(opts.lookX ?? 0, -1, 1) * 1.05; // max 22% of 4.75 iris radius
    const py = clamp(opts.lookY ?? 0, -1, 1) * 0.9;
    c.fillStyle = look.pupil;
    c.beginPath();
    c.ellipse(px, py, 2.2, 2.6, 0, 0, TAU);
    c.fill();

    // Fixed upper-left white highlight
    if (blink > 0.38) {
      c.fillStyle = look.highlight;
      c.beginPath();
      c.arc(-1.45, -1.35, 0.85, 0, TAU);
      c.fill();
    }

    // Relaxed upper lid covering top 20-25% of iris (keeps expression calm)
    c.fillStyle = look.fur;
    c.fillRect(-6, -6, 12, 2.85);
    c.restore();
  }
  c.restore();
}

/**
 * Pseudo-3D projected head (W=46, H=36) shared across frontal peek (yaw=0),
 * signature 3/4 look-back (yaw=0.35), and side-profile locomotion (yaw=0.9).
 */
export function drawProjectedHead(
  c: CanvasRenderingContext2D,
  hx: number,
  hy: number,
  opts: HeadOptions,
  look: CatLook
): void {
  const yaw = clamp(opts.yaw, 0, 1);
  const rx = lerp(23, 19.8, yaw);
  const ry = 18;
  const earBack = opts.earBack ?? 0;
  const earFlick = opts.earFlick ?? 0;

  c.save();
  c.translate(hx, hy);
  c.rotate(opts.headAngle ?? 0);

  const eL = project(FEAT.earL, yaw);
  const eR = project(FEAT.earR, yaw);

  // Far ear behind skull
  if (eL.depth <= eR.depth) {
    drawEar(c, eL.x * rx, eL.y * ry, -0.175 - earBack * 0.72, 1, look, yaw > 0.45);
  } else {
    drawEar(c, eR.x * rx, eR.y * ry, 0.175 + earBack * 0.72 + earFlick * 0.35, -1, look, yaw > 0.45);
  }

  // Skull dome with subtle muzzle bump in profile & flared cheeks
  c.fillStyle = look.fur;
  c.beginPath();
  c.ellipse(0, 0, rx, ry, 0, 0, TAU);
  c.fill();
  if (yaw > 0.35) {
    const mz = (yaw - 0.35) / 0.65;
    c.beginPath();
    c.ellipse(rx * 0.74, 4.5, 6.2 * mz, 6.8, 0, 0, TAU);
    c.fill();
  }

  // Near ear in front of skull
  if (eL.depth > eR.depth) {
    drawEar(c, eL.x * rx, eL.y * ry, -0.175 - earBack * 0.72, 1, look, false);
  } else {
    drawEar(c, eR.x * rx, eR.y * ry, 0.175 + earBack * 0.72 + earFlick * 0.35, -1, look, false);
  }

  // Eyes
  const eyeL = project(FEAT.eyeL, yaw);
  const eyeR = project(FEAT.eyeR, yaw);
  drawAlmondEye(c, eyeL.x * rx, eyeL.y * ry, eyeL.depth, -0.09, opts, look);
  drawAlmondEye(c, eyeR.x * rx, eyeR.y * ry, eyeR.depth, 0.09, opts, look);

  // Nose & tiny mouth curve
  const nose = project(FEAT.nose, yaw);
  if (nose.depth > 0.08) {
    c.save();
    c.translate(nose.x * rx, nose.y * ry);
    c.scale(clamp(nose.depth, 0.45, 1), 1);
    c.fillStyle = look.nose;
    const np = getPath(CAT_PATHS.nose);
    if (np) c.fill(np);

    c.strokeStyle = look.contour;
    c.lineWidth = 0.7;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(-3.2, 2.5);
    c.quadraticCurveTo(-1.5, 4.1, 0, 2.5);
    c.quadraticCurveTo(1.5, 4.1, 3.2, 2.5);
    c.stroke();
    c.restore();
  }

  // 3 thin curved golden/lilac whiskers per side
  const drawWhiskers = (feat: readonly [number, number, number], dir: -1 | 1) => {
    const wp = project(feat, yaw);
    if (wp.depth <= 0.15) return;
    c.save();
    c.translate(wp.x * rx, wp.y * ry);
    c.strokeStyle = look.whisker;
    c.lineWidth = 0.65;
    c.lineCap = 'round';
    c.globalAlpha = clamp(wp.depth * 1.15, 0.35, 0.95);
    for (let i = -1; i <= 1; i++) {
      c.beginPath();
      c.moveTo(0, i * 2.1);
      c.quadraticCurveTo(dir * 11, i * 2.7 - 0.8, dir * 21, i * 3.8 - 2.6);
      c.stroke();
    }
    c.restore();
  };
  drawWhiskers(FEAT.whiskerL, -1);
  drawWhiskers(FEAT.whiskerR, 1);

  c.restore();
}
