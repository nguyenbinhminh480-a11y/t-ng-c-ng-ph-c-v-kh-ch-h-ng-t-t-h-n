// Lexer JavaScript nội bộ (0 phụ thuộc ngoài) + gấp hằng chuỗi (constant folding) cho SAST JS.

/** @typedef {{ type: 'id' | 'str' | 'num' | 'punct' | 'tpl_head' | 'tpl_mid' | 'tpl_tail' | 'tpl_only' | 'regex', value: string, pos: number }} JsToken */

const REGEX_PRECEDERS = new Set([
  '(', '[', '{', ',', ';', ':', '?', '!', '~', '=', '+=', '-=', '*=', '/=', '%=',
  '&&', '||', '??', '&', '|', '^', '==', '!=', '===', '!==', '<', '<=', '>', '>=',
  '+', '-', '*', '/', '%', '**', '>>>', '=>', '...', 'return', 'throw', 'case', 'in', 'of', 'typeof', 'void', 'delete', 'yield', 'await', 'new', 'else', 'do', 'default', 'break', 'continue', 'debugger', 'export',
]);
const ID_RE = /(?:[A-Za-z_$#]|\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4}))(?:[\w$]|\\u(?:\{[0-9a-fA-F]+\}|[0-9a-fA-F]{4}))*/y;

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
    } else if (nxt === '\n' || nxt === '\r' || nxt === '\u2028' || nxt === '\u2029') {
      if (nxt === '\r' && raw[i + 1] === '\n') i++;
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
    if (!prev || prev.type === 'tpl_head' || prev.type === 'tpl_mid') return true;
    if (prev.type === 'punct' && (prev.value === '++' || prev.value === '--')) return /[\n\r\u2028\u2029]/.test(code.slice(prev.pos, i));
    if (prev.type === 'punct' && (prev.value === ')' || prev.value === '}')) {
      const open = prev.value === ')' ? '(' : '{'; let d = 0, j = tokens.length - 1; for (; j >= 0; j--) if (tokens[j]?.type === 'punct') { if (tokens[j]?.value === prev.value) d++; else if (tokens[j]?.value === open && --d === 0) break; }
      const b = tokens[j - 1]; return open === '(' ? (b?.type === 'id' && /^(?:if|while|for|with)$/.test(b.value) && tokens[j - 2]?.value !== '.' && tokens[j - 2]?.value !== '?.') : (!b || (b.type !== 'tpl_head' && b.type !== 'tpl_mid' && ((b.type !== 'punct' && b.type !== 'id') || /^(?:[;{})]|=>|else|do)$/.test(b.value) || !REGEX_PRECEDERS.has(b.value)))); }
    return (prev.type === 'punct' || (prev.type === 'id' && tokens.at(-2)?.value !== '.' && tokens.at(-2)?.value !== '?.')) && REGEX_PRECEDERS.has(prev.value);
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
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '\f' || c === '\v' || c === '\u2028' || c === '\u2029' || c === '\ufeff') {
      i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      i += 2;
      while (i < len && code[i] !== '\n' && code[i] !== '\r' && code[i] !== '\u2028' && code[i] !== '\u2029') i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      i += 2;
      while (i < len && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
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
    if (c === '`') {
      readTemplateChunk(false);
      continue;
    }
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
        else if (ch === '\n' || ch === '\r' || ch === '\u2028' || ch === '\u2029') break;
        i++;
      }
      while (i < len && /[a-z]/i.test(code[i] ?? '')) i++;
      tokens.push({ type: 'regex', value: code.slice(start, i), pos: start });
      continue;
    }
    if (/[A-Za-z_$#]/.test(c) || (c === '\\' && code[i + 1] === 'u')) {
      const start = i;
      ID_RE.lastIndex = start;
      const hit = code.match(ID_RE)?.[0];
      if (hit) { tokens.push({ type: 'id', value: hit.includes('\\') ? decodeJsEscapes(hit) : hit, pos: start }); i = ID_RE.lastIndex; continue; }
    }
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
    const three = code.slice(i, i + 3);
    if (three === '===' || three === '!==' || three === '...' || three === '>>>') {
      tokens.push({ type: 'punct', value: three, pos: i });
      i += 3;
      continue;
    }
    const two = code.slice(i, i + 2);
    if (['=>', '&&', '||', '??', '==', '!=', '<=', '>=', '+=', '-=', '*=', '/=', '%=', '?.', '**', '++', '--'].includes(two)) {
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
export function foldStringExpr(tokens, idx, consts) {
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
/** Gỡ chú thích/chuỗi/regex JS bằng lexer ECMAScript thật. @param {string} code @param {(v: string) => string} [mapStr] @returns {string} */
export function stripJsCode(code, mapStr = () => "''") {
  let out = '', last = 0; for (const t of tokenizeJs(code)) { const s = t.type === 'regex' ? '/_/' : t.type === 'str' || t.type === 'tpl_only' ? mapStr(t.value) : t.type.startsWith('tpl_') ? '`' : t.value; const p = out.at(-1) ?? '', c = s[0] ?? ''; out += (/[\n\r\u2028\u2029]/.test(code.slice(last, t.pos)) ? '\n' : (/[\w$]/.test(p) && /[\w$]/.test(c)) || (p === c && '+-/'.includes(c)) ? ' ' : '') + s; last = t.pos + 1; }
  return out; }
