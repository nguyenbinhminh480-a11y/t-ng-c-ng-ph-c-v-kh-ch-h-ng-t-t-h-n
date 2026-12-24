import pathlib
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools"))
import build
import codec


def random_candles(n, seed=1):
    """Nến ngẫu nhiên; nến không giao dịch thì phẳng ở giá đóng trước đó, như trên sàn."""
    r = np.random.default_rng(seed)
    o = 5_000_000 + np.cumsum(r.integers(-900_000, 900_000, n) // 100)
    c = o + r.integers(-30_000, 30_000, n)
    h = np.maximum(o, c) + r.integers(0, 20_000, n)
    l = np.minimum(o, c) - r.integers(0, 20_000, n)
    return hush(np.stack([o, h, l, c], 1), r.random(n) < 0.1)


def hush(ohlc, idle):
    idle[0] = False
    ohlc[idle] = ohlc[np.maximum.accumulate(np.where(idle, 0, np.arange(len(idle)))), 3][idle, None]
    return ohlc, idle


class Codec(unittest.TestCase):
    def test_roundtrip_exact(self):
        ohlc, idle = random_candles(5000)
        a, b = codec.decode(codec.encode(ohlc, idle))
        np.testing.assert_array_equal(a, ohlc)
        np.testing.assert_array_equal(b, idle)

    def test_extreme_jump(self):
        ohlc = np.array([[1, 1, 1, 1], [16_000_000, 16_700_000, 2, 5]])
        a, _ = codec.decode(codec.encode(ohlc, np.array([True, False])))
        np.testing.assert_array_equal(a, ohlc)

    def test_rejects_impossible_candle(self):
        with self.assertRaisesRegex(ValueError, "bao trùm"):
            codec.encode(np.array([[10, 9, 8, 10]]), np.array([False]))
        with self.assertRaisesRegex(AssertionError, "sức chứa"):  # số này mà bị cắt còn 32 bit thì lại thành giá hợp lệ
            codec.encode(np.array([[10, 10, 10, 10]]) + 2**32, np.array([False]))

    def test_broken_file(self):
        ohlc, idle = random_candles(50)
        data = bytearray(codec.encode(ohlc, idle))
        data[40] ^= 1
        with self.assertRaisesRegex(ValueError, "hỏng"):
            codec.decode(bytes(data))


class Resample(unittest.TestCase):
    def test_only_traded_minutes_set_price(self):
        t = np.arange(10) * build.MIN
        px = np.array([[5, 5, 5, 5], [7, 9, 6, 8], [8, 8, 8, 8], [8, 12, 8, 10], [10, 11, 3, 4]] + [[4, 4, 4, 4]] * 5)
        idle = np.array([True, False, True, False, False] + [True] * 5)
        s, out, quiet = build.resample("5m", t, px, idle)
        self.assertEqual(s.tolist(), [0, 1])
        self.assertEqual(out.tolist(), [[7, 12, 3, 4], [4, 4, 4, 4]])
        self.assertEqual(quiet.tolist(), [False, True])

    def test_grid(self):
        self.assertEqual(build.slot_time("1w", build.slot("1w", 1502942400000)), 1502668800000)  # thứ Hai 14/08/2017
        self.assertEqual(build.slot_time("1M", build.slot("1M", 1502942400000)), 1501545600000)
        self.assertEqual(build.slot_time("3d", build.slot("3d", 1793491200000)), 1793491200000)

    def test_three_day_grid_starts_at_listing(self):
        """SOL niêm yết 11/08/2020: lưới 3 ngày của nó lệch pha với BTC."""
        first = 1597104000000
        self.assertNotEqual(build.slot_time("3d", build.slot("3d", first)), first)
        k = build.slot("3d", first, first)
        self.assertEqual(build.slot_time("3d", k, first), first)
        self.assertEqual(build.slot_time("3d", k + 2, first), first + 6 * build.DAY)

    def test_densify_marks_gaps(self):
        out, idle, filled = build.densify(np.array([3, 5]), np.array([[1, 2, 1, 2], [4, 4, 4, 4]]), np.array([False, False]))
        self.assertEqual(out.tolist(), [[1, 2, 1, 2], [2, 2, 2, 2], [4, 4, 4, 4]])
        self.assertEqual((idle.tolist(), filled), ([False, True, False], 1))


class Assets(unittest.TestCase):
    """Nhiều đồng: số lẻ của giá, bước giá theo khối, nối nến mới."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        for k, v in {"OUT": pathlib.Path(tmp.name), "BLOCK": 1000, "OVERLAP": 60}.items():
            p = mock.patch.object(build, k, v)
            p.start()
            self.addCleanup(p.stop)

    def test_price_becomes_integer(self):
        self.assertEqual(build.units("ETH", np.array([[301.13, 4956.78]])).tolist(), [[30113, 495678]])
        self.assertEqual(build.units("LINK", np.array([[0.5355]])).tolist(), [[5355]])
        with self.assertRaises(AssertionError):  # nhiều giá lẻ hơn mức khai báo: phải dừng, không làm tròn lặng lẽ
            build.units("BTC", np.array([[1.001, 1.002, 1.003]]))

    def test_tick_size_saves_space(self):
        """Bước giá đổi ở đâu cũng được, kể cả giữa khối: phần sau đó phải nhẹ đi."""
        ohlc, idle = random_candles(1500)
        ohlc = ohlc // np.where(np.arange(1500) < 700, 1, 100)[:, None] * np.where(np.arange(1500) < 700, 1, 100)[:, None]  # sàn tăng bước giá ở nến 700
        ohlc, idle = hush(ohlc, idle)
        fine = build.write("SOL", "5m", 1597104000000, *random_candles(1500), 0)
        meta = build.write("SOL", "5m", 1597104000000, ohlc, idle, 0)
        self.assertLess(meta["blocks"][0]["bytes"], 0.93 * fine["blocks"][0]["bytes"])
        self.assertLess(meta["blocks"][1]["bytes"], 0.7 * fine["blocks"][1]["bytes"])
        a, b = build.read(meta["blocks"])
        np.testing.assert_array_equal(a, ohlc)
        np.testing.assert_array_equal(b, idle)
        self.assertEqual((meta["count"], meta["close"], meta["end"]), (1500, ohlc[-1, 3], 1597104000000 + 1500 * 300000))

    def test_price_above_float32(self):
        """BTC vượt 167.772,16 USD: vẫn phải dựng được kho. Chỉ dừng khi giá vượt sức chứa của định dạng tệp."""
        ohlc, idle = random_candles(300)
        ohlc += 2**24 - 5_000_000
        self.assertTrue((ohlc.astype(np.float32).astype(np.int64) != ohlc).any())
        a, b = build.read(build.write("BTC", "1h", 0, ohlc, idle, 0)["blocks"])
        np.testing.assert_array_equal(a, ohlc)
        np.testing.assert_array_equal(b, idle)
        with self.assertRaises(AssertionError):
            build.write("BTC", "1h", 0, ohlc + 2**31, idle, 0)

    def test_seam_candle_is_noted(self):
        """Nến BTC chứa lúc đổi từ Bitstamp sang Binance không gộp được từ nến nhỏ hơn, nên danh mục phải ghi lại nó."""
        for tf, seam in (("4h", False), ("1h", False), ("6h", True), ("1d", True), ("1w", True), ("1M", True)):
            k = 30 if tf != "1M" else 5
            at = int(build.slot(tf, build.SWITCH - 1))  # ô cuối cùng còn nến Bitstamp
            ohlc, idle = random_candles(k + 40)
            meta = build.write("BTC", tf, build.slot_time(tf, at - k + 1), ohlc, idle, k)
            self.assertEqual(meta.get("seam"), ohlc[k - 1].tolist() if seam else None, tf)

    def test_every_timeframe_stops_at_the_same_moment(self):
        """Hỏi 15 khung mất vài chục giây; nếu khung nào cũng lấy tới lúc được hỏi thì khung lớn dài hơn khung nhỏ và không gộp được từ đó."""
        now = 1798049113000
        rows = lambda step: [[t, "1", "1", "1", "1", "1", t + step - 1] for t in range(now // step * step - 5 * step, now + 3 * step, step)]
        for step in (60000, 300000, 3600000):
            with mock.patch.object(build, "ask", return_value=rows(step)):
                t, _, _ = build.api_klines("ETH", "1m", 0, until=now)
            self.assertEqual(int(t[-1]) + step, (now - build.MIN) // step * step)

    def test_bad_archive_days_come_from_api(self):
        """Tệp lưu trữ có một ngày sai, một nến thiếu và một nến lệch lưới: lấy lại đúng những chỗ đó từ API."""
        t = build.slot_time("1h", build.slot("1h", 1608422400000)) + np.arange(96) * 60 * build.MIN  # 20-23/12/2020
        right, idle = random_candles(96)
        wrong, at, asked = right.copy(), t.copy(), []
        wrong[24:48], at[60] = 1, t[60] + 7000
        have = np.arange(96) != 70

        def api(asset, tf, a, b=None, until=None):
            asked.append((a, b))
            k = (t >= a) & (t < (b or 0))
            return t[k], right[k], idle[k]

        with mock.patch.multiple(build, BAD_DAYS=["2020-12-21"], api_klines=api, binance_archive=lambda *_: (at[have], wrong[have], idle[have])):
            start, ohlc, quiet, switch, filled = build.series("SOL", "1h")
        self.assertEqual((start, switch, filled), (t[0], 0, 0))
        np.testing.assert_array_equal(ohlc, right)
        np.testing.assert_array_equal(quiet, idle)
        self.assertEqual(sorted(a for a in asked if a[0] and a[1]), [(t[24], t[48]), (t[60], t[61]), (t[70], t[71])])

    def test_update_equals_full_build(self):
        """Nối thêm nến, có chỗ hổng và vắt sang khối mới, phải ra đúng bằng dựng lại từ đầu."""
        ohlc, idle = random_candles(2100)
        for tf, start in (("5m", 1597104000000), ("3d", 1597104000000), ("1M", 1596240000000)):
            t = np.array([build.slot_time(tf, build.slot(tf, start, start) + k, start) for k in range(2100)])
            for have in (940, 1950):  # nối sang khối thứ hai, rồi sang khối thứ ba
                new = np.r_[have + 1 : 2100]  # sàn không có nến ở ô đầu tiên sau kho
                full, quiet = ohlc.copy(), idle.copy()
                quiet[have] = True
                hush(full, quiet)
                want = build.write("SOL", tf, start, full, quiet, 0)
                files = {b["file"]: (build.OUT / b["file"]).read_bytes() for b in want["blocks"]}
                old = build.write("SOL", tf, start, ohlc[:have], idle[:have], 0)
                with mock.patch.object(build, "api_klines", return_value=(t[new], full[new], idle[new])):
                    _, _, got, _ = build.update("SOL", tf, old)
                self.assertEqual(got, want, (tf, have))
                self.assertEqual({b["file"]: (build.OUT / b["file"]).read_bytes() for b in got["blocks"]}, files)


if __name__ == "__main__":
    unittest.main()
