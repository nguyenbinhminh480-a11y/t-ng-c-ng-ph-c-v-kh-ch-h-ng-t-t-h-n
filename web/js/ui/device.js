// Màn Trên máy: trang đang giữ gì trên máy này, sao lưu và khôi phục mẫu đã lưu, cài ra màn hình chính, và tình trạng của trang.
import { $, h, put } from './dom.js';
import { picture } from './draw.js';
import { clear, fail } from './notice.js';
import { big, clock, day, dec, int } from './format.js';
import { look, persist, wipe } from '../service/device.js';
import { notes } from '../service/journal.js';

const MOST = 64e6; // tệp sao lưu lớn nhất trang chịu mở
const SHOW = [20, 26, 18, 24, 24, 30, 23, 29, 29, 31, 21, 23, 23, 25, 15, 17, 17, 22, 14, 21, 21, 35, 20, 34, 34, 36, 30, 31, 31, 33, 22, 24, 24, 34, 23, 33]; // vài nến để xem thử cách vẽ
const HOW = {
  ask: 'Cài xong thì mở trang như một ứng dụng, cả khi mất mạng.',
  share: 'Trong Safari, bấm nút Chia sẻ rồi chọn “Thêm vào MH chính” (Add to Home Screen). Cài xong thì mở được khi mất mạng, và Safari không tự xoá nến với mẫu đã lưu nữa.',
};
const line = ({ at, text, times, laps, ms, more }) => `${clock(at)} ${text}${times > 1 ? `, ${times} lần` : ''}` + (laps ? `: ${dec(ms / 1000)} giây. ${laps.map(([k, v]) => `${k} ${int(v)} ms`).join(', ')}${more ? ` (${more})` : ''}` : '');

export class Device {
  // now(): { stores, live } hiện có, null là chưa có. install: xem io/install.js. easy.on: có đang vẽ nến kiểu dễ phân biệt không.
  constructor({ now, library, install, easy, threads }) {
    Object.assign(this, { now, library, install, easy, threads });
    const act = (id, text, f) => h('button', { id, onclick: () => { clear(); put($('dv-note'), ''); f().catch(fail); } }, text), card = (title, ...kids) => h('section.card', null, h('h2', null, title), ...kids);
    $('view-device').append(h('div', { id: 'dv-cards', hidden: true }, // hiện ra khi đã có số để điền, không thì các thẻ rỗng phình ra và trang nhảy
      h('p.hint', { id: 'dv-note', role: 'status' }),
      card('Nến đã tải', h('p', { id: 'dv-held' }), h('p.hint', { id: 'dv-safe' }), h('div.row', null, act('dv-keep', 'Xin giữ lâu dài', () => this.#keep()), act('dv-wipe', 'Xoá nến đã tải', () => this.#wipe()))),
      card('Mẫu đã lưu', h('p', { id: 'dv-samples' }), h('div.row', null, act('dv-save', 'Sao lưu ra tệp', () => this.#save()),
        h('input.file', { type: 'file', id: 'dv-file', accept: '.json,application/json', onchange: e => { const [f] = e.target.files; e.target.value = ''; clear(); if (f) this.#load(f).catch(fail); } }), h('label.button', { for: 'dv-file' }, 'Khôi phục từ tệp'))),
      h('section.card', { id: 'dv-app' }, h('h2', null, 'Cài ra màn hình chính'), h('p', { id: 'dv-how' }), h('div.row', null, act('dv-install', 'Cài ứng dụng', () => this.#install()))),
      card('Cách vẽ nến', h('div.row', null, h('label.check', null, h('input', { type: 'checkbox', id: 'dv-easy', onchange: e => { easy.on = e.target.checked; } }), 'Nến dễ phân biệt'), picture(SHOW)),
        h('p.hint', null, 'Nến tăng vẽ rỗng, nến giảm vẽ đặc và sáng tối khác hẳn, nên nhận ra được cả khi khó phân biệt đỏ với lục hay khi in đen trắng.')),
      card('Tình trạng', h('dl', { id: 'dv-facts' }), h('h3', null, 'Vừa xảy ra'), h('ol', { id: 'dv-notes' }), h('p.hint', null, 'Phần này chỉ nằm trên máy bạn. Muốn báo lỗi thì chép lại rồi tự gửi.'), h('div.row', null, act('dv-copy', 'Chép tình trạng', () => this.#copy())))));
    library.watch(() => this.#again());
  }
  async #again() { if (!$('view-device').hidden) await this.show().catch(fail); }

  async show() {
    const { stores, live } = this.now(), x = await look(stores, this.library), { held, room, safe, samples } = x, way = this.install.way(), off = x.clock && x.clock.off / 1000;
    put($('dv-held'), (held == null ? stores ? 'Trình duyệt này không cho trang giữ nến, nên lần tìm nào cũng phải tải lại.' : 'Chưa mở được kho nến.' : held ? `Đang giữ ${big(held)} nến, tìm lại thì khỏi tải.` : 'Chưa giữ nến nào.')
      + (room == null ? '' : ` Trình duyệt còn cho trang này khoảng ${big(room)}.`));
    put($('dv-safe'), safe ? 'Trình duyệt đã hứa không tự xoá.' : safe === false ? 'Trình duyệt có thể tự xoá khi máy thiếu chỗ. Safari còn xoá dữ liệu của trang nào 7 ngày không mở, trừ trang đã cài ra màn hình chính.' : '');
    $('dv-keep').hidden = safe !== false; $('dv-wipe').disabled = !held;
    put($('dv-samples'), samples == null ? 'Trình duyệt này không cho trang lưu mẫu.' : samples ? `Có ${samples} mẫu. Mẫu chỉ nằm trên máy này: đổi máy hay xoá dữ liệu trình duyệt là mất, nên hãy sao lưu ra tệp.` : 'Chưa có mẫu nào.');
    $('dv-save').disabled = !samples;
    $('dv-easy').checked = this.easy.on;
    $('dv-app').hidden = !way; put($('dv-how'), HOW[way] ?? ''); $('dv-install').hidden = way !== 'ask';
    this.facts = [
      ['Bản của trang', `${x.version ?? 'chạy thử'}, ${x.offline ? 'mở được khi mất mạng' : 'cần có mạng để mở'}`],
      ['Kho nến', x.built ? `dựng lúc ${clock(x.built)} ${day(x.built)}` : 'chưa mở được'],
      ['Binance', live?.ok ? 'đang trả lời' : live?.ok === false ? 'không gọi được' : 'chưa hỏi'],
      ['Giờ máy', !x.clock ? 'chưa hỏi được giờ sàn' : Math.abs(off) < 1 ? 'khớp giờ sàn' : `${off < 0 ? 'nhanh' : 'chậm'} hơn giờ sàn ${dec(Math.abs(off))} giây, trang đã tự bù`],
      ['Quét nến', `${x.fast ? 'WebAssembly' : 'JavaScript'}, ${this.threads} luồng`],
      ['Trình duyệt', navigator.userAgent],
    ];
    $('dv-facts').replaceChildren(...this.facts.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v))));
    const all = notes(); $('dv-notes').replaceChildren(...(all.length ? all.map(n => h('li', { class: n.bad ? 'bad' : null }, line(n))) : [h('li', null, 'Chưa có gì.')]));
    $('dv-cards').hidden = false;
  }

  async #keep() { const ok = await persist(); await this.show(); put($('dv-note'), ok ? 'Trình duyệt đã đồng ý giữ lâu dài.' : 'Trình duyệt chưa đồng ý. Cài trang ra màn hình chính, hoặc dùng trang thường xuyên hơn, rồi thử lại.'); }
  async #wipe() { await wipe(this.now().stores); await this.show(); put($('dv-note'), 'Đã xoá nến đã tải. Mẫu đã lưu vẫn còn.'); }
  async #install() { const ok = await this.install.install(); await this.show(); if (ok) put($('dv-note'), 'Đã cài.'); }
  async #save() {
    const url = URL.createObjectURL(new Blob([await this.library.save()], { type: 'application/json' }));
    h('a', { href: url, download: `soi-nen-${new Date().toISOString().slice(0, 10)}.json` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    put($('dv-note'), 'Đã ghi ra tệp. Cất tệp ở nơi khác máy này thì mới phòng được lúc mất máy.');
  }
  async #load(file) {
    if (file.size > MOST) throw new Error('Tệp này quá lớn, không phải tệp sao lưu của Soi nến.');
    const { added, had } = await this.library.load(await file.text());
    put($('dv-note'), added ? `Đã nhận ${added} mẫu.${had ? ` ${had} mẫu khác đã có sẵn.` : ''}` : had ? `Trên máy đã có sẵn cả ${had} mẫu trong tệp này.` : 'Tệp này không có mẫu nào.');
  }
  async #copy() {
    try { await navigator.clipboard.writeText([...this.facts.map(([k, v]) => `${k}: ${v}`), '', ...notes().map(line)].join('\n')); } catch { throw new Error('Trình duyệt không cho chép. Hãy bôi đen phần chữ rồi tự chép.'); }
    put($('dv-note'), 'Đã chép tình trạng.');
  }
}
