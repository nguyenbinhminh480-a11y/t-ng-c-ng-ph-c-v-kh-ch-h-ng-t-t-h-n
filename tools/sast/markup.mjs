// Trích xuất và kiểm định an toàn tài nguyên HTML/CSS (bỏ chú thích, chống inline handler/javascript:/expression/@import).

/** Bỏ chú thích HTML <!-- ... --> trước khi trích xuất thẻ/thuộc tính.
 * @param {string} html @returns {string} */
export function stripHtmlComments(html) {
  let out = '';
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      if (html[i + 4] === '>') { i += 5; continue; }
      if (html[i + 4] === '-' && html[i + 5] === '>') { i += 6; continue; }
      const end = html.slice(i + 4).search(/--!?>/);
      i = end === -1 ? html.length : i + 4 + end + (html[i + 4 + end + 2] === '!' ? 4 : 3);
      continue;
    }
    out += html[i++];
  }
  return out;
}

/** Quét thẻ HTML (bỏ chú thích, hỗ trợ thuộc tính nháy kép, nháy đơn và không nháy).
 * @param {string} html
 * @returns {{
 *   refs: string[],
 *   dataNext: string[],
 *   dataPhoto: string,
 *   inlineScript: boolean,
 *   inlineHandler: string | null,
 *   hasJavascriptUrl: boolean,
 * }} */
export function parseHtmlAssets(html) {
  const clean = html;
  /** @type {string[]} */
  const refs = [];
  /** @type {string[]} */
  let dataNext = [];
  let dataPhoto = '';
  let inlineScript = false;
  /** @type {string | null} */
  let inlineHandler = null;
  let hasJavascriptUrl = false;

  let i = 0;
  while (i < clean.length) {
    const open = clean.indexOf('<', i);
    if (open === -1) break;
    if (clean.startsWith('<!--', open)) { const cm = /^<!--(?:>|->|[\s\S]*?--!?>)/.exec(clean.slice(open)); i = cm ? open + cm[0].length : clean.length; continue; }
    const tagMatch = clean.slice(open + 1).match(/^(\/?[A-Za-z][A-Za-z0-9:-]*)/);
    if (!tagMatch) { const next = clean[open + 1]; if (next === '!' || next === '?' || next === '/') { const gt = clean.indexOf('>', open + 2); i = gt === -1 ? clean.length : gt + 1; } else i = open + 1; continue; }
    const tagName = (tagMatch[1] ?? '').toLowerCase();
    let p = open + 1 + tagName.length;
    let hasSrc = false;
    /** @type {Array<{ name: string, value: string }>} */
    const attrs = [];

    while (p < clean.length) {
      while (p < clean.length && /\s/.test(clean[p] ?? '')) p++;
      if (clean[p] === '>' || (clean[p] === '/' && clean[p + 1] === '>')) {
        p = clean[p] === '/' ? p + 2 : p + 1;
        break;
      }
      const nameStart = p;
      while (p < clean.length && !/[\s=/>]/.test(clean[p] ?? '')) p++;
      const attrName = clean.slice(nameStart, p).toLowerCase();
      if (!attrName) { p++; continue; }
      while (p < clean.length && /\s/.test(clean[p] ?? '')) p++;
      let value = '';
      if (clean[p] === '=') {
        p++;
        while (p < clean.length && /\s/.test(clean[p] ?? '')) p++;
        const q = clean[p];
        if (q === '"' || q === "'") {
          p++;
          const valStart = p;
          while (p < clean.length && clean[p] !== q) p++;
          value = clean.slice(valStart, p);
          if (p < clean.length) p++;
        } else {
          const valStart = p;
          while (p < clean.length && !/[\s>]/.test(clean[p] ?? '')) p++;
          value = clean.slice(valStart, p);
        }
      }
      attrs.push({ name: attrName, value });
    }
    if (tagName.startsWith('/')) { i = p; continue; }

    for (const { name, value } of attrs) {
      if (name === 'src' && value.trim() && !/^\s*(?:data:|#|javascript:)/i.test(value.replaceAll(/[\t\n\r]+/g, ''))) hasSrc = true;
      if ((/^on[a-z]+$/.test(name) || name === 'srcdoc' || name === 'style') && !inlineHandler) inlineHandler = name;
      const urlHead = value.replaceAll(/&#(?:x[0-9a-f]+|\d+);?|&(?:colon|tab|newline|equals|semi);/gi, m => {
        const l = m.toLowerCase();
        if (l.startsWith('&c')) return ':';
        if (l.startsWith('&e')) return '=';
        if (l.startsWith('&s')) return ';';
        if (l[1] !== '#') return '';
        const cp = l.startsWith('&#x') ? Number.parseInt(l.slice(3), 16) : Number.parseInt(l.slice(2), 10);
        return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '';
      }).replaceAll(/[\t\n\r]+/g, '');
      let k = 0;
      while (k < urlHead.length && urlHead.charCodeAt(k) <= 0x20) k++;
      if (/^(?:java|vb)script:/i.test(urlHead.slice(k)) || (name === 'content' && /(?:(?:^|[;,\s])url\s*=|^\s*\d+(?:\.\d*)?\s*[;,])\s*['"]?\s*(?:java|vb)script:/i.test(urlHead))) {
        hasJavascriptUrl = true;
      }
      if ((name === 'src' || name === 'href' || name === 'xlink:href' || name === 'background' || name === 'action' || name === 'formaction' || name === 'srcset' || name === 'imagesrcset' || name === 'poster' || name === 'ping' || (name === 'data' && tagName === 'object') || (name === 'content' && /(?:(?:^|[;,\s])url\s*=|^\s*\d+(?:\.\d*)?\s*[;,]\s*\S)/i.test(urlHead))) && value && (name === 'srcset' || name === 'imagesrcset' || name === 'ping' || name === 'content' || /^\s*data:\s*(?:text\/(?:html|javascript|css|xml)|application\/(?:javascript|ecmascript|xhtml\+xml))/i.test(urlHead) || (tagName !== 'link' && /^\s*data:\s*image\/svg\+xml/i.test(urlHead)) || !/^\s*(?:data:|#|javascript:)/i.test(urlHead))) {
        refs.push(value);
      }
      if (name === 'data-next') dataNext = value.split(/\s+/).filter(Boolean);
      if (name === 'data-photo') dataPhoto = value;
    }
    if (tagName === 'script' && !hasSrc) inlineScript = true;
    if (/^(?:style|base|iframe|fencedframe|frame|frameset|object|embed|applet|foreignobject|noscript)$/.test(tagName) && !inlineHandler) inlineHandler = tagName;
    if (/^(?:title|textarea|script|xmp|noembed|noframes)$/.test(tagName)) { const end = clean.slice(p).search(new RegExp(`</${tagName}[\\s/>]`, 'i')); p = end === -1 ? clean.length : p + end; }
    i = p;
  }

  return { refs, dataNext, dataPhoto, inlineScript, inlineHandler, hasJavascriptUrl };
}

/** Bỏ chú thích CSS /* ... * / mà không làm hỏng chuỗi trích dẫn bên trong CSS.
 * @param {string} css @returns {string} */
export function stripCssComments(css) {
  let out = '';
  let i = 0;
  while (i < css.length) {
    const c = css[i];
    if (c === '"' || c === "'") {
      const q = c;
      out += css[i++];
      while (i < css.length) {
        if (css[i] === '\\' && i + 1 < css.length) { const step = css[i + 1] === '\r' && css[i + 2] === '\n' ? 3 : 2; out += css.slice(i, i + step); i += step; continue; }
        const ch = css[i++];
        out += ch;
        if (ch === q || ch === '\n' || ch === '\r' || ch === '\f') break;
      }
      continue;
    }
    if (!/[\w-]/.test(css[i - 1] ?? '') && /^url\(\s*[^\s"')}\n\r\f]/i.test(css.slice(i))) { const start = i; i += 4; while (i < css.length && !/[)}]/.test(css[i] ?? '')) i += css[i] === '\\' && i + 1 < css.length ? 2 : 1; out += css.slice(start, i); continue; }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      out += ' '; i = end === -1 ? css.length : end + 2;
      continue;
    }
    out += css[i++];
  }
  return out;
}

/** Trích xuất mọi url(...) và phát hiện quy tắc CSS nguy hiểm ngoài chú thích.
 * @param {string} css @returns {{ urls: string[], violations: string[] }} */
export function parseCssAssets(css) {
  const clean = stripCssComments(css).replaceAll(/\\(?:\r\n|[\n\r\f]|[0-9a-f]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f0-9a-f])/gi, m => {
    const r = m.slice(1);
    if (/^[\r\n\f]/.test(r)) return '';
    if (r === '"' || r === "'" || r === '\\') return m;
    const b = r.trimEnd();
    if (!/^[0-9a-f]+$/i.test(b)) return r;
    const cp = Number.parseInt(b, 16);
    if (cp === 0x22 || cp === 0x27 || cp === 0x5c) return `\\${String.fromCodePoint(cp)}`;
    return cp > 0 && cp <= 0x10ffff && cp !== 0x0a && cp !== 0x0d && cp !== 0x0c ? String.fromCodePoint(cp) : '';
  });
  /** @type {string[]} */
  const urls = [];
  /** @type {string[]} */
  const violations = [];

  if (/\bexpression\s*\(/i.test(clean)) violations.push('CSS chứa expression(...) bị cấm');
  if (/javascript:/i.test(clean.replaceAll(/[\t\n\r]+/g, ''))) violations.push('CSS chứa javascript: bị cấm');
  if (/@import(?:\s|['"(]|url\s*\()/i.test(clean)) violations.push('CSS chứa @import bị cấm');
  if (/\b(?:-webkit-)?image-set\s*\([^)]*['"]/i.test(clean.replaceAll(/"(?:\\.|[^"\\\n\r\f])*"|'(?:\\.|[^'\\\n\r\f])*'|\b(?:url|type)\s*\((?:[^()"']|"(?:\\.|[^"\\\n\r\f])*"|'(?:\\.|[^'\\\n\r\f])*')*\)/gi, m => (m[0] === '"' || m[0] === "'" ? m : '')))) violations.push('CSS chứa image-set chuỗi URL bị cấm');

  let idx = 0;
  /** @param {number} from */ const findClose = from => { const k = clean.slice(from).search(/[)}]/); return k === -1 ? -1 : from + k; };
  while (idx < clean.length) {
    const m = clean.slice(idx).match(/"(?:\\.|[^"\\\n\r\f])*"|'(?:\\.|[^'\\\n\r\f])*'|\burl\s*\(/i);
    if (!m || m.index === undefined) break;
    let p = idx + m.index + m[0].length;
    if (m[0][0] === '"' || m[0][0] === "'") { idx = p; continue; }
    while (p < clean.length && /\s/.test(clean[p] ?? '')) p++;
    let val;
    const q = clean[p];
    if (q === '"' || q === "'") {
      p++;
      const start = p;
      while (p < clean.length && clean[p] !== q && clean[p] !== '\n' && clean[p] !== '\r' && clean[p] !== '\f') {
        if (clean[p] === '\\' && p + 1 < clean.length) p += 2;
        else p++;
      }
      val = clean.slice(start, p);
    } else {
      const start = p;
      const close = findClose(p);
      val = clean.slice(start, close === -1 ? clean.length : close).trim();
    }
    const close = findClose(p);
    idx = close === -1 ? clean.length : close + 1;
    const vNorm = val.replaceAll(/[\t\n\r]+/g, '');
    if (/^\s*data:\s*(?:text\/(?:html|javascript|css|xml)|application\/(?:javascript|ecmascript|xhtml\+xml)|image\/svg\+xml)/i.test(vNorm)) violations.push('CSS chứa url(data:) nguy hiểm bị cấm');
    else if (val && !/^\s*data:/i.test(vNorm)) urls.push(val);
  }
  return { urls, violations };
}
