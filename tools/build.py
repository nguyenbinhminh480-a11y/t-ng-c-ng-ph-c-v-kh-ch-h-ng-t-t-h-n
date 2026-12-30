"""Ghép nến gốc trong .cache/ thành web/data/<đồng>/*.bin + manifest.json.

    python3 tools/fetch.py && python3 tools/build.py     dựng lại toàn bộ
    python3 tools/build.py ETH 1m 1w                     chỉ dựng lại vài đồng, vài khung
    python3 tools/build.py update                        chỉ nối thêm nến mới (dùng trong CI)
"""
from __future__ import annotations

import concurrent.futures as cf
import csv
import os
import pathlib
import shutil
import sys
import time
import zipfile
from typing import TYPE_CHECKING, Any

sys.path.insert(0, str(pathlib.Path(__file__).parent))
from build_lib.sources import (
    assemble_series,
    densify,
    fetch_api_klines,
    read_binance_archive,
    read_bitstamp_minutes,
    resample,
)
from build_lib.storage import (
    _UNSET,
    _UnsetType,
    commit_staged,
    load_manifest_file,
    read_blocks,
    update_derived_from_base,
    update_series,
    write_series,
)
from build_lib.validate import (
    DAY,
    GRID,
    MAX_ZIP_BYTES,
    MIN,
    US_THRESHOLD,
    _check_ohlc_row,
    _check_seam,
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
from fetch import ASSETS, CACHE, ROOT, ask, save

if TYPE_CHECKING:
    from collections.abc import Sequence

    import numpy as np
    from numpy.typing import NDArray

OUT = ROOT / "web" / "data"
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
API = "https://data-api.binance.vision/api/v3/klines?symbol={}USDT&interval={}&startTime={}&limit=1000"
BAD_DAYS = """
    2017-08-31 2017-12-04 2017-12-07 2018-02-05 2018-02-07 2018-02-11 2018-03-04 2018-03-20 2018-03-23 2018-03-26
    2018-04-15 2018-05-16 2018-05-23 2018-05-29 2018-06-01 2018-06-05 2018-06-20 2018-09-05 2018-10-11 2019-05-08
    2019-08-20 2019-10-01 2019-12-04 2020-04-09 2020-06-14 2020-06-24 2020-10-27 2020-12-21 2021-01-11 2021-02-04
    2021-02-08 2021-04-01 2021-04-21 2021-04-22 2021-04-23 2021-06-29 2021-07-01 2021-07-25 2021-09-21 2021-09-23
    2021-09-26 2021-09-30 2021-10-20 2021-10-23 2021-10-30 2021-10-31 2021-11-01 2021-12-03 2021-12-06 2021-12-08
    2021-12-11 2021-12-12 2021-12-23 2021-12-24 2021-12-25 2021-12-26 2021-12-27 2021-12-31 2022-01-01 2022-02-05
    2022-02-23 2022-04-13 2022-04-25 2022-04-28 2022-05-01 2022-06-30
""".split()

__all__ = [
    "API", "ASSETS", "BAD_DAYS", "BLOCK", "CACHE", "DAY", "DERIVED_FROM", "FORMAT", "GRID", "MAX_ZIP_BYTES", "MIN",
    "MOST", "OUT", "OVERLAP", "ROOT", "STORED_TFS", "SWITCH", "US_THRESHOLD", "_UNSET", "_UnsetType",
    "_check_ohlc_row", "_check_seam", "_commit_staged", "_norm_open_close", "_parse_float_finite", "_parse_int_exact",
    "_read_safe_zip_csv", "_validate_api_rows", "api_klines", "ask", "binance_archive", "bitstamp_minutes", "build",
    "densify", "load_manifest", "main", "phase", "read", "resample", "save", "series", "slot", "slot_time", "units",
    "update", "write",
]


def api_klines(
    asset: str,
    tf: str,
    start: int,
    stop: int | None = None,
    until: float | None = None,
) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    return fetch_api_klines(asset, tf, start, stop, until, cache_dir=CACHE, api_url=API, ask_fn=ask, save_fn=save)


def binance_archive(asset: str, tf: str) -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    return read_binance_archive(asset, tf, cache_dir=CACHE, max_zip_bytes=MAX_ZIP_BYTES)


def bitstamp_minutes() -> tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]:
    return read_bitstamp_minutes(cache_dir=CACHE, save_fn=save)


def series(
    asset: str,
    tf: str,
    until: float | None = None,
) -> tuple[int, NDArray[np.int64], NDArray[np.bool_], int, int]:
    return assemble_series(
        asset, tf, until,
        bad_days=BAD_DAYS, switch_ms=SWITCH,
        archive_fn=binance_archive, api_fn=api_klines, bitstamp_fn=bitstamp_minutes,
    )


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
    return write_series(
        asset, tf, start, ohlc, idle, switch,
        out_dir=OUT, block_size=BLOCK, overlap=OVERLAP,
        stored_tfs=STORED_TFS, derived_from=DERIVED_FROM, switch_ms=SWITCH,
        keep_blocks=keep_blocks, old_blocks=old_blocks, seam=seam, stage=stage, store_blocks=store_blocks,
    )


def read(blocks: Sequence[dict[str, Any]]) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    return read_blocks(blocks, out_dir=OUT, block_size=BLOCK)


def load_manifest(path: pathlib.Path | None = None, check_compat: bool = False) -> dict[str, Any]:
    return load_manifest_file(
        path if path is not None else OUT / "manifest.json",
        check_compat=check_compat, fmt=FORMAT, block_size=BLOCK, overlap=OVERLAP,
    )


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
    tail_out: dict[str, Any] | None = None,
) -> tuple[str, str, dict[str, Any], str]:
    return update_series(
        asset, tf, meta, until, manifest, stage,
        fmt=FORMAT, block_size=BLOCK, overlap=OVERLAP,
        derived_from_map=DERIVED_FROM, switch_ms=SWITCH,
        api_fn=api_klines, read_fn=read, write_fn=write,
        tail_out=tail_out,
    )


def _commit_staged(
    stage_dir: pathlib.Path,
    manifest_path: str | os.PathLike[str],
    updates: Sequence[tuple[str, str, dict[str, Any]]],
    old: dict[str, Any],
) -> dict[str, Any]:
    return commit_staged(stage_dir, manifest_path, updates, old, fmt=FORMAT, block_size=BLOCK, overlap=OVERLAP, save_fn=save)


def _run_update_jobs(
    names: Sequence[str],
    tfs: Sequence[str],
    old: dict[str, Any],
    now: float,
    manifest: dict[str, Any] | None,
    stage_dir: pathlib.Path,
) -> tuple[list[tuple[str, str, dict[str, Any]]], list[tuple[str, str]]]:
    err_types = (OSError, ValueError, RuntimeError, KeyError, TypeError, zipfile.BadZipFile, csv.Error)
    base_tfs = [tf for tf in tfs if tf in STORED_TFS]
    derived_tfs = [tf for tf in tfs if tf not in STORED_TFS]
    failed: list[tuple[str, str]] = []
    updates: list[tuple[str, str, dict[str, Any]]] = []
    base_tails: dict[tuple[str, str], tuple[dict[str, Any], dict[str, Any]]] = {}

    if base_tfs:
        tails: dict[tuple[str, str], dict[str, Any]] = {(a, tf): {} for tf in base_tfs for a in names}
        workers = min(15, max(1, len(tails)))
        with cf.ThreadPoolExecutor(workers) as ex:
            jobs = {
                ex.submit(update, a, tf, old[a]["tf"][tf], now, manifest, stage_dir, tails[a, tf]): (a, tf)
                for tf in base_tfs
                for a in names
            }
            for j in cf.as_completed(jobs):
                try:
                    a, tf, meta, line = j.result()
                except err_types as e:
                    failed.append(jobs[j])
                    print("HỎNG", *jobs[j], repr(e), flush=True)
                    continue
                updates.append((a, tf, meta))
                if "ohlc" in tails[a, tf]:
                    base_tails[a, tf] = (meta, tails[a, tf])
                print(line, flush=True)

    fallback_derived: list[tuple[str, str]] = []
    for tf in derived_tfs:
        base_tf = DERIVED_FROM.get(tf)
        for a in names:
            entry = base_tails.get((a, base_tf)) if base_tf is not None else None
            if entry is None:
                fallback_derived.append((a, tf))
                continue
            base_meta, tail = entry
            try:
                folded = update_derived_from_base(
                    a, tf, old[a]["tf"][tf], base_meta, tail["pad"], tail["ohlc"], tail["idle"],
                    derived_from_map=DERIVED_FROM, switch_ms=SWITCH,
                )
            except err_types as e:
                failed.append((a, tf))
                print("HỎNG", a, tf, repr(e), flush=True)
                continue
            if folded is None:
                fallback_derived.append((a, tf))
                continue
            _, _, meta, line = folded
            updates.append((a, tf, meta))
            print(line, flush=True)

    if fallback_derived:
        workers = min(15, max(1, len(fallback_derived)))
        with cf.ThreadPoolExecutor(workers) as ex:
            jobs = {
                ex.submit(update, a, tf, old[a]["tf"][tf], now, manifest, stage_dir): (a, tf)
                for a, tf in fallback_derived
            }
            for j in cf.as_completed(jobs):
                try:
                    a, tf, meta, line = j.result()
                except err_types as e:
                    failed.append(jobs[j])
                    print("HỎNG", *jobs[j], repr(e), flush=True)
                    continue
                updates.append((a, tf, meta))
                print(line, flush=True)

    return updates, failed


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
        if updating:
            updates, failed = _run_update_jobs(names, tfs, old, now, manifest, stage_dir)
        else:
            with cf.ProcessPoolExecutor(4) as ex:
                jobs = {ex.submit(build, a, tf, now, stage_dir): (a, tf) for tf in tfs for a in names}
                for j in cf.as_completed(jobs):
                    try:
                        a, tf, meta, line = j.result()
                    except (OSError, ValueError, RuntimeError, KeyError, TypeError, zipfile.BadZipFile, csv.Error) as e:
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
