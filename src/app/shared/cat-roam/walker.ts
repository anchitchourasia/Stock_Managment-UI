import { clamp, lerp } from '../notif-scene/ease';
import {
  CAT_PATHS,
  drawCollarAndStar,
  drawProjectedHead,
  drawTaperedLimb,
  drawTaperedTail,
  getPath,
} from './cat-art';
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
  low?: number;       // 0..1 crouch / stalk
  bow?: number;       // 0..1 stretch
  lean?: number;
  bodyTurn?: number;  // 0 = side-profile locomotion (70u), 1 = 3/4 reference pose (47u)
  yaw?: number;       // 0 = frontal, 0.35 = 3/4 look-back, 0.9 = profile
  headAngle?: number;
  earBack?: number;   // 0..1 flattened ears
  tail?: TailMode;
  sx?: number;
  sy?: number;
  blink?: number;
  lookX?: number;
  lookY?: number;
  wiggle?: number;    // butt wiggle units
  starAngle?: number; // damped pendulum angle
}

export interface SitPose {
  x: number;
  y: number;
  flip: boolean;
  scale: number;
  t: number;
  groom?: number;     // 0..1 paw raised to face
  yaw?: number;       // defaults to 0.35 (reference 3/4 look)
  headAngle?: number;
  lookX?: number;
  lookY?: number;
  sx?: number;
  sy?: number;
  blink?: number;
  narrow?: number;
  tail?: TailMode;
  starAngle?: number;
}

export interface LeapPose {
  x: number;
  y: number;
  tilt: number;
  flip: boolean;
  scale: number;
  reach: number;
  t?: number;
  sx?: number;
  sy?: number;
  starAngle?: number;
}

/**
 * Unified H = 100 flat-vector cat rig (matches the reference illustration)
 * supporting walk, trot, gallop, crouch/stalk, stretch, startle, and 3/4 look-back.
 */
export function drawWalkerCat(c: CanvasRenderingContext2D, p: WalkerPose, look: CatLook): void {
  const low = p.low ?? 0;
  const bow = p.bow ?? 0;
  const earBack = p.earBack ?? 0;
  const tailMode: TailMode = p.tail ?? 'neutral';
  const blink = p.blink ?? 1;
  const speed = p.speed;
  const turn = clamp(p.bodyTurn ?? 0, 0, 1);

  // Gait phase offsets by speed: walk (<120), trot (120..400), bound/gallop (>400)
  let flPh = p.gait;
  let frPh = p.gait + Math.PI;
  let blPh = p.gait + Math.PI * 1.5;
  let brPh = p.gait + Math.PI * 0.5;
  let stride = 22;
  let lift = 11;
  let bodyBob = 0;

  if (speed < 5) {
    flPh = frPh = blPh = brPh = 0;
    stride = 0;
    lift = 0;
  } else if (speed < 120) {
    flPh = p.gait;
    brPh = p.gait + TAU * 0.25;
    frPh = p.gait + TAU * 0.5;
    blPh = p.gait + TAU * 0.75;
    stride = lerp(18, 25, clamp(speed / 120)) * (1 - low * 0.25);
    lift = 10 * (1 - low * 0.35);
    bodyBob = Math.sin(p.gait * 2) * 1.6;
  } else if (speed <= 400) {
    flPh = p.gait;
    brPh = p.gait;
    frPh = p.gait + Math.PI;
    blPh = p.gait + Math.PI;
    stride = 30;
    lift = 14;
    bodyBob = Math.sin(p.gait * 2) * 2.5;
  } else {
    flPh = p.gait;
    frPh = p.gait + 0.28;
    blPh = p.gait + TAU * 0.35;
    brPh = p.gait + TAU * 0.35 + 0.28;
    stride = 36;
    lift = 19;
    bodyBob = Math.sin(p.gait) * 4.5;
  }

  // Normalised H = 100 coordinates (legLength = 27)
  const hipY = -27 + low * 9 + bodyBob - bow * 2;
  const shoulderY = -27 + low * 10 + bodyBob + bow * 12;
  const rumpX = lerp(-23, -13, turn) + (p.wiggle ?? 0) * 0.6;
  const shoulderX = lerp(23, 14, turn) + bow * 7;
  const bodyTilt =
    (speed > 400 ? Math.sin(p.gait) * 0.06 : 0) +
    bow * 0.24 +
    (p.lean ?? 0);

  c.save();
  c.translate(p.x, p.y);
  if (p.flip) c.scale(-1, 1);
  c.scale(p.scale * (p.sx ?? 1), p.scale * (p.sy ?? 1));

  const drawLeg = (hipX: number, hy: number, phase: number, bend: 1 | -1, col: string, xOffset = 0) => {
    const [fx, fy] =
      speed < 5
        ? [bow > 0.2 && hipX > 0 ? 15 * bow : xOffset, 0]
        : foot(phase, stride, lift);
    const tx = fx;
    const ty = -hy + fy;
    const [kx, ky] = ik(14.5, 14.5, tx, ty, bend);
    const pawAngle = fy < -1 ? clamp(fx * 0.02, -0.35, 0.35) : 0;
    drawTaperedLimb(c, hipX, hy, kx, ky, tx, ty, col, pawAngle);
  };

  // Far-side legs (darker aubergine / cool grey-violet)
  drawLeg(rumpX - 4, hipY, brPh, -1, look.furFar, -4 * turn);
  drawLeg(shoulderX - 5, shoulderY, frPh, 1, look.furFar, -6 * turn);

  // Tail (thick upright S-curve with rounded tip)
  const angles = tailAngles(p.t, tailMode, 5);
  drawTaperedTail(
    c,
    rumpX - 8,
    hipY - 12,
    angles,
    13.5,
    look.fur,
    tailMode === 'bottle'
  );

  // Body (blends smoothly between 70u side-profile and 47u 3/4 reference torso)
  c.save();
  c.translate((rumpX + shoulderX) * 0.5, (hipY + shoulderY) * 0.5 - 10);
  c.rotate(bodyTilt);
  if (turn > 0.5) {
    c.scale(lerp(0.92, 1, (turn - 0.5) * 2), lerp(0.96, 1.04, (turn - 0.5) * 2));
  } else {
    c.scale(lerp(1, 0.78, turn * 2), lerp(1, 1.04, turn * 2));
  }
  c.fillStyle = look.fur;
  const torsoP = getPath(turn > 0.5 ? CAT_PATHS.torso34 : CAT_PATHS.torsoProfile);
  if (torsoP) {
    c.fill(torsoP);
    const contourP = getPath(turn > 0.5 ? CAT_PATHS.contour34 : CAT_PATHS.contourProfile);
    if (contourP) {
      c.strokeStyle = look.contour;
      c.lineWidth = 1.2;
      c.lineCap = 'round';
      c.stroke(contourP);
    }
  }
  c.restore();

  // Near-side hind leg
  drawLeg(rumpX + 2, hipY, blPh, -1, look.fur, 0);

  // Purple collar + pendulum lilac star (behind near foreleg, in front of chest)
  const neckX = lerp(shoulderX + 6, shoulderX + 4, turn);
  const neckY = shoulderY - lerp(21, 18, turn) + low * 3;
  const starAng =
    p.starAngle ??
    (-0.5 * bodyTilt + 0.18 * Math.sin(p.t * 7) * clamp(speed / 400) - 0.04 * bodyBob);
  drawCollarAndStar(c, neckX, neckY, bodyTilt * 0.6, starAng, look, lerp(0.95, 1.05, turn));

  // Near-side foreleg
  drawLeg(shoulderX + 3, shoulderY, flPh, 1, look.fur, 4 * turn);

  // Pseudo-3D Head (W=46, H=36 -> ear tips at ~y=-100)
  const hx = lerp(shoulderX + 11, shoulderX + 6, turn);
  const hy = shoulderY - lerp(37, 33, turn) + low * 4;
  const yaw = p.yaw ?? lerp(0.9, 0.35, turn);
  const widen = low > 0.3 ? 0.08 : 0;
  drawProjectedHead(
    c,
    hx,
    hy,
    {
      yaw,
      headAngle: (p.headAngle ?? 0) + bow * -0.15,
      earBack,
      blink,
      widen,
      lookX: p.lookX,
      lookY: p.lookY,
    },
    look
  );

  c.restore();
}

/**
 * Sitting / signature look-back / grooming pose using the exact same H = 100 rig & scale.
 */
export function drawSittingCat(c: CanvasRenderingContext2D, p: SitPose, look: CatLook): void {
  const tl = Math.sin(p.t * 2.4) * 0.45;
  const blink = p.blink ?? 1;
  const groom = p.groom ?? 0;

  c.save();
  c.translate(p.x, p.y);
  if (p.flip) c.scale(-1, 1);
  c.scale(p.scale * (p.sx ?? 1), p.scale * (p.sy ?? 1));

  // Curled tail around paws
  const twitch = p.tail === 'twitch' ? Math.sin(p.t * 9) * 0.25 : 0;
  const sitAngles = [-0.2 + tl * 0.15 + twitch, -0.8 + tl * 0.2, -1.35 + twitch, -1.75, -2.05];
  drawTaperedTail(c, -16, -8, sitAngles, 12.5, look.fur, false);

  // Far-side front leg
  drawTaperedLimb(c, 1, -27, -2, 13, -1, 27, look.furFar, 0);

  // Sitting haunch + chest (rounded flat vector shape)
  c.fillStyle = look.fur;
  c.beginPath();
  c.moveTo(-18, -2);
  c.bezierCurveTo(-24, -18, -22, -38, -10, -51);
  c.bezierCurveTo(-4, -57, 6, -57, 11, -50);
  c.bezierCurveTo(17, -38, 17, -18, 13, -2);
  c.closePath();
  c.fill();

  c.strokeStyle = look.contour;
  c.lineWidth = 1.2;
  c.lineCap = 'round';
  c.beginPath();
  c.moveTo(-14, -10);
  c.bezierCurveTo(-18, -24, -14, -38, -6, -46);
  c.stroke();

  // Collar + still star charm (hangs naturally when sitting)
  drawCollarAndStar(c, 3, -46, 0.05, p.starAngle ?? 0, look, 0.95);

  // Near-side front leg (planted with wedge paw, or raised to face while grooming)
  if (groom > 0.01) {
    const px = lerp(9, 13, groom);
    const py = lerp(-2, -55 - Math.sin(p.t * 9) * 3.5, groom);
    c.save();
    c.strokeStyle = look.fur;
    c.lineWidth = 9.5;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(7, -26);
    c.quadraticCurveTo(20, -38, px, py);
    c.stroke();
    c.restore();
  } else {
    drawTaperedLimb(c, 7, -27, 1, 13, 1, 27, look.fur, 0);
  }

  // Head (rotates independently for look & groom nod; ear tips reach ~-100)
  drawProjectedHead(
    c,
    3,
    -64,
    {
      yaw: p.yaw ?? 0.35,
      headAngle: (p.headAngle ?? 0) + groom * 0.14,
      blink,
      narrow: p.narrow ?? (groom > 0.1 ? 0.28 : 0.08),
      lookX: p.lookX,
      lookY: p.lookY,
    },
    look
  );

  c.restore();
}

/**
 * Airborne leap using the exact same H = 100 rig & scale (front paws land first on wedge paws).
 */
export function drawLeapingCat(c: CanvasRenderingContext2D, p: LeapPose, look: CatLook): void {
  const r = clamp(p.reach, 0, 1);
  const t = p.t ?? 0;

  c.save();
  c.translate(p.x, p.y);
  c.rotate(p.tilt);
  if (p.flip) c.scale(-1, 1);
  c.scale(p.scale * (p.sx ?? 1), p.scale * (p.sy ?? 1));

  // Trailing S-curve tail
  const leapTail = [-0.25 + r * 0.15, -0.45 + r * 0.2, -0.65, -0.75, -0.85];
  drawTaperedTail(c, -28, -32, leapTail, 13.5, look.fur, false);

  // Far legs
  const fAng = lerp(-0.35, 0.78, r);
  const bAng = lerp(-0.85, 0.25, r);
  drawTaperedLimb(c, -22, -26, Math.cos(Math.PI - bAng) * 14, Math.sin(Math.PI - bAng) * 14, Math.cos(Math.PI - bAng) * 26, Math.sin(Math.PI - bAng) * 26, look.furFar, -0.35);
  drawTaperedLimb(c, 19, -27, Math.cos(fAng) * 14, Math.sin(fAng) * 14, Math.cos(fAng) * 26, Math.sin(fAng) * 26, look.furFar, 0.45);

  // Elongated side-profile torso
  c.save();
  c.translate(0, -34);
  c.fillStyle = look.fur;
  const torsoP = getPath(CAT_PATHS.torsoProfile);
  if (torsoP) {
    c.fill(torsoP);
    const contourP = getPath(CAT_PATHS.contourProfile);
    if (contourP) {
      c.strokeStyle = look.contour;
      c.lineWidth = 1.2;
      c.lineCap = 'round';
      c.stroke(contourP);
    }
  }
  c.restore();

  // Near hind leg
  drawTaperedLimb(c, -18, -26, Math.cos(Math.PI - bAng + 0.18) * 14, Math.sin(Math.PI - bAng + 0.18) * 14, Math.cos(Math.PI - bAng + 0.18) * 26, Math.sin(Math.PI - bAng + 0.18) * 26, look.fur, -0.3);

  // Collar + swinging star charm
  const starAng = p.starAngle ?? (-0.5 * p.tilt + 0.18 * Math.sin(t * 7));
  drawCollarAndStar(c, 25, -45, p.tilt * 0.4, starAng, look, 0.95);

  // Near front leg (reaches out to land first on wedge paw)
  drawTaperedLimb(c, 22, -27, Math.cos(fAng - 0.16) * 14, Math.sin(fAng - 0.16) * 14, Math.cos(fAng - 0.16) * 26, Math.sin(fAng - 0.16) * 26, look.fur, 0.5);

  // Pseudo-3D Head in profile (W=46, H=36)
  drawProjectedHead(
    c,
    31,
    -59,
    {
      yaw: 0.9,
      headAngle: -p.tilt * 0.35,
      blink: 1,
      widen: 0.08,
      lookX: 0.45,
      lookY: 0.1,
    },
    look
  );

  c.restore();
}
