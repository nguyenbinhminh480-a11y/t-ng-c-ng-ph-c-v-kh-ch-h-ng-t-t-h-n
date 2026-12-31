// Chính sách danh sách trắng ảnh cố định (Cổng 8) và bộ nhận diện chữ ký nhị phân (magic bytes).
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
export const SCRATCH_HINT = '$HOME/.cache/minhno1-scratch/';

/** 4 tệp ảnh giao diện sản xuất bắt buộc bởi web/index.html & web/manifest.webmanifest (15.435 byte). */
export const ALLOWED_WEB_IMAGES = new Set([
  'web/sample.webp',
  'web/icons/icon-180.png',
  'web/icons/icon-192.png',
  'web/icons/icon-512.png',
]);

/** 9 ảnh chart hồi quy cố định phục vụ kiểm thử đơn vị ngoại tuyến (2.425.447 byte). */
export const ALLOWED_FIXTURE_IMAGES = new Set([
  'tests/fixtures/1.png',
  'tests/fixtures/13.png',
  'tests/fixtures/24.png',
  'tests/fixtures/31.png',
  'tests/fixtures/44.png',
  'tests/fixtures/5-37.png',
  'tests/fixtures/53.png',
  'tests/fixtures/59.png',
  'tests/fixtures/77.png',
]);

/** Toàn bộ 13 tệp ảnh duy nhất được phép tồn tại trong chỉ mục Git. */
export const ALLOWED_TRACKED_IMAGES = new Set([
  ...ALLOWED_WEB_IMAGES,
  ...ALLOWED_FIXTURE_IMAGES,
]);

export const IMAGE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'ico',
  'avif',
  'tif',
  'tiff',
  'heic',
  'heif',
];

export const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|ico|avif|tiff?|heic|heif)$/i;

/** Các thư mục xả rác ảnh phổ biến bị cấm tuyệt đối trong kho. */
export const FORBIDDEN_IMAGE_DIRS = [
  'public',
  'screenshots',
  'playwright-report',
];

/** Các thư mục sinh cục bộ / tải từ Release (bị .gitignore chặn, không bao giờ vào Git). */
export const UNTRACKED_IMAGE_EXEMPT_PREFIXES = [
  'dist/',
  'tests/bench/anh/',
  'tests/bench/khac/',
  'node_modules/',
  '.git/',
  '.cache/',
  'test-results/',
];

/** Chuẩn hoá đường dẫn tương đối kiểu POSIX.
 * @param {string} rel @returns {string} */
export function normalizeRel(rel) {
  const n = path.posix.normalize(rel.replaceAll('\\', '/')).replace(/^\.\//, ''); return n === '.' ? '' : n;
}

/** @param {string} rel @returns {boolean} */
export function isImagePath(rel) {
  return IMAGE_EXT_RE.test(normalizeRel(rel));
}

/** Kiểm tra đường dẫn có rơi vào thư mục xả rác ảnh bị cấm tuyệt đối không.
 * @param {string} rel @returns {boolean} */
export function isForbiddenImageDir(rel) {
  const norm = normalizeRel(rel);
  return FORBIDDEN_IMAGE_DIRS.some(dir => norm === dir || norm.startsWith(`${dir}/`));
}

/** Nhận diện chữ ký ảnh nhị phân (magic bytes) ở đầu tệp để chặn cả ảnh đổi đuôi (.dat/.bin).
 * @param {Uint8Array | null | undefined} buf
 * @returns {'PNG' | 'JPEG' | 'GIF' | 'WEBP' | 'BMP' | 'ICO' | 'TIFF' | 'AVIF' | 'HEIC' | null} */
export function detectImageMagic(buf) {
  if (!buf || buf.length < 4) return null;
  const b0 = buf[0] ?? -1;
  const b1 = buf[1] ?? -1;
  const b2 = buf[2] ?? -1;
  const b3 = buf[3] ?? -1;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8
    && b0 === 0x89 && b1 === 0x50 && b2 === 0x4e && b3 === 0x47
    && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'PNG';
  }

  // JPEG: FF D8 FF <marker C0..FE>
  if (b0 === 0xff && b1 === 0xd8 && b2 === 0xff && b3 >= 0xc0 && b3 <= 0xfe) {
    return 'JPEG';
  }

  // GIF: GIF87a / GIF89a
  if (
    buf.length >= 6
    && b0 === 0x47 && b1 === 0x49 && b2 === 0x46 && b3 === 0x38
    && (buf[4] === 0x37 || buf[4] === 0x39) && buf[5] === 0x61
  ) {
    return 'GIF';
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 12
    && b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46
    && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'WEBP';
  }

  // TIFF: II*\0 hoặc MM\0*
  if (
    (b0 === 0x49 && b1 === 0x49 && b2 === 0x2a && b3 === 0x00)
    || (b0 === 0x4d && b1 === 0x4d && b2 === 0x00 && b3 === 0x2a)
  ) {
    return 'TIFF';
  }

  // ICO: 00 00 01 00 + số lượng icon 1..64 (little-endian)
  if (buf.length >= 6 && b0 === 0x00 && b1 === 0x00 && b2 === 0x01 && b3 === 0x00) {
    const count = (buf[4] ?? 0) | ((buf[5] ?? 0) << 8);
    if (count >= 1 && count <= 64) return 'ICO';
  }

  // ISO BMFF (AVIF / HEIC): ....ftyp<brand>
  if (
    buf.length >= 12
    && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70
  ) {
    const brand = String.fromCharCode(buf[8] ?? 0, buf[9] ?? 0, buf[10] ?? 0, buf[11] ?? 0);
    if (brand === 'avif' || brand === 'avis') return 'AVIF';
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'msf1') return 'HEIC';
  }

  // BMP: 'BM' + 4 byte reserved = 0 + dataOffset hợp lệ (tránh nhầm văn bản ASCII bắt đầu bằng "BM")
  if (
    buf.length >= 26
    && b0 === 0x42 && b1 === 0x4d
    && buf[6] === 0x00 && buf[7] === 0x00 && buf[8] === 0x00 && buf[9] === 0x00
  ) {
    const dataOffset = ((buf[10] ?? 0) | ((buf[11] ?? 0) << 8) | ((buf[12] ?? 0) << 16) | ((buf[13] ?? 0) << 24)) >>> 0;
    if (dataOffset >= 26 && dataOffset <= 1078) return 'BMP';
  }

  return null;
}

/** Kiểm tra đường dẫn tệp theo danh sách trắng ảnh cố định (Cổng 8).
 * @param {string} rel @returns {{ ok: boolean, violations: string[] }} */
export function checkImagePathPolicy(rel) {
  const norm = normalizeRel(rel);
  /** @type {string[]} */
  const violations = [];
  if (isForbiddenImageDir(norm)) {
    violations.push(
      `Cổng 8 (chặn ảnh kho): cấm tạo/ghi tệp trong thư mục rác "${norm}". Dùng ${SCRATCH_HINT} cho ảnh tạm và xoá ngay sau khi xong.`,
    );
    return { ok: false, violations };
  }
  if (isImagePath(norm) && !ALLOWED_TRACKED_IMAGES.has(norm)) {
    violations.push(
      `Cổng 8 (chặn ảnh kho): tệp ảnh "${norm}" nằm ngoài danh sách trắng cố định (4 ảnh web/ + 9 ảnh tests/fixtures/). Hãy ghi ảnh kiểm chứng tạm tại ${SCRATCH_HINT} hoặc dùng Playwright ARIA Snapshot.`,
    );
  }
  return { ok: violations.length === 0, violations };
}

/** Kiểm tra cả đường dẫn lẫn magic bytes nhị phân của một tệp (dùng cho pre-commit & rules.test.js).
 * @param {string} rel @param {Uint8Array | null | undefined} buf
 * @returns {{ ok: boolean, magic: string | null, violations: string[] }} */
export function checkImageBlobPolicy(rel, buf) {
  const norm = normalizeRel(rel);
  const pathRes = checkImagePathPolicy(norm);
  const violations = [...pathRes.violations];
  const magic = detectImageMagic(buf);
  if (magic && !ALLOWED_TRACKED_IMAGES.has(norm)) {
    violations.push(
      `Cổng 8 (magic bytes ${magic}): tệp "${norm}" chứa dữ liệu ảnh nhị phân ${magic} ngoài danh sách trắng (chặn cả ảnh đổi đuôi).`,
    );
  }
  return { ok: violations.length === 0, magic, violations };
}
