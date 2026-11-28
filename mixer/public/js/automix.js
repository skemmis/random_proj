// Auto-mix: turns the simple "set" (base clips, each with stacked visuals) into timeline items.
//
//   set = { bases: [{ id, clipId, visuals: [{ id, clipId }], seed, share, custom }] }
//
// Each base plays its full audio on A1. Its picture (if it has one) and its visuals are cut
// together on V1, with transitions chosen from the segment lengths. Consecutive bases
// crossfade. Everything generated carries `baseId`, and ids are stable across rebuilds so
// playback and selection are not disturbed. Bases marked `custom` (hand-edited in the
// timeline) keep their items and are only shifted in time.

import { lowerBound } from './model.js';
import { TRANSITION_BY_ID } from './shaders/transitions.js';

// Transition pools by overlap length. Short overlaps want something percussive,
// long ones something that has time to develop.
const POOLS = {
  short: ['glitch_slip', 'stutter', 'whip', 'channel_stagger', 'block_resolve', 'tracking', 'band_swap'],
  medium: ['block_resolve', 'luma_key', 'ink', 'datamosh', 'tile_cascade', 'dot_screen', 'band_swap', 'channel_stagger', 'ripple', 'burn'],
  long: ['luma_key', 'melt', 'ink', 'contour_reveal', 'datamosh', 'crossfade', 'block_resolve', 'dot_screen'],
};
const BEAT_LOCKED = new Set(['stutter', 'block_resolve', 'band_swap']);

function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function rand(key) { let h = hash(key); h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; return (h >>> 0) / 4294967296; }

function defaults(type) {
  const o = {}; const def = TRANSITION_BY_ID[type];
  for (const [k, p] of Object.entries(def.params || {})) o[k] = p.def;
  return o;
}

export function pickTransition(seconds, key, avoid) {
  const pool = seconds < 1.2 ? POOLS.short : seconds < 4 ? POOLS.medium : POOLS.long;
  let i = Math.floor(rand(key) * pool.length);
  if (pool[i] === avoid) i = (i + 1) % pool.length;
  const type = pool[i];
  return { type, params: defaults(type), beatLock: BEAT_LOCKED.has(type) && seconds >= 1 };
}

const clipDur = (c) => Math.max(0.1, (c.out - c.in) / (c.speed || 1));

// Beats of a base clip in seconds from the start of the base (one pass, respecting speed/reverse).
function baseBeats(clip, beats) {
  if (!beats || !beats.length) return [];
  const lo = lowerBound(beats, clip.in), hi = lowerBound(beats, clip.out);
  const sp = clip.speed || 1;
  const out = [];
  for (let i = lo; i < hi; i++) out.push(clip.reverse ? (clip.out - beats[i]) / sp : (beats[i] - clip.in) / sp);
  return out.sort((a, b) => a - b);
}
function period(beats) {
  if (beats.length < 3) return 0;
  const iv = []; for (let i = 1; i < beats.length; i++) iv.push(beats[i] - beats[i - 1]);
  iv.sort((a, b) => a - b);
  return iv[iv.length >> 1];
}
function snapTo(beats, t, tol) {
  if (!beats.length) return t;
  const i = lowerBound(beats, t);
  let best = t, bd = tol;
  for (const k of [i - 1, i]) if (k >= 0 && k < beats.length && Math.abs(beats[k] - t) < bd) { bd = Math.abs(beats[k] - t); best = beats[k]; }
  return best;
}
// A transition length that suits two neighbours: about a quarter of the shorter one,
// rounded to a musical number of beats when the tempo is known.
function transLen(a, b, per) {
  let t = Math.min(6, Math.max(0.4, 0.28 * Math.min(a, b)));
  if (per > 0) {
    let n = 1; for (const k of [1, 2, 4, 8, 16]) if (k * per <= t * 1.3) n = k;
    t = n * per;
  }
  return Math.min(t, 0.45 * Math.min(a, b));
}

// Plan one base: returns { dur, segments: [{ clipId, start, dur, offset, isBase }], cuts } in base-local time.
export function planBase(base, clipOf, beatsOf) {
  const clip = clipOf(base.clipId);
  if (!clip) return null;
  const D = clipDur(clip);
  const beats = baseBeats(clip, beatsOf(clip.sourceId));
  const per = period(beats);
  const visuals = (base.visuals || []).map((v) => ({ v, clip: clipOf(v.clipId) })).filter((x) => x.clip && x.clip.hasVideo !== false);
  const hasVid = clip.hasVideo !== false;
  const segs = []; // nominal, back to back
  if (!visuals.length) {
    if (hasVid) segs.push({ clipId: clip.id, len: D, isBase: true });
  } else if (hasVid) {
    const share = Math.min(0.9, Math.max(0.1, base.share ?? 0.6));
    const n = visuals.length;
    const want = visuals.map((x) => clipDur(x.clip));
    const sum = want.reduce((a, b) => a + b, 0);
    const scale = Math.min(1, (D * share) / sum);
    const minSeg = Math.min(4, D / (2 * n + 1));
    let lens = want.map((w) => Math.max(minSeg, w * scale));
    const tot = lens.reduce((a, b) => a + b, 0);
    if (tot > D * 0.92) lens = lens.map((l) => l * (D * 0.92) / tot);
    const gap = (D - lens.reduce((a, b) => a + b, 0)) / (n + 1);
    visuals.forEach((x, i) => { segs.push({ clipId: clip.id, len: gap, isBase: true }); segs.push({ clipId: x.clip.id, len: lens[i], vid: x.v.id, fx: x.v.fx }); });
    segs.push({ clipId: clip.id, len: gap, isBase: true });
  } else {
    // No picture on the base: the visuals carry it, cycling until the base is covered.
    const want = visuals.map((x) => { const d = clipDur(x.clip); return d < 8 ? d * Math.ceil(8 / d) : d; });
    let t = 0, i = 0;
    while (t < D - 0.01 && segs.length < 400) { const l = want[i % want.length]; segs.push({ clipId: visuals[i % visuals.length].clip.id, len: l, vid: visuals[i % visuals.length].v.id + ':' + Math.floor(i / visuals.length), fx: visuals[i % visuals.length].v.fx }); t += l; i++; }
    const last = segs[segs.length - 1];
    const over = t - D;
    if (last.len - over < Math.min(3, last.len * 0.4) && segs.length > 1) { segs.pop(); const k = D / (t - last.len); segs.forEach((s) => { s.len *= k; }); }
    else last.len -= over;
  }
  // Cut points, snapped to the base's beats, then transitions centred on each cut.
  const cuts = [0]; let acc = 0;
  for (let i = 0; i < segs.length - 1; i++) { acc += segs[i].len; cuts.push(snapTo(beats, acc, per ? per * 0.6 : 0)); }
  cuts.push(D);
  const out = []; const trans = [];
  let prevType = null;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    const nomA = cuts[i], nomB = cuts[i + 1];
    const tIn = i > 0 ? trans[i - 1].len : 0;
    let tOut = 0;
    if (i < segs.length - 1) {
      const len = transLen(nomB - nomA, cuts[i + 2] - nomB, per);
      const key = `${base.seed || 0}:${base.id}:${i}`;
      const tr = pickTransition(len, key, prevType); prevType = tr.type;
      trans.push({ len, tr, at: nomB });
      tOut = len;
    }
    const start = Math.max(0, nomA - tIn / 2), end = Math.min(D, nomB + tOut / 2);
    out.push({ fx: s.isBase ? base.fx : s.fx, clipId: s.clipId, isBase: !!s.isBase, key: s.isBase ? 'b' + i : 'v' + i, start, dur: end - start, offset: s.isBase ? start * (clip.speed || 1) : 0, trans: i > 0 ? trans[i - 1].tr : null });
  }
  return { dur: D, segments: out, per, beats, hasAudio: clip.hasAudio !== false, clip, cuts: trans.map((t) => ({ at: t.at, len: t.len, type: t.tr.type })) };
}

// Rebuild the generated part of the timeline. Mutates project.items and base bookkeeping.
export function rebuild(project, beatsOf) {
  const set = project.set;
  if (!set || !set.bases) return;
  const clipOf = (id) => project.clips.find((c) => c.id === id);
  const keep = project.items.filter((i) => !i.baseId);
  const byBase = new Map();
  for (const it of project.items) if (it.baseId) { if (!byBase.has(it.baseId)) byBase.set(it.baseId, []); byBase.get(it.baseId).push(it); }
  const made = [];
  let t = set.start || 0, prev = null;
  set.bases = set.bases.filter((b) => clipOf(b.clipId));
  for (const base of set.bases) {
    const plan = planBase(base, clipOf, beatsOf);
    // Crossfade from the previous base: about 16 beats of the outgoing tempo, capped by both lengths.
    let ov = 0;
    if (prev) {
      const want = prev.plan.per ? 16 * prev.plan.per : 6;
      ov = Math.min(want, 0.25 * prev.plan.dur, 0.25 * plan.dur);
      if (prev.plan.per) { let n = 1; for (const k of [1, 2, 4, 8, 16, 32]) if (k * prev.plan.per <= ov * 1.01) n = k; ov = Math.min(ov, n * prev.plan.per); }
    }
    const start = Math.max(0, t - ov);
    const old = byBase.get(base.id) || [];
    if (base.custom && old.length) {
      const delta = start - (base.builtStart ?? start);
      for (const it of old) { it.start = Math.max(0, it.start + delta); made.push(it); }
    } else {
      base.custom = false;
      const prevById = new Map(old.map((o) => [o.id, o]));
      if (plan.hasAudio) made.push({ id: `a_${base.id}_aud`, baseId: base.id, lane: 'A1', clipId: base.clipId, start, dur: plan.dur, offset: 0, fadeIn: 0, fadeOut: 0, gain: prevById.get(`a_${base.id}_aud`)?.gain ?? 1, xfade: 'equal' });
      plan.segments.forEach((s, i) => {
        const id = `a_${base.id}_${s.key}`;
        let trans = s.trans;
        if (i === 0) trans = prev ? pickTransition(ov, `${base.seed || 0}:${base.id}:in`, null) : { type: 'crossfade', params: { curve: 1 }, beatLock: false };
        made.push({ id, baseId: base.id, lane: 'V1', clipId: s.clipId, start: start + s.start, dur: s.dur, offset: s.offset, fadeIn: 0, fadeOut: 0, fx: JSON.parse(JSON.stringify(s.fx || [])), blend: 'normal', opacity: 1, trans });
      });
    }
    base.builtStart = start; base.builtDur = plan.dur;
    base.cuts = plan.cuts.map((c) => ({ ...c, at: start + c.at }));
    base.inLen = ov;
    t = start + plan.dur;
    prev = { plan };
  }
  project.items = keep.concat(made);
}

// Mark bases whose generated items were changed by hand (called after non-set edits).
export function markCustom(project, beforeItems) {
  const set = project.set;
  if (!set || !set.bases || !set.bases.length) return;
  const group = (items) => { const m = new Map(); for (const i of items) if (i.baseId) m.set(i.baseId, (m.get(i.baseId) || '') + JSON.stringify(i)); return m; };
  const a = group(beforeItems), b = group(project.items);
  for (const base of set.bases) if (a.has(base.id) && a.get(base.id) !== b.get(base.id)) base.custom = true;
}
