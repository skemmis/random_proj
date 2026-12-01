// Set view: the simple default. A row of base clips (their audio plays in full), each with
// a stack of visuals the auto-mixer cuts in. The timeline shows what was built.

import { ui, h, fmtTime, toast } from './ui.js';
import { uid, itemEnd, randomLook, LANE_BY_ID } from './model.js';
import { LOOK_BY_ID } from './shaders/looks.js';
import { TRANSITION_BY_ID } from './shaders/transitions.js';

export class SetView {
  constructor(root, store, hooks) {
    this.root = root; this.store = store; this.hooks = hooks;
    this.selected = null;
    this.bars = new Map();
    store.addEventListener('change', () => this.render());
    store.addEventListener('media', () => this.render());
    store.addEventListener('analysis', () => this.onAnalysis());
    root.addEventListener('dragover', (e) => { if (ui.dragPayload) e.preventDefault(); });
    this.render();
  }
  get set() { return this.store.p.set; }

  // Beat grids arrive after the first build; rebuild quietly so cuts land on beats.
  onAnalysis() {
    if (!this.set.bases.length) return;
    clearTimeout(this.anTimer);
    this.anTimer = setTimeout(() => this.store.change('set', () => {}), 300);
  }

  // ----- operations (each is one undo step; the store rebuilds the timeline) -----
  addBase(clipId, index = this.set.bases.length) {
    const clip = this.store.clip(clipId); if (!clip) return;
    if (clip.hasAudio === false) toast('That clip has no sound. It will play silently as a base; you may want it as a visual instead.', 4500);
    const base = { id: uid('b'), clipId, visuals: [], seed: Math.floor(Math.random() * 1e6), share: 0.6, fx: this.autoFx(clip) };
    this.store.change('set', (p) => { p.set.bases.splice(index, 0, base); });
    this.selected = base.id; this.render();
  }
  addVisual(baseId, clipId) {
    const clip = this.store.clip(clipId); if (!clip) return;
    if (clip.hasVideo === false) return toast('That clip has no picture, so it cannot be a visual.');
    this.store.change('set', (p) => { const b = p.set.bases.find((x) => x.id === baseId); if (b) { b.visuals.push({ id: uid('v'), clipId, fx: this.autoFx(clip) }); b.custom = false; } });
  }
  autoFx(clip) { return this.store.p.settings.autoFx !== false && clip.hasVideo !== false ? [randomLook()] : []; }
  // entry is a base or one of its visuals; mode: 'roll' picks a new random effect, 'clear' removes it
  setFx(baseId, vid, mode) {
    this.store.change('set', (p) => {
      const b = p.set.bases.find((x) => x.id === baseId); if (!b) return;
      const e = vid ? b.visuals.find((v) => v.id === vid) : b; if (!e) return;
      e.fx = mode === 'clear' ? [] : [randomLook(e.fx && e.fx[0] && e.fx[0].type)];
      b.custom = false;
    });
  }
  fxChip(baseId, vid, fx) {
    const cur = fx && fx[0]; const def = cur && LOOK_BY_ID[cur.type];
    return h('span', { class: 'fxchip' },
      h('button', { title: 'Roll a different random effect for this clip', onclick: (e) => { e.stopPropagation(); this.setFx(baseId, vid, 'roll'); } }, '⚄ ', def ? def.name : 'no effect'),
      def ? h('button', { title: 'Remove the effect', onclick: (e) => { e.stopPropagation(); this.setFx(baseId, vid, 'clear'); } }, '×') : null);
  }
  clearManual() {
    this.store.change('set', (p) => { p.items = p.items.filter((i) => i.baseId); });
  }
  removeVisual(baseId, vid) { this.store.change('set', (p) => { const b = p.set.bases.find((x) => x.id === baseId); b.visuals = b.visuals.filter((v) => v.id !== vid); b.custom = false; }); }
  moveVisual(baseId, vid, dir) {
    this.store.change('set', (p) => { const b = p.set.bases.find((x) => x.id === baseId); const i = b.visuals.findIndex((v) => v.id === vid); const j = i + dir; if (i < 0 || j < 0 || j >= b.visuals.length) return; [b.visuals[i], b.visuals[j]] = [b.visuals[j], b.visuals[i]]; b.custom = false; });
  }
  removeBase(baseId) { this.store.change('set', (p) => { p.set.bases = p.set.bases.filter((x) => x.id !== baseId); p.items = p.items.filter((i) => i.baseId !== baseId); }); }
  moveBase(baseId, index) {
    this.store.change('set', (p) => {
      const i = p.set.bases.findIndex((x) => x.id === baseId); if (i < 0) return;
      const [b] = p.set.bases.splice(i, 1);
      p.set.bases.splice(index > i ? index - 1 : index, 0, b);
    });
  }
  reroll(baseId) { this.store.change('set', (p) => { const b = p.set.bases.find((x) => x.id === baseId); b.seed = Math.floor(Math.random() * 1e6); b.custom = false; }); }
  setShare(baseId, v) { this.store.change('set', (p) => { const b = p.set.bases.find((x) => x.id === baseId); b.share = v; b.custom = false; }); }

  dropOn(e, target) {
    e.preventDefault(); e.stopPropagation();
    const pay = ui.dragPayload; ui.dragPayload = null;
    this.root.querySelectorAll('.over').forEach((n) => n.classList.remove('over'));
    if (!pay) return;
    if (target.base && pay.kind === 'clip') this.addVisual(target.base, pay.id);
    else if (target.index != null && pay.kind === 'clip') this.addBase(pay.id, target.index);
    else if (target.index != null && pay.kind === 'base') this.moveBase(pay.id, target.index);
    else if (target.base && pay.kind === 'base' && pay.id !== target.base) this.moveBase(pay.id, this.set.bases.findIndex((b) => b.id === target.base));
  }
  zone(el, target, accepts) {
    el.addEventListener('dragover', (e) => { const p = ui.dragPayload; if (p && accepts.includes(p.kind)) { e.preventDefault(); e.stopPropagation(); el.classList.add('over'); } });
    el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('over'); });
    el.addEventListener('drop', (e) => this.dropOn(e, target));
    return el;
  }

  thumb(clip, cls = 'thumb small') {
    const src = clip && this.store.source(clip.sourceId);
    return src && src.video ? h('img', { class: cls, loading: 'lazy', draggable: false, src: `/api/media/${clip.sourceId}/thumb?t=${(clip.in + (clip.out - clip.in) * 0.3).toFixed(1)}` }) : h('div', { class: cls + ' audio' }, '♪');
  }

  render() {
    const s = this.store, bases = this.set.bases;
    this.bars.clear();
    const kids = [];
    if (!bases.length) {
      kids.push(this.zone(h('div', { class: 'set-empty' },
        h('div', { class: 'big' }, 'Drop a clip here to start the set'),
        h('div', {}, 'Base clips play one after another with their full sound. Then drop more clips onto a base to layer them in as visuals: the mixer cuts between them and picks the transitions. Make clips first in the Source viewer (drag on the waveform, press N).')),
      { index: 0 }, ['clip']));
      this.root.replaceChildren(...kids);
      return;
    }
    const manual = s.p.items.filter((i) => !i.baseId);
    if (manual.length) {
      const snd = manual.filter((i) => LANE_BY_ID[i.lane].kind === 'audio').length;
      kids.push(h('div', { class: 'set-note' },
        h('div', {}, `This project also has ${manual.length} item${manual.length > 1 ? 's' : ''} placed by hand in the timeline` + (snd ? `, ${snd} with sound, which play${snd > 1 ? '' : 's'} on top of the set.` : '.')),
        h('button', { class: 'btn tiny', onclick: () => this.hooks.setView('timeline') }, 'Show timeline'),
        h('button', { class: 'btn tiny danger', title: 'Remove everything that was not built from the set. Undo brings it back.', onclick: () => this.clearManual() }, 'Remove them')));
    }
    bases.forEach((b, idx) => {
      kids.push(this.gap(idx, b));
      kids.push(this.card(b, idx));
    });
    kids.push(this.zone(h('div', { class: 'set-add' }, h('div', {}, '+'), h('div', { class: 'sub' }, 'Drop a clip to add the next base')), { index: bases.length }, ['clip', 'base']));
    const sl = this.root.scrollLeft;
    this.root.replaceChildren(...kids);
    this.root.scrollLeft = sl;
  }

  // Between two bases: drop target for inserting, and the crossfade that was built.
  gap(idx, base) {
    const first = s_firstVideo(this.store, base.id);
    const kids = [];
    if (idx > 0 && base.inLen > 0.05) {
      const def = first && first.trans && TRANSITION_BY_ID[first.trans.type];
      kids.push(h('button', { class: 'xf', title: 'The crossfade between these two bases. Click to open it in the timeline.', onclick: () => first ? this.hooks.showTransition(first.id) : this.hooks.showRange(base.builtStart, base.builtStart + base.inLen) },
        h('div', { class: 'x' }, '⤫'), h('div', {}, `${base.inLen.toFixed(1)}s`), def ? h('div', { class: 'sub' }, def.name) : null));
    }
    return this.zone(h('div', { class: 'set-gap' + (idx === 0 ? ' first' : '') }, kids), { index: idx }, ['clip', 'base']);
  }

  card(b, idx) {
    const s = this.store, clip = s.clip(b.clipId);
    const an = clip && s.analysis.get(clip.sourceId);
    const items = s.p.items.filter((i) => i.baseId === b.id && i.lane === 'V1').sort((x, y) => x.start - y.start);
    const t0 = b.builtStart || 0, D = b.builtDur || 1;
    const hasVid = clip && clip.hasVideo !== false, hasVidHead = hasVid;
    // Mini map of what the mixer built: segments and the transitions between them.
    const bar = h('div', { class: 'mixbar', title: 'What the mixer built. Click to jump there.', onclick: (e) => { const r = bar.getBoundingClientRect(); this.hooks.seek(t0 + ((e.clientX - r.left) / r.width) * D); } });
    for (const it of items) {
      const c = s.clip(it.clipId);
      bar.append(h('div', { class: 'seg', style: { left: `${((it.start - t0) / D) * 100}%`, width: `${(it.dur / D) * 100}%`, background: c ? c.color : '#555', opacity: it.clipId === b.clipId ? 0.55 : 1 } }));
    }
    for (let i = 1; i < items.length; i++) {
      const it = items[i], prev = items[i - 1];
      const mid = (it.start + Math.min(itemEnd(prev), itemEnd(it))) / 2;
      const def = it.trans && TRANSITION_BY_ID[it.trans.type];
      bar.append(h('button', { class: 'cut', style: { left: `${((mid - t0) / D) * 100}%` }, title: `${def ? def.name : 'Transition'} · ${(itemEnd(prev) - it.start).toFixed(1)}s. Click to open in the timeline.`, onclick: (e) => { e.stopPropagation(); this.hooks.showTransition(it.id); } }));
    }
    const head = h('div', { class: 'ph' }); bar.append(head);
    this.bars.set(b.id, { bar, head, t0, D });

    const visuals = b.visuals.map((v, i) => {
      const vc = s.clip(v.clipId);
      return h('div', { class: 'vis', title: vc ? vc.name : 'missing clip' },
        h('div', { class: 'swatch', style: { background: vc ? vc.color : '#555' } }), this.thumb(vc),
        h('div', { class: 'meta' }, h('div', { class: 'name' }, vc ? vc.name : '(missing)'), h('div', { class: 'sub' }, vc ? `${((vc.out - vc.in) / (vc.speed || 1)).toFixed(1)}s ` : '', this.fxChip(b.id, v.id, v.fx))),
        b.visuals.length > 1 ? h('button', { class: 'btn tiny', title: 'Earlier', onclick: () => this.moveVisual(b.id, v.id, -1) }, '↑') : null,
        h('button', { class: 'btn tiny', title: 'Remove this visual', onclick: () => this.removeVisual(b.id, v.id) }, '×'));
    });
    const share = hasVid && b.visuals.length ? h('label', { class: 'share', title: 'How much of this base is covered by the stacked visuals rather than its own picture.' },
      h('span', { class: 'sub' }, 'own picture'),
      h('input', { type: 'range', min: 0.1, max: 0.9, step: 0.05, value: b.share ?? 0.6, onchange: (e) => this.setShare(b.id, +e.target.value) }),
      h('span', { class: 'sub' }, 'visuals')) : null;

    const card = h('div', {
      class: 'set-card' + (this.selected === b.id ? ' on' : ''), draggable: true,
      ondragstart: (e) => { if (e.target !== card) return; ui.dragPayload = { kind: 'base', id: b.id }; e.dataTransfer.setData('text/plain', clip ? clip.name : 'base'); e.dataTransfer.effectAllowed = 'move'; },
      ondragend: () => { ui.dragPayload = null; },
      onclick: (e) => { if (e.target.closest('button,input')) return; this.selected = b.id; this.root.querySelectorAll('.set-card.on').forEach((n) => n.classList.remove('on')); card.classList.add('on'); },
    },
      h('div', { class: 'head' },
        h('div', { class: 'no' }, String(idx + 1)), this.thumb(clip, 'thumb'),
        h('div', { class: 'meta' }, h('div', { class: 'name' }, clip ? clip.name : '(missing clip)'),
          h('div', { class: 'sub' }, fmtTime(D), an && an.bpm ? ` · ${Math.round(an.bpm)} bpm` : '', ` · starts ${fmtTime(t0)}`, clip && clip.hasAudio === false ? h('span', { class: 'bad', title: 'This base has no sound. Bases are meant to carry the audio: use the audio clip as the base and stack this one on it as a visual.' }, ' · no sound') : null),
          hasVidHead ? h('div', { class: 'sub' }, this.fxChip(b.id, null, b.fx)) : null)),
      bar,
      h('div', { class: 'tools' },
        h('button', { class: 'btn tiny', title: 'Play from the start of this base', onclick: () => this.hooks.playFrom(t0) }, '▶'),
        h('button', { class: 'btn tiny', title: 'Let the mixer pick different transitions for this base', onclick: () => this.reroll(b.id) }, '⚄ re-roll'),
        h('button', { class: 'btn tiny', title: 'See and adjust this base in the timeline', onclick: () => this.hooks.showRange(t0, t0 + D) }, 'timeline'),
        b.custom ? h('button', { class: 'btn tiny on', title: 'You adjusted this base by hand in the timeline, so the mixer leaves it alone. Click to hand it back to the mixer (your adjustments are replaced).', onclick: () => this.reroll(b.id) }, 'hand-tuned ↺') : null,
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn tiny danger', title: 'Remove this base from the set', onclick: () => this.removeBase(b.id) }, '×')),
      h('div', { class: 'vis-list' }, visuals, h('div', { class: 'vis-hint' }, b.visuals.length ? 'Drop more clips to layer in' : 'Drop clips here to layer in as visuals (their sound is not used)')),
      share);
    return this.zone(card, { base: b.id }, ['clip']);
  }

  // Move the little playhead on the active card.
  tick(t) {
    for (const { head, t0, D } of this.bars.values()) {
      const f = (t - t0) / D;
      head.style.display = f >= 0 && f <= 1 ? '' : 'none';
      if (f >= 0 && f <= 1) head.style.left = `${f * 100}%`;
    }
  }
}

function s_firstVideo(store, baseId) {
  return store.p.items.filter((i) => i.baseId === baseId && i.lane === 'V1').sort((a, b) => a.start - b.start)[0];
}
