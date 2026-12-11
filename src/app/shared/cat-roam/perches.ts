export type PerchKind = 'button' | 'link' | 'tab' | 'chip' | 'card' | 'input' | 'actor' | 'rail';

export interface Perch {
  id: string;
  el: Element;
  kind: PerchKind;
  weight: number;
}

export interface Edge {
  x0: number;
  x1: number;
  y: number;
}

export interface PageProfile {
  name: string;
  signature: Array<{ selector: string; kind?: PerchKind; weight: number }>;
}

const GENERIC =
  'button, a[href], [role="button"], [role="tab"], select, input:not([type="hidden"]), .btn-primary, .btn-secondary, .chip, .so-card, .kpi, [class*="card"]';

let nextUid = 1;
const elIds = new WeakMap<Element, string>();
function uid(el: Element): string {
  let id = elIds.get(el);
  if (!id) {
    id = `p-${nextUid++}`;
    elIds.set(el, id);
  }
  return id;
}

function kindOf(el: Element): PerchKind {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role');
  if (role === 'tab' || el.classList.contains('st-tab') || el.classList.contains('chip')) return 'tab';
  if (tag === 'button' || role === 'button' || el.classList.contains('btn-primary') || el.classList.contains('btn-secondary')) {
    return 'button';
  }
  if (tag === 'a') return 'link';
  if (tag === 'input' || tag === 'select') return 'input';
  return 'card';
}

function weightOf(el: Element, kind: PerchKind): number {
  if (el.classList.contains('btn-primary') || el.classList.contains('stat-card')) return 1.0;
  switch (kind) {
    case 'actor':
    case 'button':
      return 0.95;
    case 'tab':
    case 'chip':
      return 0.8;
    case 'card':
      return 0.7;
    case 'link':
    case 'rail':
      return 0.6;
    case 'input':
      return 0.5;
  }
}

export function profileForRoute(url: string): PageProfile {
  if (url.startsWith('/material-requests')) {
    return {
      name: 'material-requests',
      signature: [
        { selector: '.mr-desk', kind: 'actor', weight: 1.0 },
        { selector: '.mr-truck', kind: 'actor', weight: 1.0 },
        { selector: '.mr-step-chip, .st-tab', kind: 'tab', weight: 0.85 },
      ],
    };
  }
  if (url.startsWith('/stock-out')) {
    return {
      name: 'stock-out',
      signature: [
        { selector: '.so-truck-runner', kind: 'actor', weight: 1.0 },
        { selector: '.so-pallet', kind: 'actor', weight: 0.95 },
        { selector: '.so-submit-btn, .btn-primary', kind: 'button', weight: 1.0 },
      ],
    };
  }
  if (url === '/' || url.startsWith('/dashboard')) {
    return {
      name: 'dashboard',
      signature: [
        { selector: '.stat-card', kind: 'card', weight: 1.0 },
        { selector: '.category-panel, .used-panel, .low-stock-panel', kind: 'card', weight: 0.8 },
        { selector: '.search-box', kind: 'input', weight: 0.75 },
        { selector: 'app-aquarium-toggle', kind: 'actor', weight: 1.0 },
      ],
    };
  }
  return { name: 'generic', signature: [] };
}

export function scanPerches(page: PageProfile): Perch[] {
  const found = new Map<Element, Perch>();
  const add = (el: Element, kind: PerchKind, weight: number) => {
    if (!found.has(el)) found.set(el, { id: uid(el), el, kind, weight });
  };
  document.querySelectorAll(GENERIC).forEach((el) => {
    const k = kindOf(el);
    add(el, k, weightOf(el, k));
  });
  for (const s of page.signature) {
    document.querySelectorAll(s.selector).forEach((el) => add(el, s.kind ?? 'actor', s.weight));
  }
  const topbar = document.querySelector('.topbar');
  if (topbar) add(topbar, 'rail', 0.6);

  return [...found.values()].filter((p) => isPerchUsable(p));
}

export function edgeOf(perch: Perch): Edge {
  const r = perch.el.getBoundingClientRect();
  if (perch.kind === 'rail') {
    return { x0: Math.max(80, r.left + 20), x1: Math.min(window.innerWidth - 120, r.right - 120), y: r.bottom };
  }
  return { x0: r.left + 10, x1: r.right - 10, y: r.top };
}

export function isPerchUsable(perch: Perch): boolean {
  const el = perch.el;
  if (!el.isConnected) return false;
  if (el.closest('.popover, [aria-hidden="true"], [hidden], app-notif-scene, #cat-roam-overlay')) return false;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) < 0.3) return false;

  if (perch.kind === 'rail') {
    return r.width >= 200 && r.bottom >= 52 && r.bottom <= window.innerHeight - 24;
  }

  if (r.width < 28 || r.height < 18 || r.width > 560 || r.height > 260) return false;
  if (r.top < 70 || r.top > window.innerHeight - 24 || r.right < 0 || r.left > window.innerWidth) return false;

  const xs = [0.2, 0.5, 0.8].map((f) => r.left + r.width * f);
  const sampleY = Math.min(window.innerHeight - 2, Math.max(2, r.top + 3));
  const covered = xs.filter((x) => {
    const h = document.elementFromPoint(x, sampleY);
    return !(h && (el.contains(h) || h.contains(el)));
  }).length;
  return covered < 2 && r.right - r.left >= 48;
}
