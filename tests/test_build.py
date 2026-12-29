import datetime
import email.utils
import hashlib
import json
import pathlib
import shutil
import stat
import subprocess
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools"))
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "tools" / "kernel"))
import build
import codec
import fetch
import rust_agent_gate
import vendor
import verify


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


def make_zip(path, entries):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for name, data in entries:
            z.writestr(name, data)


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
        root = pathlib.Path(__file__).resolve().parent.parent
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
        with self.assertRaises(ValueError):  # nhiều giá lẻ hơn mức khai báo: phải dừng kể cả khi chạy với python3 -O
            build.units("BTC", np.array([[1.001, 1.002, 1.003]]))

    def test_tick_size_saves_space(self):
        """Bước giá đổi ở đâu cũng được, kể cả giữa khối: phần sau đó phải nhẹ đi."""
        ohlc, idle = random_candles(1500)
        ohlc = ohlc // np.where(np.arange(1500) < 700, 1, 100)[:, None] * np.where(np.arange(1500) < 700, 1, 100)[:, None]  # sàn tăng bước giá ở nến 700
        ohlc, idle = hush(ohlc, idle)
        raw_ohlc, raw_idle = random_candles(1500)
        fine = build.write("SOL", "5m", 1597104000000, raw_ohlc, raw_idle, 0)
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
        with self.assertRaises(ValueError):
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

        def api(_asset, _tf, a, b=None, _until=None):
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


class UnitsAndUpdate(unittest.TestCase):
    """Kiểm H-3 (units) và H-4 (update bảo toàn seam, khớp manifest, ghi tạm nguyên tử)."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        for k, v in {"OUT": self.root, "BLOCK": 1000, "OVERLAP": 60}.items():
            p = mock.patch.object(build, k, v)
            p.start()
            self.addCleanup(p.stop)

    def test_units_rejects_nan_inf_zero_negative_and_overflow(self):
        for bad in (
            [[float("nan")]],
            [[float("inf")]],
            [[float("-inf")]],
            [[0.0]],
            [[-1.0]],
            [[0.0001]],  # BTC có 2 số lẻ -> làm tròn thành 0 < 1
            [[(build.MOST + 1) / 100]],  # đúng 2**30
            [[1e308]],  # tràn khi nhân bước giá
            [True],
            [[True, False]],
        ):
            with self.assertRaises(ValueError, msg=f"phải từ chối {bad}"):
                build.units("BTC", np.array(bad))
        # Biên hợp lệ: 1 và MOST
        self.assertEqual(build.units("LINK", np.array([[0.0001]])).tolist(), [[1]])
        self.assertEqual(build.units("BTC", np.array([[build.MOST / 100]])).tolist(), [[build.MOST]])
        # Bảo toàn 2 ngoại lệ lịch sử nhưng chặn từ giá thứ 3 trở lên (kể cả khi chạy python3 -O)
        self.assertEqual(build.units("BTC", np.array([[1.001, 1.002]])).tolist(), [[100, 100]])
        with self.assertRaises(ValueError):
            build.units("BTC", np.array([[1.001, 1.002, 1.003]]))
        self.assertEqual(build.units("BTC", np.empty((0, 4))).shape, (0, 4))

    def test_update_preserves_seam_across_3_blocks(self):
        tf = "6h"
        switch = 30  # nhỏ hơn BLOCK (1000) -> khi có 3 khối (last >= 1), full[:pad] toàn số 0
        at = int(build.slot(tf, build.SWITCH - 1))
        start = build.slot_time(tf, at - switch + 1)
        ohlc, idle = random_candles(2100, seed=7)
        old = build.write("BTC", tf, start, ohlc[:2050], idle[:2050], switch, store_blocks=True)
        self.assertEqual(len(old["blocks"]), 3)
        want_seam = ohlc[switch - 1].tolist()
        self.assertEqual(old["seam"], want_seam)
        t_new = np.array([build.slot_time(tf, build.slot(tf, start, start) + k, start) for k in range(2050, 2100)])
        with mock.patch.object(build, "api_klines", return_value=(t_new, ohlc[2050:], idle[2050:])):
            _, _, got, _ = build.update("BTC", tf, old)
        self.assertEqual(got["seam"], want_seam)
        self.assertEqual(got["count"], 2100)
        self.assertEqual(got["idle"], int(idle.sum()))
        self.assertEqual(got["close"], int(ohlc[-1, 3]))

    def test_format2_derived_write_and_update_preserves_seam(self):
        tf = "6h"
        switch = 10
        at = int(build.slot(tf, build.SWITCH - 1))
        start = build.slot_time(tf, at - switch + 1)
        ohlc, idle = random_candles(60, seed=19)
        old = build.write("BTC", tf, start, ohlc[:40], idle[:40], switch)
        self.assertEqual(old["derivedFrom"], "1h")
        self.assertEqual(old["blocks"], [])
        self.assertEqual(old["seam"], ohlc[switch - 1].tolist())
        self.assertFalse((self.root / "btc" / "6h-00.bin").exists())
        t_new = np.array([build.slot_time(tf, build.slot(tf, start, start) + k, start) for k in range(40, 60)])
        with mock.patch.object(build, "api_klines", return_value=(t_new, ohlc[40:], idle[40:])):
            _, _, got, _ = build.update("BTC", tf, old)
        self.assertEqual(got["derivedFrom"], "1h")
        self.assertEqual(got["blocks"], [])
        self.assertEqual(got["seam"], ohlc[switch - 1].tolist())
        self.assertEqual(got["count"], 60)
        self.assertEqual(got["close"], int(ohlc[-1, 3]))
        self.assertEqual(got["idle"], int(idle.sum()))

    def test_update_rejects_manifest_mismatch_and_invalid_seam(self):
        ohlc, idle = random_candles(120, seed=3)
        meta = build.write("ETH", "1h", 1597104000000, ohlc, idle, 0)
        mpath = self.root / "manifest.json"
        for field, bad_val in (
            ("format", build.FORMAT + 1),
            ("format", True),
            ("block", build.BLOCK + 1),
            ("block", True),
            ("overlap", build.OVERLAP + 1),
            ("overlap", True),
        ):
            bad_man = {"format": build.FORMAT, "block": build.BLOCK, "overlap": build.OVERLAP, "assets": {}}
            bad_man[field] = bad_val
            mpath.write_text(json.dumps(bad_man))
            with self.assertRaisesRegex(ValueError, field):
                build.load_manifest(mpath, check_compat=True)
            with self.assertRaisesRegex(ValueError, field):
                build.update("ETH", "1h", meta, manifest=bad_man)
        # seam bất ngờ (kể cả null) trên chuỗi không có điểm đổi sàn
        for bad_seam in ([100, 110, 90, 105], None):
            bad_meta = {**meta, "seam": bad_seam}
            with self.assertRaisesRegex(ValueError, "seam"):
                build.update("ETH", "1h", bad_meta)
        # thiếu seam trên chuỗi BTC 6h có điểm đổi sàn
        at = int(build.slot("6h", build.SWITCH - 1))
        btc_meta = build.write("BTC", "6h", build.slot_time("6h", at - 9), ohlc[:30], idle[:30], 10)
        no_seam = {k: v for k, v in btc_meta.items() if k != "seam"}
        with self.assertRaisesRegex(ValueError, "seam"):
            build.update("BTC", "6h", no_seam)

    def test_commit_staged_replaces_manifest_last_and_rolls_back(self):
        ohlc, idle = random_candles(120, seed=5)
        old_meta = build.write("ETH", "1h", 1597104000000, ohlc[:60], idle[:60], 0)
        old_file = self.root / old_meta["blocks"][0]["file"]
        old_bytes = old_file.read_bytes()
        mpath = self.root / "manifest.json"
        old_man = {"format": build.FORMAT, "block": build.BLOCK, "overlap": build.OVERLAP, "assets": {"ETH": {"digits": 2, "tf": {"1h": old_meta}}}}
        mpath.write_text(json.dumps(old_man))
        stage = self.root / ".stage-test"
        new_meta = build.write("ETH", "1h", 1597104000000, ohlc, idle, 0, stage=stage)
        # Lỗi khi ghi manifest phải hoàn nguyên tệp .bin cũ
        with mock.patch.object(build, "save", side_effect=OSError("đĩa đầy")), self.assertRaises(OSError):
            build._commit_staged(stage, mpath, [("ETH", "1h", new_meta)], {"ETH": {"tf": {"1h": old_meta}}})
        self.assertEqual(old_file.read_bytes(), old_bytes)
        self.assertEqual(json.loads(mpath.read_text()), old_man)
        # Khi thành công thì cả .bin và manifest đều cập nhật khớp nhau
        new_meta = build.write("ETH", "1h", 1597104000000, ohlc, idle, 0, stage=stage)
        out = build._commit_staged(stage, mpath, [("ETH", "1h", new_meta)], {"ETH": {"tf": {"1h": old_meta}}})
        self.assertEqual(out["assets"]["ETH"]["tf"]["1h"]["count"], 120)
        saved_block = json.loads(mpath.read_text())["assets"]["ETH"]["tf"]["1h"]["blocks"][0]
        self.assertEqual(saved_block["hash"], codec.stamp(old_file.read_bytes()))
        self.assertEqual(saved_block["bytes"], len(old_file.read_bytes()))
        # _commit_staged dùng manifest_path.parent thay vì biến toàn cục OUT
        with tempfile.TemporaryDirectory() as other_dir:
            alt_root = pathlib.Path(other_dir)
            alt_stage = alt_root / ".stage"
            alt_mpath = alt_root / "manifest.json"
            alt_meta = build.write("ETH", "1h", 1597104000000, ohlc, idle, 0, stage=alt_stage)
            build._commit_staged(alt_stage, alt_mpath, [("ETH", "1h", alt_meta)], {})
            self.assertTrue((alt_root / alt_meta["blocks"][0]["file"]).exists())
            self.assertTrue(alt_mpath.exists())


class ArchiveAndApi(unittest.TestCase):
    """Kiểm M-1 (binance_archive) và M-2 (api_klines)."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.cache = pathlib.Path(tmp.name)
        p = mock.patch.object(build, "CACHE", self.cache)
        p.start()
        self.addCleanup(p.stop)

    def _zip_csv(self, asset, tf, filename, lines, member="data.csv"):
        path = self.cache / "binance" / f"{asset}USDT" / tf / filename
        make_zip(path, [(member, "\n".join(lines).encode())])
        return path

    def test_binance_archive_microseconds_mixed_and_unsorted(self):
        t_ms = 1735689540000
        t_us = 1735689600000000
        # Trộn ms và µs, cố ý đảo thứ tự; close_time µs kết thúc bằng 999 như Binance thật từ 2025
        self._zip_csv("BTC", "1m", "2024-12.zip", [
            f"{t_ms},100.00,105.00,99.00,102.00,10.5,{t_ms + 59999},1050.0,12,5.0,500.0,0",
        ])
        self._zip_csv("BTC", "1m", "2025-01.zip", [
            f"{t_us + 60_000_000},103.00,104.00,101.00,102.00,0.0,{t_us + 119_999_999},0.0,0,0,0,0",
            f"{t_us},102.00,106.00,100.00,103.00,3.2,{t_us + 59_999_999},320.0,4,1.0,100.0,0",
        ])
        t, px, idle = build.binance_archive("BTC", "1m")
        self.assertEqual(t.tolist(), [t_ms, 1735689600000, 1735689660000])
        self.assertEqual(idle.tolist(), [False, False, True])
        self.assertEqual(px[0].tolist(), [10000, 10500, 9900, 10200])

    def test_binance_archive_timestamp_boundaries_and_sub_ms(self):
        # Đúng 10**14 giữ nguyên đơn vị ms
        self._zip_csv("ETH", "1m", "a.zip", [f"{10**14},10,11,9,10,1,{10**14 + 59999},10,1,0,0,0"])
        t, _, _ = build.binance_archive("ETH", "1m")
        self.assertEqual(t.tolist(), [10**14])
        # 10**14 + 1 (> 1e14, không chia hết 1000) bị từ chối
        self._zip_csv("ETH", "1m", "a.zip", [f"{10**14 + 1},10,11,9,10,1,{10**14 + 59999},10,1,0,0,0"])
        with self.assertRaisesRegex(ValueError, "micro giây"):
            build.binance_archive("ETH", "1m")
        # 10**14 + 1000 chia hết 1000 -> đổi đúng sang ms
        self._zip_csv("ETH", "1m", "a.zip", [f"{10**14 + 1000},10,11,9,10,1,{10**14 + 60999},10,1,0,0,0"])
        t, _, _ = build.binance_archive("ETH", "1m")
        self.assertEqual(t.tolist(), [10**11 + 1])
        # Lệch đơn vị open/close cả hai chiều
        self._zip_csv("ETH", "1m", "a.zip", [f"{1735689600000000},10,11,9,10,1,{1735689659999},10,1,0,0,0"])
        with self.assertRaisesRegex(ValueError, "lệch đơn vị"):
            build.binance_archive("ETH", "1m")
        self._zip_csv("ETH", "1m", "a.zip", [f"{1735689600000},10,11,9,10,1,{1735689659999999},10,1,0,0,0"])
        with self.assertRaisesRegex(ValueError, "lệch đơn vị"):
            build.binance_archive("ETH", "1m")

    def test_binance_archive_empty_duplicate_and_bad_rows(self):
        self._zip_csv("ETH", "1m", "empty.zip", [])
        t, px, idle = build.binance_archive("ETH", "1m")
        self.assertEqual((len(t), px.shape, len(idle)), (0, (0, 4), 0))
        with self.assertRaisesRegex(ValueError, "rỗng"):
            build.series("ETH", "1m")
        # Trùng timestamp
        self._zip_csv("ETH", "1m", "empty.zip", [
            "1700000000000,10,11,9,10,1,1700000059999,10,1",
            "1700000000000,10,11,9,10,1,1700000059999,10,1",
        ])
        with self.assertRaisesRegex(ValueError, "trùng"):
            build.binance_archive("ETH", "1m")
        bad_rows = [
            "1700000000000,10,11,9,10,-1,1700000059999,10,1",  # volume âm
            "1700000000000,10,11,9,10,1,1700000059999,-1,1",  # quote_volume âm
            "1700000000000,10,11,9,10,1,1700000059999,10,-1",  # trades âm
            "1700000000000,10,11,9,10,1,1700000000000,10,1",  # close_time == open_time
            "1700000000000.0,10,11,9,10,1,1700000059999,10,1",  # float timestamp
            "1700000000000,NaN,11,9,10,1,1700000059999,10,1",  # NaN OHLC
            "1700000000000,10,9,11,10,1,1700000059999,10,1",  # high < low
            "\u0661\u0667\u0660\u0660\u0660\u0660\u0660\u0660\u0660\u0660\u0660\u0660\u0660,10,11,9,10,1,1700000059999,10,1",  # chữ số Unicode không phải ASCII
        ]
        for row in bad_rows:
            self._zip_csv("ETH", "1m", "empty.zip", [row])
            with self.assertRaises(ValueError, msg=row):
                build.binance_archive("ETH", "1m")

    def test_binance_archive_bad_zip_guards(self):
        zpath = self.cache / "binance" / "ETHUSDT" / "1m" / "bad.zip"
        make_zip(zpath, [("a.csv", b"1"), ("b.csv", b"2")])
        with self.assertRaisesRegex(ValueError, "đúng 1 tệp"):
            build.binance_archive("ETH", "1m")
        for member in ("../evil.csv", "/abs.csv", "a/../../b.csv"):
            make_zip(zpath, [(member, b"")])
            with self.assertRaisesRegex(ValueError, "không an toàn"):
                build.binance_archive("ETH", "1m")
        with zipfile.ZipFile(zpath, "w") as z:
            info = zipfile.ZipInfo("link.csv")
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            z.writestr(info, b"/etc/passwd")
        with self.assertRaisesRegex(ValueError, "không an toàn"):
            build.binance_archive("ETH", "1m")
        make_zip(zpath, [("ok.csv", b"1700000000000,10,11,9,10,1,1700000059999")])
        with mock.patch.object(build, "MAX_ZIP_BYTES", 10), self.assertRaisesRegex(ValueError, "quá lớn|vượt trần"):
            build.binance_archive("ETH", "1m")

    def test_series_sorts_unsorted_archive_before_diff(self):
        t0 = build.slot_time("1h", build.slot("1h", 1608422400000))
        t = t0 + np.arange(5) * 60 * build.MIN
        px = np.array([[100, 110, 90, 105]] * 5)
        idle = np.zeros(5, bool)
        rev = np.array([4, 2, 0, 3, 1])
        asked = []

        def api(_asset, _tf, a, b=None, _until=None):
            asked.append((a, b))
            return np.empty(0, np.int64), np.empty((0, 4), np.int64), np.empty(0, bool)

        with mock.patch.multiple(build, BAD_DAYS=[], api_klines=api, binance_archive=lambda *_: (t[rev], px[rev], idle[rev])):
            start, ohlc, _, _, filled = build.series("SOL", "1h")
        self.assertEqual((start, len(ohlc), filled), (t0, 5, 0))
        self.assertEqual([a for a in asked if a[0] and a[1]], [])

    def test_api_klines_validation_and_non_progress_guard(self):
        now = 1798049113000
        good = lambda t: [t, "10", "11", "9", "10", "5", t + 59999, "50", 3]
        bad_pages = [
            {"not": "a list"},
            [[1700000000000, "NaN", "11", "9", "10", "1", 1700000059999]],
            [[1700000000000, "Inf", "11", "9", "10", "1", 1700000059999]],
            [[1700000000000, "0", "11", "9", "10", "1", 1700000059999]],
            [[1700000000000, "-1", "11", "9", "10", "1", 1700000059999]],
            [[1700000000000, "10", "9", "11", "10", "1", 1700000059999]],
            [[1700000000000, "10", "11", "9", "10", "-1", 1700000059999]],
            [[1700000000000, "10", "11", "9", "10", "1", 1700000000000]],
            [[True, "10", "11", "9", "10", "1", 1700000059999]],
            [good(1700000000000), good(1700000000000)],
            [good(1700000060000), good(1700000000000)],
            [good(1699999940000), good(1700000000000)],  # trang đầu có nến < start dù last_t >= start
        ]
        for page in bad_pages:
            with mock.patch.object(build, "ask", return_value=page), self.assertRaises(ValueError, msg=str(page)):
                build.api_klines("ETH", "1m", 1700000000000, until=now)
        # Trang đầy 1000 nến không tiến tới at -> phải dừng bằng ValueError thay vì lặp vô hạn
        page1 = [good(1700000000000 + i * 60000) for i in range(1000)]
        with mock.patch.object(build, "ask", side_effect=[page1, page1]), self.assertRaisesRegex(ValueError, "không tiến"):
            build.api_klines("ETH", "1m", 1700000000000, until=now)


class VerifyChecks(unittest.TestCase):
    """Kiểm H-2: verify.load(), phủ đủ đuôi 1m hằng ngày, --since/--tail và cảnh báo biên giá."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = pathlib.Path(tmp.name)
        for p in (
            mock.patch.object(build, "OUT", self.root),
            mock.patch.object(build, "BLOCK", 1000),
            mock.patch.object(build, "OVERLAP", 60),
            mock.patch.object(verify, "OUT", self.root),
            mock.patch.object(verify, "BLOCK", 1000),
            mock.patch.object(verify, "OVERLAP", 60),
        ):
            p.start()
            self.addCleanup(p.stop)

    def test_load_catches_tampered_metadata_and_blocks(self):
        ohlc, idle = random_candles(1200, seed=11)
        meta = build.write("ETH", "1h", 1597104000000, ohlc, idle, 0)
        got_o, got_i = verify.load("ETH", "1h", meta)
        np.testing.assert_array_equal(got_o, ohlc)
        np.testing.assert_array_equal(got_i, idle)

        # Sai bytes, sai hash, sai tổng idle
        bad_bytes = {**meta, "blocks": [{**meta["blocks"][0], "bytes": meta["blocks"][0]["bytes"] + 1}, meta["blocks"][1]]}
        with self.assertRaisesRegex(ValueError, "kích thước"):
            verify.load("ETH", "1h", bad_bytes)
        bad_hash = {**meta, "blocks": [{**meta["blocks"][0], "hash": "00" * 8}, meta["blocks"][1]]}
        with self.assertRaisesRegex(ValueError, "mã băm"):
            verify.load("ETH", "1h", bad_hash)
        bad_idle = {**meta, "idle": meta["idle"] + 1}
        with self.assertRaisesRegex(ValueError, "tổng cờ idle"):
            verify.load("ETH", "1h", bad_idle)
        # Chặn path traversal / đường dẫn tuyệt đối / backslash trong b['file']
        for bad_file in ("../outside.bin", "/abs.bin", "eth\\1h-00.bin"):
            bad_path_meta = {**meta, "blocks": [{**meta["blocks"][0], "file": bad_file}, meta["blocks"][1]]}
            with self.assertRaisesRegex(ValueError, "không an toàn"):
                verify.load("ETH", "1h", bad_path_meta)
        # Chặn bool cho idle/count/binanceFrom
        one_idle = np.zeros(10, bool)
        one_idle[1] = True
        o10, i10 = hush(ohlc[:10].copy(), one_idle)
        m10 = build.write("SOL", "1h", 1597104000000, o10, i10, 0)
        for field in ("idle", "count", "binanceFrom"):
            with self.assertRaisesRegex(ValueError, "số nguyên"):
                verify.load("SOL", "1h", {**m10, field: True})
        # Phần chồng bị cắt cụt (k=1 khi OVERLAP=60)
        partial_b0 = codec.encode(ohlc[:1001], idle[:1001])
        partial_path = self.root / meta["blocks"][0]["file"]
        orig_b0 = partial_path.read_bytes()
        try:
            partial_path.write_bytes(partial_b0)
            partial_meta = {
                **meta,
                "blocks": [
                    {**meta["blocks"][0], "bytes": len(partial_b0), "hash": codec.stamp(partial_b0)},
                    meta["blocks"][1],
                ],
            }
            with self.assertRaisesRegex(ValueError, "phần chồng"):
                verify.load("ETH", "1h", partial_meta)
        finally:
            partial_path.write_bytes(orig_b0)

        # Sai cờ idle ở phần chồng giữa 2 khối
        real_decode = codec.decode

        def flip_overlap_idle(raw):
            o, i = real_decode(raw)
            if len(o) == 1060:
                i = i.copy()
                i[1000] = ~i[1000]
            return o, i

        with mock.patch.object(verify.codec, "decode", side_effect=flip_overlap_idle), self.assertRaisesRegex(ValueError, "cờ idle giữa hai khối"):
            verify.load("ETH", "1h", meta)

        # Giá OHLC không hợp lệ và nến idle không phẳng
        with self.assertRaisesRegex(ValueError, "ngoài khoảng"):
            verify._check_ohlc_and_idle("ETH", "1h", np.array([[0, 0, 0, 0]]), np.array([False]))
        with self.assertRaisesRegex(ValueError, "bao trùm"):
            verify._check_ohlc_and_idle("ETH", "1h", np.array([[10, 9, 8, 10]]), np.array([False]))
        with self.assertRaisesRegex(ValueError, "không phẳng"):
            verify._check_ohlc_and_idle("ETH", "1h", np.array([[10, 12, 9, 11], [11, 13, 10, 12]]), np.array([False, True]))

        # Kiểm seam trên BTC 6h (vật lý và dẫn xuất từ 1h)
        at = int(build.slot("6h", build.SWITCH - 1))
        btc_meta = build.write("BTC", "6h", build.slot_time("6h", at - 9), ohlc[:40], idle[:40], 10, store_blocks=True)
        verify.load("BTC", "6h", btc_meta)
        with self.assertRaisesRegex(ValueError, "thiếu metadata seam"):
            verify.load("BTC", "6h", {k: v for k, v in btc_meta.items() if k != "seam"})
        with self.assertRaisesRegex(ValueError, "seam lệch"):
            verify.load("BTC", "6h", {**btc_meta, "seam": ohlc[8].tolist()})

        # Khung dẫn xuất FORMAT 2 (blocks=[], derivedFrom='1h'): verify.load() gộp từ 1h, áp seam và bắt sai lệch
        start_1h = build.slot_time("6h", at - 9)
        h1_ohlc, h1_idle = random_candles(240, seed=29)
        h1_meta = build.write("BTC", "1h", start_1h, h1_ohlc, h1_idle, 0)
        t_1h = start_1h + np.arange(len(h1_ohlc), dtype=np.int64) * build.GRID["1h"][0]
        _, h6_ohlc, h6_idle = build.resample("6h", t_1h, h1_ohlc, h1_idle)
        h6_ohlc[9] = [5_000_000, 5_100_000, 4_900_000, 5_050_000]  # mô phỏng nến chuyển sàn seam
        h6_idle[9] = False
        h6_meta = build.write("BTC", "6h", start_1h, h6_ohlc, h6_idle, 10)
        self.assertEqual(h6_meta["blocks"], [])
        self.assertEqual(h6_meta["derivedFrom"], "1h")
        base_tuple = ("1h", h1_meta, h1_ohlc, h1_idle)
        got_6o, got_6i = verify.load("BTC", "6h", h6_meta, base=base_tuple)
        np.testing.assert_array_equal(got_6o, h6_ohlc)
        np.testing.assert_array_equal(got_6i, h6_idle)
        with self.assertRaisesRegex(ValueError, "cần dữ liệu khung nền"):
            verify.load("BTC", "6h", h6_meta)
        with self.assertRaisesRegex(ValueError, "giá đóng cuối không khớp"):
            verify.load("BTC", "6h", {**h6_meta, "close": h6_meta["close"] + 1}, base=base_tuple)

    def test_daily_tail_window_since_and_headroom_warnings(self):
        self.assertGreaterEqual(verify.DEFAULT_TAIL, 1440)
        meta = {"start": 1597104000000, "binanceFrom": 0, "count": 5000}
        starts = verify.pick_starts("1m", meta)
        covered = set()
        for st in starts:
            covered.update(range(st, min(meta["count"], st + 1000)))
        self.assertTrue(set(range(meta["count"] - 1800, meta["count"])).issubset(covered))
        # --since và --tail
        since_ms = meta["start"] + 4950 * build.MIN
        self.assertEqual(verify.pick_starts("1m", meta, since_ms=since_ms), {4950})
        self.assertEqual(verify.parse_args(["7", "SOL", "--since", "1700000000000", "--tail", "2000"]), (False, 7, 1700000000000, 2000, ["SOL"]))
        with self.assertRaisesRegex(ValueError, ">= 0"):
            verify.parse_args(["--since", "-1"])
        with self.assertRaisesRegex(ValueError, "đồng thời"):
            verify.parse_args(["all", "--since", "1000"])
        # Cảnh báo dư địa giá
        msgs = verify.headroom_warnings({
            ("LINK", "1m"): (np.array([[1, 2, 1, 2]]), np.array([False])),
            ("BTC", "1m"): (np.array([[build.MOST // 4, build.MOST // 4, build.MOST // 4, build.MOST // 4]]), np.array([False])),
            ("ETH", "1m"): (np.array([[100, 105, 95, 102]]), np.array([False])),
        })
        self.assertEqual(len(msgs), 2)
        self.assertTrue(any("LINK" in m for m in msgs))
        self.assertTrue(any("BTC" in m for m in msgs))

    def test_main_checks_manifest_compat_and_compare_validates_payload(self):
        # manifest.json sai format/block/overlap hoặc sai cấu trúc gốc bị main() chặn sớm
        mpath = self.root / "manifest.json"
        for bad_man, pat in (
            ({"format": build.FORMAT + 1, "block": build.BLOCK, "overlap": build.OVERLAP, "assets": {}}, "format"),
            ({"format": build.FORMAT, "block": build.BLOCK + 1, "overlap": build.OVERLAP, "assets": {}}, "block"),
            ({"format": build.FORMAT, "block": build.BLOCK, "overlap": build.OVERLAP + 1, "assets": {}}, "overlap"),
            ([], "cấu trúc"),
        ):
            mpath.write_text(json.dumps(bad_man))
            with mock.patch.object(sys, "argv", ["verify.py", "ETH"]), self.assertRaisesRegex(ValueError, pat):
                verify.main()

        # compare() từ chối phản hồi Binance/Bitstamp sai cấu trúc thay vì ném KeyError/TypeError
        ohlc, idle = random_candles(5, seed=2)
        meta = build.write("BTC", "1h", 1597104000000, ohlc, idle, 0)
        for bad_binance in ({"err": "oops"}, [[1597104000000, "10"]], [[True, "10", "11", "9", "10", "1"]]):
            with mock.patch.object(verify, "ask", return_value=bad_binance), self.assertRaises(ValueError):
                verify.compare("BTC", "1h", meta, ohlc, idle, 0, "binance")
        for bad_bs in ({"data": None}, {"data": {"ohlc": "not-list"}}, {"data": {"ohlc": [{"timestamp": "1597104000"}]}}):
            with mock.patch.object(verify, "ask", return_value=bad_bs), self.assertRaises(ValueError):
                verify.compare("BTC", "1h", {**meta, "binanceFrom": 5}, ohlc, idle, 0, "bitstamp")


class FetchHardening(unittest.TestCase):
    """Kiểm M-3: phân trang S3, SHA-256 CHECKSUM, Retry-After HTTP-date, save nguyên tử, Bitstamp JSON."""

    def test_s3_pagination_with_next_marker_and_last_key_fallback(self):
        page1 = b"""<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>data/spot/monthly/klines/BTCUSDT/1m/a.zip</Key></Contents><NextMarker>m1</NextMarker></ListBucketResult>"""
        page2 = b"""<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>data/spot/monthly/klines/BTCUSDT/1m/b.zip</Key></Contents><Contents><Key>data/spot/monthly/klines/BTCUSDT/1m/b.zip.CHECKSUM</Key></Contents></ListBucketResult>"""
        page3 = b"""<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>data/spot/monthly/klines/BTCUSDT/1m/c.zip</Key></Contents></ListBucketResult>"""
        called = []

        def fake_get(url):
            called.append(url)
            if "marker=m1" in url:
                return page2
            if "marker=" in url:
                return page3
            return page1

        with mock.patch.multiple(fetch, TFS=["1m"], get=fake_get):
            jobs = list(fetch.binance_jobs("BTC"))
        self.assertEqual([p.name for _, p in jobs], ["a.zip", "b.zip", "c.zip"])
        self.assertTrue(any("b.zip.CHECKSUM" in u for u in called))

    def test_verify_checksum_and_run_rejects_bad_zip_and_bad_bitstamp(self):
        payload = b"zip-content"
        digest = hashlib.sha256(payload).hexdigest()
        fetch.verify_checksum(payload, f"{digest}  a.zip\n".encode(), "a.zip")
        fetch.verify_checksum(payload, f"{digest} *a.zip\n".encode(), "a.zip")
        with self.assertRaisesRegex(ValueError, "không khớp"):
            fetch.verify_checksum(b"tampered", f"{digest}  a.zip\n".encode(), "a.zip")
        with self.assertRaisesRegex(ValueError, "sai tên"):
            fetch.verify_checksum(payload, f"{digest}  other.zip\n".encode(), "a.zip")
        with self.assertRaisesRegex(ValueError, "rỗng"):
            fetch.verify_checksum(payload, b"", "a.zip")
        with self.assertRaisesRegex(ValueError, "đúng 1 dòng"):
            fetch.verify_checksum(payload, f"{digest}  a.zip\n{'0' * 64}  evil.zip\n".encode(), "a.zip")
        with self.assertRaisesRegex(ValueError, "định dạng"):
            fetch.verify_checksum(payload, f"{digest} EXTRA a.zip\n".encode(), "a.zip")
        for bad_key in ("a/C:bad.zip", "a/bad\x00.zip"):
            with self.assertRaisesRegex(ValueError, "không an toàn"):
                fetch._safe_zip_name(bad_key)
        with tempfile.TemporaryDirectory() as d:
            zpath = pathlib.Path(d) / "a.zip"
            jpath = pathlib.Path(d) / "b.json"
            with mock.patch.object(fetch, "get", side_effect=[b"bad", f"{digest}  a.zip\n".encode()]), self.assertRaisesRegex(ValueError, "không khớp"):
                fetch.run([("https://x/a.zip", zpath)], 1, "test")
            self.assertFalse(zpath.exists())
            with mock.patch.object(fetch, "get", return_value=b'{"data":{"ohlc":"not-a-list"}}'), self.assertRaisesRegex(ValueError, "data.ohlc"):
                fetch.run([("https://x/b.json", jpath)], 1, "test")
            self.assertFalse(jpath.exists())
            with mock.patch.object(fetch, "get", return_value=b'{"data":{"ohlc":[null]}}'), self.assertRaisesRegex(ValueError, "data.ohlc"):
                fetch.run([("https://x/b.json", jpath)], 1, "test")
            self.assertFalse(jpath.exists())

    def test_retry_after_parsing_and_atomic_save(self):
        self.assertEqual(fetch.parse_retry_after("12"), 12.0)
        self.assertEqual(fetch.parse_retry_after("0.5"), 0.5)
        self.assertEqual(fetch.parse_retry_after("invalid", 33.0), 33.0)
        self.assertEqual(fetch.parse_retry_after("NaN", 33.0), 33.0)
        self.assertEqual(fetch.parse_retry_after("1e308"), 3600.0)
        self.assertEqual(fetch.parse_retry_after("Fri, 31 Dec 9999 23:59:59 GMT"), 3600.0)
        self.assertEqual(fetch.parse_retry_after("120", max_wait=10.0), 10.0)
        future = datetime.datetime.now(datetime.UTC) + datetime.timedelta(seconds=45)
        wait = fetch.parse_retry_after(email.utils.format_datetime(future, usegmt=True))
        self.assertTrue(40 <= wait <= 50, wait)
        past = datetime.datetime.now(datetime.UTC) - datetime.timedelta(seconds=45)
        self.assertEqual(fetch.parse_retry_after(email.utils.format_datetime(past, usegmt=True)), 0.0)
        with tempfile.TemporaryDirectory() as d:
            target = pathlib.Path(d) / "out.bin"
            fetch.save(target, b"hello")
            self.assertEqual(target.read_bytes(), b"hello")
            self.assertEqual([p.name for p in pathlib.Path(d).iterdir()], ["out.bin"])


class ToolingSecurityHardening(unittest.TestCase):
    """Kiểm toàn vẹn vendor.py dưới python3 -O, kiểm định bitstamp_minutes và bảo vệ manifest khi mọi job thất bại."""

    def test_vendor_package_rejects_bad_integrity_even_under_optimize(self):
        class _FakeResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return b"tampered-tarball"

        with (
            mock.patch.object(vendor.urllib.request, "urlopen", return_value=_FakeResp()),
            self.assertRaisesRegex(ValueError, "khác với mã đã ghi"),
        ):
            vendor.package("pkg@1.0.0", "sha512-WRONG")

    def test_bitstamp_minutes_validates_ohlc_and_atomic_npz(self):
        with tempfile.TemporaryDirectory() as d:
            cache = pathlib.Path(d)
            bs_dir = cache / "bitstamp"
            bs_dir.mkdir()
            with mock.patch.object(build, "CACHE", cache):
                # Rỗng phải báo lỗi thay vì IndexError
                with self.assertRaisesRegex(ValueError, "không có nến 1 phút"):
                    build.bitstamp_minutes()
                # Nến high < open phải bị từ chối và không tạo bitstamp.npz hỏng
                (bs_dir / "bad.json").write_text(json.dumps({
                    "data": {"ohlc": [{"timestamp": "1500000000", "open": "100", "high": "90", "low": "80", "close": "95", "volume": "1"}]}
                }))
                with self.assertRaisesRegex(ValueError, "bao trùm"):
                    build.bitstamp_minutes()
                self.assertFalse((cache / "bitstamp.npz").exists())
                # Dữ liệu hợp lệ tạo bitstamp.npz nguyên tử và đọc lại được
                (bs_dir / "bad.json").write_text(json.dumps({
                    "data": {"ohlc": [{"timestamp": "1500000000", "open": "100.00", "high": "105.00", "low": "95.00", "close": "102.50", "volume": "3.2"}]}
                }))
                t, px, idle = build.bitstamp_minutes()
                self.assertEqual(t.tolist(), [1_500_000_000_000])
                self.assertEqual(px.tolist(), [[10000, 10500, 9500, 10250]])
                self.assertEqual(idle.tolist(), [False])
                self.assertTrue((cache / "bitstamp.npz").exists())

    def test_build_main_does_not_overwrite_manifest_when_all_jobs_fail(self):
        with tempfile.TemporaryDirectory() as d:
            out = pathlib.Path(d)
            man_path = out / "manifest.json"
            original = json.dumps({"format": build.FORMAT, "block": build.BLOCK, "overlap": build.OVERLAP, "built": 123, "assets": {}})
            man_path.write_text(original)

            class _FailingPool:
                def __init__(self, *_a, **_kw):
                    pass

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

                def submit(self, *_a, **_kw):
                    f = build.cf.Future()
                    f.set_exception(RuntimeError("mạng lỗi"))
                    return f

            with (
                mock.patch.object(build, "OUT", out),
                mock.patch.object(build.cf, "ProcessPoolExecutor", _FailingPool),
                mock.patch.object(sys, "argv", ["build.py", "ETH", "1h"]),
                self.assertRaises(SystemExit) as ctx,
            ):
                build.main()
            self.assertIn("1 dãy hỏng", str(ctx.exception))
            self.assertEqual(man_path.read_text(), original)

    def test_fetch_get_rejects_non_https_urls(self):
        with mock.patch.object(fetch.urllib.request, "urlopen") as open_mock:
            for bad in ("file:///etc/passwd", "http://data.binance.vision/a.zip", "https:///no-host", "ftp://example.com/a"):
                with self.assertRaisesRegex(ValueError, "https://"):
                    fetch.get(bad, tries=2)
            open_mock.assert_not_called()

    def test_fetch_s3_page_rejects_doctype_and_entity(self):
        xxe = b'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><ListBucketResult/>'
        with self.assertRaisesRegex(ValueError, "DOCTYPE/ENTITY"):
            fetch._s3_page(xxe)
        with self.assertRaisesRegex(ValueError, "DOCTYPE/ENTITY"):
            fetch._s3_page("<!doctype html><ListBucketResult/>")

    def test_vendor_package_rejects_traversal_and_bad_url(self):
        with mock.patch.object(vendor.urllib.request, "urlopen") as open_mock:
            for bad in ("../evil@1.0.0", "pkg/../../evil@1.0.0", "pkg@1.0.0?x=1", "pkg@1.0.0#frag", "@1.0.0", "pkg@"):
                with self.assertRaisesRegex(ValueError, "không hợp lệ"):
                    vendor.package(bad, "sha512-x")
            open_mock.assert_not_called()

    def test_fetch_get_rejects_non_positive_tries(self):
        for bad in (0, -1):
            with self.assertRaisesRegex(ValueError, "số lần thử"):
                fetch.get("https://data-api.binance.vision/api/v3/time", tries=bad)


class TestRustAgentGate(unittest.TestCase):
    def test_cfg_test_brace_parser_mid_file_and_tricky_literals(self):
        sample = (
            "pub fn before_tests<'a>(s: &'a str) -> &'a str { s }\n"
            "#[cfg(test)]\n"
            "use core::fmt;\n"
            "#[cfg(test)]\n"
            "#[derive(Debug)]\n"
            "mod mid_tests {\n"
            '    const FAKE_CLOSE: &str = "} } not end";\n'
            '    const RAW_CLOSE: &str = r#"} still inside"#;\n'
            "    const CH: char = '}';\n"
            "    /* nested /* } */ comment */\n"
            "    fn helper<'a>(_x: &'a str) {\n"
            "        let _ = Some(1).unwrap();\n"
            "    }\n"
            "}\n"
            '#[cfg(all(target_arch = "wasm32", not(test)))]\n'
            "pub fn prod_after(x: Option<i32>) -> i32 {\n"
            "    x.unwrap()\n"
            "}"
        )
        ranges = rust_agent_gate.find_cfg_test_line_ranges(sample)
        self.assertEqual(ranges, [(2, 3), (4, 14)])
        self.assertFalse(rust_agent_gate.line_in_ranges(1, ranges))
        self.assertTrue(rust_agent_gate.line_in_ranges(3, ranges))
        self.assertTrue(rust_agent_gate.line_in_ranges(12, ranges))
        self.assertFalse(rust_agent_gate.line_in_ranges(15, ranges))
        self.assertFalse(rust_agent_gate.line_in_ranges(17, ranges))

    def test_escape_hatch_scanner_ignores_mid_file_tests_but_catches_prod_after(self):
        sample = (
            "#[cfg(test)]\n"
            "mod inline_tests {\n"
            '    fn ok() { let _ = "}"; assert_eq!(Some(1).unwrap(), 1); }\n'
            "}\n"
            "pub fn bad_after(x: Option<i32>) -> i32 {\n"
            "    let _ = f32x4_relaxed_madd();\n"
            "    x.unwrap()\n"
            "}"
        )
        scratch = rust_agent_gate.resolve_scratch_root()
        with tempfile.TemporaryDirectory(prefix="gate-ut-", dir=scratch) as td:
            root = pathlib.Path(td)
            src_dir = root / "src"
            src_dir.mkdir()
            (src_dir / "lib.rs").write_text(sample, encoding="utf-8")
            hits = rust_agent_gate.check_non_test_escape_hatches(root, ["src/lib.rs"], {"src/lib.rs"})
        self.assertEqual(
            [(h["line"], h["pattern"]) for h in hits],
            [(6, "Relaxed SIMD (BIT_EXACT_GUARD)"), (7, ".unwrap()")],
        )

    def test_clippy_json_test_counts_and_freshness(self):
        manifest_dir = pathlib.Path("/repo/tools/kernel/rust")
        repo_root = pathlib.Path("/repo")
        clippy_out = "\n".join(
            [
                json.dumps(
                    {
                        "reason": "compiler-message",
                        "message": {
                            "level": "warning",
                            "code": {"code": "clippy::needless_return"},
                            "message": "unneeded `return`",
                            "spans": [{"file_name": "src/types.rs", "line_start": 42, "is_primary": True}],
                        },
                    },
                ),
                json.dumps(
                    {
                        "reason": "compiler-message",
                        "message": {"level": "warning", "message": "1 warning emitted", "spans": []},
                    },
                ),
            ],
        )
        errs, warns = rust_agent_gate.parse_clippy_json(clippy_out, manifest_dir, repo_root)
        self.assertEqual(errs, [])
        self.assertEqual(len(warns), 1)
        self.assertEqual(warns[0]["file"], "tools/kernel/rust/src/types.rs")

        self.assertEqual(rust_agent_gate.parse_test_counts("test result: ok. 0 passed; 0 failed;", "", False), (0, 0))
        self.assertEqual(rust_agent_gate.parse_test_counts("test result: ok. 6 passed; 0 failed;", "", False), (6, 0))
        self.assertEqual(rust_agent_gate.parse_test_counts("", "Summary [0.1s] 4 tests run: 4 passed, 0 failed", True), (4, 0))

        rustup_out = "stable-x86_64-unknown-linux-gnu - update available: 1.100.0 (abc 2026-11-09) -> 1.101.0 (def 2026-12-22)\n"
        self.assertEqual(rust_agent_gate.detect_newer_stable("rustc 1.101.0 (def 2026-12-22)", rustup_out)[0], False)
        self.assertEqual(rust_agent_gate.detect_newer_stable("rustc 1.100.0 (abc 2026-11-09)", rustup_out)[0], True)

    def test_bench_parser_and_regression_comparison(self):
        out = (
            "Kích thước: C=13243B vs Rust=13556B\n"
            "unpack (5 khối)          C=140.00ms | Rust=135.00ms | delta=-3.6%\n"
            "test hot_loop ... bench:       1,250 ns/iter (+/- 20)\n"
            "fft_1024                time:   [1.10 ms 1.20 ms 1.30 ms]"
        )
        m = rust_agent_gate.parse_bench_metrics(out)
        self.assertEqual(m["wasm_size_bytes"]["value"], 13556.0)
        self.assertEqual(m["unpack (5 khối)"]["value"], 135.0)
        self.assertAlmostEqual(m["hot_loop"]["value"], 0.00125)
        self.assertAlmostEqual(m["fft_1024"]["value"], 1.20)

        patched = {
            "unpack (5 khối)": {"value": 130.0, "unit": "ms"},
            "fft_1024": {"value": 1.35, "unit": "ms"},
        }
        rows, regs = rust_agent_gate.compare_bench_metrics(m, patched, max_regression_pct=5.0)
        self.assertEqual(len(rows), 2)
        self.assertEqual([r["metric"] for r in regs], ["fft_1024"])

    def test_detect_unsafe_modified_files_for_miri_required(self):
        safe_src = (
            "#![forbid(unsafe_code)]\n"
            "// cấm unsafe trong tầng lõi\n"
            "/* block /* unsafe */ comment */\n"
            'pub const TAG: &str = "unsafe";\n'
            'pub const RAW: &str = r#"unsafe"#;\n'
            "#[cfg(test)]\n"
            "mod tests {\n"
            "    fn ok() { let x = 1; let _ = unsafe { *(&raw const x) }; }\n"
            "}\n"
        )
        unsafe_src = "pub fn read_one(p: *const i32) -> i32 {\n    // SAFETY: valid\n    unsafe { *p }\n}\n"
        self.assertFalse(rust_agent_gate.has_non_test_unsafe(safe_src))
        self.assertTrue(rust_agent_gate.has_non_test_unsafe(unsafe_src))
        scratch = rust_agent_gate.resolve_scratch_root()
        with tempfile.TemporaryDirectory(prefix="gate-unsafe-", dir=scratch) as td:
            root = pathlib.Path(td)
            (root / "src").mkdir()
            (root / "tests").mkdir()
            (root / "src" / "types.rs").write_text(safe_src, encoding="utf-8")
            (root / "src" / "fold.rs").write_text(unsafe_src, encoding="utf-8")
            (root / "tests" / "ffi.rs").write_text(unsafe_src, encoding="utf-8")
            found = rust_agent_gate.detect_unsafe_modified_files(
                root,
                ["src/types.rs", "src/fold.rs", "tests/ffi.rs"],
            )
        self.assertEqual(found, ["src/fold.rs"])


if __name__ == "__main__":
    unittest.main()
