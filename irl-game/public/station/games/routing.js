// POWER ROUTING: drag each cable to the terminal of the same colour.
//
// Secret botch move (printed on the Infiltrator's role card):
//   connect the RED cable to the BLUE terminal as your FIRST connection.
// Any other wrong connection is an honest mistake. Both show the same
// "calibration failed" screen; only the botch tells the server.

const COLORS = [
  { id: 'red', css: 'var(--red)' },
  { id: 'blue', css: 'var(--blue)' },
  { id: 'gold', css: 'var(--gold)' },
  { id: 'green', css: 'var(--green)' },
];

const shuffle = (a) => {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
};

export function start(root, { complete, fail, sfx }) {
  const left = shuffle(COLORS);
  const right = shuffle(COLORS);
  const W = 800, H = 460, X0 = 120, X1 = 680;
  const y = (i) => 70 + i * 107;
  const made = []; // connections so far, in order
  let drag = null;
  let done = false;

  root.innerHTML = `
    <div class="title label">Power routing</div>
    <svg viewBox="0 0 ${W} ${H}" style="width:min(92vw, 900px);max-height:62vh;touch-action:none" fill="none">
      <g id="fixed"></g><g id="wires"></g><line id="live" stroke-width="10" stroke-linecap="round" visibility="hidden"/>
    </svg>
    <div class="hint">Drag each cable to the terminal of the same colour.</div>`;
  const svg = root.querySelector('svg');
  const fixed = svg.querySelector('#fixed');
  const wires = svg.querySelector('#wires');
  const live = svg.querySelector('#live');

  fixed.innerHTML =
    `<line x1="${X0 - 70}" y1="20" x2="${X0 - 70}" y2="${H - 20}" stroke="var(--faint)" stroke-dasharray="1 6" stroke-linecap="round"/>
     <line x1="${X1 + 70}" y1="20" x2="${X1 + 70}" y2="${H - 20}" stroke="var(--faint)" stroke-dasharray="1 6" stroke-linecap="round"/>` +
    left
      .map(
        (c, i) => `<g data-side="L" data-color="${c.id}" style="cursor:grab">
          <rect x="${X0 - 70}" y="${y(i) - 16}" width="70" height="32" rx="16" fill="${c.css}"/>
          <circle cx="${X0}" cy="${y(i)}" r="22" stroke="${c.css}" stroke-width="2" fill="#000"/>
          <circle cx="${X0}" cy="${y(i)}" r="8" fill="${c.css}"/></g>`,
      )
      .join('') +
    right
      .map(
        (c, i) => `<g data-side="R" data-color="${c.id}">
          <rect x="${X1}" y="${y(i) - 16}" width="70" height="32" rx="16" fill="none" stroke="${c.css}" stroke-width="2"/>
          <circle cx="${X1}" cy="${y(i)}" r="22" stroke="${c.css}" stroke-width="2" stroke-dasharray="3 4" fill="#000"/></g>`,
      )
      .join('');

  const pt = (e) => {
    const r = svg.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const nearest = (p, side) => {
    const list = side === 'L' ? left : right;
    const x = side === 'L' ? X0 : X1;
    let best = null, bestD = 60;
    list.forEach((c, i) => {
      const d = Math.hypot(p.x - x, p.y - y(i));
      if (d < bestD) { bestD = d; best = { c, i }; }
    });
    return best;
  };

  const onDown = (e) => {
    if (done) return;
    const hit = nearest(pt(e), 'L');
    if (!hit || made.some((m) => m.from === hit.c.id)) return;
    drag = hit;
    svg.setPointerCapture(e.pointerId);
    live.setAttribute('stroke', hit.c.css);
    live.setAttribute('x1', X0); live.setAttribute('y1', y(hit.i));
    live.setAttribute('x2', X0); live.setAttribute('y2', y(hit.i));
    live.setAttribute('visibility', 'visible');
    sfx('tap');
  };
  const onMove = (e) => {
    if (!drag) return;
    const p = pt(e);
    live.setAttribute('x2', p.x);
    live.setAttribute('y2', p.y);
  };
  const onUp = (e) => {
    if (!drag) return;
    live.setAttribute('visibility', 'hidden');
    const from = drag;
    drag = null;
    const to = nearest(pt(e), 'R');
    if (!to || made.some((m) => m.to === to.c.id)) return;
    const first = made.length === 0;
    made.push({ from: from.c.id, to: to.c.id });
    wires.insertAdjacentHTML(
      'beforeend',
      `<path d="M${X0} ${y(from.i)} C ${(X0 + X1) / 2} ${y(from.i)}, ${(X0 + X1) / 2} ${y(to.i)}, ${X1} ${y(to.i)}" stroke="${from.c.css}" stroke-width="10" stroke-linecap="round"/>`,
    );
    if (from.c.id !== to.c.id) {
      done = true;
      const botch = first && from.c.id === 'red' && to.c.id === 'blue';
      setTimeout(() => fail(botch), 350);
      return;
    }
    sfx('chirp');
    if (made.length === COLORS.length) {
      done = true;
      setTimeout(complete, 400);
    }
  };

  svg.addEventListener('pointerdown', onDown);
  svg.addEventListener('pointermove', onMove);
  svg.addEventListener('pointerup', onUp);
  svg.addEventListener('pointercancel', () => { drag = null; live.setAttribute('visibility', 'hidden'); });
  return () => { done = true; };
}
