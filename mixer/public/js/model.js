// Project model: clips, timeline items, undo/redo, autosave, and time mapping.

import { LOOK_BY_ID } from './shaders/looks.js';
import { TRANSITION_BY_ID } from './shaders/transitions.js';
import { rebuild, markCustom } from './automix.js';

export const LANES = [
  { id: 'LOOK', kind: 'look', label: 'LOOK', h: 30 },
  { id: 'V2', kind: 'video', label: 'V2', h: 46 },
  { id: 'V1', kind: 'video', label: 'V1', h: 56 },
  { id: 'A1', kind: 'audio', label: 'A1', h: 50 },
  { id: 'A2', kind: 'audio', label: 'A2', h: 50 },
];
export const LANE_BY_ID = Object.fromEntries(LANES.map((l) => [l.id, l]));

export const CLIP_COLORS = ['#d9755b', '#c9a227', '#7fae5a', '#3fa39b', '#4f86c6', '#8a6bc9', '#c065a8', '#b0b0a0', '#e0915a', '#5ab0d9'];
export const BLEND_MODES = ['normal', 'screen', 'add', 'multiply', 'difference', 'overlay', 'lighten', 'darken', 'luma key', 'hue', 'exclusion'];

let seq = Date.now() % 1e6;
export const uid = (p = 'x') => `${p}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 5)}`;

export function defaultParams(def) {
  const o = {};
  for (const [k, p] of Object.entries(def.params || {})) o[k] = p.def;
  return o;
}
export function makeLook(type = 'chroma_drift') {
  return { type, params: defaultParams(LOOK_BY_ID[type]), on: true };
}
// Looks the randomizer may pick, and how far from the defaults it may push each parameter.
const RANDOM_LOOKS = ['chroma_drift', 'gradient_map', 'aerochrome', 'sabattier', 'lab_negative', 'thinfilm', 'screenprint', 'contour',
  'edge_glow', 'smear', 'liquid', 'lens', 'halftone', 'trails', 'rgb_delay', 'mirror'];
export function randomLook(avoid) {
  let type;
  do { type = RANDOM_LOOKS[Math.floor(Math.random() * RANDOM_LOOKS.length)]; } while (type === avoid);
  const def = LOOK_BY_ID[type];
  const look = makeLook(type);
  for (const [k, p] of Object.entries(def.params || {})) {
    if (k === 'palette') look.params[k] = Math.floor(Math.random() * (p.max + 1));
    else if (k === 'folds') look.params[k] = 1 + Math.floor(Math.random() * 3);
    else if (p.int) continue;
    else look.params[k] = Math.min(p.max, Math.max(p.min, p.def + (Math.random() - 0.5) * 0.4 * (p.max - p.min)));
  }
  if (type === 'gradient_map') look.params.mix = 0.55 + Math.random() * 0.45;
  // Keep the effects' own motion slow: a dreamy creep, not an animation.
  calmLook(look);
  look.drift = 0.6;
  return look;
}

export function calmLook(look) {
  const calm = { speed: 0, cycle: 0, rotate: 0, flow: 0.05, react: 0, flicker: 0.08, weave: 0.1, wobble: 0.1, hueStep: 0.006 };
  for (const [k, v] of Object.entries(calm)) if (k in look.params) look.params[k] = look.type === 'liquid' && k === 'speed' ? 0.05 : look.type === 'contour' && k === 'speed' ? 0.03 : v;
  return look;
}

// Drift: a look's values glide once, slowly, from one setting to another across the length
// of the clip it sits on (u = 0 at the clip's start, 1 at its end). `drift` 0..1 is how far
// apart the two ends are, as a share of each slider's range. Whole-number params and
// anything that sets a speed stay put (changing a speed mid-clip makes the motion lurch).
const NO_DRIFT = new Set(['speed', 'cycle', 'rotate', 'rate', 'flow', 'react', 'hueStep']);
function unit(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return ((h >>> 0) % 100000) / 100000; }
export function driftedParams(def, look, u, seed = 0) {
  const amt = look.drift || 0;
  if (!amt || def.fixed) return look.params; // grading looks hold still
  u = Math.min(1, Math.max(0, u || 0));
  const e = u * u * u * (u * (u * 6 - 15) + 10); // smootherstep: eases in and out
  const out = {};
  for (const [k, p] of Object.entries(def.params || {})) {
    const base = look.params[k] !== undefined ? look.params[k] : p.def;
    if (p.int || NO_DRIFT.has(k)) { out[k] = base; continue; }
    const key = `${k}:${look.type}:${Math.round(seed * 1000)}`;
    const a = unit(key) * 2 - 1;
    const b = a - Math.sign(a || 1) * (0.9 + 0.7 * unit(key + 'b'));
    out[k] = Math.min(p.max, Math.max(p.min, base + (a + (b - a) * e) * amt * 0.22 * (p.max - p.min)));
  }
  return out;
}
export const DRIFT_SPEC = { min: 0, max: 1, def: 0 };

export function makeTrans(type = 'block_resolve') {
  return { type, params: defaultParams(TRANSITION_BY_ID[type]), beatLock: false };
}

export function newProject(name = 'untitled') {
  return {
    version: 1, name, width: 1280, height: 720, fps: 30,
    clips: [], items: [],
    set: { bases: [] },
    view: 'set',
    settings: { snap: true, linkAudio: true, autoFx: true, defaultTrans: 'block_resolve', defaultMorph: 'luma_key' },
  };
}

export const itemEnd = (it) => it.start + it.dur;

// ---------- time mapping ----------
// Where in the source a timeline item is at time t. Returns
//   { s: source seconds, back: playing backwards?, local }
export function sourceAt(item, clip, t) {
  const len = Math.max(1 / 60, clip.out - clip.in);
  const speed = clip.speed || 1;
  const local = (t - item.start) * speed + (item.offset || 0);
  let l, back = !!clip.reverse;
  const mode = clip.mode || 'loop';
  if (mode === 'once') {
    l = Math.min(Math.max(local, 0), len - 1 / 60);
  } else if (mode === 'pingpong') {
    const m = ((local % (2 * len)) + 2 * len) % (2 * len);
    if (m < len) l = m; else { l = 2 * len - m; back = !back; }
  } else {
    l = ((local % len) + len) % len;
  }
  return { s: clip.reverse ? clip.out - l : clip.in + l, back, local };
}

// Source beats mapped into timeline seconds for an item (all repetitions within the item).
export function itemBeats(item, clip, beats, extendTo) {
  if (!beats || !beats.length || !clip) return [];
  const out = [];
  const len = clip.out - clip.in;
  if (len <= 0) return out;
  const speed = clip.speed || 1;
  const off = item.offset || 0;
  const end = extendTo != null ? extendTo : item.start + item.dur;
  const lo = lowerBound(beats, clip.in), hi = lowerBound(beats, clip.out);
  const inClip = beats.slice(lo, hi);
  if (!inClip.length) return out;
  const mode = clip.mode || 'loop';
  const fwd = inClip.map((b) => b - clip.in);
  const rev = inClip.map((b) => clip.out - b).reverse();
  const first = clip.reverse ? rev : fwd, second = clip.reverse ? fwd : rev;
  const push = (local) => {
    const t = item.start + (local - off) / speed;
    if (t >= item.start - 1e-6 && t <= end + 1e-6) out.push(t);
  };
  if (mode === 'once') { first.forEach(push); return out; }
  const period = mode === 'pingpong' ? 2 * len : len;
  const kStart = Math.floor(off / period), kEnd = Math.ceil(((end - item.start) * speed + off) / period);
  for (let k = kStart; k <= kEnd && out.length < 20000; k++) {
    for (const l of first) push(k * period + l);
    if (mode === 'pingpong') for (const l of second) push(k * period + len + l);
  }
  return out;
}

export function lowerBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < x) lo = m + 1; else hi = m; }
  return lo;
}

// ---------- store ----------
export class Store extends EventTarget {
  constructor() {
    super();
    this.project = newProject();
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.saveTimer = null;
    this.media = new Map(); // sourceId -> media json from server
    this.analysis = new Map(); // sourceId -> analysis
    this.beatCache = new Map();
  }
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
  get p() { return this.project; }

  clip(id) { return this.project.clips.find((c) => c.id === id); }
  item(id) { return this.project.items.find((i) => i.id === id); }
  source(id) { return this.media.get(id); }

  // Wrap a mutation so it is undoable. fn receives the project.
  change(label, fn) {
    const before = JSON.stringify(this.project);
    const r = fn(this.project);
    this.automix(before, label);
    const after = JSON.stringify(this.project);
    if (after !== before) {
      this.undoStack.push(before);
      if (this.undoStack.length > 300) this.undoStack.shift();
      this.redoStack = [];
      this.changed(label);
    }
    return r;
  }
  // For drags: take a snapshot at the start, commit at the end.
  snapshot() { return JSON.stringify(this.project); }
  // Keep the generated part of the timeline in step with the set. Edits made by hand to
  // generated items mark that base as hand-tuned so later rebuilds leave it alone.
  automix(before, label) {
    const set = this.project.set;
    if (!set || !set.bases || !set.bases.length) {
      if (set && this.project.items.some((i) => i.baseId) && label === 'set') this.project.items = this.project.items.filter((i) => !i.baseId);
      return;
    }
    if (label !== 'set' && before) markCustom(this.project, JSON.parse(before).items || []);
    rebuild(this.project, (sourceId) => { const an = this.analysis.get(sourceId); return an ? an.beats : null; });
  }
  commit(before, label) {
    if (JSON.stringify(this.project) !== before) {
      this.automix(before, label);
      this.undoStack.push(before); this.redoStack = []; this.changed(label);
    }
  }
  changed(label) {
    this.beatCache.clear();
    this.dirty = true;
    this.emit('change', { label });
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 1200);
  }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(this.undoStack.pop());
    this.changed('undo');
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(JSON.stringify(this.project));
    this.project = JSON.parse(this.redoStack.pop());
    this.changed('redo');
  }

  async save() {
    if (!this.dirty) return;
    this.dirty = false;
    try {
      await fetch(`/api/projects/${encodeURIComponent(this.project.name)}`, { method: 'PUT', body: JSON.stringify(this.project, null, 1) });
      this.emit('saved');
    } catch (e) { this.dirty = true; console.warn('save failed', e); }
  }
  async load(name) {
    const r = await fetch(`/api/projects/${encodeURIComponent(name)}`);
    if (!r.ok) return false;
    const p = JSON.parse(await r.text());
    this.project = { ...newProject(name), view: 'timeline', ...p, settings: { ...newProject().settings, ...(p.settings || {}) } };
    if (!this.project.set || !Array.isArray(this.project.set.bases)) this.project.set = { bases: [] };
    // Effects rolled by the first version of the randomizer animated too fast: calm them once.
    const fix = (l) => { if (l && l.driftRate !== undefined) { delete l.driftRate; calmLook(l); l.drift = 0.6; } };
    for (const b of this.project.set.bases) { (b.fx || []).forEach(fix); for (const v of b.visuals || []) (v.fx || []).forEach(fix); }
    for (const it of this.project.items) { (it.fx || []).forEach(fix); fix(it.look); }
    this.undoStack = []; this.redoStack = [];
    this.beatCache.clear();
    try { localStorage.setItem('mixer.project', name); } catch {}
    this.emit('change', { label: 'load' });
    return true;
  }

  // Timeline-time beats for an audio-bearing item (cached until the next change).
  beatsFor(item, extendTo) {
    const key = item.id + ':' + (extendTo != null ? extendTo.toFixed(2) : '');
    if (this.beatCache.has(key)) return this.beatCache.get(key);
    const clip = this.clip(item.clipId);
    const an = clip && this.analysis.get(clip.sourceId);
    const b = an ? itemBeats(item, clip, an.beats, extendTo) : [];
    this.beatCache.set(key, b);
    return b;
  }
  // All beats on audio lanes, sorted (used for snapping and the beat uniform).
  allAudioBeats() {
    if (this.beatCache.has('*')) return this.beatCache.get('*');
    const all = [];
    for (const it of this.project.items) if (LANE_BY_ID[it.lane].kind === 'audio') all.push(...this.beatsFor(it));
    all.sort((a, b) => a - b);
    this.beatCache.set('*', all);
    return all;
  }

  duration() {
    let d = 0;
    for (const it of this.project.items) d = Math.max(d, itemEnd(it));
    return d;
  }

  // ---------- ops ----------
  addClip(sourceId, tin, tout, name) {
    const src = this.source(sourceId);
    return this.change('add clip', (p) => {
      const n = p.clips.filter((c) => c.sourceId === sourceId).length + 1;
      const clip = {
        id: uid('c'), sourceId, name: name || `${src ? src.name.slice(0, 28) : 'clip'} #${n}`,
        in: tin, out: tout, color: CLIP_COLORS[p.clips.length % CLIP_COLORS.length],
        speed: 1, mode: 'loop', reverse: false, keepPitch: false, hasVideo: !!(src && src.video), hasAudio: !!(src && src.audio),
      };
      p.clips.push(clip);
      return clip;
    });
  }

  // Place a clip on the timeline. Video lanes also get a linked audio item when linkAudio is on.
  placeClip(clipId, lane, start, opts = {}) {
    const clip = this.clip(clipId);
    if (!clip) return [];
    const kind = LANE_BY_ID[lane].kind;
    const len = (clip.out - clip.in) / (clip.speed || 1);
    return this.change('place clip', (p) => {
      const link = uid('l');
      const made = [];
      const base = { clipId, start: Math.max(0, start), dur: opts.dur || len, offset: 0, fadeIn: 0, fadeOut: 0 };
      if (kind === 'video' && clip.hasVideo !== false) {
        const it = { id: uid('i'), lane, ...base, fx: p.settings.autoFx ? [randomLook()] : [], blend: 'normal', opacity: 1, trans: makeTrans(p.settings.defaultTrans) };
        made.push(it);
        if (p.settings.linkAudio && clip.hasAudio !== false && !opts.noAudio) {
          const alane = lane === 'V2' ? 'A2' : 'A1';
          made.push({ id: uid('i'), lane: alane, ...base, gain: 1, xfade: 'equal', link });
          it.link = link;
        }
      } else if (kind === 'audio') {
        made.push({ id: uid('i'), lane, ...base, gain: 1, xfade: 'equal' });
      }
      p.items.push(...made);
      return made;
    });
  }

  placeLook(type, start, dur = 16) {
    return this.change('place look', (p) => {
      const it = { id: uid('i'), lane: 'LOOK', start: Math.max(0, start), dur, look: makeLook(type), trans: makeTrans(p.settings.defaultMorph) };
      p.items.push(it);
      return it;
    });
  }

  deleteItems(ids) {
    const set = new Set(ids);
    this.change('delete', (p) => { p.items = p.items.filter((i) => !set.has(i.id)); });
  }

  splitAt(t, ids) {
    return this.change('split', (p) => {
      const targets = p.items.filter((i) => (!ids || ids.includes(i.id)) && i.start < t - 1e-3 && itemEnd(i) > t + 1e-3);
      const relink = new Map();
      for (const it of targets) {
        const clip = this.clip(it.clipId);
        const speed = clip ? clip.speed || 1 : 1;
        const right = JSON.parse(JSON.stringify(it));
        right.id = uid('i');
        right.start = t;
        right.dur = itemEnd(it) - t;
        right.offset = (it.offset || 0) + (t - it.start) * speed;
        right.fadeIn = 0;
        if (right.trans) right.trans = makeTrans('cut');
        if (it.link) { if (!relink.has(it.link)) relink.set(it.link, uid('l')); right.link = relink.get(it.link); }
        it.dur = t - it.start;
        it.fadeOut = 0;
        p.items.push(right);
      }
      return targets.length;
    });
  }
}
