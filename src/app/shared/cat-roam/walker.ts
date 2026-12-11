import { clamp, lerp } from '../notif-scene/ease';
import type { CatLook } from './config';
import { foot, ik, tailAngles, TAU, type TailMode } from './motion';

export interface WalkerPose {
  x: number;
  y: number;
  flip: boolean;
  scale: number;
  t: number;
  gait: number;
  speed: number;
  low?: number;      // 0..1 crouch / stalk
  bow?: number;      // 0..1 stretch
  lean?: number;
  headAngle?: number;
  earBack?: number;  // 0..1 flattened ears
  tail?: TailMode;
  sx?: number;
  sy?: number;
  blink?: number;
  lookX?: number;
  lookY?: number;
  wiggle?: number;   // butt wiggle px
}

export interface SitPose {
  x: number;
  y: number;
  flip: boolean;
  scale: number;
  t: number;
  groom?: number;    // 0..1 paw raised to face
  headAngle?: number;
  lookX?: number;
  lookY?: number;
  sx?: number;
  sy?: number;
  blink?: number;
  tail?: TailMode;
}

export interface LeapPose {
  x: number;
  y: number;
  tilt: number;
  flip: boolean;
  scale: number;
  reach: number;
  sx?: number;
  sy?: number;
}

/**
 * Articulated side-view cat matching the reference sitting/leaping silhouette,
 * supporting walk, trot, gallop, crouch/stalk, stretch, and startle.
 */
export function drawWalkerCat(c: CanvasRenderingContext2D, p: WalkerPose, look: CatLook): void {
  const low = p.low ?? 0;
  const bow = p.bow ?? 0;
  const earBack = p.earBack ?? 0;
  const tailMode: TailMode = p.tail ?? 'neutral';
  const blink = p.blink ?? 1;
  const speed = p.speed;

  // Gait phase offsets by speed: walk (<120), trot (120..400), bound/gallop (>400)
  let flPh = p.gait;
  let frPh = p.gait + Math.PI;
  let blPh = p.gait + Math.PI * 1.5;
  let brPh = p.gait + Math.PI * 0.5;
  let stride = 14;
  let lift = 7;
  let bodyBob = 0;

  if (speed < 5) {
    flPh = frPh = blPh = brPh = 0;
    stride = 0;
    lift = 0;
  } else if (speed < 120) {
    // Walk: lateral sequence
    flPh = p.gait;
    brPh = p.gait + TAU * 0.25;
    frPh = p.gait + TAU * 0.5;
    blPh = p.gait + TAU * 0.75;
    stride = lerp(11, 15, clamp(speed / 120)) * (1 - low * 0.25);
    lift = 6 * (1 - low * 0.35);
    bodyBob = Math.sin(p.gait * 2) * 1.1;
  } else if (speed <= 400) {
    // Trot: diagonal pairs in phase
    flPh = p.gait;
    brPh = p.gait;
    frPh = p.gait + Math.PI;
    blPh = p.gait + Math.PI;
    stride = 19;
    lift = 9;
    bodyBob = Math.sin(p.gait * 2) * 1.8;
  } else {
    // Bound / gallop
    flPh = p.gait;
    frPh = p.gait + 0.28;
    blPh = p.gait + TAU * 0.35;
    brPh = p.gait + TAU * 0.35 + 0.28;
    stride = 24;
    lift = 13;
    bodyBob = Math.sin(p.gait) * 3.2;
  }

  const hipY = -26 + low * 8 + bodyBob - bow * 2;
  const shoulderY = -26 + low * 9 + bodyBob + bow * 11;
  const rumpX = -15 + (p.wiggle ?? 0) * 0.5;
  const shoulderX = 14 + bow * 6;
  const bodyTilt =
    (speed > 400 ? Math.sin(p.gait) * 0.07 : 0) +
    bow * 0.28 +
    (p.lean ?? 0);

  c.save();
  c.translate(p.x, p.y);
  if (p.flip) c.scale(-1, 1);
  c.scale(p.scale * (p.sx ?? 1), p.scale * (p.sy ?? 1));
  c.lineCap = 'round';
  c.lineJoin = 'round';

  const drawLeg = (hipX: number, hy: number, phase: number, bend: 1 | -1, col: string) => {
    const [fx, fy] = speed < 5 ? [bow > 0.2 && hipX > 0 ? 12 * bow : 0, 0] : foot(phase, stride, lift);
    const tx = fx;
    const ty = -hy + fy;
    const [kx, ky] = ik(13, 13, tx, ty, bend);
    c.strokeStyle = col;
    c.lineWidth = 4.6;
    c.beginPath();
    c.moveTo(hipX, hy);
    c.lineTo(hipX + kx, hy + ky);
    c.lineTo(hipX + tx, hy + ty);
    c.stroke();
  };

  // Far-side legs
  drawLeg(rumpX - 2, hipY, brPh, -1, look.furFar);
  drawLeg(shoulderX - 2, shoulderY, frPh, 1, look.furFar);

  // Tail (5-segment travelling wave)
  const angles = tailAngles(p.t, tailMode, 5);
  c.save();
  c.strokeStyle = look.fur;
  c.lineWidth = tailMode === 'bottle' ? 7.5 : 4.8;
  let tx = rumpX - 5;
  let ty = hipY - 4;
  c.beginPath();
  c.moveTo(tx, ty);
  for (let i = 0; i < angles.length; i++) {
    tx -= Math.cos(angles[i]) * 7.2;
    ty += Math.sin(angles[i]) * 7.2;
    c.lineTo(tx, ty);
  }
  c.stroke();
  c.restore();

  // Body (spine curve)
  c.save();
  c.rotate(bodyTilt);
  c.fillStyle = look.fur;
  c.beginPath();
  c.moveTo(rumpX - 6, hipY + 3);
  c.bezierCurveTo(rumpX - 8, hipY - 12, shoulderX + 4, shoulderY - 13, shoulderX + 8, shoulderY - 2);
  c.bezierCurveTo(shoulderX + 10, shoulderY + 7, rumpX + 2, hipY + 8, rumpX - 6, hipY + 3);
  c.closePath();
  c.fill();
  c.restore();

  // Near-side legs
  drawLeg(rumpX + 2, hipY, blPh, -1, look.fur);
  drawLeg(shoulderX + 1, shoulderY, flPh, 1, look.fur);

  // Head + ears + expressive eyes
  const hx = shoulderX + 12;
  const hy = shoulderY - 13 + low * 2;
  c.save();
  c.translate(hx, hy);
  c.rotate((p.headAngle ?? 0) + bow * -0.15);
  c.fillStyle = look.fur;

  // Back ear
  c.save();
  c.translate(-4, -7);
  c.rotate(-0.22 - earBack * 0.75);
  c.beginPath();
  c.moveTo(-4, 2);
  c.lineTo(-1, -11);
  c.lineTo(5, 0);
  c.closePath();
  c.fill();
  c.restore();

  // Front ear
  c.save();
  c.translate(4, -7);
  c.rotate(0.1 - earBack * 0.7);
  c.beginPath();
  c.moveTo(-4, 2);
  c.lineTo(2, -11);
  c.lineTo(6, 1);
  c.closePath();
  c.fill();
  c.restore();

  // Head circle
  c.beginPath();
  c.arc(0, 0, 10.2, 0, TAU);
  c.fill();

  // Eyes (iris + pupil + amber catchlight)
  const lx = clamp(p.lookX ?? 0, -1, 1) * 1.4;
  const ly = clamp(p.lookY ?? 0, -1, 1) * 0.9;
  c.fillStyle = look.eyeIris;
  c.beginPath();
  c.ellipse(1.5 + lx, -1 + ly, 1.9, 2.6 * blink, 0, 0, TAU);
  c.fill();
  c.beginPath();
  c.ellipse(7.2 + lx, -1 + ly, 1.8, 2.5 * blink, 0, 0, TAU);
  c.fill();
  if (blink > 0.4) {
    c.fillStyle = look.eyeHighlight;
    c.beginPath();
    c.arc(1 + lx * 1.15, -1.8 + ly * 1.15, 0.8, 0, TAU);
    c.arc(6.7 + lx * 1.15, -1.8 + ly * 1.15, 0.8, 0, TAU);
    c.fill();
  }
  c.restore();
  c.restore();
}

/**
 * Sitting silhouette adapted from the reference, adding groom paw motion and head-look tracking.
 */
export function drawSittingCat(c: CanvasRenderingContext2D, p: SitPose, look: CatLook): void {
  const tl = Math.sin(p.t * 2.6) * 0.5;
  const blink = p.blink ?? 1;
  const groom = p.groom ?? 0;
  const scale = p.scale * 1.35;

  c.save();
  c.translate(p.x, p.y);
  if (p.flip) c.scale(-1, 1);
  c.scale(scale * (p.sx ?? 1), scale * (p.sy ?? 1));
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = look.fur;
  c.fillStyle = look.fur;

  // Tail
  c.lineWidth = p.tail === 'twitch' ? 5.8 : 5.5;
  const twitch = p.tail === 'twitch' ? Math.sin(p.t * 9) * 3 : 0;
  c.beginPath();
  c.moveTo(-11, -4);
  c.bezierCurveTo(-26, -2, -32, -14, -27 + tl * 4 + twitch, -26 - tl * 3);
  c.stroke();

  // Body (neck down)
  c.beginPath();
  c.moveTo(-13, 0);
  c.bezierCurveTo(-18, -12, -17, -27, -9, -37);
  c.bezierCurveTo(-6, -41, -4, -44, -4, -48);
  c.lineTo(8, -42);
  c.bezierCurveTo(11, -33, 13, -20, 12, -6);
  c.lineTo(13, 0);
  c.closePath();
  c.fill();

  // Head (rotates independently for look & groom nod)
  c.save();
  c.translate(3, -53);
  c.rotate((p.headAngle ?? 0) + groom * 0.16);
  c.beginPath();
  c.moveTo(-7, 5);
  c.bezierCurveTo(-10, 0, -10, -5, -8, -9);
  c.lineTo(-6, -20);
  c.lineTo(-1, -12);
  c.bezierCurveTo(2, -13, 6, -13, 9, -12);
  c.lineTo(14, -20);
  c.lineTo(14, -9);
  c.bezierCurveTo(17, -4, 16, 3, 11, 6);
  c.closePath();
  c.fill();

  const lx = clamp(p.lookX ?? 0, -1, 1) * 1.4;
  const ly = clamp(p.lookY ?? 0, -1, 1) * 0.9;
  c.fillStyle = look.eyeIris;
  c.beginPath();
  c.ellipse(1 + lx, -3 + ly, 2, 2.7 * blink, 0, 0, TAU);
  c.fill();
  c.beginPath();
  c.ellipse(8.5 + lx, -3 + ly, 2, 2.7 * blink, 0, 0, TAU);
  c.fill();
  if (blink > 0.4) {
    c.fillStyle = look.eyeHighlight;
    c.beginPath();
    c.arc(0.4 + lx * 1.15, -3.9 + ly * 1.15, 0.85, 0, TAU);
    c.arc(7.9 + lx * 1.15, -3.9 + ly * 1.15, 0.85, 0, TAU);
    c.fill();
  }
  c.restore();

  // Front paw (normal or raised to face while grooming)
  c.strokeStyle = look.fur;
  c.lineWidth = 5.2;
  c.beginPath();
  if (groom > 0.01) {
    const px = lerp(10, 11, groom);
    const py = lerp(0, -45 - Math.sin(p.t * 9) * 3, groom);
    c.moveTo(7, -16);
    c.quadraticCurveTo(15, -29, px, py);
  } else {
    c.moveTo(7, -16);
    c.lineTo(10, 0);
  }
  c.stroke();
  c.restore();
}

/**
 * Airborne leap silhouette adapted from the reference, recoloured via CatLook.
 */
export function drawLeapingCat(c: CanvasRenderingContext2D, p: LeapPose, look: CatLook): void {
  const r = p.reach;
  const scale = p.scale * 1.35;

  c.save();
  c.translate(p.x, p.y);
  c.rotate(p.tilt);
  if (p.flip) c.scale(-1, 1);
  c.scale(scale * (p.sx ?? 1), scale * (p.sy ?? 1));
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = look.fur;
  c.fillStyle = look.fur;

  // Tail
  c.lineWidth = 5.6;
  c.beginPath();
  c.moveTo(-24, -20);
  c.bezierCurveTo(-38, -22, -46, -30, -52, -38 + r * 10);
  c.stroke();

  // Body
  c.beginPath();
  c.moveTo(-26, -20);
  c.bezierCurveTo(-22, -31, 4, -33, 18, -28);
  c.bezierCurveTo(26, -25, 26, -15, 16, -13);
  c.bezierCurveTo(4, -11, -16, -10, -24, -14);
  c.closePath();
  c.fill();

  // Legs
  c.lineWidth = 5.2;
  const fl = lerp(-0.2, 0.9, r);
  const bl = lerp(-0.9, 0.3, r);
  for (const [x, a] of [
    [14, fl],
    [9, fl - 0.25],
  ]) {
    c.beginPath();
    c.moveTo(x, -15);
    c.lineTo(x + Math.cos(a) * 16, -15 + Math.sin(a) * 16);
    c.stroke();
  }
  for (const [x, a] of [
    [-18, Math.PI - bl],
    [-22, Math.PI - bl + 0.25],
  ]) {
    c.beginPath();
    c.moveTo(x, -15);
    c.lineTo(x + Math.cos(a) * 16, -15 + Math.sin(a) * 16);
    c.stroke();
  }

  // Head, ears, eyes
  c.save();
  c.translate(26, -31);
  c.beginPath();
  c.arc(0, 0, 11, 0, TAU);
  c.fill();
  c.beginPath();
  c.moveTo(-9, -4);
  c.lineTo(-6, -19);
  c.lineTo(-1, -9);
  c.closePath();
  c.fill();
  c.beginPath();
  c.moveTo(2, -10);
  c.lineTo(9, -19);
  c.lineTo(10, -3);
  c.closePath();
  c.fill();
  c.fillStyle = look.eyeIris;
  c.beginPath();
  c.ellipse(1, -1, 1.9, 2.6, 0, 0, TAU);
  c.fill();
  c.beginPath();
  c.ellipse(7.5, -1, 1.9, 2.6, 0, 0, TAU);
  c.fill();
  c.fillStyle = look.eyeHighlight;
  c.beginPath();
  c.arc(0.5, -1.8, 0.8, 0, TAU);
  c.arc(7, -1.8, 0.8, 0, TAU);
  c.fill();
  c.restore();
  c.restore();
}
