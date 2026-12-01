// Playback: keeps a pool of <video>/<audio> elements in sync with the timeline clock,
// and routes audio items through WebAudio gains for crossfades.

import { LANES, LANE_BY_ID, sourceAt, itemEnd, lowerBound, BLEND_MODES } from './model.js';

const PREROLL = 2.5; // seconds ahead to prepare upcoming items

export class Playback {
  constructor(store) {
    this.store = store;
    this.pool = new Map(); // key -> { el, url, kind, node, gain, lastUsed }
    this.holder = document.createElement('div');
    this.holder.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(this.holder);
    this.ctx = null;
    this.level = 0;
    this.revJobs = new Map(); // clip rev key -> { url | pending }
    this.frameNo = 0;
  }

  ensureAudio() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC({ latencyHint: 'playback' });
    this.master = this.ctx.createGain();
    this.limiter = this.ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3; this.limiter.knee.value = 3; this.limiter.ratio.value = 12; this.limiter.attack.value = 0.003; this.limiter.release.value = 0.2;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyserBuf = new Float32Array(1024);
    this.recDest = this.ctx.createMediaStreamDestination();
    this.master.connect(this.limiter);
    this.limiter.connect(this.analyser);
    this.limiter.connect(this.ctx.destination);
    this.limiter.connect(this.recDest);
    for (const e of this.pool.values()) this.wire(e);
  }

  wire(e) {
    if (!this.ctx || e.kind !== 'audio' || e.node) return;
    e.node = this.ctx.createMediaElementSource(e.el);
    e.gain = this.ctx.createGain();
    e.gain.gain.value = 0;
    e.el.volume = 1;
    e.node.connect(e.gain); e.gain.connect(this.master);
  }

  // Reversed playback uses a baked reversed file; request it once per clip range.
  reverseUrl(clip) {
    const key = `${clip.sourceId}:${clip.in.toFixed(3)}:${clip.out.toFixed(3)}`;
    let r = this.revJobs.get(key);
    if (!r) {
      r = { url: null, pending: true, progress: 0 };
      this.revJobs.set(key, r);
      const poll = async (job) => {
        if (job.state === 'done' && job.result) { r.url = job.result.url; r.pending = false; this.store.emit('jobs'); return; }
        if (job.state === 'error') { r.pending = false; r.error = job.error; this.store.emit('jobs'); return; }
        r.progress = job.progress;
        setTimeout(async () => { try { poll(await (await fetch(`/api/jobs/${job.id}`)).json()); } catch { r.pending = false; this.revJobs.delete(key); } }, 700);
      };
      fetch(`/api/media/${clip.sourceId}/reverse`, { method: 'POST', body: JSON.stringify({ in: clip.in, out: clip.out }) })
        .then((x) => x.json()).then(poll).catch(() => { this.revJobs.delete(key); });
    }
    return r;
  }
  needsReverse(clip) { return clip.reverse || clip.mode === 'pingpong'; }

  get(key, url, kind) {
    let e = this.pool.get(key);
    if (e && e.url !== url) { this.drop(key); e = null; }
    if (!e) {
      const el = document.createElement(kind === 'audio' ? 'audio' : 'video');
      el.preload = 'auto'; el.playsInline = true; el.crossOrigin = 'anonymous';
      if (kind === 'video') { el.muted = true; el.defaultMuted = true; el.volume = 0; }
      el.src = url;
      this.holder.appendChild(el);
      e = { el, url, kind, node: null, gain: null, key };
      this.pool.set(key, e);
      this.wire(e);
    }
    e.lastUsed = this.frameNo;
    return e;
  }
  drop(key) {
    const e = this.pool.get(key);
    if (!e) return;
    try { e.el.pause(); } catch {}
    if (e.gain) { try { e.node.disconnect(); e.gain.disconnect(); } catch {} }
    e.el.removeAttribute('src'); try { e.el.load(); } catch {}
    e.el.remove();
    this.pool.delete(key);
  }
  stopAll() { for (const e of this.pool.values()) { if (!e.el.paused) e.el.pause(); if (e.gain) e.gain.gain.value = 0; } }

  // Resolve which file and position an item needs at time t.
  resolve(item, t) {
    const clip = this.store.clip(item.clipId);
    if (!clip) return null;
    const src = this.store.source(clip.sourceId);
    if (!src || !src.url) return null;
    const pos = sourceAt(item, clip, t);
    let url = src.url, time = pos.s, dir = 'f', seekOnly = false;
    if (this.needsReverse(clip)) {
      const r = this.reverseUrl(clip);
      if (pos.back) {
        if (r.url) { url = r.url; time = clip.out - pos.s; dir = 'r'; }
        else seekOnly = true; // reversed file still baking: step through frames by seeking
      }
    }
    return { clip, url, time, dir, seekOnly, rate: clip.speed || 1, keepPitch: !!clip.keepPitch };
  }

  // Drive one element toward (time, rate).
  drive(e, r, playing, isAudio) {
    const el = e.el;
    if (el.readyState < 1) return;
    const dur = isFinite(el.duration) ? el.duration : Infinity;
    const target = Math.max(0, Math.min(r.time, dur - 0.02));
    if (el.preservesPitch !== r.keepPitch) el.preservesPitch = r.keepPitch;
    if (playing && !r.seekOnly) {
      const drift = el.currentTime - target;
      const ad = Math.abs(drift);
      const hard = (isAudio ? 0.3 : 0.18) * Math.max(1, r.rate);
      if (el.paused) {
        if (ad > 0.03 && !el.seeking) el.currentTime = target;
        el.playbackRate = r.rate;
        const pr = el.play(); if (pr) pr.catch(() => {});
      } else if (ad > hard) {
        if (!el.seeking) el.currentTime = target;
        el.playbackRate = r.rate;
      } else if (ad > 0.035) {
        const n = isAudio ? 0.015 : 0.04;
        el.playbackRate = r.rate * (drift > 0 ? 1 - n : 1 + n); // nudge instead of seeking: no audible gap
      } else if (el.playbackRate !== r.rate) {
        el.playbackRate = r.rate;
      }
    } else {
      if (!el.paused) el.pause();
      if (!el.seeking && Math.abs(el.currentTime - target) > 0.012) el.currentTime = target;
    }
  }

  // Items covering t on a lane, in start order (at most the last two matter).
  active(laneId, t) {
    const out = [];
    for (const it of this.store.p.items) if (it.lane === laneId && it.start <= t && t < itemEnd(it)) out.push(it);
    out.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    return out.slice(-2);
  }

  // How far through its clip an item is (0..1), for drifting effects. A base's own picture is
  // cut into several items by the auto-mixer; those share one sweep across the whole base.
  baseOf(item) { const set = this.store.p.set; const b = item.baseId && set && set.bases.find((x) => x.id === item.baseId); return b && b.clipId === item.clipId && b.builtDur ? b : null; }
  progress(item, t) { const b = this.baseOf(item); return b ? (t - b.builtStart) / b.builtDur : (t - item.start) / Math.max(0.01, item.dur); }
  driftSeed(item) { const b = this.baseOf(item); return seedOf(b ? b.id : item.id); }
  static fade(item, t) {
    let f = 1;
    if (item.fadeIn > 0) f *= Math.min(1, Math.max(0, (t - item.start) / item.fadeIn));
    if (item.fadeOut > 0) f *= Math.min(1, Math.max(0, (itemEnd(item) - t) / item.fadeOut));
    return f;
  }

  overlapProgress(a, b, t, trans) {
    const end = Math.min(itemEnd(a), itemEnd(b));
    let p = Math.min(1, Math.max(0, (t - b.start) / Math.max(1e-3, end - b.start)));
    if (trans && trans.beatLock) {
      const beats = this.store.allAudioBeats();
      const lo = lowerBound(beats, b.start - 0.02), hi = lowerBound(beats, end - 0.02);
      const n = hi - lo;
      if (n >= 1) { const k = lowerBound(beats, t + 1e-4) - lo; p = Math.min(1, Math.max(0, k / (n + 1))); }
    }
    return p;
  }

  // Sync all elements for time t and return the frame plan for the renderer.
  update(t, playing) {
    this.frameNo++;
    const store = this.store;
    const plan = { time: t, layers: [], looks: null, beat: 0, level: this.level };
    const wanted = new Set();

    for (const lane of LANES) {
      if (lane.kind === 'look') {
        const act = this.active(lane.id, t);
        if (act.length) {
          const mk = (it) => ({ key: 'look:' + it.id, look: it.look, seed: seedOf(it.id), u: (t - it.start) / Math.max(0.01, it.dur) });
          if (act.length === 2) plan.looks = { a: mk(act[0]), b: mk(act[1]), trans: act[1].trans, p: this.overlapProgress(act[0], act[1], t, act[1].trans), key: 'morph:' + act[1].id };
          else {
            // A lone look fades in/out at its edges using its fade settings, via a morph against "clean".
            plan.looks = { a: mk(act[0]) };
          }
        }
        continue;
      }
      const act = this.active(lane.id, t);
      const resolved = [];
      for (const it of act) {
        const r = this.resolve(it, t);
        if (!r) continue;
        const key = `${it.id}:${r.dir}`;
        const e = this.get(key, r.url, lane.kind);
        wanted.add(key);
        this.drive(e, r, playing, lane.kind === 'audio');
        resolved.push({ it, r, e, key });
      }
      if (lane.kind === 'video') {
        if (!resolved.length) continue;
        const mk = (x) => ({ key: x.key, el: x.e.el, fx: x.it.fx, itemId: x.it.id, seed: this.driftSeed(x.it), u: this.progress(x.it, t), fit: x.it.fit, flipX: x.it.flipX });
        const top = resolved[resolved.length - 1].it;
        const L = { a: mk(resolved[0]), opacity: (top.opacity ?? 1), blendIndex: Math.max(0, BLEND_MODES.indexOf(top.blend || 'normal')) };
        if (resolved.length === 2) {
          const [A, B] = resolved;
          L.b = mk(B); L.trans = B.it.trans; L.transKey = 'trans:' + B.it.id;
          L.p = this.overlapProgress(A.it, B.it, t, B.it.trans);
          L.opacity = lerp(A.it.opacity ?? 1, B.it.opacity ?? 1, L.p) * Math.max(Playback.fade(A.it, t), Playback.fade(B.it, t));
        } else {
          L.opacity *= Playback.fade(top, t);
        }
        plan.layers.push(L);
      } else {
        // audio gains: crossfade across the overlap
        let p = 0, curve = 'equal';
        if (resolved.length === 2) { p = this.overlapProgress(resolved[0].it, resolved[1].it, t, null); curve = resolved[1].it.xfade || 'equal'; }
        resolved.forEach((x, i) => {
          let g = (x.it.gain ?? 1) * Playback.fade(x.it, t);
          if (resolved.length === 2) g *= xfadeGain(curve, p, i === 1);
          if (!playing || x.r.seekOnly) g = 0;
          if (x.e.gain) x.e.gain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.012);
        });
      }
    }

    // Pre-roll upcoming items so they start without a hitch.
    if (playing) {
      for (const it of store.p.items) {
        if (it.lane === 'LOOK') continue;
        if (it.start > t && it.start - t < PREROLL) {
          const r = this.resolve(it, it.start);
          if (!r) continue;
          const key = `${it.id}:${r.dir}`;
          const kind = LANE_BY_ID[it.lane].kind;
          const e = this.get(key, r.url, kind);
          wanted.add(key);
          if (e.gain) e.gain.gain.value = 0;
          this.drive(e, r, false, kind === 'audio');
        }
      }
    }

    // Park or free elements nobody needs.
    for (const [key, e] of this.pool) {
      if (wanted.has(key)) continue;
      if (!e.el.paused) e.el.pause();
      if (e.gain) e.gain.gain.value = 0;
      if (this.frameNo - e.lastUsed > 600 || this.pool.size > 14) this.drop(key);
    }

    // Beat pulse (decays after each beat on the audio lanes) and audio level.
    const beats = store.allAudioBeats();
    if (beats.length) {
      const i = lowerBound(beats, t + 1e-4) - 1;
      if (i >= 0) plan.beat = Math.exp(-(t - beats[i]) * 7);
    }
    if (this.analyser && playing) {
      this.analyser.getFloatTimeDomainData(this.analyserBuf);
      let s = 0; for (let i = 0; i < this.analyserBuf.length; i++) s += this.analyserBuf[i] * this.analyserBuf[i];
      const rms = Math.sqrt(s / this.analyserBuf.length);
      this.level += (Math.min(1, rms * 3) - this.level) * 0.25;
    } else this.level *= 0.9;
    plan.level = this.level;
    return plan;
  }
}

const lerp = (a, b, t) => a + (b - a) * t;
export function seedOf(id) { let h = 2166136261; for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 1000) / 1000; }

export const XFADES = ['equal', 'linear', 'cut', 'dip', 'slow in', 'slow out'];
export function xfadeGain(curve, p, incoming) {
  const q = incoming ? p : 1 - p;
  switch (curve) {
    case 'linear': return q;
    case 'cut': return incoming ? (p >= 0.5 ? 1 : 0) : (p < 0.5 ? 1 : 0);
    case 'dip': return Math.max(0, 2 * q - 1);
    case 'slow in': return incoming ? Math.sin(p * p * Math.PI / 2) : Math.cos(p * p * Math.PI / 2);
    case 'slow out': { const s = 1 - (1 - p) * (1 - p); return incoming ? Math.sin(s * Math.PI / 2) : Math.cos(s * Math.PI / 2); }
    default: return Math.sin(q * Math.PI / 2);
  }
}
