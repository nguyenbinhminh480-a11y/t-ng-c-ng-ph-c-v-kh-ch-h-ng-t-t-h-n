// Điều phối phiên đăng nhập, chống dò đơn điệu, tự khoá và đồng bộ khoá đa tab.
import {
  IDLE_LOCK_MS, mergeLockState, normalizeUsername, parseLockState,
  recordFailure, remainingLockMs, validatePassword,
} from '../core/auth.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { onWake } from '../io/page.js';
import * as prefs from '../io/prefs.js';
import { hear, say } from '../io/tabs.js';
import {
  clearLockState, cryptoAvailable, readLockState,
  verifyAndUnlock, wipeLocalData, writeLockState,
} from '../io/vault.js';
import { clear as clearJournal, note } from './journal.js';

const IDLE_CHECK_MS = 15_000, TAB_TOPIC = 'khoa', FAIL_TOPIC = 'khoa-thu', ACTIVE_TOPIC = 'khoa-hoat-dong';
const ACTIVE_SYNC_THROTTLE_MS = 5000;
const CANCEL_RES = Object.freeze({ ok: false, message: 'Phiên đăng nhập đã bị huỷ. Vui lòng thử lại.' });

/** @param {number} ms */
export function formatWait(ms) {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  if (sec < 60) return `${sec} giây`;
  const min = Math.floor(sec / 60), rem = sec % 60;
  return rem ? `${min} phút ${rem} giây` : `${min} phút`;
}

export class AuthService {
  #scope = new Scope();
  /** @type {(reason: AuthLockReason) => void} */ #onLock;
  /** @type {() => number} */ #now;
  /** @type {() => number} */ #mono;
  /** @type {typeof verifyAndUnlock} */ #verify;
  /** @type {ReturnType<typeof setInterval> | null} */ #timer = null;
  /** @type {AuthLockState} */ #memLock = { fails: 0, lockedUntil: 0 };
  #busy = false;
  #wiping = false;
  #session = 0;
  #lastActive = 0;
  #lastActiveMono = 0;
  #lastActivityBroadcast = -Infinity;
  #signedIn = false;
  #sync = true;
  #username = '';
  idleMs = IDLE_LOCK_MS;

  /** @param {{ onLock?: (reason: AuthLockReason) => void, idleMs?: number, now?: () => number, mono?: () => number, verify?: typeof verifyAndUnlock, listen?: boolean }} [opts] */
  constructor({ onLock = () => {}, idleMs = IDLE_LOCK_MS, now, mono, verify = verifyAndUnlock, listen = true } = {}) {
    const wall = now ?? (() => Date.now());
    this.#onLock = onLock; this.idleMs = idleMs; this.#now = wall;
    this.#mono = mono ?? (now ? wall : () => performance.now());
    this.#verify = verify; this.#sync = listen;
    this.#memLock = readLockState(this.#now());
    this.#scope.add(() => this.#stopIdleWatch());
    if (listen) {
      this.#scope.add(hear(TAB_TOPIC, body => {
        if (body === 'wipe') void this.signOut('wipe', false);
        else if (this.#signedIn || this.#busy) void this.signOut('tab', false);
      }));
      this.#scope.add(hear(FAIL_TOPIC, body => { const at = this.#now(); this.#memLock = mergeLockState(this.#memLock, parseLockState(body, at), at); }));
      this.#scope.add(hear(ACTIVE_TOPIC, body => {
        this.#checkIdle();
        if (!this.#signedIn || typeof body !== 'number' || !Number.isFinite(body)) return;
        const at = this.#now(), monoAt = this.#mono();
        if (body > this.#lastActive && body <= at + IDLE_CHECK_MS) {
          this.#lastActive = Math.min(body, at);
          this.#lastActiveMono = monoAt;
        }
      }));
      this.#scope.add(onWake(() => this.#checkIdle(), this.#scope.signal));
    }
  }

  destroy() {
    this.#stopIdleWatch();
    this.#scope.destroy();
  }

  [DISPOSE]() { this.destroy(); }

  get signedIn() { return this.#signedIn; }
  get username() { return this.#username; }

  /** @param {number} at @returns {AuthLockState} */
  #effectiveLock(at) { return (this.#memLock = mergeLockState(readLockState(at), this.#memLock, at)); }

  /** @param {number} at @returns {AuthLockState} */
  #applyFailure(at) {
    const next = (this.#memLock = recordFailure(this.#effectiveLock(at), at));
    writeLockState(next);
    if (this.#sync) say(FAIL_TOPIC, next);
    return next;
  }

  remainingLockMs() { const now = this.#now(); return remainingLockMs(this.#effectiveLock(now), now); }

  /** Ghi nhận thao tác tự động bất thường vào bộ đếm chống dò. @returns {AuthSignInResult} */
  recordStrike() {
    const now = this.#now(), lockedMs = remainingLockMs(this.#applyFailure(now), now);
    return {
      ok: false, ...(lockedMs > 0 ? { lockedMs } : {}),
      message: lockedMs > 0 ? `Phát hiện thao tác tự động bất thường. Tạm khoá đăng nhập trong ${formatWait(lockedMs)}.` : 'Yêu cầu đăng nhập bị từ chối do thao tác tự động không hợp lệ.',
    };
  }

  touch() {
    this.#checkIdle();
    if (!this.#signedIn) return;
    const at = this.#now(), monoAt = this.#mono();
    this.#lastActive = at;
    this.#lastActiveMono = monoAt;
    if (this.#sync && monoAt - this.#lastActivityBroadcast >= ACTIVE_SYNC_THROTTLE_MS) {
      this.#lastActivityBroadcast = monoAt;
      say(ACTIVE_TOPIC, at);
    }
  }

  /** @param {string} rawUser @param {string} rawPass @returns {Promise<AuthSignInResult>} */
  async signIn(rawUser, rawPass) {
    if (this.#wiping) return { ok: false, message: 'Đang xoá dữ liệu máy, vui lòng chờ giây lát.' };
    if (this.#busy) return { ok: false, message: 'Đang xác thực, vui lòng chờ giây lát.' };
    const now = this.#now(), lockState = this.#effectiveLock(now), wait = remainingLockMs(lockState, now);
    if (wait > 0) {
      writeLockState(lockState); // khôi phục mốc khoá nếu localStorage bị xoá
      return { ok: false, lockedMs: wait, message: `Thử sai quá nhiều lần. Vui lòng chờ ${formatWait(wait)} rồi đăng nhập lại.` };
    }
    const user = normalizeUsername(rawUser), pass = validatePassword(rawPass);
    if (!user || !pass) return { ok: false, message: 'Vui lòng nhập đầy đủ tên tài khoản và mật khẩu hợp lệ.' };
    if (!cryptoAvailable()) return { ok: false, message: 'Trình duyệt cần kết nối an toàn HTTPS hoặc localhost để xác thực và mã hoá dữ liệu.' };

    const seq = ++this.#session;
    this.#busy = true;
    try {
      const res = await this.#verify(user, pass);
      if (seq !== this.#session) return CANCEL_RES;
      if (!res.ok) {
        const at = this.#now(), lockedMs = remainingLockMs(this.#applyFailure(at), at);
        return {
          ok: false, ...(lockedMs > 0 ? { lockedMs } : {}),
          message: lockedMs > 0 ? `Sai thông tin quá nhiều lần. Tạm khoá đăng nhập trong ${formatWait(lockedMs)}.` : 'Sai tên tài khoản hoặc mật khẩu.',
        };
      }
      const unlocked = await prefs.unlock(res.key, {
        onCorrupt: (_k, full) => {
          note(`Bản mã tùy chọn ${full} không giải mã được, đã giữ nguyên và dùng giá trị mặc định.`, { bad: true });
        },
      });
      if (seq !== this.#session) { void prefs.seal(); return CANCEL_RES; }
      this.#memLock = { fails: 0, lockedUntil: 0 };
      clearLockState();
      this.#signedIn = true; this.#username = user; this.#lastActive = this.#now(); this.#lastActiveMono = this.#mono();
      this.#lastActivityBroadcast = -Infinity;
      this.#startIdleWatch();
      const warning = unlocked.corrupt.length > 0
        ? `Không giải mã được tùy chọn đã lưu (${unlocked.corrupt.join(', ')}), đang dùng mặc định.`
        : undefined;
      return warning ? { ok: true, warning } : { ok: true };
    } catch (e) {
      if (!this.#signedIn && seq === this.#session) void prefs.seal();
      return { ok: false, message: e instanceof Error && e.message ? e.message : 'Không thể xác thực lúc này. Hãy thử lại.' };
    } finally { this.#busy = false; }
  }

  /** Xả sớm mọi lượt ghi tùy chọn mã hoá đang chờ trước khi tab chuyển ẩn hoặc đóng. */
  async flushPrefs() {
    if (this.#signedIn) await prefs.flush();
  }

  /** @param {AuthLockReason} [reason] @param {boolean} [broadcast] */
  async signOut(reason = 'manual', broadcast = true) {
    ++this.#session;
    const was = this.#signedIn;
    this.#stopIdleWatch();
    this.#signedIn = false; this.#username = ''; this.#lastActive = 0; this.#lastActiveMono = 0;
    clearJournal();
    /** @type {Promise<void> | null} */
    let drained = null;
    if (reason === 'wipe') prefs.lock();
    else drained = prefs.seal();
    if (broadcast && this.#sync) say(TAB_TOPIC, reason);
    if (was || reason === 'wipe') this.#onLock(reason);
    if (drained) await drained;
  }

  async wipeAll() {
    if (this.#wiping) return;
    this.#wiping = true;
    try { await this.signOut('wipe', true); await wipeLocalData(); }
    finally { this.#wiping = false; }
  }

  #startIdleWatch() {
    this.#stopIdleWatch();
    if (this.idleMs > 0) this.#timer = setInterval(() => this.#checkIdle(), IDLE_CHECK_MS);
  }

  #stopIdleWatch() {
    if (this.#timer !== null) { clearInterval(this.#timer); this.#timer = null; }
  }

  #checkIdle() {
    if (!this.#signedIn || this.idleMs <= 0) return;
    const at = this.#now(), monoAt = this.#mono();
    // Đồng hồ hệ thống lùi ngược không được phép kéo dài hạn tự khoá phiên.
    if (at < this.#lastActive) this.#lastActive = at;
    if (monoAt < this.#lastActiveMono) this.#lastActiveMono = monoAt;
    if (Math.max(at - this.#lastActive, monoAt - this.#lastActiveMono) >= this.idleMs) {
      void this.signOut('idle', false);
    }
  }
}
