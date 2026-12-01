// SKELETON CREW: the first ruleset. Hidden-traitor repairs across the house.
//
// The server never knows who anyone is. It counts task completions per
// station, runs sabotages and meetings, and checks win conditions. Tags,
// bodies and votes are social; the GM types the result of each meeting in.

import type { Command, Device, GameEvent, Outcome, Ruleset } from '../types.ts';

// ------------------------------------------------------------------ config

export interface TaskDef {
  /** Minigame name the station loads: "routing", "decode", or "scan". */
  app: string;
  /** How many completions this station accepts per round (one per card that lists it). */
  quota: number;
  /** For "scan": the QR code prefix that counts, e.g. "FUSE". */
  code?: string;
  label?: string;
}

export interface StationDef {
  id: string;
  section: string; // ship name, e.g. "Power Core"
  room: string; // house name, e.g. "TV room"
  color: string; // accent: gold | blue | red | amber | green | violet
  description?: string;
  caps?: string[];
  tasks: TaskDef[];
  /** Sabotage triggered by the secret botch move here. */
  botch?: string;
  /** For lock-type sabotages: which station gets sealed (defaults to this one). */
  botchTarget?: string;
}

export interface SabotageDef {
  name: string;
  /** Critical sabotages lose the game if not repaired in time. */
  critical?: boolean;
  /** Seconds until it expires (critical: game over; lock: unseals). */
  duration: number;
  /** Stations where crew must hold the stabiliser at the same time. */
  repair?: string[];
  /** Seconds all repair stations must be held together. */
  holdSeconds?: number;
  /** Lock-type: seals the target station for the duration. */
  lock?: boolean;
  announce?: string;
  fixed?: string;
}

export interface CrewConfig {
  title: string;
  crew: number; // default headcount, adjustable from the GM panel
  infiltrators: number;
  timers: {
    discussion: number;
    voting: number;
    botchCooldown: number;
    shiftChime: number;
  };
  bridge: { id: string; room: string; caps?: string[] };
  button?: { id: string; room: string };
  stations: StationDef[];
  sabotages: Record<string, SabotageDef>;
}

// ------------------------------------------------------------------ state

export type Phase = 'lobby' | 'shift' | 'meeting' | 'ended';
export type MeetingStage = 'discussion' | 'voting' | 'tally';

export interface ActiveSabotage {
  id: string;
  /** Station that was botched (never shown to players). */
  source: string;
  /** For lock sabotages, the sealed station. */
  target?: string;
  started: number;
  deadline: number;
  /** station id -> time the hold began */
  holding: Record<string, number>;
}

export interface CrewState {
  phase: Phase;
  paused: boolean;
  pausedAt: number | null;
  started: number | null;
  endedAt: number | null;
  crewAlive: number;
  infiltratorsAlive: number;
  /** station id -> app -> completions */
  done: Record<string, Record<string, number>>;
  sabotage: ActiveSabotage | null;
  botchReadyAt: number;
  nextChimeAt: number | null;
  meeting: { stage: MeetingStage; deadline: number | null; calledBy: string } | null;
  meetings: number;
  lastMilestone: number;
  winner: 'crew' | 'infiltrators' | null;
  reason: string | null;
  /** Count of every botch, honoured or not. GM-only, for the post-game story. */
  botches: { station: string; t: number; honoured: boolean }[];
}

// ------------------------------------------------------------------ helpers

const APP_LABELS: Record<string, string> = {
  routing: 'Power routing',
  decode: 'Signal decode',
  scan: 'Cargo scan',
};

export function totalTasks(config: CrewConfig) {
  return config.stations.reduce((n, s) => n + s.tasks.reduce((m, t) => m + t.quota, 0), 0);
}

export function doneTasks(state: CrewState) {
  let n = 0;
  for (const apps of Object.values(state.done)) for (const c of Object.values(apps)) n += c;
  return n;
}

function station(config: CrewConfig, id: string) {
  return config.stations.find((s) => s.id === id);
}

function sectionNames(config: CrewConfig, ids: string[]) {
  const names = ids.map((id) => station(config, id)?.section ?? id);
  return names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names.at(-1) : names[0] ?? '';
}

function speakers(config: CrewConfig) {
  const ids = [config.bridge.id];
  for (const s of config.stations) if (s.caps?.includes('speaker')) ids.push(s.id);
  return ids;
}

const say = (config: CrewConfig, text: string): Command => ({ type: 'audio.say', text, to: speakers(config) });
const sfx = (name: string, to?: string[]): Command => (to ? { type: 'audio.sfx', name, to } : { type: 'audio.sfx', name });

function shiftTimers(s: CrewState, by: number): CrewState {
  const sab = s.sabotage && { ...s.sabotage, deadline: s.sabotage.deadline + by, holding: {} };
  const meeting = s.meeting && { ...s.meeting, deadline: s.meeting.deadline === null ? null : s.meeting.deadline + by };
  return {
    ...s,
    sabotage: sab,
    meeting,
    botchReadyAt: s.botchReadyAt + by,
    nextChimeAt: s.nextChimeAt === null ? null : s.nextChimeAt + by,
  };
}

function end(s: CrewState, config: CrewConfig, winner: 'crew' | 'infiltrators', reason: string, line: string): Outcome<CrewState> {
  return {
    state: { ...s, phase: 'ended', winner, reason, sabotage: null, meeting: null, nextChimeAt: null, paused: false },
    commands: [sfx(winner === 'crew' ? 'victory' : 'defeat'), say(config, line)],
  };
}

function startSabotage(s: CrewState, config: CrewConfig, id: string, source: string, target: string | undefined, t: number): Outcome<CrewState> {
  const def = config.sabotages[id];
  const sabotage: ActiveSabotage = { id, source, target, started: t, deadline: t + def.duration * 1000, holding: {} };
  const where = sectionNames(config, def.lock ? [target!] : def.repair ?? []);
  const line = (def.announce ?? (def.critical ? `Warning. ${def.name}. Stabilise at {where}. {seconds} seconds.` : `${def.name} at {where}.`))
    .replace('{where}', where)
    .replace('{seconds}', String(def.duration));
  return { state: { ...s, sabotage }, commands: [sfx(def.critical ? 'alarm' : 'klaxon'), say(config, line)] };
}

function checkHeadcount(s: CrewState, config: CrewConfig): Outcome<CrewState> | null {
  if (s.phase !== 'shift' && s.phase !== 'meeting') return null;
  if (s.infiltratorsAlive <= 0) {
    return end(s, config, 'crew', 'All infiltrators ejected', 'All infiltrators have been ejected. The crew wins.');
  }
  if (s.infiltratorsAlive >= s.crewAlive) {
    return end(s, config, 'infiltrators', 'Infiltrators outnumber the crew', 'The infiltrators have taken the ship.');
  }
  return null;
}

// ------------------------------------------------------------------ ruleset

export const skeletonCrew: Ruleset<CrewState, CrewConfig> = {
  name: 'skeleton-crew',

  devices(config) {
    const list: Device[] = [
      { id: config.bridge.id, kind: 'display', room: config.bridge.room, caps: config.bridge.caps ?? ['screen', 'speaker'], label: 'Bridge' },
      { id: 'gm', kind: 'panel', room: config.bridge.room, caps: ['screen'], label: 'GM panel' },
    ];
    if (config.button) list.push({ id: config.button.id, kind: 'input', room: config.button.room, caps: ['button'], label: 'Red button' });
    for (const s of config.stations) {
      list.push({ id: s.id, kind: 'station', room: s.room, caps: s.caps ?? ['screen'], label: s.section });
    }
    return list;
  },

  setup(config) {
    return {
      phase: 'lobby',
      paused: false,
      pausedAt: null,
      started: null,
      endedAt: null,
      crewAlive: config.crew,
      infiltratorsAlive: config.infiltrators,
      done: {},
      sabotage: null,
      botchReadyAt: 0,
      nextChimeAt: null,
      meeting: null,
      meetings: 0,
      lastMilestone: 0,
      winner: null,
      reason: null,
      botches: [],
    };
  },

  onEvent(s, e, config): Outcome<CrewState> {
    const out = handle(s, e, config);
    if (out.state.phase === 'ended' && s.phase !== 'ended') out.state = { ...out.state, endedAt: e.t };
    return out;
  },

  onTick(s, now, config) {
    return tick(s, now, config);
  },

  view(s, device, now, config) {
    return view(s, device, now, config);
  },
};

function handle(s: CrewState, e: GameEvent, config: CrewConfig): Outcome<CrewState> {
    const none = { state: s, commands: [] as Command[] };
    const t = e.t;
    const T = config.timers;

    // ---- GM controls, valid in any phase
    switch (e.type) {
      case 'gm.setup': {
        if (s.phase !== 'lobby') return none;
        const crew = Math.max(1, Number(e.crew ?? s.crewAlive));
        const inf = Math.max(1, Number(e.infiltrators ?? s.infiltratorsAlive));
        return { state: { ...s, crewAlive: crew, infiltratorsAlive: inf }, commands: [] };
      }
      case 'gm.start': {
        if (s.phase !== 'lobby') return none;
        return {
          state: { ...s, phase: 'shift', started: t, botchReadyAt: t + T.botchCooldown * 1000, nextChimeAt: t + T.shiftChime * 1000 },
          commands: [sfx('launch'), say(config, 'All hands. Mission clock started. Report to your stations.')],
        };
      }
      case 'gm.pause':
      case 'system.restored': {
        if (s.paused || (s.phase !== 'shift' && s.phase !== 'meeting')) return none;
        const line = e.type === 'gm.pause' ? 'Ship systems paused.' : 'Ship computer restored. Systems paused.';
        return { state: { ...s, paused: true, pausedAt: t }, commands: [say(config, line)] };
      }
      case 'gm.resume': {
        if (!s.paused) return none;
        const shifted = shiftTimers(s, t - (s.pausedAt ?? t));
        return { state: { ...shifted, paused: false, pausedAt: null }, commands: [sfx('chirp'), say(config, 'Systems resumed.')] };
      }
      case 'gm.end':
        if (s.phase === 'ended') return none;
        return { state: { ...s, phase: 'ended', reason: 'Ended by GM', sabotage: null, meeting: null, paused: false }, commands: [say(config, 'Mission aborted.')] };
      case 'gm.adjust': {
        // Bodies found, a mis-count, a late joiner.
        const next = {
          ...s,
          crewAlive: Math.max(0, s.crewAlive + Number(e.crew ?? 0)),
          infiltratorsAlive: Math.max(0, s.infiltratorsAlive + Number(e.infiltrators ?? 0)),
        };
        return checkHeadcount(next, config) ?? { state: next, commands: [] };
      }
      case 'gm.announce':
        return { state: s, commands: [sfx('chirp'), say(config, String(e.text ?? ''))] };
    }

    if (s.paused || s.phase === 'ended' || s.phase === 'lobby') return none;

    switch (e.type) {
      // ---- tasks
      case 'task.completed': {
        if (s.phase !== 'shift') return none;
        const st = station(config, e.device);
        const app = String(e.task);
        const def = st?.tasks.find((x) => x.app === app);
        if (!st || !def) return none;
        if (s.sabotage?.target === st.id) return none; // sealed
        const count = s.done[st.id]?.[app] ?? 0;
        if (count >= def.quota) return none;
        const done = { ...s.done, [st.id]: { ...s.done[st.id], [app]: count + 1 } };
        let next: CrewState = { ...s, done };
        const commands: Command[] = [sfx('complete', [st.id])];
        const pct = Math.floor((doneTasks(next) / totalTasks(config)) * 100);
        if (pct >= 100) {
          return end(next, config, 'crew', 'All repairs complete', 'Repairs complete. Engines online. The crew wins.');
        }
        const milestone = Math.floor(pct / 25) * 25;
        if (milestone > s.lastMilestone) {
          next = { ...next, lastMilestone: milestone };
          commands.push(sfx('chirp'), say(config, `Ship repairs at ${milestone} percent.`));
        }
        return { state: next, commands };
      }

      case 'qr.scanned': {
        // A carry task: the code's prefix decides which scan task it satisfies.
        const st = station(config, e.device);
        const code = String(e.code ?? '').toUpperCase();
        const def = st?.tasks.find((x) => x.app === 'scan' && x.code && code.startsWith(x.code.toUpperCase()));
        if (!def) return { state: s, commands: [sfx('error', [e.device])] };
        return skeletonCrew.onEvent(s, { ...e, type: 'task.completed', task: 'scan' }, config);
      }

      case 'task.failed': {
        if (s.phase !== 'shift' || e.botch !== true) return none;
        const st = station(config, e.device);
        if (!st?.botch) return none;
        const def = config.sabotages[st.botch];
        const honoured = !!def && !s.sabotage && t >= s.botchReadyAt;
        const botches = [...s.botches, { station: st.id, t, honoured }];
        if (!honoured) return { state: { ...s, botches }, commands: [] };
        return startSabotage({ ...s, botches }, config, st.botch, st.id, def.lock ? (st.botchTarget ?? st.id) : undefined, t);
      }

      // ---- GM overrides, so the game can be run by hand if a device dies
      case 'gm.complete':
        return skeletonCrew.onEvent(s, { ...e, type: 'task.completed', device: String(e.station) }, config);

      case 'gm.sabotage': {
        if (s.phase !== 'shift' || s.sabotage) return none;
        const id = String(e.sabotage);
        const def = config.sabotages[id];
        if (!def) return none;
        return startSabotage(s, config, id, 'gm', def.lock ? String(e.target ?? config.stations[0].id) : undefined, t);
      }

      case 'gm.clear':
        return skeletonCrew.onEvent(s, { ...e, type: 'sabotage.repaired' }, config);

      // ---- sabotage repair: hold the stabiliser at every repair station at once
      case 'repair.hold': {
        const sab = s.sabotage;
        if (!sab) return none;
        const def = config.sabotages[sab.id];
        if (!def.repair?.includes(e.device)) return none;
        const holding = { ...sab.holding };
        if (e.down) holding[e.device] = t;
        else delete holding[e.device];
        return { state: { ...s, sabotage: { ...sab, holding } }, commands: e.down ? [sfx('chirp', [e.device])] : [] };
      }

      case 'sabotage.repaired': {
        if (!s.sabotage) return none;
        const def = config.sabotages[s.sabotage.id];
        return {
          state: { ...s, sabotage: null, botchReadyAt: t + T.botchCooldown * 1000 },
          commands: [sfx('resolve'), say(config, def.fixed ?? `${def.name} resolved.`)],
        };
      }

      case 'sabotage.expired': {
        if (!s.sabotage) return none;
        const def = config.sabotages[s.sabotage.id];
        if (def.critical) {
          return end(s, config, 'infiltrators', `${def.name} not repaired`, `${def.name} critical. Hull lost. The infiltrators win.`);
        }
        return {
          state: { ...s, sabotage: null, botchReadyAt: t + T.botchCooldown * 1000 },
          commands: [sfx('resolve'), say(config, def.fixed ?? `${def.name} cleared.`)],
        };
      }

      case 'shift.chime':
        if (s.phase !== 'shift') return none;
        return { state: { ...s, nextChimeAt: t + T.shiftChime * 1000 }, commands: [sfx('chime')] };

      // ---- meetings
      case 'button.pressed':
      case 'gm.meeting': {
        if (s.phase !== 'shift') return none;
        // Like the genre: no meetings while a critical sabotage is running,
        // unless the GM forces one.
        if (e.type === 'button.pressed' && s.sabotage && config.sabotages[s.sabotage.id].critical) {
          return { state: s, commands: [sfx('error', [e.device])] };
        }
        return {
          state: {
            ...s,
            phase: 'meeting',
            sabotage: null,
            nextChimeAt: null,
            meetings: s.meetings + 1,
            meeting: { stage: 'discussion', deadline: t + T.discussion * 1000, calledBy: e.device },
          },
          commands: [sfx('meeting'), say(config, 'Emergency assembly. All crew to the bridge.')],
        };
      }

      case 'gm.skipDiscussion':
        return handle(s, { ...e, type: 'meeting.voting' }, config);

      case 'meeting.voting':
        if (s.meeting?.stage !== 'discussion') return none;
        return {
          state: { ...s, meeting: { ...s.meeting, stage: 'voting', deadline: t + T.voting * 1000 } },
          commands: [sfx('chirp'), say(config, 'Discussion closed. Cast your votes.')],
        };

      case 'meeting.tally':
        if (s.meeting?.stage !== 'voting') return none;
        return {
          state: { ...s, meeting: { ...s.meeting, stage: 'tally', deadline: null } },
          commands: [sfx('chirp'), say(config, 'Voting closed.')],
        };

      case 'gm.vote': {
        if (s.phase !== 'meeting') return none;
        const result = String(e.result);
        const next: CrewState = {
          ...s,
          crewAlive: s.crewAlive - (result === 'crew' ? 1 : 0),
          infiltratorsAlive: s.infiltratorsAlive - (result === 'infiltrator' ? 1 : 0),
        };
        const line =
          result === 'infiltrator' ? 'An infiltrator has been ejected.' : result === 'crew' ? 'A crew member has been ejected. They were not an infiltrator.' : 'No one was ejected.';
        const decided = checkHeadcount(next, config);
        if (decided) return { state: decided.state, commands: [say(config, line), ...decided.commands] };
        return {
          state: { ...next, phase: 'shift', meeting: null, botchReadyAt: t + T.botchCooldown * 1000, nextChimeAt: t + T.shiftChime * 1000 },
          commands: [sfx('launch'), say(config, `${line} Return to your stations.`)],
        };
      }
    }
    return none;
}

function tick(s: CrewState, now: number, config: CrewConfig) {
    if (s.paused || (s.phase !== 'shift' && s.phase !== 'meeting')) return [];
    const out: Omit<GameEvent, 't' | 'device'>[] = [];
    if (s.sabotage) {
      const def = config.sabotages[s.sabotage.id];
      const need = def.repair ?? [];
      const holds = need.map((id) => s.sabotage!.holding[id]);
      if (need.length && holds.every((h) => h !== undefined) && now - Math.max(...holds) >= (def.holdSeconds ?? 2) * 1000) {
        out.push({ type: 'sabotage.repaired' });
      } else if (now >= s.sabotage.deadline) {
        out.push({ type: 'sabotage.expired' });
      }
    }
    if (s.meeting?.deadline !== null && s.meeting && now >= s.meeting.deadline) {
      out.push({ type: s.meeting.stage === 'discussion' ? 'meeting.voting' : 'meeting.tally' });
    }
    if (s.phase === 'shift' && s.nextChimeAt !== null && now >= s.nextChimeAt) out.push({ type: 'shift.chime' });
    return out;
}

function view(s: CrewState, device: Device, _now: number, config: CrewConfig) {
    const total = totalTasks(config);
    const progress = { done: doneTasks(s), total };
    const sabDef = s.sabotage ? config.sabotages[s.sabotage.id] : null;
    const sabotage =
      s.sabotage && sabDef
        ? {
            name: sabDef.name,
            critical: !!sabDef.critical,
            deadline: s.sabotage.deadline,
            started: s.sabotage.started,
            target: s.sabotage.target ?? null,
            repair: sabDef.repair ?? [],
            repairSections: (sabDef.repair ?? []).map((id) => ({ id, section: station(config, id)?.section ?? id })),
            targetSection: s.sabotage.target ? (station(config, s.sabotage.target)?.section ?? null) : null,
            holding: Object.keys(s.sabotage.holding),
            holdSeconds: sabDef.holdSeconds ?? 2,
          }
        : null;
    const common = {
      title: config.title,
      phase: s.phase,
      paused: s.paused,
      progress,
      sabotage,
      meeting: s.meeting,
      winner: s.winner,
      reason: s.reason,
      started: s.started,
      endedAt: s.endedAt,
      meetings: s.meetings,
      timers: config.timers,
    };

    if (device.kind === 'station') {
      const st = station(config, device.id)!;
      return {
        ...common,
        kind: 'station',
        id: st.id,
        section: st.section,
        room: st.room,
        color: st.color,
        description: st.description ?? '',
        sealed: s.sabotage?.target === st.id,
        repairHere: !!sabotage?.repair.includes(st.id),
        tasks: st.tasks.map((x) => ({
          app: x.app,
          code: x.code ?? null,
          label: x.label ?? APP_LABELS[x.app] ?? x.app,
          quota: x.quota,
          done: s.done[st.id]?.[x.app] ?? 0,
        })),
      };
    }

    const sections = config.stations.map((st) => {
      const quota = st.tasks.reduce((n, x) => n + x.quota, 0);
      const done = Object.values(s.done[st.id] ?? {}).reduce((n, c) => n + c, 0);
      const status = sabotage?.target === st.id ? 'sealed' : sabotage?.repair.includes(st.id) ? 'repair' : done >= quota ? 'complete' : 'nominal';
      const tasks = st.tasks.map((x) => ({ app: x.app, label: x.label ?? APP_LABELS[x.app] ?? x.app, quota: x.quota, done: s.done[st.id]?.[x.app] ?? 0 }));
      return { id: st.id, section: st.section, room: st.room, color: st.color, done, quota, status, tasks };
    });

    if (device.kind === 'panel') {
      return {
        ...common,
        kind: 'panel',
        sections,
        crewAlive: s.crewAlive,
        infiltratorsAlive: s.infiltratorsAlive,
        botchReadyAt: s.botchReadyAt,
        started: s.started,
        meetings: s.meetings,
        botches: s.botches,
        sabotageDefs: Object.entries(config.sabotages).map(([id, d]) => ({ id, name: d.name, critical: !!d.critical })),
        sabotageSource: s.sabotage?.source ?? null,
      };
    }

    // bridge display (and anything else)
    return { ...common, kind: 'bridge', sections };
}
