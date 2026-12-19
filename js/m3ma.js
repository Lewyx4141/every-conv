// ".3ma" files of the mobile "3D Modeling App: Sculpt & Draw": plain JSON, integers scaled by preciseFactor.
import { newScene, addNode, flipQ, flipV, composeMat, nodeWorld, bounds, computeNormals } from './ir.js';

const s2l = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const l2s = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

export function read3ma(bytes) {
  const d = JSON.parse(new TextDecoder().decode(bytes));
  if (!d.meshes) throw new Error('Not a .3ma file (no meshes)');
  const sc = newScene(d.fileName || 'Model');
  d.meshes.forEach((m, mi) => {
    const pf = m.preciseFactor || 10000;
    const P = m._positions, tri = m.triangles, posIdx = m._posIndexis;
    const hasN = m.hasNormals && m._normals?.length, hasUV = m.hasUVs && m._uvs?.length, hasC = m.hasColors && m._colorsHtml?.length;
    const map = new Map(), pos = [], nor = [], uv = [], col = [], idx = [];
    for (let i = 0; i < tri.length; i++) {
      const c = tri[i];
      const pi = posIdx[c];
      const key = c;
      // dedupe on identical corner attributes
      const x = P[pi * 3] / pf, y = P[pi * 3 + 1] / pf, z = P[pi * 3 + 2] / pf;
      const nx = hasN ? m._normals[c * 3] / pf : 0, ny = hasN ? m._normals[c * 3 + 1] / pf : 0, nz = hasN ? m._normals[c * 3 + 2] / pf : 0;
      const u = hasUV ? m._uvs[c * 2] / pf : 0, v = hasUV ? m._uvs[c * 2 + 1] / pf : 0;
      const hex = hasC ? m._colorsHtml[c] : 'CCCCCC';
      const k = pi + '|' + nx + '|' + ny + '|' + nz + '|' + u + '|' + v + '|' + hex;
      let id = map.get(k);
      if (id === undefined) {
        id = pos.length / 3; map.set(k, id);
        pos.push(-x, y, z); nor.push(-nx, ny, nz); uv.push(u, 1 - v);
        const h = String(hex).padStart(6, '0');
        col.push(s2l(parseInt(h.slice(0, 2), 16) / 255), s2l(parseInt(h.slice(2, 4), 16) / 255), s2l(parseInt(h.slice(4, 6), 16) / 255), h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1);
      }
      idx.push(id);
    }
    for (let t = 0; t < idx.length; t += 3) { const b = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = b; } // mirror -> flip winding
    const prim = { pos: Float32Array.from(pos), nor: hasN ? Float32Array.from(nor) : computeNormals(Float32Array.from(pos), Uint32Array.from(idx)), uv: hasUV ? Float32Array.from(uv) : null, col: Float32Array.from(col), idx: Uint32Array.from(idx), mat: -1 };
    sc.meshes.push({ name: 'Mesh ' + (mi + 1), prims: [prim] });
    const r = m.rotation || { x: 0, y: 0, z: 0, w: 1 };
    addNode(sc, { name: 'Mesh ' + (mi + 1), r: flipQ([r.x, r.y, r.z, r.w]), mesh: mi });
  });
  return sc;
}

export function write3ma(sc) {
  const pf = 10000, R = (v) => Math.round(v * pf);
  const cache = {};
  const meshes = [];
  sc.nodes.forEach((n, ni) => {
    if (n.mesh < 0) return;
    const W = nodeWorld(sc, ni, cache);
    for (const p of sc.meshes[n.mesh].prims) {
      const nv = p.pos.length / 3, nt = p.idx.length / 3;
      // world-space positions in Unity space (mirror X back)
      const wp = new Float32Array(nv * 3), wn = new Float32Array(nv * 3);
      for (let i = 0; i < nv; i++) {
        const x = p.pos[i * 3], y = p.pos[i * 3 + 1], z = p.pos[i * 3 + 2];
        wp[i * 3] = -(W[0] * x + W[4] * y + W[8] * z + W[12]); wp[i * 3 + 1] = W[1] * x + W[5] * y + W[9] * z + W[13]; wp[i * 3 + 2] = W[2] * x + W[6] * y + W[10] * z + W[14];
        if (p.nor) { const a = p.nor[i * 3], b = p.nor[i * 3 + 1], c = p.nor[i * 3 + 2]; wn[i * 3] = -(W[0] * a + W[4] * b + W[8] * c); wn[i * 3 + 1] = W[1] * a + W[5] * b + W[9] * c; wn[i * 3 + 2] = W[2] * a + W[6] * b + W[10] * c; }
      }
      const idx = new Uint32Array(p.idx.length);
      for (let t = 0; t < nt; t++) { idx[t * 3] = p.idx[t * 3]; idx[t * 3 + 1] = p.idx[t * 3 + 2]; idx[t * 3 + 2] = p.idx[t * 3 + 1]; }
      const normals = p.nor ? wn : computeNormals(wp, idx);
      // unique positions
      const pmap = new Map(), positions = [], vpos = new Int32Array(nv);
      for (let i = 0; i < nv; i++) {
        const k = R(wp[i * 3]) + ',' + R(wp[i * 3 + 1]) + ',' + R(wp[i * 3 + 2]);
        let id = pmap.get(k); if (id === undefined) { id = positions.length / 3; pmap.set(k, id); positions.push(R(wp[i * 3]), R(wp[i * 3 + 1]), R(wp[i * 3 + 2])); }
        vpos[i] = id;
      }
      const posIdx = [], counter = [], uvs = [], nors = [], cols = [], tris = [], facesOfTriangles = [], faces = [];
      const seen = new Map();
      const mat = p.mat >= 0 ? sc.materials[p.mat] : null;
      for (let c = 0; c < idx.length; c++) {
        const v = idx[c], pi = vpos[v];
        tris.push(c); posIdx.push(pi);
        const cnt = seen.get(pi) || 0; seen.set(pi, cnt + 1); counter.push(cnt);
        uvs.push(p.uv ? R(p.uv[v * 2]) : 0, p.uv ? R(1 - p.uv[v * 2 + 1]) : 0);
        nors.push(R(normals[v * 3]), R(normals[v * 3 + 1]), R(normals[v * 3 + 2]));
        let r = 0.8, g = 0.8, b = 0.8, a = 1;
        if (p.col) { r = l2s(p.col[v * 4]); g = l2s(p.col[v * 4 + 1]); b = l2s(p.col[v * 4 + 2]); }
        else if (mat) { r = l2s(mat.color[0]); g = l2s(mat.color[1]); b = l2s(mat.color[2]); }
        const hx = (x) => Math.max(0, Math.min(255, Math.round(x * 255))).toString(16).padStart(2, '0').toUpperCase();
        cols.push(hx(r) + hx(g) + hx(b));
      }
      for (let t = 0; t < nt; t++) { facesOfTriangles.push(t, t); faces.push({ u: [posIdx[t * 3], posIdx[t * 3 + 1], posIdx[t * 3 + 2]] }); }
      meshes.push({
        preciseFactor: pf, rotation: { x: 0.0, y: 0.0, z: 0.0, w: 1.0 },
        facesOfTriangles: Array.from({ length: nt }, (_, t) => t), triangles: tris, facesUnivertsList: faces,
        materialIndex: -1, hasMaterial: false, smoothNormals: false, primitiveType: 0, primitiveOptions: [0.0, 0.0, 0.0, 0.0],
        smoothPixels: true, planarCounts: 0, idTex: meshes.length + 1, textureScale: 1.0, displayEdgesLengths: false,
        hasNormals: true, hasColors: true, hasUVs: !!p.uv,
        _uvs: uvs, _normals: nors, _positions: positions, _colorsHtml: cols, _posIndexis: posIdx, _posCounter: counter,
      });
    }
  });
  const b = bounds(sc); const cy = (b.mn[1] + b.mx[1]) / 2, size = Math.max(b.mx[0] - b.mn[0], b.mx[1] - b.mn[1], b.mx[2] - b.mn[2]) || 1;
  const out = {
    saveVersion: 7, fileName: sc.name,
    camPivotPosition: { x: 0.0, y: cy, z: 0.0 }, camPivotRotation: { x: 20.0, y: 150.0, z: 0.0 },
    cameraPosition: { x: size * 1.2, y: cy + size * 0.6, z: -size * 2.2 },
    meshes, lights: [], hasAmbient: true,
  };
  return new TextEncoder().encode(JSON.stringify(out, (k, v) => v));
}
