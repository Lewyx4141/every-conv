// Prisma 3D (.prisma) reader and writer.
// A .prisma file is a zip whose first byte was changed ('PK' -> '`K').
// Inside: .meta (JSON), project.proj / content/*.pobject / clip/*.pclip (MessagePack, 4-byte magic 14 d3 82 1b), res/*.png
import { decode, encode, f32 } from './msgpack.js';
import { newScene, addNode, eulerToQuatUnity, quatToEulerUnity, flipQ, flipV, flipMat, uid } from './ir.js';

const MAGIC = [0x14, 0xd3, 0x82, 0x1b];
const J = (s) => (typeof s === 'string' ? JSON.parse(s) : s);
const propMap = (comp) => { const o = {}; for (const [k, v] of comp[1]) o[k] = v; return o; };

export async function readPrisma(bytes, JSZip, warn = () => {}) {
  const fixed = bytes.slice(); fixed[0] = 0x50; // P
  const zip = await JSZip.loadAsync(fixed);
  const files = {}; let root = '';
  for (const name of Object.keys(zip.files)) {
    if (zip.files[name].dir) continue;
    const i = name.indexOf('/'); root = name.slice(0, i + 1);
    files[name.slice(i + 1)] = zip.files[name];
  }
  const get = async (n) => new Uint8Array(await files[n].async('uint8array'));
  const projName = Object.keys(files).find((n) => n.endsWith('.proj'));
  const objName = Object.keys(files).find((n) => n.endsWith('.pobject'));
  if (!projName || !objName) throw new Error('Not a Prisma project (no .proj / .pobject)');
  const dec = async (n) => { const b = await get(n); return decode(b, 4).value; };
  const proj = await dec(projName);
  const [settings, , matList] = proj;
  const fps = (settings && settings[2]) || 30;
  const objRaw = await dec(objName);
  const [rId, nodes, meshes] = objRaw;
  const meshById = new Map();
  for (const m of meshes) meshById.set(m[0], m);

  const sc = newScene('Prisma');
  // textures + materials
  const texIdx = new Map();
  const matIdx = new Map();
  for (const m of matList) {
    const [id, name, props] = m;
    const pr = {}; for (const [k, v] of props) pr[k] = v;
    const col = pr.color ? J(pr.color) : { r: 1, g: 1, b: 1, a: 1 };
    let tex = -1;
    if (pr.texture) {
      const rel = String(pr.texture).replace(/^\.\//, '');
      if (files[rel]) {
        if (!texIdx.has(rel)) { sc.textures.push({ name: rel.split('/').pop(), mime: 'image/png', data: await get(rel) }); texIdx.set(rel, sc.textures.length - 1); }
        tex = texIdx.get(rel);
      }
    }
    sc.materials.push({ name, color: [col.r, col.g, col.b, col.a ?? 1], tex, doubleSided: pr.cullMode === 'Off' });
    matIdx.set(id, sc.materials.length - 1);
  }
  // nodes
  const nodeIdx = new Map();
  const idxOf = [];
  for (let k = 0; k < nodes.length; k++) {
    const nd = nodes[k];
    const comps = nd[2] || [];
    const tr = comps.find((c) => c[0] === 'PTransform');
    let t = [0, 0, 0], e = [0, 0, 0], s = [1, 1, 1];
    if (tr) { const p = propMap(tr); t = vec(J(p.localPosition)); e = vec(J(p.localEulerAnglesHint)); s = vec(J(p.localScale)); }
    const identity = t.every((v) => v === 0) && e.every((v) => v === 0) && s.every((v) => v === 1);
    if (k === 0 && !nd[3] && identity && !comps.some((c) => c[0] === 'PMeshRenderer')) { idxOf.push(-1); nodeIdx.set(nd[0], -1); continue; }
    const i = addNode(sc, { name: nd[1], t: flipV(t), r: flipQ(eulerToQuatUnity(...e)), s });
    sc.nodes[i]._u = { t, e, s };
    nodeIdx.set(nd[0], i); idxOf.push(i);
  }
  nodes.forEach((nd, k) => { const i = idxOf[k]; if (i < 0) return; const p = nd[3]; sc.nodes[i].parent = p && nodeIdx.has(p) ? nodeIdx.get(p) : -1; });
  // meshes
  const built = new Map();
  nodes.forEach((nd, k) => {
    const mr = (nd[2] || []).find((c) => c[0] === 'PMeshRenderer');
    if (!mr || idxOf[k] < 0) return;
    k = idxOf[k];
    const p = propMap(mr);
    const meshId = J(p.pMesh).id; const rec = meshById.get(meshId);
    if (!rec) { warn('mesh missing: ' + meshId); return; }
    const matIds = (p.materials ? J(p.materials).ids : []) || [];
    const skinned = p.isSkinned === 'True' && rec[9] && rec[10] && rec[10].length;
    const brk = parseFloat(p.normalBreakAngle ?? '60') || 60;
    const key = meshId + '|' + matIds.join(',');
    let mi = built.get(key);
    if (mi === undefined) {
      const m = buildMesh(rec, matIds.map((id) => matIdx.get(id) ?? -1), brk, !!skinned, nd[1]);
      sc.meshes.push(m); mi = sc.meshes.length - 1; built.set(key, mi);
    }
    sc.nodes[k].mesh = mi;
    if (skinned) {
      const ids = J(p.skinBones).ids;
      const joints = ids.map((id) => nodeIdx.get(id)).map((x) => (x === undefined || x < 0 ? 0 : x));
      sc.skins.push({ name: nd[1], joints, ibm: ibmFlip(rec[10]) });
      sc.nodes[k].skin = sc.skins.length - 1;
    }
  });
  // animation clips
  for (const n of Object.keys(files).filter((n) => n.endsWith('.pclip'))) {
    try { const a = clipToAnim(await dec(n), sc, nodeIdx, fps); if (a) sc.anims.push(a); } catch (e) { warn('clip skipped: ' + e.message); }
  }
  const meta = files['.meta'] ? JSON.parse(new TextDecoder().decode(await get('.meta'))) : {};
  sc.name = meta.projectName || nodes[0][1] || 'Prisma';
  for (const n of sc.nodes) { delete n._u; }
  return sc;
}
const vec = (o) => [o.x, o.y, o.z];
function ibmFlip(list) {
  const out = new Float32Array(list.length * 16);
  list.forEach((m, i) => out.set(flipMat(m), i * 16));
  return out;
}

function buildMesh(rec, matMap, breakDeg, skinned, name) {
  const [, fMat, fN, fNor, fPos, fUV, , fTri, P, W] = rec;
  const nf = fN.length;
  const off = new Uint32Array(nf + 1);
  for (let f = 0; f < nf; f++) off[f + 1] = off[f] + fN[f];
  // faces incident to each position
  const inc = new Map();
  for (let f = 0; f < nf; f++) for (let c = 0; c < fN[f]; c++) {
    const p = fPos[off[f] + c]; let a = inc.get(p); if (!a) inc.set(p, (a = [])); a.push(f);
  }
  const cosB = Math.cos(breakDeg * Math.PI / 180);
  const groups = new Map();
  let triOff = 0;
  const posOf = P;
  for (let f = 0; f < nf; f++) {
    const n = fN[f], tcount = 3 * (n - 2);
    const mat = fMat[f];
    let g = groups.get(mat);
    if (!g) groups.set(mat, (g = { pos: [], nor: [], uv: [], jt: [], wt: [], idx: [], map: new Map() }));
    const nf0 = fNor[f];
    const vertexFor = (c) => {
      const pi = fPos[off[f] + c];
      // smooth normal
      let nx = 0, ny = 0, nz = 0;
      for (const h of inc.get(pi)) {
        const hn = fNor[h];
        if (nf0[0] * hn[0] + nf0[1] * hn[1] + nf0[2] * hn[2] >= cosB) { nx += hn[0]; ny += hn[1]; nz += hn[2]; }
      }
      const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      const uv = fUV[off[f] + c];
      const key = pi + '|' + uv[0].toFixed(5) + '|' + uv[1].toFixed(5) + '|' + nx.toFixed(2) + '|' + ny.toFixed(2) + '|' + nz.toFixed(2);
      let v = g.map.get(key);
      if (v === undefined) {
        v = g.pos.length / 3; g.map.set(key, v);
        const pp = posOf[pi];
        g.pos.push(-pp[0], pp[1], pp[2]);
        g.nor.push(-nx, ny, nz);
        g.uv.push(uv[0], 1 - uv[1]);
        if (skinned) { const s = W[pi]; g.jt.push(s[0], s[1], s[2], s[3]); g.wt.push(s[4], s[5], s[6], s[7]); }
      }
      return v;
    };
    for (let k = 0; k < tcount; k += 3) {
      const a = vertexFor(fTri[triOff + k]), b = vertexFor(fTri[triOff + k + 1]), c = vertexFor(fTri[triOff + k + 2]);
      g.idx.push(a, c, b); // mirrored -> flip winding
    }
    triOff += tcount;
  }
  // (posOf is rec[8]; skin data P is rec[8] too? no: rec[8]=positions, rec[9]=skin)
  return { name, prims: [...groups.entries()].map(([m, g]) => ({
    pos: Float32Array.from(g.pos), nor: Float32Array.from(g.nor), uv: Float32Array.from(g.uv), col: null,
    idx: Uint32Array.from(g.idx), mat: matMap.length ? (matMap[Math.min(m, matMap.length - 1)] ?? -1) : -1,
    joints: skinned ? Uint16Array.from(g.jt) : null, weights: skinned ? Float32Array.from(g.wt) : null,
  })) };
}

// ---- animation ----
function evalCurve(keys, t) {
  if (!keys || !keys.length) return null;
  if (t <= keys[0][0]) return keys[0][1];
  const last = keys[keys.length - 1];
  if (t >= last[0]) return last[1];
  let i = 0; while (i + 1 < keys.length && keys[i + 1][0] < t) i++;
  const a = keys[i], b = keys[i + 1], dt = b[0] - a[0];
  const m0 = a[3], m1 = b[2];
  if (!isFinite(m0) || !isFinite(m1) || Math.abs(m0) > 1e8 || Math.abs(m1) > 1e8) return a[1];
  const s = (t - a[0]) / dt, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * a[1] + (s3 - 2 * s2 + s) * dt * m0 + (-2 * s3 + 3 * s2) * b[1] + (s3 - s2) * dt * m1;
}
function clipToAnim(c, sc, nodeIdx, fps) {
  const [, name, curves, duration] = c;
  const byNode = new Map();
  for (const k of Object.keys(curves)) {
    const [id, prop] = k.split('/');
    if (!nodeIdx.has(id) || nodeIdx.get(id) < 0) continue;
    if (prop !== 'transform.localPosition' && prop !== 'transform.localEulerAnglesHint') continue;
    let o = byNode.get(id); if (!o) byNode.set(id, (o = {}));
    o[prop === 'transform.localPosition' ? 'pos' : 'eul'] = curves[k][0].map((ax) => ax[0]);
  }
  const frames = Math.max(1, Math.ceil(duration * fps));
  const times = new Float32Array(frames + 1);
  for (let i = 0; i <= frames; i++) times[i] = Math.min(duration, i / fps);
  const anim = { name: name || 'Clip', duration, channels: [] };
  for (const [id, o] of byNode) {
    const ni = nodeIdx.get(id), u = sc.nodes[ni]._u;
    if (o.pos) {
      const v = new Float32Array((frames + 1) * 3);
      for (let i = 0; i <= frames; i++) for (let a = 0; a < 3; a++) {
        const val = evalCurve(o.pos[a], times[i]); const x = val === null ? u.t[a] : val;
        v[i * 3 + a] = a === 0 ? -x : x;
      }
      anim.channels.push({ node: ni, path: 'translation', times, values: v });
    }
    if (o.eul) {
      const v = new Float32Array((frames + 1) * 4); let prev = null;
      for (let i = 0; i <= frames; i++) {
        const e = [0, 1, 2].map((a) => { const val = evalCurve(o.eul[a], times[i]); return val === null ? u.e[a] : val; });
        let q = flipQ(eulerToQuatUnity(...e));
        if (prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0) q = q.map((x) => -x);
        prev = q; v.set(q, i * 4);
      }
      anim.channels.push({ node: ni, path: 'rotation', times, values: v });
    }
  }
  return anim.channels.length ? anim : null;
}

// ================= writer =================
const fj = (v) => { const s = String(+v); return /[.eE]|Infinity|NaN/.test(s) ? s : s + '.0'; };
const v3 = (a) => `{"x":${fj(a[0])},"y":${fj(a[1])},"z":${fj(a[2])}}`;
const q = f32;

export async function writePrisma(sc, JSZip, warn = () => {}) {
  const rootId = uid(), refId = uid(), folder = uid();
  const files = [];
  // textures
  const texPath = sc.textures.map((t, i) => {
    let n = (t.name || 'tex' + i).replace(/[^A-Za-z0-9_.-]/g, '_');
    if (!/\.(png|jpe?g)$/i.test(n)) n += t.mime === 'image/jpeg' ? '.jpg' : '.png';
    return 'res/' + (files.some((f) => f.path === 'res/' + n) ? i + '_' + n : n);
  });
  sc.textures.forEach((t, i) => files.push({ path: texPath[i], data: t.data }));
  // materials
  const matIds = sc.materials.map(() => uid());
  const matRecs = sc.materials.map((m, i) => [matIds[i], m.name, [
    ['color', `{"r":${fj(m.color[0])},"g":${fj(m.color[1])},"b":${fj(m.color[2])},"a":${fj(m.color[3] ?? 1)}}`, 'Color'],
    ['texture', m.tex >= 0 ? './' + texPath[m.tex] : null, 'Texture2D'],
    ['specular', '0', 'Single'], ['glossiness', '0', 'Single'], ['alpha', '1', 'Single'],
    ['normalMap', null, 'Texture2D'], ['specularMap', null, 'Texture2D'],
    ['pixelBlending', 'True', 'Boolean'], ['cullMode', m.doubleSided === false ? 'Back' : 'Off', 'PCullMode'],
  ], uid(), 'PShaderLit', rootId]);
  if (!sc.materials.length) { /* meshes without material get a default one */ }
  let defaultMat = null;
  const needDefault = sc.meshes.some((m) => m.prims.some((p) => p.mat < 0));
  if (needDefault) {
    defaultMat = uid();
    matRecs.push([defaultMat, 'Default', [
      ['color', '{"r":0.8,"g":0.8,"b":0.8,"a":1.0}', 'Color'], ['texture', null, 'Texture2D'], ['specular', '0', 'Single'], ['glossiness', '0', 'Single'],
      ['alpha', '1', 'Single'], ['normalMap', null, 'Texture2D'], ['specularMap', null, 'Texture2D'], ['pixelBlending', 'True', 'Boolean'], ['cullMode', 'Off', 'PCullMode'],
    ], uid(), 'PShaderLit', rootId]);
  }
  // nodes
  const ids = sc.nodes.map(() => uid());
  const isJoint = new Set(); sc.skins.forEach((s) => s.joints.forEach((j) => isJoint.add(j)));
  const meshOut = []; const meshKey = new Map();
  const nodeRecs = [];
  const transformComp = (t, r, s) => ['PTransform', [
    ['localPosition', v3(flipV(t)), 'Vector3'],
    ['localEulerAnglesHint', v3(quatToEulerUnity(flipQ(r))), 'Vector3'],
    ['localScale', v3(s), 'Vector3']]];
  nodeRecs.push([rootId, sc.name, [transformComp([0, 0, 0], [0, 0, 0, 1], [1, 1, 1])], null, true, null, refId, null, false]);
  sc.nodes.forEach((n, i) => {
    const comps = [transformComp(n.t, n.r, n.s)];
    if (isJoint.has(i)) comps.push(['PBone', []]);
    if (n.mesh >= 0) {
      const skin = n.skin >= 0 ? sc.skins[n.skin] : null;
      const key = n.mesh + '|' + n.skin;
      let mo = meshKey.get(key);
      if (!mo) { mo = buildPrismaMesh(sc.meshes[n.mesh], skin, matIds, defaultMat); mo.id = mo.rec[0]; meshKey.set(key, mo); meshOut.push(mo.rec); }
      comps.push(['PMeshRenderer', [
        ['pMesh', `{"id":"${mo.id}"}`, 'PMesh'],
        ['materials', `{"ids":[${mo.mats.map((m) => `"${m}"`).join(',')}]}`, 'PMaterial[]'],
        ['isSkinned', skin ? 'True' : 'False', 'Boolean'],
        ['normalBreakAngle', '60', 'Single'],
        ['skinBones', `{"ids":[${skin ? skin.joints.map((j) => `"${ids[j]}"`).join(',') : ''}]}`, 'PObject[]'],
        ['skinQuality', 'Bone4', 'SkinQuality']]]);
    }
    nodeRecs.push([ids[i], n.name, comps, n.parent >= 0 ? ids[n.parent] : rootId, true, null, uid(), null, false]);
  });
  files.push({ path: `content/${rootId}.pobject`, data: withMagic(encode([rootId, nodeRecs, meshOut])) });
  // clips
  const clipIds = [], clipRecs = [];
  let animTime = 0;
  for (const a of sc.anims) {
    const cid = uid(); clipIds.push(cid);
    const curves = {};
    for (const ch of a.channels) {
      if (ch.path === 'scale') { warn('Scale animation skipped'); continue; }
      const id = ids[ch.node]; const n = ch.times.length;
      if (ch.path === 'translation') {
        const ax = [0, 1, 2].map((k) => { const vals = new Float64Array(n); for (let i = 0; i < n; i++) vals[i] = flipV([ch.values[i * 3], ch.values[i * 3 + 1], ch.values[i * 3 + 2]])[k]; return [keysOf(ch.times, vals), 8, 8]; });
        curves[id + '/transform.localPosition'] = [ax, null];
      } else {
        const e = [new Float64Array(n), new Float64Array(n), new Float64Array(n)]; let prev = null;
        for (let i = 0; i < n; i++) {
          const eu = quatToEulerUnity(flipQ([ch.values[i * 4], ch.values[i * 4 + 1], ch.values[i * 4 + 2], ch.values[i * 4 + 3]]));
          if (prev) for (let k = 0; k < 3; k++) { while (eu[k] - prev[k] > 180) eu[k] -= 360; while (eu[k] - prev[k] < -180) eu[k] += 360; }
          prev = eu; for (let k = 0; k < 3; k++) e[k][i] = eu[k];
        }
        curves[id + '/transform.localEulerAnglesHint'] = [e.map((vals) => [keysOf(ch.times, vals), 8, 8]), null];
      }
    }
    const dur = a.duration || 1; animTime = Math.max(animTime, dur);
    clipRecs.push([cid, a.name, curves, q(dur), '', true, [], q(999999), null]);
    files.push({ path: `clip/${cid}.pclip`, data: withMagic(encode(clipRecs[clipRecs.length - 1])) });
  }
  const regs = sc.anims.length ? [[rootId, clipIds.map((cid, i) => [cid, sc.anims[i].name, q(0), q(0), q(sc.anims[i].duration), q(0), [], [q(0), q(0), q(0)], q(sc.anims[i].duration), true, q(0), null, [q(1), q(1), q(1)], q(1), q(999999)]),
    clipIds.flatMap((cid, i) => [[[q(0), q(0), q(0)], q(0), q(0), cid, 1], [[q(0), q(0), q(0)], q(0), q(sc.anims[i].duration), cid, 2]])]] : [];
  const proj = [
    [1280, 720, 30, q(-1), q(-1), -1, [q(0.7731), q(0.7933), q(0.8), q(1)], [q(0.6431), q(0.6863), q(0.698), q(1)], q(1), q(1)],
    [[rootId, sc.name, nodeRecs[0][2], null, true, null, refId, null, true]],
    matRecs, regs, q(0.0005)];
  files.push({ path: 'project.proj', data: withMagic(encode(proj)) });
  const meta = { projectName: sc.name, animationFormat: '', category: 'model', animationTime: animTime, referenceId: refId, usedPresets: [refId], usedClips: clipIds, usedRootContents: [rootId], projectMinutes: 0, isModelingProject: false, projectSizeInBytes: files.reduce((a, f) => a + f.data.length, 0), videoOutputDuration: 0.0, videoOutputResolution: '' };
  files.unshift({ path: '.meta', data: new TextEncoder().encode(JSON.stringify(meta)) });
  const zip = new JSZip();
  for (const f of files) zip.file(folder + '/' + f.path, f.data, { createFolders: false });
  const out = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 3 } });
  out[0] = 0x60;
  return out;
}
function withMagic(body) { const o = new Uint8Array(body.length + 4); o.set(MAGIC); o.set(body, 4); return o; }
function keysOf(times, vals) {
  const n = times.length, out = [];
  for (let i = 0; i < n; i++) {
    const sPrev = i > 0 ? (vals[i] - vals[i - 1]) / (times[i] - times[i - 1] || 1) : null;
    const sNext = i < n - 1 ? (vals[i + 1] - vals[i]) / (times[i + 1] - times[i] || 1) : null;
    const inT = sPrev ?? sNext ?? 0, outT = sNext ?? sPrev ?? 0;
    out.push([q(times[i]), q(vals[i]), q(inT), q(outT), 0, q(1 / 3), q(1 / 3)]);
  }
  return out;
}
function buildPrismaMesh(m, skin, matIds, defaultMat) {
  const posList = [], posMap = new Map(), skinRows = [];
  const fMat = [], fN = [], fNor = [], fPos = [], fUV = [], fTwin = [], fTri = [];
  const mats = [];
  const edge = new Map();
  let face = 0;
  m.prims.forEach((p, pi) => {
    mats.push(p.mat >= 0 ? matIds[p.mat] : defaultMat);
    const vmap = new Int32Array(p.pos.length / 3);
    for (let v = 0; v < vmap.length; v++) {
      const x = -p.pos[v * 3], y = p.pos[v * 3 + 1], z = p.pos[v * 3 + 2];
      const k = x + ',' + y + ',' + z;
      let id = posMap.get(k);
      if (id === undefined) {
        id = posList.length; posMap.set(k, id); posList.push([q(x), q(y), q(z)]);
        if (skin && p.joints) {
          const j = p.joints, w = p.weights, b = v * 4;
          skinRows.push([j[b], j[b + 1], j[b + 2], j[b + 3], q(w[b]), q(w[b + 1]), q(w[b + 2]), q(w[b + 3])]);
        } else if (skin) skinRows.push([0, 0, 0, 0, q(1), q(0), q(0), q(0)]);
      }
      vmap[v] = id;
    }
    for (let t = 0; t < p.idx.length; t += 3) {
      const c = [p.idx[t], p.idx[t + 2], p.idx[t + 1]]; // flip winding back to Unity
      const pid = c.map((v) => vmap[v]);
      const P = pid.map((i) => posList[i].map((x) => x.v));
      const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2], vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
      if (l > 0) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
      fMat.push(pi); fN.push(3); fNor.push([q(nx), q(ny), q(nz)]);
      for (let k = 0; k < 3; k++) {
        fPos.push(pid[k]);
        fUV.push(p.uv ? [q(p.uv[c[k] * 2]), q(1 - p.uv[c[k] * 2 + 1])] : [q(0), q(0)]);
        edge.set(pid[k] + '_' + pid[(k + 1) % 3], face * 100 + k);
      }
      fTri.push(0, 1, 2); face++;
    }
  });
  // twins
  for (let f = 0; f < face; f++) for (let k = 0; k < 3; k++) {
    const a = fPos[f * 3 + k], b = fPos[f * 3 + (k + 1) % 3];
    const tw = edge.get(b + '_' + a); fTwin.push(tw === undefined ? -1 : tw);
  }
  const id = uid();
  const ibm = skin ? Array.from({ length: skin.joints.length }, (_, i) => Array.from(flipMat(skin.ibm.subarray(i * 16, i * 16 + 16)), (x) => q(x))) : [];
  return { mats, rec: [id, fMat, fN, fNor, fPos, fUV, fTwin, fTri, posList, skin ? skinRows : [], ibm] };
}
