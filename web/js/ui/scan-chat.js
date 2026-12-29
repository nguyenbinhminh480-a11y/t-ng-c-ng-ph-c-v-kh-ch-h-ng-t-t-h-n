// Không gian hội thoại & suy luận AI độc quyền trong mục Quét ảnh (#scan-ai).
import { createScanAdvisor } from '../core/scan-ai.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { h, hide, put } from './dom.js';

export class ScanChat {
  #scope = new Scope();
  /** @type {HTMLElement | null} */ #root = null;
  /** @type {HTMLElement | null} */ #status = null;
  /** @type {HTMLElement | null} */ #log = null;
  /** @type {HTMLElement | null} */ #suggest = null;
  /** @type {HTMLInputElement | null} */ #input = null;
  /** @type {HTMLElement | null} */ #pending = null;
  /** @type {ScanAdvisor} */ #advisor;
  /** @type {() => void} */ #onPick;
  /** @type {ScanSnapshot | null} */ #snap = null;
  /** @type {Set<string>} */ #urls = new Set();

  /** @param {{ onPickImage?: () => void, advisor?: ScanAdvisor }} [opts] */
  constructor({ onPickImage = () => {}, advisor = createScanAdvisor() } = {}) {
    this.#onPick = onPickImage;
    this.#advisor = advisor;
    const root = document.getElementById('scan-ai');
    if (!root) return;
    this.#root = root;
    const status = h('span.ai-status', { role: 'status' }, 'Tại máy');
    const reset = h('button.quiet.ai-reset', null, 'Làm mới');
    const log = h('div.ai-log', { id: 'scan-ai-log', role: 'log', 'aria-live': 'polite' });
    const suggest = h('div.ai-suggest', { role: 'group' });
    const attach = h('button.sub.ai-attach', { id: 'scan-ai-attach', 'aria-label': 'Gửi ảnh' }, '+ Ảnh');
    const input = /** @type {HTMLInputElement} */ (h('input.ai-input', {
      id: 'scan-ai-input', type: 'text', maxlength: '320', autocomplete: 'off',
      placeholder: 'Hỏi AI hoặc + Ảnh…', 'aria-label': 'Hỏi AI',
    }));
    const form = h('form.ai-bar', { novalidate: '' }, attach, input, h('button.main.ai-send', { type: 'submit' }, 'Gửi'));
    root.replaceChildren(h('div.ai-head', null, h('div.ai-title', null, h('strong', null, 'AI Quét ảnh'), status), reset), log, suggest, form);
    hide(root, false);
    this.#status = status; this.#log = log; this.#suggest = suggest; this.#input = input;

    this.#scope.on(attach, 'click', () => this.#onPick());
    this.#scope.on(reset, 'click', () => this.resetConversation());
    this.#scope.on(form, 'submit', e => { e.preventDefault(); this.ask(input.value); });
    this.#scope.on(input, 'keydown', /** @param {KeyboardEvent} e */ e => {
      if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.ask(input.value); }
    });
    this.#resetView(false);
  }

  /** @param {Blob} blob @param {string} [caption] */
  onImageSent(blob, caption = 'Ảnh biểu đồ') {
    if (!this.#log) return;
    this.#endWait();
    let url;
    try { url = URL?.createObjectURL?.(blob) ?? ''; if (url) this.#urls.add(url); } catch { url = ''; }
    this.#bubble('user', [...(url ? [h('img.ai-thumb', { src: url, alt: caption })] : []), h('p.ai-text', null, caption)]);
    this.#pending = this.#bubble('ai', [h('p.ai-text', null, 'Đang đọc nến…')]);
    if (this.#status) put(this.#status, 'Đang đọc…');
  }

  /** @param {ScanSnapshot | null} snapshot @param {{ autoReply?: boolean, question?: string }} [opts] */
  updateSnapshot(snapshot, { autoReply = false, question = '' } = {}) {
    this.#snap = snapshot;
    if (!this.#log) return;
    this.#endWait();
    this.#renderStatus(snapshot);
    this.#reply(snapshot, question, autoReply);
  }

  /** @param {string} raw */
  ask(raw) {
    const text = raw.trim();
    if (!this.#log || !text) return;
    if (this.#input) { this.#input.value = ''; this.#input.focus(); }
    this.#endWait();
    this.#bubble('user', [h('p.ai-text', null, text)]);
    this.#reply(this.#snap, text, true);
  }

  resetConversation() { this.#resetView(true); }

  clear() {
    this.#snap = null;
    if (this.#input) this.#input.value = '';
    this.#resetView(false);
  }

  destroy() {
    this.#revoke(); this.#endWait(); this.#snap = null;
    this.#scope.destroy();
    if (this.#root) { this.#root.replaceChildren(); hide(this.#root, true); }
    this.#root = this.#status = this.#log = this.#suggest = this.#input = null;
  }

  [DISPOSE]() { this.destroy(); }

  #endWait() { this.#pending?.remove(); this.#pending = null; }

  /** @param {ScanSnapshot | null} snap @param {string} q @param {boolean} show @param {boolean} [open] */
  #reply(snap, q, show, open = true) {
    const reply = this.#advisor.reason(snap, q, []);
    if (show) this.#appendReply(reply, open);
    if (!this.#suggest) return;
    this.#suggest.replaceChildren(...reply.suggestions.map(item => {
      const b = h('button.quiet.ai-chip', null, item);
      b.onclick = () => this.ask(item);
      return b;
    }));
    hide(this.#suggest, !reply.suggestions.length);
  }

  /** @param {boolean} keepSnap */
  #resetView(keepSnap) {
    this.#revoke(); this.#endWait();
    if (!this.#log) return;
    this.#log.replaceChildren();
    const snap = keepSnap && this.#snap?.candles.length ? this.#snap : null;
    this.#renderStatus(snap);
    this.#reply(snap, '', true, Boolean(snap));
  }

  /** @param {ScanSnapshot | null} snap */
  #renderStatus(snap) {
    if (!this.#status) return;
    put(this.#status, !snap?.candles.length
      ? (snap?.error ? 'Cần ảnh rõ' : 'Tại máy')
      : `${Math.max(0, snap.span[1] - snap.span[0] + 1)} nến${snap.matches ? ` · ${snap.matches.hitCount} khớp` : ''}`);
  }

  /** @param {'user' | 'ai'} role @param {Node[]} nodes */
  #bubble(role, nodes) {
    const el = h(`div.ai-msg.ai-msg-${role}`, null, ...nodes);
    if (this.#log) { this.#log.append(el); this.#log.scrollTop = this.#log.scrollHeight; }
    return el;
  }

  /** @param {ScanReply} reply @param {boolean} [open] */
  #appendReply(reply, open = true) {
    if (!this.#log) return;
    for (const d of this.#log.querySelectorAll('details.ai-think[open]')) d.removeAttribute('open');
    const think = h('details.ai-think', open ? { open: '' } : null,
      h('summary', null, `Suy luận · ${reply.steps.length} bước`),
      h('ol.ai-steps', null, ...reply.steps.map(s => h('li', null, h('b', null, s.title), ' — ', s.detail))),
    );
    /** @type {Node[]} */ const kv = [];
    reply.metrics.forEach((m, i) => {
      if (i) kv.push(h('span.ai-sep', { 'aria-hidden': 'true' }, '·'));
      kv.push(h('span', null, `${m.label} `, h('b.ai-v', null, m.value)));
    });
    this.#bubble('ai', [think, h('p.ai-answer', null, reply.answer), h('div.ai-metrics', null, ...kv), h('p.ai-note', null, reply.disclaimer)]);
  }

  #revoke() {
    for (const u of this.#urls) { try { URL?.revokeObjectURL?.(u); } catch { /* đã thu hồi */ } }
    this.#urls.clear();
  }
}
