// Điều phối phiên đăng nhập, chống dò mật khẩu, tự khoá khi không thao tác và đồng bộ khoá giữa các tab.
import {
  IDLE_LOCK_MS,
  normalizeUsername,
  recordFailure,
  remainingLockMs,
  validatePassword,
} from '../core/auth.js';
import { onWake } from '../io/page.js';
import * as prefs from '../io/prefs.js';
import { hear, say } from '../io/tabs.js';
import {
  clearLockState,
  cryptoAvailable,
  readLockState,
  verifyAndUnlock,
  wipeLocalData,
  writeLockState,
} from '../io/vault.js';
import { clear as clearJournal } from './journal.js';

const IDLE_CHECK_MS = 15_000;
const TAB_TOPIC = 'khoa';

/** Định dạng thời gian chờ khoá bằng tiếng Việt gọn gàng.
 * @param {number} ms */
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

    if (listen) {
      hear(TAB_TOPIC, body => {
        if (!this.#signedIn) return;
        const reason = body === 'wipe' ? 'wipe' : 'tab';
        void this.signOut(reason, false);
      });
      onWake(() => this.#checkIdle());
    }
  }

  get signedIn() { return this.#signedIn; }
  get username() { return this.#username; }

  /** Số mili-giây còn bị tạm khoá do nhập sai liên tiếp. */
  remainingLockMs() {
    return remainingLockMs(readLockState(this.#now()), this.#now());
  }

  /** Đánh dấu người dùng vừa thao tác để gia hạn thời gian tự khoá. */
  touch() {
    if (this.#signedIn) this.#lastActive = this.#now();
  }

  /** Xác thực tài khoản và mở khoá kho dữ liệu mã hoá AES-256-GCM trong bộ nhớ phiên.
   * @param {string} rawUser @param {string} rawPass @returns {Promise<AuthSignInResult>} */
  async signIn(rawUser, rawPass) {
    if (this.#busy) {
      return { ok: false, message: 'Đang xác thực, vui lòng chờ giây lát.' };
    }
    const now = this.#now();
    const lockState = readLockState(now);
    const wait = remainingLockMs(lockState, now);
    if (wait > 0) {
      return {
        ok: false,
        lockedMs: wait,
        message: `Thử sai quá nhiều lần. Vui lòng chờ ${formatWait(wait)} rồi đăng nhập lại.`,
      };
    }

    const user = normalizeUsername(rawUser);
    const pass = validatePassword(rawPass);
    if (!user || !pass) {
      return { ok: false, message: 'Vui lòng nhập đầy đủ tên tài khoản và mật khẩu hợp lệ.' };
    }
    if (!cryptoAvailable()) {
      return { ok: false, message: 'Trình duyệt cần kết nối an toàn HTTPS hoặc localhost để xác thực và mã hoá dữ liệu.' };
    }

    this.#busy = true;
    try {
      const res = await this.#verify(user, pass);
      if (!res.ok) {
        const next = recordFailure(readLockState(this.#now()), this.#now());
        writeLockState(next);
        const lockedMs = remainingLockMs(next, this.#now());
        return {
          ok: false,
          ...(lockedMs > 0 ? { lockedMs } : {}),
          message: lockedMs > 0
            ? `Sai thông tin quá nhiều lần. Tạm khoá đăng nhập trong ${formatWait(lockedMs)}.`
            : 'Sai tên tài khoản hoặc mật khẩu.',
        };
      }

      clearLockState();
      this.#key = res.key;
      await prefs.unlock(this.#key);
      this.#signedIn = true;
      this.#username = user;
      this.#lastActive = this.#now();
      this.#startIdleWatch();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        message: e instanceof Error && e.message ? e.message : 'Không thể xác thực lúc này. Hãy thử lại.',
      };
    } finally {
      this.#busy = false;
    }
  }

  /** Đăng xuất, huỷ khoá phiên trong bộ nhớ, xoá bộ đệm giải mã và thông báo các tab khác.
   * @param {AuthLockReason} [reason] @param {boolean} [broadcast] */
  async signOut(reason = 'manual', broadcast = true) {
    const wasSignedIn = this.#signedIn;
    this.#stopIdleWatch();
    this.#key = null;
    this.#signedIn = false;
    this.#username = '';
    this.#lastActive = 0;
    clearJournal();
    if (reason !== 'wipe') await prefs.flush();
    prefs.lock();
    if (broadcast && this.#sync) say(TAB_TOPIC, reason);
    if (wasSignedIn) this.#onLock(reason);
  }

  /** Xoá sạch toàn bộ dữ liệu người dùng lưu cục bộ (tùy chọn mã hoá, nến nối, khối nến) rồi khoá phiên. */
  async wipeAll() {
    await this.signOut('wipe', true);
    await wipeLocalData();
  }

  #startIdleWatch() {
    this.#stopIdleWatch();
    if (this.idleMs <= 0) return;
    this.#timer = setInterval(() => this.#checkIdle(), IDLE_CHECK_MS);
  }

  #stopIdleWatch() {
    if (this.#timer !== null) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
  }

  #checkIdle() {
    if (!this.#signedIn || this.idleMs <= 0) return;
    if (this.#now() - this.#lastActive >= this.idleMs) {
      void this.signOut('idle', false);
    }
  }
}
