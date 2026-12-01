// CARGO SCAN: the drop-off end of a carry task. Hold the prop's QR code up to
// this station's camera. Falls back to typing the code printed under the QR,
// which also covers browsers that block the camera on plain http.

let jsQRLoad = null;
const loadJsQR = () =>
  (jsQRLoad ??= new Promise((res) => {
    const s = document.createElement('script');
    s.src = '/vendor/jsQR.js';
    s.onload = () => res(window.jsQR);
    s.onerror = () => res(null);
    document.head.appendChild(s);
  }));

export function start(root, { task, complete, fail, scanned, sfx }) {
  const want = (task.code ?? '').toUpperCase();
  let stopped = false;
  let stream = null;
  let raf = 0;

  root.innerHTML = `
    <div class="title label">${task.label}</div>
    <div class="hint">Hold the <b style="color:var(--fg)">${want || 'item'}</b> code up to the camera.</div>
    <div style="position:relative;width:min(80vw,520px);aspect-ratio:4/3;border:1.5px solid var(--line);border-radius:18px;overflow:hidden">
      <video playsinline muted style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video>
      <svg viewBox="0 0 100 75" style="position:absolute;inset:0" fill="none" stroke="var(--accent)" stroke-width=".6">
        <path d="M30 18 h-8 v8 M70 18 h8 v8 M30 57 h-8 v-8 M70 57 h8 v-8"/>
        <line x1="22" y1="37.5" x2="78" y2="37.5" stroke-dasharray="1 2" class="scanline"/>
      </svg>
      <div id="camnote" class="desc" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:20px"></div>
    </div>
    <form style="display:flex;gap:10px;align-items:center">
      <input name="code" autocomplete="off" autocapitalize="characters" placeholder="or type code"
        style="font:600 1.3rem var(--mono);background:#000;color:var(--fg);border:1.5px solid var(--faint);border-radius:999px;padding:.5em 1em;width:12em;text-transform:uppercase">
      <button class="pill accent">Log</button>
    </form>`;
  const video = root.querySelector('video');
  const note = root.querySelector('#camnote');

  const accept = (raw) => {
    if (stopped) return;
    const code = String(raw).trim().toUpperCase();
    if (!code) return;
    if (want && !code.startsWith(want)) {
      sfx('error');
      note.textContent = `${code} is not a ${want}.`;
      return;
    }
    stopped = true;
    scanned(code); // the server decides whether it counts
    complete();
  };

  root.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    accept(e.target.code.value);
  });

  (async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      note.textContent = 'Camera needs https on this browser. Type the code below.';
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: 640 } });
    } catch {
      note.textContent = 'No camera access. Type the code below.';
      return;
    }
    if (stopped) return stream.getTracks().forEach((t) => t.stop());
    video.srcObject = stream;
    await video.play().catch(() => {});
    const detector = 'BarcodeDetector' in window ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null;
    const jsQR = detector ? null : await loadJsQR();
    if (!detector && !jsQR) {
      note.textContent = 'No QR reader available. Type the code below.';
      return;
    }
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d', { willReadFrequently: true });
    let last = 0;
    const loop = async (ts) => {
      if (stopped) return;
      raf = requestAnimationFrame(loop);
      if (ts - last < 200 || video.readyState < 2) return;
      last = ts;
      try {
        if (detector) {
          const codes = await detector.detect(video);
          if (codes[0]) accept(codes[0].rawValue);
        } else {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          g.drawImage(video, 0, 0);
          const img = g.getImageData(0, 0, canvas.width, canvas.height);
          const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
          if (hit) accept(hit.data);
        }
      } catch {}
    };
    raf = requestAnimationFrame(loop);
  })();

  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
  };
}
