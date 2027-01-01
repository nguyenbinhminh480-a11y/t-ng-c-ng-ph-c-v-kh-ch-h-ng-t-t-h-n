// Tải và giải nén các gói tài sản nhị phân (nến nền 3 tầng 1m/5m/1h và bộ ảnh kiểm định) từ GitHub Releases kèm kiểm định SHA-256.
//     node tools/assets.mjs                  đảm bảo đủ cả hai gói (candles, bench)
//     node tools/assets.mjs candles          chỉ gói nến nền web/data/*/*.bin
//     node tools/assets.mjs bench            chỉ gói ảnh kiểm định tests/bench/{anh,khac}
//     node tools/assets.mjs candles --force  giải nén lại từ bản đệm đã kiểm định SHA-256
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { zstdDecompressSync } from 'node:zlib';

const ROOT = path.resolve(import.meta.dirname, '..');
const MANIFEST_PATH = path.join(ROOT, 'tools', 'assets.json');
const REPO_RE = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const TAG_RE = /^[A-Za-z0-9._-]+$/;
const FILE_RE = /^[A-Za-z0-9._-]+\.tar(?:\.zst)?$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const HEADER_SIZE = 512;

/** @typedef {{ file: string, sha256: string, bytes: number, dest: string, marker: string, files: number }} AssetPack */
/** @typedef {{ repo: string, tag: string, packs: Record<string, AssetPack> }} AssetManifest */

/** @param {Buffer | Uint8Array} data */
const sha256Hex = data => createHash('sha256').update(data).digest('hex');

/** Đọc và kiểm định fail-closed tệp tools/assets.json.
 * @param {string} [manifestPath] @returns {Promise<AssetManifest>} */
export async function readAssetManifest(manifestPath = MANIFEST_PATH) {
  const raw = /** @type {unknown} */ (JSON.parse(await readFile(manifestPath, 'utf8')));
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('tools/assets.json sai cấu trúc gốc');
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  const repo = obj['repo'];
  const tag = obj['tag'];
  const packsRaw = obj['packs'];
  if (typeof repo !== 'string' || !REPO_RE.test(repo)) throw new Error(`repo không hợp lệ: ${String(repo)}`);
  if (typeof tag !== 'string' || !TAG_RE.test(tag)) throw new Error(`tag Release không hợp lệ: ${String(tag)}`);
  if (typeof packsRaw !== 'object' || packsRaw === null || Array.isArray(packsRaw)) {
    throw new Error('tools/assets.json thiếu danh sách packs');
  }
  /** @type {Record<string, AssetPack>} */
  const packs = {};
  for (const [name, entry] of Object.entries(packsRaw)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`Gói tài sản ${name} sai cấu trúc`);
    }
    const p = /** @type {Record<string, unknown>} */ (entry);
    const file = p['file'];
    const sha256 = p['sha256'];
    const bytes = p['bytes'];
    const dest = p['dest'];
    const marker = p['marker'];
    const files = p['files'];
    if (typeof file !== 'string' || !FILE_RE.test(file)) throw new Error(`${name}: tên gói không hợp lệ (${String(file)})`);
    if (typeof sha256 !== 'string' || !SHA_RE.test(sha256)) throw new Error(`${name}: SHA-256 không hợp lệ`);
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) throw new Error(`${name}: kích thước không hợp lệ`);
    if (typeof dest !== 'string' || !dest || path.isAbsolute(dest) || dest.includes('\\') || dest.includes(':') || dest.includes('\0') || dest.split('/').some(seg => seg === '.' || seg === '..')) {
      throw new Error(`${name}: thư mục đích không an toàn (${String(dest)})`);
    }
    if (typeof marker !== 'string' || !marker || path.isAbsolute(marker) || marker.includes('\\') || marker.includes(':') || marker.includes('\0') || marker.split('/').some(seg => seg === '.' || seg === '..')) {
      throw new Error(`${name}: marker không an toàn (${String(marker)})`);
    }
    if (typeof files !== 'number' || !Number.isSafeInteger(files) || files < 1) {
      throw new Error(`${name}: số tệp không hợp lệ`);
    }
    packs[name] = { file, sha256, bytes, dest, marker, files };
  }
  return { repo, tag, packs };
}

/** @param {string} rel @returns {string} */
function safeTarPath(rel) {
  const clean = rel.replaceAll(/^\.\//g, '');
  if (!clean || clean.startsWith('/') || clean.includes('\\') || clean.includes('\0') || clean.includes(':')) {
    throw new Error(`Đường dẫn trong gói tar không an toàn: ${rel}`);
  }
  const parts = clean.split('/').filter(Boolean);
  if (!parts.length || parts.some(seg => seg === '.' || seg === '..')) {
    throw new Error(`Đường dẫn trong gói tar vượt ranh giới: ${rel}`);
  }
  return parts.join('/');
}

/** Đọc chuỗi kết thúc bằng byte 0 trong header ustar.
 * @param {Buffer} buf @param {number} start @param {number} len */
function readTarString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const zero = slice.indexOf(0);
  return (zero === -1 ? slice : slice.subarray(0, zero)).toString('utf8');
}

/** Kiểm tổng kiểm tra (checksum) 8 byte bát phân của một header tar 512 byte.
 * @param {Buffer} buf @param {number} off */
function verifyTarChecksum(buf, off) {
  const expected = Number.parseInt(/^[0-7]+$/.exec(readTarString(buf, off + 148, 8).trim())?.[0] ?? '', 8);
  if (!Number.isSafeInteger(expected)) throw new TypeError('Header tar sai định dạng checksum');
  let sum = 0;
  for (let i = 0; i < HEADER_SIZE; i++) {
    sum += i >= 148 && i < 156 ? 32 : (buf[off + i] ?? 0);
  }
  if (sum !== expected) throw new Error('Header tar hỏng checksum');
}

/** Giải nén an toàn gói POSIX ustar (chỉ chấp nhận tệp thường và thư mục, chặn tuyệt đối symlink và path traversal).
 * @param {Buffer} tarBuf @param {string} destDir @returns {Promise<number>} */
export async function extractTarSafe(tarBuf, destDir) {
  const rootAbs = path.resolve(destDir);
  await mkdir(rootAbs, { recursive: true }); const realRoot = await realpath(rootAbs);
  let off = 0;
  let fileCount = 0;

  while (off + HEADER_SIZE <= tarBuf.length) {
    let allZero = true;
    for (let i = 0; i < HEADER_SIZE; i++) {
      if (tarBuf[off + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    verifyTarChecksum(tarBuf, off);
    const namePart = readTarString(tarBuf, off, 100);
    const prefixPart = readTarString(tarBuf, off + 345, 155);
    const rawName = prefixPart ? `${prefixPart}/${namePart}` : namePart;
    const sizeText = readTarString(tarBuf, off + 124, 12).trim();
    const size = /^[0-7]*$/.test(sizeText) ? Number.parseInt(sizeText || '0', 8) : Number.NaN;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error(`Kích thước mục tar không hợp lệ: ${rawName}`);
    const typeByte = tarBuf[off + 156] ?? 0;
    const typeFlag = typeByte === 0 ? '0' : String.fromCharCode(typeByte);
    off += HEADER_SIZE;

    if (off + size > tarBuf.length) throw new Error(`Gói tar bị cắt cụt ở mục ${rawName}`);
    const data = tarBuf.subarray(off, off + size);
    off += Math.ceil(size / HEADER_SIZE) * HEADER_SIZE;

    if (typeFlag === '5') {
      const safeRel = safeTarPath(rawName.replace(/\/+$/, ''));
      const outDir = path.resolve(rootAbs, safeRel);
      if (outDir !== rootAbs && !outDir.startsWith(`${rootAbs}${path.sep}`)) {
        throw new Error(`Thư mục thoát khỏi đích: ${rawName}`);
      }
      await mkdir(outDir, { recursive: true });
      continue;
    }
    if (typeFlag !== '0') {
      throw new Error(`Từ chối mục tar không phải tệp thường (type=${typeFlag}): ${rawName}`);
    }
    const safeRel = safeTarPath(rawName);
    const outPath = path.resolve(rootAbs, safeRel);
    if (!outPath.startsWith(`${rootAbs}${path.sep}`)) {
      throw new Error(`Tệp thoát khỏi thư mục đích: ${rawName}`);
    }
    await mkdir(path.dirname(outPath), { recursive: true }); const realParent = await realpath(path.dirname(outPath)); if (realParent !== realRoot && !realParent.startsWith(`${realRoot}${path.sep}`)) throw new Error(`Đích giải nén thoát ranh giới qua symlink: ${rawName}`);
    const tmpPath = `${outPath}.${process.pid}.part`;
    await writeFile(tmpPath, data);
    await rename(tmpPath, outPath);
    fileCount++;
  }
  return fileCount;
}

/** @param {string} repo @param {string} tag @param {string} file */
export function releaseAssetUrl(repo, tag, file) {
  return `https://github.com/${repo}/releases/download/${tag}/${file}`;
}

/** Tải gói vào bộ đệm (hoặc đọc từ ASSETS_LOCAL_DIR khi kiểm thử nội bộ) và kiểm định đủ byte + SHA-256.
 * @param {string} url @param {AssetPack} pack @param {string} cacheFile @param {string | null} localDir */
async function ensureCachedArchive(url, pack, cacheFile, localDir) {
  if (existsSync(cacheFile)) {
    const existing = await readFile(cacheFile);
    if (existing.byteLength === pack.bytes && sha256Hex(existing) === pack.sha256) return existing;
    await rm(cacheFile, { force: true });
  }
  await mkdir(path.dirname(cacheFile), { recursive: true });
  /** @type {Buffer} */
  let buf;
  if (localDir) {
    buf = await readFile(path.join(localDir, pack.file));
  } else {
    let lastErr = null;
    buf = Buffer.alloc(0);
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        let cur = new URL(url), res;
        for (let hop = 0; ; hop++) {
          if (cur.protocol !== 'https:' || cur.username || cur.password || !/^(?:github\.com|(?:[\w-]+\.)?githubusercontent\.com)$/.test(cur.hostname)) throw new Error(`${pack.file}: chuyển hướng ngoài GitHub HTTPS (${cur.href})`);
          res = await fetch(cur, { headers: { 'user-agent': 'minhno1-assets' }, redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(120_000) });
          const loc = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
          if (!loc || hop >= 5) break;
          await res.body?.cancel();
          cur = new URL(loc, cur);
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} khi tải ${pack.file}`);
        const cl = !res.headers.get('content-encoding') ? res.headers.get('content-length') : null; if (cl && Number(cl) !== pack.bytes) throw new Error(`${pack.file}: sai kích thước phản hồi (${cl} != ${pack.bytes})`);
        if (res.body) { /** @type {Uint8Array[]} */ const chunks = []; let got = 0; for await (const c of res.body) { if ((got += c.byteLength) > pack.bytes) throw new Error(`${pack.file}: phản hồi vượt quá ${pack.bytes} byte`); chunks.push(c); } buf = Buffer.concat(chunks, got); } else buf = Buffer.from(await res.arrayBuffer());
        lastErr = null;
        break;
      } catch (e) {
        lastErr = e;
        if (attempt < 3) await new Promise(ok => { setTimeout(ok, 1500 * (attempt + 1)); });
      }
    }
    if (lastErr) throw lastErr;
  }
  if (buf.byteLength !== pack.bytes) {
    throw new Error(`${pack.file}: sai kích thước (${buf.byteLength} != ${pack.bytes})`);
  }
  const gotSha = sha256Hex(buf);
  if (gotSha !== pack.sha256) {
    throw new Error(`${pack.file}: sai mã băm SHA-256 (${gotSha} != ${pack.sha256})`);
  }
  const tmp = `${cacheFile}.${process.pid}.part`;
  await writeFile(tmp, buf);
  await rename(tmp, cacheFile);
  return buf;
}

/** Đảm bảo các gói tài sản được chỉ định đã có trên đĩa đúng mã băm.
 * @param {string[]} [selected] @param {{ force?: boolean, localDir?: string | null, rootDir?: string, cacheDir?: string }} [opts] */
export async function ensureAssets(selected = [], opts = {}) {
  const rootDir = path.resolve(opts.rootDir ?? ROOT);
  const cacheDir = path.resolve(opts.cacheDir ?? path.join(rootDir, '.cache', 'assets'));
  const force = opts.force === true;
  const localDir = opts.localDir ?? (process.env['ASSETS_LOCAL_DIR']?.trim() || null);
  const manifest = await readAssetManifest(path.join(rootDir, 'tools', 'assets.json'));
  const names = selected.length ? selected : Object.keys(manifest.packs);
  for (const name of names) {
    if (!Object.hasOwn(manifest.packs, name)) {
      throw new Error(`Không có gói tài sản "${name}". Các gói hợp lệ: ${Object.keys(manifest.packs).join(', ')}`);
    }
  }
  /** @type {Array<{ name: string, files: number, cached: boolean }>} */
  const summary = [];
  for (const name of names) {
    const pack = /** @type {AssetPack} */ (manifest.packs[name]);
    const destDir = path.join(rootDir, pack.dest);
    const markerPath = path.join(destDir, pack.marker);
    const stampPath = path.join(cacheDir, `${name}.stamp`);
    const stamped = !force && existsSync(markerPath) && existsSync(stampPath)
      && (await readFile(stampPath, 'utf8')).trim() === pack.sha256;
    if (stamped) {
      summary.push({ name, files: pack.files, cached: true });
      continue;
    }
    const cacheFile = path.join(cacheDir, `${pack.sha256.slice(0, 12)}-${pack.file}`);
    const url = releaseAssetUrl(manifest.repo, manifest.tag, pack.file);
    const raw = await ensureCachedArchive(url, pack, cacheFile, localDir);
    const tarBuf = pack.file.endsWith('.zst') ? Buffer.from(zstdDecompressSync(raw, { maxOutputLength: 512 * 1024 * 1024 })) : raw;
    const count = await extractTarSafe(tarBuf, destDir);
    if (count !== pack.files) {
      throw new Error(`${pack.file}: số tệp giải nén (${count}) khác với khai báo (${pack.files})`);
    }
    const st = await stat(markerPath);
    if (!st.isFile()) throw new Error(`${pack.file}: thiếu tệp dấu ${pack.marker}`);
    await mkdir(cacheDir, { recursive: true });
    await writeFile(stampPath, `${pack.sha256}\n`, 'utf8');
    summary.push({ name, files: count, cached: false });
  }
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2);
  const force = args.includes('--force');
  const names = args.filter(a => a !== '--force');
  const t0 = Date.now();
  const results = await ensureAssets(names, { force });
  const detail = results.map(r => `${r.name}: ${r.files} tệp (${r.cached ? 'sẵn có' : 'vừa giải nén'})`).join(', ');
  console.log(`Tài sản đạt: ${detail} (${((Date.now() - t0) / 1000).toFixed(1).replace('.', ',')} giây)`);
}
