// Browser side of color matching: grab frames from clips and run the fit.

import { samplesFromFrames, fitMatch } from './colormatch.js';

const W = 96, H = 54;
const cache = new Map(); // "sourceId:in:out" -> Float32Array

// Lab samples of a clip's picture, taken from `count` frames spread across its range.
export async function sampleClip(store, clip, count = 24, onProgress) {
  const src = store.source(clip.sourceId);
  if (!src || !src.url || !src.video) throw new Error(`"${clip.name}" has no picture to read.`);
  const key = `${src.url}:${clip.in.toFixed(2)}:${clip.out.toFixed(2)}:${count}`;
  if (cache.has(key)) return cache.get(key);
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.playsInline = true;
  v.src = src.url;
  await new Promise((ok, bad) => { v.onloadeddata = ok; v.onerror = () => bad(new Error(`Could not open "${clip.name}".`)); });
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const frames = [];
  const len = Math.max(0.05, clip.out - clip.in);
  const n = Math.max(2, Math.min(count, Math.ceil(len * 4)));
  for (let i = 0; i < n; i++) {
    const t = Math.min(clip.in + len * (i + 0.5) / n, (v.duration || clip.out) - 0.05);
    await new Promise((ok) => {
      const timer = setTimeout(ok, 8000);
      v.onseeked = () => { clearTimeout(timer); ok(); };
      v.currentTime = t;
    });
    g.drawImage(v, 0, 0, W, H);
    frames.push({ data: g.getImageData(0, 0, W, H).data, width: W, height: H, channels: 4 });
    if (onProgress) onProgress((i + 1) / n);
  }
  v.removeAttribute('src'); v.load();
  const samples = samplesFromFrames(frames);
  cache.set(key, samples);
  return samples;
}

// Fit `fx` (a match look on a video item) so the item's clip looks like the reference clip.
// Keeps the sliders the person has already set; only the fitted numbers change.
export async function matchColor(store, item, fx, refClipId, onProgress) {
  const clip = store.clip(item.clipId), ref = store.clip(refClipId);
  if (!clip || !ref) throw new Error('Pick a clip to match to.');
  const refS = await sampleClip(store, ref, 32, (p) => onProgress && onProgress(p * 0.6));
  const srcS = await sampleClip(store, clip, 16, (p) => onProgress && onProgress(0.6 + p * 0.4));
  const fit = fitMatch(srcS, refS);
  const KEEP = new Set(['tone', 'color', 'palette', 'exposure', 'contrast', 'warmth', 'tint', 'saturation']);
  store.change('match color', () => {
    for (const [k, val] of Object.entries(fit)) if (!KEEP.has(k)) fx.params[k] = val;
    fx.ref = refClipId; fx.matched = true;
  });
  return fit;
}
