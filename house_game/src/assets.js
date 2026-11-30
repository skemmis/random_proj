// Loads binary assets (.glb models, .hdr skies). Some hosts only serve web
// file types, so each file may also be published as base64 text beside it
// (`name.glb.b64.txt`); this tries the real file first, then that.

export async function fetchBinary(url) {
  try {
    const res = await fetch(url);
    if (res.ok) {
      const type = res.headers.get('content-type') || '';
      if (!type.includes('text/html')) return await res.arrayBuffer();
    }
  } catch { /* fall through to the text copy */ }
  const res = await fetch(url + '.b64.txt');
  if (!res.ok) throw new Error(`Could not load ${url}`);
  const bin = atob((await res.text()).trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
