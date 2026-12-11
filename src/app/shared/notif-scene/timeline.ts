import { back, bump, clamp, eio, eo, lerp, seg } from './ease';
import { drawPaws, drawPeekCat, drawSheen, drawSheet, drawSparks, pawLift } from './cat-peek';
import { pod as podOf, quad, SHEET } from './geometry';
import { compositeCat, drawGlow, type Layer } from './glow';
import { STAGES, type StageKey } from './stages';
import { THEMES, type ThemeKey } from './theme';

export type Phase = 'none' | 'waiting' | 'seen';
export type SeqKind = 'none' | 'arrive' | 'nudge' | 'duck' | 'roll';

export interface Seq {
  kind: SeqKind;
  t0: number;
  from: number;
  to: number;
  dir: 1 | -1;
}

export interface Model {
  phase: Phase;
  theme: ThemeKey;
  stage: StageKey;
  shown: number;
  next: number;
  seq: Seq;
  peekUntil: number;
  catScale: number;
  podR: number;
  reduced: boolean;
  fontFamily: string;
  hover: number;
  lookX: number;
  lookY: number;
  forceRise: number | null;
  forceLook: { x: number; y: number } | null;
}

export interface SceneEls {
  button: HTMLElement;
  glyph: HTMLElement;
  pip: HTMLElement;
  cur: HTMLElement;
  nxt: HTMLElement;
  peek: HTMLElement | null;
  under: Layer;
  over: Layer;
  off: Layer;
}

export function render(now: number, m: Model, e: SceneEls) {
  const th = THEMES[m.theme];
  const rgb = STAGES[m.stage][m.theme];
  const label = STAGES[m.stage].label;
  const { seq } = m;
  const ts = Math.max(0, now - seq.t0);
  const arrive = !m.reduced && seq.kind === 'arrive';
  const nudge = !m.reduced && seq.kind === 'nudge';
  const P = podOf(m.podR);

  // ---- cat height ----
  let rise: number;
  if (m.forceRise !== null) {
    rise = m.forceRise;
  } else if (m.reduced) {
    rise = m.phase === 'waiting' ? 1 : m.phase === 'seen' ? 0.2 : 0;
  } else if (arrive) {
    rise = lerp(seq.from, 1, back(seg(ts, 0, 0.45)));
  } else if (seq.kind === 'duck') {
    rise = lerp(seq.from, seq.to, eio(seg(ts, 0, 0.5)));
  } else {
    const baseRise = m.phase === 'waiting' ? 1 : m.phase === 'seen' ? 0.2 : 0;
    const hoverTarget = m.phase === 'waiting' ? 1.08 : m.phase === 'seen' ? 0.88 : 0.72;
    rise = lerp(baseRise, hoverTarget, m.hover);
  }

  // ---- presses ----
  const hit = arrive ? bump(ts - 1.02, 0.09) : nudge ? Math.max(bump(ts - 0.27, 0.07), bump(ts - 0.57, 0.07)) : 0;
  const lift = arrive ? pawLift(ts, 0.98) : nudge ? Math.max(pawLift(ts, 0.25), pawLift(ts, 0.55)) : 0;

  // ---- pod ----
  e.button.style.transform = m.reduced ? '' : `translateY(${hit * 1.5}px) scale(${1 - hit * 0.04})`;
  const leak = m.reduced
    ? 0
    : arrive
    ? clamp(seg(ts, 0.9, 1.2) * 0.9 * (1 - seg(ts, 1.5, 2.1)) + hit * 0.4)
    : clamp(hit * 0.5);
  e.button.style.setProperty('--leak', String(leak));
  e.button.style.setProperty('--np-rgb', rgb);
  e.glyph.style.transform = m.reduced ? '' : `scale(${1 + (arrive ? 0.12 * bump(ts - 1.3, 0.1) : 0)})`;

  // ---- pip roll ----
  const rolling = m.reduced ? 1 : arrive ? eo(seg(ts, 1.3, 1.85)) : seq.kind === 'roll' ? eo(seg(ts, 0, 0.45)) : 1;
  const dir = seq.dir;
  if (e.cur.textContent !== String(m.shown)) e.cur.textContent = String(m.shown);
  if (e.nxt.textContent !== String(m.next)) e.nxt.textContent = String(m.next);
  e.cur.style.transform = `translateY(${-dir * rolling * 100}%)`;
  e.cur.style.opacity = String(1 - rolling);
  e.nxt.style.transform = `translateY(${dir * (1 - rolling) * 100}%)`;
  e.nxt.style.opacity = String(rolling);
  const pop = m.reduced ? 0 : arrive ? 0.35 * bump(ts - 1.5, 0.12) : seq.kind === 'roll' ? 0.2 * bump(ts - 0.2, 0.12) : 0;
  const showPip = m.next > 0 || m.shown > 0;
  e.pip.style.opacity = showPip ? '1' : '0';
  e.pip.style.transform = `scale(${1 + pop})`;

  // ---- peek card ----
  if (e.peek) {
    if (m.reduced) {
      const visible = now < m.peekUntil ? 1 : 0;
      e.peek.style.opacity = String(visible);
      e.peek.style.transform = 'none';
      e.peek.style.pointerEvents = visible > 0.5 ? 'auto' : 'none';
    } else {
      const inK = arrive ? seg(ts, 1.55, 1.85) : 1;
      const pk = arrive ? back(seg(ts, 1.55, 2.25)) : 1;
      const out = seg(now, m.peekUntil, m.peekUntil + 0.35);
      const v = inK * (1 - out);
      e.peek.style.opacity = String(v);
      e.peek.style.transform = `translateY(${(1 - pk) * 14}px) scale(${lerp(0.94, 1, pk)})`;
      e.peek.style.pointerEvents = v > 0.5 ? 'auto' : 'none';
      e.peek.style.setProperty('--leak', String(clamp(seg(ts, 1.6, 2.0) * (1 - seg(ts, 2.4, 3.2)))));
    }
  }

  // ---- glow ----
  const flash = m.reduced ? 0 : hit * 0.6 + (arrive ? 0.3 * seg(ts, 0.95, 1.15) * (1 - seg(ts, 1.5, 2.2)) : 0);
  let base = m.phase === 'waiting' ? (m.reduced ? 0.34 : 0.34 + 0.06 * Math.sin(now * 2.2)) : m.phase === 'seen' ? 0.16 : 0;
  if (!m.reduced && m.phase === 'none' && seq.kind === 'duck') base = 0.34 * (1 - eio(seg(ts, 0, 0.5)));
  const roamGlow = m.forceRise !== null ? 0.22 * clamp(m.forceRise) : 0;
  const glowA = Math.max(roamGlow, base + flash + (m.reduced ? 0 : m.hover * 0.14)) * th.glowMul;

  // ---- cat ----
  const baseTilt = m.reduced
    ? 0
    : arrive
    ? 0.22 * eo(seg(ts, 1.55, 2.0)) * (1 - eo(seg(ts, 3.6, 4.1)))
    : 0.04 * Math.sin(now * 1.3);
  const tilt = m.forceLook ? m.forceLook.x * 0.16 : baseTilt + (m.reduced ? 0 : m.hover * m.lookX * 0.14);
  const pose = {
    rise,
    tilt,
    blink: m.reduced ? 1 : now % 3.3 < 0.11 ? 0.15 : 1,
    flick: m.reduced ? 0 : bump((now % 4.2) - 0.35, 0.05) + m.hover * 0.28 + (m.forceRise !== null ? 0.15 : 0),
    lookX: m.forceLook ? m.forceLook.x : m.reduced ? 0 : m.lookX * m.hover,
    lookY: m.forceLook ? m.forceLook.y : m.reduced ? 0 : m.lookY * m.hover,
  };
  const g = { x: P.cx, top: P.top, s: m.catScale };

  drawGlow(e.under, P, glowA, rgb, now, th);
  compositeCat(e.under, e.off, now, th, (c) => drawPeekCat(c, pose, th, g), g);

  // ---- over canvas ----
  const c = e.over.ctx;
  e.over.clear();
  if (!m.reduced) {
    drawPaws(c, rise, lift, th, g, SHEET.land[0]);
    const sheen = m.phase === 'waiting' ? seg(now % 8, 0, 0.7) : nudge ? seg(ts, 0.2, 0.9) : 0;
    drawSheen(c, P.cx, P.cy, P.r, sheen, th);
    if (arrive && ts > 0.25 && ts < 1.8) {
      const u = eo(seg(ts, 0.25, 0.95));
      const absorb = eio(seg(ts, 1.25, 1.75));
      const [px, py] = quad(SHEET.from, SHEET.ctrl, SHEET.land, u);
      const sparks: Array<[number, number, number]> = [];
      if (u < 1) {
        for (let i = 1; i <= 6; i++) {
          const [sx, sy] = quad(SHEET.from, SHEET.ctrl, SHEET.land, Math.max(0, u - i * 0.05));
          sparks.push([P.cx + sx, P.cy + sy, 0.5 * (1 - i / 7)]);
        }
      }
      drawSparks(c, sparks, th, rgb);
      drawSheet(
        c,
        {
          x: P.cx + lerp(px, 0, absorb),
          y: P.cy + lerp(py, 0, absorb),
          rot: lerp(-0.25, 0.05, u),
          scale: lerp(0.7, 1, eo(seg(ts, 0.25, 0.7))) * lerp(1, 0.15, absorb),
          alpha: 1 - seg(ts, 1.55, 1.8),
          stamp: back(seg(ts, 1.0, 1.25)),
        },
        th,
        rgb,
        label,
        m.fontFamily
      );
    }
  }
}
