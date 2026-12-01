// Left panel: sources, clip bin, looks palette, transitions palette.

import { ui, h, fmtTime, toast, b64ToU8 } from './ui.js';
import { LOOKS } from './shaders/looks.js';
import { TRANSITIONS } from './shaders/transitions.js';
import { lookColor } from './timeline.js';
import { makeLook, makeTrans, LANE_BY_ID } from './model.js';

export class Library {
  constructor(root, store, hooks) {
    this.root = root; this.store = store; this.hooks = hooks;
    this.tab = 'sources';
    this.tabs = h('div', { class: 'tabs' });
    this.body = h('div', { class: 'lib-body' });
    root.append(this.tabs, this.body);
    store.addEventListener('change', () => this.render());
    store.addEventListener('media', () => this.render());
    ui.addEventListener('select', () => { if (this.tab === 'clips') this.render(); });
    this.render();
    this.refreshMedia();
    setInterval(() => this.pollJobs(), 1500);
  }

  async refreshMedia() {
    try {
      const list = await (await fetch('/api/media')).json();
      this.store.media = new Map(list.map((m) => [m.id, m]));
      this.store.emit('media');
      for (const m of list) {
        if (m.error) continue;
        if (!m.url && !m.jobs.some((j) => j.kind === 'proxy')) fetch(`/api/media/${m.id}/proxy`, { method: 'POST' }); // unplayable: proxy automatically
        if (!this.store.analysis.has(m.id)) this.loadAnalysis(m.id);
      }
    } catch (e) { console.warn(e); }
  }
  async loadAnalysis(id) {
    try {
      const r = await fetch(`/api/media/${id}/analysis`);
      if (r.status !== 200) return;
      const an = await r.json();
      an.peaksU8 = b64ToU8(an.peaks); delete an.peaks; delete an.env;
      this.store.analysis.set(id, an);
      this.store.beatCache.clear();
      this.store.emit('analysis', { id });
      if (this.tab === 'sources') this.render();
    } catch {}
  }
  async pollJobs() {
    const pending = [...this.store.media.values()].some((m) => (m.jobs && m.jobs.length) || (!this.store.analysis.has(m.id) && !m.error));
    if (!pending && !this.forcePoll) return;
    this.forcePoll = false;
    await this.refreshMedia();
  }

  setTab(t) { this.tab = t; this.render(); }

  render() {
    const counts = { sources: this.store.media.size, clips: this.store.p.clips.length };
    this.tabs.replaceChildren(...[['sources', 'Sources'], ['clips', 'Clips'], ['looks', 'Looks'], ['transitions', 'Transitions']].map(([id, label]) =>
      h('button', { class: 'tab' + (this.tab === id ? ' on' : ''), onclick: () => this.setTab(id) }, label + (counts[id] != null ? ` ${counts[id]}` : ''))));
    const st = this.body.scrollTop;
    this.body.replaceChildren(...this[this.tab]());
    this.body.scrollTop = st;
  }

  sources() {
    const list = [...this.store.media.values()];
    const head = h('div', { class: 'lib-head' },
      h('button', { class: 'btn', title: 'Re-scan the media folder', onclick: () => this.refreshMedia() }, 'Rescan'),
      h('button', { class: 'btn', title: 'Make fast-seeking 720p copies of every file. Recommended for long YouTube rips: scrubbing and short loops get much snappier.',
        onclick: async () => { for (const m of list) if (!m.hasProxy) await fetch(`/api/media/${m.id}/proxy`, { method: 'POST' }); this.forcePoll = true; toast('Proxies queued.'); } }, 'Proxy all'));
    if (!list.length) return [head, h('div', { class: 'empty' }, 'No media found. Put video or audio files in the media folder (shown at the bottom of this window) and click Rescan.')];
    return [head, ...list.map((m) => {
      const an = this.store.analysis.get(m.id);
      const job = m.jobs && m.jobs[0];
      const badges = [];
      if (m.video) badges.push(`${m.video.width}×${m.video.height}`);
      else badges.push('audio');
      if (m.video && !m.audio) badges.push('silent');
      if (an && an.bpm) badges.push(`${Math.round(an.bpm)} bpm`);
      if (m.hasProxy) badges.push('proxy');
      const status = m.error ? h('span', { class: 'bad' }, 'unreadable') : job ? h('span', { class: 'job' }, `${job.kind} ${Math.round(job.progress * 100)}%`) : !m.url ? h('span', { class: 'bad' }, 'needs proxy') : null;
      return h('div', { class: 'row src' + (this.hooks.currentSource() === m.id ? ' on' : ''), title: m.rel, onclick: () => this.hooks.openSource(m.id) },
        m.video ? h('img', { class: 'thumb', loading: 'lazy', src: `/api/media/${m.id}/thumb` }) : h('div', { class: 'thumb audio' }, '♪'),
        h('div', { class: 'meta' }, h('div', { class: 'name' }, m.name), h('div', { class: 'sub' }, fmtTime(m.duration), ' · ', badges.join(' · '), ' ', status)),
        !m.hasProxy && !job && !m.error ? h('button', { class: 'btn tiny', title: 'Make a fast-seeking proxy of this file', onclick: (e) => { e.stopPropagation(); fetch(`/api/media/${m.id}/proxy`, { method: 'POST' }); this.forcePoll = true; } }, 'Proxy') : null);
    })];
  }

  clips() {
    const clips = this.store.p.clips;
    if (!clips.length) return [h('div', { class: 'empty' }, 'No clips yet. Open a source, mark a section with I and O (or drag on the waveform), then press N. Clips are reusable: drag one onto the timeline as many times as you like.')];
    const uses = new Map();
    for (const it of this.store.p.items) if (it.clipId) uses.set(it.clipId, (uses.get(it.clipId) || 0) + 1);
    return clips.map((c) => {
      const src = this.store.source(c.sourceId);
      const row = h('div', {
        class: 'row clip' + (ui.selClipId === c.id ? ' on' : ''), draggable: true, title: 'Drag onto a lane. Double-click to re-open in the source viewer.',
        onclick: () => ui.select([], { clip: c.id }),
        ondblclick: () => this.hooks.openClip(c.id),
        ondragstart: (e) => { ui.dragPayload = { kind: 'clip', id: c.id }; e.dataTransfer.setData('text/plain', c.name); e.dataTransfer.effectAllowed = 'copy'; },
        ondragend: () => { ui.dragPayload = null; },
      },
        h('div', { class: 'swatch', style: { background: c.color } }),
        src && src.video ? h('img', { class: 'thumb small', loading: 'lazy', src: `/api/media/${c.sourceId}/thumb?t=${(c.in + (c.out - c.in) * 0.3).toFixed(1)}` }) : h('div', { class: 'thumb small audio' }, '♪'),
        h('div', { class: 'meta' }, h('div', { class: 'name' }, c.name),
          h('div', { class: 'sub' }, `${(c.out - c.in).toFixed(2)}s`, c.reverse ? ' · reversed' : '', c.mode !== 'loop' ? ` · ${c.mode}` : '', (c.speed || 1) !== 1 ? ` · ×${c.speed}` : '', uses.get(c.id) ? ` · used ${uses.get(c.id)}×` : '')),
        h('button', { class: 'btn tiny', title: 'Add at the playhead', onclick: (e) => { e.stopPropagation(); this.hooks.appendClip(c.id); } }, '+'));
      return row;
    });
  }

  palette(defs, kind, hint) {
    const groups = new Map();
    for (const d of defs) { if (!groups.has(d.group)) groups.set(d.group, []); groups.get(d.group).push(d); }
    const out = [h('div', { class: 'hint' }, hint)];
    for (const [g, list] of groups) {
      out.push(h('div', { class: 'group' }, g));
      for (const d of list) out.push(h('div', {
        class: 'row pal', draggable: true, title: d.desc,
        ondragstart: (e) => { ui.dragPayload = { kind, id: d.id }; e.dataTransfer.setData('text/plain', d.name); e.dataTransfer.effectAllowed = 'copy'; },
        ondragend: () => { ui.dragPayload = null; },
        ondblclick: () => this.hooks.applyPalette(kind, d.id),
      }, h('div', { class: 'swatch', style: { background: kind === 'look' ? lookColor(d.id) : '#444' } }),
        h('div', { class: 'meta' }, h('div', { class: 'name' }, d.name, d.feedback ? h('span', { class: 'tag' }, 'feedback') : null), h('div', { class: 'sub wrap' }, d.desc))));
    }
    return out;
  }
  looks() { return this.palette(LOOKS, 'look', 'Drag onto the LOOK lane to grade the whole picture (overlap two looks to morph between them), or onto a video item to affect just that item. Double-click applies to the selection.'); }
  transitions() { return this.palette(TRANSITIONS, 'trans', 'Overlap two items on the same lane to create a transition, then drag one of these onto the overlap. Double-click applies to the selected transition. T cycles, Shift+T picks at random.'); }
}
