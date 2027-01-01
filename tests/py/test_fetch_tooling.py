"""Kiểm thử tải dữ liệu an toàn (FetchHardening) và bảo mật công cụ (ToolingSecurityHardening)."""
from __future__ import annotations

import datetime
import email.utils
import hashlib
import json
import pathlib
import sys
import tempfile
import unittest
from unittest import mock

import build
import fetch
import vendor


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

            def read(self, *_args):
                return b"tampered-tarball"

        with (
            mock.patch.object(vendor.urllib.request, "build_opener", return_value=mock.Mock(open=mock.Mock(return_value=_FakeResp()))) as build_mock,
            self.assertRaisesRegex(ValueError, "khác với mã đã ghi"),
        ):
            vendor.package("pkg@1.0.0", "sha512-WRONG")
        self.assertRaisesRegex(ValueError, "không hợp lệ", build_mock.call_args.args[0]().redirect_request, vendor.urllib.request.Request("https://registry.npmjs.org/a"), None, 302, "", {}, "http://169.254.169.254/meta")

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
        with mock.patch.object(vendor.urllib.request, "build_opener") as open_mock:
            for bad in ("../evil@1.0.0", "pkg/../../evil@1.0.0", "pkg@1.0.0?x=1", "pkg@1.0.0#frag", "@1.0.0", "pkg@"):
                with self.assertRaisesRegex(ValueError, "không hợp lệ"):
                    vendor.package(bad, "sha512-x")
            open_mock.assert_not_called()

    def test_fetch_get_rejects_non_positive_tries(self):
        for bad in (0, -1):
            with self.assertRaisesRegex(ValueError, "số lần thử"):
                fetch.get("https://data-api.binance.vision/api/v3/time", tries=bad)
