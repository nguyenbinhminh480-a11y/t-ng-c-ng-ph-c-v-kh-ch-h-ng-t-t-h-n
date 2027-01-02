// Sinh bằng `node tests/bench/bits.mjs trung 5000`: trên nến thật 2025–2026, quãng không dùng để chỉnh gì, chọn 0/1 cho nến có màu kế tiếp đúng bao nhiêu lần.
// Đổi công thức, mức đạt hay cách chọn thì phải đo lại. Dấu: 7bbf23089189
/** @type {Readonly<Record<string, BitTally>>} */
export const BIT_RECORD = {
  'BTC/5m': { right: 2449, total: 5000 },
  'BTC/15m': { right: 2476, total: 4999 },
  'ETH/5m': { right: 2498, total: 5000 },
  'ETH/15m': { right: 2415, total: 5000 },
  'BNB/5m': { right: 2476, total: 5000 },
  'BNB/15m': { right: 2498, total: 5000 },
  'SOL/5m': { right: 2437, total: 5000 },
  'SOL/15m': { right: 2450, total: 5000 },
  'LINK/5m': { right: 2517, total: 5000 },
  'LINK/15m': { right: 2434, total: 5000 },
};
