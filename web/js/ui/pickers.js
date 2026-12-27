// Bộ chọn 1 ô: một nút ghi lựa chọn hiện tại, bấm vào thì mở bảng các lựa chọn.
import { attr, chips, groupedChips, onChip, put } from './dom.js';
import { TF_CHIPS, TF_NAME } from './format.js';
import { bindPopover } from './popover.js';

class Picker {
  /** @type {HTMLElement} */ btn;
  /** @type {HTMLElement} */ list;
  /** @param {HTMLElement} btn @param {HTMLElement} panel @param {HTMLElement} list @param {string} key @param {(v: string) => void} onPick */
  constructor(btn, panel, list, key, onPick) {
    this.btn = btn;
    this.list = list;
    const pop = bindPopover(btn, panel);
    onChip(list, key, (v, e) => {
      pop.close(e.detail === 0); // chọn bằng bàn phím (detail = 0) thì trả tiêu điểm về nút
      onPick(v);
    });
  }
  /** @param {string} text @param {string} name */
  face(text, name) {
    const v = this.btn.querySelector('.pop-v');
    if (v) put(v, text);
    attr(this.btn, 'aria-label', name);
  }
}
export class AssetPicker extends Picker {
  /** @type {readonly ChipItem[]} */ items;
  /** @param {HTMLElement} btn @param {HTMLElement} panel @param {HTMLElement} list @param {readonly string[]} assets @param {(v: string) => void} onPick */
  constructor(btn, panel, list, assets, onPick) {
    super(btn, panel, list, 'asset', onPick);
    this.items = Object.freeze(assets.map(a => Object.freeze(/** @type {ChipItem} */ ([a, a, `${a}/USDT`]))));
  }
  /** @param {string} asset */
  set(asset) {
    chips(this.list, 'asset', this.items, a => a === asset);
    this.face(asset, `Tài sản ${asset} — đổi đồng`);
  }
}
export class TimeframePicker extends Picker {
  /** @param {HTMLElement} btn @param {HTMLElement} panel @param {HTMLElement} grid @param {(v: string) => void} onPick */
  constructor(btn, panel, grid, onPick) { super(btn, panel, grid, 'tf', onPick); }
  /** @param {string} tf */
  set(tf) {
    groupedChips(this.list, 'tf', TF_CHIPS, t => t === tf);
    this.face(tf, `Khung ${tf}, ${TF_NAME[tf] ?? tf} — đổi khung thời gian`);
  }
}
