// glTF 2.0 / GLB reader and writer for the shared scene representation.
import { newScene, addNode } from './ir.js';

const pad4 = (n) => (n + 3) & ~3;
export function writeGLB(sc, { embedJSON = false } = {}) {
  const chunks = []; let len = 0;
  const bufferViews = [], accessors = [];
  function addBuf(u8, target) {
    const off = len; chunks.push(u8); len += u8.length;
    const padn = pad4(len) - len; if (padn) { chunks.push(new Uint8Array(padn)); len += padn; }
    bufferViews.push({ buffer: 0, byteOffset: off, byteLength: u8.length, ...(target ? { target } : {}) });
    return bufferViews.length - 1;
  }
  function addAcc(arr, type, comp, target, minmax) {
    const bv = addBuf(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength), target);
    const count = arr.length / ({ SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 })[type];
    const a = { bufferView: bv, componentType: comp, count, type };
    if (minmax) { const n = { VEC3: 3 }[type]; const mn = Array(n).fill(Infinity), mx = Array(n).fill(-Infinity); for (let i = 0; i < arr.length; i += n) for (let k = 0; k < n; k++) { mn[k] = Math.min(mn[k], arr[i + k]); mx[k] = Math.max(mx[k], arr[i + k]); } a.min = mn; a.max = mx; }
    accessors.push(a); return accessors.length - 1;
  }
  const gl = { asset: { version: '2.0', generator: 'every-conv' }, scene: 0, scenes: [{ nodes: [] }], nodes: [], buffers: [] };
  sc.nodes.forEach((n, i) => {
    const o = { name: n.name };
    if (n.t.some((v) => v !== 0)) o.translation = n.t.map(r6);
    if (n.r.some((v, k) => v !== (k === 3 ? 1 : 0))) o.rotation = n.r.map(r6);
    if (n.s.some((v) => v !== 1)) o.scale = n.s.map(r6);
    if (n.mesh >= 0) o.mesh = n.mesh;
    if (n.skin >= 0) o.skin = n.skin;
    gl.nodes.push(o);
  });
  sc.nodes.forEach((n, i) => { if (n.parent >= 0) (gl.nodes[n.parent].children ||= []).push(i); else gl.scenes[0].nodes.push(i); });
  if (sc.textures.length) {
    gl.images = []; gl.textures = []; gl.samplers = [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    sc.textures.forEach((t, i) => { gl.images.push({ bufferView: addBuf(t.data), mimeType: t.mime }); gl.textures.push({ source: i, sampler: 0 }); });
  }
  gl.materials = sc.materials.map((m) => {
    const pbr = { baseColorFactor: m.color, metallicFactor: 0, roughnessFactor: 1 };
    if (m.tex >= 0) pbr.baseColorTexture = { index: m.tex };
    const o = { name: m.name, pbrMetallicRoughness: pbr, doubleSided: !!m.doubleSided };
    if (m.color[3] < 1) o.alphaMode = 'BLEND';
    return o;
  });
  if (!gl.materials.length) delete gl.materials;
  gl.meshes = sc.meshes.map((m) => ({
    name: m.name,
    primitives: m.prims.map((p) => {
      const at = { POSITION: addAcc(p.pos, 'VEC3', 5126, 34962, true) };
      if (p.nor) at.NORMAL = addAcc(p.nor, 'VEC3', 5126, 34962);
      if (p.uv) at.TEXCOORD_0 = addAcc(p.uv, 'VEC2', 5126, 34962);
      if (p.col) at.COLOR_0 = addAcc(p.col, 'VEC4', 5126, 34962);
      if (p.joints) { at.JOINTS_0 = addAcc(p.joints, 'VEC4', 5123, 34962); at.WEIGHTS_0 = addAcc(p.weights, 'VEC4', 5126, 34962); }
      const big = p.pos.length / 3 > 65535;
      const idx = big ? Uint32Array.from(p.idx) : Uint16Array.from(p.idx);
      const o = { attributes: at, indices: addAcc(idx, 'SCALAR', big ? 5125 : 5123, 34963), mode: 4 };
      if (p.mat >= 0 && gl.materials) o.material = p.mat;
      return o;
    }),
  }));
  if (!gl.meshes.length) delete gl.meshes;
  if (sc.skins.length) gl.skins = sc.skins.map((s) => ({ name: s.name, joints: s.joints, inverseBindMatrices: addAcc(new Float32Array(s.ibm), 'MAT4', 5126) }));
  if (sc.anims.length) gl.animations = sc.anims.map((a) => {
    const samplers = [], channels = [];
    for (const c of a.channels) {
      const tin = addAcc(new Float32Array(c.times), 'SCALAR', 5126, 0, false);
      accessors[tin].min = [c.times[0]]; accessors[tin].max = [c.times[c.times.length - 1]];
      const vout = addAcc(new Float32Array(c.values), c.path === 'rotation' ? 'VEC4' : 'VEC3', 5126);
      samplers.push({ input: tin, output: vout, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: c.node, path: c.path } });
    }
    return { name: a.name, samplers, channels };
  });
  gl.bufferViews = bufferViews; gl.accessors = accessors; gl.buffers = [{ byteLength: len }];
  const bin = new Uint8Array(pad4(len)); let o = 0; for (const c of chunks) { bin.set(c, o); o += c.length; }
  if (embedJSON) { // .gltf with data-uri buffer
    let s = ''; for (let i = 0; i < bin.length; i += 0x8000) s += String.fromCharCode.apply(null, bin.subarray(i, i + 0x8000));
    gl.buffers[0].uri = 'data:application/octet-stream;base64,' + btoa(s);
    return new TextEncoder().encode(JSON.stringify(gl));
  }
  let js = new TextEncoder().encode(JSON.stringify(gl));
  const jl = pad4(js.length); const jp = new Uint8Array(jl).fill(0x20); jp.set(js);
  const total = 12 + 8 + jl + 8 + bin.length;
  const out = new Uint8Array(total), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, total, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4e4f534a, true); out.set(jp, 20);
  dv.setUint32(20 + jl, bin.length, true); dv.setUint32(24 + jl, 0x004e4942, true); out.set(bin, 28 + jl);
  return out;
}
const r6 = (v) => Math.round(v * 1e7) / 1e7;

export function readGLTF(bytes, extraFiles = {}) {
  let json, bin = null;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (dv.getUint32(0, true) === 0x46546c67) {
    let p = 12;
    while (p < bytes.length) {
      const l = dv.getUint32(p, true), t = dv.getUint32(p + 4, true);
      const d = bytes.subarray(p + 8, p + 8 + l);
      if (t === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(d)); else if (t === 0x004e4942 && !bin) bin = d;
      p += 8 + l;
    }
  } else json = JSON.parse(new TextDecoder().decode(bytes));
  const loadUri = (uri) => {
    if (uri.startsWith('data:')) { const b = atob(uri.slice(uri.indexOf(',') + 1)); const u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    const k = decodeURIComponent(uri); const f = extraFiles[k] || extraFiles[k.split('/').pop()];
    if (!f) throw new Error('Missing external file: ' + uri);
    return f;
  };
  const buffers = (json.buffers || []).map((b, i) => (b.uri ? loadUri(b.uri) : bin));
  const view = (i) => { const v = json.bufferViews[i]; return { data: buffers[v.buffer].subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength), stride: v.byteStride }; };
  const NC = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
  const CT = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
  function acc(i, asFloat = false) {
    const a = json.accessors[i]; const nc = NC[a.type]; const C = CT[a.componentType];
    const out = new (asFloat ? Float32Array : C)(a.count * nc);
    if (a.bufferView !== undefined) {
      const { data, stride } = view(a.bufferView); const es = C.BYTES_PER_ELEMENT * nc; const st = stride || es;
      const dvv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const getter = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType];
      const base = a.byteOffset || 0;
      for (let k = 0; k < a.count; k++) for (let c = 0; c < nc; c++) {
        let v = dvv[getter](base + k * st + c * C.BYTES_PER_ELEMENT, true);
        if (asFloat && a.normalized) v = Math.max(v / ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 })[a.componentType], -1);
        out[k * nc + c] = v;
      }
    }
    return out;
  }
  const sc = newScene(json.scenes?.[json.scene || 0]?.name || 'Model');
  (json.images || []).forEach((im, i) => {
    let data, mime = im.mimeType;
    if (im.bufferView !== undefined) data = view(im.bufferView).data.slice(); else data = loadUri(im.uri).slice();
    if (!mime) mime = /\.jpe?g$/i.test(im.uri || '') ? 'image/jpeg' : 'image/png';
    sc.textures.push({ name: im.name || 'image' + i + (mime === 'image/jpeg' ? '.jpg' : '.png'), mime, data });
  });
  (json.materials || []).forEach((m) => {
    const p = m.pbrMetallicRoughness || {};
    const ti = p.baseColorTexture ? json.textures[p.baseColorTexture.index].source : -1;
    sc.materials.push({ name: m.name || 'Material', color: p.baseColorFactor || [1, 1, 1, 1], tex: ti, doubleSided: !!m.doubleSided });
  });
  (json.meshes || []).forEach((m) => {
    const prims = [];
    for (const p of m.primitives) {
      if (p.mode !== undefined && p.mode !== 4) continue;
      const pos = acc(p.attributes.POSITION, true);
      let idx = p.indices !== undefined ? Uint32Array.from(acc(p.indices)) : Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
      prims.push({
        pos, nor: p.attributes.NORMAL !== undefined ? acc(p.attributes.NORMAL, true) : null,
        uv: p.attributes.TEXCOORD_0 !== undefined ? acc(p.attributes.TEXCOORD_0, true) : null,
        col: p.attributes.COLOR_0 !== undefined ? toRGBA(acc(p.attributes.COLOR_0, true), json.accessors[p.attributes.COLOR_0].type) : null,
        idx, mat: p.material ?? -1,
        joints: p.attributes.JOINTS_0 !== undefined ? Uint16Array.from(acc(p.attributes.JOINTS_0)) : null,
        weights: p.attributes.WEIGHTS_0 !== undefined ? acc(p.attributes.WEIGHTS_0, true) : null,
      });
    }
    sc.meshes.push({ name: m.name || 'Mesh', prims });
  });
  (json.nodes || []).forEach((n) => {
    let t = n.translation || [0, 0, 0], r = n.rotation || [0, 0, 0, 1], s = n.scale || [1, 1, 1];
    if (n.matrix) ({ t, r, s } = decomposeMat(n.matrix));
    addNode(sc, { name: n.name || 'Node', t, r, s, mesh: n.mesh ?? -1, skin: n.skin ?? -1 });
  });
  (json.nodes || []).forEach((n, i) => (n.children || []).forEach((c) => { sc.nodes[c].parent = i; }));
  (json.skins || []).forEach((s) => sc.skins.push({ name: s.name || 'Skin', joints: s.joints, ibm: s.inverseBindMatrices !== undefined ? acc(s.inverseBindMatrices, true) : identityN(s.joints.length) }));
  (json.animations || []).forEach((a) => {
    const an = { name: a.name || 'Animation', duration: 0, channels: [] };
    for (const c of a.channels) {
      const s = a.samplers[c.sampler]; if (c.target.node === undefined) continue;
      const path = c.target.path; if (!['translation', 'rotation', 'scale'].includes(path)) continue;
      let times = acc(s.input, true), values = acc(s.output, true);
      if (s.interpolation === 'CUBICSPLINE') { const nc = path === 'rotation' ? 4 : 3; const nv = new Float32Array(times.length * nc); for (let k = 0; k < times.length; k++) for (let j = 0; j < nc; j++) nv[k * nc + j] = values[(k * 3 + 1) * nc + j]; values = nv; }
      an.duration = Math.max(an.duration, times[times.length - 1] || 0);
      an.channels.push({ node: c.target.node, path, times, values });
    }
    if (an.channels.length) sc.anims.push(an);
  });
  return sc;
}
function toRGBA(a, type) { if (type === 'VEC4') return a; const n = a.length / 3, o = new Float32Array(n * 4); for (let i = 0; i < n; i++) { o[i * 4] = a[i * 3]; o[i * 4 + 1] = a[i * 3 + 1]; o[i * 4 + 2] = a[i * 3 + 2]; o[i * 4 + 3] = 1; } return o; }
function identityN(n) { const o = new Float32Array(n * 16); for (let i = 0; i < n; i++) { o[i * 16] = o[i * 16 + 5] = o[i * 16 + 10] = o[i * 16 + 15] = 1; } return o; }
export function decomposeMat(m) {
  const t = [m[12], m[13], m[14]];
  let sx = Math.hypot(m[0], m[1], m[2]), sy = Math.hypot(m[4], m[5], m[6]), sz = Math.hypot(m[8], m[9], m[10]);
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  if (det < 0) sx = -sx;
  const r00 = m[0] / sx, r10 = m[1] / sx, r20 = m[2] / sx, r01 = m[4] / sy, r11 = m[5] / sy, r21 = m[6] / sy, r02 = m[8] / sz, r12 = m[9] / sz, r22 = m[10] / sz;
  const tr = r00 + r11 + r22; let q;
  if (tr > 0) { const S = Math.sqrt(tr + 1) * 2; q = [(r21 - r12) / S, (r02 - r20) / S, (r10 - r01) / S, 0.25 * S]; }
  else if (r00 > r11 && r00 > r22) { const S = Math.sqrt(1 + r00 - r11 - r22) * 2; q = [0.25 * S, (r01 + r10) / S, (r02 + r20) / S, (r21 - r12) / S]; }
  else if (r11 > r22) { const S = Math.sqrt(1 + r11 - r00 - r22) * 2; q = [(r01 + r10) / S, 0.25 * S, (r12 + r21) / S, (r02 - r20) / S]; }
  else { const S = Math.sqrt(1 + r22 - r00 - r11) * 2; q = [(r02 + r20) / S, (r12 + r21) / S, 0.25 * S, (r10 - r01) / S]; }
  return { t, r: q, s: [sx, sy, sz] };
}
