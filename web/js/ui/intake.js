// Đưa ảnh vào trang: chọn tệp, dán, hoặc kéo thả vào area. onImage(tệp): có ảnh; onWrong(): thả thứ không phải ảnh.
import { $ } from './dom.js';

/** @param {FileList | null | undefined} list @param {boolean} [allowEmpty] */
const picture = (list, allowEmpty = false) => [...list ?? []].find(f => f.type.startsWith('image/') || (allowEmpty && f.type === ''));

/** @param {boolean} on */
const mark = on => {
  $('drop').classList.toggle('over', on);
  document.getElementById('by-photo')?.classList.toggle('over', on);
};

/** @param {HTMLElement} area @param {{ onImage: (file: File) => void, onWrong: () => void }} handlers @param {AbortSignal} [signal] @returns {() => void} */
export function intake(area, { onImage, onWrong }, signal) {
  const fileEl = /** @type {HTMLInputElement} */ ($('file'));
  fileEl.onchange = e => {
    const input = /** @type {HTMLInputElement} */ (e.target);
    const f = input.files?.[0];
    input.value = ''; // xoá để chọn lại đúng tệp đó vẫn được
    if (f) onImage(f);
  };
  /** @param {ClipboardEvent} e */
  const onPaste = e => {
    if (area.hidden) return;
    const f = picture(e.clipboardData?.files) ?? Array.from(e.clipboardData?.items ?? []).find(i => i.kind === 'file' && i.type.startsWith('image/'))?.getAsFile();
    if (f) {
      e.preventDefault();
      onImage(f);
    }
  };
  globalThis.addEventListener?.('paste', onPaste, signal ? { signal } : undefined);
  area.ondragover = e => {
    e.preventDefault();
    mark(true);
  };
  area.ondragleave = e => {
    if (!(e.relatedTarget instanceof Node) || !area.contains(e.relatedTarget)) mark(false);
  };
  area.ondrop = e => {
    e.preventDefault();
    mark(false);
    const f = picture(e.dataTransfer?.files, true);
    if (f) onImage(f);
    else onWrong();
  };
  const cleanup = () => {
    globalThis.removeEventListener?.('paste', onPaste);
    fileEl.onchange = null;
    area.ondragover = null;
    area.ondragleave = null;
    area.ondrop = null;
  };
  signal?.addEventListener('abort', cleanup, { once: true });
  return cleanup;
}
