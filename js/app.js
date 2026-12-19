import { LANGS, RTL, pick, t as mkT, KEYS } from './i18n.js';
import { CATS, catOf, targetsFor, status, convertItem, outExt, zipUnpack, zipPack } from './convert.js';

const $ = (id) => document.getElementById(id);
let lang = pick(), T = mkT(lang);
let route = { page: 'home', cat: 'any' };
let items = [], uid = 0, zipMode = 'open', busy = false;
const CLOSED = { blend: 'Blender', max: '3ds Max', c4d: 'Cinema 4D', dwg: 'AutoCAD', skp: 'SketchUp', ma: 'Maya', mb: 'Maya', zpr: 'ZBrush', sldprt: 'SolidWorks', f3d: 'Fusion', uasset: 'Unreal', flp: 'FL Studio', prproj: 'Premiere', afphoto: 'Affinity', clip: 'Clip Studio', sai: 'SAI' };

const ICON = {
  image: '<path d="M4 5h16v14H4z M4 16l5-5 4 4 3-3 4 4" />', video: '<path d="M4 6h12v12H4z M16 10l5-3v10l-5-3" />', audio: '<path d="M4 10v4 M8 7v10 M12 4v16 M16 8v8 M20 11v2" />',
  '3d': '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z M12 12l8-4.5 M12 12v9 M12 12L4 7.5" />', doc: '<path d="M6 3h8l4 4v14H6z M14 3v4h4 M9 12h6 M9 16h6" />',
  data: '<path d="M4 5h16v14H4z M4 10h16 M4 15h16 M10 5v14" />', archive: '<path d="M5 4h14v4H5z M6 8h12v12H6z M12 8v6 M10 11h4" />',
  minecraft: '<path d="M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z" />', app: '<path d="M7 3h10v18H7z M11 18h2" />', any: '<path d="M12 4v16 M5 8l14 8 M19 8L5 16" />',
};
const svg = (k) => `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[k]}</svg>`;
const fmtSize = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const extOf = (n) => { const m = /\.tar\.gz$/i.exec(n); if (m) return 'tgz'; const i = n.lastIndexOf('.'); return i < 0 ? '' : n.slice(i + 1).toLowerCase(); };

// ---------- language ----------
function applyLang() {
  document.documentElement.lang = lang; document.documentElement.dir = RTL.includes(lang) ? 'rtl' : 'ltr';
  T = mkT(lang);
  $('tag').textContent = T('tag'); $('priv').textContent = T('priv'); $('homehint').textContent = T('home'); $('convtitle').textContent = T('conv');
  $('langlabel').textContent = T('lang'); $('back').setAttribute('aria-label', T('back'));
  $('droptxt').textContent = T('drop'); $('drop2').textContent = T('drop2'); $('zopen').textContent = T('zipopen'); $('zkeep').textContent = T('zipkeep');
  $('allcap').textContent = T('all'); $('fileshead').textContent = T('files'); $('clear').textContent = T('clear'); $('more').textContent = T('more'); $('nocommon').textContent = T('nocommon');
  renderGrid(); renderList(); renderAll(); renderDl();
}
function initLang() {
  const sel = $('lang'); sel.innerHTML = '';
  for (const [k, v] of Object.entries(LANGS)) { const o = document.createElement('option'); o.value = k; o.textContent = v; sel.appendChild(o); }
  sel.value = lang;
  sel.onchange = () => { lang = sel.value; try { localStorage.setItem('everyconv.lang', lang); } catch (e) {} applyLang(); };
}

// ---------- routing ----------
function go() {
  const h = location.hash.replace(/^#\/?/, ''); const m = /^convert\/(\w+)/.exec(h);
  route = m ? { page: 'conv', cat: m[1] } : { page: 'home', cat: 'any' };
  $('home').hidden = route.page !== 'home'; $('conv').hidden = route.page !== 'conv'; $('back').hidden = route.page === 'home'; $('bar').hidden = route.page !== 'conv';
  const cat = CATS.find((c) => c.id === route.cat) || CATS[CATS.length - 1];
  const acc = cat.ext[0] === '*' ? [] : cat.ext;
  $('file').accept = acc.map((e) => '.' + e).join(',');
  $('acc').innerHTML = (cat.ext[0] === '*' ? ['*'] : cat.ext.slice(0, 14)).map((e) => `<span class="chip">${e}</span>`).join('');
  if (route.page === 'conv') $('convtitle').textContent = T('c_' + cat.id) + ' · ' + T('conv');
  window.scrollTo(0, 0);
}
function renderGrid() {
  $('grid').innerHTML = '';
  for (const c of CATS) {
    const b = document.createElement('button'); b.className = 'tile';
    const n = c.ext[0] === '*' ? '∞' : c.ext.length;
    b.innerHTML = `${svg(c.id)}<b>${T('c_' + c.id)}</b><small>${n} ${T('formats')}</small><span class="chips">${(c.ext[0] === '*' ? ['*'] : c.ext.slice(0, 4)).map((e) => `<span class="chip">${e}</span>`).join('')}</span>`;
    b.onclick = () => { location.hash = '#/convert/' + c.id; };
    $('grid').appendChild(b);
  }
}

// ---------- files ----------
async function addFiles(files) {
  const list = [...files];
  for (const f of list) {
    const data = new Uint8Array(await f.arrayBuffer()); const ext = extOf(f.name);
    if (ext === 'zip' && zipMode === 'open') {
      try { const es = await zipUnpack(data); es.forEach((e) => push(e.name, e.data)); continue; } catch (e) { /* fall through: treat as plain file */ }
    }
    push(f.name, data);
  }
  renderList(); renderAll(); renderDl();
}
function push(name, data) {
  const ext = extOf(name); const it = { id: ++uid, name: name.replace(/^.*\//, ''), path: name, ext, data, size: data.length, target: '', state: 'idle', msg: '', warn: '', prog: 0, outs: null };
  if (CLOSED[ext]) { it.state = 'bad'; it.msg = T('unsup') + ' (' + CLOSED[ext] + ')'; }
  items.push(it);
}
function iconFor(it) {
  if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico'].includes(it.ext) && it.size < 8e6) { const u = URL.createObjectURL(new Blob([it.data], { type: it.ext === 'svg' ? 'image/svg+xml' : 'image/' + it.ext.replace('jpg', 'jpeg') })); return `<img alt="" src="${u}">`; }
  return it.ext || '?';
}
function optionsFor(it) {
  const tg = targetsFor(it.ext); return tg;
}
function renderList() {
  const ul = $('list'); ul.innerHTML = '';
  $('work').hidden = !items.length; $('drop').classList.toggle('compact', items.length > 0);
  for (const it of items) {
    const li = document.createElement('li'); li.className = 'item'; li.dataset.id = it.id;
    const sel = document.createElement('select'); sel.id = 'sel' + it.id; sel.disabled = it.state === 'bad' || busy;
    sel.innerHTML = `<option value="">${T('pick')}</option>` + optionsFor(it).map((x) => `<option value="${x}" ${x === it.target ? 'selected' : ''}>${x.toUpperCase()}</option>`).join('');
    sel.onchange = () => { it.target = sel.value; it.state = it.state === 'bad' ? 'bad' : 'idle'; it.msg = ''; renderAll(); renderDl(); updItem(it); };
    li.innerHTML = `<div class="ico">${iconFor(it)}</div><div><div class="nm"></div><div class="meta"></div></div><button class="rm" aria-label="${T('rm')}">×</button>`;
    li.querySelector('.nm').textContent = it.path; li.querySelector('.meta').textContent = fmtSize(it.size) + ' · ' + (it.ext || '?').toUpperCase();
    li.querySelector('.rm').onclick = () => { if (busy) return; items = items.filter((x) => x !== it); renderList(); renderAll(); renderDl(); };
    li.appendChild(sel);
    const st = document.createElement('div'); st.className = 'st'; li.appendChild(st);
    ul.appendChild(li); it.el = li; updItem(it);
  }
}
function updItem(it) {
  const st = it.el?.querySelector('.st'); if (!st) return;
  st.className = 'st'; st.innerHTML = '';
  if (it.state === 'run') { st.textContent = it.msg || T('run'); st.insertAdjacentHTML('beforeend', `<div class="bar-in"><i style="width:${Math.round(it.prog * 100)}%"></i></div>`); }
  else if (it.state === 'ok') { st.classList.add('ok'); st.textContent = '✓ ' + T('ok') + (it.outs ? ' · ' + it.outs.map((o) => o.name).join(', ') : ''); }
  else if (it.state === 'err') { st.classList.add('err'); st.textContent = T('err') + ': ' + it.msg; }
  else if (it.state === 'bad') { st.classList.add('err'); st.textContent = it.msg; }
  else if (it.warn) { st.classList.add('warn'); st.textContent = it.warn; }
  if (it.warn && (it.state === 'ok')) { const w = document.createElement('div'); w.className = 'st warn'; w.style.gridColumn = '1/-1'; w.textContent = it.warn; st.appendChild(w); }
}
// ---------- convert all ----------
const active = () => items.filter((i) => i.state !== 'bad');
function common() {
  const a = active(); if (!a.length) return [];
  return a.map((i) => targetsFor(i.ext)).reduce((x, y) => x.filter((v) => y.includes(v)));
}
function renderAll() {
  const a = active(); const targets = new Set(a.map((i) => i.target)); targets.delete('');
  $('allval').textContent = targets.size === 1 ? [...targets][0].toUpperCase() : targets.size > 1 ? '…' : '—';
  $('nocommon').hidden = !(a.length > 1 && !common().length);
}
$('allbtn').onclick = () => {
  const a = active(); if (!a.length) return; const body = $('sheetbody'); body.innerHTML = '';
  const mk = (title, formats, onPick, cur) => {
    const g = document.createElement('div'); g.className = 'grp'; g.innerHTML = `<h4>${title}</h4>`; const f = document.createElement('div'); f.className = 'fmts';
    formats.forEach((x) => { const b = document.createElement('button'); b.className = 'fmt' + (x === cur ? ' on' : ''); b.textContent = x; b.onclick = () => { onPick(x); $('sheet').close(); }; f.appendChild(b); });
    g.appendChild(f); body.appendChild(g);
  };
  const cm = common();
  if (a.length > 1 && cm.length) mk(`<b>${T('all')}</b>`, cm, (x) => { a.forEach((i) => { i.target = x; }); renderList(); renderAll(); renderDl(); }, '');
  const byExt = {}; a.forEach((i) => (byExt[i.ext || '?'] ||= []).push(i));
  for (const [ext, list] of Object.entries(byExt)) mk(`<b>.${ext}</b> · ${list.length}`, targetsFor(ext === '?' ? '' : ext), (x) => { list.forEach((i) => { i.target = x; }); renderList(); renderAll(); renderDl(); }, list[0].target);
  $('sheet').showModal();
};
$('sheetclose').onclick = () => $('sheet').close();
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) $('sheet').close(); });

// ---------- download ----------
function renderDl() {
  const a = active(); const ready = a.length && a.every((i) => i.target) && !busy;
  const multi = a.length > 1 || a.some((i) => ['obj', 'dae'].includes(i.target));
  $('dl').disabled = !ready; $('dltxt').textContent = busy ? T('run') : multi ? T('dlzip') : T('dl');
}
function save(name, data, type = 'application/octet-stream') {
  const u = URL.createObjectURL(new Blob([data], { type })); const a = document.createElement('a'); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
$('dl').onclick = async () => {
  if (busy) return; busy = true; renderDl(); renderList();
  const outputs = [];
  for (const it of active()) {
    it.state = 'run'; it.prog = 0; it.msg = ''; it.warn = ''; updItem(it);
    try {
      const outs = await convertItem({ name: it.name, ext: it.ext, data: it.data }, it.target, {
        warn: (m) => { it.warn = m === 'rigAnim' ? T('warnrig') : String(m); },
        onProgress: (p) => { it.prog = p; updItem(it); },
        onStatus: (s) => { it.msg = s === 'engine' ? T('loadeng') : T('run'); updItem(it); },
      });
      it.outs = outs; it.state = 'ok'; outputs.push(...outs.map((o) => ({ ...o, group: it.id })));
    } catch (e) { console.error(e); it.state = 'err'; it.msg = e?.message || String(e); }
    updItem(it);
  }
  busy = false; renderDl();
  if (!outputs.length) return;
  if (outputs.length === 1) save(outputs[0].name, outputs[0].data);
  else save((items.length === 1 ? outputs[0].name.replace(/\.[^.]+$/, '') : 'every-conv') + '.zip', await zipPack(outputs));
};

// ---------- wiring ----------
$('back').onclick = () => { location.hash = '#/'; };
$('drop').onclick = () => $('file').click();
$('drop').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } };
$('more').onclick = () => $('file').click();
$('file').onchange = async (e) => { await addFiles(e.target.files); e.target.value = ''; };
$('clear').onclick = () => { if (busy) return; items = []; renderList(); renderAll(); renderDl(); };
for (const ev of ['dragover', 'dragenter']) window.addEventListener(ev, (e) => { e.preventDefault(); if (route.page === 'conv') $('drop').classList.add('over'); });
for (const ev of ['dragleave', 'drop']) window.addEventListener(ev, (e) => { e.preventDefault(); $('drop').classList.remove('over'); });
window.addEventListener('drop', (e) => { if (e.dataTransfer?.files?.length) { if (route.page !== 'conv') location.hash = '#/convert/any'; addFiles(e.dataTransfer.files); } });
document.querySelectorAll('.zipmode button').forEach((b) => (b.onclick = () => { zipMode = b.dataset.m; document.querySelectorAll('.zipmode button').forEach((x) => x.classList.toggle('on', x === b)); }));
window.addEventListener('hashchange', go);
initLang(); applyLang(); go();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
