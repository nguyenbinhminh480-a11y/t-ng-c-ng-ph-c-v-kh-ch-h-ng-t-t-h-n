// Quét SAST bảo mật mức token + gấp hằng chuỗi cho JavaScript đầu ra/nguồn.
import { foldStringExpr, tokenizeJs } from './js-lexer.mjs';

const FORBIDDEN_JS_PROPS = new Set([
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'createContextualFragment',
  'writeln',
  'cookie',
  'importScripts', 'setHTMLUnsafe', 'parseHTMLUnsafe', 'srcdoc', 'parseFromString', 'setAttributeNS', 'setAttributeNode', 'setAttributeNodeNS', 'createHTMLDocument', 'execCommand',
]);

const FORBIDDEN_JS_IDENTIFIERS = new Set([
  'eval',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'sendBeacon',
  'WebTransport',
  'RTCPeerConnection',
  'importScripts', 'fetchLater', 'SharedWorker', 'DOMParser', 'WebSocketStream', 'XSLTProcessor', 'RTCDataChannel',
]);

const FORBIDDEN_DOCUMENT_PROPS = new Set(['write', 'writeln', 'cookie']);
const FORBIDDEN_GLOBAL_FUNCS = new Set(['eval', 'Function']);
const WORKER_DOM_NAMES = new Set(['document', 'window', 'localStorage', 'sessionStorage']);
const TIMER_FUNCS = new Set(['setTimeout', 'setInterval']);
const DEFAULT_ALLOWED_JS_HOSTS = new Set(['data-api.binance.vision', 'www.w3.org']);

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
    if (name === 'constructor' || FORBIDDEN_JS_PROPS.has(name) || FORBIDDEN_JS_IDENTIFIERS.has(name) || FORBIDDEN_GLOBAL_FUNCS.has(name) || FORBIDDEN_DOCUMENT_PROPS.has(name) || TIMER_FUNCS.has(name)) {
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
    if (tok.type === 'id' && prev?.value !== '.' && prev?.value !== '?.' && (next?.value === '=' || next?.value === '+=')) {
      const folded = foldStringExpr(tokens, i + 2, consts);
      const base = next.value === '+=' ? consts.get(tok.value) : '';
      if (folded && base !== undefined && !['.', '?.', '[', '('].includes(tokens[folded.next]?.value ?? '')) consts.set(tok.value, base + folded.value);
      else consts.delete(tok.value);
    }

    if (tok.type === 'str' || tok.type === 'tpl_only' || tok.type === 'tpl_head' || tok.type === 'tpl_mid' || tok.type === 'tpl_tail' || (tok.type === 'id' && consts.has(tok.value))) {
      const folded = foldStringExpr(tokens, i, consts);
      const val = folded ? folded.value : tok.value;
      if (tok.type === 'str' && next?.type === 'punct' && next.value === ':' && prev?.type === 'punct' && (prev.value === '{' || prev.value === ',')) checkFoldedKey(tok.value, 'khóa chuỗi đối tượng');
      if ((folded && (folded.next > i + 1 || tok.type === 'id')) || (tok.type === 'str' && prev?.value === '[' && next?.value === ',')) checkFoldedKey(val, 'chuỗi ghép động');
      const urlVal = val.replaceAll(/[\t\n\r]+/g, '');
      if (/(?:(?:java|vb)script:|data:\s*(?:text\/(?:html|javascript|xml)|application\/(?:javascript|ecmascript|xhtml\+xml)|image\/svg\+xml))/i.test(urlVal)) {
        violations.push('Phát hiện chuỗi javascript: bị cấm');
      }
      if (checkHosts) {
        for (const m of urlVal.matchAll(/(?:https?|wss?):[/\\]*(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|[\w.-]+(?:\\[^\s/?#'"`<>]+)?)|(?:^|[\s"'`(,=])[/\\]{2,}(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|(?:(?:[a-z0-9-]+\.)+[a-z0-9-]*|localhost|0x[0-9a-f]+|\d+)(?:\\[^\s/?#'"`<>]+)?)(?=[:/?#\\]|$)/gi)) {
          const host = (m[1] ?? m[2])?.toLowerCase();
          if (host && (!allowedHosts.has(host) || (host !== 'www.w3.org' && !/^https:\/\//i.test(m[0])))) {
            violations.push(`Phát hiện địa chỉ ngoài danh sách trắng: ${m[0]}`);
          }
        }
      }
    }

    if (tok.type === 'id' && prev?.type === 'punct' && (prev.value === '.' || prev.value === '?.')) {
      const owner = tokens[i - 2];
      if (tok.value === 'constructor' || FORBIDDEN_JS_PROPS.has(tok.value) || FORBIDDEN_GLOBAL_FUNCS.has(tok.value) || FORBIDDEN_JS_IDENTIFIERS.has(tok.value)) {
        violations.push(`Phát hiện thuộc tính nguy hiểm .${tok.value}`);
      }
      if (owner?.type === 'id' && owner.value === 'document' && (FORBIDDEN_DOCUMENT_PROPS.has(tok.value) || tok.value === 'open')) {
        violations.push(`Phát hiện document.${tok.value}`);
      }
      const argStart = next?.value === '(' ? i + 2 : next?.value === '?.' && tokens[i + 2]?.value === '(' ? i + 3 : 0;
      if (tok.value === 'setAttribute' && argStart) { const attr = foldStringExpr(tokens, argStart, consts), rawA = attr?.value ?? (tokens[argStart]?.type === 'tpl_head' || tokens[argStart]?.type === 'str' ? tokens[argStart].value : ''); if (rawA && (attr ? /^(?:on[a-z]+|srcdoc|innerhtml|outerhtml|style)$/i : /^on[a-z]*$/i).test(rawA)) violations.push(`Phát hiện setAttribute("${rawA}") bị cấm`); }
      if (owner?.type === 'id' && ((owner.value === 'Reflect' && (tok.value === 'get' || tok.value === 'set' || tok.value === 'defineProperty' || tok.value === 'getOwnPropertyDescriptor')) || (owner.value === 'Object' && (tok.value === 'defineProperty' || tok.value === 'getOwnPropertyDescriptor'))) && argStart) {
        let depth = 1;
        let p = argStart;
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

    if (tok.type === 'punct' && tok.value === '[') {
      const isMemberAccess = prev && (prev.type === 'id' || prev.type === 'str' || prev.type === 'tpl_only' || prev.type === 'tpl_tail' || prev.type === 'num' || (prev.type === 'punct' && (prev.value === ')' || prev.value === ']' || prev.value === '?.' || prev.value === '{' || prev.value === ',')));
      if (isMemberAccess) {
        const folded = foldStringExpr(tokens, i + 1, consts);
        if (folded && tokens[folded.next]?.type === 'punct' && tokens[folded.next]?.value === ']') {
          checkFoldedKey(folded.value, 'truy cập thuộc tính động [...]');
          const host = prev.value === '?.' ? tokens[i - 2] : prev;
          if (folded.value === 'setAttribute' || (host?.type === 'id' && ((host.value === 'Reflect' && /^(?:get|set|defineProperty|getOwnPropertyDescriptor)$/.test(folded.value)) || (host.value === 'Object' && /^(?:defineProperty|getOwnPropertyDescriptor)$/.test(folded.value))))) violations.push(`Phát hiện truy cập động ["${folded.value}"] bị cấm`);
        }
      }
      continue;
    }

    if (tok.type === 'id') {
      const isObjKey = next?.type === 'punct' && next.value === ':' && prev?.type === 'punct' && (prev.value === '{' || prev.value === ',');
      if (FORBIDDEN_JS_PROPS.has(tok.value) || (tok.value === 'constructor' && next?.value !== '(')) violations.push(`Phát hiện thuộc tính nguy hiểm .${tok.value}`);
      else if (isObjKey && !FORBIDDEN_JS_IDENTIFIERS.has(tok.value) && tok.value !== 'Function' && !(worker && WORKER_DOM_NAMES.has(tok.value))) continue;

      if (FORBIDDEN_JS_IDENTIFIERS.has(tok.value)) {
        violations.push(`Phát hiện định danh bị cấm: ${tok.value}`);
      }
      if (tok.value === 'Function') {
        violations.push('Phát hiện gọi Function / new Function bị cấm');
      }
      if (worker && WORKER_DOM_NAMES.has(tok.value)) {
        violations.push(`Worker tham chiếu môi trường trang: ${tok.value}`);
      }
      if (TIMER_FUNCS.has(tok.value) && next?.type === 'punct' && (next.value === '?.' || next.value === ')') && tokens[i + 2]?.value === '(') {
        const a = foldStringExpr(tokens, i + 3, consts);
        if ((a && (tokens[a.next]?.value === ',' || tokens[a.next]?.value === ')')) || tokens[i + 3]?.type === 'tpl_head' || ((tokens[i + 3]?.type === 'str' || tokens[i + 3]?.type === 'tpl_only' || (tokens[i + 3]?.type === 'id' && consts.has(tokens[i + 3]?.value ?? ''))) && tokens[i + 4]?.value === '+')) {
          violations.push(`Phát hiện ${tok.value} nhận chuỗi thực thi mã`);
        }
      } else if (TIMER_FUNCS.has(tok.value) && next?.type === 'punct' && next.value === '(') {
        const arg0 = foldStringExpr(tokens, i + 2, consts);
        if ((arg0 && (tokens[arg0.next]?.value === ',' || tokens[arg0.next]?.value === ')')) || tokens[i + 2]?.type === 'tpl_head' || ((tokens[i + 2]?.type === 'str' || tokens[i + 2]?.type === 'tpl_only' || (tokens[i + 2]?.type === 'id' && consts.has(tokens[i + 2]?.value ?? ''))) && tokens[i + 3]?.value === '+')) {
          violations.push(`Phát hiện ${tok.value} nhận chuỗi thực thi mã`);
        }
      } else if (TIMER_FUNCS.has(tok.value) && next?.type === 'punct' && (next.value === '.' || next.value === '?.') && /^(?:call|apply|bind)$/.test(tokens[i + 2]?.value ?? '')) violations.push(`Phát hiện ${tok.value}.${tokens[i + 2]?.value} bị cấm`);
      if (tok.value === 'import' && next?.type === 'punct' && next.value === '(') {
        const arg0 = tokens[i + 2];
        const arg1 = tokens[i + 3];
        const isStaticLiteral = arg0?.type === 'str' && /^\.\.?\//.test(arg0.value) && arg1?.type === 'punct' && arg1.value === ')';
        if (!isStaticLiteral && !allowDynamicImport) {
          violations.push('Phát hiện import(...) động không phải hằng chuỗi tĩnh');
        }
      }
    }
  }

  return [...new Set(violations)];
}
