// Color matching: fit a grade that makes one clip's color look like another's.
//
// Both clips are reduced to a few thousand pixel samples in OKLab (lightness L, and the two
// color axes a = green..red, b = blue..yellow). The fit has two parts:
//   tone   a lightness curve that maps the source's brightness distribution onto the
//          reference's (so a bright, flat clip picks up the reference's deep shadows)
//   color  the reference's color cast in its shadows, midtones and highlights, plus how
//          colorful it is overall
// The result is a plain set of numbers for the "match" look in shaders/looks.js. applyMatch()
// below is the same math as that shader, in JS, for tests and tools.
//
// No DOM in here: it runs in the browser and in node.

export const KNOTS = 9; // lightness curve points, evenly spaced over input L 0..1

const cbrt = Math.cbrt;
export function srgbToLab(r, g, b) {
  r = Math.pow(Math.max(r, 0), 2.2); g = Math.pow(Math.max(g, 0), 2.2); b = Math.pow(Math.max(b, 0), 2.2);
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
}
export function labToSrgb(L, a, b) {
  let l = L + 0.3963377774 * a + 0.2158037573 * b;
  let m = L - 0.1055613458 * a - 0.0638541728 * b;
  let s = L - 0.0894841775 * a - 1.2914855480 * b;
  l = l * l * l; m = m * m * m; s = s * s * s;
  const f = (x) => Math.pow(Math.min(1, Math.max(0, x)), 1 / 2.2);
  return [f(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    f(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    f(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
}

// Turn frames of RGBA (or RGB) bytes into Lab samples, leaving out letterbox bars: rows and
// columns at the edges that stay black in every frame.
// frames: [{ data, width, height, channels }] all the same size. Returns Float32Array [L,a,b,...].
export function samplesFromFrames(frames, maxSamples = 6000) {
  if (!frames.length) return new Float32Array(0);
  const { width: w, height: h } = frames[0];
  const ch = frames[0].channels || 4;
  const rowMax = new Float32Array(h), colMax = new Float32Array(w);
  for (const f of frames) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * ch;
      const v = Math.max(f.data[i], f.data[i + 1], f.data[i + 2]);
      if (v > rowMax[y]) rowMax[y] = v;
      if (v > colMax[x]) colMax[x] = v;
    }
  }
  const DARK = 20;
  let y0 = 0, y1 = h - 1, x0 = 0, x1 = w - 1;
  while (y0 < h * 0.3 && rowMax[y0] < DARK) y0++;
  while (y1 > h * 0.7 && rowMax[y1] < DARK) y1--;
  while (x0 < w * 0.3 && colMax[x0] < DARK) x0++;
  while (x1 > w * 0.7 && colMax[x1] < DARK) x1--;
  if (y0 > 0) y0++; if (y1 < h - 1) y1--; if (x0 > 0) x0++; if (x1 < w - 1) x1--; // skip the soft edge of a bar
  const total = frames.length * (y1 - y0 + 1) * (x1 - x0 + 1);
  const step = Math.max(1, Math.floor(total / maxSamples));
  const out = [];
  let n = 0;
  for (const f of frames) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    if (n++ % step) continue;
    const i = (y * w + x) * ch;
    out.push(...srgbToLab(f.data[i] / 255, f.data[i + 1] / 255, f.data[i + 2] / 255));
  }
  return Float32Array.from(out);
}

function quantile(sorted, q) {
  const x = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const i = Math.floor(x), f = x - i;
  return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i];
}
function rankOf(sorted, v) { // fraction of samples below v
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; }
  return lo / sorted.length;
}

export function curveAt(t, L) {
  const x = Math.min(1, Math.max(0, L)) * (KNOTS - 1);
  const i = Math.min(KNOTS - 2, Math.floor(x));
  return t[i] + (t[i + 1] - t[i]) * (x - i);
}
// Color strength in OKLab grows with lightness, so when the curve darkens or brightens a
// pixel its color is scaled along with it. Otherwise darkened pixels come out oversaturated.
export function chromaRatio(L, L2) { return Math.min(2, L2 / Math.max(L, 1e-3)); }
function zoneWeights(L, z) {
  if (L <= z[0]) return [1, 0, 0];
  if (L < z[1]) { const f = (L - z[0]) / (z[1] - z[0]); return [1 - f, f, 0]; }
  if (L < z[2]) { const f = (L - z[1]) / (z[2] - z[1]); return [0, 1 - f, f]; }
  return [0, 0, 1];
}

export function identityParams() {
  const p = { tone: 1, color: 1, exposure: 0, contrast: 1, warmth: 0, tint: 0, saturation: 1, z0: 0.25, z1: 0.5, z2: 0.75 };
  for (let i = 0; i < KNOTS; i++) p['t' + i] = i / (KNOTS - 1);
  for (let i = 0; i < 3; i++) { p['k' + i] = 1; p['oa' + i] = 0; p['ob' + i] = 0; }
  Object.assign(p, { palette: 1, pang: 0, plo: -9, phi: 9, qlo: -9, qhi: 9 });
  return p;
}

// Fit the hidden parameters of the match look. src and ref are Float32Array [L,a,b,...].
export function fitMatch(src, ref) {
  const p = identityParams();
  const ns = src.length / 3, nr = ref.length / 3;
  if (ns < 50 || nr < 50) return p;
  const sL = new Float32Array(ns), rL = new Float32Array(nr);
  for (let i = 0; i < ns; i++) sL[i] = src[i * 3];
  for (let i = 0; i < nr; i++) rL[i] = ref[i * 3];
  const sS = Float32Array.from(sL).sort(), rS = Float32Array.from(rL).sort();

  // Lightness curve by matching distributions. Outside the source's own range there is no
  // evidence, so continue at the nearest slope instead of going flat.
  const lo = quantile(sS, 0.003), hi = quantile(sS, 0.997);
  const map = (L) => quantile(rS, rankOf(sS, L));
  const t = [];
  for (let i = 0; i < KNOTS; i++) {
    const x = i / (KNOTS - 1);
    if (x < lo) { const y = quantile(rS, 0.003); t.push(lo > 1e-4 ? y * (x / lo) : y); }
    else if (x > hi) { const y = quantile(rS, 0.997); t.push(y + (1 - y) * ((x - hi) / Math.max(1e-4, 1 - hi)) * 0.5); }
    else t.push(map(x));
  }
  // Keep it a sane curve: rising, never flat enough to band or steep enough to tear.
  const dx = 1 / (KNOTS - 1);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 1; i < KNOTS; i++) t[i] = Math.min(t[i - 1] + 3 * dx, Math.max(t[i - 1] + 0.12 * dx, t[i]));
    if (pass === 0) { const s = t.slice(); for (let i = 1; i < KNOTS - 1; i++) t[i] = 0.2 * s[i - 1] + 0.6 * s[i] + 0.2 * s[i + 1]; }
  }
  for (let i = 0; i < KNOTS; i++) p['t' + i] = Math.min(1, Math.max(0, t[i]));

  // Color zones sit where the reference actually has picture: its shadows, mids, highlights.
  const z = [quantile(rS, 0.2), quantile(rS, 0.6), quantile(rS, 0.95)];
  z[1] = Math.max(z[1], z[0] + 0.04); z[2] = Math.max(z[2], z[1] + 0.04);
  [p.z0, p.z1, p.z2] = z;

  // Typical color per zone, for the reference and for the source after its lightness is mapped.
  const tk = Array.from({ length: KNOTS }, (_, i) => p['t' + i]);
  const stats = (data, n, mapL) => {
    // Weighted median per zone, not the mean: one loud object (a red apron) must not drag
    // the whole zone's cast toward its opposite.
    const mean = [0, 1, 2].map((k) => {
      const rows = []; let W = 0;
      for (let i = 0; i < n; i++) {
        const w = zoneWeights(mapL ? curveAt(tk, data[i * 3]) : data[i * 3], z)[k];
        if (w > 0) { const r = mapL ? chromaRatio(data[i * 3], curveAt(tk, data[i * 3])) : 1; rows.push([data[i * 3 + 1] * r, data[i * 3 + 2] * r, w]); W += w; }
      }
      if (W < 1e-6) return null;
      const med = (c) => { rows.sort((p, q) => p[c] - q[c]); let acc = 0; for (const r of rows) { acc += r[2]; if (acc >= W / 2) return r[c]; } return rows[rows.length - 1][c]; };
      return [med(0), med(1), W / n];
    });
    for (let k = 0; k < 3; k++) if (!mean[k] || mean[k][2] < 0.01) mean[k] = null; // too few pixels to trust
    for (let k = 0; k < 3; k++) if (!mean[k]) mean[k] = mean[k - 1] || mean[k + 1] || mean.find(Boolean) || [0, 0, 0];
    // How far colors stray from the zone's typical color, per zone.
    const dev = [0, 0, 0], wsum = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const L2 = mapL ? curveAt(tk, data[i * 3]) : data[i * 3];
      const w = zoneWeights(L2, z), r = mapL ? chromaRatio(data[i * 3], L2) : 1;
      for (let k = 0; k < 3; k++) if (w[k] > 0) { dev[k] += w[k] * Math.hypot(data[i * 3 + 1] * r - mean[k][0], data[i * 3 + 2] * r - mean[k][1]); wsum[k] += w[k]; }
    }
    return { mean, spread: dev.map((d, k) => (wsum[k] > 1e-6 ? d / wsum[k] : 0)) };
  };
  const S = stats(src, ns, true), R = stats(ref, nr, false);
  for (let k = 0; k < 3; k++) {
    const kk = S.spread[k] > 1e-4 ? Math.min(1.4, Math.max(0.3, R.spread[k] / S.spread[k])) : 1;
    p['k' + k] = kk;
    p['oa' + k] = R.mean[k][0] - kk * S.mean[k][0];
    p['ob' + k] = R.mean[k][1] - kk * S.mean[k][1];
  }

  // The reference's palette: the range of color it ever uses, relative to lightness, as a box
  // along its main color axis. Colors outside are eased back in, so a reference with no blue
  // in it leaves no blue in the match.
  const uv = [];
  for (let i = 0; i < nr; i++) { const L = ref[i * 3]; if (L > 0.1) uv.push([ref[i * 3 + 1] / L, ref[i * 3 + 2] / L]); }
  if (uv.length > 50) {
    let mu = 0, mv = 0; for (const [u, v] of uv) { mu += u; mv += v; } mu /= uv.length; mv /= uv.length;
    let suu = 0, svv = 0, suv = 0; for (const [u, v] of uv) { suu += (u - mu) ** 2; svv += (v - mv) ** 2; suv += (u - mu) * (v - mv); }
    p.pang = 0.5 * Math.atan2(2 * suv, suu - svv);
    const c = Math.cos(p.pang), sn = Math.sin(p.pang);
    const P = Float32Array.from(uv.map(([u, v]) => c * u + sn * v)).sort(), Q = Float32Array.from(uv.map(([u, v]) => -sn * u + c * v)).sort();
    p.plo = quantile(P, 0.06); p.phi = quantile(P, 0.98); p.qlo = quantile(Q, 0.04); p.qhi = quantile(Q, 0.96);
  }
  return p;
}

// Ease x back toward [lo, hi]: inside is untouched, overshoot is compressed to a small knee.
export function softClamp(x, lo, hi) {
  const s = Math.max(1e-4, 0.05 * (hi - lo));
  if (x < lo) return lo - s * (1 - Math.exp((x - lo) / s));
  if (x > hi) return hi + s * (1 - Math.exp((hi - x) / s));
  return x;
}

// The match look, in JS. rgb in 0..1; returns rgb in 0..1. Mirrors the GLSL exactly.
export function applyMatch(rgb, p) {
  const lab = srgbToLab(rgb[0], rgb[1], rgb[2]);
  const tk = Array.from({ length: KNOTS }, (_, i) => p['t' + i]);
  let L = lab[0] + (curveAt(tk, lab[0]) - lab[0]) * p.tone;
  const w = zoneWeights(L, [p.z0, p.z1, p.z2]);
  const oa = w[0] * p.oa0 + w[1] * p.oa1 + w[2] * p.oa2, ob = w[0] * p.ob0 + w[1] * p.ob1 + w[2] * p.ob2;
  const r = chromaRatio(lab[0], L) * (w[0] * p.k0 + w[1] * p.k1 + w[2] * p.k2);
  let a = lab[1] + (lab[1] * r + oa - lab[1]) * p.color;
  let b = lab[2] + (lab[2] * r + ob - lab[2]) * p.color;
  { // squeeze into the reference palette
    const d = Math.max(L, 0.05), c = Math.cos(p.pang), sn = Math.sin(p.pang);
    const u = a / d, v = b / d;
    const P = softClamp(c * u + sn * v, p.plo, p.phi), Q = softClamp(-sn * u + c * v, p.qlo, p.qhi);
    const a2 = (c * P - sn * Q) * d, b2 = (sn * P + c * Q) * d;
    a += (a2 - a) * p.palette * p.color; b += (b2 - b) * p.palette * p.color;
  }
  L = (L - 0.4) * p.contrast + 0.4 + p.exposure * 0.2;
  L = Math.max(L, 0);
  const lit = Math.min(1, Math.max(0, L / 0.3)); const sm = lit * lit * (3 - 2 * lit);
  a = (a + p.tint * 0.08 * sm) * p.saturation;
  b = (b + p.warmth * 0.08 * sm) * p.saturation;
  return labToSrgb(L, a, b);
}
