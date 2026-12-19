// Documents, text and tables: everything goes through a small pivot { html, text, rows }.
import { lib, JSZip } from './libs.js';
import { pdfFromJpegs } from './imageio.js';

const td = new TextDecoder(), te = new TextEncoder();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dom = (html) => new DOMParser().parseFromString(html, 'text/html');
export const TEXT_EXT = ['txt', 'md', 'html', 'htm', 'docx', 'odt', 'rtf', 'epub', 'pdf'];
export const TABLE_EXT = ['csv', 'tsv', 'json', 'xml', 'yaml', 'yml', 'xlsx', 'xls', 'ods'];

// ---------------- parsers ----------------
export function parseCSV(s, delim) {
  if (!delim) { const l = s.split(/\r?\n/)[0] || ''; delim = [',', ';', '\t', '|'].map((d) => [d, l.split(d).length]).sort((a, b) => b[1] - a[1])[0][0]; }
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true; else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.length > 1 || r[0] !== '');
}
const unq = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
function jsonToRows(v) {
  if (Array.isArray(v)) {
    if (v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) { const keys = []; v.forEach((o) => Object.keys(o).forEach((k) => { if (!keys.includes(k)) keys.push(k); })); return [keys, ...v.map((o) => keys.map((k) => unq(o[k])))]; }
    if (v.every(Array.isArray)) return v.map((r) => r.map(unq));
    return [['value'], ...v.map((x) => [unq(x)])];
  }
  if (v && typeof v === 'object') { const vals = Object.values(v); if (vals.length && vals.every(Array.isArray)) return jsonToRows(vals[0]); return [['key', 'value'], ...Object.entries(v).map(([k, x]) => [k, unq(x)])]; }
  return [['value'], [unq(v)]];
}
function xmlToRows(s) {
  const d = new DOMParser().parseFromString(s, 'application/xml'); const root = d.documentElement; const kids = [...root.children];
  const rowsEl = kids.length > 1 && kids.every((k) => k.tagName === kids[0].tagName) ? kids : kids.length === 1 && kids[0].children.length ? [...kids[0].children] : kids;
  const keys = []; const recs = rowsEl.map((r) => { const o = {}; [...r.attributes].forEach((a) => { o['@' + a.name] = a.value; }); if (r.children.length) [...r.children].forEach((c) => { o[c.tagName] = c.textContent; }); else o[r.tagName] = r.textContent; Object.keys(o).forEach((k) => { if (!keys.includes(k)) keys.push(k); }); return o; });
  return [keys, ...recs.map((o) => keys.map((k) => unq(o[k])))];
}
function yamlToRows(s) {
  const lines = s.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')); const items = []; let cur = null;
  for (const l of lines) {
    const m = /^(\s*)-\s*(.*)$/.exec(l);
    const kv = (t) => { const x = /^([^:]+):\s*(.*)$/.exec(t.trim()); return x ? [x[1].trim(), x[2].trim().replace(/^["']|["']$/g, '')] : null; };
    if (m) { cur = {}; items.push(cur); if (m[2]) { const p = kv(m[2]); if (p) cur[p[0]] = p[1]; else { cur = null; items[items.length - 1] = { value: m[2].replace(/^["']|["']$/g, '') }; } } }
    else { const p = kv(l); if (p) { if (!cur) { cur = {}; items.push(cur); } cur[p[0]] = p[1]; } }
  }
  return jsonToRows(items);
}
function htmlTableRows(html) {
  const t = dom(html).querySelector('table'); if (!t) return null;
  return [...t.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim()));
}
function mdTableRows(s) {
  const L = s.split(/\r?\n/).filter((l) => /^\s*\|.*\|\s*$/.test(l)); if (L.length < 2) return null;
  return L.filter((l) => !/^\s*\|[\s:|-]+\|\s*$/.test(l)).map((l) => l.trim().slice(1, -1).split('|').map((c) => c.trim()));
}
export function mdToHtml(md) {
  const inl = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>').replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">').replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
  const L = md.split(/\r?\n/); let out = '', i = 0;
  while (i < L.length) {
    const l = L[i];
    if (/^```/.test(l)) { const b = []; i++; while (i < L.length && !/^```/.test(L[i])) b.push(L[i++]); i++; out += `<pre><code>${esc(b.join('\n'))}</code></pre>`; continue; }
    let m;
    if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { out += `<h${m[1].length}>${inl(m[2])}</h${m[1].length}>`; i++; continue; }
    if (/^\s*\|.*\|\s*$/.test(l) && /^\s*\|[\s:|-]+\|\s*$/.test(L[i + 1] || '')) { const rows = []; while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(L[i])) rows.push(L[i].trim().slice(1, -1).split('|').map((c) => c.trim())); i++; } out += '<table>' + rows.map((r, k) => '<tr>' + r.map((c) => `<${k ? 'td' : 'th'}>${inl(c)}</${k ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>'; continue; }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) { const ord = /^\s*\d+\./.test(l); const it = []; while (i < L.length && /^\s*([-*+]|\d+\.)\s+/.test(L[i])) it.push(L[i++].replace(/^\s*([-*+]|\d+\.)\s+/, '')); out += `<${ord ? 'ol' : 'ul'}>` + it.map((x) => `<li>${inl(x)}</li>`).join('') + `</${ord ? 'ol' : 'ul'}>`; continue; }
    if (!l.trim()) { i++; continue; }
    const p = []; while (i < L.length && L[i].trim() && !/^(#{1,6}\s|```|\s*([-*+]|\d+\.)\s)/.test(L[i])) p.push(L[i++]); out += `<p>${inl(p.join(' '))}</p>`;
  }
  return out;
}
export function htmlToMd(html) {
  const root = dom(html).body; const walk = (n, ctx = {}) => {
    if (n.nodeType === 3) return n.textContent.replace(/\s+/g, ' ');
    if (n.nodeType !== 1) return '';
    const kids = () => [...n.childNodes].map((c) => walk(c, ctx)).join(''); const t = n.tagName.toLowerCase();
    if (/^h[1-6]$/.test(t)) return '\n\n' + '#'.repeat(+t[1]) + ' ' + kids().trim() + '\n\n';
    if (t === 'p' || t === 'div') return '\n\n' + kids().trim() + '\n\n';
    if (t === 'br') return '  \n'; if (t === 'strong' || t === 'b') return '**' + kids() + '**'; if (t === 'em' || t === 'i') return '*' + kids() + '*';
    if (t === 'code') return '`' + kids() + '`'; if (t === 'pre') return '\n\n```\n' + n.textContent + '\n```\n\n';
    if (t === 'a') return `[${kids()}](${n.getAttribute('href') || ''})`; if (t === 'img') return `![${n.getAttribute('alt') || ''}](${n.getAttribute('src') || ''})`;
    if (t === 'ul' || t === 'ol') return '\n\n' + [...n.children].map((li, k) => (t === 'ul' ? '- ' : k + 1 + '. ') + walk(li, ctx).trim()).join('\n') + '\n\n';
    if (t === 'table') { const rows = [...n.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent.trim().replace(/\|/g, '\\|'))); if (!rows.length) return ''; return '\n\n' + rows.map((r, k) => '| ' + r.join(' | ') + ' |' + (k === 0 ? '\n|' + r.map(() => ' --- |').join('') : '')).join('\n') + '\n\n'; }
    if (t === 'script' || t === 'style') return ''; return kids();
  };
  return walk(root).replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
const textToHtml = (t) => t.split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const htmlToText = (h) => { const b = dom(h).body; b.querySelectorAll('br').forEach((x) => x.replaceWith('\n')); b.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,li,tr').forEach((x) => x.append('\n')); return b.textContent.replace(/\n{3,}/g, '\n\n').trim() + '\n'; };
const rowsToHtml = (rows) => '<table border="1" cellspacing="0" cellpadding="4">' + rows.map((r, i) => '<tr>' + r.map((c) => `<${i ? 'td' : 'th'}>${esc(c)}</${i ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>';

export async function readDoc(data, ext) {
  ext = ext.toLowerCase(); const txt = () => td.decode(data).replace(/^\uFEFF/, '');
  switch (ext) {
    case 'txt': { const t = txt(); return { text: t, html: textToHtml(t) }; }
    case 'md': { const t = txt(); return { text: t, html: mdToHtml(t), rows: mdTableRows(t) }; }
    case 'html': case 'htm': { const h = txt(); return { html: h, text: htmlToText(h), rows: htmlTableRows(h) }; }
    case 'csv': return { rows: parseCSV(txt()) }; case 'tsv': return { rows: parseCSV(txt(), '\t') };
    case 'json': return { rows: jsonToRows(JSON.parse(txt())) };
    case 'xml': return { rows: xmlToRows(txt()) }; case 'yaml': case 'yml': return { rows: yamlToRows(txt()) };
    case 'xlsx': case 'xls': case 'ods': { const X = await lib('xlsx'); const wb = X.read(data, { type: 'array' }); return { rows: X.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' }) }; }
    case 'docx': { const M = await lib('mammoth'); const ab = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength); const h = (await M.convertToHtml({ arrayBuffer: ab })).value; return { html: h, text: htmlToText(h), rows: htmlTableRows(h) }; }
    case 'odt': { const Z = await JSZip(); const z = await Z.loadAsync(data); const x = await z.file('content.xml').async('string'); const d = new DOMParser().parseFromString(x, 'application/xml'); let h = ''; d.querySelectorAll('text\\:h, text\\:p, h, p').forEach((n) => { const t = n.localName === 'h' ? 'h2' : 'p'; h += `<${t}>${esc(n.textContent)}</${t}>`; }); return { html: h, text: htmlToText(h) }; }
    case 'rtf': { let t = txt().replace(/\\par[d]?/g, '\n').replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode(n < 0 ? +n + 65536 : +n)).replace(/\{\\\*[^{}]*\}/g, '').replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, ''); t = t.replace(/\n{3,}/g, '\n\n').trim(); return { text: t, html: textToHtml(t) }; }
    case 'epub': { const Z = await JSZip(); const z = await Z.loadAsync(data); const names = Object.keys(z.files).filter((n) => /\.(x?html?)$/i.test(n) && !/nav|toc/i.test(n)).sort(); let h = ''; for (const n of names) { const b = dom(await z.files[n].async('string')).body; h += b ? b.innerHTML : ''; } return { html: h, text: htmlToText(h) }; }
    case 'pdf': {
      const P = await lib('pdfjs'); const doc = await P.getDocument({ data: data.slice() }).promise; let t = '';
      for (let i = 1; i <= doc.numPages; i++) { const c = await (await doc.getPage(i)).getTextContent(); let y = null; for (const it of c.items) { if (y !== null && Math.abs(it.transform[5] - y) > 2) t += '\n'; t += it.str; y = it.transform[5]; } t += '\n\n'; }
      return { text: t.trim() + '\n', html: textToHtml(t.trim()) };
    }
  }
  throw new Error('Cannot read .' + ext);
}
const rowsOf = (p) => p.rows || (p.html && htmlTableRows(p.html)) || (p.text || '').split(/\r?\n/).filter(Boolean).map((l) => [l]);
const htmlOf = (p) => p.html || (p.rows ? rowsToHtml(p.rows) : textToHtml(p.text || ''));
const textOf = (p) => p.rows && !p.text ? p.rows.map((r) => r.join('\t')).join('\n') + '\n' : p.text || htmlToText(p.html || '');

// ---------------- writers ----------------
const csvCell = (v, d) => { v = String(v ?? ''); return v.includes('"') || v.includes(d) || /[\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const numify = (v) => (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16 ? Number(v) : v);
export async function writeDoc(p, target, title = 'Document') {
  const rows = () => rowsOf(p);
  switch (target) {
    case 'txt': return te.encode(textOf(p));
    case 'md': return te.encode(p.rows && !p.html ? htmlToMd(rowsToHtml(p.rows)) : p.md ?? htmlToMd(htmlOf(p)));
    case 'html': case 'htm': return te.encode(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:sans-serif;max-width:48em;margin:2em auto;padding:0 1em;line-height:1.5}table{border-collapse:collapse}td,th{border:1px solid #999;padding:4px 8px}</style></head><body>${htmlOf(p)}</body></html>`);
    case 'csv': return te.encode('\uFEFF' + rows().map((r) => r.map((c) => csvCell(c, ',')).join(',')).join('\r\n') + '\r\n');
    case 'tsv': return te.encode(rows().map((r) => r.map((c) => String(c ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n') + '\n');
    case 'json': { const r = rows(); const h = r[0].map((x, i) => String(x || 'col' + (i + 1))); return te.encode(JSON.stringify(r.slice(1).map((row) => Object.fromEntries(h.map((k, i) => [k, numify(row[i] ?? '')]))), null, 2)); }
    case 'xml': { const r = rows(); const h = r[0].map((x, i) => String(x || 'col' + (i + 1)).replace(/[^\w.-]/g, '_').replace(/^(\d)/, '_$1')); return te.encode('<?xml version="1.0" encoding="UTF-8"?>\n<rows>\n' + r.slice(1).map((row) => '  <row>' + h.map((k, i) => `<${k}>${esc(row[i] ?? '')}</${k}>`).join('') + '</row>').join('\n') + '\n</rows>\n'); }
    case 'yaml': case 'yml': { const r = rows(); const h = r[0]; const q = (v) => (/^[\w.\- ]+$/.test(v) && v !== '' && !/^(true|false|null|yes|no|\d+)$/i.test(v) ? v : JSON.stringify(v)); return te.encode(r.slice(1).map((row) => h.map((k, i) => (i ? '  ' : '- ') + k + ': ' + q(String(row[i] ?? ''))).join('\n')).join('\n') + '\n'); }
    case 'xlsx': case 'xls': case 'ods': { const X = await lib('xlsx'); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows().map((r) => r.map(numify))), 'Sheet1'); return new Uint8Array(X.write(wb, { type: 'array', bookType: target })); }
    case 'docx': return writeDocx(htmlOf(p));
    case 'odt': return writeOdt(htmlOf(p), title);
    case 'rtf': return writeRtf(textOf(p));
    case 'epub': return writeEpub(htmlOf(p), title);
    case 'pdf': return writePdf(htmlOf(p));
  }
  throw new Error('Cannot write .' + target);
}
async function writeDocx(html) {
  const Z = await JSZip(); const z = new Z(); const b = dom(html).body; let body = '';
  const run = (t, o = {}) => `<w:r><w:rPr>${o.b ? '<w:b/>' : ''}${o.i ? '<w:i/>' : ''}${o.sz ? `<w:sz w:val="${o.sz}"/>` : ''}</w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  const runs = (n, o = {}) => [...n.childNodes].map((c) => { if (c.nodeType === 3) return c.textContent.trim() || /\s/.test(c.textContent) ? run(c.textContent.replace(/\s+/g, ' '), o) : ''; if (c.nodeType !== 1) return ''; const t = c.tagName.toLowerCase(); if (t === 'br') return '<w:r><w:br/></w:r>'; return runs(c, { ...o, b: o.b || t === 'strong' || t === 'b', i: o.i || t === 'em' || t === 'i' }); }).join('');
  const par = (n, o = {}) => `<w:p>${o.pre || ''}${runs(n, o)}</w:p>`;
  const blocks = (root) => { for (const n of root.children) { const t = n.tagName.toLowerCase(); if (/^h[1-6]$/.test(t)) body += par(n, { b: true, sz: [0, 40, 34, 30, 28, 26, 24][+t[1]] }); else if (t === 'ul' || t === 'ol') [...n.children].forEach((li, k) => { body += `<w:p>${run((t === 'ul' ? '• ' : k + 1 + '. '), {})}${runs(li)}</w:p>`; }); else if (t === 'table') { body += '<w:tbl><w:tblPr><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="888888"/>`).join('') + '</w:tblBorders></w:tblPr>' + [...n.querySelectorAll('tr')].map((tr) => '<w:tr>' + [...tr.children].map((c) => `<w:tc><w:p>${runs(c, { b: c.tagName === 'TH' })}</w:p></w:tc>`).join('') + '</w:tr>').join('') + '</w:tbl><w:p/>'; } else if (t === 'div' || t === 'section' || t === 'body') blocks(n); else body += par(n); } };
  if (!b.children.length) body = par(b); else blocks(b);
  z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  z.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  z.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr></w:body></w:document>`);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
async function writeOdt(html, title) {
  const Z = await JSZip(); const z = new Z(); const b = dom(html).body; let c = '';
  b.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr').forEach((n) => { const t = n.tagName.toLowerCase(); c += /^h/.test(t) ? `<text:h text:outline-level="${t[1]}">${esc(n.textContent)}</text:h>` : `<text:p>${esc(t === 'tr' ? [...n.children].map((x) => x.textContent).join('\t') : n.textContent)}</text:p>`; });
  z.file('mimetype', 'application/vnd.oasis.opendocument.text', { compression: 'STORE' });
  z.file('META-INF/manifest.xml', '<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>');
  z.file('content.xml', `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" office:version="1.2"><office:body><office:text>${c}</office:text></office:body></office:document-content>`);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
function writeRtf(t) { const e = [...t].map((ch) => { const c = ch.codePointAt(0); return ch === '\n' ? '\\par\n' : ch === '\\' || ch === '{' || ch === '}' ? '\\' + ch : c > 126 ? `\\u${c > 32767 ? c - 65536 : c}?` : ch; }).join(''); return te.encode('{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Arial;}}\\f0\\fs24 ' + e + '}'); }
async function writeEpub(html, title) {
  const Z = await JSZip(); const z = new Z(); const id = 'urn:uuid:' + crypto.randomUUID();
  z.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  z.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  const body = new XMLSerializer().serializeToString(dom(html).body).replace(/^<body[^>]*>|<\/body>$/g, '');
  z.file('OEBPS/chapter.xhtml', `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${esc(title)}</title></head><body>${body}</body></html>`);
  z.file('OEBPS/nav.xhtml', `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Contents</title></head><body><nav epub:type="toc"><ol><li><a href="chapter.xhtml">${esc(title)}</a></li></ol></nav></body></html>`);
  z.file('OEBPS/content.opf', `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${id}</dc:identifier><dc:title>${esc(title)}</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="c1" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c1"/></spine></package>`);
  return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
async function writePdf(html) {
  const W = 1240, H = 1754, M = 110; const b = dom(html).body; const lines = [];
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c; };
  const add = (text, size = 28, bold = false, indent = 0) => lines.push({ text, size, bold, indent });
  const walk = (n) => { for (const c of n.children) { const t = c.tagName.toLowerCase(); if (/^h[1-6]$/.test(t)) { add('', 14); add(c.textContent.trim(), [0, 46, 40, 34, 30, 28, 28][+t[1]], true); } else if (t === 'ul' || t === 'ol') [...c.children].forEach((li, k) => add((t === 'ul' ? '• ' : k + 1 + '. ') + li.textContent.trim(), 28, false, 24)); else if (t === 'table') c.querySelectorAll('tr').forEach((tr) => add([...tr.children].map((x) => x.textContent.trim()).join('   |   '), 26)); else if (t === 'div' || t === 'section') walk(c); else { add(c.textContent.trim(), 28); add('', 10); } } };
  if (b.children.length) walk(b); else b.textContent.split('\n').forEach((l) => add(l, 28));
  const pages = []; let cv = mk(), g = cv.getContext('2d'), y = M; const fresh = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#111'; y = M; }; fresh();
  const font = (s, b2) => `${b2 ? 'bold ' : ''}${s}px "Helvetica Neue", Arial, "Noto Sans", sans-serif`;
  for (const L of lines) {
    g.font = font(L.size, L.bold); const lh = Math.round(L.size * 1.4); const words = L.text.split(/(\s+)/); let cur = '';
    const flush = (s) => { if (y + lh > H - M) { pages.push(cv); cv = mk(); g = cv.getContext('2d'); fresh(); g.font = font(L.size, L.bold); } g.font = font(L.size, L.bold); g.fillText(s, M + L.indent, y + L.size); y += lh; };
    if (!L.text) { y += lh * 0.5; continue; }
    for (const w of words) { if (g.measureText(cur + w).width > W - 2 * M - L.indent && cur.trim()) { flush(cur.trimEnd()); cur = w.trimStart(); } else cur += w; }
    if (cur.trim()) flush(cur.trimEnd());
  }
  pages.push(cv);
  const jp = []; for (const c of pages) { const bl = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9)); jp.push({ jpg: new Uint8Array(await bl.arrayBuffer()), w: c.width, h: c.height }); }
  return pdfFromJpegs(jp);
}
