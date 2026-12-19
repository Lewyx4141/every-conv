// Image decoding / encoding on top of <canvas>.
import { lib } from './libs.js';
const u8 = (b) => new Uint8Array(b);
const mimeOf = (e) => ({ png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif', svg: 'image/svg+xml', ico: 'image/x-icon', heic: 'image/heic', heif: 'image/heif' })[e] || 'application/octet-stream';
function mk(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

export async function decodeImage(data, ext) {
  ext = ext.toLowerCase();
  if (ext === 'tif' || ext === 'tiff') {
    const U = await lib('utif'); const ifds = U.decode(data); U.decodeImage(data, ifds[0]);
    const rgba = U.toRGBA8(ifds[0]); const c = mk(ifds[0].width, ifds[0].height);
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), c.width, c.height), 0, 0); return c;
  }
  if (ext === 'heic' || ext === 'heif') {
    const h = await lib('heic'); const out = await h({ blob: new Blob([data], { type: 'image/heic' }), toType: 'image/png' });
    return fromBlob(Array.isArray(out) ? out[0] : out);
  }
  if (ext === 'psd') {
    const P = await lib('psd'); const psd = P.readPsd(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), { skipLayerImageData: true, skipThumbnail: true });
    return psd.canvas;
  }
  if (ext === 'tga') return decodeTGA(data);
  if (ext === 'svg') {
    const url = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml' }));
    const img = new Image(); img.src = url; await img.decode().catch(() => {});
    let w = img.naturalWidth || 1024, h = img.naturalHeight || 1024; const k = Math.max(1, 1024 / Math.max(w, h)); w = Math.round(w * k); h = Math.round(h * k);
    const c = mk(w, h); c.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(url); return c;
  }
  return fromBlob(new Blob([data], { type: mimeOf(ext) }));
}
async function fromBlob(blob) {
  const bmp = await createImageBitmap(blob); const c = mk(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0); bmp.close?.(); return c;
}
function decodeTGA(d) {
  const idl = d[0], cm = d[1], type = d[2], w = d[12] | (d[13] << 8), h = d[14] | (d[15] << 8), bpp = d[16], desc = d[17];
  let p = 18 + idl + (cm ? ((d[5] | (d[6] << 8)) * d[7]) / 8 : 0); const bytes = bpp / 8; const px = new Uint8ClampedArray(w * h * 4);
  const rle = type === 10 || type === 11; let i = 0;
  const put = (o) => { const k = i * 4; px[k] = d[o + 2]; px[k + 1] = d[o + 1]; px[k + 2] = d[o]; px[k + 3] = bytes === 4 ? d[o + 3] : 255; if (bytes === 1) { px[k] = px[k + 1] = px[k + 2] = d[o]; } i++; };
  while (i < w * h) {
    if (rle) { const hd = d[p++], n = (hd & 127) + 1; if (hd & 128) { for (let k = 0; k < n; k++) put(p); p += bytes; } else for (let k = 0; k < n; k++) { put(p); p += bytes; } }
    else { put(p); p += bytes; }
  }
  const c = mk(w, h), ctx = c.getContext('2d'); ctx.putImageData(new ImageData(px, w, h), 0, 0);
  if (!(desc & 0x20)) { const f = mk(w, h), g = f.getContext('2d'); g.translate(0, h); g.scale(1, -1); g.drawImage(c, 0, 0); return f; }
  return c;
}
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));
function flatten(c) { const f = mk(c.width, c.height), g = f.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, f.width, f.height); g.drawImage(c, 0, 0); return f; }

export async function encodeImage(c, target) {
  target = target.toLowerCase();
  if (target === 'png' || target === 'webp' || target === 'avif') {
    const b = await toBlob(c, mimeOf(target), 0.92);
    if (!b || b.type !== mimeOf(target)) throw new Error(target.toUpperCase() + ' is not supported by this browser');
    return u8(await b.arrayBuffer());
  }
  if (target === 'jpg' || target === 'jpeg') return u8(await (await toBlob(flatten(c), 'image/jpeg', 0.92)).arrayBuffer());
  if (target === 'bmp') return encodeBMP(c);
  if (target === 'ico') { const m = Math.min(256, Math.max(c.width, c.height)); const s = mk(m, m), g = s.getContext('2d'); const k = m / Math.max(c.width, c.height); g.drawImage(c, (m - c.width * k) / 2, (m - c.height * k) / 2, c.width * k, c.height * k); const png = u8(await (await toBlob(s, 'image/png')).arrayBuffer()); return encodeICO(png, m); }
  if (target === 'gif') { const G = await lib('gifenc'); const { data, width, height } = c.getContext('2d').getImageData(0, 0, c.width, c.height); const pal = G.quantize(data, 256, { format: 'rgba4444', oneBitAlpha: true }); const idx = G.applyPalette(data, pal, 'rgba4444'); const gif = G.GIFEncoder(); gif.writeFrame(idx, width, height, { palette: pal, transparent: true, transparentIndex: pal.findIndex((p) => p[3] === 0) }); gif.finish(); return gif.bytes(); }
  if (target === 'tif' || target === 'tiff') { const U = await lib('utif'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height); return u8(U.encodeImage(d.data.buffer, c.width, c.height)); }
  if (target === 'tga') return encodeTGA(c);
  if (target === 'pdf') { const jpg = u8(await (await toBlob(flatten(c), 'image/jpeg', 0.92)).arrayBuffer()); return pdfFromJpegs([{ jpg, w: c.width, h: c.height }]); }
  if (target === 'svg') { const png = await (await toBlob(c, 'image/png')).arrayBuffer(); let s = ''; const a = u8(png); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${c.width}" height="${c.height}" viewBox="0 0 ${c.width} ${c.height}"><image width="${c.width}" height="${c.height}" xlink:href="data:image/png;base64,${btoa(s)}"/></svg>`); }
  throw new Error('Unsupported image target: ' + target);
}
function encodeBMP(c) {
  const { data, width: w, height: h } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const out = new Uint8Array(54 + w * h * 4), dv = new DataView(out.buffer);
  out[0] = 66; out[1] = 77; dv.setUint32(2, out.length, true); dv.setUint32(10, 54, true); dv.setUint32(14, 40, true); dv.setInt32(18, w, true); dv.setInt32(22, h, true); dv.setUint16(26, 1, true); dv.setUint16(28, 32, true); dv.setUint32(34, w * h * 4, true);
  let o = 54; for (let y = h - 1; y >= 0; y--) for (let x = 0; x < w; x++) { const i = (y * w + x) * 4; out[o++] = data[i + 2]; out[o++] = data[i + 1]; out[o++] = data[i]; out[o++] = data[i + 3]; }
  return out;
}
function encodeICO(png, size) { const out = new Uint8Array(22 + png.length), dv = new DataView(out.buffer); dv.setUint16(2, 1, true); dv.setUint16(4, 1, true); out[6] = size >= 256 ? 0 : size; out[7] = size >= 256 ? 0 : size; dv.setUint16(10, 1, true); dv.setUint16(12, 32, true); dv.setUint32(14, png.length, true); dv.setUint32(18, 22, true); out.set(png, 22); return out; }
function encodeTGA(c) {
  const { data, width: w, height: h } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const out = new Uint8Array(18 + w * h * 4); out[2] = 2; out[12] = w & 255; out[13] = w >> 8; out[14] = h & 255; out[15] = h >> 8; out[16] = 32; out[17] = 8 | 0x20;
  for (let i = 0; i < w * h; i++) { out[18 + i * 4] = data[i * 4 + 2]; out[19 + i * 4] = data[i * 4 + 1]; out[20 + i * 4] = data[i * 4]; out[21 + i * 4] = data[i * 4 + 3]; }
  return out;
}
// Minimal PDF with one JPEG per page (full-page images)
export function pdfFromJpegs(pages) {
  const enc = new TextEncoder(); const parts = []; const offs = []; let len = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n`); push(body); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const n = pages.length; const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>'); obj(2, `<< /Type /Pages /Kids [${kids}] /Count ${n} >>`);
  pages.forEach((p, i) => {
    const pid = 3 + i * 3, cid = pid + 1, iid = pid + 2; const W = 595, H = Math.round(595 * p.h / p.w);
    obj(pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${cid} 0 R /Resources << /XObject << /Im0 ${iid} 0 R >> >> >>`);
    const cs = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`; obj(cid, `<< /Length ${cs.length} >>\nstream\n${cs}\nendstream`);
    offs[iid] = len; push(`${iid} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.w} /Height ${p.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpg.length} >>\nstream\n`); push(p.jpg); push('\nendstream\nendobj\n');
  });
  const total = 3 + n * 3; const xr = len; let x = `xref\n0 ${total}\n0000000000 65535 f \n`; for (let i = 1; i < total; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xr}\n%%EOF`);
  const out = new Uint8Array(len); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out;
}
export { flatten as flattenCanvas, mk as makeCanvas };
