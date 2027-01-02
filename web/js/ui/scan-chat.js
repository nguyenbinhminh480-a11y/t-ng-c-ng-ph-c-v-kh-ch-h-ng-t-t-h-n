// Không gian hội thoại & suy luận AI chuẩn ChatGPT trong mục Quét ảnh (#scan-ai).
import { createScanAdvisor } from '../core/scan-ai.js';
import { DISPOSE, Scope } from '../core/scope.js';
import { h, hide, put } from './dom.js';
import { scanCard } from './scan-card.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY = 20;

/** @param {string} d @param {number} [size] @param {string} [fallback] */
function icon(d, size = 16, fallback = '') {
  if (typeof document.createElementNS !== 'function') return h('span', { 'aria-hidden': 'true' }, fallback);
  const s = document.createElementNS(SVG_NS, 'svg');
  s.setAttribute('width', String(size));
  s.setAttribute('height', String(size));
  s.setAttribute('viewBox', '0 0 16 16');
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.7');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG_NS, 'path');
  p.setAttribute('d', d);
  s.append(p);
  return s;
}

export class ScanChat {
  #scope = new Scope();
  /** @type {HTMLElement | null} */ #root = null;
  /** @type {HTMLElement | null} */ #status = null;
  /** @type {HTMLElement | null} */ #log = null;
  /** @type {HTMLElement | null} */ #prog = null;
  /** @type {HTMLProgressElement | null} */ #pbar = null;
  /** @type {HTMLElement | null} */ #ptext = null;
  /** @type {HTMLElement | null} */ #suggest = null;
  /** @type {HTMLInputElement | null} */ #input = null;
  /** @type {HTMLElement | null} */ #pending = null;
  /** @type {HTMLElement | null} */ #empty = null;
  /** @type {ScanAdvisor} */ #advisor;
  /** @type {() => void} */ #onPick;
  /** @type {() => void} */ #onFind;
  /** @type {() => void} */ #onStop;
  /** @type {() => void} */ #onInspect;
  /** @type {() => void} */ #onViewHits;
  /** @type {(() => void) | null} */ #onReset;
  /** @type {(text: string) => boolean} */ #onAsk;
  /** @type {{ question: string, history: ScanHistoryItem[], card: ReturnType<typeof scanCard> } | null} */ #living = null; // thẻ đang đổi theo nến thật
  /** @type {ScanSnapshot | null} */ #snap = null;
  /** @type {ScanHistoryItem[]} */ #history = [];
  /** @type {Set<string>} */ #urls = new Set();
  /** @type {Set<ReturnType<typeof setTimeout>>} */ #timers = new Set();
  #pendingQ = '';
  #searching = false;

  /** @param {{ onPickImage?: (() => void) | undefined, onFind?: (() => void) | undefined, onStop?: (() => void) | undefined, onInspect?: (() => void) | undefined, onViewHits?: (() => void) | undefined, onReset?: (() => void) | undefined, onAsk?: ((text: string) => boolean) | undefined, advisor?: ScanAdvisor | undefined }} [opts] onAsk: trả true là nơi khác sẽ trả lời câu này */
  constructor({
    onPickImage = () => {}, onFind = () => {}, onStop = () => {}, onInspect = () => {},
    onViewHits = () => {}, onReset, onAsk = () => false, advisor = createScanAdvisor(),
  } = {}) {
    this.#onPick = onPickImage; this.#onFind = onFind; this.#onStop = onStop;
    this.#onInspect = onInspect; this.#onViewHits = onViewHits; this.#onReset = onReset ?? null; this.#onAsk = onAsk;
    this.#advisor = advisor;
    const root = document.getElementById('scan-ai');
    if (!root) return;
    this.#root = root;
    this.#status = document.getElementById('scan-ai-status');
    const resetBtn = document.getElementById('scan-ai-reset');

    const log = h('div.ai-log', { id: 'scan-ai-log', role: 'log', 'aria-live': 'polite' });
    const pbar = /** @type {HTMLProgressElement} */ (h('progress.ai-pbar', { max: '1', value: '0', 'aria-label': 'Đang đối chiếu lịch sử' }));
    const ptext = h('span', { id: 'scan-ai-prog-text' }, '');
    const pstop = h('button.quiet', { id: 'scan-ai-stop', type: 'button' }, 'Dừng');
    const prog = h('div.ai-prog', { id: 'scan-ai-prog', hidden: '' }, pbar, h('div.ai-prog-row', null, ptext, pstop));
    const suggest = h('div.ai-suggest', { role: 'group', 'aria-label': 'Gợi ý câu hỏi' });
    const attach = h('button.ai-attach', { id: 'scan-ai-attach', type: 'button', 'aria-label': 'Gửi ảnh', title: 'Gửi ảnh biểu đồ' }, icon('M8 3v10M3 8h10'));
    const input = /** @type {HTMLInputElement} */ (h('input.ai-input', {
      id: 'scan-ai-input', type: 'text', maxlength: '320', autocomplete: 'off',
      placeholder: 'Hỏi AI hoặc gửi ảnh…', 'aria-label': 'Hỏi AI',
    }));
    const send = h('button.main.ai-send', { type: 'submit', 'aria-label': 'Gửi', title: 'Gửi' }, icon('M8 13V3M4 7l4-4 4 4'));
    const form = h('form.ai-bar', { novalidate: '' }, attach, input, send);
    root.replaceChildren(log, prog, suggest, form);
    hide(root, false);

    this.#log = log; this.#prog = prog; this.#pbar = pbar; this.#ptext = ptext;
    this.#suggest = suggest; this.#input = input;

    this.#scope.on(attach, 'click', () => this.#onPick());
    this.#scope.on(pstop, 'click', () => this.#onStop());
    if (resetBtn) this.#scope.on(resetBtn, 'click', () => { if (this.#onReset) this.#onReset(); else this.resetConversation(); });
    this.#scope.on(form, 'submit', e => { e.preventDefault(); this.ask(input.value); });
    this.#scope.on(input, 'keydown', /** @param {KeyboardEvent} e */ e => {
      if (!e.isComposing && e.keyCode !== 229 && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); this.ask(input.value); }
    });
    this.#resetView(false);
  }

  /** @param {Blob} blob @param {string} [caption] */
  onImageSent(blob, caption = 'Ảnh biểu đồ') {
    if (!this.#log) return;
    this.#dropEmpty();
    this.#endWait();
    const typed = this.#input?.value.trim() ?? '';
    if (typed && this.#input) { this.#pendingQ = typed; this.#input.value = ''; }
    else this.#pendingQ = '';
    let url;
    try { url = URL?.createObjectURL?.(blob) ?? ''; if (url) this.#urls.add(url); } catch { url = ''; }
    const thumb = url
      ? h('button.ai-thumb-btn', { type: 'button', 'aria-label': 'Mở chỉnh ảnh và khoanh vùng', title: 'Chỉnh ảnh / khoanh vùng', onclick: () => this.#onInspect() },
        h('img.ai-thumb', { src: url, alt: caption }))
      : null;
    const text = typed || caption;
    this.#bubble('user', [...(thumb ? [thumb] : []), h('p.ai-text', null, text)]);
    this.#pushHistory({ role: 'user', text });
    this.#pending = this.#bubble('ai', [h('p.ai-text', null, 'Đang đọc nến từ ảnh…')]);
    if (this.#status) put(this.#status, 'Đang đọc…');
  }

  /** @param {ScanSnapshot | null} snapshot @param {{ autoReply?: boolean, question?: string }} [opts] */
  updateSnapshot(snapshot, { autoReply = false, question = '' } = {}) {
    this.#snap = snapshot;
    if (!this.#log) return;
    this.#endWait();
    this.#renderStatus(snapshot);
    const q = question || (autoReply ? this.#pendingQ : '');
    if (autoReply && !question) this.#pendingQ = ''; // question là câu hỏi về nến thật, câu gõ kèm ảnh vẫn chờ ảnh đọc xong
    this.#reply(snapshot, q, autoReply, true, false);
  }

  /** @param {boolean} busy @param {string} [label] @param {number} [ratio] */
  setSearchState(busy, label = '', ratio = 0) {
    this.#searching = busy;
    if (this.#prog) hide(this.#prog, !busy);
    if (this.#pbar) this.#pbar.value = Number.isFinite(ratio) ? Math.max(0, Math.min(1, ratio)) : 0;
    if (this.#ptext && label) put(this.#ptext, label);
    if (this.#status) {
      if (busy) put(this.#status, 'Đang đối chiếu…');
      else this.#renderStatus(this.#snap);
    }
  }

  /** @param {string} raw */
  ask(raw) {
    const text = raw.trim();
    if (!this.#log || !text) return;
    if (this.#input) { this.#input.value = ''; this.#input.focus(); }
    this.#dropEmpty();
    this.#endWait();
    this.#bubble('user', [h('p.ai-text', null, text)]);
    this.#pushHistory({ role: 'user', text });
    if (!this.#onAsk(text)) this.#reply(this.#snap, text, true, true, true);
  }

  /** Dòng chờ dưới câu hỏi. @param {string} text */
  wait(text) {
    if (!this.#pending) this.#pending = this.#bubble('ai', [h('p.ai-text', null, text)]);
    else if (this.#pending.textContent !== text) this.#pending.replaceChildren(h('p.ai-text', null, text));
  }

  /** Trả lời một câu ngắn, không kèm suy luận. @param {string} text */
  say(text) {
    this.#endWait();
    this.#bubble('ai', [h('p.ai-text', null, text)]);
    this.#pushHistory({ role: 'ai', text });
  }

  /** Nến thật đã đổi: viết lại thẻ trả lời gần nhất tại chỗ, không thêm câu nào vào cuộc trò chuyện. @param {ScanSnapshot} snap */
  refresh(snap) {
    this.#snap = snap;
    this.#renderStatus(snap);
    if (this.#living) this.#living.card.fill(this.#advisor.reason(snap, this.#living.question, this.#living.history));
  }

  /** Dòng giá trên thẻ đang đổi theo nến thật. @param {string} text */
  ticker(text) {
    if (!this.#living) return;
    put(this.#living.card.line, text);
    hide(this.#living.card.line, !text);
  }

  /** Thôi theo nến thật: thẻ gần nhất đứng yên từ đây. */
  settle() { this.ticker(''); this.#living = null; }

  resetConversation() { this.#resetView(true); }

  clear() {
    this.#snap = null;
    this.#pendingQ = '';
    this.#searching = false;
    if (this.#prog) hide(this.#prog, true);
    if (this.#input) this.#input.value = '';
    this.#resetView(false);
  }

  destroy() {
    this.#clearTimers();
    this.#revoke(); this.#endWait(); this.#snap = null; this.#history = []; this.#living = null;
    this.#scope.destroy();
    if (this.#root) { this.#root.replaceChildren(); hide(this.#root, true); }
    this.#root = this.#status = this.#log = this.#prog = this.#pbar = this.#ptext = this.#suggest = this.#input = this.#empty = null;
  }

  [DISPOSE]() { this.destroy(); }

  #endWait() { this.#pending?.remove(); this.#pending = null; }
  #dropEmpty() { this.#empty?.remove(); this.#empty = null; }

  /** @param {ScanHistoryItem} item */
  #pushHistory(item) {
    this.#history.push(item);
    if (this.#history.length > MAX_HISTORY) this.#history.shift();
  }

  /** @param {ScanSnapshot | null} snap @param {string} q @param {boolean} show @param {boolean} [open] @param {boolean} [runAction] */
  #reply(snap, q, show, open = true, runAction = false) {
    const reply = this.#advisor.reason(snap, q, this.#history);
    if (show) {
      this.#dropEmpty();
      const card = this.#appendReply(reply, open && Boolean(snap?.candles.length));
      if (snap?.live && card) { this.settle(); this.#living = { question: q, history: [...this.#history], card }; }
      this.#pushHistory({ role: 'ai', text: reply.answer, intent: reply.intent });
      if (runAction && reply.action === 'search' && snap?.candles.length && !this.#searching) this.#onFind();
      if (runAction && reply.action === 'inspect' && snap?.candles.length) this.#onInspect();
    }
    this.#renderSuggestions(snap?.candles.length ? reply.suggestions : []);
  }

  /** @param {readonly string[]} list */
  #renderSuggestions(list) {
    if (!this.#suggest) return;
    this.#suggest.replaceChildren(...list.map(item => {
      const b = h('button.quiet.ai-chip', null, item);
      b.onclick = () => this.ask(item);
      return b;
    }));
    hide(this.#suggest, !list.length);
  }

  /** @param {boolean} keepSnap */
  #resetView(keepSnap) {
    this.#clearTimers();
    this.#revoke(); this.#endWait(); this.#history = []; this.#living = null;
    if (!this.#log) return;
    this.#log.replaceChildren();
    const snap = keepSnap && this.#snap?.candles.length ? this.#snap : null;
    this.#renderStatus(snap);
    if (snap) {
      this.#empty = null;
      this.#reply(snap, '', true, true, false);
      return;
    }
    const empty = h('div.ai-empty', null,
      h('div.ai-mark', null, icon('M4 2v12M12 2v12M2.5 5h3v6h-3zM10.5 4h3v5h-3z', 20)),
      h('h2.ai-empty-h', null, 'Phân tích biểu đồ nến cùng AI'),
      h('p.ai-empty-p', null, '100% tại máy · gửi hoặc dán ảnh để đọc nến, phân tích mẫu hình và đối chiếu 20 đoạn lịch sử; hoặc gõ tên đồng và khung để chấm nến thật.'),
      h('div.ai-starters', null,
        h('button.ai-starter', { onclick: () => this.#onPick() }, 'Gửi ảnh biểu đồ'),
        ...['BTC 5 phút', 'BTC 15 phút'].map(text => h('button.ai-starter', { onclick: () => this.ask(text) }, text)),
        h('button.ai-starter', { onclick: () => this.ask('AI phân tích được gì?') }, 'AI phân tích được gì?'),
        h('button.ai-starter', { onclick: () => this.ask('Mẹo chụp ảnh rõ') }, 'Mẹo chụp ảnh rõ'),
      ),
    );
    this.#empty = empty;
    this.#log.append(empty);
    this.#renderSuggestions([]);
  }

  /** @param {ScanSnapshot | null} snap */
  #renderStatus(snap) {
    if (!this.#status) return;
    const live = snap?.live;
    put(this.#status, live ? `${live.name} · ${live.old ? 'mất kết nối' : 'trực tiếp'}` : !snap?.candles.length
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
    if (!this.#log) return null;
    for (const d of this.#log.querySelectorAll('details.ai-think[open]')) d.removeAttribute('open');
    const hasCandles = Boolean(this.#snap?.candles.length) && !this.#snap?.live;
    const hasMatches = Boolean(this.#snap?.matches);
    /** @type {Node[]} */ const acts = [];
    if (hasCandles && !hasMatches) acts.push(h('button.main.ai-act-btn', { 'data-ai-act': 'find', onclick: () => this.#onFind() }, 'Đối chiếu 20 đoạn'));
    if (hasMatches) {
      acts.push(
        h('button.main.ai-act-btn', { 'data-ai-act': 'view', onclick: () => this.#onViewHits() }, 'Xem 20 biểu đồ'),
        h('button.sub.ai-act-btn', { 'data-ai-act': 'find', onclick: () => this.#onFind() }, 'Đối chiếu lại'),
      );
    }
    if (hasCandles) acts.push(h('button.quiet.ai-act-btn', { 'data-ai-act': 'inspect', onclick: () => this.#onInspect() }, 'Chỉnh ảnh'));
    const copyBtn = h('button.quiet.ai-act-btn', { 'data-ai-act': 'copy' }, 'Sao chép');
    acts.push(copyBtn);
    const card = scanCard(reply, { open, acts });
    copyBtn.onclick = () => { void this.#copy(copyBtn, card.text()); };
    this.#bubble('ai', card.nodes);
    return card;
  }

  /** @param {HTMLElement} btn @param {string} text */
  async #copy(btn, text) {
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(text);
      if (!this.#log?.contains(btn)) return; put(btn, 'Đã chép');
      const id = setTimeout(() => { this.#timers.delete(id); put(btn, 'Sao chép'); }, 1600);
      this.#timers.add(id);
    } catch { /* trình duyệt từ chối quyền bảng tạm */ }
  }

  #clearTimers() {
    for (const id of this.#timers) clearTimeout(id);
    this.#timers.clear();
  }

  #revoke() {
    for (const u of this.#urls) { try { URL?.revokeObjectURL?.(u); } catch { /* đã thu hồi */ } }
    this.#urls.clear();
  }
}
