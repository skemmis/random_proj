// Canvas timeline: lanes, items, overlaps (transitions), trimming, beat snapping.

import { LANES, LANE_BY_ID, itemEnd, sourceAt, lowerBound, makeLook, makeTrans } from './model.js';
import { LOOK_BY_ID } from './shaders/looks.js';
import { TRANSITION_BY_ID, TRANSITIONS } from './shaders/transitions.js';
import { ui, fmtTime, toast } from './ui.js';

const GUTTER = 52, RULER = 24, EDGE = 7, MIN_DUR = 0.1;
const C = {
  bg: '#141416', lane: '#1b1b1f', laneAlt: '#18181b', line: '#2a2a30', text: '#b9b6ad', dim: '#77756e',
  play: '#ff5a3c', sel: '#ffffff', snap: '#ffd24a', beat: 'rgba(255,255,255,.35)', look: '#6a5acd',
};

export class Timeline {
  constructor(canvas, store, hooks) {
    this.cv = canvas; this.ctx = canvas.getContext('2d');
    this.store = store; this.hooks = hooks;
    this.pps = 40; this.scroll = 0;
    this.drag = null; this.hover = null; this.snapLine = null; this.ghost = null;
    this.tops = {}; let y = RULER;
    for (const l of LANES) { this.tops[l.id] = y; y += l.h + 2; }
    this.height = y + 4;
    canvas.style.height = this.height + 'px';
    this.bind();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = this.cv.parentElement.clientWidth;
    this.w = w; this.cv.width = w * dpr; this.cv.height = this.height * dpr;
    this.cv.style.width = w + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  x(t) { return GUTTER + (t - this.scroll) * this.pps; }
  t(x) { return this.scroll + (x - GUTTER) / this.pps; }
  laneAt(y) { for (const l of LANES) if (y >= this.tops[l.id] && y < this.tops[l.id] + l.h) return l; return null; }

  zoom(f, atX = this.w / 2) {
    const t = this.t(atX);
    this.pps = Math.min(600, Math.max(0.02, this.pps * f));
    this.scroll = Math.max(0, t - (atX - GUTTER) / this.pps);
    this.draw();
  }
  fit() {
    const d = Math.max(10, this.store.duration());
    this.pps = (this.w - GUTTER - 30) / d; this.scroll = 0; this.draw();
  }
  follow(t) {
    const x = this.x(t);
    if (x > this.w - 40 || x < GUTTER) { this.scroll = Math.max(0, t - 60 / this.pps); }
  }

  // Overlaps on a lane: [{ a, b, start, end }] where b is the later item.
  overlaps(laneId) {
    const items = this.store.p.items.filter((i) => i.lane === laneId).sort((a, b) => a.start - b.start);
    const out = [];
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length && items[j].start < itemEnd(items[i]); j++) {
      out.push({ a: items[i], b: items[j], start: items[j].start, end: Math.min(itemEnd(items[i]), itemEnd(items[j])) });
    }
    return out;
  }

  hit(x, y) {
    if (y < RULER) return { zone: 'ruler' };
    const lane = this.laneAt(y);
    if (!lane || x < GUTTER) return { zone: 'none', lane };
    const t = this.t(x);
    const items = this.store.p.items.filter((i) => i.lane === lane.id && this.x(i.start) - 3 <= x && x <= this.x(itemEnd(i)) + 3);
    if (!items.length) return { zone: 'empty', lane, t };
    // Prefer edges, then the later (top-drawn) item.
    items.sort((a, b) => b.start - a.start);
    for (const it of items) {
      const x0 = this.x(it.start), x1 = this.x(itemEnd(it));
      const edge = Math.min(EDGE, (x1 - x0) / 4);
      if (Math.abs(x - x1) <= edge && x <= x1 + 3) return { zone: 'trimR', item: it, lane, t };
      if (Math.abs(x - x0) <= edge && x >= x0 - 3) return { zone: 'trimL', item: it, lane, t };
    }
    const ov = this.overlaps(lane.id).find((o) => t >= o.start && t <= o.end);
    if (ov && lane.kind !== 'audio' && y < this.tops[lane.id] + lane.h * 0.5) return { zone: 'trans', item: ov.b, lane, t, ov };
    return { zone: 'item', item: items[0], lane, t };
  }

  // ----- snapping -----
  snapTargets(excludeIds) {
    const out = [ui.time, 0];
    for (const it of this.store.p.items) {
      if (excludeIds.has(it.id)) continue;
      out.push(it.start, itemEnd(it));
      if (LANE_BY_ID[it.lane].kind === 'audio') {
        const beats = this.store.beatsFor(it);
        for (const b of beats) out.push(b);
      }
    }
    return Float64Array.from(out).sort();
  }
  // Find the shift that aligns one of `points` with a target, within tolerance.
  snapDelta(points, targets, enabled) {
    if (!enabled || !targets.length) return null;
    const tol = 9 / this.pps;
    let best = null;
    for (const p of points) {
      const i = lowerBound(targets, p);
      for (const k of [i - 1, i]) {
        if (k < 0 || k >= targets.length) continue;
        const d = targets[k] - p;
        if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: targets[k] };
      }
    }
    return best;
  }
  ownPoints(item) {
    const pts = [item.start, itemEnd(item)];
    if (LANE_BY_ID[item.lane].kind === 'audio') {
      const beats = this.store.beatsFor(item);
      const n = beats.length;
      for (let i = 0; i < Math.min(n, 48); i++) pts.push(beats[i]);
      for (let i = Math.max(48, n - 48); i < n; i++) pts.push(beats[i]);
    }
    return pts;
  }

  bind() {
    const cv = this.cv;
    cv.addEventListener('pointerdown', (e) => this.down(e));
    cv.addEventListener('pointermove', (e) => this.move(e));
    cv.addEventListener('pointerup', (e) => this.up(e));
    cv.addEventListener('pointercancel', (e) => this.up(e));
    cv.addEventListener('dblclick', (e) => {
      const hit = this.hit(e.offsetX, e.offsetY);
      if (hit.item && hit.item.clipId) this.hooks.openClip(hit.item.clipId);
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) this.zoom(Math.exp(-e.deltaY * 0.01), e.offsetX);
      else if (e.altKey) this.zoom(Math.exp(-e.deltaY * 0.004), e.offsetX);
      else { this.scroll = Math.max(0, this.scroll + (e.deltaX + (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) ? 0 : e.deltaY)) / this.pps); this.draw(); }
    }, { passive: false });
    cv.addEventListener('dragover', (e) => { if (ui.dragPayload) { e.preventDefault(); this.dragOver(e); } });
    cv.addEventListener('dragleave', () => { this.ghost = null; this.draw(); });
    cv.addEventListener('drop', (e) => { e.preventDefault(); this.drop(e); });
  }

  group(item, alone) {
    // Items that move together: the selection plus anything linked.
    const ids = new Set(ui.sel.has(item.id) ? ui.sel : [item.id]);
    if (!alone) for (const it of this.store.p.items) if (it.link && [...ids].some((id) => { const o = this.store.item(id); return o && o.link === it.link; })) ids.add(it.id);
    return ids;
  }

  down(e) {
    ui.focus = 'program';
    const x = e.offsetX, y = e.offsetY;
    const hit = this.hit(x, y);
    this.cv.setPointerCapture(e.pointerId);
    if (hit.zone === 'ruler' || hit.zone === 'empty' || hit.zone === 'none') {
      if (hit.zone !== 'ruler' && !e.shiftKey) ui.select([]);
      this.drag = { mode: 'scrub' };
      this.hooks.seek(Math.max(0, this.t(x)));
      return;
    }
    const it = hit.item;
    if (hit.zone === 'trans') {
      ui.select([it.id], { trans: it.id });
    } else if (e.shiftKey) {
      const s = new Set(ui.sel); s.has(it.id) ? s.delete(it.id) : s.add(it.id); ui.select(s);
    } else if (!ui.sel.has(it.id) || ui.selTrans) {
      ui.select([it.id]);
    }
    const ids = hit.zone === 'item' || hit.zone === 'trans' ? this.group(it, e.altKey) : new Set([it.id]);
    this.drag = {
      mode: hit.zone === 'trans' ? 'item' : hit.zone, item: it, ids, x0: x, y0: y, t0: this.t(x), moved: false,
      before: this.store.snapshot(),
      orig: new Map([...ids].map((id) => { const o = this.store.item(id); return [id, { start: o.start, dur: o.dur, offset: o.offset || 0, lane: o.lane }]; })),
      targets: this.snapTargets(ids),
    };
  }

  move(e) {
    const x = e.offsetX, y = e.offsetY;
    const d = this.drag;
    if (!d) {
      const hit = this.hit(x, y);
      this.cv.style.cursor = hit.zone === 'trimL' || hit.zone === 'trimR' ? 'ew-resize' : hit.zone === 'item' ? 'grab' : hit.zone === 'trans' ? 'pointer' : 'default';
      return;
    }
    if (d.mode === 'scrub') { this.hooks.seek(Math.max(0, this.t(x))); return; }
    if (!d.moved && Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
    d.moved = true;
    const snapOn = this.store.p.settings.snap !== e.metaKey && !e.ctrlKey;
    let dt = this.t(x) - d.t0;
    this.snapLine = null;
    const it = d.item, o = d.orig.get(it.id);
    const clip = this.store.clip(it.clipId);
    const speed = clip ? clip.speed || 1 : 1;
    if (d.mode === 'item') {
      // keep the earliest item at >= 0
      let minStart = Infinity; for (const v of d.orig.values()) minStart = Math.min(minStart, v.start);
      dt = Math.max(dt, -minStart);
      for (const [id, v] of d.orig) this.store.item(id).start = v.start + dt;
      this.store.beatCache.clear();
      const pts = [];
      for (const id of d.ids) pts.push(...this.ownPoints(this.store.item(id)));
      const s = this.snapDelta(pts, d.targets, snapOn);
      if (s && minStart + dt + s.d >= 0) { dt += s.d; this.snapLine = s.at; for (const [id, v] of d.orig) this.store.item(id).start = v.start + dt; }
      // lane change (same kind only, single item)
      const lane = this.laneAt(y);
      if (lane && d.ids.size === 1 && lane.kind === LANE_BY_ID[o.lane].kind) it.lane = lane.id;
    } else if (d.mode === 'trimR') {
      let end = o.start + o.dur + dt;
      const own = clip && LANE_BY_ID[it.lane].kind === 'audio' ? this.store.beatsFor(it, end + 30) : [];
      const s = this.snapDelta([end], mergeSorted(d.targets, own), snapOn);
      if (s) { end += s.d; this.snapLine = s.at; }
      it.dur = Math.max(MIN_DUR, end - o.start);
    } else if (d.mode === 'trimL') {
      let start = Math.max(0, o.start + dt);
      const s = this.snapDelta([start], d.targets, snapOn);
      if (s) { start = Math.max(0, start + s.d); this.snapLine = s.at; }
      start = Math.min(start, o.start + o.dur - MIN_DUR);
      it.start = start; it.dur = o.start + o.dur - start;
      if (clip) it.offset = o.offset + (start - o.start) * speed;
    }
    this.store.beatCache.clear();
    this.draw();
  }

  up(e) {
    const d = this.drag; this.drag = null; this.snapLine = null;
    if (d && d.before) this.store.commit(d.before, d.mode);
    this.draw();
  }

  dragOver(e) {
    const lane = this.laneAt(e.offsetY);
    const pay = ui.dragPayload;
    this.ghost = null;
    if (!lane) return this.draw();
    let t = Math.max(0, this.t(e.offsetX));
    if (pay.kind === 'clip') {
      const clip = this.store.clip(pay.id);
      if (!clip || lane.kind === 'look') return this.draw();
      const dur = (clip.out - clip.in) / (clip.speed || 1);
      const s = this.snapDelta([t, t + dur], this.snapTargets(new Set()), this.store.p.settings.snap);
      if (s) t = Math.max(0, t + s.d);
      this.ghost = { lane: lane.id, start: t, dur, color: clip.color };
    } else if (pay.kind === 'look') {
      const hit = this.hit(e.offsetX, e.offsetY);
      if (lane.kind === 'look') this.ghost = { lane: 'LOOK', start: t, dur: 16, color: C.look };
      else if (lane.kind === 'video' && hit.item) this.ghost = { lane: lane.id, start: hit.item.start, dur: hit.item.dur, color: '#fff', outline: true };
    } else if (pay.kind === 'trans') {
      const ov = this.overlaps(lane.id).find((o) => t >= o.start && t <= o.end);
      if (ov && lane.kind !== 'audio') this.ghost = { lane: lane.id, start: ov.start, dur: ov.end - ov.start, color: '#fff', outline: true, target: ov.b.id };
    }
    this.draw();
  }

  drop(e) {
    const pay = ui.dragPayload, g = this.ghost;
    this.ghost = null; ui.dragPayload = null;
    if (!pay || !g) return this.draw();
    if (pay.kind === 'clip') {
      const made = this.store.placeClip(pay.id, g.lane, g.start);
      ui.select(made.map((m) => m.id));
    } else if (pay.kind === 'look') {
      if (g.lane === 'LOOK') { const it = this.store.placeLook(pay.id, g.start); ui.select([it.id]); }
      else {
        const hit = this.hit(e.offsetX, e.offsetY);
        if (hit.item) { this.store.change('add fx', () => { hit.item.fx = hit.item.fx || []; hit.item.fx.push(makeLook(pay.id)); }); ui.select([hit.item.id]); }
      }
    } else if (pay.kind === 'trans' && g.target) {
      this.store.change('set transition', () => { const it = this.store.item(g.target); it.trans = { ...makeTrans(pay.id), beatLock: it.trans && it.trans.beatLock }; });
      ui.select([g.target], { trans: g.target });
    }
    this.draw();
  }

  // ----- drawing -----
  draw() {
    const ctx = this.ctx, w = this.w, H = this.height;
    if (!w) return;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, H);
    LANES.forEach((l, i) => {
      ctx.fillStyle = i % 2 ? C.laneAlt : C.lane;
      ctx.fillRect(GUTTER, this.tops[l.id], w - GUTTER, l.h);
    });
    this.drawRuler();
    ctx.save();
    ctx.beginPath(); ctx.rect(GUTTER, RULER, w - GUTTER, H - RULER); ctx.clip();
    const t0 = this.scroll, t1 = this.t(w);
    for (const l of LANES) {
      const items = this.store.p.items.filter((i) => i.lane === l.id && itemEnd(i) >= t0 && i.start <= t1).sort((a, b) => a.start - b.start);
      for (const it of items) this.drawItem(it, l);
      if (l.kind !== 'audio') for (const o of this.overlaps(l.id)) this.drawOverlap(o, l);
      else for (const o of this.overlaps(l.id)) this.drawXfade(o, l);
    }
    if (this.ghost) {
      const g = this.ghost, l = LANE_BY_ID[g.lane];
      ctx.globalAlpha = g.outline ? 1 : 0.45;
      if (g.outline) { ctx.strokeStyle = C.snap; ctx.lineWidth = 2; ctx.strokeRect(this.x(g.start), this.tops[l.id] + 1, g.dur * this.pps, l.h - 2); }
      else { ctx.fillStyle = g.color; ctx.fillRect(this.x(g.start), this.tops[l.id] + 1, Math.max(3, g.dur * this.pps), l.h - 2); }
      ctx.globalAlpha = 1;
    }
    if (this.snapLine != null) { ctx.strokeStyle = C.snap; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); line(ctx, this.x(this.snapLine), RULER, this.x(this.snapLine), H); ctx.setLineDash([]); }
    ctx.restore();
    // gutter labels
    ctx.fillStyle = C.bg; ctx.fillRect(0, RULER, GUTTER, H - RULER);
    ctx.font = '600 10px ui-sans-serif, system-ui'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (const l of LANES) { ctx.fillStyle = C.dim; ctx.fillText(l.label, 10, this.tops[l.id] + l.h / 2); }
    // playhead
    const px = this.x(ui.time);
    if (px >= GUTTER - 1) {
      ctx.strokeStyle = C.play; ctx.lineWidth = 1.5; line(ctx, px, 0, px, H);
      ctx.fillStyle = C.play; ctx.beginPath(); ctx.moveTo(px - 5, 0); ctx.lineTo(px + 5, 0); ctx.lineTo(px, 8); ctx.fill();
    }
  }

  drawRuler() {
    const ctx = this.ctx, w = this.w;
    ctx.fillStyle = '#101012'; ctx.fillRect(0, 0, w, RULER);
    const steps = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600];
    const step = steps.find((s) => s * this.pps >= 70) || 7200;
    ctx.font = '10px ui-monospace, monospace'; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (let t = Math.floor(this.scroll / step) * step; t < this.t(w); t += step) {
      const x = this.x(t); if (x < GUTTER - 1) continue;
      ctx.strokeStyle = C.line; line(ctx, x, 14, x, RULER);
      ctx.fillStyle = C.dim; ctx.fillText(fmtTime(t, step < 1), x + 3, 9);
    }
    // beat ticks from audio lanes
    const beats = this.store.allAudioBeats();
    if (beats.length) {
      const i0 = lowerBound(beats, this.scroll), i1 = lowerBound(beats, this.t(w));
      if (i1 - i0 < (w - GUTTER) / 5) { ctx.strokeStyle = C.beat; for (let i = i0; i < i1; i++) { const x = this.x(beats[i]); line(ctx, x, RULER - 5, x, RULER); } }
    }
  }

  drawItem(it, lane) {
    const ctx = this.ctx;
    const x0 = this.x(it.start), wd = Math.max(2, it.dur * this.pps), y = this.tops[lane.id] + 1, hh = lane.h - 2;
    const clip = it.clipId ? this.store.clip(it.clipId) : null;
    const color = lane.kind === 'look' ? lookColor(it.look.type) : clip ? clip.color : '#555';
    const selected = ui.sel.has(it.id) && !ui.selTrans;
    ctx.fillStyle = shade(color, lane.kind === 'audio' ? 0.38 : 0.62);
    rr(ctx, x0, y, wd, hh, 4); ctx.fill();
    ctx.fillStyle = color; ctx.fillRect(x0, y, Math.min(wd, 3), hh);
    const vx0 = Math.max(x0, GUTTER), vx1 = Math.min(x0 + wd, this.w);
    if (lane.kind === 'audio' && clip) this.drawWave(it, clip, vx0, vx1, y, hh, color);
    if (lane.kind === 'video' && clip && wd > 30) this.drawLoopMarks(it, clip, x0, wd, y, hh);
    // fades
    ctx.fillStyle = 'rgba(0,0,0,.45)';
    if (it.fadeIn > 0) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x0 + it.fadeIn * this.pps, y); ctx.lineTo(x0, y + hh); ctx.fill(); }
    if (it.fadeOut > 0) { ctx.beginPath(); ctx.moveTo(x0 + wd, y); ctx.lineTo(x0 + wd - it.fadeOut * this.pps, y); ctx.lineTo(x0 + wd, y + hh); ctx.fill(); }
    // label
    if (wd > 26) {
      ctx.save(); ctx.beginPath(); ctx.rect(x0, y, wd - 2, hh); ctx.clip();
      ctx.font = '600 11px ui-sans-serif, system-ui'; ctx.textBaseline = 'top'; ctx.textAlign = 'left';
      const name = lane.kind === 'look' ? (LOOK_BY_ID[it.look.type] || {}).name || it.look.type : clip ? clip.name : '(missing clip)';
      let tag = '';
      if (clip) { if (clip.reverse) tag += ' ◀'; if (clip.mode === 'pingpong') tag += ' ⇄'; if ((clip.speed || 1) !== 1) tag += ` ×${clip.speed}`; }
      if (it.fx && it.fx.length) tag += `  fx:${it.fx.length}`;
      if (it.blend && it.blend !== 'normal') tag += `  ${it.blend}`;
      ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillText(name + tag, Math.max(x0, GUTTER) + 7, y + 5);
      ctx.fillStyle = '#f2efe6'; ctx.fillText(name + tag, Math.max(x0, GUTTER) + 6, y + 4);
      ctx.restore();
    }
    if (selected) { ctx.strokeStyle = C.sel; ctx.lineWidth = 1.5; rr(ctx, x0 + 0.75, y + 0.75, wd - 1.5, hh - 1.5, 4); ctx.stroke(); }
  }

  // Vertical ticks where a looping clip restarts.
  drawLoopMarks(it, clip, x0, wd, y, hh) {
    const ctx = this.ctx;
    const len = (clip.out - clip.in) / (clip.speed || 1);
    if (clip.mode === 'once' || len * this.pps < 6) return;
    const off = (it.offset || 0) / (clip.speed || 1);
    ctx.strokeStyle = 'rgba(0,0,0,.35)'; ctx.lineWidth = 1;
    for (let k = Math.ceil(off / len); ; k++) {
      const t = it.start + k * len - off;
      if (t >= itemEnd(it)) break;
      if (t > it.start) { const x = this.x(t); line(ctx, x, y + hh - 9, x, y + hh); }
    }
  }

  drawWave(it, clip, vx0, vx1, y, hh, color) {
    const an = this.store.analysis.get(clip.sourceId);
    const ctx = this.ctx;
    if (an && an.peaksU8 && an.peaksU8.length) {
      const pk = an.peaksU8, pps = an.peaksPerSec, mid = y + hh / 2;
      ctx.fillStyle = shade(color, 1.15);
      const span = Math.max(1, Math.round(pps * (clip.speed || 1) / this.pps));
      for (let x = Math.floor(vx0); x < vx1; x++) {
        const s = sourceAt(it, clip, this.t(x + 0.5)).s;
        const i = Math.floor(s * pps);
        let m = 0;
        for (let k = 0; k < span && k < 64; k++) { const v = pk[i + Math.floor(k * span / Math.min(span, 64))] || 0; if (v > m) m = v; }
        const a = (m / 255) * (hh / 2 - 2) * Math.min(1.5, it.gain ?? 1);
        ctx.fillRect(x, mid - a, 1, Math.max(1, a * 2));
      }
    }
    const beats = this.store.beatsFor(it);
    if (beats.length > 1) {
      const i0 = lowerBound(beats, this.t(vx0)), i1 = lowerBound(beats, this.t(vx1));
      if (i1 - i0 < (vx1 - vx0) / 4) {
        ctx.strokeStyle = C.beat; ctx.lineWidth = 1;
        for (let i = i0; i < i1; i++) { const x = this.x(beats[i]); line(ctx, x, y, x, y + 6); }
      }
    }
  }

  drawOverlap(o, lane) {
    const ctx = this.ctx;
    const x0 = this.x(o.start), wd = (o.end - o.start) * this.pps, y = this.tops[lane.id] + 1, hh = lane.h - 2;
    if (wd < 1) return;
    ctx.save(); ctx.beginPath(); ctx.rect(x0, y, wd, hh); ctx.clip();
    ctx.fillStyle = 'rgba(10,10,12,.55)'; ctx.fillRect(x0, y, wd, hh);
    ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 1;
    for (let k = -hh; k < wd; k += 7) line(ctx, x0 + k, y + hh, x0 + k + hh, y);
    const sel = ui.selTrans === o.b.id;
    const def = TRANSITION_BY_ID[o.b.trans && o.b.trans.type];
    if (wd > 40) {
      ctx.font = '600 10px ui-sans-serif, system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const label = (def ? def.name : 'Crossfade') + (o.b.trans && o.b.trans.beatLock ? ' ♪' : '');
      const tw = ctx.measureText(label).width + 10;
      ctx.fillStyle = sel ? C.snap : 'rgba(0,0,0,.75)'; rr(ctx, x0 + wd / 2 - tw / 2, y + 4, tw, 15, 7); ctx.fill();
      ctx.fillStyle = sel ? '#000' : '#fff'; ctx.fillText(label, x0 + wd / 2, y + 12);
    }
    ctx.restore();
    if (sel) { ctx.strokeStyle = C.snap; ctx.lineWidth = 1.5; ctx.strokeRect(x0 + 0.75, y + 0.75, wd - 1.5, hh - 1.5); }
  }

  drawXfade(o, lane) {
    const ctx = this.ctx;
    const x0 = this.x(o.start), wd = (o.end - o.start) * this.pps, y = this.tops[lane.id] + 1, hh = lane.h - 2;
    if (wd < 2) return;
    ctx.fillStyle = 'rgba(10,10,12,.4)'; ctx.fillRect(x0, y, wd, hh);
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x0, y + 2); ctx.bezierCurveTo(x0 + wd * 0.5, y + 2, x0 + wd * 0.6, y + hh - 2, x0 + wd, y + hh - 2);
    ctx.moveTo(x0, y + hh - 2); ctx.bezierCurveTo(x0 + wd * 0.4, y + hh - 2, x0 + wd * 0.5, y + 2, x0 + wd, y + 2); ctx.stroke();
  }
}

function mergeSorted(a, b) { if (!b.length) return a; const out = new Float64Array(a.length + b.length); out.set(a); out.set(b, a.length); return out.sort(); }
function line(ctx, x0, y0, x1, y1) { ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, y0); ctx.lineTo(Math.round(x1) + 0.5, y1); ctx.stroke(); }
function rr(ctx, x, y, w, h, r) { r = Math.min(r, w / 2, h / 2); ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.max(0, Math.min(255, Math.round(v * f))));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
export function lookColor(type) {
  let hsh = 0; for (const ch of type) hsh = (hsh * 31 + ch.charCodeAt(0)) % 360;
  const hue = hsh, s = 0.45, l = 0.5;
  const f = (n) => { const k = (n + hue / 30) % 12; const a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return '#' + [f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
