"""Kiểm thử dựng kho tài sản (Assets), chuyển đổi đơn vị giá và cập nhật nguyên tử (UnitsAndUpdate)."""
from __future__ import annotations

import json
import pathlib
import tempfile
import unittest
from unittest import mock

import build
import codec
import numpy as np

from tests.py.common import hush, random_candles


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
            bad_meta = {**alt_meta, "blocks": [{"file": "../escape.bin", "bytes": 1, "hash": "0" * 16}]}
            with self.assertRaisesRegex(ValueError, "không an toàn"):
                build._commit_staged(alt_stage, alt_mpath, [("ETH", "1h", bad_meta)], {})

    def test_update_derives_higher_tfs_from_base_without_extra_api_calls(self):
        """build.main() chế độ update chỉ gọi API cho khung nền 1m/5m/1h và tự gộp khung dẫn xuất trong RAM, bảo toàn seam."""
        at = int(build.slot("6h", build.SWITCH - 1))
        start_1h = build.slot_time("6h", at - 9)
        h1_ohlc, h1_idle = random_candles(240, seed=41)
        h1_idle[175] = True
        h1_ohlc, h1_idle = hush(h1_ohlc, h1_idle)
        t_1h = start_1h + np.arange(len(h1_ohlc), dtype=np.int64) * build.GRID["1h"][0]

        def fold_full(tf: str, n_base: int, seam_bar: list[int] | None = None) -> dict:
            s, o, q = build.resample(tf, t_1h[:n_base], h1_ohlc[:n_base], h1_idle[:n_base], at=start_1h)
            oo, ii, _ = build.densify(s, o, q)
            sw = 10 if tf == "6h" else 0
            if seam_bar is not None and sw:
                oo = oo.copy()
                ii = ii.copy()
                oo[sw - 1] = seam_bar
                ii[sw - 1] = False
            return build.write("BTC", tf, start_1h, oo, ii, sw)

        seam_bar = [5_000_000, 5_100_000, 4_900_000, 5_050_000]
        old_1h = build.write("BTC", "1h", start_1h, h1_ohlc[:120], h1_idle[:120], 0)
        old_2h = fold_full("2h", 120)
        old_6h = fold_full("6h", 120, seam_bar=seam_bar)
        old_1d = fold_full("1d", 120)
        mpath = self.root / "manifest.json"
        mpath.write_text(json.dumps({
            "format": build.FORMAT,
            "block": build.BLOCK,
            "overlap": build.OVERLAP,
            "assets": {"BTC": {"digits": 2, "tf": {"1h": old_1h, "2h": old_2h, "6h": old_6h, "1d": old_1d}}},
        }))

        api_calls: list[tuple[str, str]] = []

        def fake_api(asset: str, tf: str, start_ms: int, stop=None, until=None):
            _ = (stop, until)
            api_calls.append((asset, tf))
            self.assertEqual(tf, "1h", f"không được gọi API cho khung dẫn xuất {tf}")
            mask = t_1h >= start_ms
            return t_1h[mask], h1_ohlc[mask], h1_idle[mask]

        with (
            mock.patch.object(build, "api_klines", side_effect=fake_api),
            mock.patch.object(build, "ASSETS", {"BTC": 2}),
            mock.patch.object(build.sys, "argv", ["build.py", "update", "BTC", "1h", "2h", "6h", "1d"]),
            mock.patch.object(build.time, "time", return_value=(int(t_1h[-1]) + build.GRID["1h"][0] + 2 * build.MIN) / 1000),
            self.assertRaises(SystemExit) as cm,
        ):
            build.main()
        self.assertEqual(cm.exception.code, 0)
        self.assertEqual(api_calls, [("BTC", "1h")])
        got_tf = json.loads(mpath.read_text())["assets"]["BTC"]["tf"]
        self.assertEqual(got_tf["1h"]["count"], 240)
        for tf, want in (
            ("2h", fold_full("2h", 240)),
            ("6h", fold_full("6h", 240, seam_bar=seam_bar)),
            ("1d", fold_full("1d", 240)),
        ):
            self.assertEqual(got_tf[tf], want, tf)

