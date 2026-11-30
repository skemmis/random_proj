// Procedural textures drawn on canvases, so the game needs no image files.
// Each texture covers `size` meters and repeats; geometry UVs are in meters.

import * as THREE from 'three';

function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function canvas(px = 512) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  return [c, c.getContext('2d')];
}

function toTexture(c, size) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.repeat.set(1 / size, 1 / size);
  return t;
}

function noise(g, px, r, amount, alpha = 0.08) {
  for (let i = 0; i < amount; i++) {
    const v = Math.floor(r() * 255);
    g.fillStyle = `rgba(${v},${v},${v},${alpha})`;
    g.fillRect(r() * px, r() * px, 1 + r() * 2, 1 + r() * 2);
  }
}

const hsl = (h, s, l) => `hsl(${h},${s}%,${l}%)`;

const MAKERS = {
  // Light maple planks like the photos.
  wood(px) {
    const [c, g] = canvas(px), r = rng(7);
    const rows = 11, h = px / rows;
    for (let i = 0; i < rows; i++) {
      let x = -r() * px;
      while (x < px) {
        const len = px * (0.35 + r() * 0.5);
        g.fillStyle = hsl(32 + r() * 6, 45 + r() * 10, 62 + r() * 8);
        g.fillRect(x, i * h, len, h);
        g.strokeStyle = 'rgba(120,80,40,0.10)';
        for (let k = 0; k < 6; k++) {
          g.beginPath();
          const y = i * h + r() * h;
          g.moveTo(x, y);
          g.bezierCurveTo(x + len * 0.3, y + (r() - 0.5) * 4, x + len * 0.6, y + (r() - 0.5) * 4, x + len, y);
          g.stroke();
        }
        g.fillStyle = 'rgba(70,45,20,0.35)';
        g.fillRect(x, i * h, 1.5, h);
        x += len;
      }
      g.fillStyle = 'rgba(70,45,20,0.3)';
      g.fillRect(0, i * h, px, 1.2);
    }
    return [c, 2.0];
  },
  deck(px) {
    const [c, g] = canvas(px), r = rng(3);
    const rows = 9, h = px / rows;
    for (let i = 0; i < rows; i++) {
      g.fillStyle = hsl(18 + r() * 6, 45, 34 + r() * 8);
      g.fillRect(0, i * h, px, h - 3);
      g.fillStyle = 'rgba(20,10,5,0.8)';
      g.fillRect(0, i * h + h - 3, px, 3);
    }
    noise(g, px, r, 4000, 0.06);
    return [c, 1.4];
  },
  tile(px) {
    const [c, g] = canvas(px), r = rng(11);
    const n = 4, s = px / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = hsl(40, 12, 84 + r() * 6);
      g.fillRect(i * s, j * s, s, s);
    }
    noise(g, px, r, 3000, 0.05);
    g.fillStyle = 'rgba(120,115,105,0.6)';
    for (let i = 0; i <= n; i++) { g.fillRect(i * s - 1.5, 0, 3, px); g.fillRect(0, i * s - 1.5, px, 3); }
    return [c, 2.4];
  },
  carpet(px) {
    const [c, g] = canvas(px), r = rng(5);
    g.fillStyle = '#e3dbcd';
    g.fillRect(0, 0, px, px);
    noise(g, px, r, 30000, 0.07);
    return [c, 1.0];
  },
  concrete(px) {
    const [c, g] = canvas(px), r = rng(9);
    g.fillStyle = '#b9b6ae';
    g.fillRect(0, 0, px, px);
    noise(g, px, r, 20000, 0.06);
    g.fillStyle = 'rgba(60,60,60,0.25)';
    g.fillRect(0, 0, px, 2); g.fillRect(0, 0, 2, px);
    return [c, 3.0];
  },
  pavers(px) {
    const [c, g] = canvas(px), r = rng(13);
    g.fillStyle = '#7d6e5c';
    g.fillRect(0, 0, px, px);
    const unit = px / 8;
    for (let y = 0; y < px; y += unit) {
      let x = (y / unit) % 2 ? -unit / 2 : 0;
      while (x < px) {
        const w = unit * (r() < 0.5 ? 1 : 1.5);
        g.fillStyle = hsl(32 + r() * 8, 22 + r() * 10, 58 + r() * 10);
        g.fillRect(x + 1.5, y + 1.5, w - 3, unit - 3);
        x += w;
      }
    }
    noise(g, px, r, 6000, 0.06);
    return [c, 2.4];
  },
  gravel(px) {
    const [c, g] = canvas(px), r = rng(17);
    g.fillStyle = '#cbb48e';
    g.fillRect(0, 0, px, px);
    for (let i = 0; i < 9000; i++) {
      g.fillStyle = hsl(30 + r() * 15, 20 + r() * 20, 50 + r() * 30);
      g.beginPath();
      g.arc(r() * px, r() * px, 0.6 + r() * 1.6, 0, Math.PI * 2);
      g.fill();
    }
    return [c, 1.5];
  },
  grass(px) {
    const [c, g] = canvas(px), r = rng(21);
    g.fillStyle = '#5f8a3e';
    g.fillRect(0, 0, px, px);
    for (let i = 0; i < 14000; i++) {
      g.strokeStyle = hsl(80 + r() * 30, 35 + r() * 25, 26 + r() * 22);
      g.lineWidth = 1;
      const x = r() * px, y = r() * px;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + (r() - 0.5) * 3, y - 3 - r() * 5);
      g.stroke();
    }
    return [c, 3.0];
  },
  // Drier landscape for the big ground plane (mulch and native plants).
  ground(px) {
    const [c, g] = canvas(px), r = rng(23);
    g.fillStyle = '#7a8a4c';
    g.fillRect(0, 0, px, px);
    for (let i = 0; i < 260; i++) {
      g.fillStyle = r() < 0.5 ? `rgba(150,120,80,${0.08 + r() * 0.12})` : `rgba(70,100,40,${0.1 + r() * 0.15})`;
      g.beginPath();
      g.arc(r() * px, r() * px, 8 + r() * 40, 0, Math.PI * 2);
      g.fill();
    }
    for (let i = 0; i < 12000; i++) {
      g.strokeStyle = hsl(70 + r() * 40, 30 + r() * 20, 25 + r() * 25);
      const x = r() * px, y = r() * px;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 3, y - 2 - r() * 4); g.stroke();
    }
    return [c, 8.0];
  },
  pool(px) {
    const [c, g] = canvas(px), r = rng(29);
    g.fillStyle = '#3cb6d8';
    g.fillRect(0, 0, px, px);
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.lineWidth = 2;
    for (let i = 0; i < 40; i++) {
      g.beginPath();
      const x = r() * px, y = r() * px;
      g.moveTo(x, y);
      for (let k = 0; k < 4; k++) g.quadraticCurveTo(x + r() * 60, y + r() * 60, x + r() * 80, y + r() * 80);
      g.stroke();
    }
    return [c, 2.0];
  },
  // Tan horizontal lap siding.
  siding(px) {
    const [c, g] = canvas(px), r = rng(31);
    const rows = 12, h = px / rows;
    for (let i = 0; i < rows; i++) {
      const grd = g.createLinearGradient(0, i * h, 0, (i + 1) * h);
      grd.addColorStop(0, '#d9c49c');
      grd.addColorStop(1, '#c4ae86');
      g.fillStyle = grd;
      g.fillRect(0, i * h, px, h);
      g.fillStyle = 'rgba(80,60,30,0.45)';
      g.fillRect(0, (i + 1) * h - 2, px, 2);
    }
    noise(g, px, r, 3000, 0.04);
    return [c, 2.4];
  },
  plaster(px) {
    const [c, g] = canvas(px), r = rng(37);
    g.fillStyle = '#f5f1ea';
    g.fillRect(0, 0, px, px);
    noise(g, px, r, 8000, 0.025);
    return [c, 2.0];
  },
  stone(px) {
    const [c, g] = canvas(px), r = rng(41);
    g.fillStyle = '#8d7f6a';
    g.fillRect(0, 0, px, px);
    for (let i = 0; i < 70; i++) {
      const x = r() * px, y = r() * px, w = 30 + r() * 70, h = 20 + r() * 35;
      g.fillStyle = hsl(35 + r() * 10, 18 + r() * 12, 58 + r() * 18);
      g.beginPath();
      g.ellipse(x, y, w / 2, h / 2, (r() - 0.5) * 0.4, 0, Math.PI * 2);
      g.fill();
      for (const dx of [-px, px]) { g.beginPath(); g.ellipse(x + dx, y, w / 2, h / 2, 0, 0, Math.PI * 2); g.fill(); }
    }
    noise(g, px, r, 5000, 0.08);
    return [c, 1.6];
  },
  roof(px) {
    const [c, g] = canvas(px), r = rng(43);
    const rows = 10, h = px / rows;
    for (let i = 0; i < rows; i++) {
      const off = (i % 2) * (px / 16);
      for (let x = -px / 8; x < px; x += px / 8) {
        g.fillStyle = hsl(28, 6 + r() * 6, 44 + r() * 10);
        g.fillRect(x + off + 1, i * h + 1, px / 8 - 2, h - 1);
      }
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(0, (i + 1) * h - 3, px, 3);
    }
    return [c, 2.0];
  },
};

const cache = new Map();

// Returns { map, size } for a texture name, or null if unknown.
export function texture(name) {
  if (!MAKERS[name]) return null;
  if (!cache.has(name)) {
    const [c, size] = MAKERS[name](512);
    cache.set(name, { map: toTexture(c, size), size });
  }
  return cache.get(name);
}

// Box UVs in meters so textures line up across wall pieces.
// a0/b0 shift the side faces (distance along the wall and height above floor).
export function meterUVs(geo, w, h, d, a0 = 0, b0 = 0) {
  const uv = geo.attributes.uv;
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z; 4 verts each.
  const dims = [[d, h, 0, b0], [d, h, 0, b0], [w, d, a0, 0], [w, d, a0, 0], [w, h, a0, b0], [w, h, a0, b0]];
  for (let f = 0; f < 6; f++) {
    const [su, sv, ou, ov] = dims[f];
    for (let k = 0; k < 4; k++) {
      const i = f * 4 + k;
      uv.setXY(i, ou + uv.getX(i) * su, ov + uv.getY(i) * sv);
    }
  }
  uv.needsUpdate = true;
  return geo;
}

// ---------- photo textures shipped in assets/textures ----------

const loader = new THREE.TextureLoader();
const imgCache = new Map();

export function imageTexture(file, size, { srgb = true } = {}) {
  const key = file + size;
  if (!imgCache.has(key)) {
    const t = loader.load(new URL(`../assets/textures/${file}`, import.meta.url).href);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.repeat.set(1 / size, 1 / size);
    imgCache.set(key, t);
  }
  return imgCache.get(key);
}

// Leaf clusters on a transparent card, for trees and shrubs.
let leafTex = null;
export function leafTexture() {
  if (leafTex) return leafTex;
  const [c, g] = canvas(256), r = rng(51);
  for (let i = 0; i < 420; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 110;
    const x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d * 0.9;
    g.save();
    g.translate(x, y);
    g.rotate(r() * Math.PI * 2);
    g.fillStyle = hsl(80 + r() * 35, 30 + r() * 25, 22 + r() * 26);
    g.beginPath();
    g.ellipse(0, 0, 3 + r() * 4, 7 + r() * 6, 0, 0, Math.PI * 2);
    g.fill();
    g.restore();
  }
  leafTex = new THREE.CanvasTexture(c);
  leafTex.colorSpace = THREE.SRGBColorSpace;
  return leafTex;
}
