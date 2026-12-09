import { clamp } from './math';
import { createRenderer, type Layout } from './renderer';
import { createWorld, H, W } from './world';

export type Parts = {
  canvas: HTMLCanvasElement;
  hit: HTMLButtonElement;
  status: HTMLElement;
  tank: HTMLElement;
  wrap: HTMLElement;
};

export type EngineOptions = {
  initialLight: boolean;
  onThemeChange: (lightOn: boolean) => void;
};

export function createEngine(parts: Parts, { initialLight, onThemeChange }: EngineOptions) {
  const { canvas, hit, status: statusEl, tank: tankEl, wrap: wrapEl } = parts;
  const off = new AbortController();
  const on = <K extends keyof WindowEventMap>(target: Window, type: K, fn: (e: WindowEventMap[K]) => void) =>
    target.addEventListener(type, fn, { signal: off.signal });
  const onHit = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) =>
    hit.addEventListener(type, fn, { signal: off.signal });

  const world = createWorld();
  const { S, GL } = world;
  const renderer = createRenderer(canvas, world);

  const G: Layout = { k: 1, dpr: 1, ox: 0, oy: 0, cw: 0, ch: 0, pw: 0, ph: 0, r0: 20, ts: 0, tl: 1, by: 0 };
  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const availW = Math.max(76, wrapEl.clientWidth || 92);
    const availH = Math.max(38, wrapEl.clientHeight || 50);
    const cssW = Math.min(800, availW / (1 + 0.06 * (H / W)), availH * (W / H));
    const pw = Math.round(cssW * dpr);
    const k = pw / W;
    const ph = H * k;
    const m = Math.round(ph * 0.03);
    Object.assign(G, { k, dpr, pw, ph, ox: m, oy: m, cw: pw + 2 * m, ch: Math.round(ph) + 2 * m });
    G.r0 = ph * (195 / 422);
    G.ts = ph / 2;
    G.tl = pw - ph;
    G.by = ph / 2;
    canvas.width = G.cw; canvas.height = G.ch;
    canvas.style.width = G.cw / dpr + 'px';
    canvas.style.height = G.ch / dpr + 'px';
    tankEl.style.width = G.cw / dpr + 'px';
    Object.assign(hit.style, {
      left: m / dpr + 'px', top: m / dpr + 'px',
      width: pw / dpr + 'px', height: ph / dpr + 'px',
      borderRadius: ph / 2 / dpr + 'px',
    });
    S.bwr = G.r0 / k;
    renderer.resize(G);
    world.glyphSlots((G.ts + G.tl) / k, G.ts / k, G.by / k);
    if (GL.parts.length) world.glyphRest(GL.on);
  }

  // Keep the aquarium toggle live even when OS power-saver/RDP enables prefers-reduced-motion.
  const calm = false;

  const B = {
    x: initialLight ? 0 : 1, v: 0, tx: initialLight ? 0 : 1,
    dragging: false,
    wa: 0, wav: 0, wb: 0, wbv: 0, w3: 0, w3v: 0, ph3: 0,
    prevVpx: 0, shedAcc: 0, settled: true,
    held: false, press: 0, pv: 0, scale: 1,
  };
  let committed = initialLight;
  hit.setAttribute('aria-checked', String(!committed));
  const ARC = { a: committed ? -Math.PI / 2 : Math.PI / 2, v: 0, t: committed ? -Math.PI / 2 : Math.PI / 2 };

  function setTarget(lightOn: boolean) {
    B.tx = lightOn ? 0 : 1;
    if (lightOn === committed) return;
    committed = lightOn;
    B.settled = false;
    ARC.t -= Math.PI;
    world.glyphCommit(lightOn, calm);
    onThemeChange(lightOn);
  }

  function stepBubble(dt: number) {
    if (calm) {
      B.x = B.tx; B.v = 0; B.wa = B.wb = B.w3 = 0;
    } else {
      const K = B.dragging ? 200 : 90;
      const C = 2 * Math.sqrt(K) * (B.dragging ? 1.0 : 0.8);
      B.v += (K * (B.tx - B.x) - C * B.v) * dt;
      B.x += B.v * dt;
      if (B.x < -0.03) { B.x = -0.03; B.v = Math.abs(B.v) * 0.2; }
      if (B.x > 1.03) { B.x = 1.03; B.v = -Math.abs(B.v) * 0.2; }
    }
    const vpx = B.v * G.tl;
    B.prevVpx = vpx;

    if (!calm) {
      const stretch = clamp(Math.abs(vpx) / (G.r0 * 12), 0, 0.1) + (B.dragging ? 0.025 : 0);
      B.wav += (-150 * (B.wa - stretch) - 11 * B.wav) * dt;
      B.wa += B.wav * dt;
      B.wbv += (-150 * B.wb - 10 * B.wbv) * dt;
      B.wb += B.wbv * dt;
      const t3 = 0.012 * clamp(Math.abs(vpx) / (G.r0 * 5)) * Math.sin(S.t * 6);
      B.w3v += (-300 * (B.w3 - t3) - 10 * B.w3v) * dt;
      B.w3 += B.w3v * dt;
      B.wa = clamp(B.wa, -0.08, 0.08); B.wb = clamp(B.wb, -0.05, 0.05); B.w3 = clamp(B.w3, -0.03, 0.03);

      const vw = vpx / G.k;
      if (Math.abs(vw) > 30) {
        B.shedAcc += (Math.abs(vw) - 30) * 0.08 * dt;
        const n = Math.floor(B.shedAcc);
        if (n > 0) { B.shedAcc -= n; world.shedBubbles(Math.min(n, 3), Math.sign(vw)); }
      }
    }

    if (calm) { B.press = B.held ? 1 : 0; B.pv = 0; }
    else { B.pv += (260 * ((B.held ? 1 : 0) - B.press) - 26 * B.pv) * dt; B.press += B.pv * dt; }
    B.scale = 1 + Math.min(0.035, (G.ph / 2 - 1.5 * G.dpr) / (G.r0 * 410 / 390) - 1) * B.press;

    S.L = 1 - clamp(B.x);
    if (calm) { ARC.a = ARC.t; ARC.v = 0; }
    else { ARC.v += (40 * (ARC.t - ARC.a) - 11 * ARC.v) * dt; ARC.a += ARC.v * dt; }

    const bx = G.ts + B.x * G.tl;
    const by = G.by;
    S.bw.x = bx / G.k; S.bw.y = by / G.k;
    S.bvw = vpx / G.k;

    if (!B.dragging && Math.abs(B.x - B.tx) < 0.01 && Math.abs(B.v) < 0.05) {
      if (!B.settled) {
        B.settled = true;
        const night = B.tx > 0.5;
        hit.setAttribute('aria-checked', String(night));
        statusEl.textContent = night ? 'Night' : 'Day';
      }
    } else B.settled = false;
    return { bx, by };
  }

  let down: { x: number; y: number; moved: boolean; off: number } | null = null, suppressClick = false;
  function bubbleCssX() {
    const rect = canvas.getBoundingClientRect();
    return rect.left + (G.ox + G.ts + B.x * G.tl) / G.dpr;
  }
  function press(clientX: number, clientY: number) {
    suppressClick = false;
    const bcx = bubbleCssX();
    const rcss = G.r0 / G.dpr;
    down = { x: clientX, y: clientY, moved: false, off: Math.abs(clientX - bcx) < rcss * 1.1 ? clientX - bcx : 0 };
    B.held = true;
  }
  function drag(clientX: number) {
    if (!down) return;
    if (!down.moved && Math.abs(clientX - down.x) > 4) { down.moved = true; B.dragging = true; }
    if (B.dragging) {
      const rect = canvas.getBoundingClientRect();
      const px = (clientX - down.off - rect.left) * G.dpr - G.ox;
      B.tx = clamp((px - G.ts) / G.tl, -0.03, 1.03);
    }
  }
  const release = () => {
    if (!down) return;
    if (down.moved) {
      suppressClick = true;
      const proj = B.x + B.v * 0.18;
      setTarget(proj < 0.5);
    }
    B.dragging = false;
    B.held = false;
    down = null;
  };
  function click() {
    if (suppressClick) { suppressClick = false; return; }
    setTarget(!committed);
  }

  const TILT = { tx: 0, ty: 0, ix: 0, iy: 0 };
  function look(clientX: number, clientY: number) {
    TILT.tx = clamp((clientX / window.innerWidth) * 2 - 1, -1, 1);
    TILT.ty = clamp((clientY / window.innerHeight) * 2 - 1, -1, 1);
  }

  onHit('pointerdown', (e) => {
    hit.setPointerCapture(e.pointerId);
    press(e.clientX, e.clientY);
  });
  onHit('pointermove', (e) => drag(e.clientX));
  onHit('pointerup', release);
  onHit('pointercancel', release);
  onHit('click', click);
  onHit('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'Home') { setTarget(true); e.preventDefault(); }
    else if (e.key === 'ArrowRight' || e.key === 'End') { setTarget(false); e.preventDefault(); }
  });
  on(window, 'pointermove', (e) => look(e.clientX, e.clientY));

  let last = performance.now();
  let worldAcc = 1;
  function step(now: number) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    const kf = 1 - Math.exp(-4 * dt);
    TILT.ix += (TILT.tx - TILT.ix) * kf;
    TILT.iy += (TILT.ty - TILT.iy) * kf;
    const ts = now / 1000;
    S.ix = calm ? 0 : TILT.ix + 0.25 * Math.sin(0.5 * ts);
    S.iy = calm ? 0 : TILT.iy + 0.2 * Math.cos(0.4 * ts);
    const { bx, by } = stepBubble(dt);
    worldAcc += dt;
    if (worldAcc >= 1 / 30) {
      world.simulate(calm ? 0 : Math.min(worldAcc, 0.1));
      world.drawWorld();
      worldAcc = 0;
    }
    renderer.draw(G, { bx, by, x: B.x, scale: B.scale, wa: B.wa, wb: B.wb, w3: B.w3, ph3: B.ph3, press: B.press }, S.L);
  }

  layout();
  world.glyphRest(committed);
  on(window, 'resize', layout);
  for (let i = 0; i < 60; i++) { stepBubble(1 / 60); world.simulate(1 / 30); }

  let raf = 0;
  function start() {
    const loop = (now: number) => { step(now); raf = requestAnimationFrame(loop); };
    raf = requestAnimationFrame(loop);
  }
  function dispose() {
    cancelAnimationFrame(raf);
    off.abort();
    renderer.dispose();
  }
  return { start, dispose };
}

export type Engine = ReturnType<typeof createEngine>;
