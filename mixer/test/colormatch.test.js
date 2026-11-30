import test from 'node:test';
import assert from 'node:assert/strict';
import { srgbToLab, labToSrgb, fitMatch, applyMatch, identityParams, samplesFromFrames, softClamp } from '../public/js/colormatch.js';
import { LOOK_BY_ID } from '../public/js/shaders/looks.js';

// A deterministic pseudo-random picture: `n` pixels pushed through `grade`.
function picture(n, grade, seed = 1) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const g = rnd(), c = grade([g * 0.9 + rnd() * 0.1, g * 0.85 + rnd() * 0.15, g * 0.8 + rnd() * 0.2]);
    out.set(srgbToLab(...c), i * 3);
  }
  return out;
}
const mean = (lab, ch) => { let m = 0; for (let i = ch; i < lab.length; i += 3) m += lab[i]; return m / (lab.length / 3); };

test('Lab round trip', () => {
  for (const c of [[0, 0, 0], [1, 1, 1], [0.8, 0.3, 0.1], [0.1, 0.5, 0.9]]) {
    const back = labToSrgb(...srgbToLab(...c));
    c.forEach((v, i) => assert.ok(Math.abs(v - back[i]) < 1e-4));
  }
});

test('identity parameters leave colors alone', () => {
  const p = identityParams();
  for (const c of [[0.2, 0.4, 0.6], [0.9, 0.1, 0.3], [0.02, 0.02, 0.02]]) applyMatch(c, p).forEach((v, i) => assert.ok(Math.abs(v - c[i]) < 2e-3));
});

test('a neutral clip matched to a dark amber one becomes dark and amber', () => {
  const amber = (c) => [Math.pow(c[0], 2) * 0.9, Math.pow(c[1], 2) * 0.55, Math.pow(c[2], 2) * 0.25];
  const src = picture(4000, (c) => c, 1), ref = picture(4000, amber, 2);
  const p = fitMatch(src, ref);
  const out = new Float32Array(src.length);
  for (let i = 0; i < src.length; i += 3) out.set(srgbToLab(...applyMatch(labToSrgb(src[i], src[i + 1], src[i + 2]), p)), i);
  assert.ok(Math.abs(mean(out, 0) - mean(ref, 0)) < 0.04, 'lightness matches');
  assert.ok(Math.abs(mean(out, 1) - mean(ref, 1)) < 0.02, 'red-green matches');
  assert.ok(Math.abs(mean(out, 2) - mean(ref, 2)) < 0.02, 'blue-yellow matches');
  assert.ok(mean(out, 2) > mean(src, 2) + 0.03, 'warmer than it started');
});

test('the lightness curve always rises', () => {
  const p = fitMatch(picture(3000, (c) => c.map((v) => v * 0.3 + 0.6), 3), picture(3000, (c) => c.map((v) => v * v * v), 4));
  for (let i = 1; i < 9; i++) assert.ok(p['t' + i] > p['t' + (i - 1)]);
});

test('letterbox bars are left out of the samples', () => {
  const w = 16, h = 12, data = new Uint8Array(w * h * 4);
  for (let y = 3; y < 9; y++) for (let x = 0; x < w; x++) data.set([200, 150, 100, 255], (y * w + x) * 4);
  const s = samplesFromFrames([{ data, width: w, height: h, channels: 4 }]);
  assert.ok(s.length > 0);
  for (let i = 0; i < s.length; i += 3) assert.ok(s[i] > 0.5, 'no black bar pixels');
});

test('softClamp keeps the inside and squeezes the outside', () => {
  assert.equal(softClamp(0.5, 0, 1), 0.5);
  assert.ok(softClamp(5, 0, 1) < 1.06 && softClamp(5, 0, 1) > 1);
  assert.ok(softClamp(-5, 0, 1) > -0.06);
});

test('the match look declares every fitted parameter', () => {
  const def = LOOK_BY_ID.match;
  for (const k of Object.keys(identityParams())) assert.ok(def.params[k], `missing ${k}`);
  for (const [k, spec] of Object.entries(def.params)) if (!spec.hidden) assert.equal(spec.def, identityParams()[k], `default of ${k}`);
});
