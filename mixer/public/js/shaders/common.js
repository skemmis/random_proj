// Shared GLSL: header, noise, color spaces. Every pass is a full-screen fragment shader.
// Inputs available to every pass:
//   u_a, u_b      input textures (u_b only for transitions/morphs)
//   u_prev        this pass's own previous output (for feedback effects)
//   u_res         output size in pixels
//   u_time        timeline time in seconds
//   u_p           transition progress 0..1 (0 for looks)
//   u_beat        0..1, decays after each beat (1 on the beat)
//   u_level       smoothed audio level 0..1
//   u_seed        per-item random seed
//   u_first       1.0 on the first frame a feedback pass runs

export const HEADER = /* glsl */`#version 300 es
precision highp float;
in vec2 v_uv;
out vec4 fragColor;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform sampler2D u_prev;
uniform vec2 u_res;
uniform float u_time;
uniform float u_p;
uniform float u_beat;
uniform float u_level;
uniform float u_seed;
uniform float u_first;
#define PI 3.14159265
#define TAU 6.2831853

float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); vec2 u = f*f*(3.-2.*f);
  return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }
float fbm(vec2 p){ float v = 0., a = .5; for (int i = 0; i < 5; i++){ v += a*vnoise(p); p = p*2.03 + 17.1; a *= .5; } return v; }
vec3 rgb2hsv(vec3 c){ vec4 K = vec4(0., -1./3., 2./3., -1.); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(1., 2./3., 1./3.)) * 6. - 3.); return c.z * mix(vec3(1.), clamp(p - 1., 0., 1.), c.y); }
vec3 toLin(vec3 c){ return pow(max(c, 0.), vec3(2.2)); }
vec3 toSrgb(vec3 c){ return pow(max(c, 0.), vec3(1./2.2)); }
vec3 lin2oklab(vec3 c){
  float l = 0.4122214708*c.r + 0.5363325363*c.g + 0.0514459929*c.b;
  float m = 0.2119034982*c.r + 0.6806995451*c.g + 0.1073969566*c.b;
  float s = 0.0883024619*c.r + 0.2817188376*c.g + 0.6299787005*c.b;
  l = pow(max(l,0.), 1./3.); m = pow(max(m,0.), 1./3.); s = pow(max(s,0.), 1./3.);
  return vec3(0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
              1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
              0.0259040371*l + 0.7827717662*m - 0.8086757660*s); }
vec3 oklab2lin(vec3 c){
  float l = c.x + 0.3963377774*c.y + 0.2158037573*c.z;
  float m = c.x - 0.1055613458*c.y - 0.0638541728*c.z;
  float s = c.x - 0.0894841775*c.y - 1.2914855480*c.z;
  l = l*l*l; m = m*m*m; s = s*s*s;
  return vec3( 4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
              -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
              -0.0041960863*l - 0.7034186147*m + 1.7076147010*s); }
vec3 toLab(vec3 srgb){ return lin2oklab(toLin(srgb)); }
vec3 fromLab(vec3 lab){ return toSrgb(oklab2lin(lab)); }
vec3 cosPal(float t, vec3 a, vec3 b, vec3 c, vec3 d){ return a + b*cos(TAU*(c*t + d)); }
vec2 rot(vec2 p, float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c) * p; }
vec4 A(vec2 uv){ return texture(u_a, uv); }
vec4 B(vec2 uv){ return texture(u_b, uv); }
vec4 P(vec2 uv){ return texture(u_prev, uv); }
`;

export const VERT = /* glsl */`#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main(){ v_uv = a_pos * 0.5 + 0.5; gl_Position = vec4(a_pos, 0., 1.); }
`;

// Build the full fragment source from a def: { params: {name: {min,max,def}}, glsl }
export function buildFrag(def) {
  const uniforms = Object.keys(def.params || {}).map((k) => `uniform float u_${k};`).join('\n');
  return `${HEADER}\n${uniforms}\n${def.glsl}`;
}
