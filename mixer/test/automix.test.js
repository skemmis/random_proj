import test from 'node:test';
import assert from 'node:assert/strict';
import { rebuild, planBase, markCustom } from '../public/js/automix.js';

const beats = (n, per) => Array.from({ length: n }, (_, i) => i * per);
const proj = () => ({
  clips: [
    { id: 'A', sourceId: 's1', in: 0, out: 60, speed: 1 },
    { id: 'B', sourceId: 's2', in: 10, out: 50, speed: 1 },
    { id: 'v1', sourceId: 's3', in: 0, out: 12, speed: 1 },
    { id: 'v2', sourceId: 's3', in: 20, out: 26, speed: 1 },
    { id: 'aud', sourceId: 's4', in: 0, out: 40, speed: 1, hasVideo: false },
  ],
  items: [{ id: 'manual', lane: 'V2', clipId: 'v1', start: 3, dur: 2 }],
  set: { bases: [] },
});
const beatsOf = (id) => (id === 's1' || id === 's2' || id === 's4' ? beats(400, 0.5) : null);
const end = (i) => i.start + i.dur;

test('a base with no visuals plays whole, picture and sound', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'A', visuals: [] }];
  rebuild(p, beatsOf);
  const gen = p.items.filter((i) => i.baseId);
  assert.equal(gen.length, 2);
  assert.ok(gen.every((i) => i.start === 0 && i.dur === 60));
  assert.ok(p.items.find((i) => i.id === 'manual'), 'hand-placed items are kept');
});

test('visuals are cut into the base, covering it without gaps, in sync', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'A', visuals: [{ id: 'x', clipId: 'v1' }, { id: 'y', clipId: 'v2' }], seed: 5 }];
  rebuild(p, beatsOf);
  const v = p.items.filter((i) => i.baseId && i.lane === 'V1').sort((a, b) => a.start - b.start);
  assert.equal(v.length, 5); // base, v1, base, v2, base
  assert.deepEqual(v.map((i) => i.clipId), ['A', 'v1', 'A', 'v2', 'A']);
  assert.equal(v[0].start, 0);
  assert.ok(Math.abs(end(v[4]) - 60) < 1e-6);
  for (let i = 1; i < v.length; i++) {
    const ov = end(v[i - 1]) - v[i].start;
    assert.ok(ov > 0.3 && ov < 0.5 * Math.min(v[i].dur, v[i - 1].dur), `overlap ${ov}`);
    assert.ok(Math.abs(ov / 0.5 - Math.round(ov / 0.5)) < 1e-6, 'overlap is a whole number of beats');
    assert.ok(v[i].trans && v[i].trans.type);
  }
  // base picture segments stay in sync with the base audio
  for (const i of v.filter((x) => x.clipId === 'A')) assert.ok(Math.abs(i.offset - i.start) < 1e-9);
  const aud = p.items.filter((i) => i.baseId && i.lane === 'A1');
  assert.equal(aud.length, 1); assert.equal(aud[0].dur, 60);
});

test('a sound-only base is covered entirely by cycling visuals', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'aud', visuals: [{ id: 'x', clipId: 'v1' }, { id: 'y', clipId: 'v2' }] }];
  rebuild(p, beatsOf);
  const v = p.items.filter((i) => i.baseId && i.lane === 'V1').sort((a, b) => a.start - b.start);
  assert.ok(v.length >= 3);
  assert.ok(v.every((i) => i.clipId !== 'aud'));
  assert.equal(v[0].start, 0); assert.ok(Math.abs(end(v[v.length - 1]) - 40) < 1e-6);
  for (let i = 1; i < v.length; i++) assert.ok(v[i].start < end(v[i - 1]), 'no gap');
});

test('bases follow each other with a crossfade', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'A', visuals: [] }, { id: 'b2', clipId: 'B', visuals: [] }];
  rebuild(p, beatsOf);
  const [a1, a2] = p.items.filter((i) => i.lane === 'A1').sort((a, b) => a.start - b.start);
  const ov = end(a1) - a2.start;
  assert.equal(ov, 8); // 16 beats at 0.5s
  assert.equal(p.set.bases[1].builtStart, 52);
});

test('rebuilds are stable and keep ids', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'A', visuals: [{ id: 'x', clipId: 'v1' }], seed: 1 }];
  rebuild(p, beatsOf); const one = JSON.stringify(p.items);
  rebuild(p, beatsOf); assert.equal(JSON.stringify(p.items), one);
});

test('hand-tuned bases are kept and shifted, not regenerated', () => {
  const p = proj(); p.set.bases = [{ id: 'b1', clipId: 'A', visuals: [] }, { id: 'b2', clipId: 'B', visuals: [{ id: 'x', clipId: 'v1' }] }];
  rebuild(p, beatsOf);
  const before = JSON.parse(JSON.stringify(p.items));
  const it = p.items.find((i) => i.baseId === 'b2' && i.clipId === 'v1');
  it.trans = { type: 'melt', params: {}, beatLock: false }; it.dur += 1;
  markCustom(p, before);
  assert.equal(p.set.bases[1].custom, true); assert.ok(!p.set.bases[0].custom);
  const startBefore = it.start;
  p.set.bases.reverse(); // b2 now first
  rebuild(p, beatsOf);
  const again = p.items.find((i) => i.id === it.id);
  assert.equal(again.trans.type, 'melt');
  assert.ok(Math.abs(again.start - (startBefore - 52)) < 1e-6);
});
