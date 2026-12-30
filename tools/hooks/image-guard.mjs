// Nguồn chân lý duy nhất canh danh sách trắng ảnh, chữ ký nhị phân (magic bytes),
// lệnh shell tạo/chép ảnh vào repo và công cụ MCP chụp ảnh cho cả 4 AI Agent & Git hooks.
import os from 'node:os';
import path from 'node:path';

export const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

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

const SCRATCH_HINT = '$HOME/.cache/minhno1-scratch/';
const MCP_SCREENSHOT_TOOL_RE = /(?:screenshot|capture|take_screenshot|save_pdf|render_image|export_image)/i;
const MCP_PATH_KEYS = ['filename', 'path', 'file_path', 'filePath', 'output', 'outputPath', 'dest', 'destination'];
const COPY_MOVE_CMDS = new Set(['cp', 'mv', 'install', 'rsync']);
const IMAGE_WRITER_RE = /\b(?:cp|mv|install|rsync|curl|wget|tee|dd|base64|ffmpeg|convert|magick|import|scrot|playwright|chromium|chrome|node|python3?)\b|(?:\.screenshot\s*\(|Image\.save\s*\(|writeFile(?:Sync)?\s*\()|(?:^|[^=])>>?\s*\S/;
const OUTPUT_FLAG_RE = /^(?:-o|-O|--output|--output-dir|--screenshot|--path|--file|--filename|--dest)$/;
const KV_PATH_RE = /^(?:--?(?:output|output-dir|screenshot|path|file|filename|dest)|of|path|filename|out|dest)=(.+)$/i;

/** Chuẩn hoá đường dẫn tương đối kiểu POSIX.
 * @param {string} rel @returns {string} */
export function normalizeRel(rel) {
  return rel.replaceAll('\\', '/').replace(/^\.\//, '');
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

/** Chuẩn hoá một chuỗi đường dẫn trong lệnh shell / MCP về vị trí so với gốc kho.
 * @param {string} rawToken @param {string} rootDir @param {string} homeDir
 * @returns {{ abs: string, rel: string, insideRepo: boolean } | null} */
export function resolveTargetPath(rawToken, rootDir = REPO_ROOT, homeDir = os.homedir()) {
  const trimmed = rawToken.trim().replaceAll(/^["'`]+|["'`,;)]+$/g, '');
  if (!trimmed || /^(?:https?:|data:|blob:|file:|about:)/i.test(trimmed)) return null;
  let expanded = trimmed;
  if (expanded === '~') expanded = homeDir;
  else if (expanded.startsWith('~/')) expanded = path.join(homeDir, expanded.slice(2));
  else if (/^\$(?:HOME|\{HOME\})$/.test(expanded)) expanded = homeDir;
  else if (/^\$(?:HOME|\{HOME\})\//.test(expanded)) expanded = path.join(homeDir, expanded.replace(/^\$(?:HOME|\{HOME\})\//, ''));

  const abs = path.isAbsolute(expanded) ? path.normalize(expanded) : path.resolve(rootDir, expanded);
  const rel = normalizeRel(path.relative(rootDir, abs));
  const insideRepo = rel === '' || (rel !== '..' && !rel.startsWith('../') && !path.isAbsolute(rel));
  return { abs, rel, insideRepo };
}

/** Tách chuỗi lệnh shell đơn giản tôn trọng nháy đơn, nháy kép và toán tử nối lệnh.
 * @param {string} cmd @returns {string[]} */
function tokenizeShell(cmd) {
  /** @type {string[]} */
  const tokens = [];
  let cur = '';
  let quote = '';
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i] ?? '';
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < cmd.length) {
        cur += cmd[++i] ?? '';
        continue;
      }
      if (ch === quote) {
        quote = '';
        continue;
      }
      cur += ch;
      continue;
    }
    if (ch === '\'' || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i] ?? '';
      continue;
    }
    if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = ''; }
      continue;
    }
    if (ch === ';' || ch === '|' || ch === '&') {
      if (cur) { tokens.push(cur); cur = ''; }
      const next = cmd[i + 1];
      if ((ch === '|' || ch === '&') && next === ch) {
        tokens.push(ch + next);
        i++;
      } else {
        tokens.push(ch);
      }
      continue;
    }
    if (ch === '>') {
      if (cur) { tokens.push(cur); cur = ''; }
      if (cmd[i + 1] === '>' || cmd[i + 1] === '|') { tokens.push(cmd[i + 1] === '>' ? '>>' : '>'); i++; }
      else tokens.push('>');
      continue;
    }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

/** Kiểm tra đường dẫn đích trong kho có vi phạm Cổng 8 ảnh hay không.
 * @param {string} rawPath @param {string} rootDir @param {string} homeDir @param {string[]} violations @param {boolean} [isDirWithImageSrc] */
function inspectRepoDestination(rawPath, rootDir, homeDir, violations, isDirWithImageSrc = false) {
  const resolved = resolveTargetPath(rawPath, rootDir, homeDir);
  if (!resolved || !resolved.insideRepo) return;
  const rel = resolved.rel;
  if (isForbiddenImageDir(rel)) {
    violations.push(
      `Cổng 8 (shell): cấm ghi/chép tệp vào thư mục rác "${rel || '.'}". Hãy ghi ảnh tạm ở ${SCRATCH_HINT}.`,
    );
    return;
  }
  if (isImagePath(rel) && !ALLOWED_TRACKED_IMAGES.has(rel)) {
    violations.push(
      `Cổng 8 (shell): cấm ghi/chép ảnh "${rel}" vào kho mã nguồn. Hãy ghi ảnh kiểm chứng tạm tại ${SCRATCH_HINT} hoặc dùng Playwright ARIA Snapshot.`,
    );
    return;
  }
  if (isDirWithImageSrc) {
    violations.push(
      `Cổng 8 (shell): cấm chép/di chuyển tệp ảnh vào thư mục "${rel || '.'}" bên trong kho mã nguồn. Hãy dùng ${SCRATCH_HINT}.`,
    );
  }
}

/** Chặn các lệnh Bash tạo, chép, di chuyển, tải hoặc chụp ảnh kiểm định rơi vào trong kho.
 * @param {string} command @param {{ rootDir?: string, homeDir?: string }} [opts]
 * @returns {{ ok: boolean, violations: string[] }} */
export function checkBashImageLeak(command, opts = {}) {
  const cmd = String(command ?? '').trim();
  if (!cmd || !IMAGE_WRITER_RE.test(cmd)) return { ok: true, violations: [] };

  const rootDir = opts.rootDir ?? REPO_ROOT;
  const homeDir = opts.homeDir ?? os.homedir();
  /** @type {string[]} */
  const violations = [];
  const allTokens = tokenizeShell(cmd);

  // Tách thành từng tiểu lệnh theo ; | || &&
  /** @type {string[][]} */
  const segments = [];
  /** @type {string[]} */
  let current = [];
  for (const tok of allTokens) {
    if (tok === ';' || tok === '|' || tok === '||' || tok === '&&') {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push(tok);
    }
  }
  if (current.length) segments.push(current);

  for (const seg of segments) {
    // Bỏ tiền tố gán biến ENV=val ở đầu lệnh
    let start = 0;
    let w = false; while (start < seg.length) { const c = seg[start] ?? '', b = path.basename(c); if (/^[A-Za-z_]\w*=/.test(c)) start++; else if (/^(?:env|command|exec|nohup|nice|sudo|time|timeout|stdbuf|setsid)$/.test(b)) { w = true; start++; } else if (w && /^(?:-[ugCns]|--(?:user|group|chdir|adjustment|signal))$/.test(c)) start += 2; else if (w && (c.startsWith('-') || /^\d+(?:\.\d+)?[smhd]?$/.test(c))) start++; else break; }
    const argv = seg.slice(start);
    const bin = path.basename(argv[0] ?? '');

    // 1. Chặn chuyển hướng > / >> ghi ảnh hoặc ghi vào public/ / screenshots/
    for (let i = 0; i < argv.length; i++) {
      const tok = argv[i] ?? '';
      if ((tok === '>' || tok === '>>') && argv[i + 1]) {
        inspectRepoDestination(argv[i + 1] ?? '', rootDir, homeDir, violations);
        continue;
      }
      if (OUTPUT_FLAG_RE.test(tok) && argv[i + 1]) {
        inspectRepoDestination(argv[i + 1] ?? '', rootDir, homeDir, violations);
        continue;
      }
      const kv = tok.match(KV_PATH_RE);
      if (kv?.[1]) {
        inspectRepoDestination(kv[1], rootDir, homeDir, violations);
      }
    }

    // 2. Chặn cp / mv / install / rsync chép ảnh vào repo (cả khi đích là tên tệp lẫn thư mục trong repo)
    if (COPY_MOVE_CMDS.has(bin)) {
      const positionals = [];
      for (let i = 1; i < argv.length; i++) {
        const tok = argv[i] ?? '';
        if (tok === '>' || tok === '>>') { i++; continue; }
        if (tok === '-t' || tok === '--target-directory') {
          const targetDir = argv[i + 1] ?? '';
          if (targetDir) { inspectRepoDestination(targetDir, rootDir, homeDir, violations, argv.some(isImagePath)); positionals.length = 0; break; }
          i++;
          continue;
        }
        if (tok.startsWith('--target-directory=') || (tok.startsWith('-t') && tok.length > 2)) { inspectRepoDestination(tok.startsWith('-t') ? tok.slice(2) : tok.slice(19), rootDir, homeDir, violations, argv.some(isImagePath)); positionals.length = 0; break; } if (tok.startsWith('-')) continue;
        positionals.push(tok);
      }
      if (positionals.length >= 2) {
        const dest = positionals.at(-1) ?? '';
        const sources = positionals.slice(0, -1);
        const hasImageSrc = sources.some(s => isImagePath(s));
        inspectRepoDestination(dest, rootDir, homeDir, violations, hasImageSrc);
      }
      continue;
    }

    // 3. Chặn tee ghi ảnh vào repo
    if (bin === 'tee') {
      for (const tok of argv.slice(1)) {
        if (!tok.startsWith('-')) inspectRepoDestination(tok, rootDir, homeDir, violations);
      }
      continue;
    }

    // 4. Chặn lệnh sinh/chụp ảnh trực tiếp (playwright screenshot, ffmpeg, convert, magick, node -e, python -c, curl, wget)
    const isImageGenerator = /^(?:playwright|chromium|chrome|ffmpeg|convert|magick|import|scrot|curl|wget)$/.test(bin)
      || (bin === 'npx' && argv.some(a => /playwright|screenshot/i.test(a)))
      || ((bin === 'node' || bin === 'python' || bin === 'python3') && argv.some(a => /^(?:-[epc]|--(?:eval|print)(?:=|$))/.test(a)));
    if (isImageGenerator) {
      for (const tok of argv.slice(1)) {
        // Quét cả token trực tiếp lẫn chuỗi trích dẫn bên trong node -e / python3 -c
        const embedded = tok.match(/['"`]([^'"`\n]+\.(?:png|jpe?g|webp|gif|bmp|ico|avif|tiff?|heic|heif))['"`]/gi) ?? [];
        for (const lit of embedded) {
          inspectRepoDestination(lit.slice(1, -1), rootDir, homeDir, violations);
        }
        if (isImagePath(tok) || isForbiddenImageDir(tok)) {
          inspectRepoDestination(tok, rootDir, homeDir, violations);
        }
      }
    }
  }

  return { ok: violations.length === 0, violations: [...new Set(violations)] };
}

/** Kiểm tra lời gọi công cụ MCP (như mcp__playwright__browser_take_screenshot) để ngăn xả ảnh vào repo.
 * @param {string} toolName @param {Record<string, unknown>} toolInput
 * @param {{ rootDir?: string, homeDir?: string, env?: NodeJS.ProcessEnv }} [opts]
 * @returns {{ ok: boolean, violations: string[] }} */
export function checkMcpImageTool(toolName, toolInput, opts = {}) {
  if (!MCP_SCREENSHOT_TOOL_RE.test(toolName)) return { ok: true, violations: [] };

  const rootDir = opts.rootDir ?? REPO_ROOT;
  const homeDir = opts.homeDir ?? os.homedir();
  const env = opts.env ?? process.env;
  /** @type {string[]} */
  const violations = [];
  let sawExplicitPath = false;

  for (const key of MCP_PATH_KEYS) {
    const val = toolInput[key];
    if (typeof val !== 'string' || !val.trim()) continue;
    sawExplicitPath = true;
    const resolved = resolveTargetPath(val, rootDir, homeDir);
    if (resolved?.insideRepo) {
      violations.push(
        `Cổng 8 (MCP ${toolName}): cấm lưu ảnh/PDF vào trong kho mã nguồn ("${resolved.rel || val}"). Hãy dùng browser_snapshot (ARIA Snapshot) hoặc truyền đường dẫn tuyệt đối ngoài kho dưới ${SCRATCH_HINT}.`,
      );
    }
  }

  // Nếu không chỉ định đường dẫn rõ ràng và PLAYWRIGHT_MCP_OUTPUT_DIR chưa được cấu hình ngoài repo -> chặn fail-closed.
  if (!sawExplicitPath) {
    const outDir = env['PLAYWRIGHT_MCP_OUTPUT_DIR'] ?? '';
    const resolvedOut = outDir ? resolveTargetPath(outDir, rootDir, homeDir) : null;
    if (!resolvedOut || resolvedOut.insideRepo) {
      violations.push(
        `Cổng 8 (MCP ${toolName}): thiếu đường dẫn lưu ngoài kho (và PLAYWRIGHT_MCP_OUTPUT_DIR chưa trỏ ra ngoài repo). Hãy dùng browser_snapshot (ARIA Snapshot) hoặc chỉ định filename nằm trong ${SCRATCH_HINT}.`,
      );
    }
  }

  return { ok: violations.length === 0, violations };
}
