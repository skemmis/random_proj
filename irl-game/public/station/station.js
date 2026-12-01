// Generic station client. Knows nothing about which room it is until the
// server's view arrives; loads minigames by name.

import { connect, send, now, fmt, esc } from '/static/shared/client.js';
import { unlockScreen, handleAudio, sfx } from '/static/shared/audio.js';

const id = location.pathname.split('/').filter(Boolean)[1];
const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const overlay = $('#overlay');

const GAMES = {
  routing: () => import('/static/station/games/routing.js'),
  decode: () => import('/static/station/games/decode.js'),
  scan: () => import('/static/station/games/scan.js'),
};

let view = null;
let running = null; // { app, stop() }
let flashUntil = 0;
let holdDown = false;

// ---------------------------------------------------------------- idle screen

function orbitSvg() {
  return `<svg class="orbit" viewBox="0 0 200 200" fill="none" stroke="currentColor">
    <circle cx="100" cy="100" r="92" stroke="var(--faint)" stroke-dasharray="1 5" stroke-linecap="round" stroke-width="1.5"/>
    <g class="spin2"><ellipse cx="100" cy="100" rx="78" ry="30" stroke="var(--faint)" stroke-width="1" stroke-dasharray="2 4"/></g>
    <circle cx="100" cy="100" r="60" stroke="var(--line)" stroke-width="1"/>
    <g class="spin"><circle cx="100" cy="40" r="5" fill="var(--accent)" stroke="none"/></g>
    <circle cx="100" cy="100" r="14" stroke="var(--accent)" stroke-width="1.5"/>
    <line x1="100" y1="100" x2="176" y2="150" stroke="var(--dim)" stroke-dasharray="1 4" stroke-linecap="round"/>
    <line x1="176" y1="150" x2="196" y2="150" stroke="var(--line)"/>
  </svg>`;
}

function renderIdle() {
  if (!view) return;
  const tasks = view.tasks
    .map(
      (t) => `<button class="pill task ${t.done >= t.quota ? 'full' : ''}" data-app="${t.app}">
        <span>${esc(t.label)}</span><span class="count">${t.done}/${t.quota}</span></button>`,
    )
    .join('');
  stage.innerHTML = `<div class="idle">${orbitSvg()}
    <div class="tasks"><div class="head label">Station tasks</div>${tasks}</div></div>`;
  stage.querySelectorAll('.task').forEach((b) => b.addEventListener('click', () => launch(b.dataset.app)));
}

// ---------------------------------------------------------------- minigames

async function launch(app) {
  if (!canWork()) return;
  sfx('tap');
  const mod = await GAMES[app]?.();
  if (!mod) return;
  stopGame();
  stage.innerHTML = '';
  const task = view.tasks.find((t) => t.app === app);
  const frame = document.createElement('div');
  frame.className = 'game';
  stage.appendChild(frame);
  const abort = document.createElement('button');
  abort.className = 'pill abort';
  abort.textContent = 'Leave';
  abort.onclick = () => { stopGame(); renderIdle(); };
  stage.appendChild(abort);

  const stop = mod.start(frame, {
    task,
    sfx,
    complete: () => finish(app, true, false),
    // botch=true only for the secret botch move; the screen looks the same either way.
    fail: (botch) => finish(app, false, botch),
    scanned: (code) => send(id, 'qr.scanned', { code }),
  });
  running = { app, stop };
}

function stopGame() {
  running?.stop?.();
  running = null;
}

function finish(app, ok, botch) {
  stopGame();
  if (ok) {
    if (app !== 'scan') send(id, 'task.completed', { task: app });
    sfx('complete');
  } else {
    send(id, 'task.failed', { task: app, botch: !!botch });
    sfx('error');
  }
  flashUntil = Date.now() + 2200;
  stage.innerHTML = ok
    ? `<div class="result ok"><div class="label">Task logged</div><div class="desc">Systems nominal. Thank you, crew member.</div></div>`
    : `<div class="result fail"><div class="label">Calibration failed</div><div class="desc">Sequence rejected. Retry when ready.</div></div>`;
  setTimeout(() => {
    if (running) return;
    if (!ok && canWork()) launch(app); // straight back in, like the genre
    else renderIdle();
  }, 2200);
}

const canWork = () => view && view.phase === 'shift' && !view.paused && !view.sealed && !(view.sabotage && view.repairHere);

// ---------------------------------------------------------------- overlays

function renderOverlay() {
  const v = view;
  overlay.className = '';
  let html = null;
  if (!v) return;
  if (v.phase === 'lobby') {
    html = `<div class="big">${esc(v.section)}</div><div class="desc">Station online. Awaiting mission launch from the bridge.</div>`;
  } else if (v.phase === 'ended') {
    const crew = v.winner === 'crew';
    html = `<div class="big" style="color:${crew ? 'var(--green)' : 'var(--red)'}">${v.winner ? (crew ? 'Crew victory' : 'Ship lost') : 'Mission over'}</div>
      <div class="desc">${esc(v.reason ?? '')}. Return to the bridge.</div>`;
  } else if (v.paused) {
    html = `<div class="big">Systems paused</div><div class="desc">Stand by.</div>`;
  } else if (v.phase === 'meeting') {
    overlay.className = 'meeting';
    html = `<div class="big">Emergency assembly</div><div class="desc">All crew report to the bridge.</div>`;
  } else if (v.sealed) {
    overlay.className = 'sealed';
    html = `<div class="big">Sealed</div><div class="desc">Door seal engaged. This station is locked.</div><div class="clock" data-deadline="${v.sabotage.deadline}"></div>`;
  } else if (v.sabotage && v.repairHere) {
    overlay.className = 'alarm';
    const partners = v.sabotage.repairSections
      .map((p) => `<span><span class="lamp ${v.sabotage.holding.includes(p.id) ? 'on' : 'warn'}"></span> ${esc(p.section)}</span>`)
      .join('');
    const together = v.sabotage.repair.length > 1 ? 'Hold with the crew at the other station, at the same time.' : `Hold for ${v.sabotage.holdSeconds} seconds.`;
    html = `<div class="big">${esc(v.sabotage.name)}</div><div class="clock" data-deadline="${v.sabotage.deadline}"></div>
      <button class="hold ${holdDown ? 'down' : ''}" id="hold">Hold</button>
      <div class="desc">${together}</div><div class="partners">${partners}</div>`;
  }

  if (html === null) {
    overlay.hidden = true;
    overlay.innerHTML = '';
    return;
  }
  stopGame();
  // Don't rebuild the hold button under a finger; just update partner lamps.
  if (overlay.querySelector('#hold') && v.sabotage && v.repairHere && !overlay.hidden) {
    overlay.querySelector('.partners').innerHTML = html.match(/<div class="partners">([\s\S]*)<\/div>$/)[1];
    return;
  }
  overlay.hidden = false;
  overlay.innerHTML = html;
  const hold = overlay.querySelector('#hold');
  if (hold) {
    const down = (e) => {
      e.preventDefault();
      if (holdDown) return;
      holdDown = true;
      hold.classList.add('down');
      hold.setPointerCapture?.(e.pointerId);
      send(id, 'repair.hold', { down: true });
    };
    const up = () => {
      if (!holdDown) return;
      holdDown = false;
      hold.classList.remove('down');
      send(id, 'repair.hold', { down: false });
    };
    hold.addEventListener('pointerdown', down);
    hold.addEventListener('pointerup', up);
    hold.addEventListener('pointercancel', up);
    hold.addEventListener('lostpointercapture', up);
  } else if (holdDown) {
    holdDown = false;
  }
}

function renderStatus() {
  const v = view;
  if (!v) return;
  const pct = v.progress.total ? Math.round((v.progress.done / v.progress.total) * 100) : 0;
  const alarm = v.sabotage && !v.sealed && !v.repairHere ? `<div style="color:var(--amber);animation:pulse 1s infinite">${esc(v.sabotage.name)} · <span class="mono" data-deadline="${v.sabotage.deadline}"></span></div>` : '';
  $('#status').innerHTML = `<div>Ship repairs <span class="mono">${pct}%</span></div>${alarm}`;
}

// countdowns tick locally against the server-corrected clock
let lastSecond = null;
setInterval(() => {
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    el.textContent = fmt(Number(el.dataset.deadline) - now());
  });
  if (view?.sabotage?.critical && view.phase === 'shift' && !view.paused) {
    const left = Math.ceil((view.sabotage.deadline - now()) / 1000);
    if (left <= 10 && left > 0 && left !== lastSecond && (view.repairHere || left <= 5)) sfx('tick');
    lastSecond = left;
  }
}, 200);

// ---------------------------------------------------------------- boot

await unlockScreen({ title: 'Activate station', desc: 'Tap once to bring this station online' });

connect(id, {
  onView(v) {
    const first = !view;
    view = v;
    document.body.dataset.color = v.color;
    document.title = `${v.section} · station`;
    $('#section').textContent = v.section;
    $('#where').textContent = `${v.room}${v.description ? ' · ' + v.description : ''}`;
    renderStatus();
    renderOverlay();
    if (first || (!running && Date.now() > flashUntil)) renderIdle();
  },
  onCommand: handleAudio,
});
