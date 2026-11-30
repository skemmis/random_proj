#!/usr/bin/env node
// Local server for the mixer: serves the UI, streams media with Range support,
// probes/proxies/analyzes files with ffmpeg, stores projects, and writes recordings.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { Analyzer, SR } from './analysis.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      out[k] = v !== undefined ? v : (argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true);
    }
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));
const expand = (p) => path.resolve(String(p).replace(/^~(?=$|\/|\\)/, os.homedir()));
const MEDIA_DIR = expand(args.media || process.env.MIXER_MEDIA || path.join(ROOT, 'media'));
const DATA_DIR = expand(args.data || process.env.MIXER_DATA || path.join(ROOT, 'data'));
const PORT = +(args.port || process.env.PORT || 4777);
const HOST = args.host || '127.0.0.1';
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';

const DIRS = {
  cache: path.join(DATA_DIR, 'cache'),
  proxies: path.join(DATA_DIR, 'proxies'),
  reversed: path.join(DATA_DIR, 'reversed'),
  thumbs: path.join(DATA_DIR, 'thumbs'),
  projects: path.join(DATA_DIR, 'projects'),
  renders: path.join(DATA_DIR, 'renders'),
};
for (const d of [MEDIA_DIR, ...Object.values(DIRS)]) fs.mkdirSync(d, { recursive: true });

const VIDEO_EXT = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv', '.avi', '.flv', '.mpg', '.mpeg', '.ts', '.wmv', '.ogv']);
const AUDIO_EXT = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.aiff', '.aif']);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.ogv': 'video/ogg', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg',
};

// ---------- media index ----------
const media = new Map(); // id -> { id, rel, abs, size, mtime, probe, ... }
const idFor = (rel) => crypto.createHash('sha1').update(rel).digest('hex').slice(0, 12);

async function walk(dir, base = dir, out = []) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) { if (abs !== ROOT && abs !== DATA_DIR) await walk(abs, base, out); } // never list the mixer's own files as media
    else {
      const ext = path.extname(e.name).toLowerCase();
      if (VIDEO_EXT.has(ext) || AUDIO_EXT.has(ext)) out.push({ abs, rel: path.relative(base, abs).split(path.sep).join('/') });
    }
  }
  return out;
}

function run(cmd, argv, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, argv, { maxBuffer: 64 * 1024 * 1024, ...opts }, (err, stdout, stderr) => {
      if (err) { err.stderr = stderr; reject(err); } else resolve(stdout);
    });
  });
}

async function probe(abs) {
  const out = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs]);
  const j = JSON.parse(out);
  const v = j.streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const fr = v && (v.avg_frame_rate || v.r_frame_rate || '0/1').split('/').map(Number);
  return {
    format: j.format.format_name,
    duration: +j.format.duration || +(v && v.duration) || +(a && a.duration) || 0,
    video: v ? { codec: v.codec_name, width: v.width, height: v.height, fps: fr && fr[1] ? +(fr[0] / fr[1]).toFixed(3) : 0, pix: v.pix_fmt } : null,
    audio: a ? { codec: a.codec_name, channels: a.channels, rate: +a.sample_rate } : null,
  };
}

// Can Chrome play this file directly, with snappy seeking?
function browserPlayable(p) {
  const f = p.format || '';
  const vOk = !p.video || ['h264', 'vp8', 'vp9', 'av1'].includes(p.video.codec) && (!p.video.pix || /^yuv420p$|^yuvj420p$/.test(p.video.pix));
  const aOk = !p.audio || ['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_f32le'].includes(p.audio.codec);
  const cOk = /mp4|mov|webm|matroska|mp3|wav|flac|ogg/.test(f);
  if (/matroska/.test(f) && p.video && p.video.codec === 'h264') return false; // mkv+h264 is unreliable in Chrome
  return vOk && aOk && cOk;
}

const proxyPath = (m) => path.join(DIRS.proxies, `${m.id}-${m.mtime}.mp4`);
const analysisPath = (m) => path.join(DIRS.cache, `${m.id}-${m.mtime}.analysis.json`);

async function scanMedia() {
  const files = await walk(MEDIA_DIR);
  const seen = new Set();
  for (const f of files) {
    const id = idFor(f.rel);
    seen.add(id);
    const st = await fsp.stat(f.abs);
    const mtime = Math.round(st.mtimeMs);
    let m = media.get(id);
    if (m && m.mtime === mtime && m.probe) continue;
    m = { id, rel: f.rel, abs: f.abs, size: st.size, mtime, name: path.basename(f.rel).replace(/\.[^.]+$/, '') };
    const cacheFile = path.join(DIRS.cache, `${id}-${mtime}.probe.json`);
    try { m.probe = JSON.parse(await fsp.readFile(cacheFile, 'utf8')); }
    catch {
      try { m.probe = await probe(f.abs); await fsp.writeFile(cacheFile, JSON.stringify(m.probe)); }
      catch (e) { m.error = 'ffprobe failed: ' + (e.stderr || e.message).slice(0, 300); }
    }
    media.set(id, m);
  }
  for (const id of [...media.keys()]) if (!seen.has(id)) media.delete(id);
}

function mediaJSON(m) {
  const hasProxy = fs.existsSync(proxyPath(m));
  const playable = m.probe ? browserPlayable(m.probe) : false;
  return {
    id: m.id, name: m.name, rel: m.rel, size: m.size, error: m.error || null,
    duration: m.probe ? m.probe.duration : 0,
    video: m.probe ? m.probe.video : null, audio: m.probe ? m.probe.audio : null,
    playable, hasProxy,
    url: hasProxy ? `/media/${m.id}/proxy` : (playable ? `/media/${m.id}/orig` : null),
    hasAnalysis: fs.existsSync(analysisPath(m)),
    jobs: [...jobs.values()].filter((j) => j.mediaId === m.id && j.state !== 'done').map(jobJSON),
  };
}

// ---------- jobs ----------
const jobs = new Map();
let jobSeq = 0;
const queue = [];
let running = 0;
const MAX_JOBS = Math.max(1, Math.min(3, os.cpus().length >> 2));

function addJob(kind, mediaId, label, fn) {
  const existing = [...jobs.values()].find((j) => j.kind === kind && j.key === label && j.state !== 'error' && j.state !== 'done');
  if (existing) return existing;
  const job = { id: String(++jobSeq), kind, key: label, mediaId, label, state: 'queued', progress: 0, error: null, result: null, created: Date.now() };
  job.fn = fn;
  jobs.set(job.id, job);
  queue.push(job);
  pump();
  return job;
}
function pump() {
  while (running < MAX_JOBS && queue.length) {
    const job = queue.shift();
    running++;
    job.state = 'running';
    Promise.resolve().then(() => job.fn(job)).then((r) => { job.result = r || null; job.state = 'done'; job.progress = 1; })
      .catch((e) => { job.state = 'error'; job.error = String(e.stderr || e.message || e).slice(-800); console.error(`[job ${job.label}]`, job.error); })
      .finally(() => { running--; job.finished = Date.now(); pump(); });
  }
}
const jobJSON = (j) => ({ id: j.id, kind: j.kind, mediaId: j.mediaId, label: j.label, state: j.state, progress: j.progress, error: j.error, result: j.result });

// Run ffmpeg, reporting progress from -progress output against a known duration.
function ffmpeg(argv, { duration = 0, onProgress, stdout } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-progress', 'pipe:2', ...argv], { stdio: ['ignore', stdout ? 'pipe' : 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => {
      const s = d.toString();
      err = (err + s).slice(-4000);
      const m = s.match(/out_time_(?:us|ms)=(\d+)/g);
      if (m && duration && onProgress) {
        const us = +m[m.length - 1].split('=')[1];
        onProgress(Math.min(0.999, us / 1e6 / duration));
      }
    });
    if (stdout) stdout(p.stdout);
    p.on('error', reject);
    p.on('close', (code) => code === 0 ? resolve() : reject(Object.assign(new Error(`ffmpeg exited ${code}`), { stderr: err })));
  });
}

function startProxy(m) {
  const out = proxyPath(m);
  return addJob('proxy', m.id, `proxy:${m.id}`, async (job) => {
    const tmp = out + '.part.mp4';
    const argv = ['-i', m.abs];
    if (m.probe.video) {
      // 720p, short GOP so seeking and short loops are snappy.
      argv.push('-map', '0:v:0', '-vf', "scale='min(1280,iw)':-2:flags=bicubic,format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
        '-g', '12', '-keyint_min', '12', '-sc_threshold', '0');
    }
    if (m.probe.audio) argv.push('-map', '0:a:0', '-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    argv.push('-movflags', '+faststart', tmp);
    await ffmpeg(argv, { duration: m.probe.duration, onProgress: (p) => (job.progress = p) });
    await fsp.rename(tmp, out);
  });
}

function startAnalysis(m) {
  const out = analysisPath(m);
  return addJob('analysis', m.id, `analysis:${m.id}`, async (job) => {
    if (!m.probe.audio) {
      const empty = { sr: SR, duration: m.probe.duration, peaksPerSec: 100, peaks: '', env: '', envFps: SR / 256, bpm: 0, beatStrength: 0, beats: [] };
      await fsp.writeFile(out, JSON.stringify(empty));
      return;
    }
    const an = new Analyzer();
    let carry = null;
    await ffmpeg(['-i', m.abs, '-vn', '-map', '0:a:0', '-ac', '1', '-ar', String(SR), '-f', 's16le', 'pipe:1'], {
      duration: m.probe.duration,
      onProgress: (p) => (job.progress = p * 0.95),
      stdout: (s) => s.on('data', (chunk) => {
        let buf = carry ? Buffer.concat([carry, chunk]) : chunk;
        const even = buf.length & ~1;
        carry = even < buf.length ? buf.subarray(even) : null;
        const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + even);
        an.push(new Int16Array(ab));
      }),
    });
    const res = an.finish();
    await fsp.writeFile(out, JSON.stringify(res));
    return { bpm: res.bpm, beats: res.beats.length };
  });
}

// Reverse a section by reversing short chunks and concatenating them backwards,
// so memory stays bounded no matter how long the section is.
function startReverse(m, tin, tout) {
  const key = `${m.id}-${m.mtime}-${tin.toFixed(3)}-${tout.toFixed(3)}`;
  const out = path.join(DIRS.reversed, key + '.mp4');
  const job = addJob('reverse', m.id, `reverse:${key}`, async (job) => {
    if (fs.existsSync(out)) return { url: `/reversed/${key}.mp4` };
    const src = fs.existsSync(proxyPath(m)) ? proxyPath(m) : m.abs;
    const CH = 4;
    const len = tout - tin;
    const n = Math.max(1, Math.ceil(len / CH - 1e-6));
    const dir = await fsp.mkdtemp(path.join(DIRS.reversed, 'tmp-'));
    const parts = [];
    try {
      for (let k = n - 1; k >= 0; k--) {
        const s = tin + k * CH, d = Math.min(CH, tout - s);
        const part = path.join(dir, `p${k}.mp4`);
        const argv = ['-ss', s.toFixed(4), '-t', d.toFixed(4), '-i', src];
        if (m.probe.video) argv.push('-map', '0:v:0', '-vf', "scale='min(1280,iw)':-2,reverse,format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-g', '12');
        if (m.probe.audio) argv.push('-map', '0:a:0', '-af', 'areverse', '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-ar', '48000');
        argv.push(part);
        await ffmpeg(argv);
        parts.push(part);
        job.progress = parts.length / (n + 1);
      }
      const list = path.join(dir, 'list.txt');
      await fsp.writeFile(list, parts.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', out]);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
    return { url: `/reversed/${key}.mp4` };
  });
  if (fs.existsSync(out)) { job.state = 'done'; job.progress = 1; job.result = { url: `/reversed/${key}.mp4` }; }
  return job;
}

// ---------- recordings ----------
const recordings = new Map();
const exportsRunning = new Map();

// ---------- http helpers ----------
function send(res, code, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': isBuf ? 'application/octet-stream' : (typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json'), 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
function readBody(req, limit = 50 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJSON(req) { const b = await readBody(req); return b.length ? JSON.parse(b.toString('utf8')) : {}; }

async function streamFile(req, res, file, type) {
  let st;
  try { st = await fsp.stat(file); } catch { return send(res, 404, 'not found'); }
  const size = st.size;
  const ctype = type || MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  const base = { 'Content-Type': ctype, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' };
  if (range) {
    const m = /bytes=(\d*)-(\d*)/.exec(range);
    let start = m[1] ? +m[1] : size - +m[2];
    let end = m[1] && m[2] ? +m[2] : size - 1;
    if (!m[1] && m[2]) end = size - 1;
    if (start >= size || start < 0) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    end = Math.min(end, size - 1);
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file, { start, end }).pipe(res);
  } else {
    res.writeHead(200, { ...base, 'Content-Length': size });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  }
}

const safeName = (s) => String(s || 'untitled').replace(/[^\w\- .]+/g, '_').slice(0, 80) || 'untitled';

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  const M = req.method;

  if (p === '/api/config') return send(res, 200, { mediaDir: MEDIA_DIR, dataDir: DATA_DIR, version: 1 });

  if (p === '/api/media' && M === 'GET') {
    await scanMedia();
    return send(res, 200, [...media.values()].sort((a, b) => a.rel.localeCompare(b.rel)).map(mediaJSON));
  }

  let mm;
  if ((mm = p.match(/^\/media\/(\w+)\/(orig|proxy)$/))) {
    const m = media.get(mm[1]);
    if (!m) return send(res, 404, 'unknown media');
    if (mm[2] === 'proxy') return streamFile(req, res, proxyPath(m), 'video/mp4');
    const ext = path.extname(m.abs).toLowerCase();
    // Chrome plays Matroska-with-webm-codecs when told it's webm.
    return streamFile(req, res, m.abs, ext === '.mkv' ? 'video/webm' : undefined);
  }
  if ((mm = p.match(/^\/reversed\/([\w.\-]+\.mp4)$/))) return streamFile(req, res, path.join(DIRS.reversed, mm[1]), 'video/mp4');
  if ((mm = p.match(/^\/renders\/([^/]+)$/))) return streamFile(req, res, path.join(DIRS.renders, mm[1]));

  if ((mm = p.match(/^\/api\/media\/(\w+)\/(proxy|analyze|reverse)$/)) && M === 'POST') {
    const m = media.get(mm[1]);
    if (!m || !m.probe) return send(res, 404, { error: 'unknown media' });
    if (mm[2] === 'proxy') return send(res, 200, jobJSON(startProxy(m)));
    if (mm[2] === 'analyze') return send(res, 200, jobJSON(startAnalysis(m)));
    const body = await readJSON(req);
    const tin = Math.max(0, +body.in || 0), tout = Math.min(m.probe.duration, +body.out || 0);
    if (!(tout > tin)) return send(res, 400, { error: 'bad range' });
    return send(res, 200, jobJSON(startReverse(m, tin, tout)));
  }

  if ((mm = p.match(/^\/api\/media\/(\w+)\/analysis$/))) {
    const m = media.get(mm[1]);
    if (!m) return send(res, 404, { error: 'unknown media' });
    const f = analysisPath(m);
    if (fs.existsSync(f)) return streamFile(req, res, f, 'application/json');
    if (m.probe) startAnalysis(m);
    return send(res, 202, { pending: true });
  }

  if ((mm = p.match(/^\/api\/media\/(\w+)\/thumb$/))) {
    const m = media.get(mm[1]);
    if (!m || !m.probe || !m.probe.video) return send(res, 404, 'no video');
    const t = Math.max(0, Math.min(m.probe.duration - 0.1, +(url.searchParams.get('t') || m.probe.duration * 0.2)));
    const f = path.join(DIRS.thumbs, `${m.id}-${m.mtime}-${t.toFixed(1)}.jpg`);
    if (!fs.existsSync(f)) {
      try { await ffmpeg(['-ss', t.toFixed(2), '-i', m.abs, '-frames:v', '1', '-vf', 'scale=320:-2', '-q:v', '4', f]); }
      catch { return send(res, 500, 'thumb failed'); }
    }
    return streamFile(req, res, f, 'image/jpeg');
  }

  if (p === '/api/jobs') return send(res, 200, [...jobs.values()].filter((j) => j.state !== 'done' || Date.now() - j.finished < 30000).map(jobJSON));
  if ((mm = p.match(/^\/api\/jobs\/(\w+)$/))) {
    const j = jobs.get(mm[1]);
    return j ? send(res, 200, jobJSON(j)) : send(res, 404, { error: 'no job' });
  }

  // projects
  if (p === '/api/projects' && M === 'GET') {
    const files = (await fsp.readdir(DIRS.projects)).filter((f) => f.endsWith('.json'));
    const list = await Promise.all(files.map(async (f) => ({ name: f.slice(0, -5), mtime: (await fsp.stat(path.join(DIRS.projects, f))).mtimeMs })));
    return send(res, 200, list.sort((a, b) => b.mtime - a.mtime));
  }
  if ((mm = p.match(/^\/api\/projects\/([^/]+)$/))) {
    const f = path.join(DIRS.projects, safeName(mm[1]) + '.json');
    if (M === 'GET') return fs.existsSync(f) ? streamFile(req, res, f, 'application/json') : send(res, 404, { error: 'no project' });
    if (M === 'PUT') {
      const body = await readBody(req);
      JSON.parse(body.toString('utf8'));
      if (fs.existsSync(f)) await fsp.copyFile(f, f + '.bak');
      await fsp.writeFile(f + '.tmp', body); await fsp.rename(f + '.tmp', f);
      return send(res, 200, { ok: true });
    }
  }

  // recordings: browser streams MediaRecorder chunks; we append to disk.
  if (p === '/api/record/start' && M === 'POST') {
    const body = await readJSON(req);
    const id = crypto.randomBytes(6).toString('hex');
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const name = `${safeName(body.name || 'mix')}-${stamp}.webm`;
    const file = path.join(DIRS.renders, name);
    recordings.set(id, { id, file, name, stream: fs.createWriteStream(file), bytes: 0 });
    return send(res, 200, { id, name });
  }
  if ((mm = p.match(/^\/api\/record\/(\w+)\/chunk$/)) && M === 'POST') {
    const r = recordings.get(mm[1]);
    if (!r) return send(res, 404, { error: 'no recording' });
    const b = await readBody(req, 512 * 1024 * 1024);
    r.bytes += b.length;
    if (!r.stream.write(b)) await new Promise((ok) => r.stream.once('drain', ok));
    return send(res, 200, { bytes: r.bytes });
  }
  if ((mm = p.match(/^\/api\/record\/(\w+)\/finish$/)) && M === 'POST') {
    const r = recordings.get(mm[1]);
    if (!r) return send(res, 404, { error: 'no recording' });
    const body = await readJSON(req);
    await new Promise((ok) => r.stream.end(ok));
    recordings.delete(r.id);
    const result = { file: r.file, url: `/renders/${encodeURIComponent(r.name)}`, bytes: r.bytes };
    if (body.mp4) {
      const mp4 = r.file.replace(/\.webm$/, '.mp4');
      const job = addJob('encode', null, `encode:${r.name}`, async (job) => {
        await ffmpeg(['-i', r.file, '-r', String(Math.min(120, Math.max(1, +body.fps || 30))), '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', mp4],
          { duration: +body.duration || 0, onProgress: (p) => (job.progress = p) });
        return { file: mp4, url: `/renders/${encodeURIComponent(path.basename(mp4))}` };
      });
      result.job = jobJSON(job);
    }
    return send(res, 200, result);
  }

  // exact export: the browser renders the timeline frame by frame and streams raw frames here;
  // ffmpeg encodes them and mixes the sound straight from the source files.
  if (p === '/api/export/start' && M === 'POST') {
    const b = await readJSON(req);
    const w = Math.round(+b.width), h = Math.round(+b.height), fps = Math.min(120, Math.max(1, +b.fps || 30));
    const dur = +b.duration;
    if (!(w > 0 && h > 0 && w <= 4096 && h <= 4096 && dur > 0)) return send(res, 400, { error: 'bad size or duration' });
    const id = crypto.randomBytes(6).toString('hex');
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
    const name = `${safeName(b.name || 'mix')}-${stamp}.mp4`;
    const file = path.join(DIRS.renders, name);
    const argv = ['-hide_banner', '-nostdin', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0'];
    const chains = [], labels = [];
    for (const a of (b.audio || []).slice(0, 400)) {
      const m = media.get(a.mediaId);
      if (!m || !m.probe || !m.probe.audio || !(a.dur > 0)) continue;
      const k = labels.length + 1;
      const tempo = Math.min(4, Math.max(0.25, +a.tempo || 1));
      argv.push('-ss', Math.max(0, +a.src).toFixed(4), '-t', (a.dur * tempo).toFixed(4), '-i', m.abs);
      const fl = ['aresample=48000', 'aformat=sample_fmts=fltp:channel_layouts=stereo'];
      if (tempo !== 1) { let t = tempo; while (t > 2) { fl.push('atempo=2'); t /= 2; } while (t < 0.5) { fl.push('atempo=0.5'); t *= 2; } fl.push(`atempo=${t.toFixed(5)}`); }
      if (a.gain != null && +a.gain !== 1) fl.push(`volume=${(+a.gain).toFixed(4)}`);
      const curve = a.curve === 'linear' ? 'tri' : 'qsin';
      if (a.fadeIn > 0) fl.push(`afade=t=in:st=0:d=${(+a.fadeIn).toFixed(4)}:curve=${a.xin ? curve : 'tri'}`);
      if (a.fadeOut > 0) fl.push(`afade=t=out:st=${Math.max(0, a.dur - a.fadeOut).toFixed(4)}:d=${(+a.fadeOut).toFixed(4)}:curve=${a.xout ? curve : 'tri'}`);
      fl.push(`adelay=${Math.round(Math.max(0, +a.start) * 1000)}:all=1`);
      chains.push(`[${k}:a:0]${fl.join(',')}[a${k}]`);
      labels.push(`[a${k}]`);
    }
    chains.push('[0:v]vflip,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]');
    if (labels.length) chains.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,alimiter=limit=0.97:level=0,apad[a]`);
    argv.push('-filter_complex', chains.join(';'), '-map', '[v]');
    if (labels.length) argv.push('-map', '[a]', '-c:a', 'aac', '-b:a', '256k');
    argv.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '16', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-t', dur.toFixed(4), '-movflags', '+faststart', file);
    const proc = spawn(FFMPEG, argv, { stdio: ['pipe', 'ignore', 'pipe'] });
    const ex = { id, file, name, proc, err: '', bytes: 0, closed: null, failed: null };
    proc.stderr.on('data', (d) => { ex.err = (ex.err + d.toString()).slice(-3000); });
    proc.stdin.on('error', () => {});
    ex.closed = new Promise((ok) => { proc.on('error', (e) => { ex.failed = String(e.message); ok(-1); }); proc.on('close', (code) => { if (code !== 0) ex.failed = ex.failed || ex.err.slice(-600) || `ffmpeg exited ${code}`; ok(code); }); });
    exportsRunning.set(id, ex);
    return send(res, 200, { id, name });
  }
  if ((mm = p.match(/^\/api\/export\/(\w+)\/(frames|finish|cancel)$/)) && M === 'POST') {
    const ex = exportsRunning.get(mm[1]);
    if (!ex) return send(res, 404, { error: 'no export' });
    if (mm[2] === 'frames') {
      const b = await readBody(req, 512 * 1024 * 1024);
      if (ex.failed) return send(res, 500, { error: ex.failed });
      ex.bytes += b.length;
      if (!ex.proc.stdin.write(b)) await Promise.race([new Promise((ok) => ex.proc.stdin.once('drain', ok)), ex.closed]);
      if (ex.failed) return send(res, 500, { error: ex.failed });
      return send(res, 200, { bytes: ex.bytes });
    }
    exportsRunning.delete(ex.id);
    if (mm[2] === 'cancel') {
      ex.proc.kill('SIGKILL'); await ex.closed;
      await fsp.rm(ex.file, { force: true });
      return send(res, 200, { ok: true });
    }
    ex.proc.stdin.end();
    await ex.closed;
    if (ex.failed) return send(res, 500, { error: ex.failed });
    return send(res, 200, { file: ex.file, name: ex.name, url: `/renders/${encodeURIComponent(ex.name)}` });
  }
  // Show a finished file in Finder / the file manager.
  if (p === '/api/reveal' && M === 'POST') {
    const b = await readJSON(req);
    const file = path.join(DIRS.renders, path.basename(String(b.name || '')));
    if (!fs.existsSync(file)) return send(res, 404, { error: 'no such file' });
    if (process.platform === 'darwin') spawn('open', ['-R', file], { stdio: 'ignore', detached: true }).unref();
    else if (process.platform === 'win32') spawn('explorer', ['/select,', file], { stdio: 'ignore', detached: true }).unref();
    else spawn('xdg-open', [DIRS.renders], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    return send(res, 200, { ok: true });
  }

  // static UI
  if (M === 'GET' || M === 'HEAD') {
    const rel = p === '/' ? '/index.html' : p;
    const file = path.join(ROOT, 'public', path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
    if (!file.startsWith(path.join(ROOT, 'public'))) return send(res, 403, 'forbidden');
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return streamFile(req, res, file);
  }
  send(res, 404, 'not found');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => { console.error(e); if (!res.headersSent) send(res, 500, { error: String(e.message || e) }); else res.end(); });
});
server.requestTimeout = 0;
server.listen(PORT, HOST, () => {
  console.log(`\n  acid mixer  →  http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}\n`);
  console.log(`  media folder: ${MEDIA_DIR}`);
  console.log(`  data folder:  ${DATA_DIR}\n`);
});
