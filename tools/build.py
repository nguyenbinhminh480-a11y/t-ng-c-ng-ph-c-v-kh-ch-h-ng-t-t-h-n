"""Ghép nến gốc trong .cache/ thành web/data/<đồng>/*.bin + manifest.json.

    python3 tools/fetch.py && python3 tools/build.py     dựng lại toàn bộ
    python3 tools/build.py ETH 1m 1w                     chỉ dựng lại vài đồng, vài khung
    python3 tools/build.py update                        chỉ nối thêm nến mới (dùng trong CI)
"""
from __future__ import annotations

import concurrent.futures as cf
import csv
import io
import json
import math
import os
import pathlib
import shutil
import stat
import sys
import time
import zipfile
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from collections.abc import Sequence

    from numpy.typing import ArrayLike, NDArray

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec
from fetch import ASSETS, CACHE, ROOT, ask, save

OUT = ROOT / "web" / "data"
MIN = 60_000
DAY = 1440 * MIN
# khung -> (độ dài ms, lệch so với mốc 1970). Tuần mở thứ Hai. Lưới 3 ngày Binance tính từ ngày niêm yết nên mỗi đồng
# một khác: truyền at = giờ mở của một nến đã biết để lấy đúng pha. Tháng: xử lý riêng.
GRID: dict[str, tuple[int, int]] = {
    "1m": (MIN, 0), "3m": (3 * MIN, 0), "5m": (5 * MIN, 0), "15m": (15 * MIN, 0), "30m": (30 * MIN, 0),
    "1h": (60 * MIN, 0), "2h": (120 * MIN, 0), "4h": (240 * MIN, 0), "6h": (360 * MIN, 0),
    "8h": (480 * MIN, 0), "12h": (720 * MIN, 0), "1d": (DAY, 0), "3d": (3 * DAY, DAY), "1w": (7 * DAY, 4 * DAY),
    "1M": (0, 0),
}
SWITCH = 1502942400000  # 17/08/2017 04:00 UTC: nến Binance đầu tiên; BTC trước mốc này lấy từ Bitstamp
FORMAT = 2  # cách ghi tệp nến (FORMAT 2: chỉ lưu .bin cho 3 khung nền 1m/5m/1h, 12 khung còn lại gộp trên máy người xem qua derivedFrom)
STORED_TFS = frozenset({"1m", "5m", "1h"})
DERIVED_FROM: dict[str, str] = {
    "3m": "1m",
    "15m": "5m", "30m": "5m",
    "2h": "1h", "4h": "1h", "6h": "1h", "8h": "1h", "12h": "1h",
    "1d": "1h", "3d": "1h", "1w": "1h", "1M": "1h",
}
BLOCK, OVERLAP = 262_144, 600  # mỗi tệp chứa thêm 600 nến kế tiếp để so khớp không bị cắt ở mép
MOST = 2**30 - 1  # trần giá nguyên 30 bit không dấu của định dạng tệp
MAX_ZIP_BYTES = 50 * 1024 * 1024  # trần kích thước CSV sau khi giải nén từ một tệp ZIP Binance
US_THRESHOLD = 10**14  # từ 2025 tệp Binance dùng micro giây (> 1e14)


class _UnsetType:
    """Sentinel đánh dấu tham số seam chưa được truyền tường minh."""


_UNSET = _UnsetType()
API = "https://data-api.binance.vision/api/v3/klines?symbol={}USDT&interval={}&startTime={}&limit=1000"
# Những ngày (UTC) mà tệp lưu trữ theo tháng của Binance khác với API của chính sàn, phần lớn vì tệp thiếu giao dịch.
# Tìm bằng `verify.py all`. Mọi nến mở trong các ngày này lấy từ API.
BAD_DAYS = """
    2017-08-31 2017-12-04 2017-12-07 2018-02-05 2018-02-07 2018-02-11 2018-03-04 2018-03-20 2018-03-23 2018-03-26
    2018-04-15 2018-05-16 2018-05-23 2018-05-29 2018-06-01 2018-06-05 2018-06-20 2018-09-05 2018-10-11 2019-05-08
    2019-08-20 2019-10-01 2019-12-04 2020-04-09 2020-06-14 2020-06-24 2020-10-27 2020-12-21 2021-01-11 2021-02-04
    2021-02-08 2021-04-01 2021-04-21 2021-04-22 2021-04-23 2021-06-29 2021-07-01 2021-07-25 2021-09-21 2021-09-23
    2021-09-26 2021-09-30 2021-10-20 2021-10-23 2021-10-30 2021-10-31 2021-11-01 2021-12-03 2021-12-06 2021-12-08
    2021-12-11 2021-12-12 2021-12-23 2021-12-24 2021-12-25 2021-12-26 2021-12-27 2021-12-31 2022-01-01 2022-02-05
    2022-02-23 2022-04-13 2022-04-25 2022-04-28 2022-05-01 2022-06-30
""".split()


def phase(tf: str, at: int | None) -> int:
    step, off = GRID[tf]
    return off if at is None else at % step


def slot(tf: str, ms: int | ArrayLike, at: int | None = None) -> Any:
    """Số thứ tự tuyệt đối của ô nến chứa thời điểm ms."""
    arr = np.asarray(ms, np.int64)
    if tf == "1M":
        return arr.astype("datetime64[ms]").astype("datetime64[M]").astype(np.int64)
    return (arr - phase(tf, at)) // GRID[tf][0]


def slot_time(tf: str, s: int | np.integer[Any], at: int | None = None) -> int:
    if tf == "1M":
        return int(np.datetime64(int(s), "M").astype("datetime64[ms]").astype(np.int64))
    return int(s) * GRID[tf][0] + phase(tf, at)


def _parse_int_exact(raw: object, label: str) -> int:
    """Đọc số nguyên chính xác (không qua float64, từ chối bool/dấu phẩy/NaN/chuỗi rỗng)."""
    if isinstance(raw, bool):
        raise ValueError(f"{label}: không nhận giá trị bool làm số nguyên: {raw!r}")
    if isinstance(raw, int):
        return raw
    if not isinstance(raw, str):
        raise ValueError(f"{label}: giá trị nguyên không hợp lệ: {raw!r}")
    s = raw.strip()
    digits = s.removeprefix("-")
    if not digits or not digits.isascii() or not digits.isdigit():
        raise ValueError(f"{label}: giá trị nguyên không hợp lệ: {raw!r}")
    return int(s)


def _parse_float_finite(raw: object, label: str) -> float:
    """Đọc số thực hữu hạn từ chuỗi/số (từ chối bool, NaN, Inf)."""
    if isinstance(raw, bool):
        raise ValueError(f"{label}: không nhận giá trị bool làm số thực: {raw!r}")
    if not isinstance(raw, int | float | str):
        raise ValueError(f"{label}: số thực không hợp lệ: {raw!r}")
    try:
        val = float(raw)
    except (TypeError, ValueError) as e:
        raise ValueError(f"{label}: số thực không hợp lệ: {raw!r}") from e
    if not math.isfinite(val):
        raise ValueError(f"{label}: giá trị không hữu hạn: {raw!r}")
    return val


def _check_ohlc_row(
    label: str,
    o: float,
    h: float,
    l: float,
    c: float,
    vol: float,
    quote_vol: float | None = None,
    trades: int | None = None,
) -> None:
    """Kiểm một nến thô: OHLC hữu hạn > 0, bao trùm thân, volume/quote_volume >= 0, trades >= 0."""
    if not (o > 0 and h > 0 and l > 0 and c > 0):
        raise ValueError(f"{label}: giá OHLC phải dương ({o}, {h}, {l}, {c})")
    if h < max(o, c) or l > min(o, c):
        raise ValueError(f"{label}: giá cao/thấp không bao trùm thân ({o}, {h}, {l}, {c})")
    if vol < 0:
        raise ValueError(f"{label}: volume âm ({vol})")
    if quote_vol is not None and quote_vol < 0:
        raise ValueError(f"{label}: quote_volume âm ({quote_vol})")
    if trades is not None and trades < 0:
        raise ValueError(f"{label}: số giao dịch (trades) âm ({trades})")


def _norm_open_close(open_raw: int, close_raw: int, label: str) -> tuple[int, int]:
    """Chuẩn hoá cặp (open_time, close_time) từ ms hoặc micro giây (> 1e14) về ms nguyên chính xác."""
    if open_raw <= 0 or close_raw <= 0:
        raise ValueError(f"{label}: mốc thời gian phải dương ({open_raw}, {close_raw})")
    is_us = open_raw > US_THRESHOLD
    if is_us:
        if open_raw % 1000 != 0:
            raise ValueError(f"{label}: mốc micro giây không chia hết cho 1000: {open_raw}")
        if close_raw <= US_THRESHOLD:
            raise ValueError(f"{label}: lệch đơn vị open_time (us) và close_time (ms): {open_raw}, {close_raw}")
    elif close_raw > 10 * US_THRESHOLD:
        raise ValueError(f"{label}: lệch đơn vị open_time (ms) và close_time (us): {open_raw}, {close_raw}")
    if close_raw <= open_raw:
        raise ValueError(f"{label}: close_time ({close_raw}) phải lớn hơn open_time ({open_raw})")
    return (open_raw // 1000, close_raw // 1000) if is_us else (open_raw, close_raw)


def _check_seam(seam: object, label: str) -> list[int]:
    """Kiểm mảng seam gồm 4 số nguyên OHLC hợp lệ trong [1, MOST]."""
    if not isinstance(seam, list) or len(seam) != 4 or any(isinstance(v, bool) or not isinstance(v, int) for v in seam):
        raise ValueError(f"{label}: seam phải là mảng 4 số nguyên: {seam!r}")
    o, h, l, c = seam
    if l < 1 or h > MOST or h < max(o, c) or l > min(o, c):
        raise ValueError(f"{label}: giá seam vô lý: {seam!r}")
    return seam


def units(asset: str, x: ArrayLike, max_odd: int = 2) -> NDArray[np.int64]:
    """USD -> số nguyên của 10^-n USD (n theo ASSETS). Vài nến tháng 12/2018 của BTC và BNB lẻ hơn bước giá của sàn
    và được làm tròn; nhiều hơn thế là dữ liệu lạ."""
    raw_arr = np.asarray(x)
    if np.issubdtype(raw_arr.dtype, np.bool_):
        raise ValueError(f"{asset}: không nhận giá trị bool làm giá")
    arr = raw_arr.astype(np.float64)
    if arr.size == 0:
        return arr.astype(np.int64)
    if not np.isfinite(arr).all():
        raise ValueError(f"{asset}: giá không hữu hạn (NaN/Inf)")
    k = 10 ** ASSETS[asset]
    with np.errstate(over="ignore"):
        scaled = arr * k
    if not np.isfinite(scaled).all():
        raise ValueError(f"{asset}: giá tràn khi nhân bước giá")
    y = np.round(scaled)
    if (y < 1).any() or (y > MOST).any():
        raise ValueError(f"{asset}: giá nguyên vượt khoảng hợp lệ [1, {MOST}]")
    odd = int((np.abs(scaled - y) > 1e-4).sum())
    if odd > max_odd:
        raise ValueError(f"{asset}: {odd} giá có hơn {ASSETS[asset]} số lẻ")
    return y.astype(np.int64)


def _validate_api_rows(rows: object, label: str) -> list[list[Any]]:
    """Kiểm hình dạng, OHLCV, close_time và tính tăng dần không trùng của mảng nến Binance API."""
    if not isinstance(rows, list):
        raise ValueError(f"{label}: phản hồi API phải là mảng JSON")
    parsed: list[list[Any]] = []
    prev_t: int | None = None
    for idx, r in enumerate(rows):
        if not isinstance(r, list | tuple) or len(r) < 7:
            raise ValueError(f"{label}: dòng #{idx} thiếu cột hoặc sai kiểu")
        open_t = _parse_int_exact(r[0], f"{label}#{idx}.open_time")
        close_t = _parse_int_exact(r[6], f"{label}#{idx}.close_time")
        if open_t <= 0 or close_t <= open_t:
            raise ValueError(f"{label}#{idx}: cặp thời gian không hợp lệ ({open_t}, {close_t})")
        if prev_t is not None and open_t <= prev_t:
            raise ValueError(f"{label}#{idx}: mốc thời gian không tăng dần hoặc trùng ({prev_t} -> {open_t})")
        prev_t = open_t
        o = _parse_float_finite(r[1], f"{label}#{idx}.open")
        h = _parse_float_finite(r[2], f"{label}#{idx}.high")
        l = _parse_float_finite(r[3], f"{label}#{idx}.low")
        c = _parse_float_finite(r[4], f"{label}#{idx}.close")
        vol = _parse_float_finite(r[5], f"{label}#{idx}.volume")
        quote_vol = _parse_float_finite(r[7], f"{label}#{idx}.quote_volume") if len(r) > 7 else None
        trades = _parse_int_exact(r[8], f"{label}#{idx}.trades") if len(r) > 8 else None
        _check_ohlc_row(f"{label}#{idx}", o, h, l, c, vol, quote_vol, trades)
        parsed.append([open_t, o, h, l, c, vol, close_t])
    return parsed


def api_klines(
    asset: str,
    tf: str,
    start: int,
    stop: int | None = None,
    until: float | None = None,
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    """Nến Binance đã đóng, từ start (ms) đến trước stop. Đoạn có stop là quá khứ, không đổi nữa, nên được lưu lại.
    until: giờ chung của cả lượt dựng. Khung nào cũng dừng ở đó thì khung lớn mới không dài hơn khung nhỏ, và trang mới gộp được khung lớn từ khung nhỏ."""
    label = f"{asset} {tf}"
    kept = CACHE / "api" / asset / f"{tf}-{start}-{stop}.json".replace("1M", "1mo")
    if stop is not None and kept.exists():
        rows = _validate_api_rows(json.loads(kept.read_bytes()), label)
    else:
        rows: list[list[Any]] = []
        raw_rows: list[list[Any]] = []
        at = start
        while True:
            page = ask(API.format(asset, tf, at), 10)  # nhân 4 tiến trình
            parsed = _validate_api_rows(page, label)
            if not parsed:
                break
            last_t = parsed[-1][0]
            if parsed[0][0] < at or last_t < at or (raw_rows and parsed[0][0] <= raw_rows[-1][0]):
                raise ValueError(f"{label}: API trả nến không tiến ({parsed[0][0]}..{last_t}, cần >= {at})")
            kept_page = [r for r in parsed if stop is None or r[0] < stop]
            rows.extend(kept_page)
            raw_rows.extend([r[:7] for r, p in zip(page, parsed, strict=True) if stop is None or p[0] < stop])
            if len(page) < 1000 or (stop is not None and last_t >= stop):
                break
            at = last_t + 1
        if stop is not None:
            save(kept, json.dumps(raw_rows).encode())
    settled = (until or time.time() * 1000) - MIN  # nến vừa đóng có thể còn được sàn sửa trong giây lát
    rows = [r for r in rows if r[6] < settled]
    if not rows:
        return np.empty(0, np.int64), np.empty((0, 4), np.int64), np.empty(0, bool)
    t = np.array([r[0] for r in rows], dtype=np.int64)
    ohlc = np.array([r[1:5] for r in rows], dtype=np.float64)
    vol = np.array([r[5] for r in rows], dtype=np.float64)
    return t, units(asset, ohlc), vol == 0


def _read_safe_zip_csv(path: pathlib.Path) -> bytes:
    """Mở tệp ZIP Binance an toàn: đúng 1 entry, tên không thoát thư mục, trần dung lượng giải nén."""
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        if len(infos) != 1:
            raise ValueError(f"{path.name}: ZIP phải có đúng 1 tệp, đang có {len(infos)}")
        info = infos[0]
        name = info.filename
        if (
            info.is_dir()
            or stat.S_ISLNK(info.external_attr >> 16)
            or not name
            or name.startswith(("/", "\\"))
            or ":" in name
            or ".." in pathlib.PurePosixPath(name).parts
            or ".." in pathlib.PureWindowsPath(name).parts
        ):
            raise ValueError(f"{path.name}: tên tệp trong ZIP không an toàn: {name!r}")
        if info.file_size > MAX_ZIP_BYTES:
            raise ValueError(f"{path.name}: tệp giải nén quá lớn ({info.file_size} > {MAX_ZIP_BYTES})")
        with z.open(info) as fp:
            raw = fp.read(MAX_ZIP_BYTES + 1)
        if len(raw) > MAX_ZIP_BYTES:
            raise ValueError(f"{path.name}: dữ liệu giải nén vượt trần {MAX_ZIP_BYTES} byte")
        return raw


def binance_archive(asset: str, tf: str) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    ts: list[NDArray[np.int64]] = []
    px: list[NDArray[np.int64]] = []
    idle: list[NDArray[np.bool_]] = []
    folder = CACHE / "binance" / f"{asset}USDT" / tf.replace("1M", "1mo")
    for f in sorted(folder.glob("*.zip")):
        raw = _read_safe_zip_csv(f)
        text = raw.decode("utf-8", errors="strict")
        ft: list[int] = []
        fpx: list[tuple[float, float, float, float]] = []
        fvol: list[bool] = []
        for idx, row in enumerate(csv.reader(io.StringIO(text))):
            if not row or (len(row) == 1 and not row[0].strip()):
                continue
            label = f"{f.name}#{idx}"
            if len(row) < 7:
                raise ValueError(f"{label}: dòng CSV thiếu cột (cần >= 7, đang có {len(row)})")
            open_raw = _parse_int_exact(row[0], f"{label}.open_time")
            close_raw = _parse_int_exact(row[6], f"{label}.close_time")
            open_ms, _ = _norm_open_close(open_raw, close_raw, label)
            o = _parse_float_finite(row[1], f"{label}.open")
            h = _parse_float_finite(row[2], f"{label}.high")
            l = _parse_float_finite(row[3], f"{label}.low")
            c = _parse_float_finite(row[4], f"{label}.close")
            vol = _parse_float_finite(row[5], f"{label}.volume")
            quote_vol = _parse_float_finite(row[7], f"{label}.quote_volume") if len(row) > 7 else None
            trades = _parse_int_exact(row[8], f"{label}.trades") if len(row) > 8 else None
            _check_ohlc_row(label, o, h, l, c, vol, quote_vol, trades)
            ft.append(open_ms)
            fpx.append((o, h, l, c))
            fvol.append(vol == 0)
        if not ft:
            continue
        ts.append(np.array(ft, dtype=np.int64))
        px.append(units(asset, np.array(fpx, dtype=np.float64)))
        idle.append(np.array(fvol, dtype=bool))
    if not ts:
        return np.empty(0, np.int64), np.empty((0, 4), np.int64), np.empty(0, bool)
    t_all = np.concatenate(ts)
    px_all = np.concatenate(px)
    idle_all = np.concatenate(idle)
    order = np.argsort(t_all, kind="stable")
    t_all, px_all, idle_all = t_all[order], px_all[order], idle_all[order]
    if len(t_all) > 1 and (np.diff(t_all) == 0).any():
        bad = int(np.flatnonzero(np.diff(t_all) == 0)[0])
        raise ValueError(f"{asset} {tf}: trùng mốc thời gian {int(t_all[bad])} trong tệp lưu trữ")
    return t_all, px_all, idle_all


def bitstamp_minutes() -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    npz = CACHE / "bitstamp.npz"
    if not npz.exists():
        rows: dict[int, list[float]] = {}
        for f in sorted((CACHE / "bitstamp").glob("*.json")):
            payload = json.loads(f.read_bytes())
            data_obj = payload.get("data") if isinstance(payload, dict) else None
            ohlc_rows = data_obj.get("ohlc") if isinstance(data_obj, dict) else None
            if not isinstance(ohlc_rows, list):
                raise ValueError(f"{f.name}: thiếu mảng data.ohlc hợp lệ")
            for idx, r in enumerate(ohlc_rows):
                label = f"{f.name}#{idx}"
                if not isinstance(r, dict):
                    raise ValueError(f"{label}: dòng Bitstamp phải là đối tượng JSON")
                ts_sec = _parse_int_exact(r.get("timestamp"), f"{label}.timestamp")
                if ts_sec <= 0:
                    raise ValueError(f"{label}: timestamp phải dương ({ts_sec})")
                o = _parse_float_finite(r.get("open"), f"{label}.open")
                h = _parse_float_finite(r.get("high"), f"{label}.high")
                l = _parse_float_finite(r.get("low"), f"{label}.low")
                c = _parse_float_finite(r.get("close"), f"{label}.close")
                vol = _parse_float_finite(r.get("volume"), f"{label}.volume")
                _check_ohlc_row(label, o, h, l, c, vol)
                rows[ts_sec] = [o, h, l, c, vol]
        if not rows:
            raise ValueError("bitstamp: không có nến 1 phút nào trong bộ nhớ đệm")
        t = np.array(sorted(rows), np.int64)
        a = np.array([rows[int(x)] for x in t], dtype=np.float64)
        buf = io.BytesIO()
        np.savez(buf, t=t * 1000, px=units("BTC", a[:, :4]), idle=a[:, 4] == 0)
        save(npz, buf.getvalue())
    with np.load(npz) as d:
        return d["t"], d["px"], d["idle"]


def resample(
    tf: str,
    t: NDArray[np.int64],
    px: NDArray[np.int64],
    idle: NDArray[np.bool_],
    at: int | None = None,
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    """Gộp nến khung nhỏ thành khung tf; chỉ nến có giao dịch quyết định giá, ô trống giữ giá đóng trước đó."""
    s = slot(tf, t, at)
    first = np.flatnonzero(np.r_[True, s[1:] != s[:-1]])
    live = np.flatnonzero(~idle)
    out = np.empty((len(first), 4), np.int64)
    ends = np.r_[first[1:], len(s)]
    lo, hi = np.searchsorted(live, first), np.searchsorted(live, ends)
    quiet = lo == hi
    out[quiet] = px[first[quiet], 3][:, None]
    a, b, lp = lo[~quiet], hi[~quiet], px[live]
    if len(a):
        out[~quiet] = np.stack([lp[a, 0], np.maximum.reduceat(lp[:, 1], a), np.minimum.reduceat(lp[:, 2], a), lp[b - 1, 3]], 1)
    return s[first], out, quiet


def densify(
    s: NDArray[np.int64],
    px: NDArray[np.int64],
    idle: NDArray[np.bool_],
) -> tuple[NDArray[np.int64], NDArray[np.bool_], int]:
    """Trải nến lên lưới liên tục, ô thiếu thành nến phẳng có cờ."""
    keep = np.r_[True, s[1:] != s[:-1]]
    if not keep.all():
        raise ValueError(f"{(~keep).sum()} ô nến trùng nhau")
    full = np.arange(s[0], s[-1] + 1)
    src = np.searchsorted(s, full, side="right") - 1
    have = s[src] == full
    out = np.where(have[:, None], px[src], px[src, 3][:, None])
    return out, np.where(have, idle[src], True), int((~have).sum())


def series(
    asset: str,
    tf: str,
    until: float | None = None,
) -> tuple[int, NDArray[np.int64], NDArray[np.bool_], int, int]:
    """-> (giờ mở nến đầu, ohlc, cờ không giao dịch, vị trí nến Binance đầu tiên, số ô phải điền)"""
    t, px, idle = binance_archive(asset, tf)
    if not len(t):
        raise ValueError(f"{asset} {tf}: tệp lưu trữ rỗng")
    order = np.argsort(t, kind="stable")
    t, px, idle = t[order], px[order], idle[order]
    at = int(t[-1]) if tf == "3d" else None
    # Tệp theo tháng có ba lỗi: bỏ sót nến vắt qua hai tháng (3d, 1w), 20 giờ nến lệch lưới phút sau sự cố
    # 08-09/02/2018, và nến sai trong BAD_DAYS. API có bản đúng, nên bỏ nến sai rồi hỏi lại API từng chỗ hổng.
    s = slot(tf, t, at)
    ok = ~np.isin(t.astype("datetime64[ms]").astype("datetime64[D]"), np.array(BAD_DAYS, "datetime64[D]"))
    if tf != "1M":
        ok &= s * GRID[tf][0] + phase(tf, at) == t
    t, px, idle, s = t[ok], px[ok], idle[ok], s[ok]
    if not len(t):
        raise ValueError(f"{asset} {tf}: không còn nến hợp lệ nào trong tệp lưu trữ")
    asks: list[tuple[int, int | None, float | None]] = [
        (slot_time(tf, s[i] + 1, at), slot_time(tf, s[i + 1], at), None)
        for i in np.flatnonzero(np.diff(s) > 1)
    ]
    asks.extend([(0, slot_time(tf, s[0], at), None), (slot_time(tf, s[-1] + 1, at), None, until)])  # nến đầu tiên cũng có thể vắt qua hai tháng
    with cf.ThreadPoolExecutor(6) as ex:
        parts = [(t, px, idle), *ex.map(lambda a: api_klines(asset, tf, *a), asks)]
    t, px, idle = (np.concatenate(x) for x in zip(*parts, strict=True))
    order = np.argsort(t, kind="stable")
    s, px, idle = slot(tf, t[order], at), px[order], idle[order]
    if asset != "BTC":
        ohlc, idle, filled = densify(s, px, idle)
        return slot_time(tf, s[0], at), ohlc, idle, 0, filled
    begin = slot(tf, SWITCH + (GRID[tf][0] or 31 * DAY) - 1) if slot_time(tf, slot(tf, SWITCH)) != SWITCH else slot(tf, SWITCH)
    keep = s >= begin
    s, px, idle = s[keep], px[keep], idle[keep]

    bt, bpx, bidle = bitstamp_minutes()
    bs, bpx, bidle = resample(tf, bt, bpx, bidle)
    old = bs < begin
    if not (len(s) and len(bs[old]) and s[0] == begin and bs[old][-1] == begin - 1):
        raise ValueError(f"{asset} {tf}: mốc nối Bitstamp/Binance không khớp ({begin})")
    ohlc, idle, filled = densify(np.r_[bs[old], s], np.concatenate([bpx[old], px]), np.r_[bidle[old], idle])
    return slot_time(tf, bs[0]), ohlc, idle, int(old.sum()), filled


def write(
    asset: str,
    tf: str,
    start: int,
    ohlc: NDArray[np.int64],
    idle: NDArray[np.bool_],
    switch: int,
    keep_blocks: int = 0,
    old_blocks: Sequence[dict[str, Any]] = (),
    seam: Sequence[int] | _UnsetType | None = _UNSET,
    stage: pathlib.Path | None = None,
    store_blocks: bool | None = None,
) -> dict[str, Any]:
    target = stage if stage is not None else OUT
    if store_blocks is None:
        store_blocks = tf in STORED_TFS
    blocks: list[dict[str, Any]]
    derived_entry: dict[str, str]
    if store_blocks:
        blocks = list(old_blocks[:keep_blocks])
        for b in range(keep_blocks, -(-len(ohlc) // BLOCK)):
            part = slice(b * BLOCK, b * BLOCK + BLOCK + OVERLAP)
            data = codec.encode(ohlc[part], idle[part])
            name = f"{asset.lower()}/{tf.replace('1M', '1mo')}-{b:02d}.bin"
            save(target / name, data)
            blocks.append({"file": name, "bytes": len(data), "hash": codec.stamp(data)})
        derived_entry = {}
    else:
        if tf not in DERIVED_FROM:
            raise ValueError(f"{asset} {tf}: khung không có khung nền dẫn xuất")
        if len(ohlc) == 0 or (ohlc < 1).any() or (ohlc > MOST).any():
            raise ValueError(f"{asset} {tf}: giá OHLC ngoài khoảng hợp lệ [1, {MOST}]")
        blocks = []
        derived_entry = {"derivedFrom": DERIVED_FROM[tf]}
    first = int(slot(tf, start, start))
    # Nến chứa lúc đổi sàn lấy trọn từ Bitstamp, còn khung nhỏ hơn thì nửa Bitstamp nửa Binance. Ghi ra đây để trang thay vào sau khi gộp.
    seam_entry: dict[str, list[int]]
    if isinstance(seam, _UnsetType):
        seam_entry = {"seam": ohlc[switch - 1].tolist()} if switch and slot_time(tf, first + switch, start) != SWITCH else {}
    elif seam is None:
        seam_entry = {}
    else:
        seam_entry = {"seam": _check_seam(list(seam), f"{asset} {tf}")}
    return {
        "start": start, "step": GRID[tf][0], "count": len(ohlc), "binanceFrom": switch,
        "end": slot_time(tf, first + len(ohlc), start), "close": int(ohlc[-1, 3]), "idle": int(idle.sum()),
        **seam_entry, **derived_entry, "blocks": blocks,
    }


def read(blocks: Sequence[dict[str, Any]]) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    """Các khối liên tiếp -> (ohlc, idle), đã bỏ phần chồng."""
    parts = [codec.decode((OUT / b["file"]).read_bytes()) for b in blocks]
    ohlc = np.concatenate([p[0][:BLOCK] for p in parts])
    idle = np.concatenate([p[1][:BLOCK] for p in parts]).astype(bool, copy=False)
    return ohlc, idle


def load_manifest(path: pathlib.Path | None = None, check_compat: bool = False) -> dict[str, Any]:
    """Đọc manifest.json; khi cập nhật tăng dần thì bắt buộc khớp FORMAT, BLOCK và OVERLAP."""
    target = path if path is not None else OUT / "manifest.json"
    manifest = json.loads(target.read_text())
    if not isinstance(manifest, dict) or not isinstance(manifest.get("assets"), dict):
        raise ValueError("manifest.json sai cấu trúc gốc hoặc thiếu assets")
    if check_compat:
        for key, want in (("format", FORMAT), ("block", BLOCK), ("overlap", OVERLAP)):
            got = manifest.get(key)
            if isinstance(got, bool) or got != want:
                raise ValueError(f"manifest.json có {key}={got!r}, không khớp {want}")
    return manifest


def build(
    asset: str,
    tf: str,
    until: float | None = None,
    stage: pathlib.Path | None = None,
) -> tuple[str, str, dict[str, Any], str]:
    t0 = time.monotonic()
    start, ohlc, idle, switch, filled = series(asset, tf, until)
    meta = write(asset, tf, start, ohlc, idle, switch, stage=stage)
    size = sum(b["bytes"] for b in meta["blocks"])
    return asset, tf, meta, f"{asset:>4} {tf:>3} {len(ohlc):>9,} nến | {size / 1e6:6.2f} MB | điền {filled} ô thiếu | không giao dịch {meta['idle']:,} | {time.monotonic() - t0:.0f}s"


def update(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    until: float | None = None,
    manifest: dict[str, Any] | None = None,
    stage: pathlib.Path | None = None,
) -> tuple[str, str, dict[str, Any], str]:
    if manifest is not None:
        for key, want in (("format", FORMAT), ("block", BLOCK), ("overlap", OVERLAP)):
            got = manifest.get(key)
            if isinstance(got, bool) or got != want:
                raise ValueError(f"manifest có {key}={got!r}, không khớp {want}")
    at = meta["start"]
    first = int(slot(tf, at, at))
    switch = meta["binanceFrom"]
    expect_seam = bool(switch and slot_time(tf, first + switch, at) != SWITCH)
    has_seam = "seam" in meta
    kept_seam = meta.get("seam")
    if expect_seam:
        if not has_seam or kept_seam is None:
            raise ValueError(f"{asset} {tf}: thiếu metadata seam tại {switch}")
        kept_seam = _check_seam(kept_seam, f"{asset} {tf}")
    elif has_seam:
        raise ValueError(f"{asset} {tf}: có metadata seam không mong đợi")
    derived_from = meta.get("derivedFrom")
    if derived_from is not None:
        if derived_from != DERIVED_FROM.get(tf) or meta.get("blocks"):
            raise ValueError(f"{asset} {tf}: metadata derivedFrom không hợp lệ ({derived_from!r})")
        t, px, quiet = api_klines(asset, tf, meta["end"], until=until)
        if len(t):
            prev = int(slot(tf, meta["end"], at)) - 1
            anchor = np.full((1, 4), meta["close"], np.int64)
            o2, i2, _ = densify(np.r_[prev, slot(tf, t, at)], np.concatenate([anchor, px]), np.r_[False, quiet])
            new_count = meta["count"] + len(o2) - 1
            new_close = int(o2[-1, 3])
            new_idle = meta["idle"] + int(i2[1:].sum())
        else:
            new_count = meta["count"]
            new_close = meta["close"]
            new_idle = meta["idle"]
        seam_entry = {"seam": kept_seam} if kept_seam is not None else {}
        new: dict[str, Any] = {
            "start": at, "step": GRID[tf][0], "count": new_count, "binanceFrom": switch,
            "end": slot_time(tf, first + new_count, at), "close": new_close, "idle": new_idle,
            **seam_entry, "derivedFrom": derived_from, "blocks": [],
        }
        return asset, tf, new, f"{asset} {tf}: +{len(t)} nến (gộp từ {derived_from})"
    if not meta.get("blocks"):
        raise ValueError(f"{asset} {tf}: danh sách blocks rỗng trên khung lưu vật lý")
    last = max(0, len(meta["blocks"]) - 2)  # khối áp chót chứa phần chồng của khối cuối
    ohlc, idle = read(meta["blocks"][last:])
    t, px, quiet = api_klines(asset, tf, meta["end"], until=until)
    added_idle = 0
    if len(t):
        prev = int(slot(tf, meta["end"], at)) - 1
        o2, i2, _ = densify(np.r_[prev, slot(tf, t, at)], np.concatenate([ohlc[-1:], px]), np.r_[idle[-1:], quiet])
        ohlc, idle = np.concatenate([ohlc, o2[1:]]), np.r_[idle, i2[1:]]
        added_idle = int(i2[1:].sum())
    pad = last * BLOCK
    full = np.zeros((pad + len(ohlc), 4), np.int64)
    full[pad:] = ohlc
    flags = np.r_[np.zeros(pad, bool), idle]
    new = write(asset, tf, at, full, flags, switch, last, meta["blocks"], seam=kept_seam, stage=stage, store_blocks=True)
    new["idle"] = meta["idle"] + added_idle
    return asset, tf, new, f"{asset} {tf}: +{len(t)} nến"


def _commit_staged(
    stage_dir: pathlib.Path,
    manifest_path: str | os.PathLike[str],
    updates: Sequence[tuple[str, str, dict[str, Any]]],
    old: dict[str, Any],
) -> dict[str, Any]:
    """Đẩy các tệp .bin đã dựng từ stage_dir sang thư mục chứa manifest_path rồi thay manifest.json sau cùng; lỗi giữa chừng thì hoàn nguyên."""
    target_root = pathlib.Path(manifest_path).parent
    backup_dir = stage_dir / ".backup"
    replaced: list[tuple[pathlib.Path, pathlib.Path]] = []
    created: list[pathlib.Path] = []
    try:
        for a, tf, meta in updates:
            for b in meta["blocks"]:
                src = stage_dir / b["file"]
                if not src.exists():
                    continue
                dst = target_root / b["file"]
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.exists():
                    bak = backup_dir / b["file"]
                    bak.parent.mkdir(parents=True, exist_ok=True)
                    os.link(dst, bak)
                    replaced.append((bak, dst))
                else:
                    created.append(dst)
                src.replace(dst)
            old.setdefault(a, {"tf": {}})["tf"][tf] = meta
        out = {"format": FORMAT, "block": BLOCK, "overlap": OVERLAP, "built": int(time.time() * 1000), "assets": {
            a: {"digits": ASSETS[a], "tf": {tf: old[a]["tf"][tf] for tf in GRID if tf in old[a]["tf"]}} for a in ASSETS if a in old}}
        save(manifest_path, json.dumps(out, separators=(",", ":")).encode())
    except BaseException:
        for bak, dst in reversed(replaced):
            if bak.exists():
                bak.replace(dst)
        for dst in reversed(created):
            dst.unlink(missing_ok=True)
        raise
    else:
        return out


def main() -> None:
    path, args = OUT / "manifest.json", set(sys.argv[1:])
    if not args <= {"update", *ASSETS, *GRID}:
        raise ValueError(f"không hiểu: {args - {'update', *ASSETS, *GRID}}")
    names, tfs = [a for a in ASSETS if a in args] or list(ASSETS), [t for t in GRID if t in args] or list(GRID)
    updating = "update" in args
    if updating and not path.exists():
        raise FileNotFoundError(f"không thấy {path} để cập nhật")
    manifest = load_manifest(path, check_compat=updating) if path.exists() else None
    old = manifest["assets"] if manifest is not None else {}
    if not updating and "BTC" in names:
        bitstamp_minutes()
    stage_dir = OUT / f".stage-{os.getpid()}"
    stage_dir.mkdir(parents=True, exist_ok=True)
    failed: list[tuple[str, str]] = []
    updates: list[tuple[str, str, dict[str, Any]]] = []
    now = time.time() * 1000
    try:
        with cf.ProcessPoolExecutor(4) as ex:  # khung nhỏ nặng nhất nên chạy trước
            jobs = {
                ex.submit(update, a, tf, old[a]["tf"][tf], now, manifest, stage_dir)
                if updating
                else ex.submit(build, a, tf, now, stage_dir): (a, tf)
                for tf in tfs
                for a in names
            }
            for j in cf.as_completed(jobs):
                try:
                    a, tf, meta, line = j.result()
                except (OSError, ValueError, RuntimeError, KeyError, TypeError, zipfile.BadZipFile, csv.Error) as e:  # một dãy hỏng không làm mất công các dãy khác
                    failed.append(jobs[j])
                    print("HỎNG", *jobs[j], repr(e), flush=True)
                    continue
                updates.append((a, tf, meta))
                print(line, flush=True)
        if failed or not updates:
            sys.exit(f"còn {len(failed)} dãy hỏng: {failed}" if failed else "không có dãy nào được dựng")
        out = _commit_staged(stage_dir, path, updates, old)
    finally:
        shutil.rmtree(stage_dir, ignore_errors=True)
    for a, v in out["assets"].items():
        print(f"{a}: {sum(m['count'] for m in v['tf'].values()):,} nến, {sum(b['bytes'] for m in v['tf'].values() for b in m['blocks']) / 1e6:.1f} MB")
    sys.exit(f"còn {len(failed)} dãy hỏng: {failed}" if failed else 0)


if __name__ == "__main__":
    main()
