"""Kiểm thử đọc lưu trữ Binance/API (ArchiveAndApi) và đối chiếu toàn vẹn kho (VerifyChecks)."""
from __future__ import annotations

import json
import pathlib
import stat
import sys
import tempfile
import unittest
import zipfile
from unittest import mock

import build
import codec
import numpy as np
import verify

from tests.py.common import hush, make_zip, random_candles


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
