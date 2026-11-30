// Run with: node --test house_game/tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  normalizeLayout, wallPieces, obstacles, resolveCollisions, floorHeightAt, stairHeightAt, pointInItem,
} from '../src/layout.js';

const wall = { id: 'w', x1: 0, y1: 0, x2: 10, y2: 0, thickness: 0.2, height: 2.8, level: 0 };

test('normalize fills defaults and drops openings on missing walls', () => {
  const l = normalizeLayout({ walls: [wall], openings: [{ wallId: 'w' }, { wallId: 'nope' }], items: [{ type: 'sofa' }] });
  assert.equal(l.openings.length, 1);
  assert.equal(l.openings[0].kind, 'door');
  assert.equal(l.items[0].w, 2.1);
  assert.equal(l.items[0].level, 0);
  assert.equal(l.meta.levels.length, 2);
});

test('a door splits a wall into two full pieces and a lintel', () => {
  const pieces = wallPieces(wall, [{ wallId: 'w', kind: 'door', t: 0.5, width: 1, height: 2 }]);
  assert.deepEqual(pieces.map((p) => p.kind), ['wall', 'lintel', 'wall']);
  assert.equal(pieces[0].b, 4.5);
  assert.equal(pieces[1].bottom, 2);
});

test('a window leaves a sill and a header', () => {
  const pieces = wallPieces(wall, [{ wallId: 'w', kind: 'window', t: 0.5, width: 1, height: 1, sill: 1 }]);
  assert.deepEqual(pieces.map((p) => p.kind), ['wall', 'sill', 'above-window', 'wall']);
});

test('you can walk through a door but not a wall', () => {
  const l = normalizeLayout({ walls: [wall], openings: [{ wallId: 'w', kind: 'door', t: 0.5, width: 1 }] });
  const obs = obstacles(l, 0);
  const inDoor = resolveCollisions(5, 0, 0.25, obs);
  assert.ok(Math.abs(inDoor.y) < 1e-9, 'door stays open');
  const atWall = resolveCollisions(2, 0.1, 0.25, obs);
  assert.ok(atWall.y >= 0.35 - 1e-9, 'pushed out of wall');
});

test('rotated items block the right footprint', () => {
  const it = { x: 0, y: 0, w: 2, d: 0.5, rot: 90 };
  assert.ok(pointInItem(it, 0, 0.9));
  assert.ok(!pointInItem(it, 0.9, 0));
});

test('stairs climb toward their front and upper floors are walkable', () => {
  const l = normalizeLayout({
    items: [{ type: 'stairs', x: 0, y: 0, w: 1, d: 4, rot: 180 }],
    rooms: [{ level: 1, points: [[-2, 2], [2, 2], [2, 4], [-2, 4]] }],
  });
  const H = l.meta.levelHeight;
  assert.equal(stairHeightAt(l.items[0], 0, -2, H), 0);
  assert.equal(stairHeightAt(l.items[0], 0, 2, H), H);
  assert.equal(floorHeightAt(l, 0, 3, 0), 0, 'cannot jump up a whole floor');
  assert.equal(floorHeightAt(l, 0, 3, H - 0.1), H, 'step onto the landing');
});

test('the starter layout loads cleanly', () => {
  const raw = JSON.parse(readFileSync(new URL('../layouts/default.json', import.meta.url)));
  const l = normalizeLayout(raw);
  assert.equal(l.walls.length, raw.walls.length);
  assert.equal(l.openings.length, raw.openings.length);
  assert.ok(l.items.some((i) => i.type === 'cold_plunge'));
  assert.ok(l.items.some((i) => i.type === 'stairs'));
});
