// Shared UI state and small DOM helpers.

export const ui = Object.assign(new EventTarget(), {
  time: 0,
  playing: false,
  sel: new Set(),      // selected timeline item ids
  selTrans: null,      // id of the item whose incoming transition is selected
  selClipId: null,     // clip selected in the bin
  focus: 'program',    // 'program' | 'source'
  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); },
  select(ids, { trans = null, clip = null } = {}) {
    this.sel = new Set(ids);
    this.selTrans = trans;
    this.selClipId = clip;
    this.emit('select');
  },
});

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
}

export function fmtTime(t, frames = false) {
  if (!isFinite(t)) return '--:--';
  const neg = t < 0; t = Math.abs(t);
  const hh = Math.floor(t / 3600), mm = Math.floor((t % 3600) / 60), ss = Math.floor(t % 60);
  const base = (hh ? hh + ':' + String(mm).padStart(2, '0') : String(mm)) + ':' + String(ss).padStart(2, '0');
  return (neg ? '-' : '') + (frames ? base + '.' + String(Math.floor((t % 1) * 100)).padStart(2, '0') : base);
}

export function toast(msg, ms = 2600) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: 'toast' }, msg);
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function b64ToU8(s) {
  if (!s) return new Uint8Array(0);
  const bin = atob(s); const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
}
