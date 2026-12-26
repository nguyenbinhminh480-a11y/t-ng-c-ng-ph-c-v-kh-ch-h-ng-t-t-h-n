// Bộ chọn 1 ô: một nút ghi lựa chọn hiện tại, bấm vào thì mở bảng các lựa chọn.
import { attr, chips, groupedChips, onChip, put } from './dom.js';
import { TF_CHIPS, TF_NAME } from './format.js';
import { bindPopover } from './popover.js';

class Picker {
  constructor(btn, panel, list, key, onPick) {
    Object.assign(this, { btn, list });
    const pop = bindPopover(btn, panel);
    onChip(list, key, (v, e) => { pop.close(e.detail === 0); onPick(v); }); // chọn bằng bàn phím (detail = 0) thì trả tiêu điểm về nút
  }
  face(text, name) { put(this.btn.querySelector('.pop-v'), text); attr(this.btn, 'aria-label', name); }
}
export class AssetPicker extends Picker {
  constructor(btn, panel, list, assets, onPick) { super(btn, panel, list, 'asset', onPick); this.assets = assets; }
  set(asset) {
    chips(this.list, 'asset', this.assets.map(a => [a, a, `${a}/USDT`]), a => a === asset);
    this.face(asset, `Tài sản ${asset} — đổi đồng`);
  }
}
export class TimeframePicker extends Picker {
  constructor(btn, panel, grid, onPick) { super(btn, panel, grid, 'tf', onPick); }
  set(tf) {
    groupedChips(this.list, 'tf', TF_CHIPS, t => t === tf);
    this.face(tf, `Khung ${tf}, ${TF_NAME[tf]} — đổi khung thời gian`);
  }
}
