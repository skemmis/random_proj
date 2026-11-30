// App glue: transport clock, render loop, keyboard, recording, and wiring between panels.

import { Store, newProject, LANE_BY_ID, itemEnd, uid, lowerBound, makeLook, makeTrans } from './model.js';
import { Engine } from './engine.js';
import { Playback } from './media.js';
import { Timeline } from './timeline.js';
import { SourceViewer } from './source.js';
import { Library } from './library.js';
import { Inspector } from './inspector.js';
import { SetView } from './setview.js';
import { LOOKS } from './shaders/looks.js';
import { TRANSITIONS } from './shaders/transitions.js';
import { ui, h, fmtTime, toast } from './ui.js';
import { audioSegments } from './exportplan.js';

const $ = (id) => document.getElementById(id);
const store = new Store();
const canvas = $('program');
let engine;
try { engine = new Engine(canvas, 1280, 720); }
catch (e) { $('stage').append(h('div', { class: 'empty' }, e.message)); throw e; }
const shaderErrors = engine.warmup(LOOKS, TRANSITIONS);
const playback = new Playback(store);

// ---------- transport ----------
const clock = { base: 0, t0: 0, loop: null };
function now() { return performance.now() / 1000; }
function play() {
  if (ui.playing) return;
  playback.ensureAudio();
  source.pause();
  if (ui.time >= store.duration() - 0.05 && !clock.loop) ui.time = 0;
  clock.base = ui.time; clock.t0 = now();
  ui.playing = true; ui.emit('transport');
}
function pause() {
  if (!ui.playing) return;
  ui.playing = false; playback.stopAll(); ui.emit('transport');
  if (recorder) stopRecording();
}
function toggle() { ui.playing ? pause() : play(); }
function seek(t) {
  ui.time = Math.max(0, t);
  clock.base = ui.time; clock.t0 = now();
  if (clock.loop && (ui.time < clock.loop[0] - 0.01 || ui.time > clock.loop[1])) { clock.loop = null; ui.emit('transport'); }
}

// ---------- hooks shared by panels ----------
const hooks = {
  seek, redraw: () => timeline.draw(),
  currentSource: () => source.sourceId,
  openSource: (id) => { source.open(id); library.render(); },
  openClip: (id) => { const c = store.clip(id); if (c) { pause(); source.open(c.sourceId, { in: c.in, out: c.out, clipId: c.id }); library.render(); } },
  appendClip: (id) => {
    const c = store.clip(id); if (!c) return;
    if (store.p.view === 'set') return setview.addBase(id);
    const made = store.placeClip(id, c.hasVideo === false ? 'A1' : 'V1', ui.time);
    ui.select(made.map((m) => m.id));
  },
  setView: (v) => setView(v),
  playFrom: (t) => { pause(); clock.loop = null; seek(t); play(); },
  showRange: (t0, t1) => {
    setView('timeline');
    const pad = Math.max(1, (t1 - t0) * 0.08);
    timeline.pps = Math.min(600, (timeline.w - 80) / (t1 - t0 + 2 * pad));
    timeline.scroll = Math.max(0, t0 - pad);
    timeline.draw();
  },
  showTransition: (itemId) => {
    const item = store.item(itemId); if (!item) return;
    const ov = hooks.overlapOf(item);
    const a = ov ? ov.start : item.start, b = ov ? ov.end : item.start + 2;
    hooks.showRange(Math.max(0, a - (b - a) * 2 - 2), b + (b - a) * 2 + 2);
    ui.select([item.id], { trans: ov ? item.id : null });
    pause(); seek(Math.max(0, a - 1));
  },
  overlapOf: (item) => timeline.overlaps(item.lane).find((o) => o.b.id === item.id),
  beatPeriod: (t) => {
    const b = store.allAudioBeats();
    if (b.length < 3) return null;
    const i = Math.min(b.length - 2, Math.max(1, lowerBound(b, t)));
    const iv = [];
    for (let k = Math.max(1, i - 4); k <= Math.min(b.length - 1, i + 4); k++) iv.push(b[k] - b[k - 1]);
    iv.sort((x, y) => x - y);
    return iv[iv.length >> 1];
  },
  setOverlap: (item, seconds) => {
    const prev = store.p.items.filter((i) => i.lane === item.lane && i.id !== item.id && i.start <= item.start).sort((a, b) => itemEnd(b) - itemEnd(a))[0];
    if (!prev) return toast('There is no earlier item on this lane to overlap with.');
    seconds = Math.min(seconds, prev.dur - 0.05, item.dur - 0.05);
    const delta = Math.max(0, itemEnd(prev) - seconds) - item.start;
    store.change('set overlap', (p) => { for (const i of p.items) if (i.id === item.id || (item.link && i.link === item.link)) i.start = Math.max(0, i.start + delta); });
  },
  cycleTrans: (dir) => {
    const item = store.item(ui.selTrans); if (!item) return;
    const i = TRANSITIONS.findIndex((t) => t.id === (item.trans && item.trans.type));
    const n = TRANSITIONS.length;
    let j = dir === 0 ? Math.floor(Math.random() * (n - 1)) + 1 : (i + dir + n) % n;
    if (dir === 0 && j === i) j = (j + 1) % n;
    if (TRANSITIONS[j].id === 'cut') j = (j + (dir < 0 ? n - 1 : 1)) % n;
    store.change('set transition', () => { item.trans = { ...makeTrans(TRANSITIONS[j].id), beatLock: item.trans && item.trans.beatLock }; });
    toast(TRANSITIONS[j].name, 900);
  },
  audition: (item) => {
    const ov = hooks.overlapOf(item); if (!ov) return;
    const pad = Math.min(3, Math.max(1, (ov.end - ov.start) * 0.5));
    clock.loop = [Math.max(0, ov.start - pad), ov.end + pad];
    pause(); seek(clock.loop[0]); clock.loop = [Math.max(0, ov.start - pad), ov.end + pad]; play();
  },
  applyPalette: (kind, id) => {
    if (kind === 'trans') {
      const item = store.item(ui.selTrans);
      if (!item) return toast('Select a transition (the hatched overlap) first.');
      store.change('set transition', () => { item.trans = { ...makeTrans(id), beatLock: item.trans && item.trans.beatLock }; });
    } else {
      const item = ui.sel.size === 1 ? store.item([...ui.sel][0]) : null;
      if (item && item.lane === 'LOOK') store.change('set look', () => { item.look = makeLook(id); });
      else if (item && LANE_BY_ID[item.lane].kind === 'video') store.change('add fx', () => { (item.fx = item.fx || []).push(makeLook(id)); });
      else { const it = store.placeLook(id, ui.time); ui.select([it.id]); }
    }
  },
  split: () => { const n = store.splitAt(ui.time, ui.sel.size ? [...ui.sel] : null); if (!n) toast('Nothing under the playhead to split.'); },
  del: () => { if (ui.sel.size) { store.deleteItems([...ui.sel]); ui.select([]); } },
  duplicate: () => {
    const items = [...ui.sel].map((id) => store.item(id)).filter(Boolean);
    if (!items.length) return;
    const s = Math.min(...items.map((i) => i.start)), e = Math.max(...items.map(itemEnd));
    const links = new Map();
    const made = store.change('duplicate', (p) => items.map((it) => {
      const c = JSON.parse(JSON.stringify(it));
      c.id = uid('i'); c.start = it.start + (e - s);
      if (c.link) { if (!links.has(c.link)) links.set(c.link, uid('l')); c.link = links.get(c.link); }
      p.items.push(c); return c;
    }));
    ui.select(made.map((m) => m.id));
  },
  forkClip: (clip) => {
    const item = ui.sel.size === 1 ? store.item([...ui.sel][0]) : null;
    const c = store.change('make unique', (p) => {
      const copy = { ...JSON.parse(JSON.stringify(clip)), id: uid('c'), name: clip.name + ' (copy)' };
      p.clips.push(copy);
      if (item && item.clipId === clip.id) for (const i of p.items) if (i.id === item.id || (item.link && i.link === item.link && i.clipId === clip.id)) i.clipId = copy.id;
      return copy;
    });
    if (!item) ui.select([], { clip: c.id });
  },
  reverseState: (clip) => {
    if (!playback.needsReverse(clip)) return null;
    const r = playback.reverseUrl(clip);
    if (r.url) return null;
    if (r.error) return 'Could not make the reversed copy: ' + r.error.slice(-120);
    return `Preparing a reversed copy… ${Math.round((r.progress || 0) * 100)}% (plays forward until ready)`;
  },
  renameProject: (v) => {
    v = (v || '').trim(); if (!v || v === store.p.name) return;
    store.project.name = v; store.changed('rename');
    try { localStorage.setItem('mixer.project', v); } catch {}
    refreshProjects();
  },
};

const timeline = new Timeline($('timeline'), store, hooks);
const source = new SourceViewer($('source'), store);
const library = new Library($('library'), store, hooks);
const inspector = new Inspector($('inspector'), store, hooks);
const setview = new SetView($('setBoard'), store, hooks);

// ---------- view switch: simple set view vs. detailed timeline ----------
function setView(v) {
  if (store.p.view !== v) { store.project.view = v; store.dirty = true; clearTimeout(store.saveTimer); store.saveTimer = setTimeout(() => store.save(), 1200); }
  applyView();
}
function applyView() {
  const v = store.p.view === 'timeline' ? 'timeline' : 'set';
  document.body.dataset.view = v;
  $('viewSet').classList.toggle('on', v === 'set');
  $('viewTimeline').classList.toggle('on', v === 'timeline');
  if (v === 'timeline') timeline.resize(); else setview.render();
}
$('viewSet').onclick = () => setView('set');
$('viewTimeline').onclick = () => setView('timeline');
store.addEventListener('change', () => timeline.draw());
store.addEventListener('analysis', () => timeline.draw());
store.addEventListener('jobs', () => timeline.draw());
ui.addEventListener('select', () => timeline.draw());

// ---------- render loop ----------
let lastTl = 0, lastClock = '';
function frame() {
  const p = store.p;
  if (ui.playing) {
    let t = clock.base + (now() - clock.t0);
    const end = store.duration();
    if (clock.loop && t >= clock.loop[1]) { t = clock.loop[0]; clock.base = t; clock.t0 = now(); }
    if (!clock.loop && t >= end) { t = end; ui.time = t; pause(); }
    ui.time = t;
  }
  if (exporting) { $('clock').textContent = lastClock = 'exporting…'; return requestAnimationFrame(frame); }
  engine.resize(p.width, p.height);
  const plan = playback.update(ui.time, ui.playing);
  engine.render(plan);
  const n = performance.now();
  if (ui.playing) {
    if (n - lastTl > 66) { lastTl = n; timeline.follow(ui.time); timeline.draw(); setview.tick(ui.time); }
  } else if (timeline.lastTime !== ui.time) { timeline.lastTime = ui.time; timeline.draw(); setview.tick(ui.time); }
  const txt = `${fmtTime(ui.time, true)} / ${fmtTime(store.duration())}`;
  if (txt !== lastClock) { lastClock = txt; $('clock').textContent = txt; }
  requestAnimationFrame(frame);
}

ui.addEventListener('transport', () => {
  $('playBtn').textContent = ui.playing ? '❚❚' : '▶';
  $('loopBadge').style.display = clock.loop ? '' : 'none';
});
$('playBtn').onclick = toggle;
$('homeBtn').onclick = () => seek(0);
$('loopBadge').onclick = () => { clock.loop = null; ui.emit('transport'); };
$('zoomIn').onclick = () => timeline.zoom(1.5);
$('zoomOut').onclick = () => timeline.zoom(1 / 1.5);
$('zoomFit').onclick = () => timeline.fit();
$('undoBtn').onclick = () => store.undo();
$('redoBtn').onclick = () => store.redo();
$('performBtn').onclick = perform;
$('stage').addEventListener('pointerdown', () => { ui.focus = 'program'; });
$('stage').addEventListener('dblclick', perform);

function perform() {
  const el = $('stage');
  if (document.fullscreenElement) document.exitFullscreen();
  else el.requestFullscreen().then(() => play()).catch(() => {});
}

// ---------- recording (real-time capture of the program output) ----------
let recorder = null;
async function startRecording() {
  if (recorder) return stopRecording();
  if (!store.duration()) return toast('The timeline is empty.');
  playback.ensureAudio();
  pause();
  const p = store.p;
  // One fresh stream holding both the picture and the sound: tracks added to the canvas's own
  // stream after the fact were left out of the recording by Chrome on macOS.
  const stream = new MediaStream([...canvas.captureStream(p.fps).getVideoTracks(), ...playback.recDest.stream.getAudioTracks()]);
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: p.height >= 1080 ? 24e6 : 14e6, audioBitsPerSecond: 256000 });
  const { id, name } = await (await fetch('/api/record/start', { method: 'POST', body: JSON.stringify({ name: p.name }) })).json();
  let queue = Promise.resolve();
  const startT = ui.time;
  rec.ondataavailable = (e) => { if (e.data.size) queue = queue.then(() => fetch(`/api/record/${id}/chunk`, { method: 'POST', body: e.data })).catch((err) => console.warn(err)); };
  rec.onstop = async () => {
    await queue;
    const mp4 = $('recMp4').checked;
    const r = await (await fetch(`/api/record/${id}/finish`, { method: 'POST', body: JSON.stringify({ mp4, duration: ui.time - startT, fps: p.fps }) })).json();
    stream.getTracks().forEach((t) => t.stop());
    $('status').textContent = `Recorded ${r.file}` + (mp4 ? ' · converting to MP4…' : '');
    toast(`Saved recording to ${r.file}`, 6000);
    if (r.job) watchJob(r.job.id, (j) => { $('status').textContent = j.state === 'done' ? `MP4 ready: ${j.result.file}` : j.state === 'error' ? 'MP4 conversion failed (the .webm is intact)' : `Converting to MP4… ${Math.round(j.progress * 100)}%`; });
  };
  recorder = rec;
  $('recBtn').classList.add('rec'); $('recBtn').textContent = '■ Stop';
  rec.start(2000);
  play();
  toast('Recording in real time from the playhead. Keep this tab visible until it finishes.', 5000);
}
function stopRecording() {
  const rec = recorder; if (!rec) return;
  recorder = null;
  $('recBtn').classList.remove('rec'); $('recBtn').textContent = '● Record live';
  if (rec.state !== 'inactive') rec.stop();
  if (ui.playing) pause();
}
$('recBtn').onclick = startRecording;
async function watchJob(id, cb) {
  try { const j = await (await fetch(`/api/jobs/${id}`)).json(); cb(j); if (j.state === 'queued' || j.state === 'running') setTimeout(() => watchJob(id, cb), 1000); } catch {}
}

// ---------- exact export (frame by frame, not real time) ----------
// Every frame is drawn by the same renderer as the preview: seek the videos to the frame's
// time, wait until they have really landed, draw, read the pixels back, hand them to ffmpeg
// on the server. Sound is mixed by ffmpeg from the original files, so it is untouched by the
// browser. Effects that listen to the sound level see silence here.
let exporting = null;
async function exportFile() {
  if (exporting) { exporting.cancel = true; return; }
  const p = store.p, dur = store.duration();
  if (!dur) return toast('The timeline is empty.');
  pause();
  await store.save();
  const btn = $('exportBtn');
  const job = exporting = { cancel: false };
  const total = Math.max(1, Math.round(dur * p.fps));
  const { segments, skipped } = audioSegments(p);
  if (skipped.length) toast(`Reversed sound is left out of exports: ${skipped.join(', ')}`, 6000);
  let id = null;
  const back = ui.time;
  try {
    const r = await fetch('/api/export/start', { method: 'POST', body: JSON.stringify({ name: p.name, width: p.width, height: p.height, fps: p.fps, duration: total / p.fps, audio: segments }) });
    if (!r.ok) throw new Error((await r.json()).error || 'could not start');
    id = (await r.json()).id;
    engine.resize(p.width, p.height);
    const frameBytes = p.width * p.height * 4;
    const perBatch = Math.max(1, Math.floor(24e6 / frameBytes));
    const buf = new Uint8Array(perBatch * frameBytes); // reused for every batch
    let held = 0;
    const flush = async () => {
      if (!held) return;
      const res = await new Promise((ok, bad) => {
        const x = new XMLHttpRequest();
        x.open('POST', `/api/export/${id}/frames`);
        x.onload = () => ok({ ok: x.status === 200, json: async () => JSON.parse(x.responseText) });
        x.onerror = () => bad(new Error('lost contact with the mixer'));
        x.send(buf.subarray(0, held * frameBytes));
      });
      held = 0;
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'the encoder stopped');
    };
    const t0 = performance.now();
    for (let f = 0; f < total; f++) {
      if (job.cancel) throw new Error('cancelled');
      const t = (f + 0.5) / p.fps;
      let plan;
      const deadline = performance.now() + 15000;
      for (;;) {
        plan = playback.update(t, false);
        const els = plan.layers.flatMap((L) => [L.a, L.b]).filter(Boolean).map((x) => x.el);
        const busy = els.filter((el) => el.seeking || el.readyState < 2);
        if (!busy.length) break;
        if (performance.now() > deadline) break; // a file that will not decode here: draw what there is
        await Promise.race([...busy.map((el) => new Promise((ok) => { el.addEventListener('seeked', ok, { once: true }); el.addEventListener('loadeddata', ok, { once: true }); })), new Promise((ok) => setTimeout(ok, 250))]);
      }
      await new Promise((ok) => setTimeout(ok, 0)); // let the decoded frame reach the video element
      plan = playback.update(t, false);
      ui.time = t;
      engine.render(plan);
      engine.readPixels(buf.subarray(held * frameBytes, (held + 1) * frameBytes));
      if (++held >= perBatch) await flush();
      if (f % 6 === 0) {
        const el = (performance.now() - t0) / 1000, left = el / (f + 1) * (total - f - 1);
        btn.textContent = `■ ${Math.round((f + 1) / total * 100)}%`;
        $('status').textContent = `Exporting frame ${f + 1} of ${total} · about ${fmtTime(left)} left · click the button to cancel`;
      }
    }
    await flush();
    $('status').textContent = 'Finishing the file…';
    const fin = await fetch(`/api/export/${id}/finish`, { method: 'POST', body: '{}' });
    const out = await fin.json();
    if (!fin.ok) throw new Error(out.error || 'the encoder failed');
    id = null;
    lastExport = out;
    $('status').replaceChildren(`Exported ${out.file}  `,
      h('button', { class: 'btn tiny', onclick: () => fetch('/api/reveal', { method: 'POST', body: JSON.stringify({ name: out.name }) }) }, 'Show in Finder'), ' ',
      h('a', { href: out.url, target: '_blank' }, 'open'));
    toast(`Export finished: ${out.name}`, 6000);
  } catch (e) {
    if (id) fetch(`/api/export/${id}/cancel`, { method: 'POST', body: '{}' }).catch(() => {});
    $('status').textContent = e.message === 'cancelled' ? 'Export cancelled.' : `Export failed: ${e.message}`;
    if (e.message !== 'cancelled') toast(`Export failed: ${e.message}`, 8000);
  } finally {
    exporting = null;
    btn.textContent = '⬇ Export MP4';
    seek(back);
  }
}
let lastExport = null;
$('exportBtn').onclick = exportFile;

// ---------- keyboard ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && e.target.type !== 'range' && e.target.type !== 'checkbox' || tag === 'select' || tag === 'textarea') { if (e.key === 'Escape' || e.key === 'Enter') e.target.blur(); return; }
  const mod = e.metaKey || e.ctrlKey;
  const k = e.key;
  const src = ui.focus === 'source' && source.sourceId;
  const done = () => e.preventDefault();
  if (k === ' ') { src ? (pause(), source.toggle()) : toggle(); return done(); }
  if (mod && k.toLowerCase() === 'z') { e.shiftKey ? store.redo() : store.undo(); return done(); }
  if (mod && k.toLowerCase() === 'y') { store.redo(); return done(); }
  if (mod && k.toLowerCase() === 'd') { hooks.duplicate(); return done(); }
  if (mod && k.toLowerCase() === 's') { store.dirty = true; store.save().then(() => toast('Saved', 800)); return done(); }
  if (mod && k.toLowerCase() === 'a') { ui.select(store.p.items.map((i) => i.id)); return done(); }
  if (mod) return;
  const lower = k.toLowerCase();
  if (lower === 'i') { source.mark('in'); return done(); }
  if (lower === 'o') { source.mark('out'); return done(); }
  if (lower === 'n' || (k === 'Enter' && src)) { source.makeClip(); return done(); }
  if (lower === 'l') { source.loopBtn.click(); return done(); }
  if (lower === 's') { hooks.split(); return done(); }
  if (lower === 't') { hooks.cycleTrans(e.shiftKey ? 0 : 1); return done(); }
  if (k === '<' || k === ',') { hooks.cycleTrans(-1); return done(); }
  if (lower === 'p') { perform(); return done(); }
  if (k === 'Tab') { setView(store.p.view === 'timeline' ? 'set' : 'timeline'); return done(); }
  if (lower === 'f') { timeline.fit(); return done(); }
  if (k === '+' || k === '=') { timeline.zoom(1.5); return done(); }
  if (k === '-' || k === '_') { timeline.zoom(1 / 1.5); return done(); }
  if (k === 'Home') { seek(0); return done(); }
  if (k === 'End') { seek(store.duration()); return done(); }
  if (k === 'Escape') { clock.loop = null; ui.select([]); ui.emit('transport'); return done(); }
  if (k === 'Delete' || k === 'Backspace') { hooks.del(); return done(); }
  if (k === 'ArrowLeft' || k === 'ArrowRight') {
    const d = (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / store.p.fps);
    if (src) source.video.currentTime = Math.max(0, source.video.currentTime + d);
    else { pause(); seek(ui.time + d); }
    return done();
  }
});

// ---------- projects ----------
async function refreshProjects() {
  const list = await (await fetch('/api/projects')).json().catch(() => []);
  const sel = $('projectSel');
  const names = new Set(list.map((p) => p.name)); names.add(store.p.name);
  sel.replaceChildren(...[...names].map((n) => h('option', { value: n, selected: n === store.p.name }, n)), h('option', { value: '__new' }, '+ New project…'));
}
$('projectSel').onchange = async (e) => {
  await store.save();
  pause();
  if (e.target.value === '__new') {
    const name = (window.prompt('Name for the new project:', 'mix ' + new Date().toISOString().slice(0, 10)) || '').trim();
    if (name) { store.project = newProject(name); store.undoStack = []; store.redoStack = []; store.changed('new'); try { localStorage.setItem('mixer.project', name); } catch {} }
  } else await store.load(e.target.value);
  ui.select([]); seek(0); refreshProjects(); applyView(); timeline.fit();
};
store.addEventListener('saved', () => { $('saveState').textContent = 'saved'; });
store.addEventListener('change', () => { $('saveState').textContent = '…'; });
window.addEventListener('beforeunload', () => { if (store.dirty) navigator.sendBeacon && fetch(`/api/projects/${encodeURIComponent(store.p.name)}`, { method: 'PUT', body: JSON.stringify(store.p), keepalive: true }); });

async function boot() {
  let name = null;
  try { name = localStorage.getItem('mixer.project'); } catch {}
  const list = await (await fetch('/api/projects')).json().catch(() => []);
  if (!name && list.length) name = list[0].name;
  if (!name || !(await store.load(name))) { store.project = newProject(name || 'first mix'); store.emit('change', {}); }
  await refreshProjects();
  const cfg = await (await fetch('/api/config')).json().catch(() => ({}));
  $('status').textContent = `media folder: ${cfg.mediaDir || '?'}` + (shaderErrors.length ? `  ·  ${shaderErrors.length} shader(s) failed to compile (see console)` : '');
  applyView();
  if (store.duration()) timeline.fit();
  requestAnimationFrame(frame);
}
boot();

// For debugging and tests.
window.mixer = { exportFile, get exporting() { return exporting; }, get lastExport() { return lastExport; }, store, ui, engine, playback, timeline, source, hooks, setview, setView, play, pause, seek, shaderErrors };
