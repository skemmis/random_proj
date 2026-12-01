// Shared device client: one EventSource in, fetch POSTs out.
// Every page (station, bridge, GM panel) uses this.

let offset = 0; // serverNow - Date.now(), so countdowns agree across devices

/** Server time, corrected for this device's clock. */
export const now = () => Date.now() + offset;

export function connect(deviceId, { onView, onCommand, onLink } = {}) {
  const link = document.getElementById('link');
  const setLink = (ok) => {
    if (link) link.innerHTML = `<span class="lamp ${ok ? 'on' : 'off'}"></span> ${ok ? 'linked' : 'no link'}`;
    onLink?.(ok);
  };
  setLink(false);
  const es = new EventSource(`/api/stream?device=${encodeURIComponent(deviceId)}`);
  es.onopen = () => setLink(true);
  es.onerror = () => setLink(false); // the browser retries on its own
  es.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.serverNow) offset = msg.serverNow - Date.now();
    if (msg.type === 'view') onView?.(msg.view);
    else if (msg.type !== 'hello') onCommand?.(msg);
  };
  return es;
}

/** Send an event. Retries a few times so a Wi-Fi blip doesn't lose a task. */
export async function send(deviceId, type, fields = {}) {
  const body = JSON.stringify({ ...fields, device: deviceId, type, player: null });
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const r = await fetch('/api/event', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
      if (r.ok) return r.json();
      if (r.status < 500) return null;
    } catch {}
    await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
  }
  return null;
}

export const fmt = (ms) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};

export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
