import test from 'node:test';
import assert from 'node:assert/strict';
import { sourceAt, itemBeats } from '../public/js/model.js';
import { Analyzer, SR } from '../server/analysis.js';
import { xfadeGain } from '../public/js/media.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);

test('loop wraps back to the in point', () => {
  const clip = { in: 10, out: 14, speed: 1, mode: 'loop' };
  const item = { start: 100, dur: 20, offset: 0 };
  near(sourceAt(item, clip, 101).s, 11);
  near(sourceAt(item, clip, 105).s, 11);
  assert.equal(sourceAt(item, clip, 105).back, false);
});

test('speed and split offset are applied', () => {
  const clip = { in: 0, out: 8, speed: 2, mode: 'loop' };
  near(sourceAt({ start: 0, dur: 10, offset: 0 }, clip, 1).s, 2);
  near(sourceAt({ start: 3, dur: 10, offset: 6 }, clip, 3.5).s, 7);
});

test('ping-pong walks forward then backward', () => {
  const clip = { in: 10, out: 14, speed: 1, mode: 'pingpong' };
  const item = { start: 0, dur: 20, offset: 0 };
  const a = sourceAt(item, clip, 1), b = sourceAt(item, clip, 5), c = sourceAt(item, clip, 9);
  near(a.s, 11); assert.equal(a.back, false);
  near(b.s, 13); assert.equal(b.back, true);
  near(c.s, 11); assert.equal(c.back, false);
});

test('reverse plays from the out point backwards', () => {
  const clip = { in: 10, out: 14, speed: 1, mode: 'loop', reverse: true };
  const r = sourceAt({ start: 0, dur: 8, offset: 0 }, clip, 1);
  near(r.s, 13); assert.equal(r.back, true);
});

test('hold stops on the last frame', () => {
  const clip = { in: 10, out: 14, speed: 1, mode: 'once' };
  assert.ok(sourceAt({ start: 0, dur: 20, offset: 0 }, clip, 9).s < 14);
  assert.ok(sourceAt({ start: 0, dur: 20, offset: 0 }, clip, 9).s > 13.9);
});

test('source beats map onto the timeline across loops', () => {
  const clip = { in: 10, out: 12, speed: 1, mode: 'loop' };
  const item = { start: 50, dur: 4, offset: 0 };
  const beats = itemBeats(item, clip, [9.5, 10, 10.5, 11, 11.5, 12, 12.5]);
  assert.deepEqual(beats.map((b) => +b.toFixed(3)), [50, 50.5, 51, 51.5, 52, 52.5, 53, 53.5, 54]);
});

test('beats respect clip speed', () => {
  const clip = { in: 0, out: 4, speed: 2, mode: 'once' };
  const beats = itemBeats({ start: 10, dur: 2, offset: 0 }, clip, [0, 1, 2, 3]);
  assert.deepEqual(beats, [10, 10.5, 11, 11.5]);
});

test('equal-power crossfade keeps constant power', () => {
  for (const p of [0, 0.25, 0.5, 0.75, 1]) near(xfadeGain('equal', p, true) ** 2 + xfadeGain('equal', p, false) ** 2, 1, 1e-9);
});

test('beat tracker finds the tempo of a click track', () => {
  for (const bpm of [90, 120, 140]) {
    const an = new Analyzer();
    const n = SR * 40, period = 60 / bpm;
    const pcm = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const t = i / SR, ph = t % period;
      pcm[i] = Math.round(26000 * Math.sin(2 * Math.PI * (55 + 180 * Math.exp(-30 * ph)) * t) * Math.exp(-14 * ph));
    }
    for (let i = 0; i < n; i += 4096) an.push(pcm.subarray(i, i + 4096));
    const res = an.finish();
    assert.ok(Math.abs(res.bpm - bpm) < 1.5, `expected ~${bpm}, got ${res.bpm}`);
    // beats should sit on the clicks (allowing a consistent small offset)
    const errs = res.beats.slice(4, -2).map((b) => { const e = b % period; return Math.min(e, period - e); });
    assert.ok(Math.max(...errs) < 0.05, `beat error up to ${Math.max(...errs).toFixed(3)}s`);
  }
});

test('drift is one eased glide across the clip, and leaves speeds and whole numbers alone', async () => {
  const { driftedParams, makeLook } = await import('../public/js/model.js');
  const { LOOK_BY_ID } = await import('../public/js/shaders/looks.js');
  const look = makeLook('contour'); look.drift = 0.6;
  const def = LOOK_BY_ID.contour;
  const at = (u) => driftedParams(def, look, u, 0.3);
  const xs = [0, 0.25, 0.5, 0.75, 1].map((u) => at(u).bands);
  const up = xs.every((v, i) => i === 0 || v >= xs[i - 1]), down = xs.every((v, i) => i === 0 || v <= xs[i - 1]);
  assert.ok(up || down, 'monotonic: ' + xs);
  assert.ok(Math.abs(xs[4] - xs[0]) > 0.5, 'actually moves');
  assert.equal(at(0.5).speed, look.params.speed);
  look.drift = 0; assert.equal(at(0.7), look.params);
});
