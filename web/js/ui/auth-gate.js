// Cổng đăng nhập bắt buộc, chống tự động hoá/sửa lén DOM và bảng điều khiển bảo mật phiên.
import { DISPOSE, Scope } from '../core/scope.js';
import { formatWait } from '../service/auth.js';
import { $, attr, hide, put } from './dom.js';
import { bindPopover, closePopovers } from './popover.js';

const ACTIVITY_THROTTLE_MS = 5000;
const SCRUB_CANVASES = ['lv-chart', 'shot', 'loupe'];
const BOT_ERR = 'Yêu cầu đăng nhập bị từ chối do thao tác tự động không hợp lệ.';

export function scrubCanvases() {
  if (typeof HTMLCanvasElement !== 'function') return;
  for (const id of SCRUB_CANVASES) {
    const el = document.getElementById(id);
    if (el instanceof HTMLCanvasElement) {
      el.getContext('2d')?.clearRect(0, 0, el.width, el.height);
      el.width = 0;
      el.height = 0;
    }
  }
}

export class AuthGate {
  #scope = new Scope();
  /** @type {AuthServiceLike} */ #auth;
  /** @type {() => void} */ #onUnlock;
  /** @type {() => void} */ #onIntent;
  /** @type {Array<() => void>} */ #waiters = [];
  /** @type {ReturnType<typeof setInterval> | null} */ #tick = null;
  /** @type {PopoverApi | null} */ #pop = null;
  #busy = false;
  #intentFired = false;
  #countdownShown = false;
  #lastActivity = -Infinity;

  /** @param {AuthServiceLike} auth @param {{ onUnlock?: () => void, onIntent?: () => void }} [opts] */
  constructor(auth, { onUnlock = () => {}, onIntent = () => {} } = {}) {
    this.#auth = auth;
    this.#onUnlock = onUnlock;
    this.#onIntent = onIntent;

    const form = /** @type {HTMLFormElement} */ ($('auth-form'));
    const userIn = /** @type {HTMLInputElement} */ ($('auth-user'));
    const passIn = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const toggleBtn = /** @type {HTMLButtonElement} */ ($('auth-toggle'));

    const clearInvalid = () => {
      attr(userIn, 'aria-invalid', false);
      attr(passIn, 'aria-invalid', false);
    };
    this.#scope.on(userIn, 'input', clearInvalid);
    this.#scope.on(passIn, 'input', clearInvalid);

    form.onsubmit = e => {
      e.preventDefault();
      void this.#submit(e.isTrusted !== false);
    };
    this.#scope.add(() => { form.onsubmit = null; });
    toggleBtn.onclick = () => {
      const show = passIn.type === 'password';
      passIn.type = show ? 'text' : 'password';
      attr(toggleBtn, 'aria-pressed', show);
      attr(toggleBtn, 'aria-label', show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu');
      put(toggleBtn, show ? 'Ẩn' : 'Hiện');
      passIn.focus();
    };
    this.#scope.add(() => { toggleBtn.onclick = null; });
    const clearNotice = () => {
      if (!this.#busy && this.#auth.remainingLockMs() === 0) hide($('auth-err'), true);
    };
    userIn.oninput = clearNotice;
    passIn.oninput = clearNotice;
    this.#scope.add(() => { userIn.oninput = null; passIn.oninput = null; });
    this.#scope.add(() => this.#stopCountdown());

    this.#bindSecurityPopover();
    this.#bindActivity();
    this.#bindDomGuard();
    this.#bindPageHide();
    this.#syncLockCountdown();
    this.#showLocked('');

    // Chỉ gắn sau lần focus khởi tạo để tải trước đúng lúc người dùng thao tác.
    const signalIntent = () => {
      if (this.#intentFired || this.#auth.signedIn || this.#auth.remainingLockMs() > 0) return;
      this.#intentFired = true;
      this.#onIntent();
    };
    for (const ev of /** @type {const} */ (['input', 'focus'])) {
      this.#scope.on(userIn, ev, signalIntent);
      this.#scope.on(passIn, ev, signalIntent);
    }
  }

  destroy() {
    this.#stopCountdown();
    this.#scope.destroy();
    this.#pop = null;
  }

  [DISPOSE]() { this.destroy(); }

  /** @returns {Promise<void>} */
  waitUnlock() {
    if (this.#auth.signedIn) return Promise.resolve();
    return new Promise(resolve => { this.#waiters.push(() => resolve()); });
  }

  /** @param {AuthLockReason} reason */
  lock(reason) {
    closePopovers();
    scrubCanvases();
    document.getElementById('hits')?.replaceChildren();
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
    const secBtn = $('sec-btn');
    this.#pop = bindPopover(secBtn, $('sec-pop'), { align: 'start' });
    this.#scope.add(() => this.#pop?.destroy());
    const confirmBox = $('sec-wipe-confirm');
    const secLock = /** @type {HTMLButtonElement} */ ($('sec-lock'));
    const wipeBtn = /** @type {HTMLButtonElement} */ ($('sec-wipe'));
    const wipeYes = /** @type {HTMLButtonElement} */ ($('sec-wipe-yes'));
    const wipeNo = /** @type {HTMLButtonElement} */ ($('sec-wipe-no'));
    const reset = () => { hide(confirmBox, true); hide(wipeBtn, false); };

    this.#scope.on(secBtn, 'click', reset);
    secLock.onclick = () => { reset(); void this.#auth.signOut('manual', true); };
    wipeBtn.onclick = () => { hide(wipeBtn, true); hide(confirmBox, false); wipeNo.focus(); };
    wipeNo.onclick = () => { reset(); wipeBtn.focus(); };
    wipeYes.onclick = async () => {
      wipeYes.disabled = true;
      try { await this.#auth.wipeAll(); } finally { wipeYes.disabled = false; reset(); }
    };
    this.#scope.add(() => { secLock.onclick = wipeBtn.onclick = wipeNo.onclick = wipeYes.onclick = null; });
  }

  #bindActivity() {
    const bump = () => {
      if (!this.#auth.signedIn) return;
      const now = performance.now();
      if (now - this.#lastActivity < ACTIVITY_THROTTLE_MS) return;
      this.#lastActivity = now;
      this.#auth.touch();
    };
    for (const ev of /** @type {const} */ (['pointerdown', 'keydown', 'wheel', 'touchstart'])) {
      this.#scope.on(document, ev, bump, { passive: true });
    }
  }

  #bindDomGuard() {
    if (typeof MutationObserver !== 'function') return;
    const gate = $('auth-gate');
    const main = $('view-match');
    const gateClass = gate.className ?? '';
    const mainClass = main.className ?? '';
    const obs = this.#scope.observe(new MutationObserver(records => {
      if (this.#auth.signedIn) return;
      if (!main.hidden) hide(main, true);
      if (!main.inert) main.inert = true;
      if (gate.isConnected === false && document.body) document.body.append(gate);
      if (gate.hidden) hide(gate, false);
      if (main.getAttribute('style')) main.removeAttribute('style');
      if (gate.getAttribute('style')) gate.removeAttribute('style');
      if (main.className !== mainClass) main.className = mainClass;
      if (gate.className !== gateClass) gate.className = gateClass;
      for (const rec of records ?? []) {
        if (rec.type !== 'childList') continue;
        for (const node of rec.addedNodes ?? []) {
          const el = /** @type {{ tagName?: unknown, remove?: () => void } | null} */ (/** @type {unknown} */ (node));
          if (typeof el?.tagName === 'string' && /^(?:STYLE|LINK)$/i.test(el.tagName)) {
            el.remove?.();
          }
        }
      }
    }));
    const attrOpts = { attributes: true, attributeFilter: ['hidden', 'style', 'class', 'inert'] };
    const childOpts = { childList: true };
    try {
      obs.observe(gate, attrOpts);
      obs.observe(main, attrOpts);
      if (document.head) obs.observe(document.head, childOpts);
      if (document.body) obs.observe(document.body, childOpts);
      if (document.documentElement) obs.observe(document.documentElement, childOpts);
    } catch { /* DOM kiểm thử tối giản */ }
  }

  #bindPageHide() {
    if (typeof document !== 'undefined') {
      // Trên di động, xả sớm các lượt crypto.subtle.encrypt khi tab chuyển ẩn để tránh bị ngắt lúc pagehide.
      this.#scope.on(document, 'visibilitychange', () => {
        if ((document.hidden || document.visibilityState === 'hidden') && this.#auth.signedIn) void this.#auth.flushPrefs?.();
      });
    }
    this.#scope.on(globalThis, 'pagehide', () => {
      if (!this.#auth.signedIn) return;
      void this.#auth.flushPrefs?.();
      scrubCanvases();
      void this.#auth.signOut('manual', false);
    });
  }

  /** @param {string} msg */
  #showLocked(msg) {
    this.#lastActivity = -Infinity;
    const passIn = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const toggleBtn = /** @type {HTMLButtonElement} */ ($('auth-toggle'));
    passIn.value = '';
    passIn.type = 'password';
    attr(toggleBtn, 'aria-pressed', false);
    attr(toggleBtn, 'aria-label', 'Hiện mật khẩu');
    put(toggleBtn, 'Hiện');
    hide($('view-match'), true);
    $('view-match').inert = true;
    hide($('auth-gate'), false);
    hide($('auth-msg'), !msg);
    if (msg) put($('auth-msg'), msg);
    this.#syncLockCountdown();
    this.#pop?.close(false);
    /** @type {HTMLInputElement} */ ($('auth-user')).focus();
  }

  /** @param {string} [warning] */
  #showUnlocked(warning) {
    this.#lastActivity = -Infinity;
    this.#stopCountdown();
    this.#countdownShown = false;
    const userIn = /** @type {HTMLInputElement} */ ($('auth-user'));
    const passIn = /** @type {HTMLInputElement} */ ($('auth-pass'));
    passIn.value = '';
    passIn.type = 'password';
    attr(userIn, 'aria-invalid', false);
    attr(passIn, 'aria-invalid', false);
    hide($('auth-err'), true);
    hide($('auth-msg'), true);
    hide($('auth-gate'), true);
    hide($('view-match'), false);
    $('view-match').inert = false;
    put($('sec-user'), this.#auth.username);
    this.#onUnlock();
    if (warning) {
      const box = document.getElementById('error');
      if (box) { put(box, warning); hide(box, false); }
    }
    for (const resolve of this.#waiters.splice(0)) resolve();
  }

  /** @param {boolean} trusted */
  async #submit(trusted) {
    if (this.#busy) return;
    const userIn = /** @type {HTMLInputElement} */ ($('auth-user'));
    const passIn = /** @type {HTMLInputElement} */ ($('auth-pass'));
    const trapIn = /** @type {HTMLInputElement | null} */ (document.getElementById('auth-trap'));
    const btn = /** @type {HTMLButtonElement} */ ($('auth-submit'));
    const errBox = $('auth-err');

    if (!trusted || Boolean(trapIn && trapIn.value.trim().length > 0)) {
      if (trapIn) trapIn.value = '';
      passIn.value = '';
      const res = this.#auth.recordStrike?.() ?? { ok: false, message: BOT_ERR };
      put(errBox, res.message ?? BOT_ERR);
      hide(errBox, false);
      if (res.lockedMs && res.lockedMs > 0) this.#syncLockCountdown();
      return;
    }

    this.#busy = true;
    btn.disabled = true;
    put(btn, 'Đang xác thực…');
    this.#countdownShown = false;
    hide(errBox, true);
    hide($('auth-msg'), true);
    try {
      const res = await this.#auth.signIn(userIn.value, passIn.value);
      if (res.ok) { this.#showUnlocked(res.warning); return; }
      passIn.value = '';
      attr(userIn, 'aria-invalid', true);
      attr(passIn, 'aria-invalid', true);
      put(errBox, res.message ?? 'Sai tên tài khoản hoặc mật khẩu.');
      hide(errBox, false);
      if (res.lockedMs && res.lockedMs > 0) this.#syncLockCountdown();
      else passIn.focus();
    } finally {
      this.#busy = false;
      put(btn, 'Đăng nhập');
      btn.disabled = this.#auth.remainingLockMs() > 0;
    }
  }

  #syncLockCountdown() {
    const btn = /** @type {HTMLButtonElement} */ ($('auth-submit'));
    const errBox = $('auth-err');
    const update = () => {
      const wait = this.#auth.remainingLockMs();
      if (wait <= 0) {
        this.#stopCountdown();
        if (this.#countdownShown) { this.#countdownShown = false; put(errBox, ''); hide(errBox, true); }
        if (!this.#busy) btn.disabled = false;
        return;
      }
      this.#countdownShown = true;
      btn.disabled = true;
      put(errBox, `Tạm khoá do nhập sai nhiều lần. Thử lại sau ${formatWait(wait)}.`);
      hide(errBox, false);
    };
    update();
    if (this.#auth.remainingLockMs() > 0 && this.#tick === null) this.#tick = setInterval(update, 1000);
  }

  #stopCountdown() {
    if (this.#tick !== null) { clearInterval(this.#tick); this.#tick = null; }
  }
}
