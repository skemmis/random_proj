// Looks: single-input color treatments. Used three ways:
//  - on the LOOK lane (applied to the whole composite; overlapping looks morph)
//  - as per-item FX on a video item
//  - stacked: any number per item
// Params are floats; `int: true` means the UI shows whole numbers.

const GRAD = /* glsl */`
vec3 grad4(float t, vec3 c0, vec3 c1, vec3 c2, vec3 c3){
  t = clamp(t, 0., 1.) * 3.;
  return t < 1. ? mix(c0, c1, t) : t < 2. ? mix(c1, c2, t - 1.) : mix(c2, c3, t - 2.);
}
vec3 palette(float idx, float t){
  int i = int(idx + .5);
  if (i == 0) return grad4(t, vec3(0.043, 0.016, 0.063), vec3(0.478, 0.059, 0.110), vec3(0.949, 0.478, 0.102), vec3(1.000, 0.945, 0.769)); // sodium vapor
  if (i == 1) return grad4(t, vec3(0.016, 0.102, 0.200), vec3(0.047, 0.298, 0.541), vec3(0.435, 0.659, 0.839), vec3(0.957, 0.945, 0.902)); // cyanotype
  if (i == 2) return grad4(t, vec3(0.106, 0.043, 0.227), vec3(0.059, 0.478, 0.478), vec3(0.780, 0.910, 0.227), vec3(1.000, 0.561, 0.784)); // acid ink
  if (i == 3) return grad4(t, vec3(0.110, 0.039, 0.122), vec3(0.310, 0.420, 0.165), vec3(0.851, 0.761, 0.478), vec3(0.969, 0.937, 0.878)); // bruise
  if (i == 4) return grad4(t, vec3(0.000, 0.000, 0.000), vec3(0.239, 0.039, 0.420), vec3(1.000, 0.231, 0.122), vec3(1.000, 0.953, 0.361)); // thermal
  if (i == 5) return grad4(t, vec3(0.063, 0.125, 0.165), vec3(0.690, 0.255, 0.243), vec3(0.910, 0.765, 0.620), vec3(0.624, 0.839, 0.788)); // faded ektachrome
  if (i == 6) return grad4(t, vec3(0.000, 0.078, 0.059), vec3(0.000, 0.502, 0.353), vec3(0.482, 1.000, 0.690), vec3(0.918, 1.000, 0.957)); // phosphor
  return cosPal(t, vec3(.5), vec3(.5), vec3(1., 1., 1.), vec3(0., .33, .67));                 // spectral
}
`;

export const LOOKS = [
  {
    id: 'none', name: 'Clean', group: 'Utility', desc: 'Pass-through. Useful as a morph target.',
    params: {}, glsl: `void main(){ fragColor = A(v_uv); }`,
  },
  {
    id: 'grade', name: 'Grade', group: 'Utility', desc: 'Exposure, contrast, saturation, temperature, lift and gamma.',
    params: { exposure: { min: -2, max: 2, def: 0 }, contrast: { min: 0, max: 2, def: 1 }, saturation: { min: 0, max: 2.5, def: 1 },
      temp: { min: -1, max: 1, def: 0 }, lift: { min: -0.3, max: 0.3, def: 0 }, gamma: { min: 0.3, max: 2.5, def: 1 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb * exp2(u_exposure);
      c += vec3(u_temp, 0., -u_temp) * .12;
      c = (c - .5) * u_contrast + .5;
      c = c + u_lift * (1. - c);
      c = pow(max(c, 0.), vec3(1. / u_gamma));
      float l = luma(c); c = mix(vec3(l), c, u_saturation);
      fragColor = vec4(clamp(c, 0., 1.), 1.);
    }`,
  },
  {
    id: 'match', name: 'Color Match', group: 'Utility', fixed: true,
    desc: 'Grades this clip to look like another clip: pick the reference and press Match. tone = how much of its brightness and contrast to take, color = how much of its color cast, palette = how strictly to keep to colors the reference actually uses. The rest are your own trims on top.',
    // The hidden numbers are filled in by the fit in colormatch.js; this is the same math as applyMatch() there.
    params: { tone: { min: 0, max: 1, def: 1 }, color: { min: 0, max: 1, def: 1 }, palette: { min: 0, max: 1, def: 1 }, exposure: { min: -1, max: 1, def: 0 }, contrast: { min: 0.5, max: 1.5, def: 1 }, warmth: { min: -1, max: 1, def: 0 }, tint: { min: -1, max: 1, def: 0 }, saturation: { min: 0, max: 2, def: 1 }, t0: { min: 0, max: 1, def: 0.0, hidden: true }, t1: { min: 0, max: 1, def: 0.125, hidden: true }, t2: { min: 0, max: 1, def: 0.25, hidden: true }, t3: { min: 0, max: 1, def: 0.375, hidden: true }, t4: { min: 0, max: 1, def: 0.5, hidden: true }, t5: { min: 0, max: 1, def: 0.625, hidden: true }, t6: { min: 0, max: 1, def: 0.75, hidden: true }, t7: { min: 0, max: 1, def: 0.875, hidden: true }, t8: { min: 0, max: 1, def: 1.0, hidden: true }, z0: { min: 0, max: 1, def: 0.25, hidden: true }, z1: { min: 0, max: 1, def: 0.5, hidden: true }, z2: { min: 0, max: 1, def: 0.75, hidden: true }, k0: { min: 0, max: 2, def: 1, hidden: true }, oa0: { min: -0.5, max: 0.5, def: 0, hidden: true }, ob0: { min: -0.5, max: 0.5, def: 0, hidden: true }, k1: { min: 0, max: 2, def: 1, hidden: true }, oa1: { min: -0.5, max: 0.5, def: 0, hidden: true }, ob1: { min: -0.5, max: 0.5, def: 0, hidden: true }, k2: { min: 0, max: 2, def: 1, hidden: true }, oa2: { min: -0.5, max: 0.5, def: 0, hidden: true }, ob2: { min: -0.5, max: 0.5, def: 0, hidden: true }, pang: { min: -4, max: 4, def: 0, hidden: true }, plo: { min: -9, max: 9, def: -9, hidden: true }, phi: { min: -9, max: 9, def: 9, hidden: true }, qlo: { min: -9, max: 9, def: -9, hidden: true }, qhi: { min: -9, max: 9, def: 9, hidden: true } },
    glsl: `
float sclamp(float x, float lo, float hi){ float s = max(1e-4, .05 * (hi - lo));
  if (x < lo) return lo - s * (1. - exp((x - lo) / s)); if (x > hi) return hi + s * (1. - exp((hi - x) / s)); return x; }
void main(){
  vec3 src = A(v_uv).rgb; vec3 lab = toLab(src);
  float t[9] = float[9](u_t0, u_t1, u_t2, u_t3, u_t4, u_t5, u_t6, u_t7, u_t8);
  float x = clamp(lab.x, 0., 1.) * 8.; int i = int(min(floor(x), 7.));
  float L = mix(lab.x, mix(t[i], t[i + 1], x - float(i)), u_tone);
  vec3 w = L <= u_z0 ? vec3(1., 0., 0.) : L < u_z1 ? vec3(1. - (L - u_z0) / (u_z1 - u_z0), (L - u_z0) / (u_z1 - u_z0), 0.)
         : L < u_z2 ? vec3(0., 1. - (L - u_z1) / (u_z2 - u_z1), (L - u_z1) / (u_z2 - u_z1)) : vec3(0., 0., 1.);
  vec2 off = w.x * vec2(u_oa0, u_ob0) + w.y * vec2(u_oa1, u_ob1) + w.z * vec2(u_oa2, u_ob2);
  float r = min(2., L / max(lab.x, 1e-3)) * dot(w, vec3(u_k0, u_k1, u_k2));
  vec2 ab = mix(lab.yz, lab.yz * r + off, u_color);
  float d = max(L, .05), c = cos(u_pang), s = sin(u_pang);
  vec2 uv = ab / d;
  float P = sclamp(c * uv.x + s * uv.y, u_plo, u_phi), Q = sclamp(-s * uv.x + c * uv.y, u_qlo, u_qhi);
  ab = mix(ab, vec2(c * P - s * Q, s * P + c * Q) * d, u_palette * u_color);
  L = max((L - .4) * u_contrast + .4 + u_exposure * .2, 0.);
  float lit = smoothstep(0., .3, L);
  ab = (ab + vec2(u_tint, u_warmth) * .08 * lit) * u_saturation;
  fragColor = vec4(clamp(fromLab(vec3(L, ab)), 0., 1.), 1.);
}`,
  },
  {
    id: 'letterbox', name: 'Letterbox', group: 'Utility', fixed: true, desc: 'Black bars for a wider frame, to sit next to footage that already has them. 2.39 is the usual widescreen film shape.',
    params: { aspect: { min: 1.33, max: 2.76, def: 2.39 }, shift: { min: -1, max: 1, def: 0 } },
    glsl: `void main(){
      float dst = u_res.x / u_res.y; float hgt = min(1., dst / u_aspect); float pad = (1. - hgt) * .5;
      vec2 uv = v_uv; uv.y = clamp(uv.y + u_shift * pad, 0., 1.);
      float inside = step(pad, v_uv.y) * step(v_uv.y, 1. - pad);
      fragColor = vec4(A(uv).rgb * inside, 1.);
    }`,
  },
  {
    id: 'chroma_drift', name: 'Chroma Drift', group: 'Color', desc: 'Perceptual hue rotation in OKLab, so brightness never pumps. Slow and hypnotic, or locked to audio.',
    params: { speed: { min: -1, max: 1, def: 0.05 }, offset: { min: 0, max: 1, def: 0 }, chroma: { min: 0, max: 3, def: 1.3 }, react: { min: 0, max: 2, def: 0 }, split: { min: 0, max: 1, def: 0 } },
    glsl: `void main(){
      vec3 lab = toLab(A(v_uv).rgb);
      float ang = TAU * (u_offset + u_time * u_speed) + u_level * u_react * 3. + u_split * lab.x * TAU;
      lab.yz = rot(lab.yz, ang) * u_chroma;
      fragColor = vec4(clamp(fromLab(lab), 0., 1.), 1.);
    }`,
  },
  {
    id: 'gradient_map', name: 'Gradient Map', group: 'Color', desc: 'Maps brightness onto a palette: sodium, cyanotype, acid ink, bruise, thermal, faded ektachrome, phosphor, spectral. Cycle animates it like old palette-cycling.',
    params: { palette: { min: 0, max: 7, def: 2, int: true }, mix: { min: 0, max: 1, def: 1 }, cycle: { min: -1, max: 1, def: 0 }, bands: { min: 0, max: 16, def: 0, int: true }, keepHue: { min: 0, max: 1, def: 0 } },
    glsl: GRAD + `void main(){
      vec3 c = A(v_uv).rgb; float l = luma(c);
      if (u_bands > .5) l = floor(l * u_bands) / u_bands;
      float t = u_cycle != 0. ? fract(l + u_time * u_cycle * .2) : l;
      if (u_cycle != 0.) t = 1. - abs(1. - 2. * t);
      vec3 g = palette(u_palette, t);
      if (u_keepHue > 0.) { vec3 lg = toLab(g), lc = toLab(c); g = mix(g, fromLab(vec3(lg.x, mix(lg.yz, lc.yz * 1.4, u_keepHue))), u_keepHue); }
      fragColor = vec4(mix(c, g, u_mix), 1.);
    }`,
  },
  {
    id: 'aerochrome', name: 'Infrared Film', group: 'Color', desc: 'False-color infrared emulation: foliage and greens go crimson and magenta, skies deepen.',
    params: { amount: { min: 0, max: 1, def: 1 }, foliage: { min: 0, max: 2, def: 1 }, contrast: { min: 0.5, max: 2, def: 1.2 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb;
      float ir = clamp(c.g * (1. + u_foliage * .6) - c.b * .2, 0., 1.);
      vec3 o = vec3(ir, c.r * .9, c.g * .35 + c.b * .65);
      o = (o - .5) * u_contrast + .5;
      fragColor = vec4(mix(c, clamp(o, 0., 1.), u_amount), 1.);
    }`,
  },
  {
    id: 'sabattier', name: 'Sabattier', group: 'Tone', desc: 'Partial tone reversal from darkroom solarization: highlights fold back into tinted negatives with Mackie-line halos.',
    params: { threshold: { min: 0, max: 1, def: 0.55 }, soft: { min: 0.01, max: 0.5, def: 0.12 }, hue: { min: 0, max: 1, def: 0.62 }, tint: { min: 0, max: 1, def: 0.5 }, mackie: { min: 0, max: 1, def: 0.5 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb; float l = luma(c);
      float k = smoothstep(u_threshold - u_soft, u_threshold + u_soft, l);
      vec3 inv = 1. - c;
      vec3 tint = hsv2rgb(vec3(u_hue, .7, 1.));
      vec3 o = mix(c, mix(inv, inv * tint * 1.4, u_tint), k);
      float edge = 1. - abs(k - .5) * 2.;
      o += edge * u_mackie * .35 * tint;
      fragColor = vec4(clamp(o, 0., 1.), 1.);
    }`,
  },
  {
    id: 'lab_negative', name: 'Lightness Invert', group: 'Tone', desc: 'Inverts lightness but keeps hue, so faces stay warm while shadows glow. Uncanny rather than garish.',
    params: { amount: { min: 0, max: 1, def: 1 }, chroma: { min: 0, max: 3, def: 1.4 } },
    glsl: `void main(){
      vec3 lab = toLab(A(v_uv).rgb);
      vec3 n = vec3(1. - lab.x, lab.yz * u_chroma);
      fragColor = vec4(clamp(fromLab(mix(lab, n, u_amount)), 0., 1.), 1.);
    }`,
  },
  {
    id: 'thinfilm', name: 'Oil Film', group: 'Color', desc: 'Thin-film interference color (soap bubbles, oil on asphalt) driven by image brightness, slowly flowing.',
    params: { thickness: { min: 0.2, max: 6, def: 2.2 }, amount: { min: 0, max: 1, def: 0.65 }, flow: { min: 0, max: 1, def: 0.25 }, scale: { min: 0.5, max: 8, def: 2 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb; float l = luma(c);
      float n = fbm(v_uv * u_scale + vec2(u_time * u_flow * .2, -u_time * u_flow * .13));
      float d = u_thickness * (l + n * .6);
      vec3 film = .5 + .5 * cos(TAU * (d * vec3(1., 1.18, 1.37) + vec3(0., .1, .2)));
      vec3 o = mix(c, film * (.35 + l * .9), u_amount);
      fragColor = vec4(clamp(o, 0., 1.), 1.);
    }`,
  },
  {
    id: 'screenprint', name: 'Screenprint', group: 'Print', desc: 'Posterized two- or three-ink print with misregistered plates and paper grain.',
    params: { levels: { min: 2, max: 8, def: 4, int: true }, misreg: { min: 0, max: 0.02, def: 0.005 }, grain: { min: 0, max: 1, def: 0.4 }, ink: { min: 0, max: 1, def: 0.85 } },
    glsl: `void main(){
      vec2 o1 = vec2(u_misreg, 0.), o2 = vec2(-u_misreg * .6, u_misreg * .8);
      float r = A(v_uv + o1).r, g = A(v_uv).g, b = A(v_uv + o2).b;
      vec3 c = floor(vec3(r, g, b) * u_levels + .5) / u_levels;
      vec3 paper = vec3(.95, .92, .85);
      vec3 inkC = mix(paper, vec3(.85, .1, .35), 1. - c.r) * mix(vec3(1.), vec3(.1, .55, .7), 1. - c.g) * mix(vec3(1.), vec3(.95, .85, .1), 1. - c.b);
      vec3 o = mix(c, inkC, u_ink);
      o *= 1. - u_grain * .15 * hash12(v_uv * u_res + floor(u_time * 12.));
      fragColor = vec4(o, 1.);
    }`,
  },
  {
    id: 'contour', name: 'Topographic', group: 'Line', desc: 'Contour lines through brightness, like a survey map of the image. Lines can crawl.',
    params: { bands: { min: 2, max: 40, def: 14 }, width: { min: 0.02, max: 0.5, def: 0.12 }, speed: { min: -2, max: 2, def: 0.2 }, mix: { min: 0, max: 1, def: 0.7 }, hue: { min: 0, max: 1, def: 0.45 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb; float l = luma(c);
      float f = fract(l * u_bands - u_time * u_speed);
      float w = fwidth(l * u_bands) * 1.5 + u_width * .3;
      float line = 1. - smoothstep(0., w, min(f, 1. - f));
      vec3 lc = hsv2rgb(vec3(fract(u_hue + l * .3), .75, 1.));
      vec3 base = c * (1. - u_mix * .75);
      fragColor = vec4(clamp(base + line * lc * u_mix, 0., 1.), 1.);
    }`,
  },
  {
    id: 'edge_glow', name: 'Edge Bloom', group: 'Line', desc: 'Sobel edges colored by direction, glowing over a darkened image.',
    params: { strength: { min: 0, max: 6, def: 2.5 }, darken: { min: 0, max: 1, def: 0.7 }, hueShift: { min: 0, max: 1, def: 0 } },
    glsl: `void main(){
      vec2 px = 1. / u_res;
      float tl = luma(A(v_uv + px * vec2(-1, 1)).rgb), t = luma(A(v_uv + px * vec2(0, 1)).rgb), tr = luma(A(v_uv + px * vec2(1, 1)).rgb);
      float l = luma(A(v_uv + px * vec2(-1, 0)).rgb), r = luma(A(v_uv + px * vec2(1, 0)).rgb);
      float bl = luma(A(v_uv + px * vec2(-1, -1)).rgb), b = luma(A(v_uv + px * vec2(0, -1)).rgb), br = luma(A(v_uv + px * vec2(1, -1)).rgb);
      vec2 g = vec2(tr + 2. * r + br - tl - 2. * l - bl, tl + 2. * t + tr - bl - 2. * b - br);
      float m = length(g) * u_strength;
      vec3 ec = hsv2rgb(vec3(fract(atan(g.y, g.x) / TAU + u_hueShift + u_time * .02), .8, 1.));
      vec3 c = A(v_uv).rgb * (1. - u_darken);
      fragColor = vec4(clamp(c + ec * m, 0., 1.), 1.);
    }`,
  },
  {
    id: 'smear', name: 'Brightness Smear', group: 'Distort', desc: 'Fake pixel-sort: bright regions drag along a direction, like melting highlights.',
    params: { threshold: { min: 0, max: 1, def: 0.6 }, length: { min: 0, max: 0.4, def: 0.12 }, angle: { min: 0, max: 1, def: 0.75 } },
    glsl: `void main(){
      vec2 dir = vec2(cos(u_angle * TAU), sin(u_angle * TAU)) * u_length;
      vec3 c = A(v_uv).rgb; vec3 best = c; float bl = luma(c);
      for (int i = 1; i <= 24; i++) {
        float k = float(i) / 24.;
        vec3 s = A(v_uv - dir * k).rgb; float sl = luma(s);
        if (sl > u_threshold && sl * (1. - k * .6) > bl) { best = s * (1. - k * .3); bl = sl * (1. - k * .6); }
      }
      fragColor = vec4(best, 1.);
    }`,
  },
  {
    id: 'liquid', name: 'Liquid Warp', group: 'Distort', desc: 'Domain-warped flow field. Low amounts read as heat haze; high amounts as marbled paper.',
    params: { amount: { min: 0, max: 0.2, def: 0.025 }, scale: { min: 0.5, max: 10, def: 3 }, speed: { min: 0, max: 2, def: 0.3 }, react: { min: 0, max: 2, def: 0 } },
    glsl: `void main(){
      float t = u_time * u_speed;
      vec2 q = vec2(fbm(v_uv * u_scale + t), fbm(v_uv * u_scale + vec2(5.2, 1.3) - t));
      vec2 r = vec2(fbm(v_uv * u_scale + 4. * q + vec2(1.7, 9.2) + t * .5), fbm(v_uv * u_scale + 4. * q + vec2(8.3, 2.8)));
      float amt = u_amount * (1. + u_react * u_beat * 2.);
      fragColor = A(v_uv + (r - .5) * amt);
    }`,
  },
  {
    id: 'lens', name: 'Lens Fringe', group: 'Optics', desc: 'Radial chromatic aberration, barrel distortion and vignette. Old-glass feel.',
    params: { fringe: { min: 0, max: 0.03, def: 0.006 }, barrel: { min: -0.5, max: 0.5, def: 0.08 }, vignette: { min: 0, max: 1.5, def: 0.6 } },
    glsl: `void main(){
      vec2 p = v_uv - .5; float r2 = dot(p, p);
      vec2 d = p * (1. + u_barrel * r2);
      vec2 f = p * u_fringe * (1. + r2 * 4.);
      vec3 c = vec3(A(.5 + d + f).r, A(.5 + d).g, A(.5 + d - f).b);
      c *= 1. - u_vignette * smoothstep(.1, .55, r2 * 1.3);
      fragColor = vec4(c, 1.);
    }`,
  },
  {
    id: 'halftone', name: 'Halftone CMY', group: 'Print', desc: 'Rotated cyan, magenta and yellow dot screens.',
    params: { size: { min: 3, max: 40, def: 9 }, mix: { min: 0, max: 1, def: 1 } },
    glsl: `float dots(vec2 px, float ang, float v){ vec2 q = rot(px, ang) / u_size; vec2 f = fract(q) - .5; return 1. - smoothstep(-.06, .06, length(f) - sqrt(v) * .55); }
    void main(){
      vec2 px = v_uv * u_res; vec3 c = A(v_uv).rgb; vec3 cmy = 1. - c;
      float C = dots(px, .26, cmy.r), M = dots(px, 1.31, cmy.g), Y = dots(px, 0., cmy.b);
      vec3 o = vec3(1.) - vec3(C, M, Y) * .92;
      fragColor = vec4(mix(c, o, u_mix), 1.);
    }`,
  },
  {
    id: 'tape', name: 'Tape Bleed', group: 'Texture', desc: 'Analog videotape: chroma smearing to the right, soft luma, tracking noise, head-switch wobble at the bottom.',
    params: { bleed: { min: 0, max: 0.03, def: 0.008 }, noise: { min: 0, max: 1, def: 0.3 }, wobble: { min: 0, max: 1, def: 0.4 } },
    glsl: `void main(){
      vec2 uv = v_uv;
      float line = floor(uv.y * u_res.y * .5);
      uv.x += (hash12(vec2(line, floor(u_time * 30.))) - .5) * .002 * u_noise;
      uv.x += smoothstep(.06, 0., uv.y) * sin(u_time * 40. + uv.y * 200.) * .01 * u_wobble;
      vec3 y = toLab(A(uv).rgb);
      vec2 ch = vec2(0.);
      for (int i = 0; i < 8; i++) ch += toLab(A(uv - vec2(u_bleed * float(i) / 8., 0.)).rgb).yz;
      ch /= 8.;
      vec3 c = fromLab(vec3(y.x, ch * 1.15));
      float n = hash12(vec2(uv.x * 400., line + floor(u_time * 60.)));
      c += (n - .5) * .12 * u_noise;
      fragColor = vec4(clamp(c, 0., 1.), 1.);
    }`,
  },
  {
    id: 'grain', name: 'Film Gate', group: 'Texture', desc: 'Film grain, gate weave and exposure flicker. Takes the digital edge off everything.',
    params: { grain: { min: 0, max: 1, def: 0.35 }, weave: { min: 0, max: 1, def: 0.3 }, flicker: { min: 0, max: 1, def: 0.25 } },
    glsl: `void main(){
      float f = floor(u_time * 24.);
      vec2 w = (vec2(vnoise(vec2(f * .3, 1.)), vnoise(vec2(2., f * .3))) - .5) * .004 * u_weave;
      vec3 c = A(v_uv + w).rgb;
      c *= 1. + (hash12(vec2(f, 7.)) - .5) * .12 * u_flicker;
      float g = hash12(v_uv * u_res + f * 13.1) + hash12(v_uv * u_res * .5 + f * 7.3) - 1.;
      c += g * .12 * u_grain * (1. - luma(c) * .5);
      fragColor = vec4(clamp(c, 0., 1.), 1.);
    }`,
  },
  {
    id: 'mirror', name: 'Kaleido', group: 'Geometry', desc: 'Mirror symmetry. One or two folds is architectural; many folds is the classic (use sparingly).',
    params: { folds: { min: 1, max: 12, def: 2, int: true }, rotate: { min: -0.5, max: 0.5, def: 0 }, zoom: { min: 0.3, max: 3, def: 1 } },
    glsl: `void main(){
      vec2 p = (v_uv - .5) * vec2(u_res.x / u_res.y, 1.) / u_zoom;
      p = rot(p, u_time * u_rotate);
      float a = atan(p.y, p.x), r = length(p);
      float seg = PI / u_folds;
      a = mod(a, 2. * seg); a = abs(a - seg);
      p = vec2(cos(a), sin(a)) * r;
      vec2 uv = p / vec2(u_res.x / u_res.y, 1.) + .5;
      fragColor = A(abs(1. - abs(1. - uv)));
    }`,
  },
  {
    id: 'trails', name: 'Phosphor Trails', group: 'Feedback', desc: 'Feedback trails. Each echo can drift in hue, zoom and rotate, so motion leaves colored ghosts.',
    feedback: true,
    params: { decay: { min: 0, max: 0.99, def: 0.85 }, zoom: { min: -0.03, max: 0.03, def: 0.004 }, rotate: { min: -0.02, max: 0.02, def: 0 }, hueStep: { min: 0, max: 0.1, def: 0.015 }, mode: { min: 0, max: 1, def: 0, int: true } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb;
      vec2 p = rot(v_uv - .5, u_rotate) * (1. - u_zoom) + .5;
      vec3 pr = P(p).rgb;
      float moved = smoothstep(.02, .12, length(pr - c)); // still areas stay clean; only motion leaves echoes
      vec3 lab = toLab(pr); lab.yz = rot(lab.yz, u_hueStep * TAU); pr = clamp(fromLab(lab), 0., 1.) * u_decay;
      vec3 o = u_mode < .5 ? max(c, pr * moved) : mix(c, pr, u_decay * moved);
      if (u_first > .5) o = c;
      fragColor = vec4(o, 1.);
    }`,
  },
  {
    id: 'rgb_delay', name: 'Time-Split RGB', group: 'Feedback', desc: 'Red is now, green and blue lag behind. Still areas look normal; motion splits into color.',
    feedback: true,
    params: { lagG: { min: 0, max: 0.98, def: 0.7 }, lagB: { min: 0, max: 0.98, def: 0.9 } },
    glsl: `void main(){
      vec3 c = A(v_uv).rgb, pr = P(v_uv).rgb;
      vec3 o = vec3(c.r, mix(c.g, pr.g, u_lagG), mix(c.b, pr.b, u_lagB));
      if (u_first > .5) o = c;
      fragColor = vec4(o, 1.);
    }`,
  },
];

export const LOOK_BY_ID = Object.fromEntries(LOOKS.map((l) => [l.id, l]));
