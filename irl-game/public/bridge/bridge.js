// Bridge TV: the ship at a glance. No interaction except the emergency
// button (click it, or press Space/Enter, so a USB arcade button that types a
// key works too).

import { connect, send, now, fmt, esc } from '/static/shared/client.js';
import { unlockScreen, handleAudio, sfx } from '/static/shared/audio.js';

const ID = new URLSearchParams(location.search).get('device') || 'bridge';
const $ = (s) => document.querySelector(s);
let view = null;
let lastFullKey = '';

const MILESTONES = [
  [0, 'Systems cold'],
  [25, 'Main engine start'],
  [50, 'Orbit raise'],
  [75, 'Trans-home injection'],
  [100, 'Engines online'],
];
const COLORS = { gold: 'var(--gold)', blue: 'var(--blue)', red: 'var(--red)', amber: 'var(--amber)', green: 'var(--green)', violet: 'var(--violet)' };

// ---------------------------------------------------------------- ship map

function drawMap(v) {
  const svg = $('#map');
  const cx = 800, cy = 380, rx = 560, ry = 250;
  const n = v.sections.length;
  const nodes = v.sections
    .map((s, i) => {
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      const x = cx + rx * Math.cos(a);
      const y = cy + ry * Math.sin(a);
      // leader line runs outward and ends in a short rule under the label
      const right = Math.cos(a) >= -0.05;
      const lx = x + (right ? 46 : -46);
      const ly = y + (Math.sin(a) < -0.3 ? -34 : Math.sin(a) > 0.3 ? 34 : 0);
      const rule = right ? `${lx},${ly} ${lx + 190},${ly}` : `${lx},${ly} ${lx - 190},${ly}`;
      const tx = right ? lx + 4 : lx - 4;
      const anchor = right ? 'start' : 'end';
      const col = COLORS[s.color] ?? 'var(--fg)';
      return `<g class="node ${s.status}">
        <circle class="halo" cx="${x}" cy="${y}" r="40" fill="none" stroke="var(--amber)" stroke-width="2" stroke-dasharray="2 7" stroke-linecap="round"/>
        <circle class="ring" cx="${x}" cy="${y}" r="20" fill="#000" stroke="${col}" stroke-width="2"/>
        <circle class="core" cx="${x}" cy="${y}" r="6" fill="${col}"/>
        <polyline points="${x + (right ? 22 : -22)},${y} ${lx},${ly}" fill="none" stroke="var(--dim)" stroke-dasharray="1 5" stroke-linecap="round" stroke-width="1.5"/>
        <polyline points="${rule}" fill="none" stroke="var(--line)" stroke-width="1"/>
        <text class="name" x="${tx}" y="${ly - 10}" text-anchor="${anchor}">${esc(s.section)}</text>
        <text class="room" x="${tx}" y="${ly + 24}" text-anchor="${anchor}">${esc(s.room)} · <tspan class="count">${s.done}/${s.quota}</tspan></text>
      </g>`;
    })
    .join('');
  svg.innerHTML = `
    <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="none" stroke="var(--faint)" stroke-width="1.5" stroke-dasharray="1 7" stroke-linecap="round"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.36}" ry="${ry * 0.36}" fill="none" stroke="var(--faint)" stroke-width="1" stroke-dasharray="1 5" stroke-linecap="round"/>
    <ellipse cx="${cx}" cy="${cy}" rx="${rx * 0.2}" ry="${ry * 0.2}" fill="none" stroke="var(--line)" stroke-width="1"/>
    <circle cx="${cx}" cy="${cy}" r="9" fill="var(--gold)"/>
    <text class="name" x="${cx}" y="${cy + 86}" text-anchor="middle" style="fill:var(--gold)">Bridge</text>
    ${nodes}`;
}

// ---------------------------------------------------------------- panels

function render(v) {
  $('#title').textContent = v.title;
  const pct = v.progress.total ? Math.floor((v.progress.done / v.progress.total) * 100) : 0;
  $('.track .fill').style.width = pct + '%';
  $('#ppct').textContent = pct + '%';
  $('#pname').textContent = MILESTONES.filter(([at]) => pct >= at).at(-1)[1];
  $('#pdesc').textContent = `${v.progress.done} of ${v.progress.total} repairs logged`;
  drawMap(v);

  const alarm = $('#alarm');
  if (v.sabotage && v.phase === 'shift') {
    const s = v.sabotage;
    const where = s.targetSection
      ? `${esc(s.targetSection)} is sealed.`
      : s.repair.length > 1
        ? `Hold the stabilisers at ${s.repairSections.map((r) => esc(r.section)).join(' and ')} together.`
        : `Repair at ${esc(s.repairSections[0]?.section ?? '')}.`;
    alarm.hidden = false;
    alarm.style.borderColor = s.critical ? 'var(--amber)' : 'var(--red)';
    alarm.innerHTML = `<div><div class="label">${s.critical ? 'Warning · ' : ''}${esc(s.name)}</div><div class="desc">${where}</div></div>
      <div class="mono" data-deadline="${s.deadline}"></div>`;
  } else {
    alarm.hidden = true;
  }
  renderFull(v);
}

function ring(fracLeft, color) {
  const r = 46, c = 2 * Math.PI * r;
  return `<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="${r}" fill="none" stroke="var(--faint)" stroke-width="0.6"/>
    <circle class="dep" cx="50" cy="50" r="${r}" fill="none" stroke="${color}" stroke-width="1.4" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - fracLeft)}"/></svg>`;
}

function renderFull(v) {
  const full = $('#full');
  let html = null;
  if (v.phase === 'lobby') {
    html = `<div class="kicker">Mission briefing</div><div class="big">${esc(v.title)}</div>
      <div class="desc">The ship is failing. Get her home. Some of you are not who you say you are.</div>
      <div class="brief">
        <div class="tag"><div class="label">Repair</div><div class="desc">Work the stations on your task card. Every repair moves the ship closer to home.</div></div>
        <div class="tag"><div class="label">Survive</div><div class="desc">Tagged crew sit down and stay silent. Found a body? Raise the alarm on the bridge.</div></div>
        <div class="tag"><div class="label">Expose</div><div class="desc">Infiltrators fake their tasks and botch them on purpose. Watch who is there when things break.</div></div>
      </div>`;
  } else if (v.phase === 'meeting' && v.meeting) {
    const m = v.meeting;
    const steps = ['discussion', 'voting', 'tally']
      .map((s) => `<span class="${m.stage === s ? 'on' : ''}">${s === 'tally' ? 'Result' : s}</span>`)
      .join('');
    const total = (m.stage === 'discussion' ? v.timers?.discussion : v.timers?.voting) ?? 60;
    const centre = m.deadline
      ? `<div class="ringwrap" data-ring="${m.deadline}" data-total="${total}">${ring(1, 'var(--fg)')}<div class="mono" data-deadline="${m.deadline}"></div></div>`
      : `<div class="desc">Show of hands. The GM records the result.</div>`;
    html = `<div class="kicker">Meeting ${v.meetings}</div><div class="big">Emergency assembly</div>${centre}<div class="steps">${steps}</div>`;
  } else if (v.phase === 'ended') {
    const crew = v.winner === 'crew';
    const title = v.winner ? (crew ? 'Crew victory' : 'Infiltrators win') : 'Mission aborted';
    html = `<div class="kicker">${esc(v.reason ?? '')}</div><div class="big" style="color:${crew ? 'var(--green)' : v.winner ? 'var(--red)' : 'var(--fg)'}">${title}</div>
      <div class="desc">${v.progress.done} of ${v.progress.total} repairs · ${v.meetings} meeting${v.meetings === 1 ? '' : 's'} · <span class="mono">${fmt((v.endedAt ?? now()) - (v.started ?? now()))}</span></div>`;
  } else if (v.paused) {
    html = `<div class="kicker">Hold</div><div class="big">Systems paused</div>`;
  }
  const key = html === null ? '' : JSON.stringify([v.phase, v.paused, v.meeting, v.winner, v.meetings]);
  if (key === lastFullKey) return;
  lastFullKey = key;
  full.hidden = html === null;
  full.innerHTML = html ?? '';
}

// ---------------------------------------------------------------- clocks

let lastBeep = null;
setInterval(() => {
  if (!view) return;
  document.querySelectorAll('[data-deadline]').forEach((el) => (el.textContent = fmt(Number(el.dataset.deadline) - now())));
  document.querySelectorAll('[data-ring]').forEach((el) => {
    const left = Math.max(0, Number(el.dataset.ring) - now()) / (Number(el.dataset.total) * 1000);
    const dep = el.querySelector('.dep');
    const c = Number(dep.getAttribute('stroke-dasharray'));
    dep.setAttribute('stroke-dashoffset', c * (1 - Math.min(1, left)));
  });
  const running = view.started && view.phase !== 'lobby' && view.phase !== 'ended' && !view.paused;
  if (running) $('#mclock').textContent = fmt(now() - view.started);
  if (view.sabotage?.critical && view.phase === 'shift' && !view.paused) {
    const left = Math.ceil((view.sabotage.deadline - now()) / 1000);
    if (left <= 10 && left > 0 && left !== lastBeep) sfx('tick');
    lastBeep = left;
  }
}, 200);

// ---------------------------------------------------------------- boot

const emergency = () => {
  if (view?.phase === 'shift') send(ID, 'button.pressed');
};
$('#emergency').addEventListener('click', emergency);
addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'Enter') emergency();
});

await unlockScreen({ title: 'Activate bridge', desc: 'Tap once to bring the bridge display and ship audio online' });

connect(ID, {
  onView(v) {
    view = v;
    render(v);
  },
  onCommand: handleAudio,
});
