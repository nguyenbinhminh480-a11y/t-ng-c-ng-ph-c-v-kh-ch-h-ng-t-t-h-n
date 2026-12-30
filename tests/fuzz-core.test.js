// Kiểm thử Fuzzing & Property-Based xác định (seed cố định) cho lõi bảo mật core/auth.js và nhị phân core/codec.js.
// Chống thiên lệch test thuận chiều: sinh hàng trăm đầu vào ngẫu nhiên, lật bit, cắt cụt và kiểm bất biến fail-closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  IV_BYTES,
  MAX_FAILS,
  MAX_INPUT_LEN,
  mergeLockState,
  normalizeUsername,
  packEnvelope,
  parseLockState,
  recordFailure,
  remainingLockMs,
  timingSafeEqual,
  unpackEnvelope,
  validatePassword,
} from '../web/js/core/auth.js';
import { UserError } from '../web/js/core/candles.js';
import { decode } from '../web/js/core/codec.js';
import { encode } from '../tools/codec.mjs';

/** Bộ sinh số giả ngẫu nhiên Mulberry32 tất định (tái lập 100% trên mọi máy).
 * @param {number} seed */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {() => number} rnd @param {number} lo @param {number} hi */
const randInt = (rnd, lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));

/** @param {() => number} rnd @param {number} len */
function randBytes(rnd, len) {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = randInt(rnd, 0, 255);
  return out;
}

test('Fuzz core/auth: packEnvelope/unpackEnvelope vòng tròn, lật bit/cắt cụt fail-closed và timingSafeEqual bất biến', () => {
  const rnd = mulberry32(0x2026a074);

  // 1. 200 vòng round-trip + chống cắt cụt/rác cho packEnvelope/unpackEnvelope
  for (let i = 0; i < 200; i++) {
    const iv = randBytes(rnd, IV_BYTES);
    const cipher = randBytes(rnd, randInt(rnd, 16, 160));
    const packed = packEnvelope(iv, cipher);
    const unpacked = unpackEnvelope(packed);
    assert.ok(unpacked, `vòng ${i}: bản gói hợp lệ phải giải gói được`);
    assert.deepEqual(unpacked.iv, iv);
    assert.deepEqual(unpacked.cipher, cipher);

    // Cắt cụt độ dài bất kỳ làm hỏng định dạng/độ dài tối thiểu không bao giờ được ném ngoại lệ
    const cut = packed.slice(0, randInt(rnd, 0, Math.min(packed.length - 1, 20)));
    const resCut = unpackEnvelope(cut);
    assert.equal(resCut, null, `vòng ${i}: chuỗi cắt cụt phải fail-closed trả null`);
  }

  // 2. 150 chuỗi rác ngẫu nhiên không bao giờ làm sập unpackEnvelope
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=:.-_!@#$% \n\0';
  for (let i = 0; i < 150; i++) {
    const len = randInt(rnd, 0, 80);
    let s = '';
    for (let k = 0; k < len; k++) s += alphabet[randInt(rnd, 0, alphabet.length - 1)];
    const parsed = unpackEnvelope(s);
    if (parsed !== null) {
      assert.equal(parsed.iv.length, IV_BYTES);
      assert.ok(parsed.cipher.length >= 16);
    }
  }

  // 3. Property timingSafeEqual: phản xạ, đối xứng và phát hiện sai lệch đúng 1 bit ở mọi vị trí
  for (let i = 0; i < 120; i++) {
    const len = randInt(rnd, 1, 64);
    const a = randBytes(rnd, len);
    const b = new Uint8Array(a);
    assert.equal(timingSafeEqual(a, b), true);
    const pos = randInt(rnd, 0, len - 1);
    b[pos] = (b[pos] ?? 0) ^ (1 << randInt(rnd, 0, 7));
    assert.equal(timingSafeEqual(a, b), false);
    assert.equal(timingSafeEqual(b, a), false);
  }
});

test('Fuzz core/auth: normalizeUsername, validatePassword và state machine khoá đăng nhập luôn kẹp biên an toàn', () => {
  const rnd = mulberry32(0x202610c4);
  const now = 1_750_000_000_000;

  // Bất biến đầu vào: tên đăng nhập cấm mọi ký tự điều khiển (0x00–0x1f, 0x7f), mật khẩu cấm NUL và vượt MAX_INPUT_LEN
  for (let i = 0; i < 100; i++) {
    const code = i % 33 === 32 ? 0x7f : (i % 32);
    const ctrl = String.fromCharCode(code);
    assert.equal(normalizeUsername(`user${ctrl}1`), null);
    assert.equal(validatePassword(`pass\0${i}`), null);
  }
  assert.equal(normalizeUsername('a'.repeat(MAX_INPUT_LEN + 1)), null);
  assert.equal(validatePassword('p'.repeat(MAX_INPUT_LEN + 1)), null);
  assert.equal(validatePassword(''), null);

  // Bất biến state machine khoá: fails kẹp [0, 100], lockedUntil <= now + 24h, hợp nhất đa tab bảo toàn mức chặt hơn
  for (let i = 0; i < 100; i++) {
    const raw = {
      fails: randInt(rnd, -500, 5000),
      lockedUntil: now + randInt(rnd, -100_000, 72 * 3600_000),
    };
    const parsed = parseLockState(raw, now);
    assert.ok(parsed.fails >= 0 && parsed.fails <= 100);
    assert.ok(parsed.lockedUntil <= now + 24 * 3600_000);
    assert.ok(remainingLockMs(parsed, now) >= 0);

    const other = parseLockState({ fails: randInt(rnd, 0, 50), lockedUntil: now + randInt(rnd, 0, 3600_000) }, now);
    const merged = mergeLockState(parsed, other, now);
    assert.ok(merged.fails >= Math.max(parsed.fails, other.fails));
    assert.ok(merged.lockedUntil >= Math.max(parsed.lockedUntil, other.lockedUntil));
  }

  // Sai liên tiếp sau ngưỡng MAX_FAILS phải sinh thời gian khoá tăng đơn điệu (không bao giờ giảm)
  let st = { fails: 0, lockedUntil: 0 };
  let prevLock = 0;
  for (let k = 1; k <= 20; k++) {
    st = recordFailure(st, now);
    const lockMs = remainingLockMs(st, now);
    if (k < MAX_FAILS) assert.equal(lockMs, 0);
    else assert.ok(lockMs >= prevLock && lockMs > 0);
    prevLock = lockMs;
  }
});

test('Fuzz core/codec: 80 khối nến ngẫu nhiên mã hoá/giải mã khớp tuyệt đối từng Int32 và cắt cụt/hỏng byte ném UserError', () => {
  const rnd = mulberry32(0x2026c0de);

  for (let t = 0; t < 80; t++) {
    const n = randInt(rnd, 1, 96);
    const px = new Int32Array(4 * n);
    const idle = new Uint8Array(n);
    const scale = [1, 10, 100, 1000][randInt(rnd, 0, 3)] ?? 1;
    let cur = randInt(rnd, 500, 500_000) * scale;
    if (cur >= 2 ** 29) cur = 500_000;

    for (let i = 0; i < n; i++) {
      const isIdle = i > 0 && rnd() < 0.15 ? 1 : 0;
      idle[i] = isIdle;
      if (isIdle) {
        px[4 * i] = cur;
        px[4 * i + 1] = cur;
        px[4 * i + 2] = cur;
        px[4 * i + 3] = cur;
      } else {
        const delta = randInt(rnd, -200, 200) * scale;
        const o = Math.max(10, Math.min(2 ** 29 - 10_000, cur + (rnd() < 0.25 ? delta : 0)));
        const c = Math.max(10, Math.min(2 ** 29 - 10_000, o + randInt(rnd, -300, 300) * scale));
        const up = randInt(rnd, 0, 150) * scale;
        const dn = randInt(rnd, 0, 150) * scale;
        const h = Math.min(2 ** 30 - 1, Math.max(o, c) + up);
        const l = Math.max(1, Math.min(o, c) - dn);
        px[4 * i] = o;
        px[4 * i + 1] = h;
        px[4 * i + 2] = l;
        px[4 * i + 3] = c;
        cur = c;
      }
    }

    const bytes = encode({ n, px, idle });
    const out = decode(bytes);
    assert.equal(out.n, n);
    assert.deepEqual(out.px, px);
    assert.deepEqual(out.idle, idle);

    // Lật 1 byte bất kỳ trên bản nén -> checksum/giải mã phải từ chối bằng UserError
    const tampered = new Uint8Array(bytes);
    const pos = randInt(rnd, 0, tampered.length - 1);
    tampered[pos] = (tampered[pos] ?? 0) ^ (1 << randInt(rnd, 0, 7));
    assert.throws(() => decode(tampered), UserError, `vòng ${t}: bản nén bị sửa byte ${pos} phải bị từ chối`);

    // Cắt cụt độ dài ngẫu nhiên -> phải bị từ chối bằng UserError
    const truncated = bytes.subarray(0, randInt(rnd, 0, Math.max(0, bytes.length - 1)));
    assert.throws(() => decode(truncated), UserError, `vòng ${t}: bản nén cắt cụt phải bị từ chối`);
  }
});
