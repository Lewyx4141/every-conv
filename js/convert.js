// Format registry and conversion router.
import { JSZip, lib, three, threeLoader } from './libs.js';
import { decodeImage, encodeImage } from './imageio.js';
import { convertAudioVideo, AUDIO, VIDEO } from './media.js';
import { readDoc, writeDoc, TEXT_EXT, TABLE_EXT } from './docs.js';
import { tarPack, tarUnpack, zipPack, zipUnpack, gzip, gunzip, isGzip, nbtToJson } from './archive.js';
import { readPrisma, writePrisma } from './prisma.js';
import { read3ma, write3ma } from './m3ma.js';
import { readGLTF, writeGLB } from './gltf.js';
import * as M from './m3d.js';

const L = (s) => s.split(' ');
export const IMG_R = L('png jpg jpeg webp gif bmp avif ico svg tif tiff heic heif psd tga');
export const IMG_W = L('png jpg webp avif bmp ico gif tiff tga pdf svg');
export const AUD_R = L('mp3 wav ogg oga opus flac aac m4a wma aiff aif amr ac3 mp2 weba mka');
export const AUD_W = Object.keys(AUDIO);
export const VID_R = L('mp4 mov mkv webm avi flv wmv mpg mpeg m4v 3gp ogv ts mts');
export const VID_W = Object.keys(VIDEO);
export const D3_R = L('glb gltf obj stl ply 3mf 3ma prisma bbmodel fbx dae 3ds wrl usdz amf');
export const D3_W = L('glb gltf obj stl ply 3mf 3ma prisma bbmodel dae fbx');
export const DOC_R = [...TEXT_EXT, ...TABLE_EXT];
export const DOC_W = L('txt md html docx odt rtf epub pdf csv tsv json xml yaml xlsx xls ods');
export const ZIPLIKE = L('zip mcpack mcaddon mcworld mctemplate');
export const NBT_R = L('nbt mcstructure dat schematic schem litematic');
const MC = { mcpack: 1, mcaddon: 1, mcworld: 1, mctemplate: 1, mcstructure: 1, nbt: 1, dat: 1, schematic: 1, schem: 1, litematic: 1, bbmodel: 1 };

export const CATS = [
  { id: 'image', name: 'image', ext: IMG_R },
  { id: 'video', name: 'video', ext: VID_R },
  { id: 'audio', name: 'audio', ext: AUD_R },
  { id: '3d', name: '3d', ext: D3_R },
  { id: 'doc', name: 'doc', ext: ['pdf', 'docx', 'odt', 'rtf', 'epub', 'txt', 'md', 'html'] },
  { id: 'data', name: 'data', ext: ['xlsx', 'xls', 'ods', 'csv', 'tsv', 'json', 'xml', 'yaml'] },
  { id: 'archive', name: 'archive', ext: ['zip', 'tar', 'tgz', 'gz'] },
  { id: 'minecraft', name: 'minecraft', ext: ['mcpack', 'mcaddon', 'mcworld', 'mctemplate', 'mcstructure', 'nbt', 'schematic', 'litematic', 'bbmodel'] },
  { id: 'app', name: 'app', ext: ['prisma', '3ma', 'bbmodel', 'psd', 'blend'] },
  { id: 'any', name: 'any', ext: ['*'] },
];
export const catOf = (ext) => {
  ext = ext.toLowerCase();
  if (IMG_R.includes(ext)) return 'image'; if (VID_R.includes(ext)) return 'video'; if (AUD_R.includes(ext)) return 'audio'; if (D3_R.includes(ext)) return '3d';
  if (ext === 'pdf') return 'pdf'; if (TEXT_EXT.includes(ext)) return 'doc'; if (TABLE_EXT.includes(ext)) return 'data';
  if (['zip', 'tar', 'tgz', 'gz', ...ZIPLIKE].includes(ext)) return 'archive'; if (NBT_R.includes(ext)) return 'nbt';
  return 'other';
};
const minus = (a, e) => a.filter((x) => x !== e);
export function targetsFor(ext) {
  ext = ext.toLowerCase(); const c = catOf(ext); let t;
  switch (c) {
    case 'image': t = IMG_W; break;
    case 'audio': t = AUD_W; break;
    case 'video': t = [...VID_W, ...AUD_W, 'png', 'jpg', 'webp']; break;
    case '3d': t = D3_W; break;
    case 'pdf': t = [...DOC_W.filter((x) => x !== 'pdf'), 'png', 'jpg', 'webp']; break;
    case 'doc': case 'data': t = DOC_W; break;
    case 'archive': t = ext === 'gz' ? ['zip', 'tar', 'tgz'] : [...ZIPLIKE, 'tar', 'tgz', 'gz']; break;
    case 'nbt': t = ['json', 'zip', 'gz']; break;
    default: t = ['zip', 'gz', 'tar', 'tgz'];
  }
  if (c !== 'archive' && c !== 'nbt') t = [...t, ...['zip', 'gz', 'tar', 'tgz'].filter((x) => !t.includes(x))];
  return minus(t, ext);
}
export function status(ext) { // 'full' | 'read' | 'none'
  ext = ext.toLowerCase();
  if ((IMG_W.includes(ext) || AUD_W.includes(ext) || VID_W.includes(ext) || D3_W.includes(ext) || DOC_W.includes(ext)) ) return 'full';
  if (catOf(ext) !== 'other') return 'read'; return 'none';
}
export const outExt = (t) => (t === 'tgz' ? 'tar.gz' : t);
const baseName = (n) => n.replace(/^.*[\\/]/, '').replace(/\.(tar\.gz|[^.]+)$/i, '');

// ---------- 3D reading ----------
async function readScene(item, ctx) {
  const e = item.ext, d = item.data;
  switch (e) {
    case 'prisma': return readPrisma(d, await JSZip(), ctx.warn);
    case '3ma': return read3ma(d);
    case 'glb': case 'gltf': return readGLTF(d, ctx.siblings || {});
    case 'obj': return M.readOBJ(d, ctx.siblings || {});
    case 'stl': return M.readSTL(d);
    case 'ply': return M.readPLY(d);
    case '3mf': return M.read3MF(d, await JSZip());
    case 'bbmodel': return M.readBBMODEL(d);
    default: return readViaThree(item, ctx);
  }
}
async function readViaThree(item, ctx) {
  const T = await three(); const e = item.ext; const buf = item.data.buffer.slice(item.data.byteOffset, item.data.byteOffset + item.data.byteLength);
  let obj, anims = [];
  const name = { fbx: 'FBXLoader', dae: 'ColladaLoader', '3ds': 'TDSLoader', wrl: 'VRMLLoader', usdz: 'USDZLoader', amf: 'AMFLoader' }[e];
  const mod = await threeLoader(name); const Loader = mod[name]; const ld = new Loader();
  if (e === 'dae') { const r = ld.parse(new TextDecoder().decode(item.data), ''); obj = r.scene; anims = r.animations || []; }
  else if (e === 'wrl') { obj = ld.parse(new TextDecoder().decode(item.data), ''); }
  else { obj = ld.parse(buf, ''); anims = obj.animations || []; }
  const imgs = []; obj.traverse((o) => { for (const m of [].concat(o.material || [])) if (m?.map?.image) imgs.push(m.map.image); });
  await Promise.all(imgs.map((im) => (im.complete === false ? new Promise((r) => { im.onload = im.onerror = r; setTimeout(r, 4000); }) : null)));
  const sc = M.threeToScene(obj, T, anims); await sc.ready; sc.name = baseName(item.name); return sc;
}
// ---------- 3D writing ----------
async function writeScene(sc, target, name, ctx) {
  const noRig = ['obj', 'stl', 'ply', '3mf', '3ma', 'dae', 'fbx', 'bbmodel'];
  if (noRig.includes(target) && (sc.anims.length || sc.skins.length)) ctx.warn('rigAnim');
  sc.name = name;
  switch (target) {
    case 'glb': return [{ name: name + '.glb', data: writeGLB(sc) }];
    case 'gltf': return [{ name: name + '.gltf', data: writeGLB(sc, { embedJSON: true }) }];
    case 'obj': { const o = M.writeOBJ(sc, name); const out = [{ name: name + '.obj', data: o.obj }, { name: name + '.mtl', data: o.mtl }]; for (const k in o.textures) out.push({ name: k, data: o.textures[k] }); return out; }
    case 'stl': return [{ name: name + '.stl', data: M.writeSTL(sc) }];
    case 'ply': return [{ name: name + '.ply', data: M.writePLY(sc) }];
    case '3mf': return [{ name: name + '.3mf', data: await M.write3MF(sc, await JSZip()) }];
    case '3ma': return [{ name: name + '.3ma', data: write3ma(sc) }];
    case 'prisma': return [{ name: name + '.prisma', data: await writePrisma(sc, await JSZip(), ctx.warn) }];
    case 'bbmodel': return [{ name: name + '.bbmodel', data: M.writeBBMODEL(sc) }];
    case 'dae': { const out = [{ name: name + '.dae', data: M.writeDAE(sc) }]; sc.textures.forEach((t) => out.push({ name: t.name, data: t.data })); return out; }
    case 'fbx': return [{ name: name + '.fbx', data: M.writeFBX(sc) }];
  }
  throw new Error('Unsupported 3D target: ' + target);
}

// ---------- main entry ----------
// item: { name, ext, data:Uint8Array }  ->  [{ name, data }]
export async function convertItem(item, target, ctx = {}) {
  ctx = { warn: () => {}, onProgress: () => {}, onStatus: () => {}, ...ctx };
  const ext = item.ext.toLowerCase(), c = catOf(ext), base = baseName(item.name), name = (b, t) => b + '.' + outExt(t);
  // generic packers
  if (['zip', 'gz', 'tar', 'tgz'].includes(target) && !(c === 'archive')) {
    if (target === 'gz') return [{ name: item.name + '.gz', data: await gzip(item.data) }];
    const files = [{ name: item.name, data: item.data }];
    if (target === 'zip') return [{ name: base + '.zip', data: await zipPack(files) }];
    const tar = tarPack(files); return target === 'tar' ? [{ name: base + '.tar', data: tar }] : [{ name: base + '.tar.gz', data: await gzip(tar) }];
  }
  if (c === 'image') {
    if (!IMG_W.includes(target)) throw new Error('Unsupported target');
    return [{ name: name(base, target), data: await encodeImage(await decodeImage(item.data, ext), target) }];
  }
  if (c === 'audio' || c === 'video') {
    if (target in AUDIO || target in VIDEO || ['png', 'jpg', 'webp'].includes(target)) return [{ name: name(base, target), data: await convertAudioVideo(item.data, ext, target, ctx) }];
  }
  if (c === '3d') { const sc = await readScene(item, ctx); return writeScene(sc, target, base, ctx); }
  if (c === 'pdf' && ['png', 'jpg', 'webp'].includes(target)) {
    const P = await lib('pdfjs'); const doc = await P.getDocument({ data: item.data.slice() }).promise; const out = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const pg = await doc.getPage(i), vp = pg.getViewport({ scale: 2 }); const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
      await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      out.push({ name: doc.numPages > 1 ? `${base}-${String(i).padStart(2, '0')}.${target}` : `${base}.${target}`, data: await encodeImage(cv, target) }); ctx.onProgress(i / doc.numPages);
    }
    return out;
  }
  if (c === 'pdf' || c === 'doc' || c === 'data') { const p = await readDoc(item.data, ext); return [{ name: name(base, target), data: await writeDoc(p, target, base) }]; }
  if (c === 'nbt') {
    if (target === 'json') return [{ name: base + '.json', data: new TextEncoder().encode(await nbtToJson(item.data)) }];
  }
  if (c === 'archive') {
    // zip-like <-> zip-like : same bytes; zip/mc* -> tar/tgz; tar/tgz -> zip
    let files;
    if (ZIPLIKE.includes(ext)) {
      if (ZIPLIKE.includes(target)) return [{ name: name(base, target), data: item.data }];
      files = await zipUnpack(item.data);
    } else if (ext === 'tar') files = tarUnpack(item.data);
    else if (ext === 'tgz' || (ext === 'gz' && /\.tar$/i.test(base + '.x') )) files = tarUnpack(await gunzip(item.data));
    else if (ext === 'gz') { const raw = isGzip(item.data) ? await gunzip(item.data) : item.data; if (ZIPLIKE.includes(target)) return [{ name: name(base, target), data: await zipPack([{ name: base, data: raw }]) }]; files = [{ name: base, data: raw }]; }
    if (!files) throw new Error('Unsupported archive');
    if (ZIPLIKE.includes(target)) return [{ name: name(base, target), data: await zipPack(files) }];
    if (target === 'tar') return [{ name: base + '.tar', data: tarPack(files) }];
    if (target === 'tgz') return [{ name: base + '.tar.gz', data: await gzip(tarPack(files)) }];
    if (target === 'gz') return [{ name: item.name + '.gz', data: await gzip(item.data) }];
  }
  throw new Error('Unsupported conversion: ' + ext + ' → ' + target);
}
export { zipPack, zipUnpack, tarUnpack, gunzip, isGzip };
