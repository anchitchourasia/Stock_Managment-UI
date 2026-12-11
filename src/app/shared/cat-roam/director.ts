import { clamp, lerp } from '../notif-scene/ease';
import type { Fly } from './butterfly';
import { flyAt } from './butterfly';
import { ROAM } from './config';
import { leapParams } from './motion';
import { edgeOf, type Perch } from './perches';

export type SegKind =
  | 'sit'
  | 'look'
  | 'groom'
  | 'stretch'
  | 'walk'
  | 'crouch'
  | 'leap'
  | 'stalk'
  | 'pounce'
  | 'land'
  | 'startle'
  | 'run'
  | 'hide';

export interface PerchRef {
  perch: Perch;
  u: number;
}

export interface Seg {
  kind: SegKind;
  t0: number;
  t1: number;
  a: PerchRef;
  b?: PerchRef;
  fly?: number;
  seed?: number;
}

export function refPoint(ref: PerchRef): { x: number; y: number } {
  const e = edgeOf(ref.perch);
  return { x: lerp(e.x0, e.x1, clamp(ref.u, 0, 1)), y: e.y };
}

export class SeededRng {
  private s: number;
  constructor(seed: number) {
    this.s = Math.abs(Math.floor(seed)) % 2147483647 || 1337;
  }
  next(): number {
    this.s = (this.s * 16807) % 2147483647;
    return this.s / 2147483647;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  pick<T>(arr: readonly T[]): T {
    return arr[Math.floor(this.next() * arr.length)];
  }
}

export class RoamDirector {
  private recentIds: string[] = [];
  private hopsSinceRest = 0;
  private lastGroom = -99;
  private lastStretch = -99;
  private pounceMisses = 0;

  constructor(private rng: SeededRng) {}

  reset(seed: number): void {
    this.rng = new SeededRng(seed);
    this.recentIds = [];
    this.hopsSinceRest = 0;
    this.lastGroom = -99;
    this.lastStretch = -99;
    this.pounceMisses = 0;
  }

  recordVisit(perch: Perch): void {
    this.recentIds.push(perch.id);
    if (this.recentIds.length > 3) this.recentIds.shift();
  }

  pickNextPerch(from: PerchRef, perches: Perch[]): PerchRef | null {
    const pFrom = refPoint(from);
    const candidates = perches
      .filter((p) => p.id !== from.perch.id && !this.recentIds.includes(p.id))
      .map((p) => {
        const u = this.rng.range(0.22, 0.78);
        const e = edgeOf(p);
        const pt = { x: lerp(e.x0, e.x1, u), y: e.y };
        const dist = Math.hypot(pt.x - pFrom.x, pt.y - pFrom.y);
        return { ref: { perch: p, u }, dist, weight: p.weight };
      })
      .filter((c) => c.dist >= 55 && c.dist <= ROAM.MAX_LEAP);

    const pool = candidates.length
      ? candidates
      : perches
          .filter((p) => p.id !== from.perch.id)
          .map((p) => {
            const u = 0.5;
            const e = edgeOf(p);
            const pt = { x: lerp(e.x0, e.x1, u), y: e.y };
            return { ref: { perch: p, u }, dist: Math.hypot(pt.x - pFrom.x, pt.y - pFrom.y), weight: p.weight };
          })
          .filter((c) => c.dist <= ROAM.MAX_LEAP);

    if (!pool.length) return null;

    // Prefer perches 120-360 px away
    const scored = pool.map((c) => {
      const distBias = c.dist >= 120 && c.dist <= 360 ? 1.8 : 0.75;
      return { ...c, score: c.weight * distBias };
    });
    const total = scored.reduce((s, c) => s + c.score, 0);
    let r = this.rng.range(0, total);
    for (const c of scored) {
      r -= c.score;
      if (r <= 0) return c.ref;
    }
    return scored[scored.length - 1].ref;
  }

  /** Appends 3-4 timed segments ahead from `from` starting at `tStart`. */
  extendPlan(plan: Seg[], from: PerchRef, tStart: number, perches: Perch[], flies: Fly[]): void {
    let cur = from;
    let t = tStart;

    for (let step = 0; step < 3; step++) {
      const e = edgeOf(cur.perch);
      const width = e.x1 - e.x0;
      const pCur = refPoint(cur);

      // Find nearest butterfly
      let nearFlyIdx = -1;
      let nearFlyDist = 9999;
      flies.forEach((f, idx) => {
        if (f.gone !== undefined) return;
        const fp = flyAt(f, t);
        const d = Math.hypot(fp.x - pCur.x, fp.y - pCur.y);
        if (d < nearFlyDist) {
          nearFlyDist = d;
          nearFlyIdx = idx;
        }
      });

      const canGroom = t - this.lastGroom >= 20;
      const canStretch = t - this.lastStretch >= 20;

      if (this.hopsSinceRest >= 3) {
        // Long rest after 3 hops
        const dur = this.rng.range(3.0, 5.5);
        plan.push({ kind: 'sit', t0: t, t1: t + dur, a: cur, fly: nearFlyIdx >= 0 ? nearFlyIdx : undefined });
        t += dur;
        this.hopsSinceRest = 0;
      } else {
        const roll = this.rng.next();
        if (nearFlyIdx >= 0 && nearFlyDist < 380 && roll < 0.34 && this.pounceMisses < 2) {
          // Watch + stalk + pounce
          const targetU = clamp(cur.u + (this.rng.next() > 0.5 ? 0.25 : -0.25), 0.15, 0.85);
          const stalkEnd: PerchRef = { perch: cur.perch, u: targetU };
          const stalkDur = this.rng.range(0.9, 1.5);
          plan.push({ kind: 'stalk', t0: t, t1: t + stalkDur, a: cur, b: stalkEnd, fly: nearFlyIdx });
          t += stalkDur;
          cur = stalkEnd;

          const pFrom = refPoint(cur);
          const fp = flyAt(flies[nearFlyIdx], t + 0.3);
          const next = this.pickNextPerch(cur, perches) ?? cur;
          const { dur: pDur } = leapParams(pFrom, { x: fp.x, y: fp.y });
          plan.push({ kind: 'pounce', t0: t, t1: t + pDur, a: cur, b: next, fly: nearFlyIdx });
          t += pDur;
          cur = next;
          this.recordVisit(cur.perch);
          this.pounceMisses += 1;

          // Puzzled look after miss
          plan.push({ kind: 'land', t0: t, t1: t + 0.35, a: cur });
          t += 0.35;
          plan.push({ kind: 'look', t0: t, t1: t + 1.8, a: cur, fly: nearFlyIdx });
          t += 1.8;
        } else if (width >= 150 && roll < 0.52) {
          // Walk along wide card/rail
          const targetU = cur.u > 0.5 ? this.rng.range(0.15, 0.38) : this.rng.range(0.62, 0.85);
          const dest: PerchRef = { perch: cur.perch, u: targetU };
          const dist = Math.abs(targetU - cur.u) * width;
          const dur = clamp(dist / ROAM.WALK, 0.7, 2.2);
          plan.push({ kind: 'walk', t0: t, t1: t + dur, a: cur, b: dest });
          t += dur;
          cur = dest;
          const sitDur = this.rng.range(1.6, 3.0);
          plan.push({ kind: 'sit', t0: t, t1: t + sitDur, a: cur, fly: nearFlyIdx >= 0 ? nearFlyIdx : undefined });
          t += sitDur;
        } else if (canGroom && roll < 0.68) {
          const dur = this.rng.range(2.5, 3.8);
          plan.push({ kind: 'groom', t0: t, t1: t + dur, a: cur });
          t += dur;
          this.lastGroom = t;
        } else if (canStretch && roll < 0.78) {
          plan.push({ kind: 'stretch', t0: t, t1: t + 2.0, a: cur });
          t += 2.0;
          this.lastStretch = t;
        } else {
          const dur = this.rng.range(2.0, 4.2);
          plan.push({ kind: 'look', t0: t, t1: t + dur, a: cur, fly: nearFlyIdx >= 0 ? nearFlyIdx : undefined });
          t += dur;
          if (this.pounceMisses >= 2) this.pounceMisses = 0;
        }
      }

      // Leap to next perch
      const next = this.pickNextPerch(cur, perches);
      if (!next) break;
      plan.push({ kind: 'crouch', t0: t, t1: t + 0.28, a: cur, b: next });
      t += 0.28;
      const { dur } = leapParams(refPoint(cur), refPoint(next));
      plan.push({ kind: 'leap', t0: t, t1: t + dur, a: cur, b: next });
      t += dur;
      plan.push({ kind: 'land', t0: t, t1: t + 0.35, a: next });
      t += 0.35;
      cur = next;
      this.recordVisit(cur.perch);
      this.hopsSinceRest += 1;
    }
  }
}
