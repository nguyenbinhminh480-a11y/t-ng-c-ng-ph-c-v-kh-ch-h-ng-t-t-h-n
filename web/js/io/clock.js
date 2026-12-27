// Giờ của một nơi khác, ở đây là giờ sàn: đo một lần rồi tự đếm tiếp.
// Đếm bằng performance.now() vì giờ máy có thể sai, hoặc bị chỉnh giữa chừng. Hai đồng hồ của máy bỗng lệch nhau nghĩa là giờ máy
// vừa bị chỉnh, hoặc máy vừa ngủ dậy (lúc ngủ performance.now() có thể đứng yên). Không biết là chuyện nào thì đo lại.
const STALE = 36e5, JUMP = 1000, FAST = 1000, TRIES = 3;
const gap = () => Date.now() - performance.now();

export class Clock {
  /** @type {{ trip: number, base: number, when: number, gap: number } | null} */
  #at = null;
  /** @type {Promise<void> | null} */
  #job = null;
  err = 0; // giờ tính ra sai không quá bấy nhiêu mili giây
  /** @param {() => Promise<number>} ask */
  constructor(ask) { this.ask = ask; } // ask(): hỏi giờ bên kia, ra mili giây

  now() { return this.#at ? performance.now() + this.#at.base : Date.now(); }
  get off() { return this.#at ? this.now() - Date.now() : null; } // giờ máy chậm hơn giờ kia bao nhiêu mili giây; null khi chưa đo
  sync() {
    const { ask } = this, at = this.#at;
    if (at && performance.now() - at.when < STALE && Math.abs(gap() - at.gap) < JUMP) return Promise.resolve();
    return this.#job ??= (async () => {
      /** @type {{ trip: number, base: number, when: number, gap: number } | null} */
      let best = null;
      for (let k = 0; k < TRIES && !(best !== null && best.trip < FAST); k++) { // mạng chậm thì đo thêm, lấy lần đi về nhanh nhất
        const a = performance.now();
        const there = await ask();
        const b = performance.now();
        if (b - a < (best?.trip ?? Infinity)) {
          best = { trip: b - a, base: there - (a + b) / 2, when: b, gap: gap() };
        }
      }
      if (best) {
        this.#at = best;
        this.err = best.trip / 2;
      }
    })().finally(() => { this.#job = null; });
  }
}
