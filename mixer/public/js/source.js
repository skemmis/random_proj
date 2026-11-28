// Source viewer: scrub a source file, mark in/out (snapped to beats), make reusable clips.

import { lowerBound } from './model.js';
import { ui, h, fmtTime, toast } from './ui.js';
import { shade } from './timeline.js';

export class SourceViewer {
  constructor(root, store) {
    this.store = store;
    this.sourceId = null; this.in = null; this.out = null; this.editClipId = null;
    this.pps = 20; this.scroll = 0; this.loop = true;
    this.video = h('video', { class: 'src-video', playsInline: true, preload: 'auto' });
    this.empty = h('div', { class: 'empty' }, 'Pick a source on the left to start marking clips.');
    this.strip = h('canvas', { class: 'src-strip' });
    this.info = h('div', { class: 'src-info' });
    this.title = h('div', { class: 'panel-title' }, 'Source');
    const btn = (label, title, fn, cls = '') => h('button', { class: 'btn ' + cls, title, onclick: fn }, label);
    this.makeBtn = btn('Make clip', 'Save the marked section as a clip (N or Enter)', () => this.makeClip(), 'primary');
    this.updateBtn = btn('Update clip', 'Apply this range to the clip you opened', () => this.updateClip());
    this.loopBtn = btn('Loop', 'Loop the marked section while playing (L)', () => { this.loop = !this.loop; this.loopBtn.classList.toggle('on', this.loop); }, 'on');
    this.bar = h('div', { class: 'src-bar' },
      btn('▶', 'Play / pause (Space)', () => this.toggle()),
      btn('I', 'Mark in (I)', () => this.mark('in')),
      btn('O', 'Mark out (O)', () => this.mark('out')),
      btn('½', 'Halve the marked length (keeps the in point)', () => this.scale(0.5)),
      btn('×2', 'Double the marked length', () => this.scale(2)),
      this.loopBtn, this.makeBtn, this.updateBtn, this.info);
    root.append(this.title, h('div', { class: 'src-stage' }, this.video, this.empty), this.strip, this.bar);
    root.addEventListener('pointerdown', () => { ui.focus = 'source'; }, true);
    this.ctx = this.strip.getContext('2d');
    this.bindStrip();
    new ResizeObserver(() => this.resize()).observe(this.strip);
    this.video.addEventListener('timeupdate', () => this.tick());
    const loop = () => { if (!this.video.paused) this.tick(); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
    store.addEventListener('change', () => this.draw());
    store.addEventListener('analysis', () => this.draw());
    this.refreshButtons();
  }

  get src() { return this.store.source(this.sourceId); }
  get an() { return this.store.analysis.get(this.sourceId); }
  get dur() { return this.src ? this.src.duration : 0; }

  open(sourceId, range) {
    const src = this.store.source(sourceId);
    if (!src) return;
    if (!src.url) { toast('This file needs a proxy before it can play. Click “Proxy” on it.'); return; }
    const changed = this.sourceId !== sourceId;
    this.sourceId = sourceId;
    this.editClipId = range && range.clipId || null;
    this.in = range ? range.in : null; this.out = range ? range.out : null;
    this.empty.style.display = 'none';
    this.title.textContent = 'Source · ' + src.name;
    if (changed || this.video.src !== location.origin + src.url) { this.video.src = src.url; this.pps = Math.max(0.05, (this.w - 20) / Math.max(1, src.duration)); this.scroll = 0; }
    if (range) {
      this.video.currentTime = range.in;
      const span = range.out - range.in;
      this.pps = Math.min(400, (this.w * 0.5) / Math.max(0.5, span));
      this.scroll = Math.max(0, range.in - span * 0.5);
    }
    this.refreshButtons(); this.draw();
  }

  toggle() {
    if (!this.sourceId) return;
    if (this.video.paused) {
      if (this.loop && this.in != null && this.out != null && (this.video.currentTime < this.in || this.video.currentTime >= this.out - 0.02)) this.video.currentTime = this.in;
      this.video.play().catch(() => {});
    } else this.video.pause();
  }
  pause() { this.video.pause(); }

  tick() {
    const v = this.video;
    if (!v.paused && this.loop && this.in != null && this.out != null && v.currentTime >= this.out) v.currentTime = this.in;
    this.draw();
  }

  snap(t, on = true) {
    const an = this.an;
    if (!on || !this.store.p.settings.snap || !an || !an.beats.length) return t;
    const b = an.beats, i = lowerBound(b, t);
    let best = t, bd = 10 / this.pps;
    for (const k of [i - 1, i]) if (k >= 0 && k < b.length && Math.abs(b[k] - t) < bd) { bd = Math.abs(b[k] - t); best = b[k]; }
    return best;
  }

  mark(which, t = this.video.currentTime, snap = true) {
    if (!this.sourceId) return;
    t = Math.max(0, Math.min(this.dur, this.snap(t, snap)));
    if (which === 'in') { this.in = t; if (this.out != null && this.out <= t) this.out = null; }
    else { this.out = t; if (this.in != null && this.in >= t) this.in = null; }
    this.refreshButtons(); this.draw();
  }
  scale(f) {
    if (this.in == null || this.out == null) return;
    this.out = Math.min(this.dur, this.snap(this.in + (this.out - this.in) * f));
    this.refreshButtons(); this.draw();
  }

  makeClip() {
    if (this.in == null || this.out == null || this.out - this.in < 0.03) { toast('Mark an in and an out point first (I and O, or drag on the waveform).'); return; }
    const clip = this.store.addClip(this.sourceId, this.in, this.out);
    ui.select([], { clip: clip.id });
    toast(`Clip saved: ${clip.name}`);
  }
  updateClip() {
    const clip = this.store.clip(this.editClipId);
    if (!clip || this.in == null || this.out == null) return;
    this.store.change('edit clip range', () => { clip.in = this.in; clip.out = this.out; });
    toast('Clip range updated everywhere it is used.');
  }

  refreshButtons() {
    const ok = this.in != null && this.out != null;
    this.makeBtn.disabled = !ok;
    this.updateBtn.style.display = this.editClipId && this.store.clip(this.editClipId) ? '' : 'none';
    this.updateBtn.disabled = !ok;
    const an = this.an;
    let s = '';
    if (ok) {
      const len = this.out - this.in;
      s = `${fmtTime(this.in, true)} → ${fmtTime(this.out, true)}  ·  ${len.toFixed(2)}s`;
      if (an && an.beats.length) { const n = lowerBound(an.beats, this.out - 0.02) - lowerBound(an.beats, this.in - 0.02); if (n > 0) s += `  ·  ${n} beat${n === 1 ? '' : 's'}`; }
    } else if (this.in != null) s = `in ${fmtTime(this.in, true)}`;
    if (an && an.bpm) s += `   ~${Math.round(an.bpm)} BPM`;
    this.info.textContent = s;
  }

  // ----- strip -----
  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.strip.clientWidth; this.hh = this.strip.clientHeight;
    this.strip.width = this.w * dpr; this.strip.height = this.hh * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }
  x(t) { return (t - this.scroll) * this.pps; }
  t(x) { return this.scroll + x / this.pps; }

  bindStrip() {
    const cv = this.strip;
    let drag = null;
    cv.addEventListener('pointerdown', (e) => {
      if (!this.sourceId) return;
      cv.setPointerCapture(e.pointerId);
      const t = this.t(e.offsetX);
      const near = (v) => v != null && Math.abs(this.x(v) - e.offsetX) < 7;
      drag = { x0: e.offsetX, t0: t, mode: near(this.in) ? 'in' : near(this.out) ? 'out' : 'new', moved: false };
    });
    cv.addEventListener('pointermove', (e) => {
      if (!drag) { const near = (v) => v != null && Math.abs(this.x(v) - e.offsetX) < 7; cv.style.cursor = near(this.in) || near(this.out) ? 'ew-resize' : 'crosshair'; return; }
      if (!drag.moved && Math.abs(e.offsetX - drag.x0) < 4) return;
      drag.moved = true;
      const t = Math.max(0, Math.min(this.dur, this.t(e.offsetX)));
      const sn = !e.altKey;
      if (drag.mode === 'new') { const a = Math.min(drag.t0, t), b = Math.max(drag.t0, t); this.in = this.snap(a, sn); this.out = this.snap(b, sn); if (this.out <= this.in) this.out = this.in + 0.05; }
      else if (drag.mode === 'in') this.in = Math.min(this.snap(t, sn), (this.out ?? this.dur) - 0.03);
      else this.out = Math.max(this.snap(t, sn), (this.in ?? 0) + 0.03);
      this.refreshButtons(); this.draw();
    });
    cv.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved) this.video.currentTime = Math.max(0, Math.min(this.dur, this.t(e.offsetX)));
      else if (drag && drag.mode === 'new' && this.in != null) this.video.currentTime = this.in;
      drag = null; this.draw();
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!this.sourceId) return;
      if (e.ctrlKey || e.metaKey || e.altKey || Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const t = this.t(e.offsetX);
        const minPps = (this.w - 20) / Math.max(1, this.dur);
        this.pps = Math.min(800, Math.max(minPps, this.pps * Math.exp(-e.deltaY * 0.006)));
        this.scroll = t - e.offsetX / this.pps;
      } else this.scroll += e.deltaX / this.pps;
      this.scroll = Math.max(0, Math.min(this.scroll, Math.max(0, this.dur - this.w / this.pps)));
      this.draw();
    }, { passive: false });
  }

  draw() {
    const ctx = this.ctx, w = this.w, H = this.hh;
    if (!w) return;
    ctx.fillStyle = '#101012'; ctx.fillRect(0, 0, w, H);
    if (!this.sourceId) return;
    const an = this.an, t0 = this.scroll, t1 = this.t(w);
    // existing clips from this source
    for (const c of this.store.p.clips) {
      if (c.sourceId !== this.sourceId || c.out < t0 || c.in > t1) continue;
      ctx.fillStyle = shade(c.color, 0.55); ctx.fillRect(this.x(c.in), H - 9, Math.max(2, (c.out - c.in) * this.pps), 7);
    }
    // waveform
    if (an && an.peaksU8 && an.peaksU8.length) {
      const pk = an.peaksU8, pps = an.peaksPerSec, mid = (H - 10) / 2;
      ctx.fillStyle = '#8f8b80';
      const span = Math.max(1, Math.ceil(pps / this.pps));
      for (let x = 0; x < w; x++) {
        const i = Math.floor(this.t(x) * pps);
        if (i >= pk.length) break;
        let m = 0; const st = Math.max(1, Math.floor(span / 48));
        for (let k = 0; k < span; k += st) { const v = pk[i + k] || 0; if (v > m) m = v; }
        const a = (m / 255) * (mid - 3);
        ctx.fillRect(x, mid - a, 1, Math.max(1, a * 2));
      }
    } else {
      ctx.fillStyle = '#55534d'; ctx.font = '11px ui-sans-serif, system-ui'; ctx.textBaseline = 'middle';
      ctx.fillText(this.src && this.src.audio ? 'Analyzing audio for waveform and beats…' : 'No audio in this file', 10, H / 2);
    }
    // beats
    if (an && an.beats.length) {
      const i0 = lowerBound(an.beats, t0), i1 = lowerBound(an.beats, t1);
      if (i1 - i0 < w / 4) {
        ctx.strokeStyle = 'rgba(255,210,74,.55)'; ctx.lineWidth = 1;
        for (let i = i0; i < i1; i++) { const x = Math.round(this.x(an.beats[i])) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, i % 4 === 0 ? 12 : 7); ctx.stroke(); }
      }
    }
    // selection
    if (this.in != null && this.out != null) {
      ctx.fillStyle = 'rgba(255,90,60,.22)'; ctx.fillRect(this.x(this.in), 0, (this.out - this.in) * this.pps, H - 10);
    }
    for (const [v, lab] of [[this.in, 'I'], [this.out, 'O']]) {
      if (v == null) continue;
      const x = Math.round(this.x(v)) + 0.5;
      ctx.strokeStyle = '#ff5a3c'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H - 10); ctx.stroke();
      ctx.fillStyle = '#ff5a3c'; ctx.font = '700 10px ui-sans-serif'; ctx.textBaseline = 'top'; ctx.fillText(lab, lab === 'I' ? x + 3 : x - 10, 2);
    }
    // playhead
    const px = Math.round(this.x(this.video.currentTime)) + 0.5;
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
    ctx.fillStyle = '#b9b6ad'; ctx.font = '10px ui-monospace, monospace'; ctx.textBaseline = 'bottom'; ctx.textAlign = 'right';
    ctx.fillText(`${fmtTime(this.video.currentTime, true)} / ${fmtTime(this.dur)}`, w - 6, H - 11); ctx.textAlign = 'left';
  }
}
