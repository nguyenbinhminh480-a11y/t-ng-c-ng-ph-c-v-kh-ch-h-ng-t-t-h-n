// Công cụ CLI chạy ngoại tuyến sinh cặp AUTH_SALT_HEX và AUTH_VERIFIER_HEX khớp tuyệt đối với web/js/io/vault.js.
// Dùng Web Crypto tích hợp sẵn của Node.js (0 thư viện ngoài), ẩn ký tự khi nhập mật khẩu trên TTY.
//   node tools/make-auth.mjs
import { webcrypto } from 'node:crypto';
import process from 'node:process';
import { AUTH_ITERATIONS, normalizeUsername, validatePassword } from '../web/js/core/auth.js';

const enc = new TextEncoder();
const SALT_HEX_RE = /^[0-9a-f]{32,128}$/i;
const VERIFIER_HEX_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_SALT_BYTES = 16;

/** @param {Uint8Array} bytes @returns {string} */
function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] ?? 0).toString(16).padStart(2, '0');
  return out;
}

/** Kiểm định cặp chuỗi hex AUTH_SALT_HEX và AUTH_VERIFIER_HEX theo chuẩn fail-closed.
 * @param {string} saltHex @param {string} verifierHex @returns {{ saltHex: string, verifierHex: string }} */
export function validateAuthHexPair(saltHex, verifierHex) {
  const s = saltHex.trim();
  const v = verifierHex.trim();
  if (!SALT_HEX_RE.test(s) || (s.length & 1) !== 0) {
    throw new RangeError('AUTH_SALT_HEX phải là chuỗi hex chẵn dài 32–128 ký tự (16–64 byte).');
  }
  if (!VERIFIER_HEX_RE.test(v)) {
    throw new RangeError('AUTH_VERIFIER_HEX phải là chuỗi hex đúng 64 ký tự (32 byte).');
  }
  return { saltHex: s.toLowerCase(), verifierHex: v.toLowerCase() };
}

/** Dẫn xuất AUTH_VERIFIER_HEX bằng đúng công thức PBKDF2-HMAC-SHA256 + HKDF-SHA256 của web/js/io/vault.js.
 * @param {string} username @param {string} password @param {string} saltHex @param {number} [iterations] @returns {Promise<string>} */
export async function deriveAuthVerifier(username, password, saltHex, iterations = AUTH_ITERATIONS) {
  const user = normalizeUsername(username);
  const pass = validatePassword(password);
  if (!user) throw new RangeError('Tên tài khoản không hợp lệ (rỗng, quá 128 ký tự hoặc chứa ký tự điều khiển).');
  if (!pass) throw new RangeError('Mật khẩu không hợp lệ (rỗng, quá 128 ký tự hoặc chứa ký tự NUL).');
  const cleanSalt = saltHex.trim().toLowerCase();
  if (!SALT_HEX_RE.test(cleanSalt) || (cleanSalt.length & 1) !== 0) {
    throw new RangeError('AUTH_SALT_HEX phải là chuỗi hex chẵn dài 32–128 ký tự (16–64 byte).');
  }
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new RangeError('Số vòng PBKDF2 phải là số nguyên dương.');
  }

  const subtle = webcrypto.subtle;
  const passBytes = enc.encode(pass);
  /** @type {Uint8Array<ArrayBuffer> | null} */ let masterBytes = null;
  /** @type {Uint8Array<ArrayBuffer> | null} */ let verifyBytes = null;
  try {
    const baseKey = await subtle.importKey('raw', passBytes, 'PBKDF2', false, ['deriveBits']);
    passBytes.fill(0);
    const master = await subtle.deriveBits(
      { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`minhno1:auth:v1:${cleanSalt}:${user}`), iterations },
      baseKey,
      256,
    );
    masterBytes = new Uint8Array(master);
    const hkdf = await subtle.importKey('raw', masterBytes, 'HKDF', false, ['deriveBits']);
    masterBytes.fill(0);
    verifyBytes = new Uint8Array(await subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('minhno1:verify:v1'), info: enc.encode(cleanSalt) },
      hkdf,
      256,
    ));
    return bytesToHex(verifyBytes);
  } finally {
    passBytes.fill(0);
    masterBytes?.fill(0);
    verifyBytes?.fill(0);
  }
}

/** Sinh ngẫu nhiên muối (hoặc dùng muối chỉ định) và tính cặp khóa xác thực cho tài khoản.
 * @param {string} username @param {string} password @param {{ saltHex?: string, iterations?: number }} [opts]
 * @returns {Promise<{ saltHex: string, verifierHex: string, iterations: number }>} */
export async function generateAuthCredentials(username, password, opts = {}) {
  const iterations = opts.iterations ?? AUTH_ITERATIONS;
  let saltHex = opts.saltHex;
  if (saltHex === undefined) {
    const rand = new Uint8Array(DEFAULT_SALT_BYTES);
    webcrypto.getRandomValues(rand);
    saltHex = bytesToHex(rand);
  } else {
    saltHex = saltHex.trim().toLowerCase();
  }
  const verifierHex = await deriveAuthVerifier(username, password, saltHex, iterations);
  const valid = validateAuthHexPair(saltHex, verifierHex);
  return { ...valid, iterations };
}

let nonTtyBuf = '';
let nonTtyEnded = false;

/** Đọc một dòng từ TTY (có tuỳ chọn ẩn ký tự khi nhập mật khẩu) hoặc từ luồng ống nối non-TTY.
 * @param {string} prompt @param {boolean} [hidden] @returns {Promise<string>} */
function promptLine(prompt, hidden = false) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(prompt);
    if (!stdin.isTTY) {
      const flushLine = () => {
        const nl = nonTtyBuf.indexOf('\n');
        if (nl !== -1) {
          const line = nonTtyBuf.slice(0, nl).replace(/\r$/, '');
          nonTtyBuf = nonTtyBuf.slice(nl + 1);
          return line;
        }
        return null;
      };
      const ready = flushLine();
      if (ready !== null) {
        resolve(ready);
        return;
      }
      if (nonTtyEnded) {
        const rest = nonTtyBuf.replace(/\r?\n$/, '');
        nonTtyBuf = '';
        resolve(rest);
        return;
      }
      /** @param {Buffer | string} chunk */
      const onData = chunk => {
        nonTtyBuf += String(chunk);
        const line = flushLine();
        if (line !== null) {
          stdin.off('data', onData);
          stdin.off('end', onEnd);
          stdin.pause();
          resolve(line);
        }
      };
      const onEnd = () => {
        nonTtyEnded = true;
        stdin.off('data', onData);
        const rest = nonTtyBuf.replace(/\r?\n$/, '');
        nonTtyBuf = '';
        resolve(rest);
      };
      stdin.resume();
      stdin.on('data', onData);
      stdin.once('end', onEnd);
      return;
    }

    const wasRaw = stdin.isRaw;
    if (hidden) stdin.setRawMode(true);
    stdin.resume();
    let value = '';
    const cleanup = () => {
      stdin.off('data', onKey);
      if (hidden) stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    /** @param {Buffer} chunk */
    const onKey = chunk => {
      const text = chunk.toString('utf8');
      for (const ch of text) {
        const code = ch.charCodeAt(0);
        if (code === 3 || code === 4) {
          cleanup();
          stdout.write('\n');
          reject(new Error('Đã huỷ thao tác nhập.'));
          return;
        }
        if (ch === '\r' || ch === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (code === 127 || code === 8) {
          if (value.length > 0) {
            value = value.slice(0, -1);
            if (!hidden) stdout.write('\b \b');
          }
          continue;
        }
        if (code >= 0x20) {
          value += ch;
          if (!hidden) stdout.write(ch);
        }
      }
    };
    stdin.on('data', onKey);
  });
}

async function runCli() {
  const user = await promptLine('Tên tài khoản: ', false);
  const pass = await promptLine('Mật khẩu (ẩn ký tự): ', true);
  if (process.stdin.isTTY) {
    const confirm = await promptLine('Nhập lại mật khẩu: ', true);
    if (pass !== confirm) throw new Error('Hai lần nhập mật khẩu không khớp.');
  }
  const { saltHex, verifierHex, iterations } = await generateAuthCredentials(user, pass);
  process.stdout.write(
    [
      '',
      `Đã tạo mã kiểm xác thực PBKDF2-HMAC-SHA256 (${iterations.toLocaleString('en-US')} vòng) + HKDF-SHA256.`,
      'Đặt hai giá trị sau vào GitHub Actions Secrets (Settings -> Secrets and variables -> Actions):',
      `AUTH_SALT_HEX=${saltHex}`,
      `AUTH_VERIFIER_HEX=${verifierHex}`,
      '',
    ].join('\n'),
  );
}

if (import.meta.filename === process.argv[1]) {
  try {
    await runCli();
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  }
}
