// Lazy loading of heavy libraries from a CDN, only when a conversion needs them.
const V = {
  jszip: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
  pako: 'https://cdn.jsdelivr.net/npm/pako@2.1.0/dist/pako.min.js',
  utif: 'https://cdn.jsdelivr.net/npm/utif@3.1.0/UTIF.js',
  heic: 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
  psd: 'https://cdn.jsdelivr.net/npm/ag-psd@28.2.0/dist/bundle.js',
  lame: 'https://cdn.jsdelivr.net/npm/lamejs@1.2.1/lame.min.js',
  mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.6.0/mammoth.browser.min.js',
  xlsx: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
  pdfworker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
  ffmpeg: 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd/ffmpeg.js',
  ffworker: 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd/814.ffmpeg.js',
  ffutil: 'https://cdn.jsdelivr.net/npm/@ffmpeg/util@0.12.1/dist/umd/index.js',
  ffcore: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm',
  three: 'https://cdn.jsdelivr.net/npm/three@0.160.0',
  gifenc: 'https://cdn.jsdelivr.net/npm/gifenc@1.0.3/+esm',
};
export const URLS = V;
const pending = {};
export function script(url, test) {
  if (test && test()) return Promise.resolve();
  if (pending[url]) return pending[url];
  return (pending[url] = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = url; s.onload = () => res(); s.onerror = () => { delete pending[url]; rej(new Error('Could not load ' + url)); };
    document.head.appendChild(s);
  }));
}
export async function JSZip() { await script(V.jszip, () => window.JSZip); return window.JSZip; }
export async function lib(name) {
  switch (name) {
    case 'pako': await script(V.pako, () => window.pako); return window.pako;
    case 'utif': await lib('pako'); await script(V.utif, () => window.UTIF); return window.UTIF;
    case 'heic': await script(V.heic, () => window.heic2any); return window.heic2any;
    case 'psd': await script(V.psd, () => window.agPsd); return window.agPsd;
    case 'lame': await script(V.lame, () => window.lamejs); return window.lamejs;
    case 'mammoth': await script(V.mammoth, () => window.mammoth); return window.mammoth;
    case 'xlsx': await script(V.xlsx, () => window.XLSX); return window.XLSX;
    case 'pdfjs': {
      await script(V.pdfjs, () => window.pdfjsLib);
      if (!window.pdfjsLib.GlobalWorkerOptions.workerSrc) {
        const code = await (await fetch(V.pdfworker)).text();
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      }
      return window.pdfjsLib;
    }
    case 'gifenc': return import(V.gifenc);
    default: throw new Error('unknown lib ' + name);
  }
}
export async function three() {
  const T = await import('three');
  return T;
}
export async function threeLoader(name) { return import(`${V.three}/examples/jsm/loaders/${name}.js`); }
