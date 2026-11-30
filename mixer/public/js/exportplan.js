// Works out the sound for an exact export: which stretch of which file plays when.
// Pure data in, data out (runs in node for tests).

import { LANE_BY_ID, itemEnd } from './model.js';

// Returns { segments: [{ mediaId, src, dur, tempo, start, gain, fadeIn, fadeOut, xin, xout, curve }], skipped: [names] }
// src = seconds into the file, start/dur = seconds on the timeline.
export function audioSegments(project) {
  const segments = [], skipped = [];
  const clips = new Map(project.clips.map((c) => [c.id, c]));
  const lanes = new Map();
  for (const it of project.items) {
    if (!LANE_BY_ID[it.lane] || LANE_BY_ID[it.lane].kind !== 'audio') continue;
    if (!lanes.has(it.lane)) lanes.set(it.lane, []);
    lanes.get(it.lane).push(it);
  }
  for (const items of lanes.values()) {
    items.sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    items.forEach((it, i) => {
      const clip = clips.get(it.clipId);
      if (!clip || !(it.dur > 0) || (it.gain ?? 1) <= 0) return;
      if (clip.reverse || clip.mode === 'pingpong') { skipped.push(clip.name); return; }
      const speed = clip.speed || 1, len = Math.max(1 / 60, clip.out - clip.in);
      // Crossfade with the neighbours it overlaps on the same lane.
      const prev = items[i - 1], next = items[i + 1];
      const ovIn = prev && itemEnd(prev) > it.start ? Math.min(itemEnd(prev), itemEnd(it)) - it.start : 0;
      const ovOut = next && next.start < itemEnd(it) ? itemEnd(it) - next.start : 0;
      const curveOf = (x) => (x === 'linear' ? 'linear' : 'equal');
      const fadeIn = Math.max(it.fadeIn || 0, ovIn), fadeOut = Math.max(it.fadeOut || 0, ovOut);
      const mine = [];
      let pos = it.offset || 0, t = it.start, left = it.dur * speed;
      if (clip.mode !== 'once') pos = ((pos % len) + len) % len;
      while (left > 1e-3 && pos < len - 1e-4 && mine.length < 200) {
        const take = Math.min(len - pos, left);
        mine.push({ mediaId: clip.sourceId, src: clip.in + pos, dur: take / speed, tempo: speed, start: t, gain: it.gain ?? 1, fadeIn: 0, fadeOut: 0 });
        t += take / speed; left -= take;
        if (clip.mode === 'once') break;
        pos = 0;
      }
      if (!mine.length) return;
      const first = mine[0], last = mine[mine.length - 1];
      if (fadeIn > 0) { first.fadeIn = Math.min(fadeIn, first.dur); first.xin = ovIn >= (it.fadeIn || 0) && ovIn > 0; first.curve = curveOf(it.xfade); }
      if (fadeOut > 0) { last.fadeOut = Math.min(fadeOut, last.dur); last.xout = ovOut >= (it.fadeOut || 0) && ovOut > 0; last.curve = last.curve || curveOf(next && next.xfade); }
      segments.push(...mine);
    });
  }
  return { segments, skipped: [...new Set(skipped)] };
}
