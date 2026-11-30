// DOM overlays for interactions: the cold plunge, the supplement stack, and
// short "activity" cutscenes. Each returns a Promise with the result.

import { SUPPLEMENTS, SUPPLEMENT_BINS, SUPPLEMENT_WRONG, PLUNGE_LINES } from './content.js';

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function overlay(cls) {
  const el = document.createElement('div');
  el.className = 'overlay ' + cls;
  document.getElementById('overlays').append(el);
  requestAnimationFrame(() => el.classList.add('show'));
  return el;
}

function close(el) {
  el.classList.remove('show');
  setTimeout(() => el.remove(), 250);
}

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- short activity cutscene ----------

export function playActivity({ title, caption, note }) {
  return new Promise((resolve) => {
    const el = overlay('activity');
    el.innerHTML = `
      <div class="act-card">
        ${title ? `<div class="act-title">${esc(title)}</div>` : ''}
        <div class="act-caption">${esc(caption || '')}</div>
        ${note ? `<div class="act-note">“${esc(note)}”</div>` : ''}
        <div class="act-skip">E / click to continue</div>
      </div>`;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.removeEventListener('keydown', onKey, true);
      close(el);
      resolve({ ok: true });
    };
    const onKey = (e) => { if (['e', 'E', 'Enter', ' ', 'Escape'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); finish(); } };
    // Ignore the E press that opened this.
    setTimeout(() => {
      window.addEventListener('keydown', onKey, true);
      el.addEventListener('click', finish);
    }, 250);
    setTimeout(finish, 6000);
  });
}

// ---------- cold plunge ----------
// Breathe with the circle: hold SPACE (or the mouse) while it grows, let go
// while it shrinks. Panic rises if you're off rhythm. Last two minutes.

export function playPlunge({ hero }) {
  return new Promise((resolve) => {
    const el = overlay('plunge');
    el.innerHTML = `
      <div class="pl-frost"></div>
      <div class="pl-wrap">
        <div class="pl-head">
          <div class="pl-title">COLD PLUNGE</div>
          <div class="pl-temp">39°F</div>
        </div>
        <div class="pl-timer"><span class="pl-time">0:00</span><span class="pl-goal"> / 2:00</span></div>
        <div class="pl-circle-wrap"><div class="pl-circle"></div><div class="pl-cue">BREATHE IN</div></div>
        <div class="pl-bar"><div class="pl-fill"></div><span>PANIC</span></div>
        <div class="pl-line">${esc(pick(PLUNGE_LINES.start))}</div>
        <div class="pl-help">Hold <kbd>SPACE</kbd> (or the mouse) while the circle grows. Let go while it shrinks. <kbd>Esc</kbd> to get out.</div>
      </div>`;
    const circle = el.querySelector('.pl-circle');
    const cue = el.querySelector('.pl-cue');
    const fill = el.querySelector('.pl-fill');
    const timeEl = el.querySelector('.pl-time');
    const line = el.querySelector('.pl-line');
    const wrap = el.querySelector('.pl-wrap');

    const GOAL = 120;      // in-game seconds
    const SPEED = 3;       // in-game seconds per real second
    const CYCLE = 7;       // real seconds per breath
    let holding = false;
    let panic = 20;
    let simT = 0;
    let realT = 0;
    let nextEvent = 5;
    let last = performance.now();
    let running = true;
    const events = ['Toes: gone.', 'Is this what enlightenment feels like?', 'Someone just said "it\'s not that cold."', 'Brown fat activating...', `${hero} is thinking about the sauna.`, 'Do NOT look at the thermometer.'];

    const down = (e) => {
      if (e.type === 'keydown') {
        if (e.key === 'Escape') { e.preventDefault(); end(false, true); return; }
        if (e.key !== ' ') return;
        e.preventDefault();
      }
      holding = true;
    };
    const up = (e) => { if (e.type === 'keyup' && e.key !== ' ') return; holding = false; };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointerup', up);

    function end(success, quit = false) {
      if (!running) return;
      running = false;
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerup', up);
      const secs = Math.floor(simT);
      wrap.innerHTML = `
        <div class="pl-title">${success ? 'PLUNGE COMPLETE' : quit ? 'GOT OUT' : 'BAILED'}</div>
        <div class="pl-result">${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}</div>
        <div class="pl-line">${esc(success ? pick(PLUNGE_LINES.win) : pick(PLUNGE_LINES.bail))}</div>
        <div class="pl-help">E / click to continue</div>`;
      el.classList.add('done');
      const finish = (e) => {
        if (e?.type === 'keydown' && !['e', 'E', 'Enter', ' ', 'Escape'].includes(e.key)) return;
        e?.preventDefault?.();
        e?.stopPropagation?.();
        window.removeEventListener('keydown', finish, true);
        close(el);
        resolve({ ok: success, seconds: secs });
      };
      setTimeout(() => { window.addEventListener('keydown', finish, true); el.addEventListener('click', finish); }, 400);
    }

    function frame(now) {
      if (!running) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      realT += dt;
      simT += dt * SPEED;
      const phase = (realT % CYCLE) / CYCLE; // 0..1
      const inhale = phase < 0.5;
      const size = inhale ? phase * 2 : 2 - phase * 2; // 0..1..0
      circle.style.transform = `scale(${0.35 + size * 0.65})`;
      cue.textContent = inhale ? 'BREATHE IN' : 'BREATHE OUT';
      const inSync = inhale === holding;
      // A short grace period around each switch so it feels fair.
      const nearSwitch = Math.min(Math.abs(phase - 0.5), phase, 1 - phase) < 0.05;
      panic += dt * (nearSwitch ? 2 : inSync ? -11 : 26) + dt * 4;
      if (realT > nextEvent) {
        nextEvent = realT + 5 + Math.random() * 4;
        panic += 8;
        line.textContent = pick(events);
      }
      panic = Math.max(0, Math.min(100, panic));
      fill.style.width = panic + '%';
      fill.style.background = panic > 70 ? '#ff3d5a' : panic > 40 ? '#ffb02e' : '#3fe0d0';
      circle.classList.toggle('good', inSync);
      const shake = Math.max(0, panic - 35) / 65;
      wrap.style.transform = `translate(${(Math.random() - 0.5) * shake * 10}px, ${(Math.random() - 0.5) * shake * 10}px)`;
      const s = Math.floor(simT);
      timeEl.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (panic >= 100) return end(false);
      if (simT >= GOAL) return end(true);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
}

// ---------- supplement stack ----------
// Drag (or click, then click a bin) each bottle into the right part of the day.

export function playSupplements({ count = 9 } = {}) {
  return new Promise((resolve) => {
    const el = overlay('supps');
    const bottles = [...SUPPLEMENTS].sort(() => Math.random() - 0.5).slice(0, count);
    el.innerHTML = `
      <div class="sp-wrap">
        <div class="sp-head">
          <div class="sp-title">ORGANIZE THE STACK</div>
          <div class="sp-timer">0.0s</div>
        </div>
        <div class="sp-msg">Sort every bottle into the right part of the day. Wrong bin costs 5 seconds.</div>
        <div class="sp-bins">
          ${SUPPLEMENT_BINS.map((b) => `<div class="sp-bin" data-bin="${b.id}"><div class="sp-bin-label">${esc(b.label)}<small>${esc(b.hint)}</small></div><div class="sp-bin-items"></div></div>`).join('')}
        </div>
        <div class="sp-tray">
          ${bottles.map((b, i) => `<button class="sp-bottle" data-i="${i}" style="--c:${b.color}"><span class="cap"></span><span class="lbl">${esc(b.name)}</span></button>`).join('')}
        </div>
        <div class="sp-help">Drag bottles into bins, or click a bottle then a bin. <kbd>Esc</kbd> to give up.</div>
      </div>`;
    const timerEl = el.querySelector('.sp-timer');
    const msg = el.querySelector('.sp-msg');
    const tray = el.querySelector('.sp-tray');
    let penalty = 0;
    let selected = null;
    let left = bottles.length;
    let mistakes = 0;
    const start = performance.now();
    let running = true;
    const tick = () => {
      if (!running) return;
      timerEl.textContent = ((performance.now() - start) / 1000 + penalty).toFixed(1) + 's';
      requestAnimationFrame(tick);
    };
    tick();

    function tryDrop(btn, binEl) {
      if (!binEl) return;
      const b = bottles[Number(btn.dataset.i)];
      if (b.bin === binEl.dataset.bin) {
        btn.classList.remove('sel');
        btn.style.transform = '';
        binEl.querySelector('.sp-bin-items').append(btn);
        btn.disabled = true;
        binEl.classList.add('ok');
        setTimeout(() => binEl.classList.remove('ok'), 300);
        left--;
        msg.textContent = left ? `${left} to go.` : 'Stack organized.';
        if (!left) finish(true);
      } else {
        penalty += 5;
        mistakes++;
        msg.textContent = pick(SUPPLEMENT_WRONG) + ' +5s';
        binEl.classList.add('bad');
        btn.classList.add('shake');
        setTimeout(() => { binEl.classList.remove('bad'); btn.classList.remove('shake'); }, 400);
      }
      selected = null;
    }

    let dragging = null;
    tray.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('.sp-bottle');
      if (!btn || btn.disabled) return;
      e.preventDefault();
      dragging = { btn, sx: e.clientX, sy: e.clientY, moved: false };
      btn.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - dragging.sx, dy = e.clientY - dragging.sy;
      if (Math.hypot(dx, dy) > 5) dragging.moved = true;
      if (dragging.moved) {
        dragging.btn.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx * 0.05}deg)`;
        dragging.btn.classList.add('drag');
      }
    });
    el.addEventListener('pointerup', (e) => {
      if (dragging) {
        const { btn, moved } = dragging;
        dragging = null;
        btn.classList.remove('drag');
        if (moved) {
          btn.style.visibility = 'hidden';
          const under = document.elementFromPoint(e.clientX, e.clientY);
          btn.style.visibility = '';
          btn.style.transform = '';
          tryDrop(btn, under?.closest('.sp-bin'));
        } else {
          el.querySelectorAll('.sp-bottle.sel').forEach((b) => b.classList.remove('sel'));
          selected = btn;
          btn.classList.add('sel');
        }
        return;
      }
      const bin = e.target.closest('.sp-bin');
      if (bin && selected) tryDrop(selected, bin);
    });

    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
    window.addEventListener('keydown', onKey, true);

    function finish(ok) {
      if (!running) return;
      running = false;
      window.removeEventListener('keydown', onKey, true);
      const time = (performance.now() - start) / 1000 + penalty;
      setTimeout(() => {
        el.querySelector('.sp-wrap').innerHTML = `
          <div class="sp-title">${ok ? 'STACK ORGANIZED' : 'STACK ABANDONED'}</div>
          <div class="pl-result">${time.toFixed(1)}s</div>
          <div class="sp-msg">${ok ? (mistakes ? `${mistakes} wrong bin${mistakes > 1 ? 's' : ''}. The group chat will hear about this.` : 'Flawless. Not one wrong bin.') : 'The bottles win today.'}</div>
          <div class="sp-help">E / click to continue</div>`;
        const done = (e) => {
          if (e?.type === 'keydown' && !['e', 'E', 'Enter', ' ', 'Escape'].includes(e.key)) return;
          e?.preventDefault?.();
          e?.stopPropagation?.();
          window.removeEventListener('keydown', done, true);
          close(el);
          resolve({ ok, time, mistakes });
        };
        setTimeout(() => { window.addEventListener('keydown', done, true); el.addEventListener('click', done); }, 400);
      }, ok ? 500 : 0);
    }
  });
}
