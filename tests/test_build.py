import pathlib
import sys
import unittest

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

    def test_densify_marks_gaps(self):
        out, idle, filled = build.densify(np.array([3, 5]), np.array([[1, 2, 1, 2], [4, 4, 4, 4]]), np.array([False, False]))
        self.assertEqual(out.tolist(), [[1, 2, 1, 2], [2, 2, 2, 2], [4, 4, 4, 4]])
        self.assertEqual((idle.tolist(), filled), ([False, True, False], 1))


if __name__ == "__main__":
    unittest.main()
