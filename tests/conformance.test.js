// Runner JS mỏng cho bộ Golden Vectors bất tử độc lập ngôn ngữ tại tests/conformance/.
// Khi chuyển miền sang ngôn ngữ khác (Rust/Go/Python), chỉ cần viết runner ~50 dòng đọc cùng bộ JSON này.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  normalizeUsername,
  packEnvelope,
  parseLockState,
  recordFailure,
  remainingLockMs,
  unpackEnvelope,
  validatePassword,
} from '../web/js/core/auth.js';
import { decode } from '../web/js/core/codec.js';
import { verifyAndUnlock } from '../web/js/io/vault.js';
import { encode } from '../tools/codec.mjs';
import { deriveAuthVerifier } from '../tools/make-auth.mjs';

const DIR = path.join(import.meta.dirname, 'conformance');
const loadJson = name => JSON.parse(readFileSync(path.join(DIR, name), 'utf8'));

test('Conformance Auth Vectors (JS): đầu vào, phong bì v1:, state machine khoá và PBKDF2+HKDF khớp 100%', async () => {
  const vec = loadJson('auth-vectors.json');

  for (const c of vec.username_cases) {
    assert.equal(normalizeUsername(c.input), c.expected, `username: ${JSON.stringify(c.input)}`);
  }
  for (const c of vec.password_cases) {
    assert.equal(validatePassword(c.input), c.expected, `password: ${JSON.stringify(c.input)}`);
  }

  for (const c of vec.envelope_cases) {
    const iv = new Uint8Array(c.iv);
    const cipher = new Uint8Array(c.cipher);
    assert.equal(packEnvelope(iv, cipher), c.packed);
    const out = unpackEnvelope(c.packed);
    assert.ok(out);
    assert.deepEqual(Array.from(out.iv), c.iv);
    assert.deepEqual(Array.from(out.cipher), c.cipher);
  }
  for (const bad of vec.invalid_envelopes) {
    assert.equal(unpackEnvelope(bad), null, `invalid envelope: ${bad}`);
  }

  let st = { fails: 0, lockedUntil: 0 };
  const t0 = vec.lock_transitions.now;
  for (const s of vec.lock_transitions.steps) {
    st = recordFailure(st, t0);
    assert.equal(remainingLockMs(st, t0), s.expected_lock_ms, `lần sai thứ ${s.attempt}`);
  }
  const clamped = parseLockState(vec.lock_transitions.clamp_case.raw, t0);
  assert.equal(clamped.fails, vec.lock_transitions.clamp_case.expected_fails);
  assert.ok(clamped.lockedUntil <= vec.lock_transitions.clamp_case.max_locked_until);

  for (const v of vec.pbkdf2_hkdf_vectors) {
    const got = await deriveAuthVerifier(v.username, v.password, v.salt_hex, v.iterations);
    assert.equal(got, v.expected_verifier_hex);
    const unlocked = await verifyAndUnlock(v.username, v.password, {
      saltHex: v.salt_hex,
      verifierHex: v.expected_verifier_hex,
      iterations: v.iterations,
    });
    assert.equal(unlocked.ok, true);
  }
});

test('Conformance Codec Vectors (JS): mã hoá & giải mã khối nến khớp từng byte với Golden Vectors', () => {
  const vec = loadJson('codec-vectors.json');
  for (const blk of vec.blocks) {
    const px = new Int32Array(blk.ohlc.flat());
    const idle = new Uint8Array(blk.idle);
    const encoded = encode({ n: blk.n, px, idle });
    assert.equal(Buffer.from(encoded).toString('hex'), blk.encoded_hex, `${blk.name}: byte nén phải khớp tuyệt đối`);

    const decoded = decode(Buffer.from(blk.encoded_hex, 'hex'));
    assert.equal(decoded.n, blk.n);
    assert.deepEqual(Array.from(decoded.px), blk.ohlc.flat());
    assert.deepEqual(Array.from(decoded.idle), blk.idle);
  }
});
