// Transitions: u_a = outgoing, u_b = incoming, u_p = progress 0..1.
// Used for overlaps on video lanes and as morphs between looks on the LOOK lane.

export const TRANSITIONS = [
  {
    id: 'cut', name: 'Hard Cut', group: 'Basic', desc: 'Switches at the midpoint of the overlap.',
    params: {}, glsl: `void main(){ fragColor = u_p < .5 ? A(v_uv) : B(v_uv); }`,
  },
  {
    id: 'crossfade', name: 'Crossfade', group: 'Basic', desc: 'Linear mix. Curve > 1 holds the outgoing image longer.',
    params: { curve: { min: 0.2, max: 4, def: 1 } },
    glsl: `void main(){ fragColor = mix(A(v_uv), B(v_uv), pow(u_p, u_curve)); }`,
  },
  {
    id: 'block_resolve', name: 'Block Resolve', group: 'Digital', desc: 'Off-the-Air style: the image breaks into growing pixel blocks, blocks swap to the next piece in scattered order, then resolve back down.',
    params: { maxBlock: { min: 4, max: 160, def: 64 }, scatter: { min: 0, max: 1, def: 0.7 }, steps: { min: 0, max: 12, def: 6, int: true } },
    glsl: `void main(){
      float hump = sin(u_p * PI);
      float bs = max(1., floor(exp2(hump * log2(u_maxBlock))));
      if (u_steps > 0.) bs = max(1., exp2(floor(hump * u_steps + .5) / u_steps * log2(u_maxBlock)));
      vec2 cell = floor(v_uv * u_res / bs);
      vec2 uv = (cell + .5) * bs / u_res;
      if (bs < 1.5) uv = v_uv;
      float r = hash12(cell + u_seed * 17.);
      float thr = mix(.5, r, u_scatter);
      vec4 a = A(uv), b = B(uv);
      fragColor = u_p > thr * .8 + .1 ? b : a;
    }`,
  },
  {
    id: 'datamosh', name: 'Datamosh Bloom', group: 'Digital', desc: 'Simulates a dropped keyframe: the last image of the outgoing piece is dragged around by the motion of the incoming one, in macroblocks, until a fresh frame lands.',
    feedback: true,
    params: { block: { min: 4, max: 48, def: 16 }, strength: { min: 0, max: 40, def: 12 }, land: { min: 0.5, max: 1, def: 0.85 }, leak: { min: 0, max: 0.2, def: 0.02 } },
    glsl: `void main(){
      vec2 px = 1. / u_res;
      vec2 cell = (floor(v_uv * u_res / u_block) + .5) * u_block / u_res;
      // Optical-flow-ish motion from B against what we're showing (one Horn-Schunck step per block).
      float bc = luma(B(cell).rgb), pc = luma(P(cell).rgb);
      float gx = luma(B(cell + vec2(u_block, 0.) * px).rgb) - luma(B(cell - vec2(u_block, 0.) * px).rgb);
      float gy = luma(B(cell + vec2(0., u_block) * px).rgb) - luma(B(cell - vec2(0., u_block) * px).rgb);
      vec2 g = vec2(gx, gy);
      vec2 flow = -(bc - pc) * g / (dot(g, g) + .01);
      vec4 moshed = P(v_uv - flow * u_strength * px * u_block * .1);
      moshed = mix(moshed, B(v_uv), u_leak);
      vec4 o = mix(moshed, B(v_uv), smoothstep(u_land, 1., u_p));
      if (u_p < .02 || u_first > .5) o = A(v_uv);
      fragColor = o;
    }`,
  },
  {
    id: 'luma_key', name: 'Luma Threshold', group: 'Organic', desc: 'The incoming image floods in through the darkest (or brightest) parts of the outgoing one.',
    params: { soft: { min: 0.01, max: 0.5, def: 0.12 }, invert: { min: 0, max: 1, def: 0, int: true }, source: { min: 0, max: 1, def: 0, int: true } },
    glsl: `void main(){
      vec4 a = A(v_uv), b = B(v_uv);
      float l = luma((u_source < .5 ? a : b).rgb);
      if (u_invert > .5) l = 1. - l;
      float t = u_p * (1. + 2. * u_soft) - u_soft;
      fragColor = mix(a, b, smoothstep(t + u_soft, t - u_soft, l));
    }`,
  },
  {
    id: 'ink', name: 'Ink Bleed', group: 'Organic', desc: 'Noise-shaped edge spreading like ink in water, with a glowing rim taken from the incoming colors.',
    params: { scale: { min: 0.5, max: 12, def: 3 }, rim: { min: 0, max: 3, def: 1.2 }, width: { min: 0.01, max: 0.3, def: 0.06 } },
    glsl: `void main(){
      float n = fbm(v_uv * u_scale + u_seed * 3.);
      float t = u_p * (1. + 2. * u_width) - u_width;
      float k = smoothstep(t + u_width, t - u_width, n);
      float edge = 1. - abs(k - .5) * 2.;
      vec4 b = B(v_uv);
      fragColor = mix(A(v_uv), b, k) + vec4(b.rgb * edge * u_rim, 0.);
    }`,
  },
  {
    id: 'melt', name: 'Melt', group: 'Organic', desc: 'Each image is displaced by the other\'s brightness as they cross, like two liquids mixing.',
    params: { amount: { min: 0, max: 0.3, def: 0.08 }, angle: { min: 0, max: 1, def: 0.25 } },
    glsl: `void main(){
      vec2 dir = vec2(cos(u_angle * TAU), sin(u_angle * TAU));
      float la = luma(A(v_uv).rgb), lb = luma(B(v_uv).rgb);
      vec4 a = A(v_uv + dir * lb * u_amount * u_p);
      vec4 b = B(v_uv - dir * la * u_amount * (1. - u_p));
      fragColor = mix(a, b, smoothstep(0., 1., u_p));
    }`,
  },
  {
    id: 'glitch_slip', name: 'Macroblock Slip', group: 'Digital', desc: 'Horizontal bands and blocks tear sideways and swap between sources, peaking mid-transition.',
    params: { intensity: { min: 0, max: 1, def: 0.6 }, rows: { min: 4, max: 80, def: 24 }, rate: { min: 1, max: 60, def: 18 } },
    glsl: `void main(){
      float hump = sin(u_p * PI) * u_intensity;
      float tick = floor(u_time * u_rate);
      float row = floor(v_uv.y * u_rows);
      float rr = hash12(vec2(row, tick + u_seed));
      float bw = floor(mix(2., 16., hash12(vec2(row, 3.))));
      float col = floor(v_uv.x * bw);
      float rc = hash12(vec2(row * 13. + col, tick));
      vec2 uv = v_uv;
      if (rr < hump) uv.x += (rc - .5) * .3 * hump;
      bool useB = hash12(vec2(row, col + tick * .1)) < u_p;
      vec4 c = useB ? B(fract(uv)) : A(fract(uv));
      if (rr < hump * .4) c.rgb = vec3(c.r, B(fract(uv + vec2(.01, 0.))).g, A(fract(uv - vec2(.01, 0.))).b);
      fragColor = c;
    }`,
  },
  {
    id: 'channel_stagger', name: 'Channel Stagger', group: 'Color', desc: 'Red crosses over first, then green, then blue, each sliding in. Transient color fringes mark the change.',
    params: { spread: { min: 0, max: 0.6, def: 0.35 }, slide: { min: 0, max: 0.2, def: 0.04 } },
    glsl: `void main(){
      float s = u_spread;
      vec3 p = clamp((u_p - vec3(0., s * .5, s)) / (1. - s), 0., 1.);
      vec3 sm = p * p * (3. - 2. * p);
      vec2 o = vec2(u_slide, 0.);
      vec3 a = vec3(A(v_uv + o * sm.r).r, A(v_uv + o * sm.g).g, A(v_uv + o * sm.b).b);
      vec3 b = vec3(B(v_uv - o * (1. - sm.r)).r, B(v_uv - o * (1. - sm.g)).g, B(v_uv - o * (1. - sm.b)).b);
      fragColor = vec4(mix(a, b, sm), 1.);
    }`,
  },
  {
    id: 'burn', name: 'Overexposure', group: 'Film', desc: 'Light floods the frame like a film leader or blown exposure, with a tinted burn, then reveals the next piece.',
    params: { intensity: { min: 0, max: 4, def: 2 }, hue: { min: 0, max: 1, def: 0.07 }, grain: { min: 0, max: 1, def: 0.3 } },
    glsl: `void main(){
      float hump = sin(u_p * PI);
      vec4 c = mix(A(v_uv), B(v_uv), smoothstep(.35, .65, u_p));
      vec3 tint = hsv2rgb(vec3(u_hue, .8, 1.));
      float n = fbm(v_uv * 3. + u_time * .5);
      vec3 o = c.rgb * (1. + hump * u_intensity) + tint * hump * hump * (u_intensity * .5) * (.6 + n);
      o += (hash12(v_uv * u_res + u_time) - .5) * u_grain * hump * .3;
      fragColor = vec4(1. - exp(-o * 1.2), 1.);
    }`,
  },
  {
    id: 'tile_cascade', name: 'Tile Cascade', group: 'Geometric', desc: 'Grid tiles flip to the next piece in a diagonal wave, shrinking as they turn.',
    params: { grid: { min: 2, max: 40, def: 12, int: true }, diagonal: { min: 0, max: 1, def: 0.6 }, random: { min: 0, max: 1, def: 0.3 } },
    glsl: `void main(){
      vec2 asp = vec2(u_res.x / u_res.y, 1.);
      vec2 g = v_uv * asp * u_grid;
      vec2 cell = floor(g), f = fract(g) - .5;
      vec2 maxc = floor(asp * u_grid);
      float order = mix(cell.x / maxc.x, (cell.x + cell.y) / (maxc.x + maxc.y), u_diagonal);
      order = mix(order, hash12(cell + u_seed), u_random);
      float lp = clamp((u_p - order * .7) / .3, 0., 1.);
      float sc = abs(cos(lp * PI));
      bool showB = lp > .5;
      vec2 local = f / max(sc, .001);
      if (abs(local.x) > .5) { fragColor = vec4(mix(A(v_uv).rgb, B(v_uv).rgb, step(.5, u_p)) * .18, 1.); return; }
      vec2 uv = (cell + local + .5) / u_grid / asp;
      fragColor = showB ? B(uv) : A(uv);
    }`,
  },
  {
    id: 'whip', name: 'Smear Whip', group: 'Motion', desc: 'A whip pan: both images streak along a direction with motion blur as one replaces the other.',
    params: { angle: { min: 0, max: 1, def: 0 }, blur: { min: 0, max: 0.5, def: 0.2 } },
    glsl: `void main(){
      vec2 dir = vec2(cos(u_angle * TAU), sin(u_angle * TAU));
      float e = u_p < .5 ? 2. * u_p * u_p : 1. - pow(-2. * u_p + 2., 2.) / 2.;
      float hump = sin(u_p * PI);
      vec4 acc = vec4(0.);
      for (int i = 0; i < 16; i++) {
        float k = (float(i) / 15. - .5) * u_blur * hump;
        vec2 uvA = v_uv + dir * (e + k), uvB = v_uv + dir * (e - 1. + k);
        acc += (e < .5 ? A(fract(uvA)) : B(fract(uvB)));
      }
      fragColor = acc / 16.;
    }`,
  },
  {
    id: 'tracking', name: 'Tracking Roll', group: 'Analog', desc: 'The outgoing image rolls up like a loose vertical hold, with a noisy tracking bar, and the next one rolls in.',
    params: { noise: { min: 0, max: 1, def: 0.6 }, bar: { min: 0, max: 0.3, def: 0.08 } },
    glsl: `void main(){
      float off = u_p;
      float y = v_uv.y + off;
      bool useB = y >= 1.;
      vec2 uv = vec2(v_uv.x, fract(y));
      float bar = smoothstep(u_bar, 0., abs(fract(y) - 1.) ) + smoothstep(u_bar, 0., fract(y));
      uv.x += (hash12(vec2(floor(v_uv.y * 240.), floor(u_time * 30.))) - .5) * .05 * bar * u_noise;
      vec4 c = useB ? B(uv) : A(uv);
      c.rgb = mix(c.rgb, vec3(hash12(v_uv * u_res + u_time)), bar * u_noise * .6);
      fragColor = c;
    }`,
  },
  {
    id: 'dot_screen', name: 'Dot Screen', group: 'Print', desc: 'The next image arrives as halftone dots that swell until they merge.',
    params: { size: { min: 4, max: 60, def: 14 }, angle: { min: 0, max: 1, def: 0.12 } },
    glsl: `void main(){
      vec2 q = rot(v_uv * u_res, u_angle * PI) / u_size;
      vec2 f = fract(q) - .5;
      vec4 b = B(v_uv);
      float r = u_p * .75 * (.6 + .4 * luma(b.rgb));
      float k = 1. - smoothstep(r - .04, r + .04, length(f));
      fragColor = mix(A(v_uv), b, u_p > .97 ? 1. : k);
    }`,
  },
  {
    id: 'band_swap', name: 'Band Swap', group: 'Color', desc: 'The image is posterized into brightness bands; each band swaps to the next source one at a time.',
    params: { bands: { min: 2, max: 16, def: 6, int: true }, order: { min: 0, max: 1, def: 0, int: true } },
    glsl: `void main(){
      vec4 a = A(v_uv), b = B(v_uv);
      float band = floor(luma(a.rgb) * u_bands * .999);
      float o = u_order > .5 ? hash12(vec2(band, u_seed)) : band / u_bands;
      float on = step(o, u_p * 1.02 - .01);
      fragColor = mix(a, b, on);
    }`,
  },
  {
    id: 'contour_reveal', name: 'Contour Reveal', group: 'Line', desc: 'The incoming piece appears first as glowing outlines drawn over the outgoing one, then fills in.',
    params: { glow: { min: 0, max: 6, def: 3 }, hue: { min: 0, max: 1, def: 0.5 } },
    glsl: `void main(){
      vec2 px = 1. / u_res;
      float gx = luma(B(v_uv + vec2(px.x, 0.)).rgb) - luma(B(v_uv - vec2(px.x, 0.)).rgb);
      float gy = luma(B(v_uv + vec2(0., px.y)).rgb) - luma(B(v_uv - vec2(0., px.y)).rgb);
      float e = clamp(length(vec2(gx, gy)) * u_glow * 4., 0., 1.);
      vec3 lc = hsv2rgb(vec3(u_hue, .6, 1.));
      float drawn = smoothstep(0., .5, u_p), fill = smoothstep(.5, 1., u_p);
      vec3 a = A(v_uv).rgb * (1. - drawn * .6);
      vec3 o = mix(a + lc * e * drawn, B(v_uv).rgb, fill);
      fragColor = vec4(clamp(o, 0., 1.), 1.);
    }`,
  },
  {
    id: 'stutter', name: 'Beat Stutter', group: 'Rhythm', desc: 'Flips back and forth between the two pieces with increasing bias toward the new one. Lock it to beats.',
    params: { rate: { min: 1, max: 32, def: 8 }, flash: { min: 0, max: 1, def: 0.2 } },
    glsl: `void main(){
      float step_ = floor(u_p * u_rate);
      float r = hash12(vec2(step_, u_seed));
      bool b = r < u_p;
      vec4 c = b ? B(v_uv) : A(v_uv);
      c.rgb += u_flash * u_beat * .5;
      fragColor = c;
    }`,
  },
  {
    id: 'ripple', name: 'Ripple Ring', group: 'Organic', desc: 'A ring of refraction expands from a point, carrying the next piece inside it.',
    params: { x: { min: 0, max: 1, def: 0.5 }, y: { min: 0, max: 1, def: 0.5 }, refract: { min: 0, max: 0.1, def: 0.03 }, width: { min: 0.02, max: 0.4, def: 0.12 } },
    glsl: `void main(){
      vec2 asp = vec2(u_res.x / u_res.y, 1.);
      vec2 d = (v_uv - vec2(u_x, u_y)) * asp;
      float r = length(d);
      float R = u_p * 1.3;
      float ring = exp(-pow((r - R) / u_width, 2.));
      vec2 off = normalize(d + 1e-5) / asp * ring * u_refract;
      fragColor = r < R ? B(v_uv - off) : A(v_uv + off);
    }`,
  },
];

export const TRANSITION_BY_ID = Object.fromEntries(TRANSITIONS.map((t) => [t.id, t]));
