import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Platform } from '../server/platform.ts';
import { skeletonCrew, totalTasks, type CrewConfig, type CrewState } from '../server/rulesets/skeleton-crew.ts';

const config: CrewConfig = JSON.parse(fs.readFileSync(new URL('../config/playtest.json', import.meta.url), 'utf8'));

function game(opts: { logFile?: string } = {}) {
  let t = 1_000_000;
  const clock = { advance: (s: number) => (t += s * 1000) };
  const p = new Platform<CrewState, CrewConfig>({ ruleset: skeletonCrew, config, now: () => t, ...opts });
  const sent: unknown[] = [];
  for (const id of p.devices.keys()) p.connect(id, { send: (m) => sent.push({ to: id, m }) });
  const ev = (device: string, type: string, extra: Record<string, unknown> = {}) => p.ingest({ device, type, ...extra });
  const wait = (s: number) => {
    clock.advance(s);
    p.tick();
  };
  return { p, ev, wait, sent };
}

const said = (sent: unknown[]) =>
  sent.flatMap((x: any) => (x.m.type === 'audio.say' && x.to === 'bridge' ? [x.m.text as string] : []));

test('honest failures never sabotage; the botch move does', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown + 1);
  ev('galley', 'task.failed', { task: 'routing', botch: false });
  assert.ok(p.state.sabotage === null);
  ev('galley', 'task.failed', { task: 'routing', botch: true });
  assert.equal((p.state as CrewState).sabotage?.id, 'door-lock');
  assert.equal((p.state as CrewState).sabotage?.target, 'power-core');
});

test('botches respect the ship-wide cooldown', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  ev('galley', 'task.failed', { task: 'routing', botch: true }); // too early
  assert.ok(p.state.sabotage === null);
  assert.equal(p.state.botches.at(-1)?.honoured, false);
  wait(config.timers.botchCooldown);
  ev('galley', 'task.failed', { task: 'routing', botch: true });
  assert.ok(p.state.sabotage);
  wait(31); // door seal expires
  assert.ok(p.state.sabotage === null);
  ev('galley', 'task.failed', { task: 'routing', botch: true }); // cooldown restarted
  assert.ok(p.state.sabotage === null);
});

test('a sealed station cannot log tasks', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown);
  ev('galley', 'task.failed', { task: 'routing', botch: true });
  ev('power-core', 'task.completed', { task: 'routing' });
  assert.equal(p.state.done['power-core']?.routing, undefined);
});

test('reactor surge: both stations held together repairs it', () => {
  const { p, ev, wait, sent } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown);
  ev('power-core', 'task.failed', { task: 'decode', botch: true });
  assert.equal(p.state.sabotage?.id, 'reactor-surge');
  ev('power-core', 'repair.hold', { down: true });
  wait(3);
  assert.ok(p.state.sabotage, 'one station is not enough');
  ev('engineering', 'repair.hold', { down: true });
  wait(1);
  assert.ok(p.state.sabotage, 'must hold for holdSeconds');
  wait(1.5);
  assert.ok(p.state.sabotage === null);
  assert.ok(said(sent).includes('Reactor stabilised.'));
});

test('reactor surge unrepaired loses the game', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown);
  ev('engineering', 'task.failed', { task: 'decode', botch: true });
  wait(46);
  assert.equal(p.state.phase, 'ended');
  assert.equal(p.state.winner, 'infiltrators');
});

test('quotas cap completions and 100% wins for the crew', () => {
  const { p, ev } = game();
  ev('gm', 'gm.start');
  for (let i = 0; i < 10; i++) ev('power-core', 'task.completed', { task: 'routing' });
  assert.equal(p.state.done['power-core'].routing, 3);
  for (const st of config.stations) {
    for (const t of st.tasks) {
      for (let i = 0; i < t.quota; i++) {
        if (t.app === 'scan') ev(st.id, 'qr.scanned', { code: `${t.code}-0${i}` });
        else ev(st.id, 'task.completed', { task: t.app });
      }
    }
  }
  assert.equal(p.state.phase, 'ended');
  assert.equal(p.state.winner, 'crew');
  assert.ok(totalTasks(config) > 0);
});

test('wrong QR codes do not count', () => {
  const { p, ev } = game();
  ev('gm', 'gm.start');
  ev('engineering', 'qr.scanned', { code: 'CARGO-01' });
  assert.ok(p.state.done.engineering === undefined);
  ev('engineering', 'qr.scanned', { code: 'fuse-01' });
  assert.equal((p.state as CrewState).done.engineering.scan, 1);
});

test('meeting runs discussion, voting, tally; vote result returns to shift', () => {
  const { p, ev, wait, sent } = game();
  ev('gm', 'gm.start');
  ev('bridge', 'button.pressed');
  assert.equal(p.state.phase, 'meeting');
  assert.equal(p.state.meeting?.stage, 'discussion');
  wait(config.timers.discussion);
  assert.equal(p.state.meeting?.stage, 'voting');
  wait(config.timers.voting);
  assert.equal(p.state.meeting?.stage, 'tally');
  ev('gm', 'gm.vote', { result: 'skip' });
  assert.equal(p.state.phase, 'shift');
  assert.ok(said(sent).some((s) => s.startsWith('Emergency assembly')));
});

test('no emergency button during a critical sabotage', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown);
  ev('power-core', 'task.failed', { task: 'routing', botch: true });
  ev('bridge', 'button.pressed');
  assert.equal(p.state.phase, 'shift');
});

test('headcount win conditions', () => {
  const { p, ev } = game();
  ev('gm', 'gm.setup', { crew: 4, infiltrators: 1 });
  ev('gm', 'gm.start');
  ev('gm', 'gm.meeting');
  ev('gm', 'gm.vote', { result: 'infiltrator' });
  assert.equal(p.state.winner, 'crew');

  const g2 = game();
  g2.ev('gm', 'gm.setup', { crew: 3, infiltrators: 1 });
  g2.ev('gm', 'gm.start');
  g2.ev('gm', 'gm.adjust', { crew: -1 }); // body found
  g2.ev('gm', 'gm.meeting');
  g2.ev('gm', 'gm.vote', { result: 'crew' });
  assert.equal(g2.p.state.winner, 'infiltrators');
});

test('pause freezes timers', () => {
  const { p, ev, wait } = game();
  ev('gm', 'gm.start');
  wait(config.timers.botchCooldown);
  ev('engineering', 'task.failed', { task: 'decode', botch: true });
  wait(10);
  ev('gm', 'gm.pause');
  wait(600);
  assert.ok(p.state.sabotage, 'paused sabotage must not expire');
  ev('gm', 'gm.resume');
  wait(30);
  assert.ok(p.state.sabotage);
  wait(6);
  assert.equal(p.state.winner, 'infiltrators');
});

test('crash recovery: replaying the log rebuilds the game, paused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crew-'));
  const logFile = path.join(dir, 'game.jsonl');
  const a = game({ logFile });
  a.ev('gm', 'gm.start');
  a.ev('power-core', 'task.completed', { task: 'routing' });
  a.wait(config.timers.botchCooldown);
  a.ev('galley', 'task.failed', { task: 'routing', botch: true });
  const before = a.p.state;

  const b = new Platform<CrewState, CrewConfig>({ ruleset: skeletonCrew, config, logFile, now: () => 9e12 });
  assert.deepEqual(b.state.done, before.done);
  assert.equal(b.state.sabotage?.id, 'door-lock');
  assert.equal(b.state.paused, true, 'restored games come back paused');

  b.ingest({ device: 'gm', type: 'gm.reset' });
  assert.equal(b.state.phase, 'lobby');
  assert.equal(fs.readdirSync(dir).length, 2, 'old log rotated aside');
});

test('views: stations see their own tasks; bridge sees every section', () => {
  const { p, ev } = game();
  ev('gm', 'gm.start');
  const station: any = skeletonCrew.view(p.state, p.devices.get('galley')!, 0, config);
  assert.equal(station.section, 'Galley');
  assert.deepEqual(station.tasks.map((t: any) => t.app), ['routing']);
  const bridge: any = skeletonCrew.view(p.state, p.devices.get('bridge')!, 0, config);
  assert.equal(bridge.sections.length, config.stations.length);
  assert.equal('botches' in bridge, false, 'the bridge must not leak botch history');
});
