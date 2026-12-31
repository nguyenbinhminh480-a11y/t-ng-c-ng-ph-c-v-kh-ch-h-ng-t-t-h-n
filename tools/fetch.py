"""Tải nến gốc từ sàn về .cache/ (chạy lại sẽ bỏ qua phần đã có).

    python3 tools/fetch.py            mọi tài sản
    python3 tools/fetch.py ETH SOL    chỉ vài tài sản

- Binance <đồng>USDT: file nén chính thức theo tháng, đủ 15 khung, từ ngày niêm yết.
- Bitstamp BTC/USD: nến 1 phút qua API công khai, 08/2011 -> hết 08/2017 (chỉ cho BTC).
"""
from __future__ import annotations

import concurrent.futures as cf
import contextlib
import datetime
import email.utils
import hashlib
import json
import math
import os
import pathlib
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from collections.abc import Iterable, Iterator

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
# Tài sản -> số lẻ của giá trong kho (giá lưu bằng số nguyên của 10^-n USD). Muốn thêm đồng: thêm vào đây rồi
# chạy fetch.py và build.py cho đồng đó; trang web tự nhận ra qua manifest.json.
ASSETS = {"BTC": 2, "ETH": 2, "BNB": 4, "SOL": 4, "LINK": 4}
TFS: list[str] = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1mo"]
LISTING = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix="
ARCHIVE = "https://data.binance.vision/"
BITSTAMP = "https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=60&limit=1000&start={}"
BITSTAMP_START = 1313671020 // 60000 * 60000  # khối 1000 phút chứa nến đầu tiên (18/08/2011 12:37 UTC)
BITSTAMP_END = 1504224000  # 01/09/2017 00:00 UTC


def parse_retry_after(header: object, default: float = 60.0, max_wait: float = 3600.0) -> float:
    """Đọc header Retry-After dạng số giây hoặc HTTP-date; lỗi thì quay về giá trị mặc định."""
    if header is None:
        return default
    text = str(header).strip()
    if not text:
        return default
    try:
        wait = float(text)
    except ValueError:
        try:
            dt = email.utils.parsedate_to_datetime(text)
        except (TypeError, ValueError, IndexError):
            return default
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.UTC)
        wait = dt.timestamp() - time.time()
    if not math.isfinite(wait):
        return default
    return min(max(0.0, wait), max_wait)


def _require_https_url(url: str) -> str:
    """Chỉ cho phép URL https:// có tên miền hợp lệ, chặn file:// hoặc giao thức không an toàn."""
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or parsed.hostname not in {"data.binance.vision", "data-api.binance.vision", "s3-ap-northeast-1.amazonaws.com", "www.bitstamp.net"} or parsed.username is not None or parsed.password is not None:
        raise ValueError(f"URL không hợp lệ (chỉ cho phép https://): {url!r}")
    return url


class _HttpsRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req: urllib.request.Request, fp: Any, code: int, msg: str, headers: Any, newurl: str) -> urllib.request.Request | None:
        return super().redirect_request(req, fp, code, msg, headers, _require_https_url(newurl))


def get(url: str, tries: int = 6) -> bytes:
    if tries < 1:
        raise ValueError(f"số lần thử phải >= 1, đang là {tries}")
    url = _require_https_url(url)
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "candle-archive"})
            with urllib.request.build_opener(_HttpsRedirectHandler).open(req, timeout=40) as r:
                if len(data := bytes(r.read(64 * 1024 * 1024 + 1))) > 64 * 1024 * 1024:
                    raise ValueError(f"phản hồi vượt giới hạn 64 MiB: {url}")
                return data
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if isinstance(e, urllib.error.HTTPError) and e.code == 404:
                raise
            if attempt == tries - 1:
                raise
            busy = isinstance(e, urllib.error.HTTPError) and e.code in (418, 429)  # sàn bảo hỏi chậm lại
            hdr = e.headers.get("Retry-After") if busy and e.headers else None
            time.sleep(parse_retry_after(hdr, 60.0) if busy else 1.5 * 2**attempt)
    raise RuntimeError(f"không tải được {url} sau {tries} lần thử")


gate, due = threading.Lock(), [0.0]


def ask(url: str, rate: float) -> Any:
    """Hỏi API, không quá rate lần một giây trong tiến trình này. Binance cho 6000 điểm một phút, hỏi nến tốn 2 điểm."""
    if rate <= 0:
        raise ValueError(f"rate phải dương, đang là {rate}")
    with gate:
        now = time.monotonic()
        due[0] = max(due[0], now) + 1 / rate
        wait = due[0] - now
    if wait > 0:
        time.sleep(wait)
    return json.loads(get(url))


def save(path: str | os.PathLike[str], data: bytes) -> None:
    target = pathlib.Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.name}.{os.getpid()}.{threading.get_ident()}.part")
    try:
        with tmp.open("wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        tmp.replace(target)
    except BaseException:
        with contextlib.suppress(OSError):
            tmp.unlink(missing_ok=True)
        raise


def verify_checksum(data: bytes, checksum_bytes: bytes, filename: str) -> None:
    """Đối chiếu SHA-256 của tệp ZIP với nội dung tệp .CHECKSUM của Binance."""
    lines = checksum_bytes.decode("utf-8", errors="strict").strip().splitlines()
    if not lines:
        raise ValueError(f"{filename}: tệp CHECKSUM rỗng")
    if len(lines) != 1:
        raise ValueError(f"{filename}: tệp CHECKSUM phải có đúng 1 dòng (đang có {len(lines)})")
    parts = lines[0].split()
    if len(parts) not in (1, 2):
        raise ValueError(f"{filename}: dòng CHECKSUM không đúng định dạng ({len(parts)} cột)")
    expected = parts[0].lower()
    if len(expected) != 64 or any(c not in "0123456789abcdef" for c in expected):
        raise ValueError(f"{filename}: mã SHA-256 trong CHECKSUM không hợp lệ")
    if len(parts) == 2:
        listed = parts[1].lstrip("*").rsplit("/", 1)[-1]
        if listed != filename:
            raise ValueError(f"{filename}: CHECKSUM ghi sai tên tệp ({listed})")
    actual = hashlib.sha256(data).hexdigest()
    if actual != expected:
        raise ValueError(f"{filename}: SHA-256 không khớp ({actual} != {expected})")


def _s3_page(xml_bytes: bytes | str) -> tuple[list[str], bool, str | None]:
    raw = xml_bytes.encode("utf-8") if isinstance(xml_bytes, str) else bytes(xml_bytes)
    head = raw.lower()
    if b"<!doctype" in head or b"<!entity" in head:
        raise ValueError("XML từ S3 chứa khai báo DOCTYPE/ENTITY không được phép")
    root = ET.fromstring(raw)
    zip_keys: list[str] = []
    last_key: str | None = None
    truncated = False
    next_marker: str | None = None
    for el in root.iter():
        name = el.tag.rsplit("}", 1)[-1]
        text = (el.text or "").strip()
        if not text:
            continue
        if name == "Key":
            last_key = text
            if text.endswith(".zip"):
                zip_keys.append(text)
        elif name == "IsTruncated":
            truncated = text.lower() == "true"
        elif name == "NextMarker":
            next_marker = text
    return zip_keys, truncated, next_marker or last_key


def _safe_zip_name(key: str) -> str:
    name = key.rsplit("/", 1)[-1]
    if (
        not name
        or name in (".", "..")
        or "/" in name
        or "\\" in name
        or ":" in name
        or "\x00" in key
        or ".." in key.split("/")
    ):
        raise ValueError(f"Tên khóa S3 không an toàn: {key!r}")
    return name


def binance_jobs(asset: str) -> Iterator[tuple[str, pathlib.Path]]:
    pair = f"{asset}USDT"

    def keys(tf: str) -> tuple[str, list[str]]:
        prefix = f"data/spot/monthly/klines/{pair}/{tf}/"
        out: list[str] = []
        marker: str | None = None
        seen: set[str] = set()
        while True:
            url = f"{LISTING}{urllib.parse.quote(prefix, safe='/')}"
            if marker is not None:
                url += f"&marker={urllib.parse.quote(marker, safe='')}"
            page, truncated, next_marker = _s3_page(get(url))
            out.extend(page)
            if not truncated:
                break
            if not next_marker or next_marker in seen:
                raise ValueError(f"S3 {prefix}: phân trang lặp hoặc thiếu NextMarker")
            seen.add(next_marker)
            marker = next_marker
        return tf, out

    with cf.ThreadPoolExecutor(8) as ex:
        for tf, ks in ex.map(keys, TFS):
            for k in ks:
                yield ARCHIVE + k, CACHE / "binance" / pair / tf / _safe_zip_name(k)


def bitstamp_jobs() -> Iterator[tuple[str, pathlib.Path]]:
    for t in range(BITSTAMP_START, BITSTAMP_END, 60000):
        yield BITSTAMP.format(t), CACHE / "bitstamp" / f"{t}.json"


def _check_bitstamp_json(data: bytes | str, name: str) -> None:
    parsed = json.loads(data)
    bucket = parsed.get("data") if isinstance(parsed, dict) else None
    ohlc = bucket.get("ohlc") if isinstance(bucket, dict) else None
    if not isinstance(ohlc, list) or not all(isinstance(row, dict) for row in ohlc):
        raise ValueError(f"{name}: JSON Bitstamp thiếu mảng data.ohlc hợp lệ")


def run(jobs: Iterable[tuple[str, pathlib.Path]], workers: int, label: str) -> None:
    todo = [(u, p) for u, p in jobs if not p.exists()]
    done, t0 = 0, time.monotonic()

    def one(job: tuple[str, pathlib.Path]) -> None:
        url, path = job
        data = get(url)
        if path.suffix == ".zip":
            verify_checksum(data, get(url + ".CHECKSUM"), path.name)
        elif path.suffix == ".json":
            _check_bitstamp_json(data, path.name)  # lỗi sớm nếu API trả về thứ khác
        save(path, data)

    with cf.ThreadPoolExecutor(workers) as ex:
        for _ in ex.map(one, todo):
            done += 1
            if done % 200 == 0:
                print(f"{label}: {done}/{len(todo)} ({time.monotonic() - t0:.0f}s)", flush=True)
    print(f"{label}: xong {len(todo)} tệp trong {time.monotonic() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    for name in sys.argv[1:] or ASSETS:
        run(binance_jobs(name), 24, name)
        if name == "BTC":
            run(bitstamp_jobs(), 24, "bitstamp")
