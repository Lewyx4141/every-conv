// Audio and video conversion. WAV/MP3 use the browser decoder when possible, everything else goes through ffmpeg.wasm.
import { lib, script, URLS } from './libs.js';

let ff = null, ffLoading = null;
export async function ffmpeg(onStatus = () => {}) {
  if (ff) return ff;
  if (ffLoading) return ffLoading;
  ffLoading = (async () => {
    onStatus('engine');
    await script(URLS.ffmpeg, () => window.FFmpegWASM); await script(URLS.ffutil, () => window.FFmpegUtil);
    const { FFmpeg } = window.FFmpegWASM, { toBlobURL } = window.FFmpegUtil;
    const f = new FFmpeg();
    await f.load({
      coreURL: await toBlobURL(URLS.ffcore + '/ffmpeg-core.js', 'text/javascript'),
      wasmURL: await toBlobURL(URLS.ffcore + '/ffmpeg-core.wasm', 'application/wasm'),
      classWorkerURL: await toBlobURL(URLS.ffworker, 'text/javascript'),
    });
    ff = f; return f;
  })();
  try { return await ffLoading; } catch (e) { ffLoading = null; throw e; }
}

export const AUDIO = { mp3: ['-c:a', 'libmp3lame', '-q:a', '2'], wav: ['-c:a', 'pcm_s16le'], ogg: ['-c:a', 'libvorbis', '-q:a', '5'], opus: ['-c:a', 'libopus', '-b:a', '96k'], flac: ['-c:a', 'flac'], aac: ['-c:a', 'aac', '-b:a', '160k'], m4a: ['-c:a', 'aac', '-b:a', '160k'], wma: ['-c:a', 'wmav2', '-b:a', '160k'], aiff: ['-c:a', 'pcm_s16be'], ac3: ['-c:a', 'ac3', '-b:a', '192k'], mp2: ['-c:a', 'mp2'], amr: ['-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1'] };
export const VIDEO = {
  mp4: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart'],
  mov: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
  mkv: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
  webm: ['-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libvorbis'],
  avi: ['-c:v', 'mpeg4', '-q:v', '5', '-c:a', 'libmp3lame'],
  flv: ['-c:v', 'flv', '-q:v', '5', '-c:a', 'libmp3lame', '-ar', '44100'],
  wmv: ['-c:v', 'wmv2', '-b:v', '1M', '-c:a', 'wmav2'],
  mpg: ['-c:v', 'mpeg2video', '-q:v', '5', '-c:a', 'mp2'],
  ogv: ['-c:v', 'libtheora', '-q:v', '6', '-c:a', 'libvorbis'],
  '3gp': ['-c:v', 'mpeg4', '-q:v', '6', '-s', '352x288', '-c:a', 'aac', '-ar', '22050', '-ac', '1'],
  gif: ['-vf', 'fps=12,scale=480:-1:flags=lanczos', '-loop', '0'],
};
const IMGOUT = { png: [], jpg: ['-q:v', '3'], webp: [] };

export async function wavFromBuffer(ab) {
  const ch = ab.numberOfChannels, len = ab.length, sr = ab.sampleRate, out = new Uint8Array(44 + len * ch * 2), dv = new DataView(out.buffer);
  const w = (o, s) => [...s].forEach((c, i) => (out[o + i] = c.charCodeAt(0)));
  w(0, 'RIFF'); dv.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, ch, true); dv.setUint32(24, sr, true); dv.setUint32(28, sr * ch * 2, true); dv.setUint16(32, ch * 2, true); dv.setUint16(34, 16, true); w(36, 'data'); dv.setUint32(40, len * ch * 2, true);
  const chans = Array.from({ length: ch }, (_, c) => ab.getChannelData(c)); let o = 44;
  for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, chans[c][i])); dv.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
  return out;
}
async function mp3FromBuffer(ab) {
  const L = await lib('lame'); const ch = Math.min(2, ab.numberOfChannels); const enc = new L.Mp3Encoder(ch, ab.sampleRate, 192);
  const cv = (a) => { const o = new Int16Array(a.length); for (let i = 0; i < a.length; i++) { const s = Math.max(-1, Math.min(1, a[i])); o[i] = s < 0 ? s * 0x8000 : s * 0x7fff; } return o; };
  const l = cv(ab.getChannelData(0)), r = ch > 1 ? cv(ab.getChannelData(1)) : null; const out = []; const B = 1152 * 8;
  for (let i = 0; i < l.length; i += B) { const b = ch > 1 ? enc.encodeBuffer(l.subarray(i, i + B), r.subarray(i, i + B)) : enc.encodeBuffer(l.subarray(i, i + B)); if (b.length) out.push(new Uint8Array(b)); }
  const e = enc.flush(); if (e.length) out.push(new Uint8Array(e));
  let n = 0; out.forEach((b) => (n += b.length)); const res = new Uint8Array(n); let o = 0; out.forEach((b) => { res.set(b, o); o += b.length; }); return res;
}
export async function convertAudioVideo(data, srcExt, target, { onProgress = () => {}, onStatus = () => {} } = {}) {
  const isAudioTarget = target in AUDIO;
  if ((target === 'wav' || target === 'mp3') && data.length < 80e6) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext; const ctx = new AC();
      const ab = await ctx.decodeAudioData(data.slice().buffer); ctx.close?.();
      return target === 'wav' ? wavFromBuffer(ab) : mp3FromBuffer(ab);
    } catch (e) { /* fall through to ffmpeg */ }
  }
  const f = await ffmpeg(onStatus); onStatus('convert');
  const inName = 'in.' + srcExt, outName = 'out.' + target;
  const prog = ({ progress }) => onProgress(Math.max(0, Math.min(1, progress)));
  f.on('progress', prog);
  try {
    await f.writeFile(inName, data);
    let args = ['-i', inName];
    if (isAudioTarget) args.push('-vn', ...AUDIO[target]);
    else if (VIDEO[target]) args.push(...VIDEO[target]);
    else if (IMGOUT[target]) args.push('-frames:v', '1', ...IMGOUT[target]);
    else throw new Error('Unsupported media target: ' + target);
    args.push('-y', outName);
    const code = await f.exec(args);
    if (code !== 0) throw new Error('ffmpeg failed (code ' + code + ')');
    const out = await f.readFile(outName);
    return out;
  } finally {
    f.off?.('progress', prog);
    try { await f.deleteFile(inName); } catch (e) {} try { await f.deleteFile(outName); } catch (e) {}
  }
}
