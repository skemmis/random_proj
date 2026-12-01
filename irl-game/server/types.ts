// The generic platform model. Nothing in this file knows about Skeleton Crew:
// an escape room or another party game is a different Ruleset over the same
// devices, events and commands.

/** Something on the network: a station screen, the bridge TV, a button on the Pi. */
export interface Device {
  id: string;
  kind: 'station' | 'display' | 'input' | 'panel' | string;
  room?: string;
  /** e.g. "screen", "speaker", "camera", "qr", "button" */
  caps: string[];
  /** Human label, e.g. "Power Core" */
  label?: string;
}

/** Something that happened. Devices send these in; rulesets can emit them too. */
export interface GameEvent {
  type: string;
  /** Device that sent it, or "server" / "gm". */
  device: string;
  /** Optional player identity. Always null for now (no badges), but every
   *  event carries the slot so NFC readers later are a new device, not a redesign. */
  player?: string | null;
  /** Server receive time, ms since epoch. Stamped by the platform. */
  t: number;
  [key: string]: unknown;
}

/** Something the server tells devices to do, beyond re-rendering their view. */
export interface Command {
  type: string; // "audio.say", "audio.sfx", ...
  /** Target device ids. Omit for "every connected device". */
  to?: string[];
  [key: string]: unknown;
}

export interface Outcome<S> {
  state: S;
  commands: Command[];
}

/**
 * A ruleset is pure: same events in, same state out. That is what lets the
 * server rebuild a game from its event log after a crash.
 *
 * Time-based things (timers running out) are handled by onTick, which never
 * changes state itself. It returns events ("sabotage.expired"), and those go
 * through the log and onEvent like anything else, so a replay reproduces them.
 */
export interface Ruleset<S = unknown, C = unknown> {
  name: string;
  /** Devices this ruleset expects, derived from its config. */
  devices(config: C): Device[];
  setup(config: C): S;
  onEvent(state: S, event: GameEvent, config: C): Outcome<S>;
  onTick(state: S, now: number, config: C): Omit<GameEvent, 't' | 'device'>[];
  /** What a given device should be showing right now. Sent on every change. */
  view(state: S, device: Device, now: number, config: C): unknown;
}
