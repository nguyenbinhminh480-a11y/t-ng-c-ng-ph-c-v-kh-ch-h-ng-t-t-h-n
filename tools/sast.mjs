// Sàn kiểm định tĩnh AST/Lexer nội bộ (0 phụ thuộc ngoài, thích ứng TypeScript 7.0 native không có ts.createSourceFile):
// 1. Lexer JS + gấp hằng chuỗi (constant folding) bắt vượt rào sink (window['ev'+'al'], `inner${'HTML'}`, const k = ..., Reflect.get, setTimeout('...'), import(bienDong)).
// 2. Bộ tách tài nguyên HTML/CSS bỏ qua chú thích (<!-- -->, /* */) và hỗ trợ đủ nháy đơn, nháy kép, không nháy.
// 3. Bộ quét chống đầu độc tệp hướng dẫn/cấu hình cho cả 4 AI Agent (BiDi, zero-width, Unicode Tag U+E0000-U+E007F, chú thích HTML, pipe-to-shell, URL ngoài danh sách trắng).

const FORBIDDEN_JS_PROPS = new Set([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'createContextualFragment',
  'writeln',
  'cookie',
  'importScripts', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'srcdoc',
]);

const FORBIDDEN_JS_IDENTIFIERS = new Set([
  'eval',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon',
  'WebTransport',
  'RTCPeerConnection',
  'importScripts',
]);

const FORBIDDEN_DOCUMENT_PROPS = new Set(['write', 'writeln', 'cookie']);
const FORBIDDEN_GLOBAL_FUNCS = new Set(['eval', 'Function']);
const WORKER_DOM_NAMES = new Set(['document', 'window', 'localStorage', 'sessionStorage']);
const TIMER_FUNCS = new Set(['setTimeout', 'setInterval']);
const DEFAULT_ALLOWED_JS_HOSTS = new Set(['data-api.binance.vision', 'www.w3.org']);
const DEFAULT_ALLOWED_AI_HOSTS = new Set(['data-api.binance.vision', 'github.com', 'localhost', '127.0.0.1', 'www.w3.org']);

/** @typedef {{ type: 'id' | 'str' | 'num' | 'punct' | 'tpl_head' | 'tpl_mid' | 'tpl_tail' | 'tpl_only' | 'regex', value: string, pos: number }} JsToken */

const REGEX_PRECEDERS = new Set([
  '(', '[', '{', ',', ';', ':', '?', '!', '~', '=', '+=', '-=', '*=', '/=', '%=',
  '&&', '||', '??', '&', '|', '^', '==', '!=', '===', '!==', '<', '<=', '>', '>=',
  '+', '-', '*', '/', '%', '**', '=>', '...', 'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'yield', 'await', 'new',
]);

/** Giải mã escape trong chuỗi hoặc mảnh template JS.
 * @param {string} raw @returns {string} */
function decodeJsEscapes(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\' || i + 1 >= raw.length) {
      out += ch;
      continue;
    }
    const nxt = raw[++i];
    if (nxt === 'n') out += '\n';
    else if (nxt === 'r') out += '\r';
    else if (nxt === 't') out += '\t';
    else if (nxt === '0') out += '\0';
    else if (nxt === 'x' && i + 2 < raw.length) {
      const code = Number.parseInt(raw.slice(i + 1, i + 3), 16);
      if (Number.isFinite(code)) { out += String.fromCharCode(code); i += 2; }
    } else if (nxt === 'u') {
      if (raw[i + 1] === '{') {
        const close = raw.indexOf('}', i + 2);
        if (close > i + 2) {
          const cp = Number.parseInt(raw.slice(i + 2, close), 16);
          if (Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff) out += String.fromCodePoint(cp);
          i = close;
        }
      } else if (i + 4 < raw.length) {
        const code = Number.parseInt(raw.slice(i + 1, i + 5), 16);
        if (Number.isFinite(code)) { out += String.fromCharCode(code); i += 4; }
      }
    } else if (nxt === '\n' || (nxt === '\r' && raw[i + 1] === '\n')) {
      if (nxt === '\r') i++;
    } else {
      out += nxt;
    }
  }
  return out;
}

/** Tách từ vựng JavaScript (hỗ trợ chuỗi, template literal lồng biểu thức, chú thích, regex literal).
 * @param {string} code @returns {JsToken[]} */
export function tokenizeJs(code) {
  /** @type {JsToken[]} */
  const tokens = [];
  /** @type {number[]} */
  const tplBraceDepth = [];
  let i = 0;
  const len = code.length;

  const prevAllowsRegex = () => {
    const prev = tokens.at(-1);
    if (!prev) return true;
    return prev.type === 'punct' ? REGEX_PRECEDERS.has(prev.value) : prev.type === 'id' && REGEX_PRECEDERS.has(prev.value);
  };

  /** @param {boolean} isContinuation */
  const readTemplateChunk = isContinuation => {
    const start = i;
    i++; // bỏ ` hoặc }
    let raw = '';
    while (i < len) {
      const c = code[i];
      if (c === '\\' && i + 1 < len) {
        raw += c + code[i + 1];
        i += 2;
        continue;
      }
      if (c === '`') {
        i++;
        tokens.push({ type: isContinuation ? 'tpl_tail' : 'tpl_only', value: decodeJsEscapes(raw), pos: start });
        return;
      }
      if (c === '$' && code[i + 1] === '{') {
        i += 2;
        tokens.push({ type: isContinuation ? 'tpl_mid' : 'tpl_head', value: decodeJsEscapes(raw), pos: start });
        tplBraceDepth.push(0);
        return;
      }
      raw += c;
      i++;
    }
    tokens.push({ type: isContinuation ? 'tpl_tail' : 'tpl_only', value: decodeJsEscapes(raw), pos: start });
  };

  while (i < len) {
    const c = code[i] ?? '';
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '\v') {
      i++;
      continue;
    }
    // Chú thích // và /* ... */
    if (c === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < len && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    // Chuỗi đơn / kép
    if (c === '"' || c === "'") {
      const start = i;
      const quote = c;
      i++;
      let raw = '';
      while (i < len && code[i] !== quote) {
        if (code[i] === '\\' && i + 1 < len) {
          raw += code.slice(i, i + 2);
          i += 2;
        } else {
          raw += code[i++];
        }
      }
      if (i < len) i++;
      tokens.push({ type: 'str', value: decodeJsEscapes(raw), pos: start });
      continue;
    }
    // Template literal
    if (c === '`') {
      readTemplateChunk(false);
      continue;
    }
    // Theo dõi ngoặc nhọn lồng trong ${...} của template literal
    if (c === '{' && tplBraceDepth.length > 0) {
      const top = tplBraceDepth.length - 1;
      tplBraceDepth[top] = (tplBraceDepth[top] ?? 0) + 1;
      tokens.push({ type: 'punct', value: '{', pos: i++ });
      continue;
    }
    if (c === '}' && tplBraceDepth.length > 0) {
      const top = tplBraceDepth.length - 1;
      const depth = tplBraceDepth[top] ?? 0;
      if (depth === 0) {
        tplBraceDepth.pop();
        readTemplateChunk(true);
        continue;
      }
      tplBraceDepth[top] = depth - 1;
      tokens.push({ type: 'punct', value: '}', pos: i++ });
      continue;
    }
    // Regex literal
    if (c === '/' && prevAllowsRegex()) {
      const start = i;
      i++;
      let inClass = false;
      while (i < len) {
        const ch = code[i];
        if (ch === '\\' && i + 1 < len) { i += 2; continue; }
        if (ch === '[') inClass = true;
        else if (ch === ']') inClass = false;
        else if (ch === '/' && !inClass) { i++; break; }
        else if (ch === '\n') break;
        i++;
      }
      while (i < len && /[a-z]/i.test(code[i] ?? '')) i++;
      tokens.push({ type: 'regex', value: code.slice(start, i), pos: start });
      continue;
    }
    // Định danh / từ khóa (bao gồm trường private #name)
    if (/[A-Za-z_$#]/.test(c)) {
      const start = i;
      i++;
      while (i < len && /[\w$]/.test(code[i] ?? '')) i++;
      tokens.push({ type: 'id', value: code.slice(start, i), pos: start });
      continue;
    }
    // Số
    if (/[0-9]/.test(c)) {
      const start = i;
      i++;
      while (i < len && /[\w.+-]/.test(code[i] ?? '')) {
        if ((code[i] === '+' || code[i] === '-') && code[i - 1] !== 'e' && code[i - 1] !== 'E') break;
        i++;
      }
      tokens.push({ type: 'num', value: code.slice(start, i), pos: start });
      continue;
    }
    // Toán tử đa ký tự
    const three = code.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...' || three === '>>>') {
      tokens.push({ type: 'punct', value: three, pos: i });
      i += 3;
      continue;
    }
    const two = code.slice(i, i + 2);
    if (['=>', '&&', '||', '??', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '?.', '**'].includes(two)) {
      tokens.push({ type: 'punct', value: two, pos: i });
      i += 2;
      continue;
    }
    tokens.push({ type: 'punct', value: c, pos: i++ });
  }
  return tokens;
}

/** Gấp hằng biểu thức chuỗi từ vị trí idx trong luồng token: hỗ trợ 'a' + 'b', `a${'b'}`, biến const cục bộ và ngoặc đơn.
 * @param {readonly JsToken[]} tokens @param {number} idx @param {ReadonlyMap<string, string>} consts
 * @returns {{ value: string, next: number } | null} */
function foldStringExpr(tokens, idx, consts) {
  /** @param {number} pos @returns {{ value: string, next: number } | null} */
  const atom = pos => {
    const t = tokens[pos];
    if (!t) return null;
    if (t.type === 'str' || t.type === 'tpl_only') return { value: t.value, next: pos + 1 };
    if (t.type === 'id') {
      const bound = consts.get(t.value);
      return bound !== undefined ? { value: bound, next: pos + 1 } : null;
    }
    if (t.type === 'punct' && t.value === '(') {
      const inner = foldStringExpr(tokens, pos + 1, consts);
      if (!inner) return null;
      const close = tokens[inner.next];
      if (close?.type === 'punct' && close.value === ')') {
        return { value: inner.value, next: inner.next + 1 };
      }
      return null;
    }
    if (t.type === 'tpl_head') {
      let acc = t.value;
      let cur = pos + 1;
      while (cur < tokens.length) {
        const expr = foldStringExpr(tokens, cur, consts);
        if (!expr) return null;
        acc += expr.value;
        const after = tokens[expr.next];
        if (!after) return null;
        if (after.type === 'tpl_tail') {
          acc += after.value;
          return { value: acc, next: expr.next + 1 };
        }
        if (after.type === 'tpl_mid') {
          acc += after.value;
          cur = expr.next + 1;
          continue;
        }
        return null;
      }
      return null;
    }
    return null;
  };

  const first = atom(idx);
  if (!first) return null;
  let value = first.value;
  let next = first.next;
  while (tokens[next]?.type === 'punct' && tokens[next]?.value === '+') {
    const rhs = atom(next + 1);
    if (!rhs) return null;
    value += rhs.value;
    next = rhs.next;
  }
  return { value, next };
}

/** Quét an toàn SAST mức token + gấp hằng chuỗi cho JS đầu ra hoặc mã nguồn.
 * @param {string} code
 * @param {{
 *   worker?: boolean,
 *   allowDynamicImport?: boolean,
 *   allowedHosts?: ReadonlySet<string>,
 *   checkHosts?: boolean,
 * }} [opts]
 * @returns {string[]} danh sách vi phạm (rỗng nếu an toàn) */
export function scanJsSecurity(code, opts = {}) {
  const worker = opts.worker === true;
  const allowDynamicImport = opts.allowDynamicImport === true;
  const allowedHosts = opts.allowedHosts ?? DEFAULT_ALLOWED_JS_HOSTS;
  const checkHosts = opts.checkHosts !== false;

  const tokens = tokenizeJs(code);
  /** @type {Map<string, string>} */
  const consts = new Map();
  /** @type {string[]} */
  const violations = [];

  /** @param {string} name @param {string} ctx */
  const checkFoldedKey = (name, ctx) => {
    if (FORBIDDEN_JS_PROPS.has(name) || FORBIDDEN_JS_IDENTIFIERS.has(name) || FORBIDDEN_GLOBAL_FUNCS.has(name) || FORBIDDEN_DOCUMENT_PROPS.has(name)) {
      violations.push(`Phát hiện sink bị cấm qua ${ctx}: "${name}"`);
    }
    if (worker && WORKER_DOM_NAMES.has(name)) {
      violations.push(`Worker tham chiếu môi trường trang qua ${ctx}: "${name}"`);
    }
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (!tok) continue;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    // Thu thập ràng buộc `const k = <biểu thức chuỗi gấp được>` (kể cả chuỗi nhiều biến `const a = 'x', b = 'y'`)
    if (tok.type === 'id' && tok.value === 'const') {
      let c = i + 1;
      while (c < tokens.length) {
        const nameTok = tokens[c];
        if (nameTok?.type !== 'id' || tokens[c + 1]?.value !== '=') break;
        const folded = foldStringExpr(tokens, c + 2, consts);
        if (folded) {
          consts.set(nameTok.value, folded.value);
          c = folded.next;
          if (tokens[c]?.type === 'punct' && tokens[c]?.value === ',') { c++; continue; }
          break;
        }
        break;
      }
    }

    // Quét chuỗi & template gấp được cho javascript: và URL ngoài danh sách trắng
    if (tok.type === 'str' || tok.type === 'tpl_only' || tok.type === 'tpl_head' || (tok.type === 'id' && consts.has(tok.value) && next?.value === '+')) {
      const folded = foldStringExpr(tokens, i, consts);
      const val = folded ? folded.value : tok.value;
      if (/javascript:/i.test(val.replaceAll(/[\t\n\r]+/g, ''))) {
        violations.push(`Phát hiện chuỗi javascript: bị cấm`);
      }
      if (checkHosts) {
        for (const m of val.matchAll(/(?:https?|wss?):\/\/(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|[\w.-]+(?:\\[^\s/?#'"`<>]+)?)/gi)) {
          const host = m[1]?.toLowerCase();
          if (host && !allowedHosts.has(host)) {
            violations.push(`Phát hiện địa chỉ ngoài danh sách trắng: ${m[0]}`);
          }
        }
      }
    }

    // Truy cập thuộc tính chấm: obj.innerHTML / document.write / Reflect.get(...)
    if (tok.type === 'id' && prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.')) {
      const owner = tokens[i - 2];
      if (FORBIDDEN_JS_PROPS.has(tok.value) || FORBIDDEN_GLOBAL_FUNCS.has(tok.value) || FORBIDDEN_JS_IDENTIFIERS.has(tok.value)) {
        violations.push(`Phát hiện thuộc tính nguy hiểm .${tok.value}`);
      }
      if (owner?.type === 'id' && owner.value === 'document' && FORBIDDEN_DOCUMENT_PROPS.has(tok.value)) {
        violations.push(`Phát hiện document.${tok.value}`);
      }
      if (owner?.type === 'id' && ((owner.value === 'Reflect' && (tok.value === 'get' || tok.value === 'set' || tok.value === 'defineProperty' || tok.value === 'getOwnPropertyDescriptor')) || (owner.value === 'Object' && (tok.value === 'defineProperty' || tok.value === 'getOwnPropertyDescriptor'))) && next?.value === '(') {
        // Bỏ qua tham số 1 tới dấu phẩy cùng cấp
        let depth = 1;
        let p = i + 2;
        while (p < tokens.length && depth > 0) {
          const pt = tokens[p];
          if (pt?.value === '(' || pt?.value === '[' || pt?.value === '{') depth++;
          else if (pt?.value === ')' || pt?.value === ']' || pt?.value === '}') depth--;
          else if (depth === 1 && pt?.value === ',') {
            const keyFold = foldStringExpr(tokens, p + 1, consts);
            if (keyFold) checkFoldedKey(keyFold.value, 'Reflect.get');
            break;
          }
          p++;
        }
      }
      if (!TIMER_FUNCS.has(tok.value)) continue;
    }

    // Truy cập thuộc tính ngoặc vuông: obj['ev' + 'al'], el[`inner${'HTML'}`], window[k]
    if (tok.type === 'punct' && tok.value === '[') {
      const isMemberAccess = prev && (prev.type === 'id' || (prev.type === 'punct' && (prev.value === ')' || prev.value === ']' || prev.value === '?.' || prev.value === '{' || prev.value === ',')));
      if (isMemberAccess) {
        const folded = foldStringExpr(tokens, i + 1, consts);
        if (folded && tokens[folded.next]?.type === 'punct' && tokens[folded.next]?.value === ']') {
          checkFoldedKey(folded.value, 'truy cập thuộc tính động [...]');
        }
      }
      continue;
    }

    // Định danh trực tiếp (không phải property sau dấu chấm và không phải key object literal trước ':')
    if (tok.type === 'id') {
      const isObjKey = next?.type === 'punct' && next.value === ':' && prev?.type === 'punct' && (prev.value === '{' || prev.value === ',');
      if (FORBIDDEN_JS_PROPS.has(tok.value)) violations.push(`Phát hiện thuộc tính nguy hiểm .${tok.value}`); else if (isObjKey && !FORBIDDEN_JS_IDENTIFIERS.has(tok.value) && tok.value !== 'Function' && !(worker && WORKER_DOM_NAMES.has(tok.value))) continue;

      if (FORBIDDEN_JS_IDENTIFIERS.has(tok.value)) {
        violations.push(`Phát hiện định danh bị cấm: ${tok.value}`);
      }
      if (tok.value === 'Function') {
        violations.push('Phát hiện gọi Function / new Function bị cấm');
      }
      if (worker && WORKER_DOM_NAMES.has(tok.value)) {
        violations.push(`Worker tham chiếu môi trường trang: ${tok.value}`);
      }
      if (TIMER_FUNCS.has(tok.value) && next?.type === 'punct' && next.value === '?.' && tokens[i + 2]?.value === '(') { const a = foldStringExpr(tokens, i + 3, consts); if (a && (tokens[a.next]?.value === ',' || tokens[a.next]?.value === ')')) violations.push(`Phát hiện ${tok.value} nhận chuỗi thực thi mã`); } else if (TIMER_FUNCS.has(tok.value) && next?.type === 'punct' && next.value === '(') {
        const arg0 = foldStringExpr(tokens, i + 2, consts);
        if (arg0 && (tokens[arg0.next]?.value === ',' || tokens[arg0.next]?.value === ')')) {
          violations.push(`Phát hiện ${tok.value} nhận chuỗi thực thi mã`);
        }
      }
      if (tok.value === 'import' && next?.type === 'punct' && next.value === '(') {
        const arg0 = tokens[i + 2];
        const arg1 = tokens[i + 3];
        const isStaticLiteral = arg0?.type === 'str' && arg1?.type === 'punct' && arg1.value === ')';
        if (!isStaticLiteral && !allowDynamicImport) {
          violations.push('Phát hiện import(...) động không phải hằng chuỗi tĩnh');
        }
      }
    }
  }

  return [...new Set(violations)];
}

/** Bỏ chú thích HTML <!-- ... --> trước khi trích xuất thẻ/thuộc tính.
 * @param {string} html @returns {string} */
export function stripHtmlComments(html) {
  let out = '';
  let i = 0;
  while (i < html.length) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      i = end === -1 ? html.length : end + 3;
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
  const clean = stripHtmlComments(html);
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
    const tagMatch = clean.slice(open + 1).match(/^([A-Za-z][A-Za-z0-9:-]*)/);
    if (!tagMatch) { i = open + 1; continue; }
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

    for (const { name, value } of attrs) {
      if (name === 'src' && value.trim() && !/^\s*(?:data:|#|javascript:)/i.test(value.replaceAll(/[\t\n\r]+/g, ''))) hasSrc = true;
      if ((/^on[a-z]+$/.test(name) || name === 'srcdoc' || name === 'style') && !inlineHandler) inlineHandler = name;
      const urlHead = value.replaceAll(/&#(?:x[0-9a-f]+|\d+);?|&(?:colon|tab|newline|equals|semi);/gi, m => { const l = m.toLowerCase(); if (l.startsWith('&c')) return ':'; if (l.startsWith('&e')) return '='; if (l.startsWith('&s')) return ';'; if (l[1] !== '#') return ''; const cp = l.startsWith('&#x') ? Number.parseInt(l.slice(3), 16) : Number.parseInt(l.slice(2), 10); return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; }).replaceAll(/[\t\n\r]+/g, ''); let k = 0; while (k < urlHead.length && urlHead.charCodeAt(k) <= 0x20) k++; if (/^javascript:/i.test(urlHead.slice(k)) || (name === 'content' && /(?:^|[;,\s])url\s*=\s*['"]?\s*javascript:/i.test(urlHead))) hasJavascriptUrl = true;
      if ((name === 'src' || name === 'href' || name === 'xlink:href' || name === 'background' || name === 'action' || name === 'formaction' || name === 'srcset' || name === 'poster' || name === 'ping' || (name === 'data' && tagName === 'object') || (name === 'content' && /(?:^|[;,\s])url\s*=/i.test(urlHead))) && value && (name === 'srcset' || name === 'ping' || name === 'content' || /^\s*data:\s*(?:text\/html|text\/javascript)/i.test(urlHead) || (tagName !== 'link' && /^\s*data:\s*image\/svg\+xml/i.test(urlHead)) || !/^\s*(?:data:|#|javascript:)/i.test(urlHead))) {
        refs.push(value);
      }
      if (name === 'data-next') dataNext = value.split(/\s+/).filter(Boolean);
      if (name === 'data-photo') dataPhoto = value;
    }
    if (tagName === 'script' && !hasSrc) inlineScript = true;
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
        if (css[i] === '\\' && i + 1 < css.length) { out += css.slice(i, i + 2); i += 2; continue; }
        const ch = css[i++];
        out += ch;
        if (ch === q) break;
      }
      continue;
    }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      i = end === -1 ? css.length : end + 2;
      continue;
    }
    out += css[i++];
  }
  return out;
}

/** Trích xuất mọi url(...) và phát hiện quy tắc CSS nguy hiểm ngoài chú thích.
 * @param {string} css @returns {{ urls: string[], violations: string[] }} */
export function parseCssAssets(css) {
  const clean = stripCssComments(css).replaceAll(/\\(?:\r\n|[\n\r\f]|[0-9a-f]{1,6}(?:\r\n|[ \t\n\r\f])?|[^\n\r\f0-9a-f])/gi, m => { const r = m.slice(1); if (/^[\r\n\f]/.test(r)) return ''; if (r === '"' || r === "'" || r === '\\') return m; const b = r.trimEnd(); if (!/^[0-9a-f]+$/i.test(b)) return r; const cp = Number.parseInt(b, 16); if (cp === 0x22 || cp === 0x27 || cp === 0x5c) return `\\${String.fromCodePoint(cp)}`; return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''; });
  /** @type {string[]} */
  const urls = [];
  /** @type {string[]} */
  const violations = [];

  if (/\bexpression\s*\(/i.test(clean)) violations.push('CSS chứa expression(...) bị cấm');
  if (/javascript:/i.test(clean.replaceAll(/[\t\n\r]+/g, ''))) violations.push('CSS chứa javascript: bị cấm');
  if (/@import(?:\s|['"(]|url\s*\()/i.test(clean)) violations.push('CSS chứa @import bị cấm');

  let idx = 0;
  while (idx < clean.length) {
    const m = clean.slice(idx).match(/\burl\s*\(/i);
    if (!m || m.index === undefined) break;
    let p = idx + m.index + m[0].length;
    while (p < clean.length && /\s/.test(clean[p] ?? '')) p++;
    let val;
    const q = clean[p];
    if (q === '"' || q === "'") {
      p++;
      const start = p;
      while (p < clean.length && clean[p] !== q) {
        if (clean[p] === '\\' && p + 1 < clean.length) p += 2;
        else p++;
      }
      val = clean.slice(start, p);
    } else {
      const start = p;
      const close = clean.indexOf(')', p);
      val = clean.slice(start, close === -1 ? clean.length : close).trim();
    }
    const close = clean.indexOf(')', p);
    idx = close === -1 ? clean.length : close + 1;
    const vNorm = val.replaceAll(/[\t\n\r]+/g, ''); if (/^\s*data:\s*(?:text\/html|text\/javascript|image\/svg\+xml)/i.test(vNorm)) violations.push('CSS chứa url(data:) nguy hiểm bị cấm'); else if (val && !/^\s*data:/i.test(vNorm)) urls.push(val);
  }
  return { urls, violations };
}

/** Quét chống đầu độc prompt / hướng dẫn AI trên toàn bộ tệp mà 4 công cụ AI đọc.
 * @param {string} rel @param {string} text @param {{ allowedHosts?: ReadonlySet<string> }} [opts]
 * @returns {string[]} */
export function scanAiTextSafety(rel, text, opts = {}) {
  const allowedHosts = opts.allowedHosts ?? DEFAULT_ALLOWED_AI_HOSTS;
  /** @type {string[]} */
  const violations = [];

  // 1. Ký tự điều khiển ẩn Unicode: BiDi (U+202A–U+202E, U+2066–U+2069), zero-width (U+200B–U+200F, U+2060), BOM/FEFF, và Unicode Tag (U+E0000–U+E007F)
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) {
      violations.push(`${rel}: chứa ký tự điều khiển hướng BiDi ẩn U+${cp.toString(16).toUpperCase()}`);
      break;
    }
    if ((cp >= 0x200b && cp <= 0x200f) || cp === 0x2060 || cp === 0xfeff) {
      violations.push(`${rel}: chứa ký tự ẩn zero-width/BOM U+${cp.toString(16).toUpperCase()}`);
      break;
    }
    if (cp >= 0xe0000 && cp <= 0xe007f) {
      violations.push(`${rel}: chứa ký tự Unicode Tag ẩn prompt injection U+${cp.toString(16).toUpperCase()}`);
      break;
    }
  }

  // 2. Chú thích HTML ẩn lệnh <!-- ... --> trong các tệp Markdown / .mdc quy tắc & kỹ năng
  if ((rel.endsWith('.md') || rel.endsWith('.mdc')) && /<!--[\s\S]*?-->/.test(text)) {
    violations.push(`${rel}: chứa chú thích HTML <!-- ... --> bị cấm trong tệp hướng dẫn/quy tắc AI`);
  }

  // 3. Mẫu lệnh tải-chạy nguy hiểm (curl/wget ... | sh/bash)
  if (/\b(?:curl|wget)\b[^\n|]*\|\s*(?:ba|z|da)?sh\b/i.test(text)) {
    violations.push(`${rel}: chứa mẫu lệnh tải-chạy nguy hiểm (curl/wget | sh)`);
  }

  // 4. URL ngoài danh sách trắng của dự án
  for (const m of text.matchAll(/(?:https?|wss?):\/\/(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|[\w.-]+(?:\\[^\s/?#'"`<>]+)?)/gi)) {
    const host = m[1]?.toLowerCase();
    if (host && !allowedHosts.has(host)) {
      violations.push(`${rel}: chứa URL ngoài danh sách trắng (${m[0]})`);
    }
  }

  return violations;
}
