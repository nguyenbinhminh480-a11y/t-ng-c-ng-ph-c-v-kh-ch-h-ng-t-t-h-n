// Bảng nổi lớp trên cùng, bộ chọn 1 ô và tóm tắt cấu hình.
import { TF_NAME, TF_GROUPS, chips, groupedChips } from './format.js';

const GROUP_LIST = TF_GROUPS.map(([l, ks]) => [l, ks.map(k => [k, k, TF_NAME[k]])]);

export function placePopover(anchor, panel, vw, vh, { align = 'start', gap = 6, pad = 8 } = {}) {
  const w = Math.min(panel.width, Math.max(0, vw - 2 * pad));
  const left = Math.round(Math.max(pad, Math.min(vw - pad - w, align === 'end' ? anchor.right - w : anchor.left)));
  const below = Math.max(0, vh - anchor.bottom - gap - pad), above = Math.max(0, anchor.top - gap - pad);
  const flip = panel.height > below && above > below, maxHeight = Math.max(120, Math.floor(flip ? above : below));
  const h = Math.min(panel.height, maxHeight), top = Math.round(Math.max(pad, Math.min(vh - pad - h, flip ? anchor.top - gap - h : anchor.bottom + gap)));
  return { top, left, maxHeight, placement: flip ? 'top' : 'bottom' };
}

export function summarizeScope(assets, allAssets, tfs, sets) {
  if (!assets.length || !tfs.length) return 'Chưa chọn phạm vi';
  const a = assets.length === allAssets.length ? `${allAssets.length} đồng` : assets.length <= 2 ? assets.join(', ') : `${assets.length}/${allAssets.length} đồng`;
  const hit = sets.find(([, list]) => list.length === tfs.length && list.every(t => tfs.includes(t)));
  return `${a} · ${hit ? (hit[2] ?? hit[0]) : tfs.length === 1 ? tfs[0] : `${tfs.length} khung`}`;
}

export function summarizeSpan(a, b, n) {
  if (!n) return '';
  const k = b - a + 1;
  return a === 0 && b === n - 1 ? `${n} nến` : b === n - 1 ? `${k}/${n} cuối` : `${k} nến (#${a + 1}–${b + 1})`;
}

// Gộp mẫu đang so + xem tiếp + phạm vi tìm.
export function summarizeConfig(sampleText, scopeText, ahead = 0) {
  const lead = sampleText && ahead > 0 ? sampleText.replace(/ nến$/, `→${ahead} nến`) : sampleText;
  const tail = ahead > 0 && (!sampleText || lead === sampleText) ? `+${ahead}n` : '';
  return [lead, tail, scopeText].filter(Boolean).join(' · ') || 'Cấu hình tìm';
}

const active = new Set();
let wired = false;
function wireGlobals() {
  if (wired) return;
  wired = true;
  document.addEventListener('pointerdown', e => {
    for (const p of active) if (!p.panel.contains(e.target) && !p.trigger.contains(e.target)) p.close(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !active.size) return;
    const last = [...active].at(-1);
    e.preventDefault(); e.stopPropagation(); last.close(true);
  }, true);
  const repos = () => { for (const p of active) p.place(); };
  addEventListener('resize', repos, { passive: true });
  addEventListener('scroll', repos, { passive: true, capture: true });
}

export function closePopovers(except = null) { for (const p of active) if (p !== except) p.close(false); }

export function bindPopover(trigger, panel, { align = 'start', onOpen, onClose } = {}) {
  wireGlobals();
  const hasNative = typeof panel.showPopover === 'function';
  if (hasNative) panel.setAttribute('popover', 'manual'); else panel.hidden = true;
  trigger.setAttribute('aria-expanded', 'false'); trigger.setAttribute('aria-haspopup', 'dialog');
  const api = {
    trigger, panel, openNow: false,
    place() {
      if (!api.openNow) return;
      panel.style.maxWidth = `${Math.max(200, innerWidth - 16)}px`;
      const pos = placePopover(trigger.getBoundingClientRect(), panel.getBoundingClientRect(), innerWidth, innerHeight, { align });
      panel.style.top = `${pos.top}px`; panel.style.left = `${pos.left}px`;
      panel.style.maxHeight = `${pos.maxHeight}px`; panel.dataset.placement = pos.placement;
    },
    open() {
      if (api.openNow) return;
      closePopovers(api); api.openNow = true; active.add(api);
      trigger.setAttribute('aria-expanded', 'true');
      panel.style.visibility = 'hidden';
      if (hasNative) panel.showPopover(); else panel.hidden = false;
      panel.classList.add('is-open'); api.place();
      panel.style.visibility = '';
      onOpen?.();
    },
    close(refocus = false) {
      if (!api.openNow) return;
      api.openNow = false; active.delete(api);
      trigger.setAttribute('aria-expanded', 'false'); panel.classList.remove('is-open');
      if (hasNative) { try { panel.hidePopover(); } catch { /* đã đóng */ } } else panel.hidden = true;
      onClose?.();
      if (refocus) trigger.focus({ preventScroll: true });
    },
    toggle() { if (api.openNow) api.close(false); else api.open(); },
  };
  trigger.addEventListener('click', e => { e.stopPropagation(); api.toggle(); });
  return api;
}

// Bộ chọn tài sản 1 ô.
export class AssetPicker {
  constructor(btn, panel, list, assets, onPick, opt = {}) {
    Object.assign(this, { btn, list, assets, asset: assets[0], pop: bindPopover(btn, panel, { align: opt.align ?? 'start' }) });
    list.addEventListener('click', e => { const b = e.target.closest('[data-asset]'); if (b) { this.pop.close(e.detail === 0); onPick(b.dataset.asset); } });
  }
  set(asset) {
    this.asset = asset;
    chips(this.list, 'asset', this.assets.map(a => [a, a, `${a}/USDT`]), a => a === asset);
    const html = `<strong class="pop-v">${asset}</strong><span class="chev" aria-hidden="true">▾</span>`;
    if (this.btn.drawn !== html) this.btn.innerHTML = this.btn.drawn = html;
    this.btn.setAttribute('aria-label', `Tài sản ${asset} — đổi đồng`);
  }
  close() { this.pop.close(false); }
}

// Bộ chọn khung thời gian 1 ô (15 khung theo nhóm).
export class TimeframePicker {
  constructor(btn, panel, grid, onPick, opt = {}) {
    Object.assign(this, { btn, grid, tf: '5m', pop: bindPopover(btn, panel, { align: opt.align ?? 'start' }) });
    grid.addEventListener('click', e => { const b = e.target.closest('[data-tf]'); if (b) { this.pop.close(e.detail === 0); onPick(b.dataset.tf); } });
  }
  set(tf) {
    this.tf = tf;
    groupedChips(this.grid, 'tf', GROUP_LIST, t => t === tf);
    const html = `<span class="pop-v">${tf}</span><span class="chev" aria-hidden="true">▾</span>`;
    if (this.btn.drawn !== html) this.btn.innerHTML = this.btn.drawn = html;
    this.btn.setAttribute('aria-label', `Khung ${tf}, ${TF_NAME[tf]} — đổi khung thời gian`);
  }
  close() { this.pop.close(false); }
}
