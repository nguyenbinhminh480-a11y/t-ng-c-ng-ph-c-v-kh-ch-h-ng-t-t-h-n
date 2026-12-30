"""Kiểm thử bộ mã hoá/giải mã rANS (Codec) và gộp khung (Resample)."""
from __future__ import annotations

import json
import pathlib
import shutil
import subprocess
import unittest
from unittest import mock

import build
import codec
import numpy as np

from tests.py.common import random_candles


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
        with self.assertRaisesRegex(ValueError, "sức chứa"):  # số này mà bị cắt còn 32 bit thì lại thành giá hợp lệ (kể cả dưới python3 -O)
            codec.encode(np.array([[10, 10, 10, 10]]) + 2**32, np.array([False]))

    def test_broken_file(self):
        ohlc, idle = random_candles(50)
        data = bytearray(codec.encode(ohlc, idle))
        data[40] ^= 1
        with self.assertRaisesRegex(ValueError, "hỏng"):
            codec.decode(bytes(data))

    def test_decode_rejects_truncated_subprocess_payload(self):
        for raw, pat in (
            (b"", "cắt cụt"),
            (b"\x01\x00", "cắt cụt"),
            (b"\x00\x00\x00\x00", "kích thước"),
            (b"\x02\x00\x00\x00" + b"\x00" * 10, "kích thước"),
        ):
            with mock.patch.object(codec, "_node", return_value=raw), self.assertRaisesRegex(ValueError, pat):
                codec.decode(b"dummy")

    def test_cross_language_codec_parity(self):
        """So chéo từng bit tools/codec.py <-> tools/codec.mjs <-> web/js/core/codec.js trên các vector biên và từ chối đầu vào lỗi dưới -O."""
        most = 2**30 - 1
        step_rows = []
        step_idle = []
        for idx, unit in enumerate((1, 10, 100, 1000, 10000, 1)):
            for j in range(10):
                base = (1000 + idx * 50 + j) * unit
                o = base
                c = base + (unit if j % 2 == 0 else -unit)
                h = max(o, c) + unit
                l = max(1, min(o, c) - unit)
                step_rows.append([o, h, l, c])
                step_idle.append(False)
                if j == 5:
                    step_rows.append([c, c, c, c])
                    step_idle.append(True)
        vectors = {
            "dust_live": (np.array([[1, 1, 1, 1]], np.int64), np.array([False])),
            "dust_idle": (np.array([[1, 1, 1, 1]], np.int64), np.array([True])),
            "most_flat": (np.array([[most, most, most, most]], np.int64), np.array([False])),
            "most_span": (np.array([[1, most, 1, most], [most, most, 1, 1]], np.int64), np.array([False, False])),
            "all_idle": (np.array([[100, 100, 100, 100]] * 50, np.int64), np.ones(50, bool)),
            "all_idle_most": (np.array([[most, most, most, most]] * 25, np.int64), np.ones(25, bool)),
            "single_candle": (np.array([[12345, 13000, 12000, 12500]], np.int64), np.array([False])),
            "step_change": (np.array(step_rows, np.int64), np.array(step_idle, bool)),
        }
        payload = []
        for name, (ohlc, idle) in vectors.items():
            py_bytes = codec.encode(ohlc, idle)
            payload.append({
                "name": name,
                "ohlc": ohlc.tolist(),
                "idle": idle.astype(int).tolist(),
                "py_hex": py_bytes.hex(),
            })
        root = pathlib.Path(__file__).resolve().parent.parent.parent
        script = (
            "import { encode } from './tools/codec.mjs';\n"
            "import { decode } from './web/js/core/codec.js';\n"
            "import { readFileSync } from 'node:fs';\n"
            "const items = JSON.parse(readFileSync(0, 'utf8'));\n"
            "const out = items.map(it => {\n"
            "  const n = it.ohlc.length;\n"
            "  const px = Int32Array.from(it.ohlc.flat());\n"
            "  const idle = Uint8Array.from(it.idle);\n"
            "  const mjs = encode({ n, px, idle });\n"
            "  const pyBuf = Buffer.from(it.py_hex, 'hex');\n"
            "  const web = decode(pyBuf);\n"
            "  return { name: it.name, mjs_hex: Buffer.from(mjs).toString('hex'), web_n: web.n, web_px: Array.from(web.px), web_idle: Array.from(web.idle) };\n"
            "});\n"
            "const rejected = [[0, 0, 0, 0], [-1, -1, -1, -1], [2 ** 30, 2 ** 30, 2 ** 30, 2 ** 30]].map(row => {\n"
            "  try { encode({ n: 1, px: Int32Array.from(row), idle: Uint8Array.from([0]) }); return false; }\n"
            "  catch { return true; }\n"
            "});\n"
            "console.log(JSON.stringify({ out, rejected }));\n"
        )
        node = shutil.which("node")
        if node is None:
            self.fail("không tìm thấy lệnh node trong PATH")
        res = subprocess.run(
            [node, "--input-type=module", "-e", script],
            input=json.dumps(payload).encode(),
            capture_output=True,
            cwd=root,
            check=True,
        )
        got = json.loads(res.stdout.decode())
        self.assertEqual(got["rejected"], [True, True, True])
        for item in got["out"]:
            name = item["name"]
            ohlc, idle = vectors[name]
            py_bytes = codec.encode(ohlc, idle)
            self.assertEqual(py_bytes.hex(), item["mjs_hex"], f"encoded mismatch on {name}")
            self.assertEqual(item["web_n"], len(ohlc), name)
            np.testing.assert_array_equal(np.array(item["web_px"], np.int64).reshape(-1, 4), ohlc)
            np.testing.assert_array_equal(np.array(item["web_idle"], bool), idle)
            py_o, py_i = codec.decode(bytes.fromhex(item["mjs_hex"]))
            np.testing.assert_array_equal(py_o, ohlc)
            np.testing.assert_array_equal(py_i, idle)

        # Từ chối đầu vào lỗi ở Python (kể cả khi chạy python3 -O)
        bad_cases = [
            (np.empty((0, 4), np.int64), np.empty(0, bool)),
            (np.array([[float("nan"), 1, 1, 1]]), np.array([False])),
            (np.array([[float("inf"), 1, 1, 1]]), np.array([False])),
            (np.array([[float("-inf"), 1, 1, 1]]), np.array([False])),
            (np.array([[1.5, 2.0, 1.0, 1.5]]), np.array([False])),
            (np.array([[0, 0, 0, 0]], np.int64), np.array([False])),
            (np.array([[-1, -1, -1, -1]], np.int64), np.array([False])),
            (np.array([[most + 1, most + 1, most + 1, most + 1]], np.int64), np.array([False])),
            (np.array([[10, 10, 10, 10]], np.int64) + 2**32, np.array([False])),
            (np.array([[1, 1, 1, 1]], np.int64), np.array([False, True])),
            (np.array([[True, True, True, True]]), np.array([False])),
        ]
        for bad_ohlc, bad_idle in bad_cases:
            with self.assertRaises(ValueError, msg=f"phải từ chối {bad_ohlc!r}"):
                codec.encode(bad_ohlc, bad_idle)

    def test_rejects_invalid_idle_values_and_dtypes(self):
        one = np.array([[10, 10, 10, 10]], np.int64)
        for bad_idle in (
            [2],
            [-1],
            np.array([-1], np.int64),
            np.array([255], np.uint8),
            [0.5],
            [0.0],
            [1 + 0j],
            ["0"],
            np.array([10**50], dtype=object),
        ):
            with self.assertRaises(ValueError, msg=f"phải từ chối idle={bad_idle!r}"):
                codec.encode(one, bad_idle)
        # Các kiểu hợp lệ (bool, số nguyên 0/1) vẫn mã hoá đúng
        for good_idle in ([True], [0], [1], np.array([1], np.uint8)):
            o, i = codec.decode(codec.encode(one, good_idle))
            np.testing.assert_array_equal(o, one)
            self.assertEqual(i.tolist(), [bool(good_idle[0])])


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
