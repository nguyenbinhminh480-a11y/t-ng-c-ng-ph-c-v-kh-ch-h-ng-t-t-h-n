// Kiểm thử bộ cài Playwright/Chromium không chạy apt-get thừa (tools/install-browser.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PLAYWRIGHT_VERSION, ensureBrowser, hasMissingSharedLibs } from '../tools/install-browser.mjs';

test('hasMissingSharedLibs phát hiện đúng thư viện .so thiếu hoặc khi lệnh ldd lỗi', () => {
  assert.equal(
    hasMissingSharedLibs('/fake/chrome', () => ({ ok: true, stdout: 'libnss3.so => /lib/x86_64-linux-gnu/libnss3.so (0x1)\n' })),
    false,
  );
  assert.equal(
    hasMissingSharedLibs('/fake/chrome', () => ({ ok: true, stdout: 'libgbm.so.1 => not found\n' })),
    true,
  );
  assert.equal(
    hasMissingSharedLibs('/fake/chrome', () => ({ ok: false, stdout: '' })),
    true,
  );
});

test('ensureBrowser: gói + binary + thư viện .so đã đủ → 0 lệnh cài chạy (bỏ qua apt-get thừa)', () => {
  const calls = [];
  const res = ensureBrowser({
    platform: 'linux',
    readInstalledVersion: () => PLAYWRIGHT_VERSION,
    resolveChromiumPath: () => '/cache/chromium/chrome',
    exists: p => p === '/cache/chromium/chrome',
    runCmd: (bin, args) => { calls.push([bin, ...args]); },
    runLdd: () => ({ ok: true, stdout: 'libasound.so.2 => /usr/lib/libasound.so.2\n' }),
  });
  assert.deepEqual(res, {
    installedPackage: false,
    installedBinary: false,
    installedDeps: false,
    executablePath: '/cache/chromium/chrome',
  });
  assert.deepEqual(calls, []);
});

test('ensureBrowser: thiếu gói playwright hoặc sai phiên bản → cài đúng bản ghim bằng npm --no-save --ignore-scripts', () => {
  const calls = [];
  let version = '1.50.0';
  let hasBin = false;
  const res = ensureBrowser({
    platform: 'linux',
    readInstalledVersion: () => version,
    resolveChromiumPath: () => '/cache/chromium/chrome',
    exists: () => hasBin,
    runCmd: (bin, args) => {
      calls.push([bin, ...args]);
      if (args.includes(`playwright@${PLAYWRIGHT_VERSION}`)) version = PLAYWRIGHT_VERSION;
      if (args.includes('install') && args.includes('chromium')) hasBin = true;
    },
    runLdd: () => ({ ok: true, stdout: 'all ok\n' }),
  });
  assert.equal(res.installedPackage, true);
  assert.equal(res.installedBinary, true);
  assert.equal(res.installedDeps, false);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes(`playwright@${PLAYWRIGHT_VERSION}`));
  assert.ok(calls[0].includes('--ignore-scripts'));
  assert.ok(calls[1].includes('install') && calls[1].includes('chromium') && !calls[1].includes('--with-deps'));
});

test('ensureBrowser: binary có sẵn nhưng ldd báo thiếu thư viện .so trên Linux → tự chạy playwright install-deps chromium', () => {
  const calls = [];
  let depsFixed = false;
  const res = ensureBrowser({
    platform: 'linux',
    readInstalledVersion: () => PLAYWRIGHT_VERSION,
    resolveChromiumPath: () => '/cache/chromium/chrome',
    exists: () => true,
    runCmd: (bin, args) => {
      calls.push([bin, ...args]);
      if (args.includes('install-deps')) depsFixed = true;
    },
    runLdd: () => ({ ok: true, stdout: depsFixed ? 'libgbm.so.1 => /usr/lib/libgbm.so.1\n' : 'libgbm.so.1 => not found\n' }),
  });
  assert.equal(res.installedPackage, false);
  assert.equal(res.installedBinary, false);
  assert.equal(res.installedDeps, true);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].includes('install-deps') && calls[0].includes('chromium'));
});
