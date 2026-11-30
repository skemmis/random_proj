import test from 'node:test';
import assert from 'node:assert/strict';
import { audioSegments } from '../public/js/exportplan.js';

const clip = (o = {}) => ({ id: 'c1', sourceId: 'm1', name: 'c', in: 10, out: 20, speed: 1, mode: 'once', ...o });
const item = (o = {}) => ({ id: 'a', lane: 'A1', clipId: 'c1', start: 0, dur: 5, offset: 0, gain: 1, ...o });

test('one sound running under several pictures is a single stretch of the file', () => {
  const { segments } = audioSegments({ clips: [clip({ in: 0, out: 300 })], items: [item({ start: 0, dur: 50, offset: 120 }), { id: 'v', lane: 'V1', clipId: 'c1', start: 0, dur: 5 }] });
  assert.equal(segments.length, 1);
  assert.deepEqual([segments[0].src, segments[0].dur, segments[0].start], [120, 50, 0]);
});

test('a looping clip is cut at each loop point', () => {
  const { segments } = audioSegments({ clips: [clip({ mode: 'loop' })], items: [item({ dur: 25, offset: 4, start: 2 })] });
  assert.deepEqual(segments.map((s) => [s.src, s.dur, s.start]), [[14, 6, 2], [10, 10, 8], [10, 9, 18]]);
});

test('overlapping items on a lane crossfade', () => {
  const { segments } = audioSegments({ clips: [clip({ in: 0, out: 100 })], items: [item({ id: 'a', start: 0, dur: 10 }), item({ id: 'b', start: 8, dur: 10 })] });
  assert.equal(segments[0].fadeOut, 2); assert.equal(segments[1].fadeIn, 2);
  assert.ok(segments[0].xout && segments[1].xin);
});

test('speed changes the stretch of file used; reversed sound is reported', () => {
  const a = audioSegments({ clips: [clip({ speed: 2, in: 0, out: 100 })], items: [item({ dur: 5 })] });
  assert.equal(a.segments[0].tempo, 2); assert.equal(a.segments[0].dur, 5);
  const b = audioSegments({ clips: [clip({ reverse: true })], items: [item()] });
  assert.equal(b.segments.length, 0); assert.deepEqual(b.skipped, ['c']);
});
