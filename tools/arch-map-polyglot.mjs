// Bộ trích tĩnh 0 phụ thuộc ngoài cho Python, C (scan.c) và Rust (minhno1-kernel) + mục lục Shared Utilities.
// Tách khỏi tools/arch-map.mjs để giữ mỗi tệp công cụ dưới trần 400 dòng và chạy < 150 ms.
import path from 'node:path';

const PY_DEF_RE = /^(?:def|class)\s+([A-Za-z_]\w*)\b/gm;
const PY_FROM_RE = /^\s*from\s+([\w.]+)\s+import\s+/gm;
const PY_IMP_RE = /^\s*import\s+([\w.,\s]+)/gm;
const PY_SCAR_RE = /^#\s*@scar\s+(SCAR-[A-Z0-9-]+)\b/;

const RS_PUB_RE = /^\s*pub(?:\s*\([^)]*\))?\s+(?:const\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]+"\s+)?(?:fn|struct|enum|const|type|trait)\s+([A-Za-z_]\w*)/gm;
const RS_USE_RE = /^\s*(?:pub\s+)?use\s+crate::([A-Za-z_]\w*)/gm;
const RS_MOD_RE = /^\s*(?:pub\s+)?mod\s+([A-Za-z_]\w*)\s*;/gm;
const C_EXPORT_RE = /(?:__attribute__\s*\(\([^)]*export_name\s*\(\s*"([^"]+)"\s*\)\)\)|^\s*(?:int|float|double|void|unsigned|uint32_t|int32_t)\s+([A-Za-z_]\w*)\s*\()/gm;
const C_INCLUDE_RE = /^\s*#include\s+"([^"]+)"/gm;
const SLASH_SCAR_RE = /^\/\/\s*@scar\s+(SCAR-[A-Z0-9-]+)\b/;

/** Phân giải tên mô-đun Python thành đường dẫn tương đối thật trong kho.
 * @param {string} rel @param {string} mod @param {ReadonlySet<string>} allFiles @returns {string | null} */
function resolvePyModule(rel, mod, allFiles) {
  const clean = mod.replace(/^\.+/, '');
  if (!clean) return null;
  const parts = clean.split('.');
  const dir = path.posix.dirname(rel);
  const candidates = [
    `${parts.join('/')}.py`,
    `tools/${parts.join('/')}.py`,
    `${dir}/${parts.join('/')}.py`,
    `tools/kernel/${parts.join('/')}.py`,
    `tests/${parts.join('/')}.py`,
  ];
  for (const cand of candidates) {
    const norm = path.posix.normalize(cand);
    if (allFiles.has(norm) && norm !== rel) return norm;
  }
  return null;
}

/** Trích exports, imports và thẻ @scar cho tệp Python / C / Rust.
 * @param {string} rel @param {string} text @param {ReadonlySet<string>} allFiles
 * @returns {{ exports: string[], imports: string[], scars: string[] }} */
export function parsePolyglotNode(rel, text, allFiles) {
  /** @type {Set<string>} */
  const exports = new Set();
  /** @type {Set<string>} */
  const imports = new Set();
  /** @type {string[]} */
  const scars = [];
  const head = text.split('\n').slice(0, 25);

  if (rel.endsWith('.py')) {
    for (const line of head) {
      const m = PY_SCAR_RE.exec(line);
      if (m?.[1]) scars.push(m[1]);
    }
    for (const m of text.matchAll(PY_DEF_RE)) {
      if (m[1] && !m[1].startsWith('_')) exports.add(m[1]);
    }
    for (const m of text.matchAll(PY_FROM_RE)) {
      const resolved = m[1] ? resolvePyModule(rel, m[1], allFiles) : null;
      if (resolved) imports.add(resolved);
    }
    for (const m of text.matchAll(PY_IMP_RE)) {
      const body = m[1] ?? '';
      for (const part of body.split(',')) {
        const mod = part.trim().split(/\s+as\s+/)[0]?.trim() ?? '';
        const resolved = mod ? resolvePyModule(rel, mod, allFiles) : null;
        if (resolved) imports.add(resolved);
      }
    }
  } else if (rel.endsWith('.rs')) {
    for (const line of head) {
      const m = SLASH_SCAR_RE.exec(line);
      if (m?.[1]) scars.push(m[1]);
    }
    for (const m of text.matchAll(RS_PUB_RE)) {
      if (m[1]) exports.add(m[1]);
    }
    const baseDir = path.posix.dirname(rel);
    for (const re of [RS_USE_RE, RS_MOD_RE]) {
      for (const m of text.matchAll(re)) {
        const name = m[1];
        if (!name) continue;
        const cand = path.posix.normalize(`${baseDir}/${name}.rs`);
        if (allFiles.has(cand) && cand !== rel) imports.add(cand);
      }
    }
  } else if (rel.endsWith('.c') || rel.endsWith('.h')) {
    for (const line of head) {
      const m = SLASH_SCAR_RE.exec(line);
      if (m?.[1]) scars.push(m[1]);
    }
    for (const m of text.matchAll(C_EXPORT_RE)) {
      const name = m[1] ?? m[2];
      if (name) exports.add(name);
    }
    const baseDir = path.posix.dirname(rel);
    for (const m of text.matchAll(C_INCLUDE_RE)) {
      const inc = m[1];
      if (!inc) continue;
      const cand = path.posix.normalize(`${baseDir}/${inc}`);
      if (allFiles.has(cand) && cand !== rel) imports.add(cand);
    }
  }

  return { exports: [...exports].sort(), imports: [...imports].sort(), scars };
}

/** Danh sách các tiện ích dùng chung cốt lõi (được nhiều tệp nhập hoặc nằm trong nhóm chuẩn của kho).
 * @param {{ nodes: Record<string, { layer: string, exports: string[], importedBy: string[] }> }} map */
export function listSharedUtils(map) {
  const pinned = new Set([
    'web/js/core/scope.js',
    'web/js/ui/dom.js',
    'web/js/core/format.js',
    'tools/hooks/gates.mjs',
    'tools/agent-report.mjs',
  ]);
  /** @type {Array<{ file: string, layer: string, exports: string[], importedByCount: number }>} */
  const out = [];
  for (const [file, node] of Object.entries(map.nodes)) {
    if (file.startsWith('tests/') || file.startsWith('types/')) continue;
    const count = node.importedBy.filter(d => !d.startsWith('tests/')).length;
    if (pinned.has(file) || (count >= 3 && node.exports.length > 0)) {
      out.push({ file, layer: node.layer, exports: node.exports, importedByCount: count });
    }
  }
  return out.toSorted((a, b) => b.importedByCount - a.importedByCount || a.file.localeCompare(b.file));
}
