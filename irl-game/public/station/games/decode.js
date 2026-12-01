// SIGNAL DECODE: watch and listen to a sequence of five signals, then repeat it.
//
// Secret botch move (printed on the Infiltrator's role card):
//   get the first two signals right, then press the WRONG pad on the THIRD.
// Any other mistake is an honest one. Same failure screen either way.

const PADS = [
  { css: 'var(--gold)', glyph: 'M50 22 L78 72 L22 72 Z' },
  { css: 'var(--blue)', glyph: 'M26 26 H74 V74 H26 Z' },
  { css: 'var(--red)', glyph: 'M50 22 A28 28 0 1 1 49.9 22 Z' },
  { css: 'var(--green)', glyph: 'M50 20 L80 50 L50 80 L20 50 Z' },
];
const LENGTH = 5;

export function start(root, { complete, fail, sfx }) {
  const seq = Array.from({ length: LENGTH }, () => Math.floor(Math.random() * 4));
  let pos = 0;
  let listening = false;
  let stopped = false;
  const timers = [];
  const later = (fn, ms) => timers.push(setTimeout(() => !stopped && fn(), ms));

  root.innerHTML = `
    <div class="title label">Signal decode</div>
    <div class="dots" style="display:flex;gap:14px">${seq.map(() => `<span class="lamp"></span>`).join('')}</div>
    <div class="pads" style="display:grid;grid-template-columns:repeat(2,1fr);gap:clamp(12px,2.5vw,24px)">
      ${PADS.map(
        (p, i) => `<button class="pad" data-i="${i}" style="width:clamp(110px,22vmin,190px);aspect-ratio:1;border-radius:28px;border:2px solid ${p.css};background:transparent;touch-action:manipulation;transition:background .08s">
          <svg viewBox="0 0 100 100" width="46%" fill="none" stroke="${p.css}" stroke-width="5"><path d="${p.glyph}"/></svg></button>`,
      ).join('')}
    </div>
    <div class="hint" id="hint">Incoming signal…</div>`;
  const pads = [...root.querySelectorAll('.pad')];
  const dots = [...root.querySelectorAll('.dots .lamp')];
  const hint = root.querySelector('#hint');

  const flash = (i, ms = 380) => {
    const el = pads[i];
    el.style.background = PADS[i].css;
    el.querySelector('svg').setAttribute('stroke', '#000');
    sfx('pad' + i);
    later(() => {
      el.style.background = 'transparent';
      el.querySelector('svg').setAttribute('stroke', PADS[i].css);
    }, ms);
  };

  // play the sequence, then hand over
  seq.forEach((p, k) => later(() => flash(p), 900 + k * 650));
  later(() => {
    listening = true;
    hint.textContent = 'Repeat the signal.';
  }, 900 + LENGTH * 650);

  pads.forEach((el) =>
    el.addEventListener('pointerdown', () => {
      if (!listening) return;
      const i = Number(el.dataset.i);
      flash(i, 200);
      if (i !== seq[pos]) {
        listening = false;
        const botch = pos === 2; // first two right, third wrong
        later(() => fail(botch), 300);
        return;
      }
      dots[pos].classList.add('on');
      pos++;
      if (pos === LENGTH) {
        listening = false;
        later(complete, 450);
      }
    }),
  );

  return () => {
    stopped = true;
    timers.forEach(clearTimeout);
  };
}
