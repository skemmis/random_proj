// Top-down floor plan editor. Draw walls and rooms, punch doors and windows
// into walls, drop furniture, and save it all as JSON that game.html loads.

import { CATALOG, CATEGORIES, FLOORS, catalogEntry } from './catalog.js';
import { ACTIONS } from './content.js';
import {
  DEFAULTS, emptyLayout, normalizeLayout, newId, saveLocal, loadLocal, loadDefaultLayout,
  wallLength, wallAngle, pointOnWall, projectToSegment, openingSpans, pointInPolygon,
  polygonCentroid, polygonArea, itemCorners, pointInItem, layoutBounds,
  formatLength, toDisplay, fromDisplay, FT,
} from './layout.js';

const UNDERLAY_KEY = 'houseGame.underlay.v1';

// ---------- state ----------

let layout = emptyLayout();
let sel = null;            // { kind: 'item'|'wall'|'room'|'opening'|'spawn', id }
let tool = 'select';
let placeType = null;      // catalog type while placing furniture
let placeRot = 0;
let draft = null;          // in-progress wall chain / polygon / rect / calibration
let drag = null;           // active drag
let hover = null;          // world point under the mouse
let snapIndex = 2;
let autoWalls = true;
let showLengths = true;
let activeLevel = 0;
let pendingCalib = null;   // { a, measured } after two calibration clicks
const onL = (o) => (o.level || 0) === activeLevel;
const undoStack = [];
const redoStack = [];

const view = { cx: 7, cy: 5, scale: 40 }; // scale = pixels per meter

const underlay = { src: '', img: null, x: 0, y: 0, width: 15, opacity: 0.5, visible: true };

// ---------- DOM ----------

const canvas = document.getElementById('plan');
const ctx = canvas.getContext('2d');
const panel = document.getElementById('panel');
const statusEl = document.getElementById('status');
const hintEl = document.getElementById('hint');
const toast = document.getElementById('toast');

function units() { return layout.meta.units === 'm' ? 'm' : 'ft'; }
function snapOptions() {
  return units() === 'ft'
    ? [{ v: 0, label: 'Off' }, { v: FT / 12, label: '1″' }, { v: FT / 4, label: '3″' }, { v: FT / 2, label: '6″' }, { v: FT, label: '1′' }]
    : [{ v: 0, label: 'Off' }, { v: 0.05, label: '5 cm' }, { v: 0.1, label: '10 cm' }, { v: 0.25, label: '25 cm' }, { v: 0.5, label: '50 cm' }];
}
function snapSize() { return snapOptions()[snapIndex]?.v || 0; }
const fmt = (m) => formatLength(m, units());

function flash(msg) {
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(flash.t);
  flash.t = setTimeout(() => toast.classList.remove('show'), 1800);
}

// ---------- history & persistence ----------

function checkpoint() {
  undoStack.push(JSON.stringify(layout));
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
}

let saveTimer = 0;
function changed({ panel: refresh = false } = {}) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!saveLocal(layout)) flash('Could not save to this browser. Use Export.');
    statusEl.dataset.saved = new Date().toLocaleTimeString();
    updateStatus();
  }, 250);
  if (refresh) refreshPanel();
  render();
}

function undo() {
  if (!undoStack.length) return;
  redoStack.push(JSON.stringify(layout));
  layout = normalizeLayout(JSON.parse(undoStack.pop()));
  validateSelection();
  changed({ panel: true });
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(JSON.stringify(layout));
  layout = normalizeLayout(JSON.parse(redoStack.pop()));
  validateSelection();
  changed({ panel: true });
}

function validateSelection() {
  if (sel && sel.kind !== 'spawn' && !findSel()) sel = null;
}

function setLayout(next, { fit = true } = {}) {
  checkpoint();
  layout = normalizeLayout(next);
  sel = null;
  draft = null;
  snapIndex = Math.min(snapIndex, snapOptions().length - 1);
  syncToolbar();
  if (fit) fitView();
  changed({ panel: true });
}

// ---------- coordinates ----------

let cssW = 0, cssH = 0;
function resize() {
  const r = canvas.getBoundingClientRect();
  cssW = r.width; cssH = r.height;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  render();
}
const toScreen = (x, y) => [(x - view.cx) * view.scale + cssW / 2, (y - view.cy) * view.scale + cssH / 2];
const toWorld = (sx, sy) => [(sx - cssW / 2) / view.scale + view.cx, (sy - cssH / 2) / view.scale + view.cy];

function fitView() {
  const b = layoutBounds(layout);
  const w = Math.max(4, b.maxX - b.minX), h = Math.max(4, b.maxY - b.minY);
  view.cx = (b.minX + b.maxX) / 2;
  view.cy = (b.minY + b.maxY) / 2;
  view.scale = Math.max(8, Math.min(200, Math.min((cssW - 80) / w, (cssH - 80) / h)));
  render();
}

function eventWorld(e) {
  const r = canvas.getBoundingClientRect();
  return toWorld(e.clientX - r.left, e.clientY - r.top);
}

// Snap to an existing wall endpoint / room vertex if close, else to the grid.
function snapPoint(x, y, { exclude = null, anchor = null, angleSnap = false } = {}) {
  const tol = 10 / view.scale;
  let best = null, bestD = tol;
  const consider = (px, py) => {
    const d = Math.hypot(px - x, py - y);
    if (d < bestD) { bestD = d; best = [px, py]; }
  };
  for (const w of layout.walls) {
    if (exclude && exclude.has(w.id + ':1')) {} else consider(w.x1, w.y1);
    if (exclude && exclude.has(w.id + ':2')) {} else consider(w.x2, w.y2);
  }
  for (const r of layout.rooms) {
    r.points.forEach(([px, py], i) => { if (!(exclude && exclude.has(r.id + ':' + i))) consider(px, py); });
  }
  if (best) return { x: best[0], y: best[1], snapped: 'point' };
  if (anchor && angleSnap) {
    const dx = x - anchor[0], dy = y - anchor[1];
    const len = Math.hypot(dx, dy);
    const step = Math.PI / 4;
    const a = Math.round(Math.atan2(dy, dx) / step) * step;
    let L = len;
    const g = snapSize();
    if (g) L = Math.round(L / g) * g;
    return { x: anchor[0] + Math.cos(a) * L, y: anchor[1] + Math.sin(a) * L, snapped: 'angle' };
  }
  const g = snapSize();
  if (!g) return { x, y };
  return { x: Math.round(x / g) * g, y: Math.round(y / g) * g, snapped: 'grid' };
}

function snapScalar(v) {
  const g = snapSize();
  return g ? Math.round(v / g) * g : v;
}

// ---------- finding things ----------

const byId = (arr, id) => arr.find((o) => o.id === id);
function findSel() {
  if (!sel) return null;
  if (sel.kind === 'spawn') return layout.spawn;
  const arr = { item: layout.items, wall: layout.walls, room: layout.rooms, opening: layout.openings }[sel.kind];
  return arr ? byId(arr, sel.id) : null;
}

function nearestWall(x, y, maxPx = 14) {
  let best = null, bestD = maxPx / view.scale;
  for (const w of layout.walls) {
    if (!onL(w)) continue;
    const p = projectToSegment(x, y, w.x1, w.y1, w.x2, w.y2);
    const d = p.dist - w.thickness / 2;
    if (d < bestD) { bestD = d; best = { wall: w, t: p.t, x: p.x, y: p.y }; }
  }
  return best;
}

// What is under a world point? Handles for the current selection win.
function hitTest(x, y) {
  const tol = 8 / view.scale;
  const cur = findSel();
  if (cur) {
    if (sel.kind === 'item') {
      const h = rotationHandle(cur);
      if (Math.hypot(h[0] - x, h[1] - y) < tol * 1.4) return { kind: 'item-rotate', id: cur.id };
    }
    if (sel.kind === 'wall') {
      if (Math.hypot(cur.x1 - x, cur.y1 - y) < tol * 1.3) return { kind: 'wall-end', id: cur.id, end: 1 };
      if (Math.hypot(cur.x2 - x, cur.y2 - y) < tol * 1.3) return { kind: 'wall-end', id: cur.id, end: 2 };
    }
    if (sel.kind === 'room') {
      const i = cur.points.findIndex(([px, py]) => Math.hypot(px - x, py - y) < tol * 1.3);
      if (i >= 0) return { kind: 'room-vertex', id: cur.id, index: i };
    }
  }
  if (activeLevel === 0 && Math.hypot(layout.spawn.x - x, layout.spawn.y - y) < Math.max(0.35, tol)) return { kind: 'spawn' };
  for (const o of layout.openings) {
    const w = byId(layout.walls, o.wallId);
    if (!w || !onL(w)) continue;
    const L = wallLength(w);
    const p = projectToSegment(x, y, w.x1, w.y1, w.x2, w.y2);
    if (p.dist <= w.thickness / 2 + tol && Math.abs(p.t * L - o.t * L) <= o.width / 2) return { kind: 'opening', id: o.id };
  }
  const items = layout.items.filter(onL).reverse();
  const solidFirst = [...items.filter((i) => catalogEntry(i.type).solid !== false), ...items.filter((i) => catalogEntry(i.type).solid === false)];
  for (const it of solidFirst) if (pointInItem(it, x, y, tol * 0.5)) return { kind: 'item', id: it.id };
  for (const w of layout.walls) {
    if (!onL(w)) continue;
    const p = projectToSegment(x, y, w.x1, w.y1, w.x2, w.y2);
    if (p.dist <= w.thickness / 2 + tol) return { kind: 'wall', id: w.id };
  }
  const rooms = layout.rooms.filter((r) => onL(r) && pointInPolygon(x, y, r.points)).sort((a, b) => polygonArea(a.points) - polygonArea(b.points));
  if (rooms.length) return { kind: 'room', id: rooms[0].id };
  if (underlay.img && underlay.visible && tool === 'select') {
    const h = underlay.width * (underlay.img.height / underlay.img.width);
    if (x >= underlay.x && x <= underlay.x + underlay.width && y >= underlay.y && y <= underlay.y + h) return { kind: 'none-underlay' };
  }
  return null;
}

function rotationHandle(it) {
  const a = (it.rot * Math.PI) / 180;
  const off = it.d / 2 + 22 / view.scale;
  return [it.x + Math.sin(a) * off, it.y - Math.cos(a) * off];
}

// ---------- mutations ----------

function addWall(x1, y1, x2, y2) {
  if (Math.hypot(x2 - x1, y2 - y1) < 0.05) return null;
  const dup = layout.walls.find((w) => onL(w) && (
    (Math.hypot(w.x1 - x1, w.y1 - y1) < 0.01 && Math.hypot(w.x2 - x2, w.y2 - y2) < 0.01) ||
    (Math.hypot(w.x1 - x2, w.y1 - y2) < 0.01 && Math.hypot(w.x2 - x1, w.y2 - y1) < 0.01)));
  if (dup) return dup;
  const w = { id: newId('wall'), x1, y1, x2, y2, thickness: DEFAULTS.wallThickness, height: DEFAULTS.wallHeight, color: '#ece7df', level: activeLevel };
  layout.walls.push(w);
  return w;
}

function addRoom(points, name) {
  const r = { id: newId('room'), name: name || `Room ${layout.rooms.length + 1}`, floor: 'wood', level: activeLevel, points };
  layout.rooms.push(r);
  if (autoWalls) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      addWall(a[0], a[1], b[0], b[1]);
    }
  }
  return r;
}

function deleteSelection() {
  if (!sel || sel.kind === 'spawn') return;
  checkpoint();
  if (sel.kind === 'item') layout.items = layout.items.filter((o) => o.id !== sel.id);
  if (sel.kind === 'room') layout.rooms = layout.rooms.filter((o) => o.id !== sel.id);
  if (sel.kind === 'opening') layout.openings = layout.openings.filter((o) => o.id !== sel.id);
  if (sel.kind === 'wall') {
    layout.walls = layout.walls.filter((o) => o.id !== sel.id);
    layout.openings = layout.openings.filter((o) => o.wallId !== sel.id);
  }
  sel = null;
  changed({ panel: true });
}

function duplicateSelection() {
  const cur = findSel();
  if (!cur || sel.kind === 'spawn' || sel.kind === 'opening') return;
  checkpoint();
  const off = 0.5;
  const copy = JSON.parse(JSON.stringify(cur));
  copy.id = newId(sel.kind);
  if (sel.kind === 'item') { copy.x += off; copy.y += off; layout.items.push(copy); }
  if (sel.kind === 'wall') { copy.x1 += off; copy.y1 += off; copy.x2 += off; copy.y2 += off; layout.walls.push(copy); }
  if (sel.kind === 'room') { copy.points = copy.points.map(([x, y]) => [x + off, y + off]); copy.name += ' copy'; layout.rooms.push(copy); }
  sel = { kind: sel.kind, id: copy.id };
  changed({ panel: true });
}

function rotateSelection(deg) {
  const cur = findSel();
  if (!cur) return;
  if (sel.kind === 'item' || sel.kind === 'spawn') {
    checkpoint();
    cur.rot = (((cur.rot + deg) % 360) + 360) % 360;
    changed({ panel: true });
  }
}

function splitWall(w) {
  checkpoint();
  const mid = pointOnWall(w, 0.5);
  const w2 = { ...w, id: newId('wall'), x1: mid.x, y1: mid.y };
  w.x2 = mid.x; w.y2 = mid.y;
  layout.walls.push(w2);
  for (const o of layout.openings) {
    if (o.wallId !== w.id) continue;
    if (o.t >= 0.5) { o.wallId = w2.id; o.t = (o.t - 0.5) * 2; } else o.t *= 2;
  }
  changed({ panel: true });
}

// ---------- pointer handling ----------

let panning = null;
let spaceDown = false;

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  const [wx, wy] = eventWorld(e);
  if (e.button === 1 || e.button === 2 || spaceDown || tool === 'pan') {
    if (e.button === 2 && draft && (draft.type === 'wall' || draft.type === 'poly')) { finishDraft(); return; }
    panning = { sx: e.clientX, sy: e.clientY, cx: view.cx, cy: view.cy };
    canvas.style.cursor = 'grabbing';
    return;
  }
  if (e.button !== 0) return;

  if (tool === 'select') {
    const hit = hitTest(wx, wy);
    if (!hit) { sel = null; refreshPanel(); render(); return; }
    if (hit.kind === 'none-underlay') { sel = null; refreshPanel(); render(); return; }
    beginSelectDrag(hit, wx, wy);
    return;
  }

  if (tool === 'wall') {
    const p = snapPoint(wx, wy, { anchor: draft?.points?.at(-1), angleSnap: e.shiftKey });
    if (!draft) { draft = { type: 'wall', points: [[p.x, p.y]] }; render(); return; }
    const last = draft.points.at(-1);
    if (Math.hypot(p.x - last[0], p.y - last[1]) < 0.05) { finishDraft(); return; }
    if (draft.points.length === 1) checkpoint();
    addWall(last[0], last[1], p.x, p.y);
    draft.points.push([p.x, p.y]);
    // Closing the loop on the first point ends the chain.
    const first = draft.points[0];
    if (draft.points.length > 2 && Math.hypot(p.x - first[0], p.y - first[1]) < 0.01) draft = null;
    changed();
    return;
  }

  if (tool === 'rect') {
    const p = snapPoint(wx, wy);
    draft = { type: 'rect', a: [p.x, p.y], b: [p.x, p.y] };
    render();
    return;
  }

  if (tool === 'poly') {
    const p = snapPoint(wx, wy);
    if (!draft) { draft = { type: 'poly', points: [[p.x, p.y]] }; render(); return; }
    const first = draft.points[0];
    if (draft.points.length >= 3 && Math.hypot(p.x - first[0], p.y - first[1]) < 12 / view.scale) { finishDraft(); return; }
    draft.points.push([p.x, p.y]);
    render();
    return;
  }

  if (tool === 'door' || tool === 'window') {
    const nw = nearestWall(wx, wy, 20);
    if (!nw) { flash('Click on a wall to add a ' + tool); return; }
    checkpoint();
    const L = wallLength(nw.wall);
    const width = tool === 'door' ? DEFAULTS.doorWidth : DEFAULTS.windowWidth;
    const t = Math.min(1 - width / 2 / L, Math.max(width / 2 / L, snapScalar(nw.t * L) / L));
    const o = {
      id: newId('open'), wallId: nw.wall.id, kind: tool, t: Number.isFinite(t) ? t : 0.5, width,
      height: tool === 'door' ? DEFAULTS.doorHeight : DEFAULTS.windowHeight,
      sill: tool === 'door' ? 0 : DEFAULTS.windowSill,
    };
    layout.openings.push(o);
    sel = { kind: 'opening', id: o.id };
    changed({ panel: true });
    return;
  }

  if (tool === 'place' && placeType) {
    const p = snapPoint(wx, wy);
    checkpoint();
    const c = catalogEntry(placeType);
    const it = { id: newId('item'), type: placeType, x: p.x, y: p.y, rot: placeRot, w: c.w, d: c.d, h: c.h, color: c.color, label: '', action: '', note: '', level: activeLevel };
    layout.items.push(it);
    sel = { kind: 'item', id: it.id };
    if (!e.shiftKey) setTool('select');
    changed({ panel: true });
    return;
  }

  if (tool === 'spawn') {
    checkpoint();
    const p = snapPoint(wx, wy);
    layout.spawn.x = p.x; layout.spawn.y = p.y;
    sel = { kind: 'spawn' };
    setTool('select');
    changed({ panel: true });
    return;
  }

  if (tool === 'underlay') {
    if (!underlay.img) { flash('Load a floor plan image first'); return; }
    drag = { type: 'underlay', start: [wx, wy], ox: underlay.x, oy: underlay.y };
    return;
  }

  if (tool === 'calibrate') {
    if (!draft) { draft = { type: 'calibrate', points: [[wx, wy]] }; render(); return; }
    const [a] = draft.points;
    const measured = Math.hypot(wx - a[0], wy - a[1]);
    draft = null;
    if (measured < 1e-3) { flash('Click two different points'); return; }
    pendingCalib = { a, measured };
    setTool('select');
    sel = null;
    refreshPanel();
    document.getElementById('calibLen')?.focus();
  }
});

function beginSelectDrag(hit, wx, wy) {
  const snapshot = JSON.stringify(layout);
  if (hit.kind === 'item-rotate') {
    drag = { type: 'item-rotate', id: hit.id, snapshot };
    return;
  }
  if (hit.kind === 'wall-end') {
    const w = byId(layout.walls, hit.id);
    const px = hit.end === 1 ? w.x1 : w.x2, py = hit.end === 1 ? w.y1 : w.y2;
    // Drag every wall end and room vertex sitting on this joint together.
    const joints = [];
    for (const o of layout.walls.filter(onL)) {
      if (Math.hypot(o.x1 - px, o.y1 - py) < 0.005) joints.push({ wall: o, end: 1 });
      if (Math.hypot(o.x2 - px, o.y2 - py) < 0.005) joints.push({ wall: o, end: 2 });
    }
    const exclude = new Set(joints.map((j) => j.wall.id + ':' + j.end));
    drag = { type: 'wall-end', joints, exclude, snapshot };
    return;
  }
  if (hit.kind === 'room-vertex') {
    const r = byId(layout.rooms, hit.id);
    drag = { type: 'room-vertex', room: r, index: hit.index, exclude: new Set([r.id + ':' + hit.index]), snapshot };
    return;
  }
  sel = hit.kind === 'spawn' ? { kind: 'spawn' } : { kind: hit.kind, id: hit.id };
  refreshPanel();
  const cur = findSel();
  if (hit.kind === 'item' || hit.kind === 'spawn') drag = { type: 'move-point', obj: cur, start: [wx, wy], ox: cur.x, oy: cur.y, snapshot };
  if (hit.kind === 'wall') drag = { type: 'move-wall', obj: cur, start: [wx, wy], orig: { ...cur }, snapshot };
  if (hit.kind === 'room') drag = { type: 'move-room', obj: cur, start: [wx, wy], orig: cur.points.map((p) => [...p]), snapshot };
  if (hit.kind === 'opening') drag = { type: 'move-opening', obj: cur, snapshot };
  render();
}

canvas.addEventListener('pointermove', (e) => {
  const [wx, wy] = eventWorld(e);
  hover = [wx, wy];
  if (panning) {
    view.cx = panning.cx - (e.clientX - panning.sx) / view.scale;
    view.cy = panning.cy - (e.clientY - panning.sy) / view.scale;
    render();
    return;
  }
  if (drag) { updateDrag(wx, wy, e); return; }
  if (draft?.type === 'rect') {
    const p = snapPoint(wx, wy);
    draft.b = [p.x, p.y];
  }
  updateCursor(wx, wy);
  updateStatus();
  render();
});

function updateDrag(wx, wy, e) {
  drag.moved = true;
  const g = snapSize();
  if (drag.type === 'move-point') {
    let nx = drag.ox + wx - drag.start[0], ny = drag.oy + wy - drag.start[1];
    if (g && !e.altKey) { nx = Math.round(nx / g) * g; ny = Math.round(ny / g) * g; }
    drag.obj.x = nx; drag.obj.y = ny;
  } else if (drag.type === 'move-wall') {
    let dx = wx - drag.start[0], dy = wy - drag.start[1];
    if (g && !e.altKey) { dx = Math.round(dx / g) * g; dy = Math.round(dy / g) * g; }
    Object.assign(drag.obj, { x1: drag.orig.x1 + dx, y1: drag.orig.y1 + dy, x2: drag.orig.x2 + dx, y2: drag.orig.y2 + dy });
  } else if (drag.type === 'move-room') {
    let dx = wx - drag.start[0], dy = wy - drag.start[1];
    if (g && !e.altKey) { dx = Math.round(dx / g) * g; dy = Math.round(dy / g) * g; }
    drag.obj.points = drag.orig.map(([x, y]) => [x + dx, y + dy]);
  } else if (drag.type === 'wall-end') {
    const anchorJ = drag.joints[0];
    const other = anchorJ.end === 1 ? [anchorJ.wall.x2, anchorJ.wall.y2] : [anchorJ.wall.x1, anchorJ.wall.y1];
    const p = e.altKey ? { x: wx, y: wy } : snapPoint(wx, wy, { exclude: drag.exclude, anchor: other, angleSnap: e.shiftKey });
    for (const j of drag.joints) {
      if (j.end === 1) { j.wall.x1 = p.x; j.wall.y1 = p.y; } else { j.wall.x2 = p.x; j.wall.y2 = p.y; }
    }
  } else if (drag.type === 'room-vertex') {
    const p = e.altKey ? { x: wx, y: wy } : snapPoint(wx, wy, { exclude: drag.exclude });
    drag.room.points[drag.index] = [p.x, p.y];
  } else if (drag.type === 'item-rotate') {
    const it = byId(layout.items, drag.id);
    let deg = (Math.atan2(wx - it.x, -(wy - it.y)) * 180) / Math.PI;
    if (!e.altKey) deg = Math.round(deg / 15) * 15;
    it.rot = ((deg % 360) + 360) % 360;
  } else if (drag.type === 'move-opening') {
    const o = drag.obj, w = byId(layout.walls, o.wallId);
    const L = wallLength(w);
    const p = projectToSegment(wx, wy, w.x1, w.y1, w.x2, w.y2);
    let c = e.altKey ? p.t * L : snapScalar(p.t * L);
    c = Math.max(o.width / 2, Math.min(L - o.width / 2, c));
    o.t = L > o.width ? c / L : 0.5;
  } else if (drag.type === 'underlay') {
    underlay.x = drag.ox + wx - drag.start[0];
    underlay.y = drag.oy + wy - drag.start[1];
  }
  updateStatus();
  render();
}

canvas.addEventListener('pointerup', () => {
  if (panning) { panning = null; canvas.style.cursor = ''; return; }
  if (draft?.type === 'rect') {
    const [x1, y1] = draft.a, [x2, y2] = draft.b;
    draft = null;
    if (Math.abs(x2 - x1) > 0.2 && Math.abs(y2 - y1) > 0.2) {
      checkpoint();
      const r = addRoom([[Math.min(x1, x2), Math.min(y1, y2)], [Math.max(x1, x2), Math.min(y1, y2)], [Math.max(x1, x2), Math.max(y1, y2)], [Math.min(x1, x2), Math.max(y1, y2)]]);
      sel = { kind: 'room', id: r.id };
      changed({ panel: true });
    } else render();
    return;
  }
  if (drag) {
    if (drag.type === 'underlay') saveUnderlay();
    else if (drag.moved && drag.snapshot) {
      undoStack.push(drag.snapshot);
      redoStack.length = 0;
      changed({ panel: true });
    }
    drag = null;
  }
});

canvas.addEventListener('dblclick', () => {
  if (draft && (draft.type === 'wall' || draft.type === 'poly')) finishDraft();
});

canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const [wx, wy] = toWorld(sx, sy);
  const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
  view.scale = Math.max(5, Math.min(400, view.scale * k));
  // Keep the point under the cursor fixed.
  view.cx = wx - (sx - cssW / 2) / view.scale;
  view.cy = wy - (sy - cssH / 2) / view.scale;
  render();
}, { passive: false });

function finishDraft() {
  if (!draft) return;
  if (draft.type === 'poly' && draft.points.length >= 3) {
    checkpoint();
    const r = addRoom(draft.points);
    sel = { kind: 'room', id: r.id };
    draft = null;
    changed({ panel: true });
    return;
  }
  draft = null;
  render();
}

function updateCursor(wx, wy) {
  if (spaceDown || tool === 'pan') { canvas.style.cursor = 'grab'; return; }
  if (tool !== 'select') { canvas.style.cursor = tool === 'underlay' ? 'move' : 'crosshair'; return; }
  const h = hitTest(wx, wy);
  canvas.style.cursor = !h || h.kind === 'none-underlay' ? 'default'
    : h.kind === 'item-rotate' ? 'alias'
      : h.kind === 'wall-end' || h.kind === 'room-vertex' ? 'crosshair' : 'move';
}

// ---------- keyboard ----------

window.addEventListener('keydown', (e) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (typing) return;
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSelection(); return; }
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); exportJson(); return; }
  if (mod) return;
  if (e.key === ' ') { spaceDown = true; canvas.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Escape') { if (draft) finishDraft(); else if (tool !== 'select') setTool('select'); else { sel = null; refreshPanel(); render(); } return; }
  if (e.key === 'Enter') { finishDraft(); return; }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
  const k = e.key.toLowerCase();
  if (k === 'q' || k === 'e' || k === 'r') {
    const deg = k === 'q' ? -15 : k === 'e' ? 15 : 90;
    if (tool === 'place') { placeRot = (((placeRot + deg) % 360) + 360) % 360; render(); } else rotateSelection(deg);
    return;
  }
  if (k === 'f') { fitView(); return; }
  if (e.key.startsWith('Arrow') && sel) {
    const cur = findSel();
    const step = e.shiftKey ? 0.5 : (snapSize() || 0.05);
    const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
    const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
    e.preventDefault();
    checkpoint();
    if (sel.kind === 'item' || sel.kind === 'spawn') { cur.x += dx; cur.y += dy; }
    if (sel.kind === 'wall') { cur.x1 += dx; cur.x2 += dx; cur.y1 += dy; cur.y2 += dy; }
    if (sel.kind === 'room') cur.points = cur.points.map(([x, y]) => [x + dx, y + dy]);
    changed({ panel: true });
    return;
  }
  const toolKeys = { v: 'select', w: 'wall', b: 'rect', p: 'poly', d: 'door', n: 'window', s: 'spawn', h: 'pan' };
  if (toolKeys[k]) setTool(toolKeys[k]);
});
window.addEventListener('keyup', (e) => { if (e.key === ' ') { spaceDown = false; canvas.style.cursor = ''; } });

// ---------- drawing ----------

function render() {
  if (!cssW) return;
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--canvas-bg') || '#f6f4ef';
  ctx.fillRect(0, 0, cssW, cssH);
  drawUnderlay();
  drawGrid();
  if (activeLevel > 0) drawGhostLevel(activeLevel - 1);
  const rooms = layout.rooms.filter(onL), lvItems = layout.items.filter(onL), walls = layout.walls.filter(onL);
  for (const r of rooms) drawRoom(r);
  const items = [...lvItems.filter((i) => catalogEntry(i.type).solid === false), ...lvItems.filter((i) => catalogEntry(i.type).solid !== false)];
  for (const it of items) drawItem(it);
  for (const w of walls) drawWall(w);
  for (const r of rooms) drawRoomLabel(r);
  if (activeLevel === 0) drawSpawn();
  drawSelection();
  drawDraft();
}

// The floor below, faded, so upstairs can be traced over it.
function drawGhostLevel(level) {
  ctx.save();
  ctx.globalAlpha = 0.22;
  for (const r of layout.rooms) if ((r.level || 0) === level) { polyPath(r.points); ctx.fillStyle = '#8888aa'; ctx.fill(); }
  ctx.strokeStyle = '#2b2b36';
  ctx.lineCap = 'butt';
  for (const w of layout.walls) {
    if ((w.level || 0) !== level) continue;
    ctx.lineWidth = Math.max(2, w.thickness * view.scale);
    ctx.beginPath(); ctx.moveTo(...toScreen(w.x1, w.y1)); ctx.lineTo(...toScreen(w.x2, w.y2)); ctx.stroke();
  }
  for (const it of layout.items) if ((it.level || 0) === level) { polyPath(itemCorners(it)); ctx.fillStyle = it.color; ctx.fill(); }
  ctx.restore();
}

function drawUnderlay() {
  if (!underlay.img || !underlay.visible) return;
  const h = underlay.width * (underlay.img.height / underlay.img.width);
  const [sx, sy] = toScreen(underlay.x, underlay.y);
  ctx.globalAlpha = underlay.opacity;
  ctx.drawImage(underlay.img, sx, sy, underlay.width * view.scale, h * view.scale);
  ctx.globalAlpha = 1;
}

function drawGrid() {
  const minor = units() === 'ft' ? FT : 0.5;
  const major = units() === 'ft' ? FT * 5 : 5;
  const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(cssW, cssH);
  const lines = (step, color) => {
    if (step * view.scale < 7) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(x0 / step) * step; x <= x1; x += step) { const [sx] = toScreen(x, 0); ctx.moveTo(Math.round(sx) + 0.5, 0); ctx.lineTo(Math.round(sx) + 0.5, cssH); }
    for (let y = Math.floor(y0 / step) * step; y <= y1; y += step) { const [, sy] = toScreen(0, y); ctx.moveTo(0, Math.round(sy) + 0.5); ctx.lineTo(cssW, Math.round(sy) + 0.5); }
    ctx.stroke();
  };
  lines(minor, 'rgba(60,60,80,0.07)');
  lines(major, 'rgba(60,60,80,0.16)');
  // Origin cross
  const [ox, oy] = toScreen(0, 0);
  ctx.strokeStyle = 'rgba(255,60,120,0.35)';
  ctx.beginPath(); ctx.moveTo(ox - 8, oy); ctx.lineTo(ox + 8, oy); ctx.moveTo(ox, oy - 8); ctx.lineTo(ox, oy + 8); ctx.stroke();
}

function polyPath(points) {
  ctx.beginPath();
  points.forEach(([x, y], i) => { const [sx, sy] = toScreen(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
  ctx.closePath();
}

function drawRoom(r) {
  polyPath(r.points);
  ctx.fillStyle = hexA(FLOORS[r.floor]?.color || '#cccccc', 0.35);
  ctx.fill();
}

function drawRoomLabel(r) {
  const c = polygonCentroid(r.points);
  const [sx, sy] = toScreen(c.x, c.y);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 13px "Inter", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(30,30,40,0.75)';
  ctx.fillText(r.name, sx, sy - 7);
  ctx.font = '11px "Inter", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(30,30,40,0.5)';
  const area = polygonArea(r.points);
  ctx.fillText(units() === 'ft' ? `${Math.round(area / (FT * FT))} sq ft` : `${area.toFixed(1)} m²`, sx, sy + 8);
}

function drawWall(w) {
  const L = wallLength(w);
  const ang = wallAngle(w);
  const ux = Math.cos(ang), uy = Math.sin(ang);
  const spans = openingSpans(w, layout.openings);
  const at = (d) => toScreen(w.x1 + ux * d, w.y1 + uy * d);
  const thick = Math.max(2, w.thickness * view.scale);
  const isSel = sel?.kind === 'wall' && sel.id === w.id;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = isSel ? '#ff3d7f' : '#2b2b36';
  ctx.lineWidth = thick;
  let cursor = 0;
  const segs = [];
  for (const s of spans) { if (s.a > cursor) segs.push([cursor, s.a]); cursor = Math.max(cursor, s.b); }
  if (L > cursor) segs.push([cursor, L]);
  ctx.beginPath();
  for (const [a, b] of segs) {
    // Extend ends by half thickness so corners close up.
    const ea = a === 0 ? -w.thickness / 2 : a, eb = b === L ? L + w.thickness / 2 : b;
    const [sx1, sy1] = at(ea), [sx2, sy2] = at(eb);
    ctx.moveTo(sx1, sy1); ctx.lineTo(sx2, sy2);
  }
  ctx.stroke();
  for (const s of spans) drawOpening(s.o, w, s.a, s.b, ux, uy);
  if (showLengths && (isSel || view.scale > 25)) {
    const [mx, my] = at(L / 2);
    const nx = -uy, ny = ux;
    const off = thick / 2 + 9;
    ctx.save();
    ctx.translate(mx + nx * off, my + ny * off);
    let a = ang;
    if (a > Math.PI / 2 || a < -Math.PI / 2) a += Math.PI;
    ctx.rotate(a);
    ctx.font = '10px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isSel ? '#ff3d7f' : 'rgba(40,40,60,0.55)';
    ctx.fillText(fmt(L), 0, 0);
    ctx.restore();
  }
}

function drawOpening(o, w, a, b, ux, uy) {
  const isSel = sel?.kind === 'opening' && sel.id === o.id;
  const p1 = toScreen(w.x1 + ux * a, w.y1 + uy * a);
  const p2 = toScreen(w.x1 + ux * b, w.y1 + uy * b);
  const thick = Math.max(2, w.thickness * view.scale);
  if (o.kind === 'window') {
    ctx.strokeStyle = isSel ? '#ff3d7f' : '#3aa7d8';
    ctx.lineWidth = Math.max(2, thick * 0.45);
    ctx.beginPath(); ctx.moveTo(...p1); ctx.lineTo(...p2); ctx.stroke();
    ctx.strokeStyle = '#2b2b36';
    ctx.lineWidth = 1;
    const nx = -uy * thick / 2, ny = ux * thick / 2;
    ctx.beginPath();
    ctx.moveTo(p1[0] + nx, p1[1] + ny); ctx.lineTo(p2[0] + nx, p2[1] + ny);
    ctx.moveTo(p1[0] - nx, p1[1] - ny); ctx.lineTo(p2[0] - nx, p2[1] - ny);
    ctx.stroke();
  } else {
    // Door swing arc.
    const r = (b - a) * view.scale;
    const base = Math.atan2(uy, ux);
    ctx.strokeStyle = isSel ? '#ff3d7f' : 'rgba(43,43,54,0.6)';
    ctx.lineWidth = isSel ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(...p1);
    ctx.lineTo(p1[0] + Math.cos(base + Math.PI / 2) * r, p1[1] + Math.sin(base + Math.PI / 2) * r);
    ctx.arc(p1[0], p1[1], r, base + Math.PI / 2, base, true);
    ctx.stroke();
    if (isSel) {
      ctx.strokeStyle = '#ff3d7f';
      ctx.lineWidth = thick;
      ctx.globalAlpha = 0.25;
      ctx.beginPath(); ctx.moveTo(...p1); ctx.lineTo(...p2); ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

function drawItem(it) {
  const corners = itemCorners(it);
  polyPath(corners);
  const cat = catalogEntry(it.type);
  ctx.fillStyle = hexA(it.color, cat.solid === false ? 0.45 : 0.85);
  ctx.fill();
  ctx.strokeStyle = 'rgba(30,30,40,0.6)';
  ctx.lineWidth = 1;
  ctx.stroke();
  const a = (it.rot * Math.PI) / 180;
  if (it.type === 'stairs') {
    // Tread lines across the run, and an arrow pointing uphill.
    const n = Math.max(2, Math.round(it.d / 0.28));
    const c = Math.cos(a), sn = Math.sin(a);
    const P = (lx, ly) => toScreen(it.x + lx * c - ly * sn, it.y + lx * sn + ly * c);
    ctx.strokeStyle = 'rgba(30,30,40,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 1; i < n; i++) { const ly = -it.d / 2 + (i * it.d) / n; ctx.moveTo(...P(-it.w / 2, ly)); ctx.lineTo(...P(it.w / 2, ly)); }
    ctx.stroke();
    ctx.strokeStyle = '#ff3d7f';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(...P(0, it.d * 0.35)); ctx.lineTo(...P(0, -it.d * 0.35));
    ctx.lineTo(...P(-it.w * 0.25, -it.d * 0.35 + it.w * 0.3)); ctx.moveTo(...P(0, -it.d * 0.35)); ctx.lineTo(...P(it.w * 0.25, -it.d * 0.35 + it.w * 0.3));
    ctx.stroke();
    return;
  }
  // Little tick on the item's "front" (local -y) edge so rotation is readable.
  const [fx, fy] = toScreen(it.x + Math.sin(a) * (it.d / 2) * 0.8, it.y - Math.cos(a) * (it.d / 2) * 0.8);
  ctx.fillStyle = 'rgba(30,30,40,0.5)';
  ctx.beginPath(); ctx.arc(fx, fy, 2, 0, Math.PI * 2); ctx.fill();
  const minSide = Math.min(it.w, it.d) * view.scale;
  if (minSide > 14 || Math.max(it.w, it.d) * view.scale > 50) {
    const [sx, sy] = toScreen(it.x, it.y);
    ctx.save();
    ctx.translate(sx, sy);
    let ta = a;
    if (it.w < it.d) ta += Math.PI / 2;
    ta = ((ta + Math.PI) % (2 * Math.PI)) - Math.PI;
    if (ta > Math.PI / 2 || ta < -Math.PI / 2) ta += Math.PI;
    ctx.rotate(ta);
    ctx.font = '600 10px "Inter", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = luminance(it.color) > 0.55 ? 'rgba(20,20,30,0.85)' : 'rgba(255,255,255,0.92)';
    ctx.fillText(it.label || cat.label, 0, 0);
    ctx.restore();
  }
}

function drawSpawn() {
  const s = layout.spawn;
  const [sx, sy] = toScreen(s.x, s.y);
  const a = (s.rot * Math.PI) / 180;
  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(a);
  const r = Math.max(9, 0.3 * view.scale);
  ctx.fillStyle = '#ff3d7f';
  ctx.beginPath(); ctx.moveTo(0, -r * 1.4); ctx.lineTo(r, r); ctx.lineTo(0, r * 0.5); ctx.lineTo(-r, r); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.font = '700 10px "Inter", system-ui, sans-serif';
  ctx.fillStyle = '#ff3d7f';
  ctx.textAlign = 'center';
  ctx.fillText('START', sx, sy + r * 1.4 + 10);
}

function drawHandle(x, y, color = '#ff3d7f') {
  const [sx, sy] = toScreen(x, y);
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(sx, sy, 5.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
}

function drawSelection() {
  const cur = findSel();
  if (!cur) return;
  if (sel.kind === 'item') {
    polyPath(itemCorners(cur));
    ctx.strokeStyle = '#ff3d7f';
    ctx.lineWidth = 2;
    ctx.stroke();
    const [hx, hy] = rotationHandle(cur);
    const [cx, cy] = toScreen(cur.x, cur.y);
    const [px, py] = toScreen(hx, hy);
    ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.lineWidth = 1; ctx.stroke();
    drawHandle(hx, hy);
  }
  if (sel.kind === 'wall') { drawHandle(cur.x1, cur.y1); drawHandle(cur.x2, cur.y2); }
  if (sel.kind === 'room') {
    polyPath(cur.points);
    ctx.strokeStyle = '#ff3d7f';
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [x, y] of cur.points) drawHandle(x, y);
  }
}

function drawDraft() {
  if (!hover) return;
  const [hx, hy] = hover;
  ctx.setLineDash([]);
  if (tool === 'wall') {
    const last = draft?.points?.at(-1);
    const p = snapPoint(hx, hy, { anchor: last, angleSnap: window.event?.shiftKey });
    drawHandle(p.x, p.y, '#2b8cff');
    if (last) {
      const [a1, a2] = toScreen(...last), [b1, b2] = toScreen(p.x, p.y);
      ctx.strokeStyle = 'rgba(43,140,255,0.8)';
      ctx.lineWidth = Math.max(2, DEFAULTS.wallThickness * view.scale);
      ctx.beginPath(); ctx.moveTo(a1, a2); ctx.lineTo(b1, b2); ctx.stroke();
      label(fmt(Math.hypot(p.x - last[0], p.y - last[1])), (a1 + b1) / 2, (a2 + b2) / 2 - 14);
    }
  }
  if (tool === 'rect' && draft?.type === 'rect') {
    const [x1, y1] = draft.a, [x2, y2] = draft.b;
    polyPath([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]);
    ctx.fillStyle = 'rgba(43,140,255,0.15)'; ctx.fill();
    ctx.strokeStyle = '#2b8cff'; ctx.lineWidth = 2; ctx.stroke();
    const [sx, sy] = toScreen((x1 + x2) / 2, (y1 + y2) / 2);
    label(`${fmt(Math.abs(x2 - x1))} × ${fmt(Math.abs(y2 - y1))}`, sx, sy);
  } else if (tool === 'rect' || tool === 'poly' || tool === 'spawn') {
    const p = snapPoint(hx, hy);
    drawHandle(p.x, p.y, '#2b8cff');
  }
  if (tool === 'poly' && draft?.type === 'poly') {
    const p = snapPoint(hx, hy);
    ctx.beginPath();
    draft.points.forEach(([x, y], i) => { const [sx, sy] = toScreen(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
    ctx.lineTo(...toScreen(p.x, p.y));
    ctx.strokeStyle = '#2b8cff'; ctx.lineWidth = 2; ctx.stroke();
    for (const [x, y] of draft.points) drawHandle(x, y, '#2b8cff');
  }
  if (tool === 'door' || tool === 'window') {
    const nw = nearestWall(hx, hy, 20);
    if (nw) {
      const width = tool === 'door' ? DEFAULTS.doorWidth : DEFAULTS.windowWidth;
      const ang = wallAngle(nw.wall), ux = Math.cos(ang), uy = Math.sin(ang);
      const a = toScreen(nw.x - ux * width / 2, nw.y - uy * width / 2), b = toScreen(nw.x + ux * width / 2, nw.y + uy * width / 2);
      ctx.strokeStyle = 'rgba(43,140,255,0.8)';
      ctx.lineWidth = Math.max(4, nw.wall.thickness * view.scale + 4);
      ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
    }
  }
  if (tool === 'place' && placeType) {
    const c = catalogEntry(placeType);
    const p = snapPoint(hx, hy);
    const ghost = { x: p.x, y: p.y, rot: placeRot, w: c.w, d: c.d };
    polyPath(itemCorners(ghost));
    ctx.fillStyle = hexA(c.color, 0.5); ctx.fill();
    ctx.strokeStyle = '#2b8cff'; ctx.lineWidth = 2; ctx.stroke();
  }
  if (tool === 'calibrate' && draft?.type === 'calibrate') {
    const a = toScreen(...draft.points[0]), b = toScreen(hx, hy);
    ctx.strokeStyle = '#ff8a00'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
}

function label(text, x, y) {
  ctx.font = '600 11px "Inter", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 10;
  ctx.fillStyle = 'rgba(20,20,30,0.85)';
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 9, w, 18, 4); ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

function hexA(hex, a) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const n = parseInt(full.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function luminance(hex) {
  const h = String(hex).replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  const n = parseInt(full.slice(0, 6), 16);
  return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
}

// ---------- status ----------

const HINTS = {
  select: 'Click to select · drag to move · Q/E rotate · Del removes · Ctrl+D duplicates · Space-drag or right-drag pans',
  wall: 'Click to start a wall, click again for each corner · Shift snaps angles · double-click or Esc to finish',
  rect: 'Drag out a rectangle to make a room' + ' (walls are added too when "Auto walls" is on)',
  poly: 'Click each corner of the room · click the first point or press Enter to close',
  door: 'Click on a wall to add a door · then drag it along the wall',
  window: 'Click on a wall to add a window · then drag it along the wall',
  place: 'Click to place · Q/E rotate before placing · hold Shift to place several',
  spawn: 'Click where the player starts',
  pan: 'Drag to pan',
  underlay: 'Drag the image to line it up with your walls',
  calibrate: 'Click two points on the image that you know the real distance between',
};

function updateStatus() {
  const parts = [];
  if (hover) parts.push(`x ${fmt(hover[0])}  y ${fmt(hover[1])}`);
  parts.push(`${layout.meta.levels[activeLevel] || 'Level ' + activeLevel}: ${layout.rooms.filter(onL).length} rooms · ${layout.walls.filter(onL).length} walls · ${layout.items.filter(onL).length} items`);
  if (statusEl.dataset.saved) parts.push(`saved ${statusEl.dataset.saved}`);
  statusEl.textContent = parts.join('   ·   ');
}

// ---------- toolbar ----------

function setTool(t) {
  tool = t;
  draft = null;
  if (t !== 'place') placeType = null;
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  document.querySelectorAll('[data-place]').forEach((b) => b.classList.toggle('active', t === 'place' && b.dataset.place === placeType));
  hintEl.textContent = HINTS[t] || '';
  render();
}

document.querySelectorAll('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

function syncToolbar() {
  const snapSel = document.getElementById('snap');
  snapSel.innerHTML = snapOptions().map((o, i) => `<option value="${i}">${o.label}</option>`).join('');
  snapSel.value = String(snapIndex);
  document.getElementById('autoWalls').checked = autoWalls;
  document.getElementById('showLengths').checked = showLengths;
  const lv = document.getElementById('level');
  activeLevel = Math.min(activeLevel, layout.meta.levels.length - 1);
  lv.innerHTML = layout.meta.levels.map((n, i) => `<option value="${i}">${esc(n)}</option>`).join('') + '<option value="add">+ Add a floor</option>';
  lv.value = String(activeLevel);
}
document.getElementById('level').addEventListener('change', (e) => {
  if (e.target.value === 'add') {
    checkpoint();
    layout.meta.levels.push(`Level ${layout.meta.levels.length}`);
    activeLevel = layout.meta.levels.length - 1;
    changed();
  } else activeLevel = Number(e.target.value);
  sel = null;
  draft = null;
  syncToolbar();
  refreshPanel();
  updateStatus();
  render();
});
document.getElementById('snap').addEventListener('change', (e) => { snapIndex = Number(e.target.value); });
document.getElementById('autoWalls').addEventListener('change', (e) => { autoWalls = e.target.checked; });
document.getElementById('showLengths').addEventListener('change', (e) => { showLengths = e.target.checked; render(); });

// Palette
const palette = document.getElementById('palette');
palette.innerHTML = CATEGORIES.map((cat) => `
  <details open><summary>${cat}</summary><div class="pal-grid">
  ${Object.entries(CATALOG).filter(([, c]) => c.cat === cat).map(([type, c]) =>
    `<button class="pal" data-place="${type}" title="${c.label}"><span class="sw" style="background:${c.color}"></span>${c.label}</button>`).join('')}
  </div></details>`).join('');
palette.querySelectorAll('[data-place]').forEach((b) => b.addEventListener('click', () => {
  setTool('place');
  placeType = b.dataset.place;
  placeRot = 0;
  b.classList.add('active');
}));

// File actions
function exportJson() {
  const blob = new Blob([JSON.stringify(layout, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const slug = (layout.meta.houseName || 'house').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'house';
  a.download = `${slug}-layout.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  flash('Exported ' + a.download);
}
document.getElementById('btnExport').addEventListener('click', exportJson);
document.getElementById('btnImport').addEventListener('click', () => document.getElementById('fileImport').click());
document.getElementById('fileImport').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try { setLayout(JSON.parse(await f.text())); flash('Imported ' + f.name); } catch (err) { flash('That file is not a valid layout'); }
});
document.getElementById('btnNew').addEventListener('click', () => {
  const keepMeta = { ...layout.meta };
  const fresh = emptyLayout();
  fresh.meta = { ...fresh.meta, ...keepMeta, houseName: 'New house' };
  setLayout(fresh, { fit: false });
  view.cx = 0; view.cy = 0; view.scale = 40;
  render();
  flash('Started a blank layout. Ctrl+Z brings the old one back.');
});
document.getElementById('btnSample').addEventListener('click', async () => {
  setLayout(await loadDefaultLayout());
  flash('Loaded the sample house. Ctrl+Z brings your layout back.');
});
document.getElementById('btnPlay').addEventListener('click', () => {
  saveLocal(layout);
  location.href = 'game.html';
});
document.getElementById('btnCopy').addEventListener('click', async () => {
  const text = JSON.stringify(layout, null, 1);
  try { await navigator.clipboard.writeText(text); flash('Layout JSON copied'); } catch { flash('Copy was blocked here. Use Export JSON instead.'); }
});
document.getElementById('btnUndo').addEventListener('click', undo);
document.getElementById('btnRedo').addEventListener('click', redo);
document.getElementById('btnFit').addEventListener('click', fitView);

// ---------- underlay ----------

function saveUnderlay() {
  try {
    localStorage.setItem(UNDERLAY_KEY, JSON.stringify({ ...underlay, img: undefined }));
  } catch {
    flash('Image too big to remember between visits, but it works for now');
  }
}
function loadUnderlay() {
  try {
    const s = JSON.parse(localStorage.getItem(UNDERLAY_KEY) || 'null');
    if (s?.src) setUnderlaySrc(s.src, s);
  } catch { /* ignore */ }
}
function setUnderlaySrc(src, opts = {}) {
  const img = new Image();
  img.onload = () => {
    Object.assign(underlay, { width: 15, x: 0, y: 0, opacity: 0.5, visible: true }, opts, { src, img });
    refreshPanel();
    render();
  };
  img.src = src;
}
async function downscale(file) {
  const url = URL.createObjectURL(file);
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const max = 2000;
  const k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  return c.toDataURL('image/jpeg', 0.85);
}
document.addEventListener('change', async (e) => {
  if (e.target.id !== 'fileUnderlay') return;
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const src = await downscale(f);
  const b = layoutBounds(layout);
  setUnderlaySrc(src, { x: layout.walls.length ? b.minX : view.cx - 7.5, y: layout.walls.length ? b.minY : view.cy - 5, width: layout.walls.length ? Math.max(5, b.maxX - b.minX) : 15 });
  setTimeout(saveUnderlay, 100);
  flash('Image loaded. Use "Calibrate scale" to size it.');
});

// ---------- properties panel ----------

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// Build a labelled input. `get`/`set` work in meters for kind 'len'.
function field(container, labelText, { kind = 'text', get, set, options, step, min, rows }) {
  const id = 'f_' + Math.random().toString(36).slice(2, 8);
  const u = units();
  let input;
  if (kind === 'select') {
    input = el(`<select id="${id}">${options.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('')}</select>`);
    input.value = get();
  } else if (kind === 'textarea') {
    input = el(`<textarea id="${id}" rows="${rows || 3}"></textarea>`);
    input.value = get();
  } else if (kind === 'color') {
    input = el(`<input id="${id}" type="color">`);
    input.value = get();
  } else {
    const isNum = kind === 'len' || kind === 'num';
    input = el(`<input id="${id}" type="${isNum ? 'number' : 'text'}" ${step ? `step="${step}"` : isNum ? 'step="any"' : ''} ${min != null ? `min="${min}"` : ''}>`);
    input.value = kind === 'len' ? toDisplay(get(), u) : get();
  }
  const suffix = kind === 'len' ? `<span class="unit">${u === 'ft' ? 'ft' : 'm'}</span>` : kind === 'deg' ? '<span class="unit">°</span>' : '';
  const row = el(`<label class="field" for="${id}"><span>${labelText}</span><span class="ctl"></span></label>`);
  row.querySelector('.ctl').append(input);
  if (suffix) row.querySelector('.ctl').insertAdjacentHTML('beforeend', suffix);
  const apply = () => {
    let v = input.value;
    if (kind === 'len') { v = fromDisplay(v, u); if (!Number.isFinite(v)) return; }
    if (kind === 'num' || kind === 'deg') { v = Number(v); if (!Number.isFinite(v)) return; }
    checkpoint();
    set(v);
    changed();
  };
  input.addEventListener(kind === 'text' || kind === 'textarea' ? 'change' : 'change', apply);
  if (kind === 'color') input.addEventListener('input', () => { set(input.value); render(); });
  container.append(row);
  return input;
}

function section(title) {
  const s = el(`<section class="psec"><h3>${esc(title)}</h3></section>`);
  panel.append(s);
  return s;
}

function buttons(container, defs) {
  const row = el('<div class="btnrow"></div>');
  for (const [text, fn, cls] of defs) {
    const b = el(`<button class="${cls || ''}">${esc(text)}</button>`);
    b.addEventListener('click', fn);
    row.append(b);
  }
  container.append(row);
}

function refreshPanel() {
  panel.innerHTML = '';
  const cur = findSel();
  if (!cur) return layoutPanel();
  if (sel.kind === 'item') itemPanel(cur);
  if (sel.kind === 'wall') wallPanel(cur);
  if (sel.kind === 'room') roomPanel(cur);
  if (sel.kind === 'opening') openingPanel(cur);
  if (sel.kind === 'spawn') spawnPanel(cur);
}

function itemPanel(it) {
  const cat = catalogEntry(it.type);
  const s = section(cat.label);
  field(s, 'Type', {
    kind: 'select', options: Object.entries(CATALOG).map(([v, c]) => ({ value: v, label: `${c.cat} · ${c.label}` })),
    get: () => it.type,
    set: (v) => { const c = catalogEntry(v); Object.assign(it, { type: v, w: c.w, d: c.d, h: c.h, color: c.color }); refreshPanel(); },
  });
  field(s, 'Label', { get: () => it.label, set: (v) => { it.label = v; } }).placeholder = cat.label;
  field(s, 'X', { kind: 'len', get: () => it.x, set: (v) => { it.x = v; } });
  field(s, 'Y', { kind: 'len', get: () => it.y, set: (v) => { it.y = v; } });
  field(s, 'Rotation', { kind: 'deg', get: () => it.rot, set: (v) => { it.rot = ((v % 360) + 360) % 360; } });
  field(s, 'Width', { kind: 'len', get: () => it.w, set: (v) => { it.w = Math.max(0.05, v); } });
  field(s, 'Depth', { kind: 'len', get: () => it.d, set: (v) => { it.d = Math.max(0.05, v); } });
  field(s, 'Height', { kind: 'len', get: () => it.h, set: (v) => { it.h = Math.max(0.01, v); } });
  field(s, 'Color', { kind: 'color', get: () => it.color, set: (v) => { it.color = v; } });

  const g = section('In the game');
  const defaultAct = cat.action ? `Default (${ACTIONS[cat.action]?.prompt || cat.action})` : 'Default (nothing)';
  field(g, 'Press E to', {
    kind: 'select',
    options: [{ value: '', label: defaultAct }, { value: 'none', label: 'Nothing' },
      ...Object.entries(ACTIONS).filter(([k]) => k !== 'note').map(([k, a]) => ({ value: k, label: `${a.prompt}` })),
      { value: 'note', label: 'Just show my note' }],
    get: () => it.action || '',
    set: (v) => { it.action = v; },
  });
  const note = field(g, 'Note / inside joke', { kind: 'textarea', get: () => it.note, set: (v) => { it.note = v; } });
  note.placeholder = 'Shown when the player interacts. e.g. "Bought this at 2 AM after a podcast."';
  buttons(panel, [['Rotate 90°', () => rotateSelection(90)], ['Duplicate', duplicateSelection], ['Delete', deleteSelection, 'danger']]);
  if (it.type === 'stairs') panel.append(el('<p class="tip">Stairs go up one floor in the direction of the pink arrow. Put the top end inside a room on the floor above so you can step off.</p>'));
}

function wallPanel(w) {
  const s = section('Wall');
  field(s, 'Length', {
    kind: 'len', get: () => wallLength(w),
    set: (v) => { if (v <= 0.05) return; const a = wallAngle(w); w.x2 = w.x1 + Math.cos(a) * v; w.y2 = w.y1 + Math.sin(a) * v; },
  });
  field(s, 'Thickness', { kind: 'len', get: () => w.thickness, set: (v) => { w.thickness = Math.max(0.02, v); } });
  field(s, 'Height', { kind: 'len', get: () => w.height, set: (v) => { w.height = Math.max(0.1, v); } });
  field(s, 'Color', { kind: 'color', get: () => w.color, set: (v) => { w.color = v; } });
  const ops = layout.openings.filter((o) => o.wallId === w.id);
  if (ops.length) {
    const o = section('Openings');
    for (const op of ops) {
      const b = el(`<button class="linkish">${op.kind === 'door' ? 'Door' : 'Window'} · ${fmt(op.width)} wide</button>`);
      b.addEventListener('click', () => { sel = { kind: 'opening', id: op.id }; refreshPanel(); render(); });
      o.append(b);
    }
  }
  buttons(panel, [['Split in two', () => splitWall(w)], ['Duplicate', duplicateSelection], ['Delete', deleteSelection, 'danger']]);
  panel.append(el('<p class="tip">Drag the round handles to move corners. Corners shared with other walls move together. Hold Shift for 45° angles, Alt to skip snapping.</p>'));
}

function roomPanel(r) {
  const s = section('Room');
  field(s, 'Name', { get: () => r.name, set: (v) => { r.name = v; } });
  field(s, 'Floor', { kind: 'select', options: Object.entries(FLOORS).map(([v, f]) => ({ value: v, label: f.label })), get: () => r.floor, set: (v) => { r.floor = v; } });
  const area = polygonArea(r.points);
  s.append(el(`<p class="meta">${units() === 'ft' ? `${Math.round(area / (FT * FT))} sq ft` : `${area.toFixed(1)} m²`} · ${r.points.length} corners</p>`));
  buttons(panel, [
    ['Add walls around it', () => {
      checkpoint();
      r.points.forEach((a, i) => { const b = r.points[(i + 1) % r.points.length]; addWall(a[0], a[1], b[0], b[1]); });
      changed({ panel: true });
    }],
    ['Duplicate', duplicateSelection], ['Delete', deleteSelection, 'danger'],
  ]);
  panel.append(el('<p class="tip">A room is the floor and its name. Walls are separate, so you can have open-plan rooms or outdoor areas (patio, yard) with no walls.</p>'));
}

function openingPanel(o) {
  const w = byId(layout.walls, o.wallId);
  const L = wallLength(w);
  const s = section(o.kind === 'door' ? 'Door' : 'Window');
  field(s, 'Type', { kind: 'select', options: [{ value: 'door', label: 'Door / opening' }, { value: 'window', label: 'Window' }], get: () => o.kind,
    set: (v) => { o.kind = v; if (v === 'window') { o.sill = DEFAULTS.windowSill; o.height = DEFAULTS.windowHeight; } else { o.sill = 0; o.height = DEFAULTS.doorHeight; } refreshPanel(); } });
  field(s, 'Width', { kind: 'len', get: () => o.width, set: (v) => { o.width = Math.max(0.1, Math.min(L, v)); } });
  field(s, 'Height', { kind: 'len', get: () => o.height, set: (v) => { o.height = Math.max(0.1, v); } });
  if (o.kind === 'window') field(s, 'Sill height', { kind: 'len', get: () => o.sill, set: (v) => { o.sill = Math.max(0, v); } });
  field(s, 'From wall start', { kind: 'len', get: () => o.t * L - o.width / 2, set: (v) => { o.t = Math.max(0, Math.min(1, (v + o.width / 2) / L)); } });
  buttons(panel, [['Select wall', () => { sel = { kind: 'wall', id: w.id }; refreshPanel(); render(); }], ['Delete', deleteSelection, 'danger']]);
  panel.append(el('<p class="tip">Drag a door or window along its wall to move it. A wide door with no swing is fine for open archways.</p>'));
}

function spawnPanel(sp) {
  const s = section('Player start');
  field(s, 'X', { kind: 'len', get: () => sp.x, set: (v) => { sp.x = v; } });
  field(s, 'Y', { kind: 'len', get: () => sp.y, set: (v) => { sp.y = v; } });
  field(s, 'Facing', { kind: 'deg', get: () => sp.rot, set: (v) => { sp.rot = ((v % 360) + 360) % 360; } });
  panel.append(el('<p class="tip">Q/E turns the start direction. 0° faces up the screen.</p>'));
}

function applyCalibration(real) {
  const { a, measured } = pendingCalib;
  pendingCalib = null;
  if (!(real > 0)) { flash('Calibration cancelled'); refreshPanel(); return; }
  const k = real / measured;
  // Scale about the first clicked point so it stays put.
  underlay.x = a[0] + (underlay.x - a[0]) * k;
  underlay.y = a[1] + (underlay.y - a[1]) * k;
  underlay.width *= k;
  saveUnderlay();
  flash('Image scaled to match');
  refreshPanel();
  render();
}

function layoutPanel() {
  if (pendingCalib) {
    const c = section('Calibrate the image');
    c.append(el(`<p class="tip">How long is the line you just drew, in real life?</p>`));
    const row = el(`<form class="calib"><input id="calibLen" type="number" step="any" min="0" placeholder="e.g. 12"><span class="unit">${units() === 'ft' ? 'ft' : 'm'}</span><button type="submit">Apply</button><button type="button" id="calibCancel">Cancel</button></form>`);
    row.addEventListener('submit', (e) => { e.preventDefault(); applyCalibration(fromDisplay(row.querySelector('input').value, units())); });
    row.querySelector('#calibCancel').addEventListener('click', () => { pendingCalib = null; refreshPanel(); });
    c.append(row);
  }
  const s = section('House');
  field(s, 'House name', { get: () => layout.meta.houseName, set: (v) => { layout.meta.houseName = v; } });
  field(s, 'Hero name', { get: () => layout.meta.hero, set: (v) => { layout.meta.hero = v; } });
  field(s, 'This floor\'s name', { get: () => layout.meta.levels[activeLevel], set: (v) => { layout.meta.levels[activeLevel] = v; syncToolbar(); } });
  field(s, 'Floor-to-floor height', { kind: 'len', get: () => layout.meta.levelHeight, set: (v) => { if (v > 1) layout.meta.levelHeight = v; } });
  field(s, 'Units', { kind: 'select', options: [{ value: 'ft', label: 'Feet & inches' }, { value: 'm', label: 'Meters' }], get: () => units(),
    set: (v) => { layout.meta.units = v; syncToolbar(); refreshPanel(); } });

  const u = section('Trace a floor plan or photo');
  u.append(el('<p class="tip">Load a listing floor plan, a sketch, or an overhead photo, then trace over it with walls.</p>'));
  const fileBtn = el('<label class="filebtn">Load image…<input type="file" id="fileUnderlay" accept="image/*" hidden></label>');
  u.append(fileBtn);
  if (underlay.img) {
    field(u, 'Opacity', { kind: 'num', step: 0.05, min: 0, get: () => underlay.opacity, set: (v) => { underlay.opacity = Math.max(0, Math.min(1, v)); saveUnderlay(); } });
    field(u, 'Image width', { kind: 'len', get: () => underlay.width, set: (v) => { if (v > 0) underlay.width = v; saveUnderlay(); } });
    const vis = field(u, 'Show image', { kind: 'select', options: [{ value: '1', label: 'Shown' }, { value: '0', label: 'Hidden' }], get: () => (underlay.visible ? '1' : '0'), set: (v) => { underlay.visible = v === '1'; saveUnderlay(); } });
    vis.dataset.k = 'vis';
    buttons(u, [
      ['Calibrate scale', () => { setTool('calibrate'); flash('Click two points with a known distance'); }],
      ['Move image', () => setTool('underlay')],
      ['Remove', () => { underlay.img = null; underlay.src = ''; try { localStorage.removeItem(UNDERLAY_KEY); } catch {} refreshPanel(); render(); }, 'danger'],
    ]);
  }

  const k = section('Shortcuts');
  k.append(el(`<div class="keys">
    <span><kbd>V</kbd> select</span><span><kbd>W</kbd> walls</span><span><kbd>B</kbd> box room</span>
    <span><kbd>P</kbd> polygon room</span><span><kbd>D</kbd> door</span><span><kbd>N</kbd> window</span>
    <span><kbd>S</kbd> player start</span><span><kbd>Q</kbd>/<kbd>E</kbd> rotate</span><span><kbd>F</kbd> fit view</span>
    <span><kbd>Ctrl Z</kbd> undo</span><span><kbd>Ctrl D</kbd> duplicate</span><span><kbd>Del</kbd> delete</span>
  </div>`));
}

// ---------- boot ----------

new ResizeObserver(resize).observe(canvas);

(async function boot() {
  const saved = loadLocal();
  layout = saved || (await loadDefaultLayout().catch(() => emptyLayout()));
  syncToolbar();
  resize();
  fitView();
  setTool('select');
  refreshPanel();
  updateStatus();
  loadUnderlay();
  if (!saved) flash('Loaded the sample house. Edit it or start fresh with New.');
  // Expose for debugging and tests.
  window.__editor = { get layout() { return layout; }, setLayout, render, view };
})();
