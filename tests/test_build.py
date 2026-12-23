import pathlib
import sys
import tempfile
import unittest
from unittest import mock

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools"))
import build  # noqa: E402
import codec  # noqa: E402


def random_candles(n, seed=1):
    r = np.random.default_rng(seed)
    o = 5_000_000 + np.cumsum(r.integers(-900_000, 900_000, n) // 100)
    c = o + r.integers(-30_000, 30_000, n)
    h = np.maximum(o, c) + r.integers(0, 20_000, n)
    l = np.minimum(o, c) - r.integers(0, 20_000, n)
    return np.stack([o, h, l, c], 1), r.random(n) < 0.1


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
        with self.assertRaises(AssertionError):
            codec.encode(np.array([[10, 9, 8, 10]]), np.array([False]))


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

    def test_tick_size_is_per_block(self):
        ohlc, idle = random_candles(1500)
        ohlc[1100:] = ohlc[1100:] // 100 * 100  # sàn tăng bước giá trong khối thứ hai
        ohlc[1000:1100] = ohlc[1100:1200]
        meta = build.write("SOL", "5m", 1597104000000, ohlc, idle, 0)
        self.assertEqual([b.get("unit", 1) for b in meta["blocks"]], [1, 100])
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

    def test_bad_archive_days_come_from_api(self):
        """Tệp lưu trữ có một ngày sai, một nến thiếu và một nến lệch lưới: lấy lại đúng những chỗ đó từ API."""
        t = build.slot_time("1h", build.slot("1h", 1608422400000)) + np.arange(96) * 60 * build.MIN  # 20-23/12/2020
        right, idle = random_candles(96)
        wrong, at, asked = right.copy(), t.copy(), []
        wrong[24:48], at[60] = 1, t[60] + 7000
        have = np.arange(96) != 70

        def api(asset, tf, a, b=None):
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
                full[have], quiet[have] = ohlc[have - 1, 3], True
                want = build.write("SOL", tf, start, full, quiet, 0)
                files = {b["file"]: (build.OUT / b["file"]).read_bytes() for b in want["blocks"]}
                old = build.write("SOL", tf, start, ohlc[:have], idle[:have], 0)
                with mock.patch.object(build, "api_klines", lambda *a: (t[new], ohlc[new], idle[new])):
                    _, _, got, _ = build.update("SOL", tf, old)
                self.assertEqual(got, want, (tf, have))
                self.assertEqual({b["file"]: (build.OUT / b["file"]).read_bytes() for b in got["blocks"]}, files)


if __name__ == "__main__":
    unittest.main()
