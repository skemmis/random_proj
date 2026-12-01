// The reusable core: device registry, event bus, append-only event log,
// tick loop and per-device view fan-out. It hosts exactly one Ruleset.

import fs from 'node:fs';
import path from 'node:path';
import type { Command, Device, GameEvent, Ruleset } from './types.ts';

export interface Connection {
  /** Send one message to this device's client. */
  send(msg: unknown): void;
}

export interface DeviceStatus extends Device {
  connected: boolean;
  lastSeen: number | null;
}

export interface PlatformOptions<S, C> {
  ruleset: Ruleset<S, C>;
  config: C;
  /** Append-only JSONL log. Replayed on startup. Omit for an in-memory game. */
  logFile?: string;
  /** Injected clock, for tests. */
  now?: () => number;
}

/** Events the platform handles itself instead of passing to the ruleset. */
const RESET = 'gm.reset';

export class Platform<S = unknown, C = unknown> {
  readonly ruleset: Ruleset<S, C>;
  readonly config: C;
  state: S;
  readonly devices = new Map<string, DeviceStatus>();
  private conns = new Map<string, Set<Connection>>();
  private lastViews = new Map<string, string>();
  private recent: GameEvent[] = [];
  private logFile?: string;
  private now: () => number;
  private timer?: ReturnType<typeof setInterval>;
  private listeners = new Set<(e: GameEvent) => void>();

  constructor(opts: PlatformOptions<S, C>) {
    this.ruleset = opts.ruleset;
    this.config = opts.config;
    this.logFile = opts.logFile;
    this.now = opts.now ?? Date.now;
    for (const d of this.ruleset.devices(this.config)) {
      this.devices.set(d.id, { ...d, connected: false, lastSeen: null });
    }
    this.state = this.ruleset.setup(this.config);
    if (this.logFile) this.replay();
  }

  // ---------------------------------------------------------------- log

  private replay() {
    const file = this.logFile!;
    if (!fs.existsSync(file)) return;
    const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    let n = 0;
    for (const line of lines) {
      let e: GameEvent;
      try {
        e = JSON.parse(line);
      } catch {
        continue; // a torn final line after a crash
      }
      this.apply(e, { replaying: true });
      n++;
    }
    if (n) {
      // The server was down for an unknown time. Tell the ruleset, stamped at the
      // last known moment, so it can pause timers instead of expiring them.
      const last = this.recent.at(-1)?.t ?? this.now();
      this.ingest({ type: 'system.restored', device: 'server', t: last });
      console.log(`[platform] replayed ${n} events from ${path.basename(file)}`);
    }
  }

  private append(e: GameEvent) {
    if (!this.logFile) return;
    fs.mkdirSync(path.dirname(this.logFile), { recursive: true });
    fs.appendFileSync(this.logFile, JSON.stringify(e) + '\n');
  }

  private rotateLog() {
    if (!this.logFile || !fs.existsSync(this.logFile)) return;
    const stamp = new Date(this.now()).toISOString().replace(/[:.]/g, '-');
    const dest = this.logFile.replace(/\.jsonl$/, '') + `.${stamp}.jsonl`;
    fs.renameSync(this.logFile, dest);
  }

  // ---------------------------------------------------------------- events

  /** Accept an event from a device, the GM, or the server itself. */
  ingest(input: Omit<GameEvent, 't'> & { t?: number }): GameEvent {
    const e: GameEvent = { player: null, ...input, t: input.t ?? this.now() } as GameEvent;
    if (e.type === RESET) {
      this.rotateLog();
      this.state = this.ruleset.setup(this.config);
      this.recent = [];
      this.append(e);
      this.remember(e);
      this.pushViews();
      return e;
    }
    this.append(e);
    this.apply(e, { replaying: false });
    return e;
  }

  private apply(e: GameEvent, { replaying }: { replaying: boolean }) {
    if (e.type === RESET) {
      this.state = this.ruleset.setup(this.config);
      this.recent = [];
      this.remember(e);
      return;
    }
    const out = this.ruleset.onEvent(this.state, e, this.config);
    this.state = out.state;
    this.remember(e);
    if (!replaying) {
      for (const c of out.commands) this.dispatch(c);
      this.pushViews();
    }
  }

  private remember(e: GameEvent) {
    this.recent.push(e);
    if (this.recent.length > 200) this.recent.shift();
    for (const fn of this.listeners) fn(e);
  }

  onAnyEvent(fn: (e: GameEvent) => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  recentEvents(limit = 50) {
    return this.recent.slice(-limit);
  }

  /** Run time-based rules. Called on an interval by start(); call directly in tests. */
  tick() {
    const now = this.now();
    for (const e of this.ruleset.onTick(this.state, now, this.config)) {
      this.ingest({ ...e, device: 'server', t: now } as GameEvent);
    }
  }

  start(intervalMs = 250) {
    this.timer = setInterval(() => this.tick(), intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  // ---------------------------------------------------------------- devices

  connect(deviceId: string, conn: Connection): () => void {
    const dev = this.devices.get(deviceId);
    if (!dev) throw new Error(`unknown device ${deviceId}`);
    let set = this.conns.get(deviceId);
    if (!set) this.conns.set(deviceId, (set = new Set()));
    set.add(conn);
    dev.connected = true;
    dev.lastSeen = this.now();
    conn.send({ type: 'hello', device: dev, serverNow: this.now() });
    conn.send(this.viewMessage(dev));
    this.pushViews(); // the GM panel shows connection status
    return () => {
      set!.delete(conn);
      dev.connected = set!.size > 0;
      dev.lastSeen = this.now();
      this.pushViews();
    };
  }

  touch(deviceId: string) {
    const dev = this.devices.get(deviceId);
    if (dev) dev.lastSeen = this.now();
  }

  deviceStatus(): DeviceStatus[] {
    return [...this.devices.values()];
  }

  private dispatch(c: Command) {
    const targets = c.to ?? [...this.devices.keys()];
    for (const id of targets) {
      for (const conn of this.conns.get(id) ?? []) conn.send(c);
    }
  }

  private viewMessage(dev: Device) {
    let view = this.ruleset.view(this.state, dev, this.now(), this.config);
    if (dev.kind === 'panel') {
      // Control panels also see the platform itself: who is online, what happened.
      view = { ...(view as object), platform: { devices: this.deviceStatus(), events: this.recentEvents(40) } };
    }
    return { type: 'view', serverNow: this.now(), view };
  }

  /** Re-render every connected device's view and send the ones that changed. */
  pushViews() {
    for (const [id, conns] of this.conns) {
      if (!conns.size) continue;
      const dev = this.devices.get(id)!;
      const msg = this.viewMessage(dev);
      const key = JSON.stringify(msg.view);
      if (this.lastViews.get(id) === key) continue;
      this.lastViews.set(id, key);
      for (const conn of conns) conn.send(msg);
    }
  }

  /** Force a full re-send, e.g. for a client that just reconnected. */
  forgetView(deviceId: string) {
    this.lastViews.delete(deviceId);
  }
}
