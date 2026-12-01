// Ship audio: a calm, slightly synthetic announcer (browser text-to-speech)
// and retro console sounds synthesised live with Web Audio, so there are no
// sound files to manage. Browsers only allow sound after a tap, so every
// device shows a one-time "tap to activate" screen.

let ctx = null;
let voice = null;

export function unlockScreen({ title = 'TAP TO ACTIVATE', desc = 'Enables ship audio on this device' } = {}) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.id = 'unlock';
    el.innerHTML = `<div class="label">${title}</div><div class="desc">${desc}</div>`;
    document.body.appendChild(el);
    const go = () => {
      ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
      ctx.resume?.();
      // Prime speech synthesis inside the gesture (iOS needs this).
      try {
        const u = new SpeechSynthesisUtterance(' ');
        u.volume = 0;
        speechSynthesis.speak(u);
      } catch {}
      // Ask for fullscreen and keep the screen awake where supported.
      document.documentElement.requestFullscreen?.().catch(() => {});
      navigator.wakeLock?.request('screen').catch(() => {});
      el.remove();
      resolve();
    };
    el.addEventListener('pointerdown', go, { once: true });
  });
}

function pickVoice() {
  if (voice || !('speechSynthesis' in window)) return voice;
  const voices = speechSynthesis.getVoices();
  const prefer = [/Google UK English Female/i, /Samantha/i, /Karen/i, /Serena/i, /Zira/i, /en-GB/i, /en/i];
  for (const re of prefer) {
    voice = voices.find((v) => re.test(v.name) || re.test(v.lang));
    if (voice) break;
  }
  return voice;
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => { voice = null; pickVoice(); };

export function say(text) {
  if (!('speechSynthesis' in window) || !text) return;
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice();
  if (v) u.voice = v;
  u.rate = 0.92;
  u.pitch = 0.75;
  // A short chirp before every announcement, like a ship intercom.
  sfx('intercom');
  setTimeout(() => speechSynthesis.speak(u), 380);
}

// ---------------------------------------------------------------- synth

function tone(freq, start, dur, { type = 'sine', gain = 0.18, to = null, attack = 0.005 } = {}) {
  if (!ctx) return;
  const t0 = ctx.currentTime + start;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t0);
  o.stop(t0 + dur + 0.02);
}

/** The four signal-decode pad tones. */
export const PAD_TONES = [392, 523.25, 659.25, 783.99];

const SOUNDS = {
  intercom: () => { tone(1320, 0, 0.07); tone(1760, 0.08, 0.1); },
  chirp: () => { tone(1200, 0, 0.06, { type: 'square', gain: 0.06 }); tone(1800, 0.07, 0.08, { type: 'square', gain: 0.06 }); },
  tap: () => tone(900, 0, 0.04, { type: 'square', gain: 0.05 }),
  tick: () => tone(1500, 0, 0.05, { type: 'square', gain: 0.07 }),
  complete: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.08, 0.18, { type: 'triangle', gain: 0.16 })),
  error: () => { tone(220, 0, 0.18, { type: 'square', gain: 0.1 }); tone(165, 0.2, 0.3, { type: 'square', gain: 0.1 }); },
  chime: () => { tone(880, 0, 1.6, { gain: 0.12 }); tone(1320, 0.02, 1.4, { gain: 0.06 }); },
  launch: () => { tone(110, 0, 1.4, { type: 'sawtooth', gain: 0.07, to: 880 }); tone(220, 0.3, 1.1, { type: 'triangle', gain: 0.08, to: 1320 }); },
  resolve: () => [784, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.3, { type: 'triangle', gain: 0.14 })),
  alarm: () => { for (let i = 0; i < 6; i++) tone(i % 2 ? 587 : 880, i * 0.32, 0.3, { type: 'square', gain: 0.09 }); },
  klaxon: () => { for (let i = 0; i < 3; i++) tone(180, i * 0.55, 0.45, { type: 'sawtooth', gain: 0.1, to: 360 }); },
  meeting: () => [988, 784, 659].forEach((f, i) => tone(f, i * 0.5, 0.45, { type: 'triangle', gain: 0.18 })),
  victory: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, i * 0.16, i === 5 ? 1.2 : 0.2, { type: 'triangle', gain: 0.16 })),
  defeat: () => [440, 415, 392, 330].forEach((f, i) => tone(f, i * 0.4, 0.5, { type: 'sawtooth', gain: 0.07 })),
  pad0: () => tone(PAD_TONES[0], 0, 0.35, { type: 'triangle', gain: 0.2 }),
  pad1: () => tone(PAD_TONES[1], 0, 0.35, { type: 'triangle', gain: 0.2 }),
  pad2: () => tone(PAD_TONES[2], 0, 0.35, { type: 'triangle', gain: 0.2 }),
  pad3: () => tone(PAD_TONES[3], 0, 0.35, { type: 'triangle', gain: 0.2 }),
};

export function sfx(name) {
  SOUNDS[name]?.();
}

/** Handle audio.* commands from the server. */
export function handleAudio(cmd) {
  if (cmd.type === 'audio.say') say(cmd.text);
  else if (cmd.type === 'audio.sfx') sfx(cmd.name);
}
