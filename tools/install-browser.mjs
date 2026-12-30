// Cài đặt Playwright và Chromium đúng bản ghim, bỏ qua apt-get thừa khi cache và thư viện hệ thống đã đủ.
//     npm run browser   (hoặc node tools/install-browser.mjs)
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const PLAYWRIGHT_VERSION = '1.63.0';

/** @typedef {{ ok: boolean, stdout: string }} LddResult */
/** @typedef {{
 *   platform?: string,
 *   rootDir?: string,
 *   readInstalledVersion?: () => string | null,
 *   resolveChromiumPath?: () => string,
 *   exists?: (p: string) => boolean,
 *   runCmd?: (bin: string, args: string[]) => void,
 *   runLdd?: (exe: string) => LddResult,
 * }} BrowserInstallDeps */

/** Đọc phiên bản playwright đang cài trong node_modules (nếu có).
 * @param {string} [rootDir] @returns {string | null} */
function defaultReadInstalledVersion(rootDir = ROOT) {
  const pkgPath = path.join(rootDir, 'node_modules', 'playwright', 'package.json');
  if (!existsSync(pkgPath)) return null;
  try {
    const raw = /** @type {{ version?: unknown }} */ (JSON.parse(readFileSync(pkgPath, 'utf8')));
    return typeof raw.version === 'string' ? raw.version : null;
  } catch {
    return null;
  }
}

/** Lấy đường dẫn tệp thực thi Chromium đã ghim từ gói playwright hiện tại.
 * @param {string} [rootDir] @returns {string} */
function defaultResolveChromiumPath(rootDir = ROOT) {
  const req = createRequire(path.join(rootDir, 'package.json'));
  const pw = /** @type {{ chromium: { executablePath: () => string } }} */ (req('playwright'));
  return pw.chromium.executablePath();
}

/** Chạy ldd trên Linux để kiểm tra thư viện chia sẻ .so của Chromium.
 * @param {string} exe @returns {LddResult} */
function defaultRunLdd(exe) {
  const res = spawnSync('ldd', [exe], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return { ok: res.status === 0, stdout: res.stdout ?? '' };
}

/** Kiểm tra binary Chromium có thiếu thư viện .so nào không (fail-closed: lỗi ldd coi như thiếu).
 * @param {string} executablePath @param {(exe: string) => LddResult} [runLdd] @returns {boolean} */
export function hasMissingSharedLibs(executablePath, runLdd = defaultRunLdd) {
  const res = runLdd(executablePath);
  if (!res.ok) return true;
  return /[=]>\s*not found\b/i.test(res.stdout);
}

/** Đảm bảo có đúng playwright@PLAYWRIGHT_VERSION, binary Chromium và đủ thư viện hệ thống cần thiết.
 * @param {BrowserInstallDeps} [deps]
 * @returns {{ installedPackage: boolean, installedBinary: boolean, installedDeps: boolean, executablePath: string }} */
export function ensureBrowser(deps = {}) {
  const rootDir = deps.rootDir ?? ROOT;
  const platform = deps.platform ?? process.platform;
  const readInstalledVersion = deps.readInstalledVersion ?? (() => defaultReadInstalledVersion(rootDir));
  const resolveChromiumPath = deps.resolveChromiumPath ?? (() => defaultResolveChromiumPath(rootDir));
  const exists = deps.exists ?? existsSync;
  const npmBin = platform === 'win32' ? 'npm.cmd' : 'npm';
  const pwCli = path.join(rootDir, 'node_modules', 'playwright', 'cli.js');
  const runCmd = deps.runCmd ?? ((bin, args) => {
    execFileSync(bin, args, { cwd: rootDir, stdio: 'inherit' });
  });
  const runLdd = deps.runLdd ?? defaultRunLdd;

  let installedPackage = false;
  if (readInstalledVersion() !== PLAYWRIGHT_VERSION) {
    runCmd(npmBin, ['i', '--no-save', '--ignore-scripts', `playwright@${PLAYWRIGHT_VERSION}`]);
    installedPackage = true;
  }

  let executablePath = resolveChromiumPath();
  let installedBinary = false;
  if (!executablePath || !exists(executablePath)) {
    runCmd(process.execPath, [pwCli, 'install', 'chromium']);
    executablePath = resolveChromiumPath();
    installedBinary = true;
  }

  let installedDeps = false;
  if (platform === 'linux' && executablePath && exists(executablePath) && hasMissingSharedLibs(executablePath, runLdd)) {
    runCmd(process.execPath, [pwCli, 'install-deps', 'chromium']);
    installedDeps = true;
  }

  return { installedPackage, installedBinary, installedDeps, executablePath };
}

if (import.meta.filename === process.argv[1]) {
  const t0 = Date.now();
  const res = ensureBrowser();
  const secs = ((Date.now() - t0) / 1000).toFixed(1).replace('.', ',');
  const actions = [
    res.installedPackage ? `playwright@${PLAYWRIGHT_VERSION}` : '',
    res.installedBinary ? 'chromium' : '',
    res.installedDeps ? 'install-deps' : '',
  ].filter(Boolean);
  console.log(
    `Trình duyệt sẵn sàng (${actions.length ? `vừa cài: ${actions.join(', ')}` : 'dùng lại cache & thư viện sẵn có'}) trong ${secs} giây`,
  );
}
