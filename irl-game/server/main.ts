// HTTP front door: serves every client page and carries events both ways.
//
//   server -> device : Server-Sent Events on GET /api/stream?device=<id>
//   device -> server : POST /api/event  { device, type, ...fields }
//
// SSE instead of WebSockets keeps this dependency-free, and browsers
// reconnect an EventSource on their own, which is what "fail soft" wants when
// a tablet's Wi-Fi drops in the en suite.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { Platform } from './platform.ts';
import { rulesets } from './rulesets/index.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');

const { values: args } = parseArgs({
  options: {
    config: { type: 'string', default: 'config/playtest.json' },
    ruleset: { type: 'string', default: 'skeleton-crew' },
    port: { type: 'string', default: '8080' },
    log: { type: 'string', default: 'logs/game.jsonl' },
    fresh: { type: 'boolean', default: false },
    // Browsers only allow the camera (QR scanning) on https or localhost.
    cert: { type: 'string' },
    key: { type: 'string' },
  },
});

const ruleset = rulesets[args.ruleset!];
if (!ruleset) throw new Error(`unknown ruleset ${args.ruleset}; have ${Object.keys(rulesets).join(', ')}`);
const config = JSON.parse(fs.readFileSync(path.resolve(ROOT, args.config!), 'utf8'));
const logFile = path.resolve(ROOT, args.log!);
if (args.fresh && fs.existsSync(logFile)) fs.rmSync(logFile);

const platform = new Platform({ ruleset, config, logFile });
platform.start();

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
};

function sendFile(res: http.ServerResponse, file: string) {
  fs.readFile(file, (err, buf) => {
    if (err) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(buf);
  });
}

function json(res: http.ServerResponse, code: number, body: unknown) {
  res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 64_000) req.destroy();
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function indexPage() {
  const rows = platform
    .deviceStatus()
    .map((d) => {
      const href = d.kind === 'station' ? `/station/${d.id}` : d.kind === 'display' ? `/bridge` : d.kind === 'panel' ? `/gm` : null;
      const name = d.label ?? d.id;
      return `<li>${href ? `<a href="${href}">${name}</a>` : name}<span>${d.room ?? ''} · ${d.kind}</span></li>`;
    })
    .join('');
  return `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>${config.title ?? 'Ship'} · devices</title><link rel=stylesheet href="/static/shared/style.css">
<body class="index"><main><h1>${(config.title ?? 'Ship').toUpperCase()}</h1>
<p class="sub">Open the page for each device on that device's browser.</p><ul class="devlist">${rows}</ul></main>`;
}

const handler: http.RequestListener = async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  const p = url.pathname;

  if (req.method === 'GET' && p === '/') {
    res.writeHead(200, { 'content-type': TYPES['.html'] }).end(indexPage());
    return;
  }
  if (req.method === 'GET' && /^\/station\/[\w-]+\/?$/.test(p)) return sendFile(res, path.join(PUBLIC, 'station/index.html'));
  if (req.method === 'GET' && (p === '/bridge' || p === '/bridge/')) return sendFile(res, path.join(PUBLIC, 'bridge/index.html'));
  if (req.method === 'GET' && (p === '/gm' || p === '/gm/')) return sendFile(res, path.join(PUBLIC, 'gm/index.html'));
  if (req.method === 'GET' && p.startsWith('/static/')) {
    const file = path.normalize(path.join(PUBLIC, p.slice('/static/'.length)));
    if (!file.startsWith(PUBLIC)) return void res.writeHead(403).end();
    return sendFile(res, file);
  }
  if (req.method === 'GET' && p === '/vendor/jsQR.js') {
    return sendFile(res, path.join(ROOT, 'node_modules/jsqr/dist/jsQR.js'));
  }

  if (req.method === 'GET' && p === '/api/stream') {
    const id = url.searchParams.get('device') ?? '';
    if (!platform.devices.has(id)) return json(res, 404, { error: `unknown device ${id}` });
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.write('retry: 1500\n\n');
    const disconnect = platform.connect(id, { send: (msg) => res.write(`data: ${JSON.stringify(msg)}\n\n`) });
    const beat = setInterval(() => {
      res.write(`: beat\n\n`);
      platform.touch(id);
    }, 10_000);
    req.on('close', () => {
      clearInterval(beat);
      disconnect();
    });
    return;
  }

  if (req.method === 'POST' && p === '/api/event') {
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { error: 'bad json' });
    }
    const device = String(body.device ?? '');
    const type = String(body.type ?? '');
    const dev = platform.devices.get(device);
    if (!dev || !type) return json(res, 400, { error: 'need a known device and a type' });
    // Only control panels may send GM commands; nobody may impersonate the server.
    if (type.startsWith('system.') || (type.startsWith('gm.') && dev.kind !== 'panel')) {
      return json(res, 403, { error: `${device} may not send ${type}` });
    }
    platform.touch(device);
    const { t: _ignored, ...rest } = body;
    const e = platform.ingest({ ...rest, device, type } as never);
    return json(res, 200, { ok: true, t: e.t });
  }

  if (req.method === 'GET' && p === '/api/state') {
    return json(res, 200, { state: platform.state, devices: platform.deviceStatus(), events: platform.recentEvents(100) });
  }

  res.writeHead(404).end('not found');
};

const tls = args.cert && args.key;
const server = tls
  ? https.createServer({ cert: fs.readFileSync(args.cert!), key: fs.readFileSync(args.key!) }, handler)
  : http.createServer(handler);

const port = Number(args.port);
server.listen(port, '0.0.0.0', () => {
  const addrs = Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a && a.family === 'IPv4' && !a.internal)
    .map((a) => `${tls ? 'https' : 'http'}://${a!.address}:${port}/`);
  console.log(`\n  ${String(config.title ?? 'Ship').toUpperCase()} server (${ruleset.name}, ${path.basename(args.config!)})`);
  console.log(`  this machine:  ${tls ? 'https' : 'http'}://localhost:${port}/`);
  for (const a of addrs) console.log(`  house Wi-Fi:   ${a}`);
  console.log(`  ${os.hostname()}.local should also work on most networks.\n`);
});
