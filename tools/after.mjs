// Kiểm trang vừa đăng bằng cách xem nó từ ngoài, như trình duyệt của người dùng: đúng bản vừa dựng, còn chính sách kết nối, đủ mọi tệp đúng
// mã băm (thiếu một tệp là không ai nhận được bản mới, xem web/sw.js), và kho nến giải nén được.
//     node tools/after.mjs https://ten.github.io/repo/ [số hiệu bản vừa đóng dấu]
import { createHash } from 'node:crypto';
import { decode } from '../web/js/core/codec.js';
import { CSP } from './stamp.mjs';

const CORE_SHELL = ['index.html', 'style.css', 'js/main.js', 'js/worker.js', 'js/guard.js', 'manifest.webmanifest'];
const HASH_RE = /^[0-9a-f]{16}$/;
/** @param {Buffer | Uint8Array | string} data */
const hash = data => createHash('sha256').update(data).digest('hex').slice(0, 16);
/** @param {number} ms @returns {Promise<void>} */
const pause = ms => new Promise(ok => { setTimeout(ok, ms); });
/** @param {unknown} e */
const errMsg = e => e instanceof Error ? e.message : String(e);
/** @param {string | URL} home @param {string} f */
async function get(home, f) {
  const base = new URL(home), target = new URL(f, base), prefix = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1); if (target.origin !== base.origin || !target.pathname.startsWith(prefix)) throw new Error(`${f}: địa chỉ vượt ngoài nguồn ${base.origin}${prefix}`); const res = await fetch(target, { cache: 'no-store', signal: AbortSignal.timeout(30000) });
  const landed = res.url ? new URL(res.url) : target; if (landed.origin !== base.origin || !landed.pathname.startsWith(prefix)) throw new Error(`${f}: chuyển hướng vượt ngoài nguồn ${base.origin}${prefix}`);
  if (!res.ok) throw new Error(`${f}: máy chủ trả lời ${res.status}`);
  if (!res.body) { const b = Buffer.from(await res.arrayBuffer()); if (b.byteLength > 33_554_432) throw new Error(`${f}: phản hồi vượt quá 32 MiB`); return b; } /** @type {Uint8Array[]} */ const chunks = []; let got = 0; for await (const c of res.body) { if ((got += c.byteLength) > 33_554_432) throw new Error(`${f}: phản hồi vượt quá 32 MiB`); chunks.push(c); } return Buffer.concat(chunks, got);
}
/** @param {string | URL} home */
export const version = async home => String(await get(home, './')).match(/<html lang="vi" data-version="(\w+)">/)?.[1] ?? null;

/** -> danh sách những chỗ sai, rỗng là trang lành
 * @param {string | URL} home @returns {Promise<string[]>} */
export async function inspect(home) {
  /** @type {string[]} */
  const wrong = [];
  /** @param {string} f @param {(b: Buffer) => string} see */
  const look = async (f, see) => {
    try { const why = see(await get(home, f)); if (why) wrong.push(`${f}: ${why}`); }
    catch (e) { const msg = errMsg(e); wrong.push(msg.startsWith(f) ? msg : `${f}: ${msg}`); }
  };
  await look('index.html', b => String(b).includes(`content="${CSP}"`) ? '' : 'không có chính sách kết nối của bản này');
  /** @type {Record<string, string>} */
  let files = {};
  /** @type {{ block?: number, assets: Record<string, ManifestAsset> }} */
  let man = { assets: {} };
  await look('sw.js', b => {
    const m = String(b).match(/const FILES = (\{.*?\}), CSP = ("(?:\\.|[^"\\])*");/);
    if (!m) return 'chưa được đóng dấu';
    const parsed = /** @type {unknown} */ (JSON.parse(m[1] ?? '{}'));
    const swCsp = /** @type {unknown} */ (JSON.parse(m[2] ?? '""'));
    const entries = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? /** @type {Record<string, string>} */ (parsed) : {};
    const stamped = CORE_SHELL.every(f => Object.hasOwn(entries, f))
      && Object.values(entries).every(h => typeof h === 'string' && HASH_RE.test(h));
    if (!stamped) return 'chưa được đóng dấu';
    files = entries;
    return swCsp === CSP ? '' : 'không có chính sách kết nối của bản này';
  });
  await Promise.all(Object.entries(files).map(([f, sum]) => look(f, b => hash(b) === sum ? '' : 'không đúng mã băm')));
  await look('data/manifest.json', b => {
    const raw = /** @type {unknown} */ (JSON.parse(String(b)));
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'danh mục sai cấu trúc';
    const obj = /** @type {{ block?: unknown, assets?: unknown }} */ (raw);
    if (typeof obj.assets !== 'object' || obj.assets === null || Array.isArray(obj.assets)) return 'danh mục sai cấu trúc';
    if (typeof obj.block !== 'number' || !Number.isInteger(obj.block) || obj.block <= 0) return 'danh mục thiếu cỡ khối hợp lệ';
    const assets = /** @type {Record<string, ManifestAsset>} */ (obj.assets);
    if (!Object.keys(assets).length) return 'danh mục rỗng';
    man = { block: obj.block, assets };
    return '';
  });
  const blockSize = man.block ?? 0;
  let checkedBlocks = 0;
  for (const [name, asset] of Object.entries(man.assets)) { // mỗi đồng một tệp: đủ biết kho đi cùng bản này
    if (typeof asset !== 'object' || asset === null || typeof asset.tf !== 'object' || asset.tf === null || Array.isArray(asset.tf)) {
      wrong.push(`data/manifest.json: đồng ${name} sai cấu trúc`);
      continue;
    }
    const tf1h = asset.tf['1h'];
    if (!tf1h || typeof tf1h !== 'object' || !Array.isArray(tf1h.blocks) || !tf1h.blocks.length || !Number.isInteger(tf1h.count) || tf1h.count <= 0) {
      wrong.push(`data/manifest.json: đồng ${name} thiếu khung 1h hợp lệ`);
      continue;
    }
    const k = tf1h.blocks.length - 1, blk = tf1h.blocks[k];
    if (!blk || typeof blk.file !== 'string' || typeof blk.hash !== 'string') {
      wrong.push(`data/manifest.json: khối cuối 1h của ${name} sai cấu trúc`);
      continue;
    }
    checkedBlocks++;
    await look(`data/${blk.file}`, file => decode(file, blk.hash).n === tf1h.count - k * blockSize ? '' : 'thiếu nến');
  }
  if (Object.keys(man.assets).length > 0 && checkedBlocks === 0 && !wrong.some(w => w.startsWith('data/manifest.json:'))) {
    wrong.push('data/manifest.json: không có khối nến nào được kiểm tra');
  }
  return wrong;
}

if (import.meta.filename === process.argv[1]) {
  const [, , home, want] = process.argv;
  const end = Date.now() + 15 * 60000; // máy chủ trung gian của GitHub nhớ tạm tới 10 phút, nên bản mới có thể tới trễ
  if (!home) {
    console.error('dùng: node tools/after.mjs <url> [version]');
    process.exit(2);
  }
  let seen = await version(home).catch(errMsg);
  if (want) {
    while (seen !== want && Date.now() < end) {
      await pause(15000);
      seen = await version(home).catch(errMsg);
    }
  }
  const wrong = [...want && seen !== want ? [`đang là bản ${seen}, phải là bản ${want}`] : [], ...await inspect(home)];
  console.log(wrong.length ? `HỎNG\n${wrong.join('\n')}` : `ĐẠT: ${home} đang chạy bản ${seen}, đủ mọi tệp`);
  process.exitCode = wrong.length ? 1 : 0;
}
