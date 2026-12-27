// Điều phối phiên đăng nhập, chống dò đơn điệu, tự khoá và đồng bộ khoá đa tab.
import {
  IDLE_LOCK_MS, mergeLockState, normalizeUsername, parseLockState,
  recordFailure, remainingLockMs, validatePassword,
} from '../core/auth.js';
import { onWake } from '../io/page.js';
import * as prefs from '../io/prefs.js';
import { hear, say } from '../io/tabs.js';
import {
  clearLockState, cryptoAvailable, readLockState,
  verifyAndUnlock, wipeLocalData, writeLockState,
} from '../io/vault.js';
import { clear as clearJournal } from './journal.js';

const IDLE_CHECK_MS = 15_000;
const TAB_TOPIC = 'khoa';
const FAIL_TOPIC = 'khoa-thu';

/** @param {number} ms */
export function formatWait(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 60) return `${sec} giây`;
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem ? `${min} phút ${rem} giây` : `${min} phút`;
}

export class AuthService {
  /** @type {(reason: AuthLockReason) => void} */ #onLock;
  /** @type {() => number} */ #now;
  /** @type {typeof verifyAndUnlock} */ #verify;
  /** @type {CryptoKey | null} */ #key = null;
  /** @type {ReturnType<typeof setInterval> | null} */ #timer = null;
  /** @type {AuthLockState} */ #memLock = { fails: 0, lockedUntil: 0 };
  #busy = false;
  #lastActive = 0;
  #signedIn = false;
  #sync = true;
  #username = '';
  idleMs = IDLE_LOCK_MS;

  /** @param {{ onLock?: (reason: AuthLockReason) => void, idleMs?: number, now?: () => number, verify?: typeof verifyAndUnlock, listen?: boolean }} [opts] */
  constructor({ onLock = () => {}, idleMs = IDLE_LOCK_MS, now = () => Date.now(), verify = verifyAndUnlock, listen = true } = {}) {
    this.#onLock = onLock;
    this.idleMs = idleMs;
    this.#now = now;
    this.#verify = verify;
    this.#sync = listen;
    this.#memLock = readLockState(this.#now());
    if (listen) {
      hear(TAB_TOPIC, body => {
        if (this.#signedIn) void this.signOut(body === 'wipe' ? 'wipe' : 'tab', false);
      });
      hear(FAIL_TOPIC, body => {
        const at = this.#now();
        this.#memLock = mergeLockState(this.#memLock, parseLockState(body, at), at);
      });
      onWake(() => this.#checkIdle());
    }
  }

  get signedIn() { return this.#signedIn; }
  get username() { return this.#username; }

  /** @param {number} at @returns {AuthLockState} */
  #effectiveLock(at) {
    this.#memLock = mergeLockState(readLockState(at), this.#memLock, at);
    return this.#memLock;
  }

  /** @param {number} at @returns {AuthLockState} */
  #applyFailure(at) {
    const next = recordFailure(this.#effectiveLock(at), at);
    this.#memLock = next;
    writeLockState(next);
    if (this.#sync) say(FAIL_TOPIC, next);
    return next;
  }

  remainingLockMs() {
    const now = this.#now();
    return remainingLockMs(this.#effectiveLock(now), now);
  }

  /** Ghi nhận thao tác tự động bất thường vào bộ đếm chống dò. @returns {AuthSignInResult} */
  recordStrike() {
    const now = this.#now();
    const lockedMs = remainingLockMs(this.#applyFailure(now), now);
    return {
      ok: false,
      ...(lockedMs > 0 ? { lockedMs } : {}),
      message: lockedMs > 0
        ? `Phát hiện thao tác tự động bất thường. Tạm khoá đăng nhập trong ${formatWait(lockedMs)}.`
        : 'Yêu cầu đăng nhập bị từ chối do thao tác tự động không hợp lệ.',
    };
  }

  touch() {
    if (this.#signedIn) this.#lastActive = this.#now();
  }

  /** @param {string} rawUser @param {string} rawPass @returns {Promise<AuthSignInResult>} */
  async signIn(rawUser, rawPass) {
    if (this.#busy) return { ok: false, message: 'Đang xác thực, vui lòng chờ giây lát.' };
    const now = this.#now();
    const lockState = this.#effectiveLock(now);
    const wait = remainingLockMs(lockState, now);
    if (wait > 0) {
      writeLockState(lockState); // khôi phục mốc khoá nếu localStorage bị xoá
      return { ok: false, lockedMs: wait, message: `Thử sai quá nhiều lần. Vui lòng chờ ${formatWait(wait)} rồi đăng nhập lại.` };
    }
    const user = normalizeUsername(rawUser);
    const pass = validatePassword(rawPass);
    if (!user || !pass) return { ok: false, message: 'Vui lòng nhập đầy đủ tên tài khoản và mật khẩu hợp lệ.' };
    if (!cryptoAvailable()) {
      return { ok: false, message: 'Trình duyệt cần kết nối an toàn HTTPS hoặc localhost để xác thực và mã hoá dữ liệu.' };
    }

    this.#busy = true;
    try {
      const res = await this.#verify(user, pass);
      if (!res.ok) {
        const at = this.#now();
        const lockedMs = remainingLockMs(this.#applyFailure(at), at);
        return {
          ok: false,
          ...(lockedMs > 0 ? { lockedMs } : {}),
          message: lockedMs > 0
            ? `Sai thông tin quá nhiều lần. Tạm khoá đăng nhập trong ${formatWait(lockedMs)}.`
            : 'Sai tên tài khoản hoặc mật khẩu.',
        };
      }
      this.#memLock = { fails: 0, lockedUntil: 0 };
      clearLockState();
      this.#key = res.key;
      await prefs.unlock(this.#key);
      this.#signedIn = true;
      this.#username = user;
      this.#lastActive = this.#now();
      this.#startIdleWatch();
      return { ok: true };
    } catch (e) {
      return { ok: false, message: e instanceof Error && e.message ? e.message : 'Không thể xác thực lúc này. Hãy thử lại.' };
    } finally {
      this.#busy = false;
    }
  }

  /** @param {AuthLockReason} [reason] @param {boolean} [broadcast] */
  async signOut(reason = 'manual', broadcast = true) {
    const was = this.#signedIn;
    this.#stopIdleWatch();
    this.#key = null;
    this.#signedIn = false;
    this.#username = '';
    this.#lastActive = 0;
    clearJournal();
    if (reason !== 'wipe') await prefs.flush();
    prefs.lock();
    if (broadcast && this.#sync) say(TAB_TOPIC, reason);
    if (was) this.#onLock(reason);
  }

  async wipeAll() {
    await this.signOut('wipe', true);
    await wipeLocalData();
  }

  #startIdleWatch() {
    this.#stopIdleWatch();
    if (this.idleMs > 0) this.#timer = setInterval(() => this.#checkIdle(), IDLE_CHECK_MS);
  }

  #stopIdleWatch() {
    if (this.#timer !== null) { clearInterval(this.#timer); this.#timer = null; }
  }

  #checkIdle() {
    if (this.#signedIn && this.idleMs > 0 && this.#now() - this.#lastActive >= this.idleMs) {
      void this.signOut('idle', false);
    }
  }
}
