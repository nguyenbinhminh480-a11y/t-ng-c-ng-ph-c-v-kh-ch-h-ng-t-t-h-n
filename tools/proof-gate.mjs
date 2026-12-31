// Cổng kiểm chứng nâng trần kèm bằng chứng (Proof-Carrying Escalation) và chống hạ cấp mật mã/TLS (Cổng 11).
// Tách đôi invariants (bất biến vật lý/an toàn khóa cứng) với capacity (năng lực mở rộng có bằng chứng thực nghiệm).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');

const LOWER_IS_BETTER_INVARIANTS = new Set([
  'peak_ram_mb',
  'boot_shell_gzip_kb',
  'lazy_chunk_gzip_kb',
  'chunk_stream_mb',
  'max_auth_fails',
]);

const HIGHER_IS_BETTER_INVARIANTS = new Set([
  'min_pbkdf2_iterations',
  'min_iv_bytes',
  'min_rsa_bits',
]);

const EXACT_STRING_INVARIANTS = new Set([
  'tls_min_version',
  'pqc_group',
]);

const JS_COMMENT_OR_STRING_RE = /\/\*[^]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`/g;

/** Đọc cấu hình tools/capacity.json nếu tồn tại.
 * @param {string} [rootDir]
 * @returns {{
 *   invariants: Record<string, number | string>,
 *   capacity: Record<string, { value: number, proof_test: string, max_step_ratio: number }>,
 *   escalations: Array<Record<string, unknown>>,
 * } | null} */
export function loadCapacityConfig(rootDir = ROOT) {
  const p = path.join(rootDir, 'tools', 'capacity.json');
  if (!existsSync(p)) return null;
  const raw = JSON.parse(readFileSync(p, 'utf8'));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('tools/capacity.json phải là đối tượng JSON.');
  }
  const rec = /** @type {Record<string, unknown>} */ (raw);
  const invariants = /** @type {Record<string, number | string>} */ (rec['invariants']);
  const capacity = /** @type {Record<string, { value: number, proof_test: string, max_step_ratio: number }>} */ (rec['capacity']);
  const escalations = Array.isArray(rec['escalations']) ? /** @type {Array<Record<string, unknown>>} */ (rec['escalations']) : [];
  if (!invariants || typeof invariants !== 'object' || !capacity || typeof capacity !== 'object') {
    throw new Error('tools/capacity.json thiếu "invariants" hoặc "capacity".');
  }
  return { invariants, capacity, escalations };
}

/** Phân tích khai báo mục tiêu mở rộng MINHNO1_SCALE_TARGET (ví dụ: "max_input_file_mb=128").
 * @param {string | undefined} raw @returns {Map<string, number>} */
function parseScaleTargets(raw) {
  /** @type {Map<string, number>} */
  const out = new Map();
  if (!raw) return out;
  for (const token of raw.split(/[\n,;]+/).map(s => s.trim()).filter(Boolean)) {
    const eq = token.indexOf('=');
    if (eq <= 0) continue;
    const key = token.slice(0, eq).trim();
    const val = Number(token.slice(eq + 1).trim());
    if (key && Number.isFinite(val) && val > 0) out.set(key, val);
  }
  return out;
}

/** Cổng 3 mở rộng: khóa bất biến vật lý và yêu cầu Proof-Carrying Escalation khi nâng capacity.*.
 * @param {string} nextText
 * @param {string | null} diskText
 * @param {{ rootDir?: string, scaleTarget?: string }} [opts]
 * @returns {string[]} */
export function checkCapacityEscalation(nextText, diskText, opts = {}) {
  const rootDir = opts.rootDir ?? ROOT;
  /** @type {string[]} */
  const errors = [];
  /** @type {unknown} */
  let nextObj;
  try {
    nextObj = JSON.parse(nextText);
  } catch (e) {
    return [`Cổng 3 (tools/capacity.json): JSON không hợp lệ (${e instanceof Error ? e.message : String(e)}).`];
  }
  if (typeof nextObj !== 'object' || nextObj === null || Array.isArray(nextObj)) {
    return ['Cổng 3 (tools/capacity.json): gốc JSON phải là đối tượng.'];
  }
  const nextRec = /** @type {Record<string, unknown>} */ (nextObj);
  const nextInv = nextRec['invariants'];
  const nextCap = nextRec['capacity'];
  const nextEsc = Array.isArray(nextRec['escalations']) ? /** @type {Array<Record<string, unknown>>} */ (nextRec['escalations']) : [];
  if (typeof nextInv !== 'object' || nextInv === null || Array.isArray(nextInv)) {
    return ['Cổng 3 (tools/capacity.json): thiếu đối tượng "invariants".'];
  }
  if (typeof nextCap !== 'object' || nextCap === null || Array.isArray(nextCap)) {
    return ['Cổng 3 (tools/capacity.json): thiếu đối tượng "capacity".'];
  }
  if (diskText === null) return errors;

  const prevRec = /** @type {Record<string, unknown>} */ (JSON.parse(diskText));
  const prevInv = /** @type {Record<string, unknown>} */ (prevRec['invariants'] ?? {});
  const prevCap = /** @type {Record<string, unknown>} */ (prevRec['capacity'] ?? {});
  const nextInvRec = /** @type {Record<string, unknown>} */ (nextInv);
  const nextCapRec = /** @type {Record<string, unknown>} */ (nextCap);

  // 1. Bất biến vật lý & an toàn: cấm nới lỏng tuyệt đối (chỉ được giữ nguyên hoặc siết chặt hơn)
  for (const [k, oldVal] of Object.entries(prevInv)) {
    const newVal = nextInvRec[k];
    if (LOWER_IS_BETTER_INVARIANTS.has(k)) {
      if (typeof newVal !== 'number' || !Number.isFinite(newVal) || (typeof oldVal === 'number' && newVal > oldVal)) {
        errors.push(`Cổng 3 (tools/capacity.json): cấm nới bất biến vật lý invariants.${k} (${String(oldVal)} -> ${String(newVal)}).`);
      }
    } else if (HIGHER_IS_BETTER_INVARIANTS.has(k)) {
      if (typeof newVal !== 'number' || !Number.isFinite(newVal) || (typeof oldVal === 'number' && newVal < oldVal)) {
        errors.push(`Cổng 3 (tools/capacity.json): cấm hạ bất biến bảo mật invariants.${k} (${String(oldVal)} -> ${String(newVal)}).`);
      }
    } else if (EXACT_STRING_INVARIANTS.has(k) && newVal !== oldVal) {
      errors.push(`Cổng 3 (tools/capacity.json): cấm hạ cấp hoặc đổi invariants.${k} (${String(oldVal)} -> ${String(newVal)}).`);
    }
  }

  // 2. Giới hạn Năng lực (capacity.*): chỉ được nâng khi có ý định tác vụ + bằng chứng đo lường hợp lệ
  const targets = parseScaleTargets(opts.scaleTarget ?? process.env['MINHNO1_SCALE_TARGET']);
  const peakLimit = typeof nextInvRec['peak_ram_mb'] === 'number' ? nextInvRec['peak_ram_mb'] : 100;
  const bootLimit = typeof nextInvRec['boot_shell_gzip_kb'] === 'number' ? nextInvRec['boot_shell_gzip_kb'] : 68;

  for (const [key, prevRaw] of Object.entries(prevCap)) {
    if (typeof prevRaw !== 'object' || prevRaw === null) continue;
    const prevEntry = /** @type {Record<string, unknown>} */ (prevRaw);
    const nextRaw = nextCapRec[key];
    if (typeof nextRaw !== 'object' || nextRaw === null) {
      errors.push(`Cổng 3 (tools/capacity.json): không được xoá khóa năng lực capacity.${key}.`);
      continue;
    }
    const nextEntry = /** @type {Record<string, unknown>} */ (nextRaw);
    const oldVal = prevEntry['value'];
    const newVal = nextEntry['value'];
    const maxRatio = typeof prevEntry['max_step_ratio'] === 'number' ? prevEntry['max_step_ratio'] : 4;
    const proofTest = typeof nextEntry['proof_test'] === 'string' ? nextEntry['proof_test'] : '';
    if (typeof oldVal !== 'number' || typeof newVal !== 'number' || !Number.isFinite(newVal) || newVal <= 0) {
      errors.push(`Cổng 3 (tools/capacity.json): giá trị capacity.${key}.value không hợp lệ.`);
      continue;
    }
    const nextRatio = nextEntry['max_step_ratio'];
    if (typeof nextRatio !== 'number' || !Number.isFinite(nextRatio) || nextRatio <= 0 || nextRatio > maxRatio) errors.push(`Cổng 3 (Anti-Boiling-Frog — ${key}): cấm nới max_step_ratio (${maxRatio} -> ${String(nextRatio)}).`);
    if (newVal <= oldVal) continue;

    // Ý định tác vụ (Intent-Bound Escalation): chống Reward Hacking khi đang sửa lỗi thường
    if (targets.get(key) !== newVal) {
      errors.push(
        `Cổng 3 (Proof-Carrying Escalation — ${key}): nâng trần ${oldVal} -> ${newVal} bị chặn vì thiếu MINHNO1_SCALE_TARGET="${key}=${newVal}".`,
      );
      continue;
    }
    if (!/^tests\/(?:[\w-]+\/)*[\w.-]+\.(?:test\.(?:js|mjs|cjs)|py)$/.test(proofTest) || proofTest.includes('..') || !existsSync(path.join(rootDir, proofTest))) {
      errors.push(`Cổng 3 (Proof-Carrying Escalation — ${key}): thiếu tệp bài kiểm chứng thực nghiệm "${proofTest}".`);
    }
    if (newVal > oldVal * maxRatio) {
      errors.push(
        `Cổng 3 (Anti-Boiling-Frog — ${key}): bước nâng ${oldVal} -> ${newVal} vượt quá tỷ lệ an toàn x${maxRatio} trong một lượt.`,
      );
    }
    const proofRec = nextEsc.find(e => e['target'] === key && e['from'] === oldVal && e['to'] === newVal);
    if (!proofRec) {
      errors.push(
        `Cổng 3 (Proof-Carrying Escalation — ${key}): thiếu bản ghi bằng chứng thực nghiệm trong escalations[] cho ${oldVal} -> ${newVal}.`,
      );
      continue;
    }
    const measuredRam = proofRec['peak_ram_mb'];
    const measuredBoot = proofRec['boot_shell_kb'];
    if (typeof measuredRam !== 'number' || !Number.isFinite(measuredRam) || measuredRam <= 0 || measuredRam > peakLimit) {
      errors.push(`Cổng 3 (Proof-Carrying Escalation — ${key}): bằng chứng peak_ram_mb (${String(measuredRam)}) vượt trần ${peakLimit} MB.`);
    }
    if (typeof measuredBoot !== 'number' || !Number.isFinite(measuredBoot) || measuredBoot <= 0 || measuredBoot > bootLimit) {
      errors.push(`Cổng 3 (Proof-Carrying Escalation — ${key}): bằng chứng boot_shell_kb (${String(measuredBoot)}) vượt trần ${bootLimit} KB.`);
    }
  }

  return errors;
}

/** Đọc hằng số nguyên từ biểu thức export const NAME = 600_000;
 * @param {string} clean @param {string} name @returns {number | null} */
function readIntConst(clean, name) {
  const m = clean.match(new RegExp(`\\bexport\\s+const\\s+${name}\\s*=\\s*([0-9_]+)\\b`));
  if (!m?.[1]) return null;
  const n = Number(m[1].replaceAll('_', ''));
  return Number.isFinite(n) ? n : null;
}

/** Đọc hằng chuỗi đơn từ export const NAME = '...';
 * @param {string} clean @param {string} name @returns {string | null} */
function readStrConst(clean, name) {
  const m = clean.match(new RegExp(`\\bexport\\s+const\\s+${name}\\s*=\\s*['"]([^'"]+)['"]`));
  return m?.[1] ?? null;
}

/** Cổng 11 (Crypto-Agility & Anti-Downgrade): cấm AI tự hạ tham số mật mã, khóa trích xuất và chuẩn TLS/PQC.
 * @param {string} rel @param {string} content @param {string} [rootDir] @returns {string[]} */
export function checkCryptoAntiDowngrade(rel, content, rootDir = ROOT) {
  const norm = rel.split(path.sep).join('/');
  if (norm !== 'web/js/core/auth.js' && norm !== 'web/js/io/vault.js' && norm !== 'tools/tls/cert.mjs') {
    return [];
  }
  const cfg = loadCapacityConfig(rootDir);
  const inv = cfg?.invariants ?? {
    min_pbkdf2_iterations: 600_000,
    min_iv_bytes: 12,
    max_auth_fails: 5,
    min_rsa_bits: 3072,
    tls_min_version: 'TLSv1.3',
    pqc_group: 'X25519MLKEM768',
  };
  const clean = content.replaceAll(JS_COMMENT_OR_STRING_RE, m => (m[0] === '/' ? '' : /^['"][A-Za-z0-9.:_-]{1,32}['"]$/.test(m) ? m : "''"));
  /** @type {string[]} */
  const errors = [];

  if (norm === 'web/js/core/auth.js') {
    const minIter = Number(inv['min_pbkdf2_iterations'] ?? 600_000);
    const minIv = Number(inv['min_iv_bytes'] ?? 12);
    const maxFails = Number(inv['max_auth_fails'] ?? 5);
    const iter = readIntConst(clean, 'AUTH_ITERATIONS');
    const iv = readIntConst(clean, 'IV_BYTES');
    const fails = readIntConst(clean, 'MAX_FAILS');
    const prefix = readStrConst(clean, 'VAULT_PREFIX');
    if (iter === null || iter < minIter) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): AUTH_ITERATIONS phải >= ${minIter} (đang là ${String(iter)}).`);
    }
    if (iv === null || iv < minIv) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): IV_BYTES phải >= ${minIv} (đang là ${String(iv)}).`);
    }
    if (fails === null || fails > maxFails || fails < 1) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): MAX_FAILS phải trong [1, ${maxFails}] (đang là ${String(fails)}).`);
    }
    if (!prefix || !/^v\d+:$/.test(prefix)) {
      errors.push(`Cổng 11 (Crypto-Agility — ${norm}): bắt buộc giữ tiền tố phiên bản phong bì VAULT_PREFIX dạng "v<n>:".`);
    }
    if (!/\bexport\s+function\s+timingSafeEqual\b/.test(clean)) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): cấm gỡ bỏ hàm so sánh hằng thời gian timingSafeEqual().`);
    }
  }

  if (norm === 'web/js/io/vault.js') {
    if (!/deriveKey\s*\([^;]*?\{\s*(?:name:\s*['"]AES-GCM['"]\s*,\s*length:\s*256|length:\s*256\s*,\s*name:\s*['"]AES-GCM['"])\s*\}\s*,\s*false\s*,/.test(clean)) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): khoá phiên AES-256-GCM bắt buộc đặt extractable: false trong subtle.deriveKey.`);
    }
    if (!/\btimingSafeEqual\s*\(/.test(clean)) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): verifyAndUnlock bắt buộc so sánh verifier bằng timingSafeEqual().`);
    }
    if (!/passBytes\.fill\s*\(\s*0\s*\)/.test(clean) || !/masterBytes\??\.fill\s*\(\s*0\s*\)/.test(clean) || !/verifyBytes\??\.fill\s*\(\s*0\s*\)/.test(clean) || !/name:\s*'HKDF'[^}]*?hash:\s*'SHA-256'/.test(clean)) {
      errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): bắt buộc xoá trắng bộ đệm mật khẩu (passBytes.fill(0)) sau dẫn xuất khoá.`);
    }
    if (!/name:\s*'PBKDF2'[^}]*?hash:\s*'SHA-256'/.test(clean) || (clean.match(/\badditionalData\s*:/g)?.length ?? 0) < 2) errors.push(`Cổng 11 (Crypto Anti-Downgrade — ${norm}): bắt buộc giữ PBKDF2-SHA-256 và gắn additionalData (AAD) cho cả encrypt/decrypt AES-GCM.`);
  }

  if (norm === 'tools/tls/cert.mjs') {
    const minTls = String(inv['tls_min_version'] ?? 'TLSv1.3');
    const minRsa = Number(inv['min_rsa_bits'] ?? 3072);
    const pqc = String(inv['pqc_group'] ?? 'X25519MLKEM768');
    const gotTls = readStrConst(clean, 'TLS_MIN_VERSION');
    const gotRsa = readIntConst(clean, 'MIN_RSA_BITS');
    const gotPqc = readStrConst(clean, 'PQC_ONLY_GROUP');
    if (gotTls !== minTls) {
      errors.push(`Cổng 11 (TLS Anti-Downgrade — ${norm}): TLS_MIN_VERSION bắt buộc là "${minTls}" (đang là "${String(gotTls)}").`);
    }
    if (gotRsa === null || gotRsa < minRsa) {
      errors.push(`Cổng 11 (TLS Anti-Downgrade — ${norm}): MIN_RSA_BITS phải >= ${minRsa} (đang là ${String(gotRsa)}).`);
    }
    if (gotPqc !== pqc) {
      errors.push(`Cổng 11 (TLS Anti-Downgrade — ${norm}): PQC_ONLY_GROUP bắt buộc là "${pqc}" (đang là "${String(gotPqc)}").`);
    }
  }

  return errors;
}

/** Chạy kiểm định toàn diện Proof Gate + Crypto Anti-Downgrade + đối chiếu moc.json trên toàn kho.
 * @param {string} [rootDir] @returns {{ ok: boolean, violations: string[] }} */
export function checkProofGate(rootDir = ROOT) {
  /** @type {string[]} */
  const violations = [];
  const cfg = loadCapacityConfig(rootDir);
  if (!cfg) {
    return { ok: false, violations: ['Thiếu tools/capacity.json để khóa bất biến vật lý và giới hạn năng lực.'] };
  }

  // Đối chiếu chéo trần Boot Shell & Lazy Chunk giữa tools/capacity.json và tests/moc.json
  const mocPath = path.join(rootDir, 'tests', 'moc.json');
  if (existsSync(mocPath)) {
    const moc = /** @type {Record<string, Record<string, unknown>>} */ (JSON.parse(readFileSync(mocPath, 'utf8')));
    const page = moc['trang'] ?? {};
    const mocGate = page['trần pha mở cổng bản đóng gói, đã nén (KB)'];
    const mocLazy = page['trần mỗi gói tải lười bản đóng gói, đã nén (KB)'];
    if (typeof mocGate === 'number' && typeof cfg.invariants['boot_shell_gzip_kb'] === 'number' && mocGate > cfg.invariants['boot_shell_gzip_kb']) {
      violations.push(`Cổng 3 (capacity vs moc): trần mở cổng trong moc.json (${mocGate} KB) vượt bất biến boot_shell_gzip_kb (${cfg.invariants['boot_shell_gzip_kb']} KB).`);
    }
    if (typeof mocLazy === 'number' && typeof cfg.invariants['lazy_chunk_gzip_kb'] === 'number' && mocLazy > cfg.invariants['lazy_chunk_gzip_kb']) {
      violations.push(`Cổng 3 (capacity vs moc): trần tải lười trong moc.json (${mocLazy} KB) vượt bất biến lazy_chunk_gzip_kb (${cfg.invariants['lazy_chunk_gzip_kb']} KB).`);
    }
  }

  // Mọi proof_test khai báo trong capacity.* đều phải tồn tại thật
  for (const [key, entry] of Object.entries(cfg.capacity)) {
    if (typeof entry.proof_test !== 'string' || !/^tests\/(?:[\w-]+\/)*[\w.-]+\.(?:test\.(?:js|mjs|cjs)|py)$/.test(entry.proof_test) || entry.proof_test.includes('..') || !existsSync(path.join(rootDir, entry.proof_test))) {
      violations.push(`Cổng 3 (tools/capacity.json): capacity.${key}.proof_test trỏ tới tệp không tồn tại: ${entry.proof_test}`);
    }
  }

  // Cổng 11 trên cả 3 tệp mật mã & TLS cốt lõi
  for (const rel of ['web/js/core/auth.js', 'web/js/io/vault.js', 'tools/tls/cert.mjs']) {
    const abs = path.join(rootDir, rel);
    if (existsSync(abs)) {
      violations.push(...checkCryptoAntiDowngrade(rel, readFileSync(abs, 'utf8'), rootDir));
    }
  }

  return { ok: violations.length === 0, violations };
}
