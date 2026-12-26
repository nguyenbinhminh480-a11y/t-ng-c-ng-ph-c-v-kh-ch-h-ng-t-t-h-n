// Đưa ảnh vào trang: chọn tệp, dán, hoặc kéo thả vào area. onImage(tệp): có ảnh; onWrong(): thả thứ không phải ảnh.
import { $ } from './dom.js';

const picture = list => [...list ?? []].find(f => f.type.startsWith('image/'));

export function intake(area, { onImage, onWrong }) {
  const mark = on => $('drop').classList.toggle('over', on);
  $('file').onchange = e => { const [f] = e.target.files; e.target.value = ''; if (f) onImage(f); }; // xoá để chọn lại đúng tệp đó vẫn được
  addEventListener('paste', e => { const f = picture(e.clipboardData?.files); if (f) { e.preventDefault(); onImage(f); } });
  area.ondragover = e => { e.preventDefault(); mark(true); };
  area.ondragleave = e => { if (!area.contains(e.relatedTarget)) mark(false); };
  area.ondrop = e => { e.preventDefault(); mark(false); const f = picture(e.dataTransfer.files); if (f) onImage(f); else onWrong(); };
}
