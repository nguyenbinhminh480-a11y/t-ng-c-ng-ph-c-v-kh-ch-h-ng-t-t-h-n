// Màn hình đăng nhập bắt buộc và bảng điều khiển bảo mật phiên (khoá, đăng xuất, xoá dữ liệu máy).
import { formatWait } from '../service/auth.js';
import { $, attr, hide, put } from './dom.js';
import { bindPopover, closePopovers } from './popover.js';

const ACTIVITY_THROTTLE_MS = 5000;
const SCRUB_CANVASES = ['lv-chart', 'shot', 'loupe'];

/** Xoá sạch điểm ảnh còn sót trong canvas để ảnh chart hoặc biểu đồ không lưu lại trong bộ nhớ sau khi khoá. */
export function scrubCanvases() {
  if (typeof HTMLCanvasElement !== 'function') return;
  for (const id of SCRUB_CANVASES) {
    const el = document.getElementById(id);
    if (el instanceof HTMLCanvasElement) {
      const ctx = el.getContext('2d');
      ctx?.clearRect(0, 0, el.width, el.height);
      el.width = 0;
      el.height = 0;
    }
  }
}

export class AuthGate {
  /** @type {AuthServiceLike} */ #auth;
  /** @type {() => void} */ #onUnlock;
  /** @type {Array<() => void>} */ #waiters = [];
  /** @type {ReturnType<typeof setInterval> | null} */ #tick = null;
  /** @type {PopoverApi | null} */ #pop = null;
  #busy = false;
  #lastActivity = 0;

  /** @param {AuthServiceLike} auth @param {{ onUnlock?: () => void }} [opts] */
  constructor(auth, { onUnlock = () => {} } = {}) {
    this.#auth = auth;
    this.#onUnlock = onUnlock;

    const form = /** @type {HTMLFormElement} */ ($('auth-form'));
    const userInput = /** @type {HTMLInputElement} */ ($('auth-user'));
    const passInput = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const toggleBtn = /** @type {HTMLButtonElement} */ ($('auth-toggle'));

    form.onsubmit = e => {
      e.preventDefault();
      void this.#submit();
    };

    toggleBtn.onclick = () => {
      const show = passInput.type === 'password';
      passInput.type = show ? 'text' : 'password';
      attr(toggleBtn, 'aria-pressed', show);
      attr(toggleBtn, 'aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      put(toggleBtn, show ? 'Ẩn' : 'Hiện');
      passInput.focus();
    };

    const clearNotice = () => {
      if (!this.#busy && this.#auth.remainingLockMs() === 0) {
        hide($('auth-err'), true);
      }
    };
    userInput.oninput = clearNotice;
    passInput.oninput = clearNotice;

    this.#bindSecurityPopover();
    this.#bindActivity();
    this.#syncLockCountdown();
    this.#showLocked('');
  }

  /** Đợi tới khi người dùng đăng nhập thành công.
   * @returns {Promise<void>} */
  waitUnlock() {
    if (this.#auth.signedIn) return Promise.resolve();
    return new Promise(resolve => {
      this.#waiters.push(() => resolve());
    });
  }

  /** Khoá giao diện ngay lập tức, xoá dữ liệu nhạy cảm trên màn hình và hiện lại cổng đăng nhập.
   * @param {AuthLockReason} reason */
  lock(reason) {
    closePopovers();
    scrubCanvases();
    const hits = document.getElementById('hits');
    if (hits) hits.replaceChildren();
    const signs = document.getElementById('signs');
    if (signs) signs.hidden = true;
    const err = document.getElementById('error');
    if (err) err.hidden = true;

    const notice = reason === 'idle'
      ? `Phiên đã tự khoá sau ${Math.round(this.#auth.idleMs / 60_000)} phút không thao tác.`
      : reason === 'tab'
        ? 'Phiên đã được khoá từ một tab khác.'
        : reason === 'wipe'
          ? 'Đã xoá toàn bộ dữ liệu cục bộ trên máy này và khoá phiên.'
          : 'Đã đăng xuất và khoá dữ liệu phiên.';
    this.#showLocked(notice);
  }

  #bindSecurityPopover() {
    this.#pop = bindPopover($('sec-btn'), $('sec-pop'), { align: 'start' });
    const confirmBox = $('sec-wipe-confirm');
    const wipeBtn = /** @type {HTMLButtonElement} */ ($('sec-wipe'));
    const wipeYes = /** @type {HTMLButtonElement} */ ($('sec-wipe-yes'));
    const wipeNo = /** @type {HTMLButtonElement} */ ($('sec-wipe-no'));
    const lockBtn = /** @type {HTMLButtonElement} */ ($('sec-lock'));

    const resetConfirm = () => {
      hide(confirmBox, true);
      hide(wipeBtn, false);
    };

    $('sec-btn').addEventListener('click', resetConfirm);
    lockBtn.onclick = () => {
      resetConfirm();
      void this.#auth.signOut('manual', true);
    };
    wipeBtn.onclick = () => {
      hide(wipeBtn, true);
      hide(confirmBox, false);
      wipeNo.focus();
    };
    wipeNo.onclick = () => {
      resetConfirm();
      wipeBtn.focus();
    };
    wipeYes.onclick = async () => {
      wipeYes.disabled = true;
      try {
        await this.#auth.wipeAll();
      } finally {
        wipeYes.disabled = false;
        resetConfirm();
      }
    };
  }

  #bindActivity() {
    const bump = () => {
      if (!this.#auth.signedIn) return;
      const now = Date.now();
      if (now - this.#lastActivity < ACTIVITY_THROTTLE_MS) return;
      this.#lastActivity = now;
      this.#auth.touch();
    };
    for (const type of /** @type {const} */ (['pointerdown', 'keydown', 'wheel', 'touchstart'])) {
      document.addEventListener(type, bump, { passive: true });
    }
  }

  /** @param {string} msg */
  #showLocked(msg) {
    const passInput = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const toggleBtn = /** @type {HTMLButtonElement} */ ($('auth-toggle'));
    passInput.value = '';
    passInput.type = 'password';
    attr(toggleBtn, 'aria-pressed', false);
    attr(toggleBtn, 'aria-label', 'Hiện mật khẩu');
    put(toggleBtn, 'Hiện');

    hide($('view-match'), true);
    hide($('auth-gate'), false);
    hide($('auth-msg'), !msg);
    if (msg) put($('auth-msg'), msg);
    this.#syncLockCountdown();
    this.#pop?.close(false);
    const userInput = /** @type {HTMLInputElement} */ ($('auth-user'));
    userInput.focus();
  }

  #showUnlocked() {
    this.#stopCountdown();
    const passInput = /** @type {HTMLInputElement} */ ($('auth-pass'));
    passInput.value = '';
    passInput.type = 'password';
    hide($('auth-err'), true);
    hide($('auth-msg'), true);
    hide($('auth-gate'), true);
    hide($('view-match'), false);
    put($('sec-user'), this.#auth.username);
    this.#onUnlock();
    const waiting = this.#waiters.splice(0);
    for (const resolve of waiting) resolve();
  }

  async #submit() {
    if (this.#busy) return;
    const userInput = /** @type {HTMLInputElement} */ ($('auth-user'));
    const passInput = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const submitBtn = /** @type {HTMLButtonElement} */ ($('auth-submit'));
    const errBox = $('auth-err');

    this.#busy = true;
    submitBtn.disabled = true;
    put(submitBtn, 'Đang xác thực…');
    hide(errBox, true);
    hide($('auth-msg'), true);

    try {
      const res = await this.#auth.signIn(userInput.value, passInput.value);
      if (res.ok) {
        this.#showUnlocked();
        return;
      }
      passInput.value = '';
      put(errBox, res.message ?? 'Sai tên tài khoản hoặc mật khẩu.');
      hide(errBox, false);
      if (res.lockedMs && res.lockedMs > 0) {
        this.#syncLockCountdown();
      } else {
        passInput.focus();
      }
    } finally {
      this.#busy = false;
      put(submitBtn, 'Đăng nhập');
      submitBtn.disabled = this.#auth.remainingLockMs() > 0;
    }
  }

  #syncLockCountdown() {
    const submitBtn = /** @type {HTMLButtonElement} */ ($('auth-submit'));
    const errBox = $('auth-err');
    const update = () => {
      const wait = this.#auth.remainingLockMs();
      if (wait <= 0) {
        this.#stopCountdown();
        if (!this.#busy) submitBtn.disabled = false;
        return;
      }
      submitBtn.disabled = true;
      put(errBox, `Tạm khoá do nhập sai nhiều lần. Thử lại sau ${formatWait(wait)}.`);
      hide(errBox, false);
    };
    update();
    if (this.#auth.remainingLockMs() > 0 && this.#tick === null) {
      this.#tick = setInterval(update, 1000);
    }
  }

  #stopCountdown() {
    if (this.#tick !== null) {
      clearInterval(this.#tick);
      this.#tick = null;
    }
  }
}
