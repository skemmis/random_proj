// Turns a layout into Three.js meshes.

import * as THREE from 'three';
import { catalogEntry, FLOORS } from './catalog.js';
import { DEFAULTS, wallLength, wallAngle, wallPieces, openingSpans, polygonArea, pointInPolygon } from './layout.js';

const matCache = new Map();
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, ...opts }));
  return matCache.get(key);
}

function box(w, h, d, color, x = 0, y = 0, z = 0, opts) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(w, 0.005), Math.max(h, 0.005), Math.max(d, 0.005)), typeof color === 'string' ? mat(color, opts) : color);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(rTop, rBot, h, color, x = 0, y = 0, z = 0, seg = 16, opts) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, h, seg), typeof color === 'string' ? mat(color, opts) : color);
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function sphere(r, color, x, y, z, opts) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat(color, opts));
  m.position.set(x, y, z);
  m.castShadow = true;
  return m;
}

const shade = (hex, k) => {
  const c = new THREE.Color(hex);
  c.multiplyScalar(k);
  return '#' + c.getHexString();
};

const GLASS = () => mat('#bfe6ff', { transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.1, depthWrite: false });

// ---------- furniture builders ----------
// Each builds a Group centered on the footprint with its base at y = 0.
// Local front is -z (the dot in the editor).

function legsTable(g, w, d, h, color, top = 0.04) {
  g.add(box(w, top, d, color, 0, h - top, 0));
  const lx = w / 2 - 0.06, lz = d / 2 - 0.06;
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) g.add(box(0.05, h - top, 0.05, shade(color, 0.7), sx * lx, 0, sz * lz));
}

const BUILDERS = {
  sofa(g, w, d, h, c) {
    g.add(box(w, h * 0.45, d, c, 0, 0, 0));
    g.add(box(w, h * 0.55, d * 0.25, shade(c, 0.9), 0, h * 0.45, d * 0.375));
    g.add(box(0.18, h * 0.25, d, shade(c, 0.85), -w / 2 + 0.09, h * 0.45, 0));
    g.add(box(0.18, h * 0.25, d, shade(c, 0.85), w / 2 - 0.09, h * 0.45, 0));
  },
  armchair(g, w, d, h, c) { BUILDERS.sofa(g, w, d, h, c); },
  lounge_chair(g, w, d, h, c) {
    g.add(box(w, 0.12, d, c, 0, 0.25, 0));
    const back = box(w, 0.08, d * 0.4, c, 0, 0, 0);
    back.position.set(0, 0.55, d * 0.32);
    back.rotation.x = -0.7;
    g.add(back);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.04, 0.25, 0.04, '#888', sx * (w / 2 - 0.05), 0, sz * (d / 2 - 0.08)));
  },
  adirondack(g, w, d, h, c) {
    g.add(box(w, 0.06, d * 0.6, c, 0, 0.35, -d * 0.1));
    const back = box(w * 0.85, h * 0.7, 0.06, c, 0, 0, 0);
    back.position.set(0, 0.4 + h * 0.3, d * 0.3);
    back.rotation.x = 0.35;
    g.add(back);
    g.add(box(0.1, 0.06, d * 0.8, c, -w / 2 + 0.05, 0.6, 0));
    g.add(box(0.1, 0.06, d * 0.8, c, w / 2 - 0.05, 0.6, 0));
    for (const sx of [-1, 1]) g.add(box(0.06, 0.6, 0.06, c, sx * (w / 2 - 0.05), 0, -d / 2 + 0.1));
  },
  coffee_table(g, w, d, h, c) { legsTable(g, w, d, h, c); },
  dining_table(g, w, d, h, c) { legsTable(g, w, d, h, c); },
  outdoor_table(g, w, d, h, c) {
    legsTable(g, w, d, h, c);
    for (let i = 0; i < 3; i++) for (const s of [-1, 1]) BUILDERS.chair(sub(g, (i - 1) * (w / 3), s * (d / 2 + 0.3), s > 0 ? 0 : Math.PI), 0.45, 0.45, 0.9, '#9aa0a6');
  },
  desk(g, w, d, h, c) {
    legsTable(g, w, d, h * 0.72, c);
    g.add(box(0.5, 0.3, 0.05, '#111', 0, h * 0.72 + 0.1, d * 0.25));
    g.add(box(0.48, 0.28, 0.01, mat('#4fc3f7', { emissive: '#1b4b66' }), 0, h * 0.72 + 0.11, d * 0.25 - 0.03));
  },
  nightstand(g, w, d, h, c) { g.add(box(w, h, d, c)); g.add(box(w * 0.9, 0.02, 0.01, shade(c, 0.6), 0, h * 0.6, -d / 2)); },
  chair(g, w, d, h, c) {
    g.add(box(w, 0.05, d, c, 0, 0.45, 0));
    g.add(box(w, h - 0.5, 0.05, c, 0, 0.5, d / 2 - 0.025));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.04, 0.45, 0.04, shade(c, 0.7), sx * (w / 2 - 0.03), 0, sz * (d / 2 - 0.03)));
  },
  bench(g, w, d, h, c) { legsTable(g, w, d, h, c, 0.08); },
  tv(g, w, d, h, c) {
    g.add(box(w, 0.5, d, '#3a3a3a'));
    g.add(box(w * 0.9, h - 0.6, 0.05, '#111', 0, 0.6, 0));
    g.add(box(w * 0.86, h - 0.66, 0.01, mat('#2a6fdb', { emissive: '#14306a' }), 0, 0.63, -0.03));
  },
  rug(g, w, d, h, c) { g.add(box(w, 0.012, d, c)); },
  yoga_mat(g, w, d, h, c) { g.add(box(w, 0.012, d, c)); },
  bookshelf(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    const shelves = Math.max(1, Math.round(h / 0.38));
    const colors = ['#c0392b', '#2980b9', '#27ae60', '#f39c12', '#8e44ad', '#ecf0f1', '#34495e'];
    for (let s = 0; s < shelves; s++) {
      let x = -w / 2 + 0.06;
      let i = s * 3;
      while (x < w / 2 - 0.1) {
        const bw = 0.03 + ((i * 37) % 5) * 0.01;
        g.add(box(bw, 0.24 + ((i * 13) % 4) * 0.02, d * 0.7, colors[i % colors.length], x + bw / 2, 0.05 + s * (h / shelves), -d * 0.12));
        x += bw + 0.005;
        i++;
      }
    }
  },
  plant(g, w, d, h, c) {
    g.add(cyl(w * 0.35, w * 0.28, h * 0.3, '#c9b8a0'));
    g.add(sphere(w * 0.55, c, 0, h * 0.62, 0));
    g.add(sphere(w * 0.4, shade(c, 1.15), w * 0.15, h * 0.85, -w * 0.1));
  },
  lamp(g, w, d, h, c) {
    g.add(cyl(0.15, 0.15, 0.03, '#333'));
    g.add(cyl(0.015, 0.015, h - 0.3, '#333'));
    g.add(cyl(0.12, 0.2, 0.3, mat(c, { emissive: '#665c3a' }), 0, h - 0.3, 0));
  },
  fireplace(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(w * 0.6, h * 0.45, 0.02, mat('#ff7a1a', { emissive: '#ff5a00', emissiveIntensity: 1.4 }), 0, h * 0.15, -d / 2 - 0.005));
    g.add(box(w * 1.2, 0.08, d * 1.6, shade(c, 1.4), 0, 0, -d * 0.2));
  },
  counter(g, w, d, h, c) {
    g.add(box(w, h - 0.04, d, c));
    g.add(box(w + 0.02, 0.04, d + 0.02, '#3d3f44', 0, h - 0.04, 0));
  },
  island(g, w, d, h, c) {
    BUILDERS.counter(g, w, d, h, c);
    g.add(box(0.7, 0.02, 0.45, '#c0c4c8', 0, h, 0));
  },
  stove(g, w, d, h, c) { BUILDERS.counter(g, w, d, h, c); },
  fridge(g, w, d, h, c) {
    g.add(box(w, h, d, c, 0, 0, 0, { metalness: 0.6, roughness: 0.3 }));
    g.add(box(0.03, h * 0.5, 0.04, '#888', -0.05, h * 0.35, -d / 2 - 0.02));
    g.add(box(0.03, h * 0.5, 0.04, '#888', 0.05, h * 0.35, -d / 2 - 0.02));
  },
  supplement_shelf(g, w, d, h, c) {
    g.add(box(w, h, 0.03, c, 0, 0, d / 2 - 0.015));
    for (const sx of [-1, 1]) g.add(box(0.03, h, d, c, sx * (w / 2 - 0.015), 0, 0));
    const shelves = 4;
    const colors = ['#f2c94c', '#f2994a', '#bb6bd9', '#6fcf97', '#eb5757', '#56ccf2', '#ffffff', '#9b51e0', '#2f80ed'];
    for (let s = 0; s < shelves; s++) {
      const y = (s * h) / shelves;
      g.add(box(w, 0.025, d, c, 0, y, 0));
      for (let i = 0; i < 7; i++) {
        const col = colors[(i + s * 3) % colors.length];
        const bx = -w / 2 + 0.1 + (i * (w - 0.2)) / 6;
        g.add(cyl(0.045, 0.045, 0.16 + ((i + s) % 3) * 0.03, col, bx, y + 0.025, -0.02, 10));
        g.add(cyl(0.03, 0.03, 0.03, '#fafafa', bx, y + 0.2 + ((i + s) % 3) * 0.03, -0.02, 10));
      }
    }
  },
  bed(g, w, d, h, c) {
    g.add(box(w + 0.1, h * 0.45, d + 0.05, '#a0623a'));
    g.add(box(w, h * 0.4, d * 0.98, c, 0, h * 0.45, 0));
    g.add(box(w + 0.1, h * 1.6, 0.08, '#a0623a', 0, 0, d / 2));
    for (const sx of [-1, 1]) g.add(box(w * 0.38, 0.12, 0.35, '#ffffff', sx * w * 0.22, h * 0.85, d / 2 - 0.3));
    g.add(box(w * 1.0, 0.06, d * 0.55, shade(c, 0.92), 0, h * 0.85, -d * 0.2));
  },
  dresser(g, w, d, h, c) { g.add(box(w, h, d, c)); for (let i = 1; i < 4; i++) g.add(box(w * 0.9, 0.01, 0.01, shade(c, 0.6), 0, (i * h) / 4, -d / 2)); },
  toilet(g, w, d, h, c) {
    g.add(box(w * 0.8, 0.4, d * 0.6, c, 0, 0, -d * 0.1));
    g.add(box(w, h - 0.4, 0.2, c, 0, 0.4, d / 2 - 0.1));
  },
  sink(g, w, d, h, c) {
    g.add(box(w, h - 0.05, d, '#c99a62'));
    g.add(box(w, 0.05, d, c, 0, h - 0.05, 0));
    g.add(cyl(0.015, 0.015, 0.2, '#ccc', 0, h, d / 2 - 0.08));
  },
  shower(g, w, d, h, c) {
    g.add(box(w, 0.06, d, '#e8e8e8'));
    g.add(box(w, h, 0.02, GLASS(), 0, 0, -d / 2));
    g.add(box(0.02, h, d, GLASS(), -w / 2, 0, 0));
    g.add(cyl(0.1, 0.1, 0.02, '#ccc', 0, h - 0.2, d / 2 - 0.2));
  },
  bathtub(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(w - 0.15, 0.01, d - 0.15, mat('#bfe8f5', { roughness: 0.1 }), 0, h - 0.08, 0));
  },
  cold_plunge(g, w, d, h, c) {
    g.add(box(w, h, d, c, 0, 0, 0, { roughness: 0.4, metalness: 0.3 }));
    g.add(box(w - 0.12, 0.02, d - 0.12, mat('#7fe3ff', { emissive: '#1c8fb8', emissiveIntensity: 0.7, roughness: 0.05 }), 0, h - 0.1, 0));
    for (let i = 0; i < 6; i++) {
      const cube = box(0.07, 0.07, 0.07, mat('#ffffff', { transparent: true, opacity: 0.8, roughness: 0.1 }), (i - 2.5) * 0.22, h - 0.12, ((i * 7) % 3 - 1) * 0.18);
      cube.rotation.y = i;
      g.add(cube);
    }
    g.add(box(0.25, 0.2, 0.2, '#222', w / 2 - 0.15, h, d / 2 - 0.12));
  },
  hot_tub(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(w - 0.2, 0.02, d - 0.2, mat('#6fd3f0', { emissive: '#1a6c85', emissiveIntensity: 0.4 }), 0, h - 0.12, 0));
  },
  sauna(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(0.5, h * 0.8, 0.02, GLASS(), 0, 0.05, -d / 2 - 0.01));
    g.add(box(w + 0.1, 0.08, d + 0.1, shade(c, 0.8), 0, h, 0));
  },
  red_light(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(w * 0.9, h * 0.9, 0.01, mat('#ff2a2a', { emissive: '#ff0000', emissiveIntensity: 1.2 }), 0, h * 0.05, -d / 2 - 0.006));
  },
  gym_rack(g, w, d, h, c) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.07, h, 0.07, c, sx * (w / 2 - 0.04), 0, sz * (d / 2 - 0.04)));
    for (const sz of [-1, 1]) g.add(box(w, 0.07, 0.07, c, 0, h - 0.07, sz * (d / 2 - 0.04)));
    g.add(cyl(0.015, 0.015, w + 0.6, '#aaa', 0, 1.4, 0).rotateZ(Math.PI / 2));
    g.children.at(-1).position.y = 1.4;
    for (const sx of [-1, 1]) {
      const plate = cyl(0.22, 0.22, 0.05, '#1a1a1a', sx * (w / 2 + 0.15), 0, 0);
      plate.rotation.z = Math.PI / 2;
      plate.position.y = 1.4;
      g.add(plate);
    }
  },
  kettlebell(g, w, d, h, c) {
    g.add(sphere(w * 0.45, c, 0, w * 0.45, 0, { roughness: 0.5 }));
    const t = new THREE.Mesh(new THREE.TorusGeometry(w * 0.25, 0.025, 8, 16, Math.PI), mat(c));
    t.position.y = w * 0.75;
    g.add(t);
  },
  car(g, w, d, h, c) {
    g.add(box(w, h * 0.45, d, c, 0, 0.25, 0, { metalness: 0.5, roughness: 0.35 }));
    g.add(box(w * 0.85, h * 0.4, d * 0.5, GLASS(), 0, 0.25 + h * 0.45, d * 0.05));
    g.add(box(w * 0.82, 0.04, d * 0.48, c, 0, 0.25 + h * 0.85, d * 0.05));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const wh = cyl(0.33, 0.33, 0.22, '#111', sx * (w / 2 - 0.1), 0, sz * (d / 2 - 0.75));
      wh.rotation.z = Math.PI / 2;
      wh.position.y = 0.33;
      g.add(wh);
    }
    g.add(box(0.3, 0.1, 0.02, mat('#fff7c2', { emissive: '#fff2a0' }), -w / 2 + 0.3, 0.6, -d / 2 - 0.01));
    g.add(box(0.3, 0.1, 0.02, mat('#fff7c2', { emissive: '#fff2a0' }), w / 2 - 0.3, 0.6, -d / 2 - 0.01));
    g.add(box(0.3, 0.1, 0.02, mat('#ff2244', { emissive: '#aa0011' }), -w / 2 + 0.3, 0.6, d / 2 + 0.01));
    g.add(box(0.3, 0.1, 0.02, mat('#ff2244', { emissive: '#aa0011' }), w / 2 - 0.3, 0.6, d / 2 + 0.01));
  },
  palm(g, w, d, h, c) {
    for (let i = 0; i < 8; i++) {
      const seg = cyl(0.13 - i * 0.008, 0.15 - i * 0.008, h / 8, c, Math.sin(i * 0.3) * 0.15, (i * h) / 8, 0, 8);
      g.add(seg);
    }
    for (let i = 0; i < 7; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.25, 2.2, 4), mat('#3f8f3a'));
      leaf.position.set(0.2, h, 0);
      leaf.rotation.set(0, (i / 7) * Math.PI * 2, Math.PI / 2.6);
      leaf.position.x = Math.cos((i / 7) * Math.PI * 2) * 0.8;
      leaf.position.z = Math.sin((i / 7) * Math.PI * 2) * 0.8;
      leaf.lookAt(leaf.position.x * 3, h - 0.8, leaf.position.z * 3);
      leaf.rotateX(Math.PI / 2);
      leaf.castShadow = true;
      g.add(leaf);
    }
  },
  tree(g, w, d, h, c) {
    g.add(cyl(w * 0.3, w * 0.45, h * 0.5, c, 0, 0, 0, 8));
    const greens = ['#4d7a35', '#5b8a3c', '#426c2e'];
    for (let i = 0; i < 6; i++) {
      const a = i * 1.7;
      g.add(sphere(h * 0.22 + (i % 2) * 0.4, greens[i % 3], Math.cos(a) * h * 0.18, h * (0.55 + (i % 3) * 0.1), Math.sin(a) * h * 0.18));
    }
  },
  hedge(g, w, d, h, c) {
    const n = Math.max(1, Math.round(w / 0.8));
    for (let i = 0; i < n; i++) g.add(sphere(Math.max(d, h) * 0.6, i % 2 ? c : shade(c, 1.12), -w / 2 + (i + 0.5) * (w / n), h * 0.5, 0));
  },
  boulder(g, w, d, h, c) {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.5, 0), mat(c, { flatShading: true }));
    m.scale.set(w, h * 2, d);
    m.position.y = h * 0.4;
    m.castShadow = true;
    g.add(m);
  },
  stone_wall(g, w, d, h, c) { g.add(box(w, h, d, c, 0, 0, 0, { roughness: 1 })); g.add(box(w + 0.04, 0.06, d + 0.06, shade(c, 1.1), 0, h, 0)); },
  garden_bed(g, w, d, h, c) {
    g.add(box(w, h, d, c));
    g.add(box(w - 0.1, 0.02, d - 0.1, '#4a3626', 0, h - 0.04, 0));
    for (let i = 0; i < 6; i++) g.add(sphere(0.14, '#5fa344', (i % 2 - 0.5) * w * 0.45, h + 0.05, -d / 2 + 0.3 + i * ((d - 0.6) / 5)));
  },
  firepit(g, w, d, h, c) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(w * 0.42, 0.12, 8, 20), mat(c, { flatShading: true }));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.12;
    ring.castShadow = true;
    g.add(ring);
    g.add(cyl(w * 0.3, w * 0.3, 0.05, mat('#ff7a1a', { emissive: '#ff4d00', emissiveIntensity: 1.5 })));
    for (let i = 0; i < 4; i++) {
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.45, 6), mat('#ffb02e', { emissive: '#ff7a00', emissiveIntensity: 1.6, transparent: true, opacity: 0.85 }));
      flame.position.set(Math.cos(i * 1.6) * 0.12, 0.27, Math.sin(i * 1.6) * 0.12);
      flame.userData.flame = true;
      g.add(flame);
    }
  },
  grill(g, w, d, h, c) {
    g.add(box(w, h * 0.7, d, c));
    const lid = cyl(d * 0.5, d * 0.5, w, '#222', 0, 0, 0);
    lid.rotation.z = Math.PI / 2;
    lid.position.y = h * 0.75;
    g.add(lid);
  },
  stairs(g, w, d, h, c, it, levelHeight) {
    const H = levelHeight;
    const n = Math.max(4, Math.round(H / 0.18));
    const run = d / n, rise = H / n;
    for (let i = 0; i < n; i++) {
      g.add(box(w, rise * (i + 1), run, c, 0, 0, d / 2 - (i + 0.5) * run));
    }
    // Cable rail on the open side
    for (let i = 0; i <= 3; i++) {
      const z = d / 2 - (i / 3) * d;
      g.add(box(0.04, 1.0, 0.04, '#b8bcc2', w / 2 - 0.03, (i / 3) * H, z));
    }
    const rail = box(0.04, 0.04, Math.hypot(d, H), '#b8bcc2', 0, 0, 0);
    rail.position.set(w / 2 - 0.03, H / 2 + 1.0, 0);
    rail.rotation.x = Math.atan2(H, d);
    g.add(rail);
  },
  railing(g, w, d, h, c) {
    const posts = Math.max(2, Math.round(w / 1.2) + 1);
    for (let i = 0; i < posts; i++) g.add(box(0.04, h, 0.04, c, -w / 2 + (i * w) / (posts - 1), 0, 0, { metalness: 0.7, roughness: 0.3 }));
    g.add(box(w, 0.05, 0.06, c, 0, h - 0.05, 0, { metalness: 0.7, roughness: 0.3 }));
    for (let k = 1; k <= 6; k++) g.add(box(w, 0.008, 0.008, '#d0d4da', 0, (k * (h - 0.1)) / 7, 0));
  },
  column(g, w, d, h, c) { g.add(box(w, h, d, c)); },
  pergola(g, w, d, h, c) {
    const px = Math.max(2, Math.round(w / 3) + 1);
    for (let i = 0; i < px; i++) for (const sz of [-1, 1]) g.add(box(0.15, h, 0.15, c, -w / 2 + 0.1 + (i * (w - 0.2)) / (px - 1), 0, sz * (d / 2 - 0.1)));
    for (const sz of [-1, 1]) g.add(box(w, 0.2, 0.15, c, 0, h, sz * (d / 2 - 0.1)));
    for (let i = 0; i <= Math.round(w / 0.4); i++) g.add(box(0.06, 0.12, d, shade(c, 1.2), -w / 2 + i * 0.4, h + 0.2, 0));
  },
};

function sub(parent, x, z, rotY) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rotY;
  parent.add(g);
  return g;
}

export function buildItem(it, levelHeight) {
  const g = new THREE.Group();
  const build = BUILDERS[it.type];
  if (build) build(g, it.w, it.d, it.h, it.color, it, levelHeight);
  else g.add(box(it.w, it.h, it.d, it.color));
  return g;
}

// ---------- whole world ----------

export function buildWorld(layout) {
  const H = layout.meta.levelHeight || DEFAULTS.levelHeight;
  const root = new THREE.Group();
  const levels = new Map(); // level -> Group
  const levelGroup = (l) => {
    if (!levels.has(l)) { const g = new THREE.Group(); g.userData.level = l; root.add(g); levels.set(l, g); }
    return levels.get(l);
  };
  const cameraBlockers = [];
  const animated = [];
  const pools = [];

  // Pools are sunken, so the ground and any paving around them get holes.
  const poolRooms = layout.rooms.filter((r) => r.floor === 'pool' && r.level === 0);
  const holePath = (r) => new THREE.Path(r.points.map(([x, y]) => new THREE.Vector2(x, y)));
  const contains = (outer, inner) => inner.points.every(([x, y]) => pointInPolygon(x, y, outer.points));

  const groundShape = new THREE.Shape([new THREE.Vector2(-300, -300), new THREE.Vector2(300, -300), new THREE.Vector2(300, 300), new THREE.Vector2(-300, 300)]);
  for (const p of poolRooms) groundShape.holes.push(holePath(p));
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(groundShape).rotateX(Math.PI / 2), mat('#7d9a55', { roughness: 1, side: THREE.DoubleSide }));
  ground.receiveShadow = true;
  root.add(ground);

  // Floors
  layout.rooms.forEach((r, idx) => {
    const shape = new THREE.Shape(r.points.map(([x, y]) => new THREE.Vector2(x, y)));
    if (r.level === 0 && r.floor !== 'pool') for (const p of poolRooms) if (p !== r && contains(r, p)) shape.holes.push(holePath(p));
    const color = FLOORS[r.floor]?.color || '#bbbbbb';
    const lg = levelGroup(r.level);
    if (r.floor === 'pool' && r.level === 0) {
      pools.push(r);
      const depth = 1.4;
      const water = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2),
        mat('#3fc4e6', { transparent: true, opacity: 0.72, roughness: 0.05, metalness: 0.1, side: THREE.DoubleSide, emissive: '#0b4f66', emissiveIntensity: 0.35 }));
      water.position.y = -0.15;
      water.userData.water = true;
      lg.add(water);
      animated.push(water);
      const bottom = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), mat('#7fd6ee', { side: THREE.DoubleSide }));
      bottom.position.y = -depth;
      lg.add(bottom);
      // Pool walls
      for (let i = 0; i < r.points.length; i++) {
        const [x1, y1] = r.points[i], [x2, y2] = r.points[(i + 1) % r.points.length];
        const L = Math.hypot(x2 - x1, y2 - y1);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(L, depth), mat('#5cc6e3', { side: THREE.DoubleSide }));
        m.position.set((x1 + x2) / 2, -depth / 2, (y1 + y2) / 2);
        m.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        lg.add(m);
        const coping = box(L + 0.3, 0.06, 0.3, '#e9e1d2', (x1 + x2) / 2, -0.04, (y1 + y2) / 2);
        coping.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        lg.add(coping);
      }
      return;
    }
    if (r.level === 0) {
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), mat(color, { side: THREE.DoubleSide }));
      // Smaller rooms draw on top so nested rooms (e.g. a rug-like patio) win.
      m.position.y = 0.01 + Math.min(0.02, 1 / (polygonArea(r.points) + 50));
      m.receiveShadow = true;
      lg.add(m);
    } else {
      const slab = new THREE.Mesh(
        new THREE.ExtrudeGeometry(shape, { depth: DEFAULTS.slabThickness, bevelEnabled: false }).rotateX(Math.PI / 2),
        [mat(color, { side: THREE.DoubleSide }), mat('#f4f1ea', { side: THREE.DoubleSide })],
      );
      slab.position.y = r.level * H;
      slab.receiveShadow = true;
      slab.castShadow = true;
      lg.add(slab);
      cameraBlockers.push(slab);
    }
  });

  // Walls
  for (const w of layout.walls) {
    const lg = levelGroup(w.level);
    const L = wallLength(w), ang = wallAngle(w);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const base = w.level * H;
    const wmat = mat(w.color, { roughness: 0.92 });
    for (const p of wallPieces(w, layout.openings)) {
      const a = p.a <= 0.001 ? -w.thickness / 2 : p.a;
      const b = p.b >= L - 0.001 ? L + w.thickness / 2 : p.b;
      const mid = (a + b) / 2;
      const m = box(b - a, p.top - p.bottom, w.thickness, wmat);
      m.position.set(w.x1 + ux * mid, base + p.bottom + (p.top - p.bottom) / 2, w.y1 + uy * mid);
      m.rotation.y = -ang;
      lg.add(m);
      cameraBlockers.push(m);
    }
    for (const s of openingSpans(w, layout.openings)) {
      const mid = (s.a + s.b) / 2;
      const cx = w.x1 + ux * mid, cz = w.y1 + uy * mid;
      const width = s.b - s.a;
      if (s.o.kind === 'window') {
        const g = box(width, s.o.height, 0.03, GLASS());
        g.position.set(cx, base + s.o.sill + s.o.height / 2, cz);
        g.rotation.y = -ang;
        g.castShadow = false;
        lg.add(g);
      }
      // Wood trim around the opening, like the photos.
      const top = s.o.kind === 'window' ? s.o.sill + s.o.height : Math.min(w.height, s.o.height);
      const bottom = s.o.kind === 'window' ? s.o.sill : 0;
      const trim = mat('#b5763c', { roughness: 0.6 });
      const t = w.thickness + 0.04;
      for (const side of [-1, 1]) {
        const jamb = box(0.06, top - bottom, t, trim);
        jamb.position.set(cx + ux * side * (width / 2 - 0.03), base + bottom + (top - bottom) / 2, cz + uy * side * (width / 2 - 0.03));
        jamb.rotation.y = -ang;
        lg.add(jamb);
      }
      const head = box(width, 0.06, t, trim);
      head.position.set(cx, base + top - 0.03, cz);
      head.rotation.y = -ang;
      lg.add(head);
      if (s.o.kind === 'window') {
        const sill = box(width, 0.05, t, trim);
        sill.position.set(cx, base + bottom + 0.025, cz);
        sill.rotation.y = -ang;
        lg.add(sill);
      }
    }
  }

  // Items
  const itemObjects = new Map();
  for (const it of layout.items) {
    const g = buildItem(it, H);
    g.position.set(it.x, it.level * H, it.y);
    g.rotation.y = (-it.rot * Math.PI) / 180;
    g.userData.item = it;
    levelGroup(it.level).add(g);
    itemObjects.set(it.id, g);
    g.traverse((o) => { if (o.userData.flame) animated.push(o); });
    if (it.type === 'pergola' || it.type === 'tree') g.traverse((o) => { if (o.isMesh) cameraBlockers.push(o); });
  }

  return { root, levels, cameraBlockers, animated, itemObjects, pools, levelHeight: H };
}

export function makeSkyTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#3b6fd8');
  grad.addColorStop(0.45, '#8fb8f0');
  grad.addColorStop(0.75, '#ffd1a8');
  grad.addColorStop(1, '#ff9fb4');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
