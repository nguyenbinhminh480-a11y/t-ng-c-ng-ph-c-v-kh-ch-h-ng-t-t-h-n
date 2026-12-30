"""Nạp dữ liệu nến từ Binance API, kho lưu trữ ZIP Binance, Bitstamp và gộp/trải chuỗi liên tục."""
from __future__ import annotations

import concurrent.futures as cf
import csv
import io
import json
import time
from typing import TYPE_CHECKING, Any

import numpy as np

from build_lib.validate import (
    DAY,
    GRID,
    MIN,
    _check_ohlc_row,
    _norm_open_close,
    _parse_float_finite,
    _parse_int_exact,
    _read_safe_zip_csv,
    _validate_api_rows,
    phase,
    slot,
    slot_time,
    units,
)

if TYPE_CHECKING:
    import pathlib
    from collections.abc import Callable, Sequence

    from numpy.typing import NDArray


def fetch_api_klines(
    asset: str,
    tf: str,
    start: int,
    stop: int | None,
    until: float | None,
    *,
    cache_dir: pathlib.Path,
    api_url: str,
    ask_fn: Callable[[str, int], Any],
    save_fn: Callable[[pathlib.Path, bytes], Any],
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    label = f"{asset} {tf}"
    kept = cache_dir / "api" / asset / f"{tf}-{start}-{stop}.json".replace("1M", "1mo")
    if stop is not None and kept.exists():
        rows = _validate_api_rows(json.loads(kept.read_bytes()), label)
    else:
        rows = []
        raw_rows: list[list[Any]] = []
        at = start
        while True:
            page = ask_fn(api_url.format(asset, tf, at), 10)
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
            save_fn(kept, json.dumps(raw_rows).encode())
    settled = (until or time.time() * 1000) - MIN
    rows = [r for r in rows if r[6] < settled]
    if not rows:
        return np.empty(0, np.int64), np.empty((0, 4), np.int64), np.empty(0, bool)
    t = np.array([r[0] for r in rows], dtype=np.int64)
    ohlc = np.array([r[1:5] for r in rows], dtype=np.float64)
    vol = np.array([r[5] for r in rows], dtype=np.float64)
    return t, units(asset, ohlc), vol == 0


def read_binance_archive(
    asset: str,
    tf: str,
    *,
    cache_dir: pathlib.Path,
    max_zip_bytes: int,
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    ts: list[NDArray[np.int64]] = []
    px: list[NDArray[np.int64]] = []
    idle: list[NDArray[np.bool_]] = []
    folder = cache_dir / "binance" / f"{asset}USDT" / tf.replace("1M", "1mo")
    for f in sorted(folder.glob("*.zip")):
        raw = _read_safe_zip_csv(f, max_zip_bytes)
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


def read_bitstamp_minutes(
    *,
    cache_dir: pathlib.Path,
    save_fn: Callable[[pathlib.Path, bytes], Any],
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    npz = cache_dir / "bitstamp.npz"
    if not npz.exists():
        rows: dict[int, list[float]] = {}
        for f in sorted((cache_dir / "bitstamp").glob("*.json")):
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
        save_fn(npz, buf.getvalue())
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


def assemble_series(
    asset: str,
    tf: str,
    until: float | None,
    *,
    bad_days: Sequence[str],
    switch_ms: int,
    archive_fn: Callable[[str, str], tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]],
    api_fn: Callable[[str, str, int, int | None, float | None], tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]],
    bitstamp_fn: Callable[[], tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]],
) -> tuple[int, NDArray[np.int64], NDArray[np.bool_], int, int]:
    t, px, idle = archive_fn(asset, tf)
    if not len(t):
        raise ValueError(f"{asset} {tf}: tệp lưu trữ rỗng")
    order = np.argsort(t, kind="stable")
    t, px, idle = t[order], px[order], idle[order]
    at = int(t[-1]) if tf == "3d" else None
    s = slot(tf, t, at)
    ok = ~np.isin(t.astype("datetime64[ms]").astype("datetime64[D]"), np.array(bad_days, "datetime64[D]"))
    if tf != "1M":
        ok &= s * GRID[tf][0] + phase(tf, at) == t
    t, px, idle, s = t[ok], px[ok], idle[ok], s[ok]
    if not len(t):
        raise ValueError(f"{asset} {tf}: không còn nến hợp lệ nào trong tệp lưu trữ")
    asks: list[tuple[int, int | None, float | None]] = [
        (slot_time(tf, s[i] + 1, at), slot_time(tf, s[i + 1], at), None)
        for i in np.flatnonzero(np.diff(s) > 1)
    ]
    asks.extend([(0, slot_time(tf, s[0], at), None), (slot_time(tf, s[-1] + 1, at), None, until)])
    with cf.ThreadPoolExecutor(6) as ex:
        parts = [(t, px, idle), *ex.map(lambda a: api_fn(asset, tf, *a), asks)]
    t, px, idle = (np.concatenate(x) for x in zip(*parts, strict=True))
    order = np.argsort(t, kind="stable")
    s, px, idle = slot(tf, t[order], at), px[order], idle[order]
    if asset != "BTC":
        ohlc, idle, filled = densify(s, px, idle)
        return slot_time(tf, s[0], at), ohlc, idle, 0, filled
    begin = slot(tf, switch_ms + (GRID[tf][0] or 31 * DAY) - 1) if slot_time(tf, slot(tf, switch_ms)) != switch_ms else slot(tf, switch_ms)
    keep = s >= begin
    s, px, idle = s[keep], px[keep], idle[keep]

    bt, bpx, bidle = bitstamp_fn()
    bs, bpx, bidle = resample(tf, bt, bpx, bidle)
    old = bs < begin
    if not (len(s) and len(bs[old]) and s[0] == begin and bs[old][-1] == begin - 1):
        raise ValueError(f"{asset} {tf}: mốc nối Bitstamp/Binance không khớp ({begin})")
    ohlc, idle, filled = densify(np.r_[bs[old], s], np.concatenate([bpx[old], px]), np.r_[bidle[old], idle])
    return slot_time(tf, bs[0]), ohlc, idle, int(old.sum()), filled
