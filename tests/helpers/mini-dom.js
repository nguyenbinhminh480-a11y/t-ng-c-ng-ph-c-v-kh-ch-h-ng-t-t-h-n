// DOM nhỏ nhất đủ để dựng và bấm khung chat AI trong Node: cây thẻ, thuộc tính, sự kiện, tìm theo thẻ, lớp và thuộc tính.
const PART = /^([\w-]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/;

export class MiniEl {
  constructor(tag, doc) { Object.assign(this, { tagName: tag.toUpperCase(), doc, className: '', hidden: false, value: '', scrollTop: 0, scrollHeight: 100, kids: [], attrs: new Map(), heard: new Map(), parentElement: null, style: {} }); }
  setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === 'id') this.doc.ids.set(String(v), this); if (k === 'hidden') this.hidden = true; if (k === 'class') this.className = String(v); }
  getAttribute(k) { return this.attrs.get(k) ?? null; }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  get children() { return this.kids.filter(x => x instanceof MiniEl); }
  get textContent() { return this.kids.map(x => (typeof x === 'string' ? x : x.textContent)).join(''); }
  set textContent(text) { this.replaceChildren(...(text === '' ? [] : [String(text)])); }
  append(...nodes) { for (const x of nodes) { if (x instanceof MiniEl) { x.remove(); x.parentElement = this; } this.kids.push(x instanceof MiniEl ? x : String(x)); } }
  replaceChildren(...nodes) { for (const x of this.children) x.parentElement = null; this.kids = []; this.append(...nodes); }
  remove() { const up = this.parentElement; if (up) { up.kids = up.kids.filter(x => x !== this); this.parentElement = null; } }
  contains(el) { for (let x = el; x; x = x.parentElement) if (x === this) return true; return false; }
  focus() { this.doc.activeElement = this; }
  addEventListener(type, f) { this.heard.set(type, [...(this.heard.get(type) ?? []), f]); }
  removeEventListener(type, f) { this.heard.set(type, (this.heard.get(type) ?? []).filter(x => x !== f)); }
  fire(type, event = {}) { const e = { preventDefault() {}, target: this, ...event }; this[`on${type}`]?.(e); for (const f of this.heard.get(type) ?? []) f(e); }
  click() { this.fire('click'); }
  matches(selector) {
    const [, tag, classes, attrs] = PART.exec(selector) ?? [];
    if (attrs === undefined) throw new Error(`DOM giả không hiểu bộ chọn ${selector}`);
    return (!tag || this.tagName === tag.toUpperCase()) && classes.split('.').filter(Boolean).every(c => this.className.split(' ').includes(c))
      && (attrs.match(/[^[\]]+/g) ?? []).every(a => { const [k, v] = a.split('='); return v === undefined ? this.attrs.has(k) : this.attrs.get(k) === v.replaceAll(/["']/g, ''); });
  }
  querySelectorAll(selector) { return this.children.flatMap(x => [...(x.matches(selector) ? [x] : []), ...x.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
}

/** Trang giả có sẵn những thẻ mang các mã này; $(mã) lấy thẻ ra. */
export function miniDom(...names) {
  const doc = { ids: new Map(), activeElement: null, hidden: false, addEventListener() {}, removeEventListener() {}, createElement: tag => new MiniEl(tag, doc), createElementNS: (_, tag) => new MiniEl(tag, doc), getElementById: id => doc.ids.get(id) ?? null };
  for (const id of names) doc.createElement('div').setAttribute('id', id);
  return { doc, $: doc.getElementById };
}
