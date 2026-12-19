// Zip / tar / gzip helpers and NBT (Minecraft) dump.
import { JSZip } from './libs.js';
export async function gzip(data) { const cs = new CompressionStream('gzip'); const w = cs.writable.getWriter(); w.write(data); w.close(); return new Uint8Array(await new Response(cs.readable).arrayBuffer()); }
export async function gunzip(data) { const ds = new DecompressionStream('gzip'); const w = ds.writable.getWriter(); w.write(data); w.close(); return new Uint8Array(await new Response(ds.readable).arrayBuffer()); }
export const isGzip = (d) => d.length > 2 && d[0] === 0x1f && d[1] === 0x8b;

export function tarPack(files) {
  const enc = new TextEncoder(); const blocks = []; let total = 0;
  for (const f of files) {
    const h = new Uint8Array(512); const name = enc.encode(f.name);
    if (name.length > 100) { h.set(name.slice(0, 100)); } else h.set(name);
    const oct = (n, l) => enc.encode(n.toString(8).padStart(l - 1, '0') + '\0');
    h.set(oct(0o644, 8), 100); h.set(oct(0, 8), 108); h.set(oct(0, 8), 116); h.set(oct(f.data.length, 12), 124); h.set(oct(Math.floor(Date.now() / 1000), 12), 136);
    h.fill(32, 148, 156); h[156] = 48; h.set(enc.encode('ustar\0'), 257); h.set(enc.encode('00'), 263);
    let sum = 0; for (let i = 0; i < 512; i++) sum += h[i]; h.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);
    blocks.push(h, f.data); const pad = (512 - (f.data.length % 512)) % 512; if (pad) blocks.push(new Uint8Array(pad)); total += 512 + f.data.length + pad;
  }
  blocks.push(new Uint8Array(1024)); total += 1024;
  const out = new Uint8Array(total); let o = 0; for (const b of blocks) { out.set(b, o); o += b.length; } return out;
}
export function tarUnpack(d) {
  const dec = new TextDecoder(); const out = []; let p = 0;
  while (p + 512 <= d.length) {
    const h = d.subarray(p, p + 512); if (h.every((b) => b === 0)) break;
    const cs = (a, b) => dec.decode(h.subarray(a, b)).replace(/\0.*$/, '');
    let name = cs(0, 100); const pre = cs(345, 500); if (pre) name = pre + '/' + name;
    const size = parseInt(cs(124, 136).trim() || '0', 8), type = String.fromCharCode(h[156] || 48);
    p += 512; if (type === '0' || type === '\0') out.push({ name, data: d.slice(p, p + size) });
    p += Math.ceil(size / 512) * 512;
  }
  return out;
}
export async function zipPack(files, level = 6) {
  const Z = await JSZip(); const z = new Z(); const seen = new Set();
  for (const f of files) { let n = f.name, k = 1; while (seen.has(n)) { const i = f.name.lastIndexOf('.'); n = i > 0 ? f.name.slice(0, i) + ' (' + k + ')' + f.name.slice(i) : f.name + ' (' + k + ')'; k++; } seen.add(n); z.file(n, f.data, { createFolders: false }); }
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level } });
}
export async function zipUnpack(data) {
  const Z = await JSZip(); const z = await Z.loadAsync(data); const out = [];
  for (const n of Object.keys(z.files)) { if (z.files[n].dir || /(^|\/)(__MACOSX|\.DS_Store)/.test(n)) continue; out.push({ name: n, data: await z.files[n].async('uint8array') }); }
  return out;
}
// ---- NBT -> JSON ----
export async function nbtToJson(data) {
  if (isGzip(data)) data = await gunzip(data);
  let r = tryNbt(data, false) ?? tryNbt(data, true);
  if (r === null || r === undefined) throw new Error('Not an NBT file');
  return JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? v.toString() : v), 2);
}
function tryNbt(d, le) {
  try {
    if (le && d.length > 8 && d[0] !== 10) d = d.subarray(8); // Bedrock level.dat has an 8-byte header
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); let p = 0; const td = new TextDecoder();
    const str = () => { const n = dv.getUint16(p, le); p += 2; const s = td.decode(d.subarray(p, p + n)); p += n; return s; };
    const rd = (t) => {
      switch (t) {
        case 1: return dv.getInt8(p++);
        case 2: { const v = dv.getInt16(p, le); p += 2; return v; }
        case 3: { const v = dv.getInt32(p, le); p += 4; return v; }
        case 4: { const v = dv.getBigInt64(p, le); p += 8; return v; }
        case 5: { const v = dv.getFloat32(p, le); p += 4; return v; }
        case 6: { const v = dv.getFloat64(p, le); p += 8; return v; }
        case 7: { const n = dv.getInt32(p, le); p += 4; const a = Array.from(d.subarray(p, p + n), (x) => (x << 24) >> 24); p += n; return a; }
        case 8: return str();
        case 9: { const it = d[p++]; const n = dv.getInt32(p, le); p += 4; if (n < 0 || n > 1e8) throw 0; return Array.from({ length: n }, () => rd(it)); }
        case 10: { const o = {}; for (;;) { const tt = d[p++]; if (tt === 0) break; if (tt > 12) throw 0; const k = str(); o[k] = rd(tt); } return o; }
        case 11: { const n = dv.getInt32(p, le); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(dv.getInt32(p, le)); p += 4; } return a; }
        case 12: { const n = dv.getInt32(p, le); p += 4; const a = []; for (let i = 0; i < n; i++) { a.push(dv.getBigInt64(p, le)); p += 8; } return a; }
        default: throw 0;
      }
    };
    if (d[p++] !== 10) return null; const name = str(); return { [name]: rd(10) };
  } catch (e) { return null; }
}
