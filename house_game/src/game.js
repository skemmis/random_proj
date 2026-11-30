// The walkable 3D house.

import * as THREE from 'three';
import { catalogEntry } from './catalog.js';
import { ACTIONS, GAME_TITLE } from './content.js';
import {
  STORAGE_KEY, loadLocal, loadDefaultLayout, obstacles, resolveCollisions, floorHeightAt,
  distanceToItem, roomAt, pointInPolygon, layoutBounds, wallLength, wallAngle, openingSpans,
} from './layout.js';
import { buildWorld, makeSkyTexture } from './world.js';
import { playActivity, playPlunge, playSupplements } from './minigames.js';

// ---------- renderer & scene ----------

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.background = makeSkyTexture();
scene.fog = new THREE.Fog('#f3c9b0', 60, 160);

const camera = new THREE.PerspectiveCamera(65, 1, 0.05, 400);

scene.add(new THREE.HemisphereLight('#cfe6ff', '#7a6a4a', 1.1));
const sun = new THREE.DirectionalLight('#fff1d6', 2.2);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -30; sun.shadow.camera.right = 30;
sun.shadow.camera.top = 30; sun.shadow.camera.bottom = -30;
sun.shadow.camera.far = 120;
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);


function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
resize();

// ---------- player ----------

function makePlayer() {
  const g = new THREE.Group();
  const skin = new THREE.MeshStandardMaterial({ color: '#d9a27a', roughness: 0.7 });
  const shirt = new THREE.MeshStandardMaterial({ color: '#ff3d7f', roughness: 0.8 });
  const shorts = new THREE.MeshStandardMaterial({ color: '#1f2a44', roughness: 0.8 });
  const part = (geo, m, x, y, z) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; return o; };
  const torso = part(new THREE.BoxGeometry(0.42, 0.55, 0.24), shirt, 0, 1.12, 0);
  const head = part(new THREE.SphereGeometry(0.15, 16, 12), skin, 0, 1.58, 0);
  const shades = part(new THREE.BoxGeometry(0.26, 0.06, 0.04), new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.2, metalness: 0.6 }), 0, 1.6, -0.14);
  const cap = part(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 16), new THREE.MeshStandardMaterial({ color: '#3fe0d0' }), 0, 1.7, 0);
  const brim = part(new THREE.BoxGeometry(0.22, 0.02, 0.14), cap.material, 0, 1.67, -0.18);
  const limb = (w, h, m) => {
    const pivot = new THREE.Group();
    const mesh = part(new THREE.BoxGeometry(w, h, w), m, 0, -h / 2, 0);
    pivot.add(mesh);
    return pivot;
  };
  const armL = limb(0.11, 0.55, skin); armL.position.set(-0.27, 1.38, 0);
  const armR = limb(0.11, 0.55, skin); armR.position.set(0.27, 1.38, 0);
  const legL = limb(0.15, 0.82, shorts); legL.position.set(-0.11, 0.84, 0);
  const legR = limb(0.15, 0.82, shorts); legR.position.set(0.11, 0.84, 0);
  g.add(torso, head, shades, cap, brim, armL, armR, legL, legR);
  g.userData = { armL, armR, legL, legR };
  return g;
}

const player = {
  obj: makePlayer(),
  x: 0, y: 0, feet: 0, vy: 0,
  heading: 0,          // radians; 0 faces -z (up in the editor)
  radius: 0.28,
  level: 0,
  walkPhase: 0,
  speed: 0,
};
scene.add(player.obj);

// ---------- camera control ----------

const cam = { yaw: Math.PI, pitch: 0.35, dist: 4.2, firstPerson: false };
const keys = new Set();
let pointerLocked = false;
let dragging = null;

window.addEventListener('keydown', (e) => {
  if (busy) return;
  keys.add(e.code);
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyV') cam.firstPerson = !cam.firstPerson;
  if (e.code === 'KeyM') document.body.classList.toggle('hide-map');
  if (e.code === 'Space') { e.preventDefault(); if (onGround) player.vy = 4.6; }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());

canvas.addEventListener('click', () => {
  if (busy || !started) return;
  if (!pointerLocked) canvas.requestPointerLock?.();
});
document.addEventListener('pointerlockchange', () => { pointerLocked = document.pointerLockElement === canvas; });
canvas.addEventListener('pointerdown', (e) => { if (!pointerLocked) dragging = { x: e.clientX, y: e.clientY }; });
window.addEventListener('pointerup', () => { dragging = null; });
window.addEventListener('pointermove', (e) => {
  if (busy) return;
  let dx = 0, dy = 0;
  if (pointerLocked) { dx = e.movementX; dy = e.movementY; }
  else if (dragging) { dx = e.clientX - dragging.x; dy = e.clientY - dragging.y; dragging = { x: e.clientX, y: e.clientY }; }
  else return;
  cam.yaw += dx * 0.0035;
  cam.pitch = Math.max(-0.6, Math.min(1.2, cam.pitch + dy * 0.003));
});
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  cam.dist = Math.max(1.6, Math.min(12, cam.dist * Math.exp(e.deltaY * 0.001)));
}, { passive: false });

// ---------- world state ----------

let layout = null;
let world = null;
let obsByLevel = new Map();
let interactables = [];
let started = false;
let busy = false;
let onGround = true;
let currentRoomName = '';

function rebuild(next, { respawn = false } = {}) {
  layout = next;
  if (world) {
    scene.remove(world.root);
    world.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
  world = buildWorld(layout);
  scene.add(world.root);
  obsByLevel = new Map();
  const maxLevel = Math.max(0, ...world.levels.keys());
  for (let l = 0; l <= maxLevel; l++) obsByLevel.set(l, obstacles(layout, l));
  interactables = layout.items
    .map((it) => ({ it, action: effectiveAction(it) }))
    .filter((x) => x.action);
  const b = layoutBounds(layout);
  const cx = (b.minX + b.maxX) / 2, cz = (b.minY + b.maxY) / 2;
  const span = Math.max(b.maxX - b.minX, b.maxY - b.minY) / 2 + 10;
  sun.position.set(cx - 25, 45, cz - 30);
  sun.target.position.set(cx, 0, cz);
  Object.assign(sun.shadow.camera, { left: -span, right: span, top: span, bottom: -span });
  sun.shadow.camera.updateProjectionMatrix();
  if (respawn) spawn();
  buildMissionList();
  document.getElementById('houseName').textContent = layout.meta.houseName || '';
  document.querySelectorAll('[data-hero]').forEach((n) => { n.textContent = layout.meta.hero || 'The Homie'; });
}

function spawn() {
  player.x = layout.spawn.x;
  player.y = layout.spawn.y;
  player.feet = 0;
  player.vy = 0;
  player.heading = (layout.spawn.rot * Math.PI) / 180;
  cam.yaw = player.heading;
}

function effectiveAction(it) {
  if (it.action === 'none') return null;
  const a = it.action || catalogEntry(it.type).action || (it.note ? 'note' : null);
  return a && ACTIONS[a] ? a : null;
}

// ---------- progress (saved per browser, resets daily) ----------

const PROGRESS_KEY = 'houseGame.progress.v1';
const today = () => new Date().toISOString().slice(0, 10);
function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || 'null');
    if (p) { if (p.date !== today()) { p.date = today(); p.done = []; } return p; }
  } catch { /* ignore */ }
  return { date: today(), done: [], gains: 0, plunges: 0, bestPlunge: 0, stacks: 0, bestStack: null };
}
const progress = loadProgress();
function saveProgress() { try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress)); } catch { /* ignore */ } }

function protocolActions() {
  const present = new Set(interactables.map((x) => x.action));
  return Object.entries(ACTIONS).filter(([k, a]) => a.protocol && present.has(k)).map(([k]) => k);
}

function buildMissionList() {
  const list = document.getElementById('missions');
  const acts = protocolActions();
  list.innerHTML = acts.map((k) => `<li class="${progress.done.includes(k) ? 'done' : ''}">${ACTIONS[k].title}</li>`).join('');
  const stars = Math.min(5, progress.done.filter((k) => acts.includes(k)).length);
  document.getElementById('stars').innerHTML = Array.from({ length: 5 }, (_, i) => `<span class="${i < stars ? 'on' : ''}">★</span>`).join('');
  document.getElementById('gains').textContent = progress.gains.toLocaleString();
}

function completeProtocol(action, gains) {
  progress.gains += Math.round(gains);
  const acts = protocolActions();
  const fresh = ACTIONS[action]?.protocol && !progress.done.includes(action);
  if (fresh) progress.done.push(action);
  saveProgress();
  buildMissionList();
  bumpGains(gains);
  if (fresh && acts.every((k) => progress.done.includes(k))) banner('PROTOCOL COMPLETE', 'Peak human achieved. For today.');
  else if (fresh) banner(`${ACTIONS[action].title.toUpperCase()} ✓`, `${progress.done.filter((k) => acts.includes(k)).length} of ${acts.length} in today's protocol`);
}

function bumpGains(n) {
  if (!n) return;
  const el = document.getElementById('gainsBump');
  el.textContent = `+${Math.round(n)}`;
  el.classList.remove('go');
  void el.offsetWidth;
  el.classList.add('go');
}

// ---------- HUD helpers ----------

function banner(title, sub = '') {
  const el = document.getElementById('banner');
  el.querySelector('.b-title').textContent = title;
  el.querySelector('.b-sub').textContent = sub;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

function areaName(name) {
  const el = document.getElementById('area');
  el.textContent = name;
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
}

// ---------- interactions ----------

let focused = null;

function updateFocus() {
  let best = null, bestD = 1.1;
  const fx = Math.sin(player.heading), fy = -Math.cos(player.heading);
  for (const x of interactables) {
    if (x.it.level !== player.level) continue;
    const d = distanceToItem(x.it, player.x, player.y);
    // Prefer things in front of you.
    const toX = x.it.x - player.x, toY = x.it.y - player.y;
    const facing = (toX * fx + toY * fy) / (Math.hypot(toX, toY) || 1);
    const score = d - facing * 0.3;
    if (d < 1.1 && score < bestD) { bestD = score; best = x; }
  }
  focused = best;
  const prompt = document.getElementById('prompt');
  if (best && !busy) {
    const a = ACTIONS[best.action];
    const name = best.it.label || catalogEntry(best.it.type).label;
    prompt.innerHTML = `<kbd>E</kbd> ${a.prompt}${a.prompt.toLowerCase().includes(name.toLowerCase()) ? '' : ` <span>· ${escapeHtml(name)}</span>`}`;
    prompt.classList.add('show');
  } else prompt.classList.remove('show');
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

async function interact() {
  if (!focused || busy || !started) return;
  const { it, action } = focused;
  const a = ACTIONS[action];
  busy = true;
  keys.clear();
  document.exitPointerLock?.();
  document.getElementById('prompt').classList.remove('show');
  try {
    if (a.kind === 'plunge') {
      const r = await playPlunge({ hero: layout.meta.hero });
      progress.plunges += 1;
      progress.bestPlunge = Math.max(progress.bestPlunge, r.seconds);
      if (r.seconds >= 60) completeProtocol('plunge', r.seconds * 5);
      else { progress.gains += r.seconds; saveProgress(); buildMissionList(); banner('PLUNGE FAILED', 'Stay in at least a minute for it to count.'); }
    } else if (a.kind === 'supplements') {
      const r = await playSupplements();
      if (r.ok) {
        progress.stacks += 1;
        progress.bestStack = progress.bestStack == null ? r.time : Math.min(progress.bestStack, r.time);
        completeProtocol('supplements', Math.max(50, 600 - r.time * 12));
      }
    } else {
      const caption = a.captions ? pick(a.captions) : '';
      await playActivity({ title: a.title, caption: caption || (it.note ? '' : '...'), note: it.note });
      if (a.protocol) completeProtocol(action, 150);
      else { progress.gains += 10; saveProgress(); buildMissionList(); bumpGains(10); }
    }
  } finally {
    busy = false;
    keys.clear();
  }
}

// ---------- minimap ----------

const mapCanvas = document.getElementById('minimap');
const mctx = mapCanvas.getContext('2d');

function drawMinimap() {
  const S = mapCanvas.width;
  const scale = S / 34; // pixels per meter
  mctx.save();
  mctx.clearRect(0, 0, S, S);
  mctx.beginPath();
  mctx.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
  mctx.clip();
  mctx.fillStyle = 'rgba(78,104,58,0.92)';
  mctx.fillRect(0, 0, S, S);
  mctx.translate(S / 2, S / 2);
  mctx.rotate(-cam.yaw);
  mctx.scale(scale, scale);
  mctx.translate(-player.x, -player.y);
  const lv = player.level;
  for (const r of layout.rooms) {
    if (r.level !== lv && !(lv > 0 && r.level === 0)) continue;
    mctx.globalAlpha = r.level === lv ? 1 : 0.35;
    mctx.beginPath();
    r.points.forEach(([x, y], i) => (i ? mctx.lineTo(x, y) : mctx.moveTo(x, y)));
    mctx.closePath();
    mctx.fillStyle = r.floor === 'pool' ? '#3fc4e6' : r.floor === 'grass' ? '#6f9a48' : r.floor === 'gravel' || r.floor === 'pavers' ? '#c9b48e' : '#efe6d6';
    mctx.fill();
  }
  mctx.globalAlpha = 1;
  mctx.strokeStyle = '#2b2b36';
  mctx.lineCap = 'butt';
  for (const w of layout.walls) {
    if (w.level !== lv) continue;
    mctx.lineWidth = Math.max(0.2, w.thickness);
    const L = wallLength(w), a = wallAngle(w), ux = Math.cos(a), uy = Math.sin(a);
    let cur = 0;
    mctx.beginPath();
    for (const s of openingSpans(w, layout.openings)) {
      if (s.o.kind === 'window') continue;
      if (s.a > cur) { mctx.moveTo(w.x1 + ux * cur, w.y1 + uy * cur); mctx.lineTo(w.x1 + ux * s.a, w.y1 + uy * s.a); }
      cur = Math.max(cur, s.b);
    }
    if (L > cur) { mctx.moveTo(w.x1 + ux * cur, w.y1 + uy * cur); mctx.lineTo(w.x2, w.y2); }
    mctx.stroke();
  }
  for (const x of interactables) {
    if (x.it.level !== lv) continue;
    const a = ACTIONS[x.action];
    if (!a.protocol) continue;
    const done = progress.done.includes(x.action);
    mctx.fillStyle = done ? 'rgba(255,255,255,0.6)' : '#ff3d7f';
    mctx.beginPath();
    mctx.arc(x.it.x, x.it.y, 0.55, 0, Math.PI * 2);
    mctx.fill();
  }
  mctx.restore();
  // Player arrow (map is rotated so the camera's view is always "up").
  mctx.save();
  mctx.translate(S / 2, S / 2);
  mctx.rotate(player.heading - cam.yaw);
  mctx.fillStyle = '#fff';
  mctx.strokeStyle = '#111';
  mctx.lineWidth = 1.5;
  mctx.beginPath();
  mctx.moveTo(0, -9); mctx.lineTo(7, 7); mctx.lineTo(0, 3); mctx.lineTo(-7, 7); mctx.closePath();
  mctx.fill(); mctx.stroke();
  mctx.restore();
}

// ---------- main loop ----------

const raycaster = new THREE.Raycaster();
const tmpV = new THREE.Vector3();
let last = performance.now();
let mapTimer = 0;

function inPool() {
  return player.level === 0 && world.pools.some((r) => pointInPolygon(player.x, player.y, r.points));
}

function update(dt) {
  const H = world.levelHeight;
  // Movement relative to the camera
  let mx = 0, mz = 0;
  if (!busy && started) {
    if (keys.has('KeyW') || keys.has('ArrowUp')) mz -= 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) mz += 1;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) mx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) mx += 1;
  }
  const swimming = inPool();
  const sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
  const maxSpeed = (sprint ? 6.2 : 3.2) * (swimming ? 0.5 : 1);
  if (mx || mz) {
    const len = Math.hypot(mx, mz);
    mx /= len; mz /= len;
    // Camera yaw: 0 means looking toward -z (layout "up").
    const cy = Math.cos(cam.yaw), sy = Math.sin(cam.yaw);
    const wx = mx * cy - mz * sy;
    const wz = mx * sy + mz * cy;
    const target = Math.atan2(wx, -wz);
    let diff = target - player.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    player.heading += diff * Math.min(1, dt * 12);
    player.speed = Math.min(maxSpeed, player.speed + dt * 25);
    let nx = player.x + wx * player.speed * dt;
    let ny = player.y + wz * player.speed * dt;
    const r = resolveCollisions(nx, ny, player.radius, obsByLevel.get(player.level) || []);
    player.x = r.x; player.y = r.y;
  } else {
    player.speed = Math.max(0, player.speed - dt * 30);
  }

  // Vertical: gravity, stairs, upper floors, the pool.
  let floor = floorHeightAt(layout, player.x, player.y, player.feet);
  if (swimming && player.feet < 1) floor = -1.05;
  player.vy -= 14 * dt;
  player.feet += player.vy * dt;
  if (player.feet <= floor) {
    player.feet = floor;
    player.vy = 0;
    onGround = true;
  } else onGround = player.feet - floor < 0.05;
  if (player.feet < -5) spawn();
  player.level = Math.max(0, Math.min(obsByLevel.size - 1, Math.floor((player.feet + 0.6) / H)));

  // Animate the body
  const o = player.obj;
  o.position.set(player.x, player.feet, player.y);
  o.rotation.y = -player.heading;
  player.walkPhase += dt * player.speed * 2.6;
  const swing = Math.sin(player.walkPhase) * Math.min(1, player.speed / 3) * 0.7;
  const { armL, armR, legL, legR } = o.userData;
  legL.rotation.x = swing; legR.rotation.x = -swing;
  armL.rotation.x = -swing * 0.8; armR.rotation.x = swing * 0.8;
  o.visible = !cam.firstPerson;

  // Hide floors above you when you're indoors under them.
  for (const [lv, g] of world.levels) {
    let visible = true;
    if (lv > player.level) {
      visible = !layout.rooms.some((r) => r.level === lv && pointInPolygon(player.x, player.y, r.points));
    }
    g.visible = visible;
  }

  // Camera
  const head = new THREE.Vector3(player.x, player.feet + 1.55, player.y);
  if (cam.firstPerson) {
    camera.position.copy(head);
    tmpV.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), -Math.sin(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch));
    camera.lookAt(head.clone().add(tmpV));
  } else {
    const dir = new THREE.Vector3(-Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
    let dist = cam.dist;
    raycaster.set(head, dir);
    raycaster.far = dist;
    const blockers = world.cameraBlockers.filter((m) => m.parent?.visible !== false && isVisible(m));
    const hit = raycaster.intersectObjects(blockers, false)[0];
    if (hit) dist = Math.max(0.4, hit.distance - 0.2);
    camera.position.copy(head).addScaledVector(dir, dist);
    camera.lookAt(head);
  }

  // Area names (like a district title card when you walk into a new room)
  const room = roomAt(layout, player.x, player.y, player.level) || (player.level > 0 ? null : null);
  const name = room ? room.name : 'Outside';
  if (name !== currentRoomName) {
    currentRoomName = name;
    if (started) areaName(name);
  }

  // Ambient animation
  const t = performance.now() / 1000;
  for (const a of world.animated) {
    if (a.userData.flame) a.scale.y = 0.8 + Math.sin(t * 9 + a.id) * 0.25;
    if (a.userData.water) a.position.y = -0.15 + Math.sin(t * 1.3) * 0.01;
  }

  updateFocus();
}

function isVisible(m) {
  for (let o = m; o; o = o.parent) if (o.visible === false) return false;
  return true;
}

function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (world) {
    update(dt);
    mapTimer += dt;
    if (mapTimer > 1 / 30) { mapTimer = 0; drawMinimap(); }
  }
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

// ---------- boot ----------

async function boot() {
  document.title = `${GAME_TITLE}`;
  const saved = loadLocal();
  const fromEditor = !!saved;
  const lay = saved || (await loadDefaultLayout());
  rebuild(lay, { respawn: true });
  document.getElementById('layoutSource').textContent = fromEditor ? 'Using the layout from your editor.' : 'Using the starter layout. Open the editor to change it.';
  requestAnimationFrame(loop);

  const intro = document.getElementById('intro');
  const go = () => {
    if (started) return;
    started = true;
    intro.classList.add('gone');
    canvas.requestPointerLock?.();
    setTimeout(() => areaName(currentRoomName), 300);
    setTimeout(() => banner('TODAY\'S PROTOCOL', protocolActions().map((k) => ACTIONS[k].title).join(' · ')), 1400);
  };
  document.getElementById('startBtn').addEventListener('click', go);
  window.addEventListener('keydown', (e) => { if (!started && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); go(); } });

  // Live reload when the editor (in another tab) saves.
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const next = loadLocal();
    if (next) { rebuild(next); banner('LAYOUT UPDATED', 'Pulled in your latest edits.'); }
  });

  window.__game = { player, cam, get layout() { return layout; }, interact, rebuild, keys, start: go };
}

boot().catch((err) => {
  console.error(err);
  document.getElementById('layoutSource').textContent = 'Could not load a layout: ' + err.message;
});
