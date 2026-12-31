// Ghi nối telemetry trung thực vào .cache/agent/telemetry.jsonl (< 2 ms, nằm ngoài Git nhờ .gitignore).
// Chỉ ghi các sự kiện đo cơ học thực tế (chặn cổng G1..G12, retry, ngắt mạch, tổng kết PR).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '../..');
export const TELEMETRY_REL = '.cache/agent/telemetry.jsonl';

/** Trích danh sách mã cổng (G1..G12) từ mảng thông báo vi phạm.
 * @param {readonly string[]} violations @returns {string[]} */
export function extractGateIds(violations) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const msg of violations) {
    for (const m of msg.matchAll(/Cổng\s+(\d{1,2})\b/g)) {
      if (m[1]) ids.add(`G${m[1]}`);
    }
  }
  return [...ids];
}

/** Ghi nối một sự kiện JSON ngắn vào .cache/agent/telemetry.jsonl (không làm gãy hook nếu lỗi I/O).
 * @param {Record<string, unknown>} event @param {string} [rootDir] @returns {boolean} */
export function appendTelemetryEvent(event, rootDir = ROOT) {
  try {
    const abs = path.join(rootDir, TELEMETRY_REL);
    mkdirSync(path.dirname(abs), { recursive: true });
    const row = { ts: new Date().toISOString(), ...event };
    appendFileSync(abs, `${JSON.stringify(row)}\n`, 'utf8');
    return true;
  } catch (e) {
    return !e;
  }
}

/** Đọc toàn bộ bản ghi hợp lệ từ .cache/agent/telemetry.jsonl (bỏ qua dòng rỗng hoặc JSON lỗi).
 * @param {string} [rootDir] @returns {Array<Record<string, unknown>>} */
export function readTelemetryEvents(rootDir = ROOT) {
  const abs = path.join(rootDir, TELEMETRY_REL);
  if (!existsSync(abs)) return [];
  const raw = readFileSync(abs, 'utf8');
  /** @type {Array<Record<string, unknown>>} */
  const out = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        out.push(/** @type {Record<string, unknown>} */ (parsed));
      }
    } catch (e) {
      if (!e) break;
    }
  }
  return out;
}
