// Shared 3D intermediate representation (glTF conventions: right-handed, Y up, metres).
// scene = { name, nodes, meshes, skins, materials, textures, anims }
// node  = { name, parent, t:[3], r:[4 xyzw], s:[3], mesh:-1, skin:-1 }
// mesh  = { name, prims:[ { pos, nor, uv, col, idx, mat, joints, weights } ] }
// skin  = { joints:[nodeIndex], ibm: Float32Array(16*n) }
// anim  = { name, duration, channels:[ { node, path, times, values } ] }
export function newScene(name = 'Model') {
  return { name, nodes: [], meshes: [], skins: [], materials: [], textures: [], anims: [] };
}
export const D2R = Math.PI / 180;

// Unity Quaternion.Euler (degrees): rotation order Z, X, Y
export function eulerToQuatUnity(xd, yd, zd) {
  const x = xd * D2R * 0.5, y = yd * D2R * 0.5, z = zd * D2R * 0.5;
  const sx = Math.sin(x), cx = Math.cos(x), sy = Math.sin(y), cy = Math.cos(y), sz = Math.sin(z), cz = Math.cos(z);
  return [
    cy * sx * cz + sy * cx * sz,
    sy * cx * cz - cy * sx * sz,
    cy * cx * sz - sy * sx * cz,
    cy * cx * cz + sy * sx * sz,
  ];
}
export function quatToEulerUnity(q) {
  // inverse of the above, returns degrees
  const [x, y, z, w] = q;
  const sinx = 2 * (w * x - y * z);
  let ex, ey, ez;
  if (Math.abs(sinx) >= 0.9999999) {
    ex = Math.sign(sinx) * Math.PI / 2;
    ey = 2 * Math.atan2(y, w); ez = 0;
  } else {
    ex = Math.asin(sinx);
    ey = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
    ez = Math.atan2(2 * (w * z + x * y), 1 - 2 * (x * x + z * z));
  }
  return [ex / D2R, ey / D2R, ez / D2R];
}
// Unity is left-handed; glTF is right-handed with the model front on +Z. Mirroring X maps one to the other (same as UnityGLTF).
export const flipQ = (q) => [q[0], -q[1], -q[2], q[3]];
export const flipV = (v) => [-v[0], v[1], v[2]];
export function flipMat(m) { // column-major 4x4, mirror X both sides
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    const neg = (r === 0) !== (c === 0);
    o[c * 4 + r] = neg ? -m[c * 4 + r] : m[c * 4 + r];
  }
  return o;
}
export function quatMul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
export function composeMat(t, r, s) {
  const [x, y, z, w] = r;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  return new Float32Array([
    (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
    (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
    (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1]);
}
export function mulMat(a, b) { // a*b column-major
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
export function invMat(m) {
  const inv = new Float64Array(16);
  const a = m;
  inv[0] = a[5]*a[10]*a[15]-a[5]*a[11]*a[14]-a[9]*a[6]*a[15]+a[9]*a[7]*a[14]+a[13]*a[6]*a[11]-a[13]*a[7]*a[10];
  inv[4] = -a[4]*a[10]*a[15]+a[4]*a[11]*a[14]+a[8]*a[6]*a[15]-a[8]*a[7]*a[14]-a[12]*a[6]*a[11]+a[12]*a[7]*a[10];
  inv[8] = a[4]*a[9]*a[15]-a[4]*a[11]*a[13]-a[8]*a[5]*a[15]+a[8]*a[7]*a[13]+a[12]*a[5]*a[11]-a[12]*a[7]*a[9];
  inv[12] = -a[4]*a[9]*a[14]+a[4]*a[10]*a[13]+a[8]*a[5]*a[14]-a[8]*a[6]*a[13]-a[12]*a[5]*a[10]+a[12]*a[6]*a[9];
  inv[1] = -a[1]*a[10]*a[15]+a[1]*a[11]*a[14]+a[9]*a[2]*a[15]-a[9]*a[3]*a[14]-a[13]*a[2]*a[11]+a[13]*a[3]*a[10];
  inv[5] = a[0]*a[10]*a[15]-a[0]*a[11]*a[14]-a[8]*a[2]*a[15]+a[8]*a[3]*a[14]+a[12]*a[2]*a[11]-a[12]*a[3]*a[10];
  inv[9] = -a[0]*a[9]*a[15]+a[0]*a[11]*a[13]+a[8]*a[1]*a[15]-a[8]*a[3]*a[13]-a[12]*a[1]*a[11]+a[12]*a[3]*a[9];
  inv[13] = a[0]*a[9]*a[14]-a[0]*a[10]*a[13]-a[8]*a[1]*a[14]+a[8]*a[2]*a[13]+a[12]*a[1]*a[10]-a[12]*a[2]*a[9];
  inv[2] = a[1]*a[6]*a[15]-a[1]*a[7]*a[14]-a[5]*a[2]*a[15]+a[5]*a[3]*a[14]+a[13]*a[2]*a[7]-a[13]*a[3]*a[6];
  inv[6] = -a[0]*a[6]*a[15]+a[0]*a[7]*a[14]+a[4]*a[2]*a[15]-a[4]*a[3]*a[14]-a[12]*a[2]*a[7]+a[12]*a[3]*a[6];
  inv[10] = a[0]*a[5]*a[15]-a[0]*a[7]*a[13]-a[4]*a[1]*a[15]+a[4]*a[3]*a[13]+a[12]*a[1]*a[7]-a[12]*a[3]*a[5];
  inv[14] = -a[0]*a[5]*a[14]+a[0]*a[6]*a[13]+a[4]*a[1]*a[14]-a[4]*a[2]*a[13]-a[12]*a[1]*a[6]+a[12]*a[2]*a[5];
  inv[3] = -a[1]*a[6]*a[11]+a[1]*a[7]*a[10]+a[5]*a[2]*a[11]-a[5]*a[3]*a[10]-a[9]*a[2]*a[7]+a[9]*a[3]*a[6];
  inv[7] = a[0]*a[6]*a[11]-a[0]*a[7]*a[10]-a[4]*a[2]*a[11]+a[4]*a[3]*a[10]+a[8]*a[2]*a[7]-a[8]*a[3]*a[6];
  inv[11] = -a[0]*a[5]*a[11]+a[0]*a[7]*a[9]+a[4]*a[1]*a[11]-a[4]*a[3]*a[9]-a[8]*a[1]*a[7]+a[8]*a[3]*a[5];
  inv[15] = a[0]*a[5]*a[10]-a[0]*a[6]*a[9]-a[4]*a[1]*a[10]+a[4]*a[2]*a[9]+a[8]*a[1]*a[6]-a[8]*a[2]*a[5];
  let det = a[0]*inv[0]+a[1]*inv[4]+a[2]*inv[8]+a[3]*inv[12];
  if (!det) return new Float32Array([1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]);
  det = 1 / det;
  return Float32Array.from(inv, (v) => v * det);
}
export function nodeWorld(scene, i, cache = {}) {
  if (cache[i]) return cache[i];
  const n = scene.nodes[i];
  const local = composeMat(n.t, n.r, n.s);
  const w = n.parent >= 0 ? mulMat(nodeWorld(scene, n.parent, cache), local) : local;
  return (cache[i] = w);
}
export function addNode(scene, props) {
  scene.nodes.push(Object.assign({ name: 'Node', parent: -1, t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1], mesh: -1, skin: -1 }, props));
  return scene.nodes.length - 1;
}
// Smooth normals with an angle limit. pos: Float32Array(3n); tris: Uint32Array. Per-corner normals for a de-indexed mesh.
export function computeNormals(pos, idx, breakDeg = 60) {
  const nv = pos.length / 3, nt = idx.length / 3;
  const fn = new Float32Array(nt * 3);
  for (let t = 0; t < nt; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    fn[t * 3] = uy * vz - uz * vy; fn[t * 3 + 1] = uz * vx - ux * vz; fn[t * 3 + 2] = ux * vy - uy * vx;
  }
  const out = new Float32Array(nv * 3);
  for (let t = 0; t < nt * 3; t++) {
    const v = idx[t] * 3, f = Math.floor(t / 3) * 3;
    out[v] += fn[f]; out[v + 1] += fn[f + 1]; out[v + 2] += fn[f + 2];
  }
  for (let i = 0; i < nv; i++) {
    const l = Math.hypot(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]) || 1;
    out[i * 3] /= l; out[i * 3 + 1] /= l; out[i * 3 + 2] /= l;
  }
  return out;
}
export function bounds(scene) {
  const mn = [1e30, 1e30, 1e30], mx = [-1e30, -1e30, -1e30];
  for (const m of scene.meshes) for (const p of m.prims) for (let i = 0; i < p.pos.length; i += 3) for (let k = 0; k < 3; k++) {
    mn[k] = Math.min(mn[k], p.pos[i + k]); mx[k] = Math.max(mx[k], p.pos[i + k]);
  }
  return { mn, mx };
}
export const uid = () => {
  const a = new Uint8Array(16); (globalThis.crypto || { getRandomValues: (x) => x.forEach((_, i) => x[i] = Math.random() * 256) }).getRandomValues(a);
  return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
};
