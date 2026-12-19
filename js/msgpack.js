// Minimal MessagePack encoder/decoder (enough for Prisma 3D files).
// Floats are written as float32 (Prisma/Unity style) unless wrapped with F64().
export class F64 { constructor(v) { this.v = v; } }
export class F32 { constructor(v) { this.v = v; } }
export const f32 = (v) => new F32(v);

export function decode(buf, start = 0) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const td = new TextDecoder();
  let p = start;
  function rd() {
    const b = buf[p++];
    if (b < 0x80) return b;
    if (b >= 0xe0) return b - 256;
    if (b >= 0xa0 && b <= 0xbf) return str(b & 31);
    if (b >= 0x90 && b <= 0x9f) return arr(b & 15);
    if (b >= 0x80 && b <= 0x8f) return map(b & 15);
    switch (b) {
      case 0xc0: return null;
      case 0xc2: return false;
      case 0xc3: return true;
      case 0xc4: { const n = buf[p++]; return bin(n); }
      case 0xc5: { const n = dv.getUint16(p); p += 2; return bin(n); }
      case 0xc6: { const n = dv.getUint32(p); p += 4; return bin(n); }
      case 0xca: { const v = dv.getFloat32(p); p += 4; return v; }
      case 0xcb: { const v = dv.getFloat64(p); p += 8; return v; }
      case 0xcc: return buf[p++];
      case 0xcd: { const v = dv.getUint16(p); p += 2; return v; }
      case 0xce: { const v = dv.getUint32(p); p += 4; return v; }
      case 0xcf: { const v = Number(dv.getBigUint64(p)); p += 8; return v; }
      case 0xd0: return dv.getInt8(p++);
      case 0xd1: { const v = dv.getInt16(p); p += 2; return v; }
      case 0xd2: { const v = dv.getInt32(p); p += 4; return v; }
      case 0xd3: { const v = Number(dv.getBigInt64(p)); p += 8; return v; }
      case 0xd9: { const n = buf[p++]; return str(n); }
      case 0xda: { const n = dv.getUint16(p); p += 2; return str(n); }
      case 0xdb: { const n = dv.getUint32(p); p += 4; return str(n); }
      case 0xdc: { const n = dv.getUint16(p); p += 2; return arr(n); }
      case 0xdd: { const n = dv.getUint32(p); p += 4; return arr(n); }
      case 0xde: { const n = dv.getUint16(p); p += 2; return map(n); }
      case 0xdf: { const n = dv.getUint32(p); p += 4; return map(n); }
      default: throw new Error('msgpack: unsupported byte 0x' + b.toString(16) + ' at ' + (p - 1));
    }
  }
  function str(n) { const s = td.decode(buf.subarray(p, p + n)); p += n; return s; }
  function bin(n) { const s = buf.slice(p, p + n); p += n; return s; }
  function arr(n) { const a = new Array(n); for (let i = 0; i < n; i++) a[i] = rd(); return a; }
  function map(n) { const o = {}; for (let i = 0; i < n; i++) { const k = rd(); o[k] = rd(); } return o; }
  const v = rd();
  return { value: v, end: p };
}

export function encode(root) {
  let buf = new Uint8Array(1 << 20), p = 0, dv = new DataView(buf.buffer);
  const te = new TextEncoder();
  function need(n) {
    if (p + n <= buf.length) return;
    let l = buf.length; while (l < p + n) l *= 2;
    const nb = new Uint8Array(l); nb.set(buf); buf = nb; dv = new DataView(buf.buffer);
  }
  function wr(v) {
    if (v === null || v === undefined) { need(1); buf[p++] = 0xc0; return; }
    if (v === true) { need(1); buf[p++] = 0xc3; return; }
    if (v === false) { need(1); buf[p++] = 0xc2; return; }
    if (v instanceof F32) { need(5); buf[p++] = 0xca; dv.setFloat32(p, v.v); p += 4; return; }
    if (v instanceof F64) { need(9); buf[p++] = 0xcb; dv.setFloat64(p, v.v); p += 8; return; }
    if (typeof v === 'number') {
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) {
        if (v >= 0) {
          if (v < 128) { need(1); buf[p++] = v; }
          else if (v < 256) { need(2); buf[p++] = 0xcc; buf[p++] = v; }
          else if (v < 65536) { need(3); buf[p++] = 0xcd; dv.setUint16(p, v); p += 2; }
          else { need(5); buf[p++] = 0xce; dv.setUint32(p, v); p += 4; }
        } else {
          if (v >= -32) { need(1); buf[p++] = v & 255; }
          else if (v >= -128) { need(2); buf[p++] = 0xd0; dv.setInt8(p++, v); }
          else if (v >= -32768) { need(3); buf[p++] = 0xd1; dv.setInt16(p, v); p += 2; }
          else { need(5); buf[p++] = 0xd2; dv.setInt32(p, v); p += 4; }
        }
        return;
      }
      need(5); buf[p++] = 0xca; dv.setFloat32(p, v); p += 4; return;
    }
    if (typeof v === 'string') {
      const b = te.encode(v), n = b.length;
      if (n < 32) { need(1 + n); buf[p++] = 0xa0 | n; }
      else if (n < 256) { need(2 + n); buf[p++] = 0xd9; buf[p++] = n; }
      else if (n < 65536) { need(3 + n); buf[p++] = 0xda; dv.setUint16(p, n); p += 2; }
      else { need(5 + n); buf[p++] = 0xdb; dv.setUint32(p, n); p += 4; }
      buf.set(b, p); p += n; return;
    }
    if (Array.isArray(v) || ArrayBuffer.isView(v)) {
      const n = v.length;
      if (n < 16) { need(1); buf[p++] = 0x90 | n; }
      else if (n < 65536) { need(3); buf[p++] = 0xdc; dv.setUint16(p, n); p += 2; }
      else { need(5); buf[p++] = 0xdd; dv.setUint32(p, n); p += 4; }
      for (let i = 0; i < n; i++) wr(v[i]);
      return;
    }
    if (typeof v === 'object') {
      const ks = Object.keys(v), n = ks.length;
      if (n < 16) { need(1); buf[p++] = 0x80 | n; } else if (n < 65536) { need(3); buf[p++] = 0xde; dv.setUint16(p, n); p += 2; } else { need(5); buf[p++] = 0xdf; dv.setUint32(p, n); p += 4; }
      for (const k of ks) { wr(k); wr(v[k]); }
      return;
    }
    throw new Error('msgpack: cannot encode ' + typeof v + ' ' + (v && v.constructor && v.constructor.name) + ' ' + String(JSON.stringify(v)).slice(0, 80));
  }
  wr(root);
  return buf.slice(0, p);
}
