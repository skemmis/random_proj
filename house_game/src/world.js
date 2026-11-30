// Turns a layout into Three.js meshes.

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { catalogEntry, FLOORS } from './catalog.js';
import { DEFAULTS, wallLength, wallAngle, wallPieces, openingSpans, polygonArea, pointInPolygon, polygonCentroid } from './layout.js';
import { texture, imageTexture, meterUVs, leafTexture } from './textures.js';
import { fetchBinary } from './assets.js';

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

let glassMat = null;
const GLASS = () => glassMat || (glassMat = new THREE.MeshPhysicalMaterial({ color: '#d6ecf5', transparent: true, opacity: 0.28, roughness: 0.03, metalness: 0, clearcoat: 1, envMapIntensity: 2, depthWrite: false }));

// ---------- glTF models in assets/models ----------
const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const modelCache = new Map();
export function loadModel(file) {
  if (!modelCache.has(file)) {
    const url = new URL(`../assets/models/${file}`, import.meta.url).href;
    modelCache.set(file, fetchBinary(url).then((buf) => gltfLoader.parseAsync(buf, url.slice(0, url.lastIndexOf('/') + 1))));
  }
  return modelCache.get(file);
}

// Swap a placeholder group's contents for a model scaled to the footprint.
function useModel(g, file, w, d, h, { yaw = 0 } = {}) {
  loadModel(file).then((gltf) => {
    const model = gltf.scene.clone(true);
    model.rotation.y = yaw;
    let size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    if ((size.x > size.z) !== (w > d)) {
      model.rotation.y += Math.PI / 2;
      size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
    }
    const k = Math.min(w / size.x, d / size.z, h / size.y);
    model.scale.setScalar(k);
    const b2 = new THREE.Box3().setFromObject(model);
    const c = b2.getCenter(new THREE.Vector3());
    model.position.set(-c.x, -b2.min.y, -c.z);
    model.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    g.clear();
    g.add(model);
  }).catch((err) => console.warn('Model failed to load, keeping the simple version:', file, err));
}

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
    useModel(g, 'car.glb', w, d, h * 1.1, { yaw: 0 });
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
    const bark = mat('#5b4a3a', { roughness: 1 });
    g.add(cyl(w * 0.22, w * 0.4, h * 0.55, bark, 0, 0, 0, 9));
    // A few limbs, then leafy clumps around them.
    const seed = Math.abs(Math.sin(w * 999 + h * 7));
    for (let i = 0; i < 4; i++) {
      const a = i * 1.9 + seed * 6;
      const limb = cyl(w * 0.08, w * 0.15, h * 0.32, bark, 0, 0, 0, 6);
      limb.position.set(Math.cos(a) * h * 0.07, h * 0.5, Math.sin(a) * h * 0.07);
      limb.rotation.set(Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
      g.add(limb);
    }
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4 + seed * 3;
      const rr = h * (0.12 + (i % 3) * 0.06);
      foliage(g, Math.cos(a) * rr, h * (0.62 + ((i * 37) % 5) * 0.06), Math.sin(a) * rr, h * 0.2, 9, i);
    }
  },
  hedge(g, w, d, h, c) {
    const n = Math.max(1, Math.round(w / 0.9));
    for (let i = 0; i < n; i++) foliage(g, -w / 2 + (i + 0.5) * (w / n), h * 0.55, 0, Math.max(d, h) * 0.6, 7, i, 0.9);
  },
  plant(g, w, d, h, c) {
    g.add(cyl(w * 0.35, w * 0.28, h * 0.3, '#c9b8a0'));
    foliage(g, 0, h * 0.65, 0, w * 0.6, 6, 1);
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

// Crossed leaf cards: cheap, soft-edged foliage that reads well from afar.
const leafMats = [];
function leafMat(i) {
  if (!leafMats.length) {
    for (const tint of ['#ffffff', '#dfe8c8', '#c8d9b0', '#eef2d8']) {
      leafMats.push(new THREE.MeshStandardMaterial({ map: leafTexture(), color: tint, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 }));
    }
  }
  return leafMats[i % leafMats.length];
}
const leafGeo = new THREE.PlaneGeometry(1, 1);
function foliage(g, x, y, z, radius, cards, seed = 0, squash = 1) {
  for (let k = 0; k < cards; k++) {
    const m = new THREE.Mesh(leafGeo, leafMat(seed + k));
    const a = k * 2.399 + seed;
    const rr = radius * 0.45 * Math.sqrt((k + 0.5) / cards);
    m.position.set(x + Math.cos(a) * rr, y + Math.sin(k * 1.7 + seed) * radius * 0.35 * squash, z + Math.sin(a) * rr);
    m.rotation.set(Math.sin(k * 3.1) * 1.2, a, Math.cos(k * 2.3) * 0.6);
    m.scale.setScalar(radius * (1.1 + ((k * 13) % 5) * 0.08));
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }
}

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

const OUTDOOR_FLOORS = new Set(['grass', 'deck', 'pavers', 'gravel', 'pool', 'concrete']);
export const isIndoor = (r) => !OUTDOOR_FLOORS.has(r.floor);

function floorMaterial(floor) {
  const key = 'floor:' + floor;
  if (matCache.has(key)) return matCache.get(key);
  let m;
  if (floor === 'wood') {
    m = new THREE.MeshStandardMaterial({ map: imageTexture('hardwood2_diffuse.jpg', 1.6), roughnessMap: imageTexture('hardwood2_roughness.jpg', 1.6, { srgb: false }), color: '#fff0dc', roughness: 0.9, side: THREE.DoubleSide });
  } else if (floor === 'grass') {
    m = new THREE.MeshStandardMaterial({ map: imageTexture('grass.jpg', 4), roughness: 1, side: THREE.DoubleSide });
  } else {
    const t = texture(floor);
    m = new THREE.MeshStandardMaterial({ map: t?.map || null, color: t ? '#ffffff' : (FLOORS[floor]?.color || '#bbbbbb'), roughness: floor === 'tile' ? 0.35 : 0.9, side: THREE.DoubleSide });
  }
  matCache.set(key, m);
  return m;
}

const tmat = (name, opts = {}) => {
  const key = 'tex:' + name + JSON.stringify(opts);
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ map: texture(name).map, roughness: 0.9, ...opts }));
  return matCache.get(key);
};

// Hip roof over a w x d rectangle (local x/z), eaves at y = 0.
function hipRoofGeometry(w, d, pitch = 0.42) {
  const swap = d > w;
  const A = (swap ? d : w) / 2, B = (swap ? w : d) / 2;
  const h = B * Math.tan(pitch);
  const r = A - B;
  const P = (x, y, z) => (swap ? [z, y, x] : [x, y, z]);
  const c = [P(-A, 0, -B), P(A, 0, -B), P(A, 0, B), P(-A, 0, B)];
  const r1 = P(-r, h, 0), r2 = P(r, h, 0);
  const tris = [
    c[0], r1, r2, c[0], r2, c[1],   // long side (-z)
    c[2], r2, r1, c[2], r1, c[3],   // long side (+z)
    c[1], r2, c[2],                 // end
    c[3], r1, c[0],                 // end
  ];
  const pos = new Float32Array(tris.flat());
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  // Planar UVs in meters so the tile texture keeps its scale.
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0; i < pos.length / 3; i++) { uv[i * 2] = pos[i * 3]; uv[i * 2 + 1] = pos[i * 3 + 2] + pos[i * 3 + 1] * 1.4; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (!swap) {
    // Winding flips when axes swap; keep faces pointing outward either way.
  } else {
    const idx = [];
    for (let i = 0; i < pos.length / 3; i += 3) idx.push(i, i + 2, i + 1);
    geo.setIndex(idx);
  }
  geo.computeVertexNormals();
  return geo;
}

// Is this polygon an axis-free rectangle? Returns { cx, cy, w, d, angle } or null.
function asRectangle(points) {
  if (points.length !== 4) return null;
  const [p0, p1, p2, p3] = points;
  const e0 = [p1[0] - p0[0], p1[1] - p0[1]], e1 = [p2[0] - p1[0], p2[1] - p1[1]];
  const dot = e0[0] * e1[0] + e0[1] * e1[1];
  const L0 = Math.hypot(...e0), L1 = Math.hypot(...e1);
  if (Math.abs(dot) > 0.02 * L0 * L1) return null;
  if (Math.abs(p3[0] - (p0[0] + e1[0])) > 0.05 || Math.abs(p3[1] - (p0[1] + e1[1])) > 0.05) return null;
  return { cx: (p0[0] + p2[0]) / 2, cy: (p0[1] + p2[1]) / 2, w: L0, d: L1, angle: Math.atan2(e0[1], e0[0]) };
}

function bbox(points) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

export function buildWorld(layout) {
  const H = layout.meta.levelHeight || DEFAULTS.levelHeight;
  const root = new THREE.Group();
  const levels = new Map(); // level -> Group
  const levelGroup = (l) => {
    if (!levels.has(l)) { const g = new THREE.Group(); g.userData.level = l; root.add(g); levels.set(l, g); }
    return levels.get(l);
  };
  const roofs = new THREE.Group();
  root.add(roofs);
  const cameraBlockers = [];
  const animated = [];
  const pools = [];
  const indoorRooms = layout.rooms.filter(isIndoor);

  // Pools are sunken, so the ground and any paving around them get holes.
  const poolRooms = layout.rooms.filter((r) => r.floor === 'pool' && r.level === 0);
  const holePath = (r) => new THREE.Path(r.points.map(([x, y]) => new THREE.Vector2(x, y)));
  const contains = (outer, inner) => inner.points.every(([x, y]) => pointInPolygon(x, y, outer.points));

  const groundShape = new THREE.Shape([new THREE.Vector2(-300, -300), new THREE.Vector2(300, -300), new THREE.Vector2(300, 300), new THREE.Vector2(-300, 300)]);
  for (const p of poolRooms) groundShape.holes.push(holePath(p));
  const groundMat = new THREE.MeshStandardMaterial({ map: imageTexture('grass.jpg', 6), color: '#e6e2c4', roughness: 1, side: THREE.DoubleSide });
  const ground = new THREE.Mesh(new THREE.ShapeGeometry(groundShape).rotateX(Math.PI / 2), groundMat);
  ground.receiveShadow = true;
  root.add(ground);

  // Floors
  layout.rooms.forEach((r) => {
    const shape = new THREE.Shape(r.points.map(([x, y]) => new THREE.Vector2(x, y)));
    if (r.level === 0 && r.floor !== 'pool') for (const p of poolRooms) if (p !== r && contains(r, p)) shape.holes.push(holePath(p));
    const lg = levelGroup(r.level);
    if (r.floor === 'pool' && r.level === 0) {
      pools.push(r);
      const depth = 1.4;
      const normal = imageTexture('waternormals.jpg', 3, { srgb: false });
      const waterMat = new THREE.MeshPhysicalMaterial({
        color: '#2aa7c9', roughness: 0.04, metalness: 0, transparent: true, opacity: 0.78,
        normalMap: normal, normalScale: new THREE.Vector2(0.35, 0.35), clearcoat: 1, side: THREE.DoubleSide,
      });
      const water = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), waterMat);
      water.position.y = -0.15;
      water.userData.water = normal;
      lg.add(water);
      animated.push(water);
      const tileMat = new THREE.MeshStandardMaterial({ map: texture('pool').map, color: '#cfefff', roughness: 0.3, side: THREE.DoubleSide });
      const bottom = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), tileMat);
      bottom.position.y = -depth;
      lg.add(bottom);
      for (let i = 0; i < r.points.length; i++) {
        const [x1, y1] = r.points[i], [x2, y2] = r.points[(i + 1) % r.points.length];
        const L = Math.hypot(x2 - x1, y2 - y1);
        const m = new THREE.Mesh(new THREE.PlaneGeometry(L, depth), tileMat);
        m.position.set((x1 + x2) / 2, -depth / 2, (y1 + y2) / 2);
        m.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        lg.add(m);
        const coping = box(L + 0.3, 0.07, 0.35, tmat('stone', { color: '#f1e6d2' }), (x1 + x2) / 2, -0.05, (y1 + y2) / 2);
        meterUVs(coping.geometry, L + 0.3, 0.07, 0.35);
        coping.rotation.y = -Math.atan2(y2 - y1, x2 - x1);
        lg.add(coping);
      }
      return;
    }
    if (r.level === 0) {
      const m = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2), floorMaterial(r.floor));
      // Smaller rooms draw on top so nested rooms (e.g. a patio inside a yard) win.
      m.position.y = 0.01 + Math.min(0.02, 1 / (polygonArea(r.points) + 50));
      m.receiveShadow = true;
      lg.add(m);
    } else {
      const slab = new THREE.Mesh(
        new THREE.ExtrudeGeometry(shape, { depth: DEFAULTS.slabThickness, bevelEnabled: false }).rotateX(Math.PI / 2),
        [floorMaterial(r.floor), tmat('plaster')],
      );
      slab.position.y = r.level * H;
      slab.receiveShadow = true;
      slab.castShadow = true;
      lg.add(slab);
      cameraBlockers.push(slab);
    }
  });

  // Walls: plaster inside, tan siding outside, a stone base at ground level.
  const insideAt = (x, y, level) => indoorRooms.some((r) => r.level === level && pointInPolygon(x, y, r.points));
  const plaster = tmat('plaster', { roughness: 0.95 });
  const siding = tmat('siding', { roughness: 0.85 });
  const stone = tmat('stone', { roughness: 1 });
  for (const w of layout.walls) {
    const lg = levelGroup(w.level);
    const L = wallLength(w), ang = wallAngle(w);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    const base = w.level * H;
    // A wall box's local +z face points along (-uy, ux); check which side is indoors.
    const mx = w.x1 + ux * L / 2, my = w.y1 + uy * L / 2;
    const off = w.thickness / 2 + 0.3;
    const plusIn = insideAt(mx - uy * off, my + ux * off, w.level);
    const minusIn = insideAt(mx + uy * off, my - ux * off, w.level);
    const custom = w.color && w.color.toLowerCase() !== '#ece7df' && w.color.toLowerCase() !== '#f4efe6';
    const inner = custom ? mat(w.color, { roughness: 0.92 }) : plaster;
    const sideMat = (isIn) => (isIn ? inner : siding);
    const mats = [plaster, plaster, plaster, plaster, sideMat(plusIn), sideMat(minusIn)];
    for (const p of wallPieces(w, layout.openings)) {
      const a = p.a <= 0.001 ? -w.thickness / 2 : p.a;
      const b = p.b >= L - 0.001 ? L + w.thickness / 2 : p.b;
      const mid = (a + b) / 2;
      const m = box(b - a, p.top - p.bottom, w.thickness, mats);
      meterUVs(m.geometry, b - a, p.top - p.bottom, w.thickness, a, p.bottom);
      m.position.set(w.x1 + ux * mid, base + p.bottom + (p.top - p.bottom) / 2, w.y1 + uy * mid);
      m.rotation.y = -ang;
      lg.add(m);
      cameraBlockers.push(m);
      // Stone veneer along the bottom of exterior faces on the ground floor.
      if (w.level === 0 && p.bottom === 0) {
        for (const [isIn, sgn] of [[plusIn, 1], [minusIn, -1]]) {
          if (isIn) continue;
          const sh = Math.min(0.65, p.top);
          const v = box(b - a, sh, 0.05, stone);
          meterUVs(v.geometry, b - a, sh, 0.05, a, 0);
          const o = w.thickness / 2 + 0.025;
          v.position.set(w.x1 + ux * mid - uy * o * sgn, sh / 2, w.y1 + uy * mid + ux * o * sgn);
          v.rotation.y = -ang;
          lg.add(v);
        }
      }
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
        // Mullion
        if (width > 1.3) {
          const n = Math.round(width / 0.9);
          for (let k = 1; k < n; k++) {
            const mu = box(0.04, s.o.height, 0.06, mat('#9a5f2e', { roughness: 0.6 }));
            const d = -width / 2 + (k * width) / n;
            mu.position.set(cx + ux * d, base + s.o.sill + s.o.height / 2, cz + uy * d);
            mu.rotation.y = -ang;
            lg.add(mu);
          }
        }
      }
      // Wood trim around the opening, like the photos.
      const top = s.o.kind === 'window' ? s.o.sill + s.o.height : Math.min(w.height, s.o.height);
      const bottom = s.o.kind === 'window' ? s.o.sill : 0;
      const trim = mat('#a8672f', { roughness: 0.55 });
      const t = w.thickness + 0.04;
      for (const side of [-1, 1]) {
        const jamb = box(0.07, top - bottom, t, trim);
        jamb.position.set(cx + ux * side * (width / 2 - 0.035), base + bottom + (top - bottom) / 2, cz + uy * side * (width / 2 - 0.035));
        jamb.rotation.y = -ang;
        lg.add(jamb);
      }
      const head = box(width, 0.07, t, trim);
      head.position.set(cx, base + top - 0.035, cz);
      head.rotation.y = -ang;
      lg.add(head);
      if (s.o.kind === 'window') {
        const sill = box(width + 0.08, 0.05, t + 0.04, trim);
        sill.position.set(cx, base + bottom + 0.025, cz);
        sill.rotation.y = -ang;
        lg.add(sill);
      }
    }
  }

  // Roofs over the top of each part of the house.
  const roofMat = tmat('roof', { roughness: 0.8, side: THREE.DoubleSide });
  const fascia = mat('#5a4a3c', { roughness: 0.7 });
  const covered = (r) => indoorRooms.some((o) => o.level > r.level && (() => {
    const c = polygonCentroid(r.points);
    const lw = layout.walls.filter((w) => w.level === o.level);
    const bb = lw.length ? bbox(lw.flatMap((w) => [[w.x1, w.y1], [w.x2, w.y2]])) : bbox(indoorRooms.filter((q) => q.level === o.level).flatMap((q) => q.points));
    return c.x > bb.minX && c.x < bb.maxX && c.y > bb.minY && c.y < bb.maxY;
  })());
  const roofed = indoorRooms.filter((r) => !covered(r));
  const byLevel = new Map();
  for (const r of roofed) { if (!byLevel.has(r.level)) byLevel.set(r.level, []); byLevel.get(r.level).push(r); }
  const addRoof = (rect, level) => {
    const eaves = 0.5;
    const geo = hipRoofGeometry(rect.w + eaves * 2, rect.d + eaves * 2);
    const m = new THREE.Mesh(geo, roofMat);
    m.castShadow = true;
    m.receiveShadow = true;
    const y = level * H + (H - DEFAULTS.slabThickness);
    m.position.set(rect.cx, y, rect.cy);
    m.rotation.y = -rect.angle;
    m.userData.level = level;
    roofs.add(m);
    const f = box(rect.w + eaves * 2, 0.18, rect.d + eaves * 2, fascia);
    f.position.set(rect.cx, y - 0.18, rect.cy);
    f.rotation.y = -rect.angle;
    f.material = [fascia, fascia, mat('#e9e2d4'), mat('#e9e2d4'), fascia, fascia];
    f.userData.level = level;
    roofs.add(f);
  };
  for (const [level, rooms] of byLevel) {
    // Upper floors: one roof over the whole floor when it's a tidy rectangle.
    if (level > 0) {
      // Use the floor's walls for the outline so open-to-below areas get covered too.
      const lw = layout.walls.filter((w) => w.level === level);
      const bb = lw.length ? bbox(lw.flatMap((w) => [[w.x1, w.y1], [w.x2, w.y2]])) : bbox(rooms.flatMap((r) => r.points));
      const area = lw.length ? Infinity : rooms.reduce((s, r) => s + polygonArea(r.points), 0);
      if (area > 0.8 * (bb.maxX - bb.minX) * (bb.maxY - bb.minY)) {
        addRoof({ cx: (bb.minX + bb.maxX) / 2, cy: (bb.minY + bb.maxY) / 2, w: bb.maxX - bb.minX, d: bb.maxY - bb.minY, angle: 0 }, level);
        continue;
      }
    }
    for (const r of rooms) {
      const rect = asRectangle(r.points);
      if (rect) addRoof(rect, level);
      else {
        const shape = new THREE.Shape(r.points.map(([x, y]) => new THREE.Vector2(x, y)));
        const flat = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false }).rotateX(-Math.PI / 2), roofMat);
        flat.position.y = level * H + H - DEFAULTS.slabThickness;
        flat.userData.level = level;
        flat.castShadow = true;
        roofs.add(flat);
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

  return { root, levels, roofs, cameraBlockers, animated, itemObjects, pools, levelHeight: H, indoorRooms };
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
