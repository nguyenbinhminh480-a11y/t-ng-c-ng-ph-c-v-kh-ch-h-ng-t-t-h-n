"""Kiểm biên dữ liệu OHLC, lưới thời gian, chuyển đổi đơn vị giá và giải nén ZIP an toàn."""
from __future__ import annotations

import math
import pathlib
import stat
import zipfile
from typing import TYPE_CHECKING, Any

import numpy as np
from fetch import ASSETS

if TYPE_CHECKING:
    from numpy.typing import ArrayLike, NDArray

MIN = 60_000
DAY = 1440 * MIN
GRID: dict[str, tuple[int, int]] = {
    "1m": (MIN, 0), "3m": (3 * MIN, 0), "5m": (5 * MIN, 0), "15m": (15 * MIN, 0), "30m": (30 * MIN, 0),
    "1h": (60 * MIN, 0), "2h": (120 * MIN, 0), "4h": (240 * MIN, 0), "6h": (360 * MIN, 0),
    "8h": (480 * MIN, 0), "12h": (720 * MIN, 0), "1d": (DAY, 0), "3d": (3 * DAY, DAY), "1w": (7 * DAY, 4 * DAY),
    "1M": (0, 0),
}
MOST = 2**30 - 1
MAX_ZIP_BYTES = 50 * 1024 * 1024
US_THRESHOLD = 10**14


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
    """USD -> số nguyên của 10^-n USD (n theo ASSETS)."""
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


def _read_safe_zip_csv(path: pathlib.Path, max_zip_bytes: int = MAX_ZIP_BYTES) -> bytes:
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
        if info.file_size > max_zip_bytes:
            raise ValueError(f"{path.name}: tệp giải nén quá lớn ({info.file_size} > {max_zip_bytes})")
        with z.open(info) as fp:
            raw = fp.read(max_zip_bytes + 1)
        if len(raw) > max_zip_bytes:
            raise ValueError(f"{path.name}: dữ liệu giải nén vượt trần {max_zip_bytes} byte")
        return raw
