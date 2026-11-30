// The layout model shared by the editor and the game, plus the pure geometry
// both of them need. No DOM or Three.js in here so it can be unit tested.
//
// Coordinates are meters on a top-down plane: x to the right, y downward
// (screen style). In 3D, layout y becomes world z. Rotations are degrees,
// clockwise as seen from above.

import { catalogEntry } from './catalog.js';

export const LAYOUT_VERSION = 1;
export const STORAGE_KEY = 'houseGame.layout.v1';

export const DEFAULTS = {
  wallHeight: 2.7,
  wallThickness: 0.15,
  doorWidth: 0.9,
  doorHeight: 2.05,
  windowWidth: 1.2,
  windowSill: 0.9,
  windowHeight: 1.2,
  levelHeight: 3.0,   // floor-to-floor height between stories
  slabThickness: 0.2,
};

let idCounter = 0;
export function newId(prefix) {
  idCounter += 1;
  return `${prefix}_${Date.now().toString(36)}${idCounter.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

export function emptyLayout() {
  return {
    version: LAYOUT_VERSION,
    meta: { houseName: 'The Compound', hero: 'The Homie', units: 'ft', levelHeight: DEFAULTS.levelHeight, levels: ['Ground floor', 'Upstairs'] },
    spawn: { x: 0, y: 0, rot: 0 },
    rooms: [],
    walls: [],
    openings: [],
    items: [],
  };
}

const num = (v, fallback) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);
const lvl = (v) => Math.max(0, Math.round(num(v, 0)));

// Fill in missing fields and drop broken references so the rest of the code
// can trust the shape. Accepts anything (e.g. a hand-edited JSON file).
export function normalizeLayout(raw) {
  const base = emptyLayout();
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {
    version: LAYOUT_VERSION,
    meta: { ...base.meta, ...(src.meta || {}) },
    spawn: {
      x: num(src.spawn?.x, 0),
      y: num(src.spawn?.y, 0),
      rot: num(src.spawn?.rot, 0),
    },
    rooms: [],
    walls: [],
    openings: [],
    items: [],
  };

  for (const r of Array.isArray(src.rooms) ? src.rooms : []) {
    const points = (Array.isArray(r.points) ? r.points : [])
      .map((p) => [num(p?.[0], NaN), num(p?.[1], NaN)])
      .filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (points.length < 3) continue;
    out.rooms.push({
      id: r.id || newId('room'),
      name: String(r.name ?? 'Room'),
      floor: r.floor || 'wood',
      level: lvl(r.level),
      points,
    });
  }

  for (const w of Array.isArray(src.walls) ? src.walls : []) {
    const wall = {
      id: w.id || newId('wall'),
      x1: num(w.x1, 0), y1: num(w.y1, 0), x2: num(w.x2, 0), y2: num(w.y2, 0),
      thickness: num(w.thickness, DEFAULTS.wallThickness),
      height: num(w.height, DEFAULTS.wallHeight),
      color: w.color || '#ece7df',
      level: lvl(w.level),
    };
    if (Math.hypot(wall.x2 - wall.x1, wall.y2 - wall.y1) < 0.01) continue;
    out.walls.push(wall);
  }

  out.meta.levelHeight = num(out.meta.levelHeight, DEFAULTS.levelHeight);
  const maxLevel = Math.max(0, ...out.rooms.map((r) => r.level), ...out.walls.map((w) => w.level));
  if (!Array.isArray(out.meta.levels)) out.meta.levels = [...base.meta.levels];
  while (out.meta.levels.length < maxLevel + 1) out.meta.levels.push(`Level ${out.meta.levels.length}`);

  const wallIds = new Set(out.walls.map((w) => w.id));
  for (const o of Array.isArray(src.openings) ? src.openings : []) {
    if (!wallIds.has(o.wallId)) continue;
    const kind = o.kind === 'window' ? 'window' : 'door';
    out.openings.push({
      id: o.id || newId('open'),
      wallId: o.wallId,
      kind,
      t: Math.min(1, Math.max(0, num(o.t, 0.5))),
      width: num(o.width, kind === 'door' ? DEFAULTS.doorWidth : DEFAULTS.windowWidth),
      height: num(o.height, kind === 'door' ? DEFAULTS.doorHeight : DEFAULTS.windowHeight),
      sill: kind === 'window' ? num(o.sill, DEFAULTS.windowSill) : 0,
    });
  }

  for (const it of Array.isArray(src.items) ? src.items : []) {
    const cat = catalogEntry(it.type);
    out.items.push({
      id: it.id || newId('item'),
      type: it.type || 'box',
      x: num(it.x, 0), y: num(it.y, 0),
      rot: num(it.rot, 0),
      w: num(it.w, cat.w), d: num(it.d, cat.d), h: num(it.h, cat.h),
      color: it.color || cat.color,
      label: it.label ?? '',
      action: it.action ?? '',
      note: it.note ?? '',
      level: lvl(it.level),
    });
  }
  return out;
}

// ---------- storage ----------

export function saveLocal(layout) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(layout)); return true; } catch { return false; }
}

export function loadLocal() {
  try {
    const s = localStorage.getItem(STORAGE_KEY);
    return s ? normalizeLayout(JSON.parse(s)) : null;
  } catch { return null; }
}

export async function loadDefaultLayout() {
  const res = await fetch(new URL('../layouts/default.json', import.meta.url));
  return normalizeLayout(await res.json());
}

// ---------- geometry ----------

export function wallLength(w) {
  return Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
}

export function wallAngle(w) {
  return Math.atan2(w.y2 - w.y1, w.x2 - w.x1);
}

export function pointOnWall(w, t) {
  return { x: w.x1 + (w.x2 - w.x1) * t, y: w.y1 + (w.y2 - w.y1) * t };
}

// Closest point on segment; returns { t, x, y, dist }.
export function projectToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1e-9;
  let t = ((px - x1) * dx + (py - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const x = x1 + dx * t, y = y1 + dy * t;
  return { t, x, y, dist: Math.hypot(px - x, py - y) };
}

// Openings on a wall as [start, end] distances along it, clamped and merged
// so overlapping openings don't produce negative-length wall pieces.
export function openingSpans(wall, openings) {
  const L = wallLength(wall);
  return openings
    .filter((o) => o.wallId === wall.id)
    .map((o) => {
      const c = o.t * L;
      return { o, a: Math.max(0, c - o.width / 2), b: Math.min(L, c + o.width / 2) };
    })
    .filter((s) => s.b - s.a > 0.01)
    .sort((p, q) => p.a - q.a);
}

// Split a wall into solid boxes along its length. Each piece is
// { a, b, bottom, top, kind } where a/b are distances along the wall and
// bottom/top are heights. kind is 'wall', 'lintel', 'sill' or 'above-window'.
export function wallPieces(wall, openings) {
  const L = wallLength(wall);
  const H = wall.height;
  const spans = openingSpans(wall, openings);
  const pieces = [];
  let cursor = 0;
  for (const s of spans) {
    const a = Math.max(cursor, s.a);
    if (a - cursor > 0.005) pieces.push({ a: cursor, b: a, bottom: 0, top: H, kind: 'wall' });
    const b = Math.max(a, s.b);
    if (b - a > 0.005) {
      if (s.o.kind === 'door') {
        const top = Math.min(H, s.o.height);
        if (H - top > 0.01) pieces.push({ a, b, bottom: top, top: H, kind: 'lintel' });
      } else {
        const sill = Math.min(H, s.o.sill);
        const head = Math.min(H, s.o.sill + s.o.height);
        if (sill > 0.01) pieces.push({ a, b, bottom: 0, top: sill, kind: 'sill' });
        if (H - head > 0.01) pieces.push({ a, b, bottom: head, top: H, kind: 'above-window' });
      }
    }
    cursor = Math.max(cursor, b);
  }
  if (L - cursor > 0.005) pieces.push({ a: cursor, b: L, bottom: 0, top: H, kind: 'wall' });
  return pieces;
}

// Oriented rectangles (in the top-down plane) that block walking.
// Each is { cx, cy, hw, hd, angle } with angle in radians.
// Door openings are passable; windows and walls are not.
export function obstacles(layout, level = null) {
  const out = [];
  const on = (o) => level === null || (o.level || 0) === level;
  for (const wall of layout.walls) {
    if (!on(wall)) continue;
    const L = wallLength(wall);
    const ang = wallAngle(wall);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const spans = openingSpans(wall, layout.openings).filter((s) => s.o.kind === 'door');
    // Solid intervals = wall minus door spans. Extend the ends slightly so
    // corners where two walls meet are sealed.
    let cursor = -wall.thickness / 2;
    const end = L + wall.thickness / 2;
    const intervals = [];
    for (const s of spans) {
      if (s.a > cursor) intervals.push([cursor, s.a]);
      cursor = Math.max(cursor, s.b);
    }
    if (end > cursor) intervals.push([cursor, end]);
    for (const [a, b] of intervals) {
      if (b - a < 0.01) continue;
      const mid = (a + b) / 2;
      out.push({
        cx: wall.x1 + ux * mid, cy: wall.y1 + uy * mid,
        hw: (b - a) / 2, hd: wall.thickness / 2, angle: ang, source: wall.id,
      });
    }
  }
  for (const it of layout.items) {
    const cat = catalogEntry(it.type);
    if (cat.solid === false || !on(it)) continue;
    out.push({ cx: it.x, cy: it.y, hw: it.w / 2, hd: it.d / 2, angle: (it.rot * Math.PI) / 180, source: it.id });
  }
  return out;
}

// Push a circle (px, py, radius) out of every obstacle. Returns the new point.
export function resolveCollisions(px, py, radius, obs, iterations = 3) {
  let x = px, y = py;
  for (let n = 0; n < iterations; n++) {
    let moved = false;
    for (const o of obs) {
      const c = Math.cos(-o.angle), s = Math.sin(-o.angle);
      const dx = x - o.cx, dy = y - o.cy;
      // Into the box's local frame.
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      const qx = Math.max(-o.hw, Math.min(o.hw, lx));
      const qy = Math.max(-o.hd, Math.min(o.hd, ly));
      let nx = lx - qx, ny = ly - qy;
      let dist = Math.hypot(nx, ny);
      if (dist >= radius) continue;
      let pushX, pushY;
      if (dist > 1e-6) {
        const k = (radius - dist) / dist;
        pushX = nx * k; pushY = ny * k;
      } else {
        // Center is inside the box: exit along the shallowest axis.
        const ex = o.hw - Math.abs(lx), ey = o.hd - Math.abs(ly);
        if (ex < ey) { pushX = Math.sign(lx || 1) * (ex + radius); pushY = 0; }
        else { pushX = 0; pushY = Math.sign(ly || 1) * (ey + radius); }
      }
      // Back to world frame.
      const cb = Math.cos(o.angle), sb = Math.sin(o.angle);
      x += pushX * cb - pushY * sb;
      y += pushX * sb + pushY * cb;
      moved = true;
    }
    if (!moved) break;
  }
  return { x, y };
}

export function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonCentroid(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    a += f; cx += (pts[j][0] + pts[i][0]) * f; cy += (pts[j][1] + pts[i][1]) * f;
  }
  if (Math.abs(a) < 1e-9) {
    const n = pts.length;
    return { x: pts.reduce((s, p) => s + p[0], 0) / n, y: pts.reduce((s, p) => s + p[1], 0) / n };
  }
  a *= 3;
  return { x: cx / a, y: cy / a };
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a) / 2;
}

export function roomAt(layout, x, y, level = 0) {
  return layout.rooms.find((r) => r.level === level && pointInPolygon(x, y, r.points)) || null;
}

// Height of the walkable surface under (x, y) for someone whose feet are at
// height `feet`. Considers ground (0), upper-floor rooms, and stairs. Returns
// the highest surface that is no more than `step` above the feet.
export function floorHeightAt(layout, x, y, feet, step = 0.45) {
  const H = layout.meta.levelHeight || DEFAULTS.levelHeight;
  let best = 0;
  const consider = (h) => { if (h <= feet + step && h > best) best = h; };
  for (const r of layout.rooms) {
    if (r.level > 0 && pointInPolygon(x, y, r.points)) consider(r.level * H);
  }
  for (const it of layout.items) {
    if (it.type !== 'stairs') continue;
    const h = stairHeightAt(it, x, y, H);
    if (h !== null) consider(h);
  }
  return best;
}

// Stairs climb toward the item's front (local -y, the dot in the editor) by
// one level height, starting from the item's level.
export function stairHeightAt(it, x, y, levelHeight) {
  const a = (-it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - it.x, dy = y - it.y;
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  if (Math.abs(lx) > it.w / 2 || Math.abs(ly) > it.d / 2) return null;
  const f = (it.d / 2 - ly) / it.d; // 0 at the back edge, 1 at the front
  return (it.level || 0) * levelHeight + f * levelHeight;
}

export function layoutBounds(layout) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  for (const r of layout.rooms) for (const [x, y] of r.points) add(x, y);
  for (const w of layout.walls) { add(w.x1, w.y1); add(w.x2, w.y2); }
  for (const it of layout.items) { add(it.x - it.w / 2, it.y - it.d / 2); add(it.x + it.w / 2, it.y + it.d / 2); }
  if (!Number.isFinite(minX)) return { minX: -5, minY: -5, maxX: 5, maxY: 5 };
  return { minX, minY, maxX, maxY };
}

// Four corners of an item's footprint, for drawing and hit-testing.
export function itemCorners(it) {
  const a = (it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const lx = (sx * it.w) / 2, ly = (sy * it.d) / 2;
    return [it.x + lx * c - ly * s, it.y + lx * s + ly * c];
  });
}

// Is a point inside the item's rotated footprint?
export function pointInItem(it, x, y, pad = 0) {
  const a = (-it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - it.x, dy = y - it.y;
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  return Math.abs(lx) <= it.w / 2 + pad && Math.abs(ly) <= it.d / 2 + pad;
}

// Distance from a point to the edge of an item's footprint (0 if inside).
export function distanceToItem(it, x, y) {
  const a = (-it.rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const dx = x - it.x, dy = y - it.y;
  const lx = dx * c - dy * s, ly = dx * s + dy * c;
  const ox = Math.max(0, Math.abs(lx) - it.w / 2), oy = Math.max(0, Math.abs(ly) - it.d / 2);
  return Math.hypot(ox, oy);
}

// ---------- units ----------

export const FT = 0.3048;

export function formatLength(m, units) {
  if (units === 'ft') {
    const totalIn = Math.round(m / 0.0254);
    const ft = Math.floor(totalIn / 12), inch = totalIn - ft * 12;
    return inch ? `${ft}′${inch}″` : `${ft}′`;
  }
  return `${m.toFixed(2)} m`;
}

// Value shown in numeric inputs: decimal feet or meters.
export function toDisplay(m, units) {
  return units === 'ft' ? +(m / FT).toFixed(2) : +m.toFixed(3);
}

export function fromDisplay(v, units) {
  const n = Number(v);
  if (!Number.isFinite(n)) return NaN;
  return units === 'ft' ? n * FT : n;
}
