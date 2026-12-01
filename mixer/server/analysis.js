// Audio analysis: waveform peaks, onset envelope, tempo and beat grid.
// Works on a stream of mono s16le PCM so hours-long files never sit in memory.

export const SR = 11025;
export const FFT_N = 512;
export const HOP = 256;
export const PEAKS_PER_SEC = 100;

function makeFFT(n) {
  const levels = Math.log2(n) | 0;
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / n); sin[i] = Math.sin(2 * Math.PI * i / n); }
  const rev = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let x = i, r = 0;
    for (let j = 0; j < levels; j++) { r = (r << 1) | (x & 1); x >>>= 1; }
    rev[i] = r;
  }
  return (re, im) => {
    for (let i = 0; i < n; i++) {
      const j = rev[i];
      if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = i, k = 0; j < i + half; j++, k += step) {
          const l = j + half;
          const tre = re[l] * cos[k] + im[l] * sin[k];
          const tim = -re[l] * sin[k] + im[l] * cos[k];
          re[l] = re[j] - tre; im[l] = im[j] - tim;
          re[j] += tre; im[j] += tim;
        }
      }
    }
  };
}

// Incremental analyzer. push() PCM Int16 samples, then finish().
export class Analyzer {
  constructor() {
    this.fft = makeFFT(FFT_N);
    this.win = new Float64Array(FFT_N);
    for (let i = 0; i < FFT_N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / FFT_N);
    this.buf = new Float64Array(FFT_N); // ring of last FFT_N samples
    this.filled = 0;
    this.sinceHop = 0;
    this.re = new Float64Array(FFT_N); this.im = new Float64Array(FFT_N);
    this.prevMag = new Float64Array(FFT_N / 2);
    this.env = [];
    this.peaks = [];
    this.peakBucket = SR / PEAKS_PER_SEC; // 110.25 samples
    this.peakAcc = 0; this.peakCount = 0; this.peakPos = 0;
    this.samples = 0;
    this.pos = 0;
  }

  push(int16) {
    const buf = this.buf;
    for (let i = 0; i < int16.length; i++) {
      const s = int16[i] / 32768;
      buf[this.pos] = s;
      this.pos = (this.pos + 1) % FFT_N;
      if (this.filled < FFT_N) this.filled++;
      this.samples++;
      const a = s < 0 ? -s : s;
      if (a > this.peakAcc) this.peakAcc = a;
      if (this.samples >= (this.peaks.length + 1) * this.peakBucket) {
        this.peaks.push(Math.min(255, Math.round(Math.sqrt(this.peakAcc) * 255)));
        this.peakAcc = 0;
      }
      if (++this.sinceHop >= HOP && this.filled === FFT_N) {
        this.sinceHop = 0;
        this.frame();
      }
    }
  }

  frame() {
    const { re, im, buf, win, prevMag } = this;
    for (let i = 0; i < FFT_N; i++) { re[i] = buf[(this.pos + i) % FFT_N] * win[i]; im[i] = 0; }
    this.fft(re, im);
    let flux = 0;
    // Skip DC; weight low end (kick/bass) a bit more since it carries the pulse.
    for (let k = 1; k < FFT_N / 2; k++) {
      const m = Math.log1p(1000 * Math.hypot(re[k], im[k]));
      const d = m - prevMag[k];
      if (d > 0) flux += d * (k < 24 ? 1.6 : 1);
      prevMag[k] = m;
    }
    this.env.push(flux);
  }

  finish() {
    const fps = SR / HOP;
    const raw = Float64Array.from(this.env);
    const n = raw.length;
    // High-pass the envelope: subtract a ~0.4 s moving average, half-wave rectify.
    const w = Math.round(0.4 * fps);
    const env = new Float64Array(n);
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += raw[i];
      if (i >= w) acc -= raw[i - w];
      const mean = acc / Math.min(i + 1, w);
      env[i] = Math.max(0, raw[i] - mean);
    }
    let sd = 0;
    for (let i = 0; i < n; i++) sd += env[i] * env[i];
    sd = Math.sqrt(sd / Math.max(1, n)) || 1;
    for (let i = 0; i < n; i++) env[i] /= sd;

    const { periods, strengths } = estimateTempo(env, fps);
    const beatsF = trackBeats(env, periods, fps);
    // Sub-frame refinement: parabolic interpolation around each beat's envelope peak.
    const beats = beatsF.map((f) => {
      let d = 0;
      if (f > 0 && f < n - 1) {
        const a = env[f - 1], b = env[f], c = env[f + 1];
        const den = a - 2 * b + c;
        if (den < 0) d = Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / den));
      }
      return +((f + d) / fps + (FFT_N / 2) / SR).toFixed(4);
    });
    // Overall BPM from the median inter-beat interval (finer than the integer lag).
    const ibi = [];
    for (let i = 1; i < beats.length; i++) ibi.push(beats[i] - beats[i - 1]);
    ibi.sort((a, b) => a - b);
    const mid = ibi.slice(ibi.length >> 2, Math.max(1, ibi.length - (ibi.length >> 2)));
    const med = mid.length ? mid.reduce((a, b) => a + b, 0) / mid.length : 0;
    const bpm = med ? +(60 / med).toFixed(1) : 0;
    const envU8 = new Uint8Array(n);
    for (let i = 0; i < n; i++) envU8[i] = Math.min(255, Math.round(env[i] * 40));
    const strength = strengths.length ? strengths.reduce((a, b) => a + b, 0) / strengths.length : 0;
    return {
      sr: SR, hop: HOP, duration: this.samples / SR,
      peaksPerSec: PEAKS_PER_SEC,
      peaks: Buffer.from(Uint8Array.from(this.peaks)).toString('base64'),
      env: Buffer.from(envU8).toString('base64'),
      envFps: fps,
      bpm, beatStrength: +strength.toFixed(3), beats,
    };
  }
}

// Windowed autocorrelation tempo estimate, with a log-gaussian prior around 120 BPM.
// Returns the period (in envelope frames) for every envelope frame.
export function estimateTempo(env, fps) {
  const n = env.length;
  const winLen = Math.round(8 * fps), hopLen = Math.round(2 * fps);
  const minLag = Math.round(fps * 60 / 190), maxLag = Math.round(fps * 60 / 55);
  const centers = [], lags = [], strengths = [];
  for (let start = 0; start + Math.min(winLen, n) <= n; start += hopLen) {
    const len = Math.min(winLen, n - start);
    if (len < maxLag * 2) break;
    let best = 0, bestLag = Math.round(fps / 2), e0 = 0;
    for (let i = 0; i < len; i++) e0 += env[start + i] * env[start + i];
    const scores = new Float64Array(maxLag + 1);
    for (let lag = minLag; lag <= maxLag; lag++) {
      let s = 0;
      for (let i = 0; i + lag < len; i++) s += env[start + i] * env[start + i + lag];
      s /= (len - lag);
      scores[lag] = s;
    }
    for (let lag = minLag; lag <= maxLag; lag++) {
      // Add energy at double-period so we prefer the true beat over half-beats.
      let s = scores[lag] + 0.5 * (2 * lag <= maxLag ? scores[2 * lag] : 0);
      const bpm = 60 * fps / lag;
      const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2));
      s *= prior;
      if (s > best) { best = s; bestLag = lag; }
    }
    centers.push(start + len / 2);
    lags.push(bestLag);
    strengths.push(e0 > 0 ? best / (e0 / len) : 0);
    if (len < winLen) break;
  }
  if (!lags.length) { centers.push(n / 2); lags.push(Math.round(fps / 2)); }
  // Median-smooth the lag sequence (5 windows) so tempo doesn't jitter.
  const sm = lags.map((_, i) => {
    const a = lags.slice(Math.max(0, i - 2), i + 3).sort((x, y) => x - y);
    return a[a.length >> 1];
  });
  const periods = new Float64Array(n);
  let wi = 0;
  for (let i = 0; i < n; i++) {
    while (wi + 1 < centers.length && Math.abs(centers[wi + 1] - i) < Math.abs(centers[wi] - i)) wi++;
    periods[i] = sm[wi];
  }
  return { periods, strengths };
}

// Ellis-style dynamic-programming beat tracker with a time-varying period.
export function trackBeats(env, periods, fps) {
  const n = env.length;
  if (n < 4) return [];
  const tight = 100;
  const score = new Float64Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    const tau = periods[i];
    let best = -Infinity, bestJ = -1;
    const lo = Math.max(0, Math.round(i - 2 * tau)), hi = Math.round(i - tau / 2);
    for (let j = lo; j <= hi; j++) {
      const r = Math.log((i - j) / tau);
      const s = score[j] - tight * r * r;
      if (s > best) { best = s; bestJ = j; }
    }
    score[i] = env[i] + (bestJ >= 0 ? Math.max(0, best) : 0);
    back[i] = bestJ >= 0 && best > 0 ? bestJ : -1;
  }
  // Pick the best-scoring frame in the final period as the last beat.
  const tail = Math.round(periods[n - 1]);
  let end = n - 1, bestS = -Infinity;
  for (let i = Math.max(0, n - tail); i < n; i++) if (score[i] > bestS) { bestS = score[i]; end = i; }
  const beats = [];
  for (let i = end; i >= 0; i = back[i]) { beats.push(i); if (back[i] < 0) break; }
  beats.reverse();
  return beats;
}
