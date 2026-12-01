// GM panel: run the game, override anything, see every device.

import { connect, send, now, fmt, esc } from '/static/shared/client.js';

const app = document.getElementById('app');
let view = null;
let armed = null; // two-step confirm for destructive buttons (no browser dialogs)

app.innerHTML = `
  <header id="top"></header>
  <section><h2>Game</h2><div id="game"></div>
    <div id="setup" class="row" hidden>
      <span class="muted">Crew</span><input type="number" id="crew" min="1" max="12">
      <span class="muted">Infiltrators</span><input type="number" id="inf" min="1" max="3">
      <button class="pill" id="saveSetup">Set</button>
    </div>
  </section>
  <section><h2>Meeting</h2><div id="meeting"></div></section>
  <section><h2>Sabotage</h2><div id="sabotage"></div></section>
  <section><h2>Headcount</h2><div id="heads"></div></section>
  <section style="grid-column:1/-1"><h2>Stations</h2><div id="stations"></div></section>
  <section><h2>Announce</h2>
    <form id="announce" class="row"><input id="say" placeholder="Ship-wide announcement" style="flex:1;min-width:200px"><button class="pill">Say</button></form>
    <div class="row"><button class="pill" data-ev="gm.announce" data-p='{"text":"Shift change. Swap stations."}'>Shift change</button>
    <button class="pill" data-ev="gm.announce" data-p='{"text":"Two minutes remaining on mission clock."}'>Two minutes</button></div>
  </section>
  <section><h2>Devices</h2><div id="devices"></div></section>
  <section style="grid-column:1/-1"><h2>Event log</h2><div id="log" class="log"></div></section>`;

const $ = (s) => app.querySelector(s);

app.addEventListener('click', (e) => {
  const b = e.target.closest('[data-ev]');
  if (!b) return;
  if (b.dataset.confirm && armed !== b.dataset.confirm) {
    armed = b.dataset.confirm;
    b.textContent = 'Confirm ' + b.textContent.toLowerCase();
    setTimeout(() => { if (armed === b.dataset.confirm) { armed = null; render(); } }, 3000);
    return;
  }
  armed = null;
  const payload = b.dataset.p ? JSON.parse(b.dataset.p) : {};
  if (b.dataset.target) payload.target = $(b.dataset.target).value;
  send('gm', b.dataset.ev, payload);
});
$('#announce').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('#say').value.trim();
  if (text) send('gm', 'gm.announce', { text });
  $('#say').value = '';
});
$('#saveSetup').addEventListener('click', () => send('gm', 'gm.setup', { crew: Number($('#crew').value), infiltrators: Number($('#inf').value) }));

const btn = (label, ev, p = null, cls = '', extra = '') =>
  `<button class="pill ${cls}" data-ev="${ev}" ${p ? `data-p='${JSON.stringify(p)}'` : ''} ${extra}>${label}</button>`;

function render() {
  const v = view;
  if (!v) return;
  const pct = v.progress.total ? Math.floor((v.progress.done / v.progress.total) * 100) : 0;
  const clock = v.started ? fmt((v.endedAt ?? now()) - v.started) : '00:00';
  $('#top').innerHTML = `<h1>${esc(v.title).toUpperCase()} · GM</h1>
    <span class="stat">Phase <b>${v.phase}${v.paused ? ' (paused)' : ''}</b></span>
    <span class="stat">Clock <b id="clock">${clock}</b></span>
    <span class="stat">Repairs <b>${v.progress.done}/${v.progress.total} (${pct}%)</b></span>
    <span class="stat">Botch ready <b id="botch">–</b></span>
    <span class="stat"><a href="/" target="_blank">all device links</a></span>`;

  // game controls
  const g = [];
  if (v.phase === 'lobby') g.push(btn('Start mission', 'gm.start', null, 'go'));
  if ((v.phase === 'shift' || v.phase === 'meeting') && !v.paused) g.push(btn('Pause', 'gm.pause'));
  if (v.paused) g.push(btn('Resume', 'gm.resume', null, 'go'));
  if (v.phase !== 'ended' && v.phase !== 'lobby') g.push(btn('End mission', 'gm.end', null, 'danger', 'data-confirm="end"'));
  g.push(btn(v.phase === 'ended' ? 'New game' : 'Reset', 'gm.reset', null, v.phase === 'ended' ? 'go' : 'danger', 'data-confirm="reset"'));
  $('#game').innerHTML = `<div class="row">${g.join('')}</div>${v.phase === 'ended' ? `<p class="muted">${esc(v.winner ?? 'no winner')} · ${esc(v.reason ?? '')}</p>` : ''}`;
  $('#setup').hidden = v.phase !== 'lobby';
  if (v.phase === 'lobby' && document.activeElement?.type !== 'number') {
    $('#crew').value = v.crewAlive;
    $('#inf').value = v.infiltratorsAlive;
  }

  // meeting
  if (v.phase === 'meeting') {
    const m = v.meeting;
    $('#meeting').innerHTML = `<p class="muted">Stage <b style="color:var(--fg)">${m.stage}</b>${m.deadline ? ` · <span class="mono" data-deadline="${m.deadline}"></span>` : ''} · called by ${esc(m.calledBy)}</p>
      <div class="row">${m.stage === 'discussion' ? btn('Skip to vote', 'gm.skipDiscussion') : ''}</div>
      <p class="muted">Record the vote:</p>
      <div class="row">${btn('Infiltrator ejected', 'gm.vote', { result: 'infiltrator' }, 'go')}${btn('Crew ejected', 'gm.vote', { result: 'crew' }, 'warn')}${btn('No one', 'gm.vote', { result: 'skip' })}</div>`;
  } else {
    $('#meeting').innerHTML = `<div class="row">${v.phase === 'shift' ? btn('Call meeting', 'gm.meeting', null, 'warn') : '<span class="muted">No meeting.</span>'}</div>`;
  }

  // sabotage
  const sab = v.sabotage;
  const lockTargets = v.sections.map((s) => `<option value="${s.id}">${esc(s.section)}</option>`).join('');
  const triggers = v.sabotageDefs
    .map((d) => (d.id.includes('lock') || !d.critical
      ? `<span class="row" style="margin:0">${btn(esc(d.name), 'gm.sabotage', { sabotage: d.id }, 'warn', 'data-target="#locktarget"')}<select id="locktarget">${lockTargets}</select></span>`
      : btn(esc(d.name), 'gm.sabotage', { sabotage: d.id }, 'warn')))
    .join('');
  const botches = v.botches.slice(-6).reverse()
    .map((b) => `<div>${new Date(b.t).toLocaleTimeString()} · ${esc(v.sections.find((s) => s.id === b.station)?.section ?? b.station)} · ${b.honoured ? 'triggered' : 'ignored (cooldown)'}</div>`)
    .join('');
  $('#sabotage').innerHTML = sab
    ? `<p><b style="color:var(--amber)">${esc(sab.name)}</b> · <span class="mono" data-deadline="${sab.deadline}"></span>
         ${sab.repair.length ? ` · holding ${sab.holding.length}/${sab.repair.length}` : ''}</p>
       <p class="secret">Source: ${esc(v.sabotageSource === 'gm' ? 'GM' : (v.sections.find((s) => s.id === v.sabotageSource)?.section ?? v.sabotageSource))} (keep this to yourself)</p>
       <div class="row">${btn('Clear sabotage', 'gm.clear', null, 'go')}</div>`
    : `<div class="row">${v.phase === 'shift' ? triggers : '<span class="muted">Only during a shift.</span>'}</div>`;
  if (botches) $('#sabotage').innerHTML += `<p class="muted" style="margin-bottom:4px">Recent botches</p><div class="log">${botches}</div>`;

  // headcount
  $('#heads').innerHTML = `
    <div class="counter">Crew alive ${btn('−', 'gm.adjust', { crew: -1 })}<b>${v.crewAlive}</b>${btn('+', 'gm.adjust', { crew: 1 })}</div>
    <div class="counter" style="margin-top:8px">Infiltrators ${btn('−', 'gm.adjust', { infiltrators: -1 })}<b>${v.infiltratorsAlive}</b>${btn('+', 'gm.adjust', { infiltrators: 1 })}</div>
    <p class="muted">When a body is found, take one off crew. Ghosts keep doing tasks.</p>`;

  // stations
  const devs = Object.fromEntries((v.platform?.devices ?? []).map((d) => [d.id, d]));
  $('#stations').innerHTML = `<table>${v.sections
    .map((s) => {
      const d = devs[s.id];
      const tasks = s.tasks.map((t) => `${btn(`${esc(t.label)} ${t.done}/${t.quota}`, 'gm.complete', { station: s.id, task: t.app }, '', 'title="Mark one complete"')}`).join(' ');
      return `<tr><td><span class="lamp ${d?.connected ? 'on' : 'off'}"></span></td>
        <td><div class="st">${esc(s.section)}</div><div class="room">${esc(s.room)} · <a href="/station/${s.id}" target="_blank">open</a></div></td>
        <td class="n">${s.status}</td><td>${tasks}</td></tr>`;
    })
    .join('')}</table>`;

  $('#devices').innerHTML = (v.platform?.devices ?? [])
    .map((d) => `<div class="row" style="margin:2px 0"><span class="lamp ${d.connected ? 'on' : 'off'}"></span> <span>${esc(d.label ?? d.id)}</span> <span class="muted">${esc(d.room ?? '')} · ${d.kind}</span></div>`)
    .join('');

  $('#log').innerHTML = (v.platform?.events ?? [])
    .slice()
    .reverse()
    .map((e) => {
      const { type, device, t, player, ...rest } = e;
      const extra = Object.keys(rest).length ? ' ' + esc(JSON.stringify(rest)) : '';
      return `<div class="${e.botch ? 'bot' : ''}">${new Date(t).toLocaleTimeString()} <span class="ty">${esc(type)}</span> ${esc(device)}${extra}</div>`;
    })
    .join('');
}

setInterval(() => {
  if (!view) return;
  document.querySelectorAll('[data-deadline]').forEach((el) => (el.textContent = fmt(Number(el.dataset.deadline) - now())));
  const c = document.getElementById('clock');
  if (c && view.started && !view.paused && view.phase !== 'ended') c.textContent = fmt(now() - view.started);
  const b = document.getElementById('botch');
  if (b) b.textContent = view.phase !== 'shift' ? '–' : view.sabotage ? 'busy' : now() >= view.botchReadyAt ? 'yes' : fmt(view.botchReadyAt - now());
}, 250);

connect('gm', {
  onView(v) {
    view = v;
    if (!armed) render();
  },
});
