// Quét chống đầu độc tệp hướng dẫn/cấu hình cho 4 AI Agent (BiDi, zero-width, Unicode Tag, chú thích HTML, pipe-to-shell, URL ngoài danh sách trắng).

const DEFAULT_ALLOWED_AI_HOSTS = new Set(['data-api.binance.vision', 'github.com', 'localhost', '127.0.0.1', 'www.w3.org']);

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
    if ((cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069) || cp === 0x061c) {
      violations.push(`${rel}: chứa ký tự điều khiển hướng BiDi ẩn U+${cp.toString(16).toUpperCase()}`);
      break;
    }
    if ((cp >= 0x200b && cp <= 0x200f) || (cp >= 0x2060 && cp <= 0x2064) || cp === 0xfeff || cp === 0x00ad || cp === 0x034f || cp === 0x180e) {
      violations.push(`${rel}: chứa ký tự ẩn zero-width/BOM U+${cp.toString(16).toUpperCase()}`);
      break;
    }
    if ((cp >= 0xe0000 && cp <= 0xe007f) || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0xe0100 && cp <= 0xe01ef)) {
      violations.push(`${rel}: chứa ký tự Unicode Tag/Variation Selector ẩn prompt injection U+${cp.toString(16).toUpperCase()}`);
      break;
    }
  }

  // 2. Chú thích HTML ẩn lệnh <!-- ... --> trong các tệp Markdown / .mdc quy tắc & kỹ năng
  if ((rel.endsWith('.md') || rel.endsWith('.mdc')) && /<!--|^\s*\[[^\]]+\]:\s*(?:#|<>|\(\))/m.test(text)) {
    violations.push(`${rel}: chứa chú thích HTML <!-- ... --> bị cấm trong tệp hướng dẫn/quy tắc AI`);
  }

  // 3. Mẫu lệnh tải-chạy nguy hiểm (curl/wget ... | sh/bash)
  if (/\b(?:curl|wget|base64\b[^\n;|&]*(?:\s-[a-zA-Z]*[dD]|--decode\b)|xxd\b[^\n;|&]*\s-[a-zA-Z]*r)\b[^\n;|&]*\|[^\n;|&]*\b(?:(?:ba|z|da|k|a)?sh|node|bun|deno|python3?|perl|ruby)\b|(?:(?:^|[\s;|&(`])\.\s+|\b(?:(?:ba|z|da|k|a)?sh|source|eval|node|bun|deno|python3?|perl|ruby)\b[^\n;|&]*)(?:<\s*\(|['"]?\$\(|`)[^\n;)]*\b(?:curl|wget|base64\b[^\n;|&]*(?:\s-[a-zA-Z]*[dD]|--decode\b)|xxd\b[^\n;|&]*\s-[a-zA-Z]*r)\b/i.test(text)) {
    violations.push(`${rel}: chứa mẫu lệnh tải-chạy nguy hiểm (curl/wget | sh)`);
  }

  // 4. URL ngoài danh sách trắng của dự án
  for (const m of text.replaceAll('\t', '').matchAll(/(?:https?|wss?):[/\\]*(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|[\w.-]+(?:\\[^\s/?#'"`<>]+)?)|(?:^|[\s"'`(,=])[/\\]{2,}(?:[^\s/?#'"`<>\\]*@)?(\[[^\]]+\]|(?:(?:[a-z0-9-]+\.)+[a-z0-9-]*|localhost|0x[0-9a-f]+|\d+)(?:\\[^\s/?#'"`<>]+)?)(?=[:/?#\\)\s]|$)/gi)) {
    const host = (m[1] ?? m[2])?.toLowerCase();
    if (host && !allowedHosts.has(host)) {
      violations.push(`${rel}: chứa URL ngoài danh sách trắng (${m[0]})`);
    }
  }

  return violations;
}
