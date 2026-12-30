"""Đối chiếu kho nến đã nén với API của sàn.

    python3 tools/verify.py                  lấy mẫu ngẫu nhiên + kiểm 1.800 nến cuối mỗi khung
    python3 tools/verify.py 7 SOL LINK       đổi hạt giống, chỉ vài đồng
    python3 tools/verify.py --since <ms>     so toàn bộ nến từ mốc giờ ms (UTC) tới cuối kho
    python3 tools/verify.py --tail 2400      đổi độ dài đoạn cuối cần kiểm (mặc định 1.800)
    python3 tools/verify.py all              so mọi nến Binance trong kho, khoảng 20 phút (giữ dưới giới hạn của sàn)
"""
from __future__ import annotations

import collections
import concurrent.futures as cf
import itertools
import pathlib
import random
import sys
from typing import TYPE_CHECKING, Any

import numpy as np

if TYPE_CHECKING:
    from collections.abc import Sequence

    from numpy.typing import NDArray

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec
from build import (
    API,
    BLOCK,
    DERIVED_FROM,
    GRID,
    MOST,
    OUT,
    OVERLAP,
    STORED_TFS,
    SWITCH,
    _check_seam,
    _parse_float_finite,
    _parse_int_exact,
    densify,
    load_manifest,
    resample,
    slot,
    slot_time,
    units,
)
from fetch import ASSETS, ask

BITSTAMP = {"1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"}
DEFAULT_TAIL = 1800  # phủ trọn 1.440 nến 1m của lượt cập nhật hằng ngày cộng thêm 6 giờ dự phòng


def _check_ohlc_and_idle(asset: str, tf: str, ohlc: NDArray[np.int64], idle: NDArray[np.bool_]) -> None:
    """Kiểm mọi bất biến OHLC [1, MOST], bao trùm thân và độ phẳng của nến không giao dịch."""
    if ohlc.ndim != 2 or ohlc.shape[1] != 4 or len(ohlc) == 0:
        raise ValueError(f"{asset} {tf}: mảng OHLC rỗng hoặc sai hình dạng")
    if len(idle) != len(ohlc):
        raise ValueError(f"{asset} {tf}: độ dài cờ idle lệch với OHLC")
    if not np.isfinite(ohlc).all():
        raise ValueError(f"{asset} {tf}: giá OHLC không hữu hạn")
    o, h, l, c = ohlc[:, 0], ohlc[:, 1], ohlc[:, 2], ohlc[:, 3]
    if (ohlc < 1).any() or (ohlc > MOST).any():
        raise ValueError(f"{asset} {tf}: giá nằm ngoài khoảng [1, {MOST}]")
    if (h < np.maximum(o, c)).any() or (l > np.minimum(o, c)).any():
        raise ValueError(f"{asset} {tf}: giá cao/thấp không bao trùm thân nến")
    if idle.any():
        prev_close = np.empty(len(ohlc), np.int64)
        prev_close[0] = o[0]
        prev_close[1:] = c[:-1]
        idx = np.flatnonzero(idle)
        flat = (o[idx] == prev_close[idx]) & (h[idx] == prev_close[idx]) & (l[idx] == prev_close[idx]) & (c[idx] == prev_close[idx])
        if not flat.all():
            bad = int(idx[int(np.flatnonzero(~flat)[0])])
            raise ValueError(f"{asset} {tf}: nến không giao dịch #{bad} không phẳng ở giá đóng trước")


def _fold_derived(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    base: tuple[str, dict[str, Any], NDArray[np.int64], NDArray[np.bool_]],
) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    """Tái tạo dãy OHLC và cờ idle của khung dẫn xuất từ khung nền vật lý, áp dụng nến seam nếu có."""
    base_tf, base_meta, base_ohlc, base_idle = base
    derived_from = meta.get("derivedFrom")
    if derived_from != base_tf or base_tf not in STORED_TFS or DERIVED_FROM.get(tf) != base_tf:
        raise ValueError(f"{asset} {tf}: khung nền dẫn xuất không hợp lệ ({derived_from!r} vs {base_tf!r})")
    if meta.get("blocks"):
        raise ValueError(f"{asset} {tf}: khung dẫn xuất không được chứa khối .bin")
    base_step = GRID[base_tf][0]
    base_t = base_meta["start"] + np.arange(len(base_ohlc), dtype=np.int64) * base_step
    mask = base_t < meta["end"]
    if not mask.any():
        raise ValueError(f"{asset} {tf}: khung nền {base_tf} không phủ mốc kết thúc của {tf}")
    at = meta["start"]
    s, out, quiet = resample(tf, base_t[mask], base_ohlc[mask], base_idle[mask], at=at)
    ohlc, idle, filled = densify(s, out, quiet)
    if filled != 0:
        raise ValueError(f"{asset} {tf}: khung nền {base_tf} bị hổng {filled} ô khi gộp sang {tf}")
    first = int(slot(tf, at, at))
    switch = meta["binanceFrom"]
    expect_seam = bool(switch and slot_time(tf, first + switch, at) != SWITCH)
    if expect_seam:
        if "seam" not in meta:
            raise ValueError(f"{asset} {tf}: thiếu metadata seam tại #{switch}")
        seam = _check_seam(meta["seam"], f"{asset} {tf}")
        ohlc = ohlc.copy()
        idle = idle.copy()
        ohlc[switch - 1] = seam
        idle[switch - 1] = False
    return ohlc, idle


def load(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    base: tuple[str, dict[str, Any], NDArray[np.int64], NDArray[np.bool_]] | None = None,
) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    derived_from = meta.get("derivedFrom")
    if derived_from is not None:
        if base is None:
            raise ValueError(f"{asset} {tf}: cần dữ liệu khung nền {derived_from} để tái tạo")
        ohlc, idle = _fold_derived(asset, tf, meta, base)
    else:
        blocks = meta.get("blocks")
        if not blocks:
            raise ValueError(f"{asset} {tf}: danh sách blocks rỗng")
        parts: list[tuple[NDArray[np.int64], NDArray[np.bool_]]] = []
        for b in blocks:
            fname = b["file"]
            if (
                not isinstance(fname, str)
                or not fname
                or fname.startswith(("/", "\\"))
                or "\\" in fname
                or ":" in fname
                or "\x00" in fname
                or ".." in pathlib.PurePosixPath(fname).parts
                or ".." in pathlib.PureWindowsPath(fname).parts
            ):
                raise ValueError(f"{asset} {tf}: tên tệp khối không an toàn: {fname!r}")
            raw = (OUT / fname).read_bytes()
            if len(raw) != b["bytes"]:
                raise ValueError(f"{asset} {tf} {fname}: sai kích thước ({len(raw)} != {b['bytes']})")
            got_hash = codec.stamp(raw)
            if got_hash != b["hash"]:
                raise ValueError(f"{asset} {tf} {fname}: sai mã băm ({got_hash} != {b['hash']})")
            parts.append(codec.decode(raw))
        for (a, ai), (b, bi) in itertools.pairwise(parts):
            k = min(len(a) - BLOCK, len(b))
            want_k = min(OVERLAP, len(b))
            if k <= 0 or k != want_k:
                raise ValueError(f"{asset} {tf}: độ dài phần chồng giữa hai khối không hợp lệ ({k} != {want_k})")
            if not (a[BLOCK : BLOCK + k] == b[:k]).all():
                raise ValueError(f"{asset} {tf}: phần chồng giá giữa hai khối lệch")
            if not (ai[BLOCK : BLOCK + k] == bi[:k]).all():
                raise ValueError(f"{asset} {tf}: phần chồng cờ idle giữa hai khối lệch")
        ohlc = np.concatenate([p[0][:BLOCK] for p in parts])
        idle = np.concatenate([p[1][:BLOCK] for p in parts]).astype(bool, copy=False)
    at = meta["start"]
    count = meta["count"]
    switch = meta["binanceFrom"]
    idle_meta = meta["idle"]
    for key, val in (("count", count), ("binanceFrom", switch), ("idle", idle_meta)):
        if isinstance(val, bool) or not isinstance(val, int):
            raise ValueError(f"{asset} {tf}: metadata {key} phải là số nguyên: {val!r}")
    if not (0 <= switch <= count):
        raise ValueError(f"{asset} {tf}: binanceFrom không hợp lệ ({switch}, count={count})")
    if not (0 <= idle_meta <= count):
        raise ValueError(f"{asset} {tf}: metadata idle không hợp lệ ({idle_meta}, count={count})")
    if len(ohlc) != count or count == 0:
        raise ValueError(f"{asset} {tf}: số nến không khớp ({len(ohlc)} != {count})")
    if int(ohlc[-1, 3]) != meta["close"]:
        raise ValueError(f"{asset} {tf}: giá đóng cuối không khớp ({int(ohlc[-1, 3])} != {meta['close']})")
    idle_sum = int(idle.sum())
    if idle_sum != idle_meta:
        raise ValueError(f"{asset} {tf}: tổng cờ idle không khớp ({idle_sum} != {idle_meta})")
    first = int(slot(tf, at, at))
    if slot_time(tf, first + count, at) != meta["end"]:
        raise ValueError(f"{asset} {tf}: mốc kết thúc end không khớp")
    expect_seam = bool(switch and slot_time(tf, first + switch, at) != SWITCH)
    if "seam" in meta:
        if not expect_seam:
            raise ValueError(f"{asset} {tf}: có metadata seam không mong đợi")
        seam = _check_seam(meta["seam"], f"{asset} {tf}")
        if seam != ohlc[switch - 1].tolist():
            raise ValueError(f"{asset} {tf}: seam lệch với nến #{switch - 1}")
    elif expect_seam:
        raise ValueError(f"{asset} {tf}: thiếu metadata seam tại #{switch}")
    _check_ohlc_and_idle(asset, tf, ohlc, idle)
    return ohlc, idle


def headroom_warnings(data: dict[tuple[str, str], tuple[NDArray[np.int64], NDArray[np.bool_]]]) -> list[str]:
    """Cảnh báo (không làm trượt kiểm tra) khi giá chạm sàn nguyên 1 hoặc >= 25% ngưỡng MOST."""
    bounds: dict[str, tuple[int, int]] = {}
    for (asset, _), (ohlc, _) in data.items():
        lo, hi = int(ohlc.min()), int(ohlc.max())
        prev = bounds.get(asset)
        bounds[asset] = (min(lo, prev[0]), max(hi, prev[1])) if prev else (lo, hi)
    warnings: list[str] = []
    warn_high = MOST // 4
    for asset, (lo, hi) in bounds.items():
        if lo <= 1:
            warnings.append(f"CẢNH BÁO {asset}: giá chạm đáy nguyên {lo} (hết dư địa chia bước giá)")
        if hi >= warn_high:
            warnings.append(f"CẢNH BÁO {asset}: giá đạt {hi:,} ({100 * hi / MOST:.1f}% ngưỡng MOST)")
    return warnings


def pick_starts(
    tf: str,
    meta: dict[str, Any],
    everything: bool = False,
    since_ms: int | None = None,
    tail: int = DEFAULT_TAIL,
) -> set[int]:
    """Chọn các chỉ số bắt đầu (mỗi lượt hỏi 1.000 nến) cho phần Binance."""
    s, n = meta["binanceFrom"], meta["count"]
    if s >= n:
        return set()
    if everything:
        return set(range(s, n, 1000))
    if since_ms is not None:
        at = meta["start"]
        first = int(slot(tf, at, at))
        lo = max(s, int(slot(tf, since_ms, at)) - first)
        return set(range(lo, n, 1000)) if lo < n else set()
    lo = max(s, n - max(1, tail))
    starts = {s, *range(lo, n, 1000)}
    starts |= {random.randrange(s, n) for _ in range(6 if n - s > 5000 else 1)}
    return starts


def parse_args(args: Sequence[str]) -> tuple[bool, int, int | None, int, list[str]]:
    everything = False
    seed = 1
    since_ms: int | None = None
    tail = DEFAULT_TAIL
    names: list[str] = []
    i = 0
    while i < len(args):
        tok = args[i]
        if tok == "all":
            everything = True
        elif tok == "--since":
            if i + 1 >= len(args):
                raise ValueError("thiếu giá trị ms sau --since")
            since_ms = int(args[i + 1])
            if since_ms < 0:
                raise ValueError("--since phải >= 0")
            i += 1
        elif tok == "--tail":
            if i + 1 >= len(args):
                raise ValueError("thiếu số nến sau --tail")
            tail = int(args[i + 1])
            if tail < 1:
                raise ValueError("--tail phải >= 1")
            i += 1
        elif tok.isascii() and tok.isdigit():
            seed = int(tok)
        elif tok in ASSETS:
            names.append(tok)
        else:
            raise ValueError(f"tham số không hiểu: {tok}")
        i += 1
    if everything and since_ms is not None:
        raise ValueError("không thể dùng đồng thời 'all' và '--since'")
    return everything, seed, since_ms, tail, names or list(ASSETS)


def compare(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    ohlc: NDArray[np.int64],
    idle: NDArray[np.bool_],
    i: int,
    src: str,
) -> tuple[str, str, str, int, list[tuple[str, Any, Any]]]:
    """So tối đa 1000 nến từ vị trí i. -> (đồng, sàn, khung, số nến đã so, [(giờ, kho, sàn) của các nến lệch])"""
    at = meta["start"]
    first = int(slot(tf, at, at))
    stop = min(i + 1000, meta["count"] if src == "binance" else meta["binanceFrom"])
    t0 = slot_time(tf, first + i, at)
    rows: list[tuple[int, list[float], float]] = []
    if src == "binance":
        raw = ask(API.format(asset, tf, t0), 40)
        if not isinstance(raw, list):
            raise ValueError(f"{asset} {tf}: API Binance không trả về danh sách nến")
        for idx, r in enumerate(raw):
            if not isinstance(r, list) or len(r) < 6:
                raise ValueError(f"{asset} {tf}: dòng #{idx} từ API Binance sai cấu trúc")
            t_val = _parse_int_exact(r[0], f"{asset} {tf} binance[{idx}].open_time")
            px_vals = [_parse_float_finite(x, f"{asset} {tf} binance[{idx}].ohlc") for x in r[1:5]]
            vol_val = _parse_float_finite(r[5], f"{asset} {tf} binance[{idx}].volume")
            rows.append((t_val, px_vals, vol_val))
    else:
        resp = ask(f"https://www.bitstamp.net/api/v2/ohlc/btcusd/?step={GRID[tf][0] // 1000}&limit=1000&start={t0 // 1000}", 40)
        data_obj = resp.get("data") if isinstance(resp, dict) else None
        got = data_obj.get("ohlc") if isinstance(data_obj, dict) else None
        if not isinstance(got, list):
            raise ValueError(f"{asset} {tf}: API Bitstamp thiếu danh sách data.ohlc")
        for idx, r in enumerate(got):
            if not isinstance(r, dict) or not all(k in r for k in ("timestamp", "open", "high", "low", "close", "volume")):
                raise ValueError(f"{asset} {tf}: dòng #{idx} từ API Bitstamp sai cấu trúc")
            t_val = _parse_int_exact(r["timestamp"], f"{asset} {tf} bitstamp[{idx}].timestamp") * 1000
            px_vals = [_parse_float_finite(r[k], f"{asset} {tf} bitstamp[{idx}].{k}") for k in ("open", "high", "low", "close")]
            vol_val = _parse_float_finite(r["volume"], f"{asset} {tf} bitstamp[{idx}].volume")
            rows.append((t_val, px_vals, vol_val))
    seen = np.zeros(stop - i, bool)
    bad: list[tuple[str, Any, Any]] = []
    when = lambda k: str(np.datetime64(slot_time(tf, first + k, at), "ms"))[:16]
    for t, px, volume in rows:
        k = int(slot(tf, t, at)) - first
        if not i <= k < stop:
            continue
        if slot_time(tf, first + k, at) != t:
            bad.append((when(k), "sàn có nến lệch lưới", t))
            continue
        want = units(asset, np.array([px]))[0]
        seen[k - i] = True
        # Bitstamp ghi nến không giao dịch theo cách khác, nên chỉ so những nến có giao dịch.
        if (volume > 0 or src == "binance") and ((ohlc[k] != want).any() or (src == "binance" and idle[k] != (volume == 0))):
            bad.append((when(k), [*ohlc[k].tolist(), bool(idle[k])], [*want.tolist(), volume == 0]))
    bad += [(when(i + int(k)), ohlc[i + k].tolist(), "sàn không có nến này") for k in np.flatnonzero(~seen & ~idle[i:stop])]
    return asset, src, tf, int(seen.sum()), bad


def main() -> bool:
    everything, seed, since_ms, tail, names = parse_args(sys.argv[1:])
    random.seed(seed)
    raw_man = load_manifest(OUT / "manifest.json", check_compat=True)
    man: dict[tuple[str, str], dict[str, Any]] = {
        (a, tf): m for a, v in raw_man["assets"].items() if a in names for tf, m in v["tf"].items()
    }
    total: dict[tuple[str, str], list[Any]] = {}
    days: collections.Counter[str] = collections.Counter()
    with cf.ThreadPoolExecutor(16) as ex:
        base_keys = [k for k, m in man.items() if "derivedFrom" not in m]
        derived_keys = [k for k, m in man.items() if "derivedFrom" in m]
        data: dict[tuple[str, str], tuple[NDArray[np.int64], NDArray[np.bool_]]] = dict(
            zip(base_keys, ex.map(lambda k: load(k[0], k[1], man[k]), base_keys), strict=True)
        )
        for a, tf in derived_keys:
            m = man[a, tf]
            base_tf = m["derivedFrom"]
            if (a, base_tf) not in data:
                raise ValueError(f"{a} {tf}: thiếu khung nền {base_tf} trong danh mục")
            data[a, tf] = load(a, tf, m, base=(base_tf, man[a, base_tf], *data[a, base_tf]))
        for msg in headroom_warnings(data):
            print(msg, flush=True)
        jobs: list[cf.Future[tuple[str, str, str, int, list[tuple[str, Any, Any]]]]] = []
        for (a, tf), m in man.items():
            s = m["binanceFrom"]
            starts = pick_starts(tf, m, everything=everything, since_ms=since_ms, tail=tail)
            jobs += [ex.submit(compare, a, tf, m, *data[a, tf], i, "binance") for i in starts]
            if s and tf in BITSTAMP and not everything and since_ms is None:
                b_starts = {0, max(0, s - 1000)} | {random.randrange(0, s) for _ in range(6 if s > 5000 else 1)}
                jobs += [ex.submit(compare, a, tf, m, *data[a, tf], i, "bitstamp") for i in b_starts]
        for done, j in enumerate(cf.as_completed(jobs), 1):
            a, src, tf, n, bad = j.result()
            x = total.setdefault((a, src), [0, []])
            x[0] += n
            x[1] += [(tf, *b) for b in bad]
            days.update(b[0][:10] for b in bad)
            if done % 2000 == 0:
                print(f"  {done}/{len(jobs)} lần hỏi, {sum(v[0] for v in total.values()):,} nến, lệch {sum(days.values())}", flush=True)
    for (a, src), (n, bad) in total.items():
        print(f"{a:>4} {src:>8}: {n:>10,} nến đã so" + (f"   LỆCH {len(bad)}: {bad[:3]}" if bad else ""))
    print(f"Tổng: {sum(v[0] for v in total.values()):,} nến, lệch {sum(days.values())}")
    if days:
        print("Các ngày có nến lệch:", *sorted(days))
    return bool(days)


if __name__ == "__main__":
    sys.exit(main())
