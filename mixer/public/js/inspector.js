// Right panel: edits whatever is selected (transition, timeline item, clip) or the project.

import { ui, h, fmtTime, toast } from './ui.js';
import { LOOKS, LOOK_BY_ID } from './shaders/looks.js';
import { TRANSITIONS, TRANSITION_BY_ID } from './shaders/transitions.js';
import { LANE_BY_ID, BLEND_MODES, CLIP_COLORS, makeLook, makeTrans, defaultParams, itemEnd, lowerBound, randomLook, DRIFT_SPEC } from './model.js';
import { XFADES } from './media.js';
import { matchColor } from './matchui.js';

export class Inspector {
  constructor(root, store, hooks) {
    this.root = root; this.store = store; this.hooks = hooks;
    this.live = false;
    store.addEventListener('change', () => { if (!this.live) this.render(); });
    store.addEventListener('jobs', () => this.render());
    ui.addEventListener('select', () => this.render());
    this.render();
  }

  // --- field builders ---
  // Live edits mutate directly; one undo step is committed when the control is released.
  begin() { if (!this.live) { this.live = true; this.before = this.store.snapshot(); } }
  end(label) { if (this.live) { this.live = false; this.store.commit(this.before, label); } }

  slider(label, obj, key, spec, title) {
    const val = () => (obj[key] !== undefined ? obj[key] : spec.def);
    const step = spec.int ? 1 : (spec.step || (spec.max - spec.min) / 400);
    const num = h('span', { class: 'num' }, fmt(val(), spec));
    const input = h('input', {
      type: 'range', min: spec.min, max: spec.max, step, value: val(),
      oninput: () => { this.begin(); obj[key] = spec.int ? Math.round(+input.value) : +input.value; num.textContent = fmt(obj[key], spec); this.store.beatCache.clear(); this.hooks.redraw(); },
      onchange: () => this.end('edit ' + label),
      ondblclick: () => { this.begin(); obj[key] = spec.def; this.end('reset ' + label); },
    });
    return h('label', { class: 'field', title: title || 'Double-click to reset' }, h('span', { class: 'lab' }, label), input, num);
  }
  select(label, value, options, onchange, title) {
    const sel = h('select', { onchange: () => onchange(sel.value) }, options.map((o) => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v, selected: String(v) === String(value) }, l); }));
    return h('label', { class: 'field', title }, h('span', { class: 'lab' }, label), sel);
  }
  check(label, value, onchange, title) {
    const c = h('input', { type: 'checkbox', checked: !!value, onchange: () => onchange(c.checked) });
    return h('label', { class: 'field check', title }, c, h('span', {}, label));
  }
  number(label, value, onchange, { min = 0, step = 0.1, title } = {}) {
    const i = h('input', { type: 'number', value: +(+value).toFixed(3), min, step, onchange: () => { const v = parseFloat(i.value); if (isFinite(v)) onchange(Math.max(min, v)); } });
    return h('label', { class: 'field', title }, h('span', { class: 'lab' }, label), i);
  }
  text(label, value, onchange) {
    const i = h('input', { type: 'text', value, onchange: () => onchange(i.value) });
    return h('label', { class: 'field' }, h('span', { class: 'lab' }, label), i);
  }
  paramSliders(def, params) {
    return Object.entries(def.params || {}).filter(([, spec]) => !spec.hidden).map(([k, spec]) => this.slider(k, params, k, spec));
  }
  driftSliders(look) {
    if ((LOOK_BY_ID[look.type] || {}).fixed) return [];
    return [this.slider('drift', look, 'drift', DRIFT_SPEC, 'How far this effect\'s values glide, once and slowly, from the start of the clip to its end. 0 = fixed.')];
  }
  ch(label, fn) { return (v) => this.store.change(label, () => fn(v)); }

  render() {
    const s = this.store;
    let kids;
    const items = [...ui.sel].map((id) => s.item(id)).filter(Boolean);
    if (ui.selTrans && s.item(ui.selTrans)) kids = this.transPanel(s.item(ui.selTrans));
    else if (items.length === 1) kids = this.itemPanel(items[0]);
    else if (items.length > 1) kids = this.multiPanel(items);
    else if (ui.selClipId && s.clip(ui.selClipId)) kids = [h('div', { class: 'panel-title' }, 'Clip'), ...this.clipFields(s.clip(ui.selClipId), true)];
    else kids = this.projectPanel();
    const st = this.root.scrollTop;
    this.root.replaceChildren(...kids.flat().filter(Boolean));
    this.root.scrollTop = st;
  }

  // ----- transition -----
  transPanel(item) {
    const s = this.store;
    const isLook = item.lane === 'LOOK';
    const tr = item.trans || (item.trans = makeTrans('crossfade'));
    const def = TRANSITION_BY_ID[tr.type] || TRANSITION_BY_ID.crossfade;
    const ov = this.hooks.overlapOf(item);
    const beat = this.hooks.beatPeriod(item.start);
    const setType = (type) => s.change('set transition', () => { item.trans = { ...makeTrans(type), beatLock: tr.beatLock }; });
    return [
      h('div', { class: 'panel-title' }, isLook ? 'Look morph' : 'Transition'),
      h('div', { class: 'hint' }, def.desc),
      this.select('type', tr.type, TRANSITIONS.map((t) => [t.id, `${t.group} · ${t.name}`]), setType),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn', title: 'Previous (Shift+,)', onclick: () => this.hooks.cycleTrans(-1) }, '‹ prev'),
        h('button', { class: 'btn', title: 'Next (T)', onclick: () => this.hooks.cycleTrans(1) }, 'next ›'),
        h('button', { class: 'btn', title: 'Random (Shift+T)', onclick: () => this.hooks.cycleTrans(0) }, 'random'),
        h('button', { class: 'btn primary', title: 'Play this transition on repeat', onclick: () => this.hooks.audition(item) }, 'audition')),
      this.paramSliders(def, tr.params),
      this.check('step on beats', tr.beatLock, this.ch('beat lock', (v) => { tr.beatLock = v; }), 'Instead of moving smoothly, the transition advances one step on each beat of the audio lanes.'),
      h('div', { class: 'group' }, 'Length'),
      ov ? h('div', { class: 'hint' }, `Overlap ${(ov.end - ov.start).toFixed(2)}s` + (beat ? ` ≈ ${((ov.end - ov.start) / beat).toFixed(1)} beats` : '')) : h('div', { class: 'hint' }, 'These two items no longer overlap.'),
      h('div', { class: 'btnrow' }, [1, 2, 4, 8, 16, 32].map((n) => h('button', { class: 'btn', title: `Set the overlap to ${n} beat${n > 1 ? 's' : ''}`, onclick: () => this.hooks.setOverlap(item, n * (beat || 0.5)) }, String(n))), h('span', { class: 'sub' }, 'beats')),
      ov ? this.number('seconds', ov.end - ov.start, (v) => this.hooks.setOverlap(item, v), { min: 0.05 }) : null,
    ];
  }

  // ----- item -----
  itemPanel(item) {
    const s = this.store, lane = LANE_BY_ID[item.lane];
    const out = [h('div', { class: 'panel-title' }, lane.kind === 'look' ? 'Look' : lane.kind === 'audio' ? 'Audio item' : 'Video item')];
    out.push(h('div', { class: 'two' },
      this.number('start', item.start, this.ch('move', (v) => { item.start = v; })),
      this.number('length', item.dur, this.ch('length', (v) => { item.dur = Math.max(0.05, v); }), { min: 0.05 })));
    if (lane.kind === 'look') {
      const def = LOOK_BY_ID[item.look.type];
      out.push(h('div', { class: 'hint' }, def.desc),
        this.select('look', item.look.type, LOOKS.map((l) => [l.id, `${l.group} · ${l.name}`]), this.ch('set look', (v) => { item.look = makeLook(v); })),
        this.paramSliders(def, item.look.params), this.driftSliders(item.look),
        h('div', { class: 'btnrow' }, h('button', { class: 'btn', title: 'Swap in a random look with random settings', onclick: this.ch('random look', () => { item.look = randomLook(item.look.type); }) }, '⚄ random look')));
      return out;
    }
    const spec01 = { min: 0, max: 1, def: 1 };
    if (lane.kind === 'video') {
      out.push(
        this.slider('opacity', item, 'opacity', spec01),
        this.select('blend', item.blend || 'normal', BLEND_MODES, this.ch('blend', (v) => { item.blend = v; }), 'How this layer combines with the lanes below it. Most useful on V2.'),
        this.select('fit', item.fit || 'cover', [['cover', 'fill frame (crop)'], ['contain', 'fit inside (bars)']], this.ch('fit', (v) => { item.fit = v; })),
        this.check('mirror horizontally', item.flipX, this.ch('flip', (v) => { item.flipX = v; })));
    } else {
      out.push(this.slider('gain', item, 'gain', { min: 0, max: 2, def: 1 }),
        this.select('crossfade', item.xfade || 'equal', XFADES, this.ch('xfade', (v) => { item.xfade = v; }), 'Curve used when this item overlaps the one before it on the same lane.'));
    }
    out.push(h('div', { class: 'two' },
      this.number('fade in', item.fadeIn || 0, this.ch('fade in', (v) => { item.fadeIn = v; })),
      this.number('fade out', item.fadeOut || 0, this.ch('fade out', (v) => { item.fadeOut = v; }))));
    out.push(h('div', { class: 'btnrow' },
      h('button', { class: 'btn', title: 'Split at the playhead (S)', onclick: () => this.hooks.split() }, 'Split'),
      h('button', { class: 'btn', title: 'Duplicate right after (Cmd/Ctrl+D)', onclick: () => this.hooks.duplicate() }, 'Duplicate'),
      item.link ? h('button', { class: 'btn', title: 'Stop this item moving together with its partner', onclick: this.ch('unlink', () => { const l = item.link; for (const i of s.p.items) if (i.link === l) delete i.link; }) }, 'Unlink') : null,
      h('button', { class: 'btn danger', onclick: () => this.hooks.del() }, 'Delete')));

    if (lane.kind === 'video') {
      out.push(h('div', { class: 'group' }, 'Effects on this item'));
      (item.fx || []).forEach((fx, i) => {
        const def = LOOK_BY_ID[fx.type]; if (!def) return;
        out.push(h('div', { class: 'fx' },
          h('div', { class: 'fx-head' },
            this.check(def.name, fx.on !== false, this.ch('toggle fx', (v) => { fx.on = v; })),
            h('button', { class: 'btn tiny', title: 'Move up', onclick: this.ch('reorder fx', () => { if (i > 0) item.fx.splice(i - 1, 0, item.fx.splice(i, 1)[0]); }) }, '↑'),
            h('button', { class: 'btn tiny', title: 'Remove', onclick: this.ch('remove fx', () => { item.fx.splice(i, 1); }) }, '×')),
          fx.type === 'match' ? this.matchRow(item, fx) : null,
          this.paramSliders(def, fx.params), this.driftSliders(fx)));
      });
      const add = h('select', { onchange: () => { if (add.value) s.change('add fx', () => { (item.fx = item.fx || []).push(makeLook(add.value)); }); } },
        h('option', { value: '' }, '+ add effect…'), LOOKS.filter((l) => l.id !== 'none').map((l) => h('option', { value: l.id }, `${l.group} · ${l.name}`)));
      out.push(h('label', { class: 'field' }, add, h('button', { class: 'btn', title: 'Add a random effect with random settings', onclick: this.ch('random fx', () => { (item.fx = item.fx || []).push(randomLook()); }) }, '⚄ random')));
    }
    const clip = s.clip(item.clipId);
    if (clip) out.push(h('div', { class: 'group' }, 'Clip (shared by every use)'), ...this.clipFields(clip, false));
    return out;
  }

  // "Match to [clip] [Match]" for a Color Match effect.
  matchRow(item, fx) {
    const s = this.store;
    const others = s.p.clips.filter((c) => c.id !== item.clipId && c.hasVideo !== false);
    if (!others.length) return h('div', { class: 'hint' }, 'Add the clip you want to match to (the reference) to this project first.');
    if (!fx.ref || !s.clip(fx.ref)) fx.ref = others[0].id;
    const btn = h('button', { class: 'btn primary', title: 'Read the colors of both clips and grade this one to match', onclick: async () => {
      btn.disabled = true;
      try { await matchColor(s, item, fx, fx.ref, (p) => { btn.textContent = `reading… ${Math.round(p * 100)}%`; }); toast('Matched. Fine-tune with the sliders below.'); }
      catch (e) { toast(e.message || String(e), 5000); btn.disabled = false; btn.textContent = 'Match'; }
    } }, fx.matched ? 'Match again' : 'Match');
    return [this.select('match to', fx.ref, others.map((c) => [c.id, c.name]), this.ch('match ref', (v) => { fx.ref = v; fx.matched = false; }), 'The clip whose color this one should take on'),
      h('div', { class: 'btnrow' }, btn, fx.matched ? null : h('span', { class: 'sub' }, 'not matched yet'))];
  }

  multiPanel(items) {
    return [h('div', { class: 'panel-title' }, `${items.length} items`),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn', onclick: () => this.hooks.split() }, 'Split at playhead'),
        h('button', { class: 'btn', onclick: () => this.hooks.duplicate() }, 'Duplicate'),
        h('button', { class: 'btn', title: 'Make these move together', onclick: this.ch('link', () => { const l = 'l' + Date.now().toString(36); for (const i of items) i.link = l; }) }, 'Link'),
        h('button', { class: 'btn danger', onclick: () => this.hooks.del() }, 'Delete'))];
  }

  // ----- clip -----
  clipFields(clip, full) {
    const s = this.store;
    const len = clip.out - clip.in;
    const rev = this.hooks.reverseState(clip);
    const uses = s.p.items.filter((i) => i.clipId === clip.id).length;
    return [
      this.text('name', clip.name, this.ch('rename clip', (v) => { clip.name = v || clip.name; })),
      h('div', { class: 'hint' }, `${fmtTime(clip.in, true)} → ${fmtTime(clip.out, true)} · ${len.toFixed(2)}s source · plays ${(len / (clip.speed || 1)).toFixed(2)}s`),
      this.slider('speed', clip, 'speed', { min: 0.1, max: 4, def: 1, step: 0.01 }, 'Playback speed. Double-click to reset to 1.'),
      h('div', { class: 'btnrow' }, [0.25, 0.5, 1, 2].map((v) => h('button', { class: 'btn' + (clip.speed === v ? ' on' : ''), onclick: this.ch('speed', () => { clip.speed = v; }) }, '×' + v))),
      this.select('when it ends', clip.mode || 'loop', [['loop', 'loop'], ['pingpong', 'ping-pong (forward, then backward)'], ['once', 'hold last frame']], this.ch('mode', (v) => { clip.mode = v; })),
      this.check('play in reverse', clip.reverse, this.ch('reverse', (v) => { clip.reverse = v; })),
      rev ? h('div', { class: 'hint' }, rev) : null,
      this.check('keep pitch when speed changes', clip.keepPitch, this.ch('pitch', (v) => { clip.keepPitch = v; }), 'Off = pitch follows speed, like a turntable.'),
      h('div', { class: 'swatches' }, CLIP_COLORS.map((c) => h('button', { class: 'swatch' + (clip.color === c ? ' on' : ''), style: { background: c }, onclick: this.ch('color', () => { clip.color = c; }) }))),
      h('div', { class: 'btnrow' },
        h('button', { class: 'btn', title: 'Re-open in the source viewer to change in/out', onclick: () => this.hooks.openClip(clip.id) }, 'Edit range'),
        h('button', { class: 'btn', title: 'Copy this clip so you can change it without affecting other uses', onclick: () => this.hooks.forkClip(clip) }, 'Make unique'),
        full ? h('button', { class: 'btn', onclick: () => this.hooks.appendClip(clip.id) }, 'Add at playhead') : null,
        full ? h('button', { class: 'btn danger', title: uses ? `Also removes its ${uses} use(s) on the timeline` : '', onclick: () => { s.change('delete clip', (p) => { p.items = p.items.filter((i) => i.clipId !== clip.id); p.clips = p.clips.filter((c) => c.id !== clip.id); }); ui.select([]); } }, 'Delete clip') : null),
    ];
  }

  // ----- project -----
  projectPanel() {
    const s = this.store, p = s.p;
    const res = `${p.width}x${p.height}`;
    return [
      h('div', { class: 'panel-title' }, 'Project'),
      this.text('name', p.name, (v) => this.hooks.renameProject(v)),
      this.select('picture', res, [['1280x720', '1280 × 720'], ['1920x1080', '1920 × 1080'], ['960x720', '960 × 720 (4:3)'], ['1080x1080', '1080 × 1080']], this.ch('resolution', (v) => { [p.width, p.height] = v.split('x').map(Number); })),
      this.select('frame rate', p.fps, [24, 25, 30, 50, 60], this.ch('fps', (v) => { p.fps = +v; }), 'Used when recording.'),
      this.check('snap to beats and edges', p.settings.snap, this.ch('snap', (v) => { p.settings.snap = v; }), 'Hold Cmd/Ctrl while dragging to flip this temporarily.'),
      this.check('random effect on every clip added', p.settings.autoFx, this.ch('auto fx', (v) => { p.settings.autoFx = v; }), 'Each clip gets a random effect with gently drifting values when you add it. You can re-roll or remove it afterwards.'),
      this.check('new video items bring their audio', p.settings.linkAudio, this.ch('link audio', (v) => { p.settings.linkAudio = v; })),
      this.select('new transitions', p.settings.defaultTrans, TRANSITIONS.map((t) => [t.id, t.name]), this.ch('default transition', (v) => { p.settings.defaultTrans = v; })),
      this.select('new look morphs', p.settings.defaultMorph, TRANSITIONS.map((t) => [t.id, t.name]), this.ch('default morph', (v) => { p.settings.defaultMorph = v; })),
      h('div', { class: 'group' }, 'Keys'),
      h('div', { class: 'keys' }, [
        ['Space', 'play / pause'], ['I  O', 'mark in / out in the source'], ['N', 'make clip from marks'], ['S', 'split at playhead'],
        ['T  ⇧T', 'next / random transition'], ['⌘D', 'duplicate'], ['⌫', 'delete'], ['⌘Z  ⇧⌘Z', 'undo / redo'],
        ['←  →', 'step a frame (⇧ = 1s)'], ['+  −  F', 'zoom timeline / fit'], ['Home', 'go to start'], ['P', 'full-screen playback'],
      ].map(([k, d]) => h('div', {}, h('kbd', {}, k), ' ', d))),
    ];
  }
}

function fmt(v, spec) { return spec.int ? String(Math.round(v)) : Math.abs(spec.max - spec.min) < 0.2 ? (+v).toFixed(3) : (+v).toFixed(2); }
