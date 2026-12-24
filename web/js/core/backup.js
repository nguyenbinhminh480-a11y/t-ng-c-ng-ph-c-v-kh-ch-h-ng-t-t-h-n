// Mẫu người dùng đã lưu, và tệp sao lưu chứa chúng. Mẫu: { id, name, at: lúc lưu (ms), px: [mở, cao, thấp, đóng, ...] }.
// Tệp có thể hỏng, bị sửa tay, hay do một bản khác của trang ghi ra, nên thứ gì đọc vào cũng kiểm hết: sai một chỗ là không nhận gì cả.
import { MIN_LEN, MAX_LEN } from './match.js';

const APP = 'soi-nen', FORMAT = 1, MOST = 5000, LONG = 80;
const real = v => typeof v === 'number' && Math.abs(v) < 1e12; // viết xuôi để NaN cũng bị loại

// Tên gọn trong một dòng, không có ký tự điều khiển. -> '' nếu chẳng còn gì
export const title = name => String(name).replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, ' ').trim().slice(0, LONG).trim();

// Đây có đúng là một mẫu dùng được không. Giá của mẫu đọc từ ảnh là điểm ảnh nên có thể lẻ, có thể âm.
export function sound(x) {
  if (typeof x?.id !== 'string' || !/^[\w-]{1,64}$/.test(x.id) || typeof x.name !== 'string' || !title(x.name) || !Number.isSafeInteger(x.at)) return false;
  const { px } = x, n = px?.length / 4;
  if (!(Array.isArray(px) || px instanceof Float64Array) || !Number.isInteger(n) || n < MIN_LEN || n > MAX_LEN) return false;
  let flat = true;
  for (let j = 0; j < 4 * n; j += 4) {
    const [o, h, l, c] = [px[j], px[j + 1], px[j + 2], px[j + 3]];
    if (![o, h, l, c].every(real) || h < Math.max(o, c) || l > Math.min(o, c)) return false;
    flat &&= h === px[0] && l === px[0];
  }
  return !flat;
}

export const pack = (list, now) => JSON.stringify({ app: APP, format: FORMAT, at: now, samples: list.map(x => ({ ...x, px: [...x.px] })) });
export function unpack(text) {
  let file = null;
  try { file = JSON.parse(text); } catch { /* rơi vào dòng dưới */ }
  if (file?.app !== APP || !Array.isArray(file.samples)) throw new Error('Đây không phải tệp sao lưu của Soi nến, hoặc tệp đã hỏng.');
  if (file.format !== FORMAT) throw new Error('Tệp sao lưu này do một bản mới hơn của trang ghi ra. Hãy tải lại trang rồi thử lại.');
  if (file.samples.length > MOST) throw new Error(`Tệp sao lưu có quá nhiều mẫu, tối đa là ${MOST}.`);
  const bad = file.samples.findIndex(x => !sound(x));
  if (bad >= 0) throw new Error(`Tệp sao lưu hỏng ở mẫu thứ ${bad + 1}, nên trang chưa nhận mẫu nào.`);
  return file.samples.map(({ id, name, at, px }) => ({ id, name: title(name), at, px: Float64Array.from(px) }));
}
