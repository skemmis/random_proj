// WebGL2 compositor. Takes a "frame plan" (what is on screen at time t) and draws it.

import { VERT, buildFrag, HEADER } from './shaders/common.js';
import { LOOK_BY_ID } from './shaders/looks.js';
import { TRANSITION_BY_ID } from './shaders/transitions.js';
import { driftedParams } from './model.js';

const FIT = { params: { mode: {}, srcAspect: {}, flipX: {} }, glsl: `void main(){
  vec2 uv = v_uv;
  float dst = u_res.x / u_res.y, src = u_srcAspect;
  if (u_mode < .5) { // cover
    if (src > dst) uv.x = (uv.x - .5) * dst / src + .5; else uv.y = (uv.y - .5) * src / dst + .5;
  } else { // contain
    if (src > dst) uv.y = (uv.y - .5) * src / dst + .5; else uv.x = (uv.x - .5) * dst / src + .5;
    if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1.) { fragColor = vec4(0., 0., 0., 1.); return; }
  }
  if (u_flipX > .5) uv.x = 1. - uv.x;
  fragColor = vec4(A(uv).rgb, 1.);
}` };

const BLEND = { params: { mode: {}, opacity: {} }, glsl: `
vec3 blendHue(vec3 b, vec3 s){ vec3 lb = toLab(b), ls = toLab(s); float cb = length(lb.yz); vec2 dir = length(ls.yz) > 1e-4 ? normalize(ls.yz) : vec2(0.); return fromLab(vec3(lb.x, dir * max(cb, length(ls.yz)))); }
void main(){
  vec3 b = A(v_uv).rgb, s = B(v_uv).rgb; vec3 r; float a = u_opacity;
  int m = int(u_mode + .5);
  if (m == 0) r = s;
  else if (m == 1) r = 1. - (1. - b) * (1. - s);
  else if (m == 2) r = min(b + s, 1.);
  else if (m == 3) r = b * s;
  else if (m == 4) r = abs(b - s);
  else if (m == 5) r = mix(2. * b * s, 1. - 2. * (1. - b) * (1. - s), step(.5, b));
  else if (m == 6) r = max(b, s);
  else if (m == 7) r = min(b, s);
  else if (m == 8) { r = s; a *= smoothstep(.08, .3, luma(s)); }
  else if (m == 9) r = blendHue(b, s);
  else r = b + s - 2. * b * s;
  fragColor = vec4(mix(b, r, a), 1.);
}` };

const COPY = { params: { gain: {} }, glsl: `void main(){ fragColor = vec4(A(v_uv).rgb * u_gain, 1.); }` };
const BLACK = { params: {}, glsl: `void main(){ fragColor = vec4(0., 0., 0., 1.); }` };

export class Engine {
  constructor(canvas, width, height) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.programs = new Map();
    this.videoTex = new Map(); // key -> { tex, w, h, lastTime }
    this.pool = [];
    this.feedback = new Map(); // key -> { a, b, frame }
    this.frame = 0;
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.blackTex = this.makeTex(1, 1, new Uint8Array([0, 0, 0, 255]));
    this.errors = new Map();
    this.resize(width, height);
  }

  resize(w, h) {
    if (this.w === w && this.h === h) return;
    this.w = w; this.h = h;
    this.canvas.width = w; this.canvas.height = h;
    for (const t of this.pool) this.freeTarget(t);
    this.pool = [];
    for (const f of this.feedback.values()) { this.freeTarget(f.a); this.freeTarget(f.b); }
    this.feedback.clear();
  }

  makeTex(w, h, data = null) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }
  makeTarget() {
    const gl = this.gl;
    const tex = this.makeTex(this.w, this.h);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fbo };
  }
  freeTarget(t) { if (!t) return; this.gl.deleteTexture(t.tex); this.gl.deleteFramebuffer(t.fbo); }
  acquire() { return this.pool.pop() || this.makeTarget(); }
  release(t) { if (t && !t.persistent) this.pool.push(t); }

  program(id, def) {
    if (this.programs.has(id)) return this.programs.get(id);
    const gl = this.gl;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`${id}: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    let entry;
    try {
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, buildFrag(def)));
      gl.bindAttribLocation(prog, 0, 'a_pos');
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`${id}: ${gl.getProgramInfoLog(prog)}`);
      const uniforms = {};
      const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(prog, i); uniforms[info.name] = gl.getUniformLocation(prog, info.name); }
      entry = { prog, uniforms, def };
    } catch (e) {
      console.error(e.message);
      this.errors.set(id, e.message);
      entry = null;
    }
    this.programs.set(id, entry);
    return entry;
  }

  // Run one pass into `out` (or the screen when out is null).
  pass(id, def, out, { a, b, prev, params = {}, uniforms = {}, first = 0 } = {}) {
    const gl = this.gl;
    let pr = this.program(id, def);
    if (!pr) pr = this.program('__copy', COPY), params = { gain: 1 }, b = null;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fbo : null);
    gl.viewport(0, 0, this.w, this.h);
    gl.useProgram(pr.prog);
    const U = pr.uniforms;
    const bindTex = (unit, name, tex) => {
      if (U[name] === undefined) return;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex || this.blackTex);
      gl.uniform1i(U[name], unit);
    };
    bindTex(0, 'u_a', a); bindTex(1, 'u_b', b); bindTex(2, 'u_prev', prev);
    const set = (name, v) => { if (U[name] !== undefined && U[name] !== null) gl.uniform1f(U[name], v); };
    if (U.u_res) gl.uniform2f(U.u_res, this.w, this.h);
    set('u_first', first);
    for (const [k, v] of Object.entries(this.globals)) set('u_' + k, v);
    for (const [k, v] of Object.entries(uniforms)) set('u_' + k, v);
    for (const [k, spec] of Object.entries(def.params || {})) {
      const v = params[k] !== undefined ? params[k] : spec.def;
      set('u_' + k, +v || 0);
    }
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // A pass that may need its own previous output (feedback). Returns a target.
  effectPass(key, id, def, inputs) {
    if (!def.feedback) {
      const out = this.acquire();
      this.pass(id, def, out, inputs);
      return out;
    }
    let fb = this.feedback.get(key);
    let first = 0;
    if (!fb) {
      fb = { a: this.makeTarget(), b: this.makeTarget(), frame: -10 };
      fb.a.persistent = fb.b.persistent = true;
      this.feedback.set(key, fb);
    }
    if (fb.frame !== this.frame - 1) first = 1;
    fb.frame = this.frame;
    const out = fb.a, prev = fb.b;
    this.pass(id, def, out, { ...inputs, prev: prev.tex, first });
    fb.a = prev; fb.b = out; // next frame, `out` is prev
    return out;
  }

  uploadVideo(key, el) {
    const gl = this.gl;
    if (!el || el.readyState < 2 || !el.videoWidth) return this.videoTex.get(key) || null;
    let v = this.videoTex.get(key);
    if (!v) { v = { tex: this.makeTex(1, 1), w: 0, h: 0 }; this.videoTex.set(key, v); }
    v.used = this.frame;
    gl.bindTexture(gl.TEXTURE_2D, v.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
      v.w = el.videoWidth; v.h = el.videoHeight;
    } catch (e) { /* frame not decodable yet */ }
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    return v;
  }

  // Render one source (video element + item FX chain) to a target.
  renderSource(src) {
    const v = this.uploadVideo(src.key, src.el);
    let cur = this.acquire();
    if (!v || !v.w) { this.pass('__black', BLACK, cur); return cur; }
    this.pass('__fit', FIT, cur, { a: v.tex, params: { mode: src.fit === 'contain' ? 1 : 0, srcAspect: v.w / v.h, flipX: src.flipX ? 1 : 0 } });
    (src.fx || []).forEach((fx, i) => {
      if (fx.on === false) return;
      const def = LOOK_BY_ID[fx.type];
      if (!def) return;
      const out = this.effectPass(`${src.itemId}:fx${i}:${fx.type}`, 'look:' + fx.type, def, { a: cur.tex, params: driftedParams(def, fx, src.u, (src.seed || 0) + i * 0.37), uniforms: { seed: src.seed || 0 } });
      this.release(cur); cur = out;
    });
    return cur;
  }

  transition(key, trans, a, b, p, seed) {
    const def = TRANSITION_BY_ID[trans && trans.type] || TRANSITION_BY_ID.crossfade;
    return this.effectPass(key, 'trans:' + def.id, def, { a: a.tex, b: b.tex, params: trans ? trans.params : {}, uniforms: { p, seed } });
  }

  look(key, look, input, seed, u) {
    const def = LOOK_BY_ID[look.type];
    if (!def || look.on === false) return null;
    return this.effectPass(key, 'look:' + look.type, def, { a: input.tex, params: driftedParams(def, look, u, seed), uniforms: { seed } });
  }

  // plan: { time, beat, level, layers: [{ a, b?, trans, p, opacity, blend, transKey }], looks: { a, b?, trans, p, key } }
  render(plan) {
    this.frame++;
    this.globals = { time: plan.time || 0, beat: plan.beat || 0, level: plan.level || 0, p: 0, seed: 0 };
    let comp = this.acquire();
    this.pass('__black', BLACK, comp);
    for (const L of plan.layers) {
      let layer = this.renderSource(L.a);
      if (L.b) {
        const lb = this.renderSource(L.b);
        const t = this.transition(L.transKey, L.trans, layer, lb, L.p, L.b.seed || 0);
        this.release(layer); this.release(lb); layer = t;
      }
      const out = this.acquire();
      this.pass('__blend', BLEND, out, { a: comp.tex, b: layer.tex, params: { mode: L.blendIndex || 0, opacity: L.opacity } });
      this.release(comp); this.release(layer); comp = out;
    }
    const lk = plan.looks;
    if (lk && lk.a) {
      const fa = this.look(lk.a.key, lk.a.look, comp, lk.a.seed, lk.a.u) || comp;
      let res = fa;
      if (lk.b) {
        const fb = this.look(lk.b.key, lk.b.look, comp, lk.b.seed, lk.b.u) || comp;
        res = this.transition(lk.key, lk.trans, fa, fb, lk.p, lk.b.seed);
        if (fb !== comp) this.release(fb);
      }
      if (fa !== comp && fa !== res) this.release(fa);
      if (res !== comp) { this.release(comp); comp = res; }
    }
    this.pass('__copy', COPY, null, { a: comp.tex, params: { gain: 1 } });
    this.release(comp);
    // Drop feedback buffers and textures that haven't been used for a while.
    if (this.frame % 120 === 0) {
      for (const [k, f] of this.feedback) if (this.frame - f.frame > 120) { this.freeTarget(f.a); this.freeTarget(f.b); this.feedback.delete(k); }
      for (const [k, v] of this.videoTex) if (this.frame - (v.used || 0) > 240) { this.gl.deleteTexture(v.tex); this.videoTex.delete(k); }
      while (this.pool.length > 12) this.freeTarget(this.pool.pop());
    }
  }

  // Copy what was just drawn (rows bottom-up, RGBA) into buf. Call straight after render().
  readPixels(buf) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, buf); return buf; }

  // Compile everything up front so the first use of an effect doesn't stall playback.
  warmup(looks, transitions) {
    for (const d of looks) this.program('look:' + d.id, d);
    for (const d of transitions) this.program('trans:' + d.id, d);
    this.program('__fit', FIT); this.program('__blend', BLEND); this.program('__copy', COPY); this.program('__black', BLACK);
    return [...this.errors.entries()];
  }
}
