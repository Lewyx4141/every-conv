// Plain 3D formats on top of the shared scene representation: OBJ(+MTL), STL, PLY, 3MF, DAE, FBX(ascii), BBMODEL, three.js bridge.
import { newScene, addNode, nodeWorld, computeNormals, flipQ, quatMul, composeMat, mulMat, invMat } from './ir.js';
import { decomposeMat } from './gltf.js';

const td = new TextDecoder(), te = new TextEncoder();
const f6 = (v) => (Math.round(v * 1e6) / 1e6).toString();

// ---------- bake world-space geometry (for formats without hierarchy) ----------
export function flatten(sc) {
  const cache = {}, out = [];
  sc.nodes.forEach((n, ni) => {
    if (n.mesh < 0) return;
    const W = nodeWorld(sc, ni, cache);
    // normal matrix (inverse transpose of upper 3x3) — fine for uniform/ non-uniform scale
    const inv = invMat(W);
    for (const p of sc.meshes[n.mesh].prims) {
      const nv = p.pos.length / 3, pos = new Float32Array(nv * 3), nor = p.nor ? new Float32Array(nv * 3) : null;
      for (let i = 0; i < nv; i++) {
        const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2];
        pos[i * 3] = W[0] * x + W[4] * y + W[8] * z + W[12]; pos[i * 3 + 1] = W[1] * x + W[5] * y + W[9] * z + W[13]; pos[i * 3 + 2] = W[2] * x + W[6] * y + W[10] * z + W[14];
        if (nor) {
          const a = p.nor[i * 3], b = p.nor[i * 3 + 1], c = p.nor[i * 3 + 2];
          let nx = inv[0] * a + inv[1] * b + inv[2] * c, ny = inv[4] * a + inv[5] * b + inv[6] * c, nz = inv[8] * a + inv[9] * b + inv[10] * c;
          const l = Math.hypot(nx, ny, nz) || 1; nor[i * 3] = nx / l; nor[i * 3 + 1] = ny / l; nor[i * 3 + 2] = nz / l;
        }
      }
      out.push({ name: n.name, pos, nor, uv: p.uv, col: p.col, idx: p.idx, mat: p.mat });
    }
  });
  return out;
}
function oneScene(name, prims, materials = [], textures = []) {
  const sc = newScene(name); sc.materials = materials; sc.textures = textures;
  sc.meshes.push({ name, prims });
  addNode(sc, { name, mesh: 0 });
  return sc;
}

// ---------- OBJ ----------
export function readOBJ(bytes, extra = {}) {
  const txt = td.decode(bytes).split(/\r?\n/);
  const P = [], N = [], T = [];
  const sc = newScene('Model');
  // materials from mtl
  const mats = {}; const texIdx = {};
  const loadMtl = (name) => {
    const f = extra[name] || extra[name.split('/').pop()]; if (!f) return;
    let cur = null;
    for (const raw of td.decode(f).split(/\r?\n/)) {
      const l = raw.trim().split(/\s+/);
      if (l[0] === 'newmtl') { sc.materials.push({ name: l.slice(1).join(' '), color: [0.8, 0.8, 0.8, 1], tex: -1, doubleSided: true }); cur = sc.materials.length - 1; mats[l.slice(1).join(' ')] = cur; }
      else if (cur !== null && l[0] === 'Kd') sc.materials[cur].color = [+l[1], +l[2], +l[3], sc.materials[cur].color[3]];
      else if (cur !== null && l[0] === 'd') sc.materials[cur].color[3] = +l[1];
      else if (cur !== null && l[0] === 'map_Kd') {
        const fn = l[l.length - 1]; const tf = extra[fn] || extra[fn.split(/[\\/]/).pop()];
        if (tf) { if (texIdx[fn] === undefined) { sc.textures.push({ name: fn.split(/[\\/]/).pop(), mime: /\.jpe?g$/i.test(fn) ? 'image/jpeg' : 'image/png', data: tf }); texIdx[fn] = sc.textures.length - 1; } sc.materials[cur].tex = texIdx[fn]; }
      }
    }
  };
  const groups = new Map(); let curMat = -1, curName = 'Model';
  const grp = () => { const k = curName + '|' + curMat; let g = groups.get(k); if (!g) { g = { name: curName, mat: curMat, pos: [], nor: [], uv: [], idx: [], map: new Map() }; groups.set(k, g); } return g; };
  for (const raw of txt) {
    const l = raw.trim(); if (!l || l[0] === '#') continue;
    const s = l.split(/\s+/);
    switch (s[0]) {
      case 'v': P.push([+s[1], +s[2], +s[3]]); break;
      case 'vn': N.push([+s[1], +s[2], +s[3]]); break;
      case 'vt': T.push([+s[1], +s[2]]); break;
      case 'mtllib': loadMtl(s.slice(1).join(' ')); break;
      case 'usemtl': curMat = mats[s.slice(1).join(' ')] ?? -1; break;
      case 'o': case 'g': curName = s.slice(1).join(' ') || 'Model'; break;
      case 'f': {
        const g = grp(); const ids = [];
        for (let k = 1; k < s.length; k++) {
          const [a, b, c] = s[k].split('/');
          const vi = (+a < 0 ? P.length + +a : +a - 1), ti = b ? (+b < 0 ? T.length + +b : +b - 1) : -1, ni = c ? (+c < 0 ? N.length + +c : +c - 1) : -1;
          const key = vi + '/' + ti + '/' + ni; let id = g.map.get(key);
          if (id === undefined) { id = g.pos.length / 3; g.map.set(key, id); g.pos.push(...P[vi]); if (ni >= 0) g.nor.push(...N[ni]); else g.nor.push(0, 0, 0); g.uv.push(ti >= 0 ? T[ti][0] : 0, ti >= 0 ? T[ti][1] : 0); }
          ids.push(id);
        }
        for (let k = 1; k < ids.length - 1; k++) g.idx.push(ids[0], ids[k], ids[k + 1]);
      }
    }
  }
  groups.forEach((g) => {
    const pos = Float32Array.from(g.pos), idx = Uint32Array.from(g.idx);
    const hasN = g.nor.some((v) => v !== 0);
    sc.meshes.push({ name: g.name, prims: [{ pos, nor: hasN ? Float32Array.from(g.nor) : computeNormals(pos, idx), uv: Float32Array.from(g.uv), col: null, idx, mat: g.mat }] });
    addNode(sc, { name: g.name, mesh: sc.meshes.length - 1 });
  });
  return sc;
}
export function writeOBJ(sc, base = 'model') {
  const prims = flatten(sc); let o = `# every-conv\nmtllib ${base}.mtl\n`;
  let vo = 1, to = 1, no = 1;
  prims.forEach((p, i) => {
    o += `o ${p.name.replace(/\s/g, '_')}_${i}\n`;
    for (let k = 0; k < p.pos.length; k += 3) o += `v ${f6(p.pos[k])} ${f6(p.pos[k + 1])} ${f6(p.pos[k + 2])}\n`;
    if (p.uv) for (let k = 0; k < p.uv.length; k += 2) o += `vt ${f6(p.uv[k])} ${f6(p.uv[k + 1])}\n`;
    if (p.nor) for (let k = 0; k < p.nor.length; k += 3) o += `vn ${f6(p.nor[k])} ${f6(p.nor[k + 1])} ${f6(p.nor[k + 2])}\n`;
    o += p.mat >= 0 ? `usemtl ${sc.materials[p.mat].name.replace(/\s/g, '_')}\n` : '';
    for (let t = 0; t < p.idx.length; t += 3) {
      const f = [0, 1, 2].map((k) => { const v = p.idx[t + k]; return `${v + vo}/${p.uv ? v + to : ''}/${p.nor ? v + no : ''}`; });
      o += `f ${f.join(' ')}\n`;
    }
    vo += p.pos.length / 3; if (p.uv) to += p.uv.length / 2; if (p.nor) no += p.nor.length / 3;
  });
  let m = '# every-conv\n'; const files = {};
  sc.materials.forEach((mt) => { m += `newmtl ${mt.name.replace(/\s/g, '_')}\nKd ${mt.color.slice(0, 3).map(f6).join(' ')}\nd ${f6(mt.color[3] ?? 1)}\n`; if (mt.tex >= 0) { const t = sc.textures[mt.tex]; const fn = t.name; m += `map_Kd ${fn}\n`; files[fn] = t.data; } m += '\n'; });
  return { obj: te.encode(o), mtl: te.encode(m), textures: files };
}

// ---------- STL ----------
export function readSTL(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = dv.byteLength >= 84 ? dv.getUint32(80, true) : 0;
  const pos = [];
  if (dv.byteLength === 84 + n * 50 && n > 0) {
    for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; for (let k = 0; k < 9; k++) pos.push(dv.getFloat32(o + k * 4, true)); }
  } else {
    const re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g; const s = td.decode(bytes); let m;
    while ((m = re.exec(s))) pos.push(+m[1], +m[2], +m[3]);
  }
  const p = Float32Array.from(pos), idx = Uint32Array.from({ length: p.length / 3 }, (_, i) => i);
  return oneScene('Model', [{ pos: p, nor: computeNormals(p, idx), uv: null, col: null, idx, mat: -1 }]);
}
export function writeSTL(sc) {
  const prims = flatten(sc); let nt = 0; prims.forEach((p) => (nt += p.idx.length / 3));
  const out = new Uint8Array(84 + nt * 50), dv = new DataView(out.buffer); out.set(te.encode('every-conv'), 0); dv.setUint32(80, nt, true);
  let o = 84;
  for (const p of prims) for (let t = 0; t < p.idx.length; t += 3) {
    const a = p.idx[t] * 3, b = p.idx[t + 1] * 3, c = p.idx[t + 2] * 3, P = p.pos;
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1;
    [nx / l, ny / l, nz / l, P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2]].forEach((v, k) => dv.setFloat32(o + k * 4, v, true));
    o += 50;
  }
  return out;
}

// ---------- PLY ----------
export function readPLY(bytes) {
  const head = td.decode(bytes.subarray(0, Math.min(bytes.length, 8192)));
  const he = head.indexOf('end_header'); if (he < 0) throw new Error('Bad PLY');
  const hl = head.slice(0, he).split(/\r?\n/); let dataStart = he + 'end_header'.length; while (bytes[dataStart] === 13 || bytes[dataStart] === 10) { dataStart++; if (bytes[dataStart - 1] === 10) break; }
  const fmt = (hl.find((l) => l.startsWith('format')) || '').split(/\s+/)[1];
  const els = []; for (const l of hl) { const s = l.trim().split(/\s+/); if (s[0] === 'element') els.push({ name: s[1], n: +s[2], props: [] }); else if (s[0] === 'property') els[els.length - 1].props.push(s[1] === 'list' ? { list: true, ct: s[2], it: s[3], name: s[4] } : { type: s[1], name: s[2] }); }
  const SZ = { char: 1, uchar: 1, int8: 1, uint8: 1, short: 2, ushort: 2, int16: 2, uint16: 2, int: 4, uint: 4, int32: 4, uint32: 4, float: 4, float32: 4, double: 8, float64: 8 };
  const verts = [], faces = [];
  if (fmt === 'ascii') {
    const toks = td.decode(bytes.subarray(dataStart)).split(/\s+/).filter(Boolean); let q = 0;
    for (const e of els) for (let i = 0; i < e.n; i++) {
      const row = {};
      for (const p of e.props) { if (p.list) { const c = +toks[q++]; row[p.name] = Array.from({ length: c }, () => +toks[q++]); } else row[p.name] = +toks[q++]; }
      (e.name === 'vertex' ? verts : e.name === 'face' ? faces : []).push(row);
    }
  } else {
    const le = fmt === 'binary_little_endian'; const dv = new DataView(bytes.buffer, bytes.byteOffset + dataStart);
    let o = 0;
    const rd = (t) => { const f = { char: 'getInt8', int8: 'getInt8', uchar: 'getUint8', uint8: 'getUint8', short: 'getInt16', int16: 'getInt16', ushort: 'getUint16', uint16: 'getUint16', int: 'getInt32', int32: 'getInt32', uint: 'getUint32', uint32: 'getUint32', float: 'getFloat32', float32: 'getFloat32', double: 'getFloat64', float64: 'getFloat64' }[t]; const v = dv[f](o, le); o += SZ[t]; return v; };
    for (const e of els) for (let i = 0; i < e.n; i++) {
      const row = {};
      for (const p of e.props) { if (p.list) { const c = rd(p.ct); row[p.name] = Array.from({ length: c }, () => rd(p.it)); } else row[p.name] = rd(p.type); }
      (e.name === 'vertex' ? verts : e.name === 'face' ? faces : []).push(row);
    }
  }
  const nv = verts.length, pos = new Float32Array(nv * 3); let nor = null, uv = null, col = null;
  const v0 = verts[0] || {};
  if ('nx' in v0) nor = new Float32Array(nv * 3); if ('s' in v0 || 'u' in v0 || 'texture_u' in v0) uv = new Float32Array(nv * 2); if ('red' in v0) col = new Float32Array(nv * 4);
  verts.forEach((v, i) => {
    pos.set([v.x, v.y, v.z], i * 3); if (nor) nor.set([v.nx, v.ny, v.nz], i * 3);
    if (uv) uv.set([v.s ?? v.u ?? v.texture_u, v.t ?? v.v ?? v.texture_v], i * 2);
    if (col) col.set([v.red / 255, v.green / 255, v.blue / 255, (v.alpha ?? 255) / 255], i * 4);
  });
  const idx = [];
  for (const f of faces) { const l = f.vertex_indices || f.vertex_index || []; for (let k = 1; k < l.length - 1; k++) idx.push(l[0], l[k], l[k + 1]); }
  const I = Uint32Array.from(idx);
  return oneScene('Model', [{ pos, nor: nor || computeNormals(pos, I), uv, col, idx: I, mat: -1 }]);
}
export function writePLY(sc) {
  const prims = flatten(sc); let nv = 0, nt = 0; prims.forEach((p) => { nv += p.pos.length / 3; nt += p.idx.length / 3; });
  const head = `ply\nformat binary_little_endian 1.0\ncomment every-conv\nelement vertex ${nv}\nproperty float x\nproperty float y\nproperty float z\nproperty float nx\nproperty float ny\nproperty float nz\nproperty float s\nproperty float t\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nproperty uchar alpha\nelement face ${nt}\nproperty list uchar int vertex_indices\nend_header\n`;
  const h = te.encode(head), out = new Uint8Array(h.length + nv * 36 + nt * 13), dv = new DataView(out.buffer); out.set(h); let o = h.length, base = 0;
  for (const p of prims) {
    const m = p.mat >= 0 ? sc.materials[p.mat].color : [1, 1, 1, 1];
    for (let i = 0; i < p.pos.length / 3; i++) {
      [p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2], p.nor ? p.nor[i * 3] : 0, p.nor ? p.nor[i * 3 + 1] : 0, p.nor ? p.nor[i * 3 + 2] : 0, p.uv ? p.uv[i * 2] : 0, p.uv ? p.uv[i * 2 + 1] : 0].forEach((v, k) => dv.setFloat32(o + k * 4, v, true));
      o += 32; const c = p.col ? [p.col[i * 4], p.col[i * 4 + 1], p.col[i * 4 + 2], p.col[i * 4 + 3]] : m;
      for (let k = 0; k < 4; k++) out[o++] = Math.round(Math.min(1, c[k] ?? 1) * 255);
    }
    base += 0;
  }
  base = 0;
  for (const p of prims) { for (let t = 0; t < p.idx.length; t += 3) { out[o++] = 3; for (let k = 0; k < 3; k++) { dv.setInt32(o, p.idx[t + k] + base, true); o += 4; } } base += p.pos.length / 3; }
  return out;
}

// ---------- 3MF ----------
export async function read3MF(bytes, JSZip) {
  const zip = await JSZip.loadAsync(bytes);
  const name = Object.keys(zip.files).find((n) => /3D\/.*\.model$/i.test(n));
  if (!name) throw new Error('No 3D model in 3MF');
  const xml = await zip.files[name].async('string');
  const pos = [], idx = [];
  const re = /<vertex\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"|<triangle\s+v1="(\d+)"\s+v2="(\d+)"\s+v3="(\d+)"/g; let m;
  const attr = (s, k) => { const r = new RegExp('\\b' + k + '="([^"]*)"').exec(s); return r ? r[1] : null; };
  const verts = /<vertex\b[^>]*>/g, tris = /<triangle\b[^>]*>/g;
  while ((m = verts.exec(xml))) pos.push(+attr(m[0], 'x'), +attr(m[0], 'y'), +attr(m[0], 'z'));
  while ((m = tris.exec(xml))) idx.push(+attr(m[0], 'v1'), +attr(m[0], 'v2'), +attr(m[0], 'v3'));
  const unit = (/unit="([^"]+)"/.exec(xml) || [])[1] || 'millimeter'; const k = { micron: 1e-6, millimeter: 1e-3, centimeter: 1e-2, meter: 1, inch: 0.0254, foot: 0.3048 }[unit] ?? 1e-3;
  const p = Float32Array.from(pos, (v) => v * k), I = Uint32Array.from(idx);
  return oneScene('Model', [{ pos: p, nor: computeNormals(p, I), uv: null, col: null, idx: I, mat: -1 }]);
}
export async function write3MF(sc, JSZip) {
  const prims = flatten(sc); let objs = '', items = '', id = 1;
  for (const p of prims) {
    let v = '', t = '';
    for (let i = 0; i < p.pos.length; i += 3) v += `<vertex x="${f6(p.pos[i])}" y="${f6(p.pos[i + 1])}" z="${f6(p.pos[i + 2])}"/>`;
    for (let i = 0; i < p.idx.length; i += 3) t += `<triangle v1="${p.idx[i]}" v2="${p.idx[i + 1]}" v3="${p.idx[i + 2]}"/>`;
    objs += `<object id="${id}" type="model"><mesh><vertices>${v}</vertices><triangles>${t}</triangles></mesh></object>`; items += `<item objectid="${id}"/>`; id++;
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?><model unit="meter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>${objs}</resources><build>${items}</build></model>`;
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  z.file('3D/3dmodel.model', model);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

// ---------- DAE (Collada, static geometry) writer ----------
export function writeDAE(sc) {
  const prims = flatten(sc); const esc = (s) => String(s).replace(/[<&>"]/g, '_');
  let imgs = '', effs = '', mats = '', geos = '', nodes = '';
  sc.textures.forEach((t, i) => { imgs += `<image id="img${i}"><init_from>${esc(t.name)}</init_from></image>`; });
  sc.materials.forEach((m, i) => {
    const c = m.color.map(f6).join(' ');
    effs += `<effect id="eff${i}"><profile_COMMON>${m.tex >= 0 ? `<newparam sid="s${i}"><surface type="2D"><init_from>img${m.tex}</init_from></surface></newparam><newparam sid="sp${i}"><sampler2D><source>s${i}</source></sampler2D></newparam>` : ''}<technique sid="common"><lambert><diffuse>${m.tex >= 0 ? `<texture texture="sp${i}" texcoord="UV"/>` : `<color>${c}</color>`}</diffuse></lambert></technique></profile_COMMON></effect>`;
    mats += `<material id="mat${i}" name="${esc(m.name)}"><instance_effect url="#eff${i}"/></material>`;
  });
  prims.forEach((p, i) => {
    const nv = p.pos.length / 3; let inputs = `<input semantic="VERTEX" source="#v${i}" offset="0"/>`; let src = `<source id="p${i}"><float_array id="pa${i}" count="${p.pos.length}">${Array.from(p.pos, f6).join(' ')}</float_array><technique_common><accessor source="#pa${i}" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`;
    if (p.nor) { src += `<source id="n${i}"><float_array id="na${i}" count="${p.nor.length}">${Array.from(p.nor, f6).join(' ')}</float_array><technique_common><accessor source="#na${i}" count="${nv}" stride="3"><param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/></accessor></technique_common></source>`; inputs += `<input semantic="NORMAL" source="#n${i}" offset="0"/>`; }
    if (p.uv) { src += `<source id="t${i}"><float_array id="ta${i}" count="${p.uv.length}">${Array.from(p.uv, f6).join(' ')}</float_array><technique_common><accessor source="#ta${i}" count="${nv}" stride="2"><param name="S" type="float"/><param name="T" type="float"/></accessor></technique_common></source>`; inputs += `<input semantic="TEXCOORD" source="#t${i}" offset="0" set="0"/>`; }
    geos += `<geometry id="g${i}" name="${esc(p.name)}"><mesh>${src}<vertices id="v${i}"><input semantic="POSITION" source="#p${i}"/></vertices><triangles count="${p.idx.length / 3}"${p.mat >= 0 ? ` material="m${i}"` : ''}>${inputs}<p>${Array.from(p.idx).join(' ')}</p></triangles></mesh></geometry>`;
    nodes += `<node id="n_${i}" name="${esc(p.name)}"><instance_geometry url="#g${i}">${p.mat >= 0 ? `<bind_material><technique_common><instance_material symbol="m${i}" target="#mat${p.mat}"><bind_vertex_input semantic="UV" input_semantic="TEXCOORD" input_set="0"/></instance_material></technique_common></bind_material>` : ''}</instance_geometry></node>`;
  });
  return te.encode(`<?xml version="1.0" encoding="utf-8"?><COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1"><asset><created>2026-01-01T00:00:00</created><modified>2026-01-01T00:00:00</modified><up_axis>Y_UP</up_axis></asset><library_images>${imgs}</library_images><library_effects>${effs}</library_effects><library_materials>${mats}</library_materials><library_geometries>${geos}</library_geometries><library_visual_scenes><visual_scene id="Scene">${nodes}</visual_scene></library_visual_scenes><scene><instance_visual_scene url="#Scene"/></scene></COLLADA>`);
}

// ---------- FBX (ASCII 7.4, static meshes) writer ----------
export function writeFBX(sc) {
  const prims = flatten(sc); let uid = 1000; const next = () => ++uid;
  let defs = 0, objs = '', conn = '';
  const matId = sc.materials.map(() => next());
  sc.materials.forEach((m, i) => { objs += `\tMaterial: ${matId[i]}, "Material::${m.name}", "" {\n\t\tVersion: 102\n\t\tShadingModel: "lambert"\n\t\tProperties70: {\n\t\t\tP: "DiffuseColor", "Color", "", "A",${m.color.slice(0, 3).map(f6).join(',')}\n\t\t}\n\t}\n`; });
  prims.forEach((p) => {
    const gid = next(), mid = next();
    const verts = Array.from(p.pos, f6).join(','); const poly = []; for (let t = 0; t < p.idx.length; t += 3) poly.push(p.idx[t], p.idx[t + 1], -p.idx[t + 2] - 1);
    objs += `\tGeometry: ${gid}, "Geometry::${p.name}", "Mesh" {\n\t\tVertices: *${p.pos.length} {\n\t\t\ta: ${verts}\n\t\t}\n\t\tPolygonVertexIndex: *${poly.length} {\n\t\t\ta: ${poly.join(',')}\n\t\t}\n\t\tGeometryVersion: 124\n`;
    if (p.nor) { const n = []; for (let t = 0; t < p.idx.length; t++) n.push(f6(p.nor[p.idx[t] * 3]), f6(p.nor[p.idx[t] * 3 + 1]), f6(p.nor[p.idx[t] * 3 + 2])); objs += `\t\tLayerElementNormal: 0 {\n\t\t\tVersion: 101\n\t\t\tName: ""\n\t\t\tMappingInformationType: "ByPolygonVertex"\n\t\t\tReferenceInformationType: "Direct"\n\t\t\tNormals: *${n.length} {\n\t\t\t\ta: ${n.join(',')}\n\t\t\t}\n\t\t}\n`; }
    if (p.uv) { const u = []; for (let t = 0; t < p.idx.length; t++) u.push(f6(p.uv[p.idx[t] * 2]), f6(p.uv[p.idx[t] * 2 + 1])); objs += `\t\tLayerElementUV: 0 {\n\t\t\tVersion: 101\n\t\t\tName: "UVMap"\n\t\t\tMappingInformationType: "ByPolygonVertex"\n\t\t\tReferenceInformationType: "Direct"\n\t\t\tUV: *${u.length} {\n\t\t\t\ta: ${u.join(',')}\n\t\t\t}\n\t\t}\n`; }
    objs += `\t\tLayerElementMaterial: 0 {\n\t\t\tVersion: 101\n\t\t\tName: ""\n\t\t\tMappingInformationType: "AllSame"\n\t\t\tReferenceInformationType: "IndexToDirect"\n\t\t\tMaterials: *1 {\n\t\t\t\ta: 0\n\t\t\t}\n\t\t}\n\t\tLayer: 0 {\n\t\t\tVersion: 100\n\t\t\tLayerElement: {\n\t\t\t\tType: "LayerElementNormal"\n\t\t\t\tTypedIndex: 0\n\t\t\t}\n\t\t\tLayerElement: {\n\t\t\t\tType: "LayerElementMaterial"\n\t\t\t\tTypedIndex: 0\n\t\t\t}\n\t\t\tLayerElement: {\n\t\t\t\tType: "LayerElementUV"\n\t\t\t\tTypedIndex: 0\n\t\t\t}\n\t\t}\n\t}\n`;
    objs += `\tModel: ${mid}, "Model::${p.name}", "Mesh" {\n\t\tVersion: 232\n\t\tProperties70: {\n\t\t}\n\t}\n`;
    conn += `\tC: "OO",${gid},${mid}\n\tC: "OO",${mid},0\n`; if (p.mat >= 0) conn += `\tC: "OO",${matId[p.mat]},${mid}\n`; defs += 2;
  });
  return te.encode(`; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n\tCreator: "every-conv"\n}\nGlobalSettings:  {\n\tVersion: 1000\n\tProperties70:  {\n\t\tP: "UpAxis", "int", "Integer", "",1\n\t\tP: "UpAxisSign", "int", "Integer", "",1\n\t\tP: "FrontAxis", "int", "Integer", "",2\n\t\tP: "FrontAxisSign", "int", "Integer", "",1\n\t\tP: "CoordAxis", "int", "Integer", "",0\n\t\tP: "CoordAxisSign", "int", "Integer", "",1\n\t\tP: "UnitScaleFactor", "double", "Number", "",100\n\t}\n}\nDefinitions:  {\n\tVersion: 100\n\tCount: ${defs + sc.materials.length + 1}\n}\nObjects:  {\n${objs}}\nConnections:  {\n${conn}}\n`);
}

// ---------- Blockbench .bbmodel ----------
export function readBBMODEL(bytes) {
  const d = JSON.parse(td.decode(bytes));
  const sc = newScene(d.name || 'Model');
  const resW = d.resolution?.width || d.texture_width || 16, resH = d.resolution?.height || d.texture_height || 16;
  (d.textures || []).forEach((t, i) => {
    const src = t.source || ''; const b64 = src.slice(src.indexOf(',') + 1);
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    sc.textures.push({ name: t.name || 'texture' + i + '.png', mime: /jpeg/.test(src.slice(0, 30)) ? 'image/jpeg' : 'image/png', data: u });
    sc.materials.push({ name: (t.name || 'texture' + i).replace(/\.\w+$/, ''), color: [1, 1, 1, 1], tex: i, doubleSided: true });
  });
  const S = 1 / 16;
  const rotNode = (o) => { const r = (o.rotation || [0, 0, 0]).map((v) => v * Math.PI / 180); const [x, y, z] = r.map((v) => v / 2); const c = Math.cos, s = Math.sin; return quatMul(quatMul([0, 0, s(z), c(z)], [0, s(y), 0, c(y)]), [s(x), 0, 0, c(x)]); };
  const elems = new Map((d.elements || []).map((e) => [e.uuid, e]));
  const rootN = addNode(sc, { name: sc.name, r: [0, 1, 0, 0] }); // Blockbench front is -Z; glTF front is +Z
  const buildEl = (e, parent, parentOrigin) => {
    const origin = (e.origin || [0, 0, 0]);
    const rel = [(origin[0] - parentOrigin[0]) * S, (origin[1] - parentOrigin[1]) * S, (origin[2] - parentOrigin[2]) * S];
    const n = addNode(sc, { name: e.name || e.type, parent, t: rel, r: rotNode(e) });
    const prims = [];
    const key = (tex) => (tex === null || tex === undefined ? -1 : tex);
    const mk = () => ({ pos: [], uv: [], idx: [], mat: -1 });
    const byTex = new Map(); const getP = (t) => { const k = key(t); if (!byTex.has(k)) { const p = mk(); p.mat = k; byTex.set(k, p); prims.push(p); } return byTex.get(k); };
    const quad = (p, v, uvr) => { const b = p.pos.length / 3; v.forEach((q) => p.pos.push((q[0] - origin[0]) * S, (q[1] - origin[1]) * S, (q[2] - origin[2]) * S)); const [u0, v0, u1, v1] = uvr; [[u0, v1], [u0, v0], [u1, v0], [u1, v1]].forEach(([u, w]) => p.uv.push(u / resW, 1 - w / resH)); p.idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
    if (e.type === 'cube' || !e.type) {
      const [x0, y0, z0] = e.from, [x1, y1, z1] = e.to, inf = e.inflate || 0;
      const a = [x0 - inf, y0 - inf, z0 - inf], b = [x1 + inf, y1 + inf, z1 + inf];
      const F = {
        north: [[b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], a[2]]],
        south: [[a[0], a[1], b[2]], [a[0], b[1], b[2]], [b[0], b[1], b[2]], [b[0], a[1], b[2]]],
        east: [[b[0], a[1], b[2]], [b[0], b[1], b[2]], [b[0], b[1], a[2]], [b[0], a[1], a[2]]],
        west: [[a[0], a[1], a[2]], [a[0], b[1], a[2]], [a[0], b[1], b[2]], [a[0], a[1], b[2]]],
        up: [[a[0], b[1], b[2]], [a[0], b[1], a[2]], [b[0], b[1], a[2]], [b[0], b[1], b[2]]],
        down: [[a[0], a[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], a[1], a[2]]],
      };
      for (const [fn, fv] of Object.entries(e.faces || {})) { if (!F[fn] || fv.texture === null || !fv.uv) continue; quad(getP(fv.texture), F[fn], fv.uv); }
    } else if (e.type === 'mesh') {
      for (const f of Object.values(e.faces || {})) {
        const ids = f.vertices; if (!ids || ids.length < 3) continue;
        const p = getP(f.texture); const b = p.pos.length / 3;
        ids.forEach((id) => { const v = e.vertices[id]; p.pos.push((v[0] + origin[0] - origin[0]) * S + (0) , v[1] * S, v[2] * S); const uv = f.uv?.[id] || [0, 0]; p.uv.push(uv[0] / resW, 1 - uv[1] / resH); });
        for (let k = 1; k < ids.length - 1; k++) p.idx.push(b, b + k, b + k + 1);
      }
    }
    const good = prims.filter((p) => p.idx.length);
    if (good.length) {
      sc.meshes.push({ name: e.name || 'mesh', prims: good.map((p) => { const pos = Float32Array.from(p.pos), idx = Uint32Array.from(p.idx); return { pos, nor: computeNormals(pos, idx), uv: Float32Array.from(p.uv), col: null, idx, mat: p.mat }; }) });
      sc.nodes[n].mesh = sc.meshes.length - 1;
    }
    return n;
  };
  const walk = (list, parent, parentOrigin) => {
    for (const item of list || []) {
      if (typeof item === 'string') { const e = elems.get(item); if (e) buildEl(e, parent, parentOrigin); }
      else {
        const o = item.origin || [0, 0, 0];
        const g = addNode(sc, { name: item.name, parent, t: [(o[0] - parentOrigin[0]) * S, (o[1] - parentOrigin[1]) * S, (o[2] - parentOrigin[2]) * S], r: rotNode(item) });
        walk(item.children, g, o);
      }
    }
  };
  walk(d.outliner, rootN, [0, 0, 0]);
  return sc;
}
export function writeBBMODEL(sc) {
  const prims = flatten(sc); const S = 16;
  const textures = sc.textures.map((t, i) => { let s = ''; for (let k = 0; k < t.data.length; k += 0x8000) s += String.fromCharCode.apply(null, t.data.subarray(k, k + 0x8000)); return { path: '', name: t.name, id: String(i), source: `data:${t.mime};base64,${btoa(s)}`, render_mode: 'default', visible: true, uuid: crypto.randomUUID?.() || String(i) }; });
  const elements = [], outliner = [];
  prims.forEach((p, i) => {
    const vertices = {}, faces = {}; const ids = [];
    for (let v = 0; v < p.pos.length / 3; v++) { const id = 'v' + v.toString(36); ids.push(id); vertices[id] = [-p.pos[v * 3] * S, p.pos[v * 3 + 1] * S, -p.pos[v * 3 + 2] * S]; }
    const tex = p.mat >= 0 ? sc.materials[p.mat].tex : -1; const W = 16, H = 16;
    for (let t = 0; t < p.idx.length / 3; t++) {
      const tri = [p.idx[t * 3], p.idx[t * 3 + 2], p.idx[t * 3 + 1]];
      const uv = {}; tri.forEach((v) => { uv['v' + v.toString(36)] = p.uv ? [p.uv[v * 2] * W, (1 - p.uv[v * 2 + 1]) * H] : [0, 0]; });
      faces['f' + t.toString(36)] = { vertices: tri.map((v) => 'v' + v.toString(36)), uv, texture: tex >= 0 ? tex : null };
    }
    const uuid = (crypto.randomUUID?.() || 'e' + i);
    elements.push({ name: p.name, type: 'mesh', origin: [0, 0, 0], rotation: [0, 0, 0], export: true, visibility: true, locked: false, uuid, vertices, faces });
    outliner.push(uuid);
  });
  return te.encode(JSON.stringify({ meta: { format_version: '4.10', model_format: 'free', box_uv: false }, name: sc.name, model_identifier: '', visible_box: [1, 1, 0], variable_placeholders: '', resolution: { width: 16, height: 16 }, elements, outliner, textures }));
}

// ---------- three.js bridge (FBX / DAE / 3DS / etc. via lazily loaded loaders) ----------
export function threeToScene(root, THREE, anims = []) {
  const sc = newScene(root.name || 'Model');
  const texMap = new Map(), matMap = new Map(), nodeMap = new Map(), geoCache = new Map();
  const cnv = document.createElement('canvas');
  const toPNG = async (img) => { cnv.width = img.width; cnv.height = img.height; cnv.getContext('2d').drawImage(img, 0, 0); return new Uint8Array(await (await new Promise((r) => cnv.toBlob(r, 'image/png'))).arrayBuffer()); };
  const pending = [];
  const getMat = (m) => {
    if (!m) return -1; if (matMap.has(m)) return matMap.get(m);
    const mt = { name: m.name || 'Material', color: [...(m.color ? m.color.toArray() : [1, 1, 1]), m.opacity ?? 1], tex: -1, doubleSided: m.side === THREE.DoubleSide };
    sc.materials.push(mt); const id = sc.materials.length - 1; matMap.set(m, id);
    const img = m.map?.image; if (img && img.width) {
      if (!texMap.has(img)) { sc.textures.push({ name: (m.map.name || 'texture' + sc.textures.length) + '.png', mime: 'image/png', data: new Uint8Array(0) }); texMap.set(img, sc.textures.length - 1); const ti = sc.textures.length - 1; pending.push(toPNG(img).then((d) => { sc.textures[ti].data = d; })); }
      mt.tex = texMap.get(img);
    }
    return id;
  };
  const visit = (o, parent) => {
    const i = addNode(sc, { name: o.name || o.type, parent, t: o.position.toArray(), r: o.quaternion.toArray(), s: o.scale.toArray() });
    nodeMap.set(o, i);
    if (o.isMesh && o.geometry?.attributes?.position) {
      const g = o.geometry; let mi = geoCache.get(g + '|' + (Array.isArray(o.material) ? '' : o.material?.uuid));
      const attr = (n, c) => (g.attributes[n] ? Float32Array.from({ length: g.attributes[n].count * c }, (_, k) => g.attributes[n].array ? [g.attributes[n].getX, g.attributes[n].getY, g.attributes[n].getZ, g.attributes[n].getW][k % c].call(g.attributes[n], Math.floor(k / c)) : 0) : null);
      const pos = attr('position', 3), nor = attr('normal', 3), uv = attr('uv', 2);
      const idx = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: pos.length / 3 }, (_, k) => k);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const prims = [];
      const groups = g.groups?.length ? g.groups : [{ start: 0, count: idx.length, materialIndex: 0 }];
      for (const gr of groups) prims.push({ pos, nor: nor || computeNormals(pos, idx), uv, col: null, idx: idx.slice(gr.start, gr.start + gr.count), mat: getMat(mats[gr.materialIndex || 0]) });
      if (o.isSkinnedMesh && g.attributes.skinIndex) {
        const si = attr('skinIndex', 4), sw = attr('skinWeight', 4); prims.forEach((p) => { p.joints = Uint16Array.from(si); p.weights = sw; });
        o._skinPending = true;
      }
      sc.meshes.push({ name: o.name || 'Mesh', prims }); sc.nodes[i].mesh = sc.meshes.length - 1;
    }
    for (const c of o.children) visit(c, i);
  };
  root.updateMatrixWorld(true);
  visit(root, -1);
  root.traverse((o) => {
    if (o.isSkinnedMesh && o.skeleton) {
      const sk = { name: o.name, joints: o.skeleton.bones.map((b) => nodeMap.get(b) ?? 0), ibm: new Float32Array(o.skeleton.boneInverses.length * 16) };
      o.skeleton.boneInverses.forEach((m, k) => sk.ibm.set(m.elements, k * 16));
      sc.skins.push(sk); sc.nodes[nodeMap.get(o)].skin = sc.skins.length - 1;
    }
  });
  const byName = new Map(); nodeMap.forEach((i, o) => byName.set(o.name, i));
  for (const clip of anims) {
    const an = { name: clip.name || 'Clip', duration: clip.duration, channels: [] };
    for (const tr of clip.tracks) {
      const dot = tr.name.lastIndexOf('.'); const nn = tr.name.slice(0, dot), prop = tr.name.slice(dot + 1);
      const ni = byName.get(nn); if (ni === undefined) continue;
      const path = { position: 'translation', quaternion: 'rotation', scale: 'scale' }[prop]; if (!path) continue;
      an.channels.push({ node: ni, path, times: Float32Array.from(tr.times), values: Float32Array.from(tr.values) });
    }
    if (an.channels.length) sc.anims.push(an);
  }
  sc.ready = Promise.all(pending);
  return sc;
}
