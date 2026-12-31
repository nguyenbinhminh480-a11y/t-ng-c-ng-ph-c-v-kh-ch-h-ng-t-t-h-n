"""Ghi/đọc khối .bin rANS, kiểm tương thích manifest.json, cập nhật tăng dần và commit nguyên tử."""
from __future__ import annotations

import json
import os
import pathlib
import re
import time
from typing import TYPE_CHECKING, Any

import codec
import numpy as np
from fetch import ASSETS, save

from build_lib.sources import densify, resample
from build_lib.validate import GRID, MOST, _check_seam, slot, slot_time

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping, Sequence

    from numpy.typing import NDArray


class _UnsetType:
    """Sentinel đánh dấu tham số seam chưa được truyền tường minh."""


_UNSET = _UnsetType()


def write_series(
    asset: str,
    tf: str,
    start: int,
    ohlc: NDArray[np.int64],
    idle: NDArray[np.bool_],
    switch: int,
    *,
    out_dir: pathlib.Path,
    block_size: int,
    overlap: int,
    stored_tfs: frozenset[str],
    derived_from: Mapping[str, str],
    switch_ms: int,
    keep_blocks: int = 0,
    old_blocks: Sequence[dict[str, Any]] = (),
    seam: Sequence[int] | _UnsetType | None = _UNSET,
    stage: pathlib.Path | None = None,
    store_blocks: bool | None = None,
) -> dict[str, Any]:
    target = stage if stage is not None else out_dir
    if store_blocks is None:
        store_blocks = tf in stored_tfs
    blocks: list[dict[str, Any]]
    derived_entry: dict[str, str]
    if store_blocks:
        blocks = list(old_blocks[:keep_blocks])
        for b in range(keep_blocks, -(-len(ohlc) // block_size)):
            part = slice(b * block_size, b * block_size + block_size + overlap)
            data = codec.encode(ohlc[part], idle[part])
            name = f"{asset.lower()}/{tf.replace('1M', '1mo')}-{b:02d}.bin"
            save(target / name, data)
            blocks.append({"file": name, "bytes": len(data), "hash": codec.stamp(data)})
        derived_entry = {}
    else:
        if tf not in derived_from:
            raise ValueError(f"{asset} {tf}: khung không có khung nền dẫn xuất")
        if len(ohlc) == 0 or (ohlc < 1).any() or (ohlc > MOST).any():
            raise ValueError(f"{asset} {tf}: giá OHLC ngoài khoảng hợp lệ [1, {MOST}]")
        blocks = []
        derived_entry = {"derivedFrom": derived_from[tf]}
    first = int(slot(tf, start, start))
    seam_entry: dict[str, list[int]]
    if isinstance(seam, _UnsetType):
        seam_entry = {"seam": ohlc[switch - 1].tolist()} if switch and slot_time(tf, first + switch, start) != switch_ms else {}
    elif seam is None:
        seam_entry = {}
    else:
        seam_entry = {"seam": _check_seam(list(seam), f"{asset} {tf}")}
    return {
        "start": start, "step": GRID[tf][0], "count": len(ohlc), "binanceFrom": switch,
        "end": slot_time(tf, first + len(ohlc), start), "close": int(ohlc[-1, 3]), "idle": int(idle.sum()),
        **seam_entry, **derived_entry, "blocks": blocks,
    }


def read_blocks(
    blocks: Sequence[dict[str, Any]],
    *,
    out_dir: pathlib.Path,
    block_size: int,
) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    """Các khối liên tiếp -> (ohlc, idle), đã bỏ phần chồng."""
    base, parts = out_dir.resolve(), []
    for b in blocks:
        path = (base / b["file"]).resolve() if isinstance(b["file"], str) and re.fullmatch(r"[a-z0-9]+/[a-z0-9]+-\d+\.bin", b["file"]) else None
        if path is None or path == base or not path.is_relative_to(base):
            raise ValueError(f"tên tệp khối không an toàn: {b['file']!r}")
        raw = path.read_bytes()
        if isinstance(b["bytes"], bool) or len(raw) != b["bytes"] or codec.stamp(raw) != b["hash"]:
            raise ValueError(f"{b['file']}: tệp khối hỏng kích thước hoặc mã băm")
        parts.append(codec.decode(raw))
    ohlc = np.concatenate([p[0][:block_size] for p in parts])
    idle = np.concatenate([p[1][:block_size] for p in parts]).astype(bool, copy=False)
    return ohlc, idle


def load_manifest_file(
    target: pathlib.Path,
    *,
    check_compat: bool,
    fmt: int,
    block_size: int,
    overlap: int,
) -> dict[str, Any]:
    manifest = json.loads(target.read_text())
    if not isinstance(manifest, dict) or not isinstance(manifest.get("assets"), dict):
        raise ValueError("manifest.json sai cấu trúc gốc hoặc thiếu assets")
    if check_compat:
        for key, want in (("format", fmt), ("block", block_size), ("overlap", overlap)):
            got = manifest.get(key)
            if isinstance(got, bool) or got != want:
                raise ValueError(f"manifest.json có {key}={got!r}, không khớp {want}")
    return manifest


def update_series(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    until: float | None,
    manifest: dict[str, Any] | None,
    stage: pathlib.Path | None,
    *,
    fmt: int,
    block_size: int,
    overlap: int,
    derived_from_map: Mapping[str, str],
    switch_ms: int,
    api_fn: Callable[..., tuple[NDArray[np.int64], NDArray[np.int64], NDArray[np.bool_]]],
    read_fn: Callable[[Sequence[dict[str, Any]]], tuple[NDArray[np.int64], NDArray[np.bool_]]],
    write_fn: Callable[..., dict[str, Any]],
    tail_out: dict[str, Any] | None = None,
) -> tuple[str, str, dict[str, Any], str]:
    if manifest is not None:
        for key, want in (("format", fmt), ("block", block_size), ("overlap", overlap)):
            got = manifest.get(key)
            if isinstance(got, bool) or got != want:
                raise ValueError(f"manifest có {key}={got!r}, không khớp {want}")
    at = meta["start"]
    first = int(slot(tf, at, at))
    switch = meta["binanceFrom"]
    expect_seam = bool(switch and slot_time(tf, first + switch, at) != switch_ms)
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
        if derived_from != derived_from_map.get(tf) or meta.get("blocks"):
            raise ValueError(f"{asset} {tf}: metadata derivedFrom không hợp lệ ({derived_from!r})")
        t, px, quiet = api_fn(asset, tf, meta["end"], until=until)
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
    last = max(0, len(meta["blocks"]) - 2)
    ohlc, idle = read_fn(meta["blocks"][last:])
    t, px, quiet = api_fn(asset, tf, meta["end"], until=until)
    added_idle = 0
    if len(t):
        prev = int(slot(tf, meta["end"], at)) - 1
        o2, i2, _ = densify(np.r_[prev, slot(tf, t, at)], np.concatenate([ohlc[-1:], px]), np.r_[idle[-1:], quiet])
        ohlc, idle = np.concatenate([ohlc, o2[1:]]), np.r_[idle, i2[1:]]
        added_idle = int(i2[1:].sum())
    pad = last * block_size
    full = np.zeros((pad + len(ohlc), 4), np.int64)
    full[pad:] = ohlc
    flags = np.r_[np.zeros(pad, bool), idle]
    new = write_fn(asset, tf, at, full, flags, switch, last, meta["blocks"], seam=kept_seam, stage=stage, store_blocks=True)
    new["idle"] = meta["idle"] + added_idle
    if tail_out is not None:
        tail_out["pad"] = pad
        tail_out["ohlc"] = ohlc
        tail_out["idle"] = idle
    return asset, tf, new, f"{asset} {tf}: +{len(t)} nến"


def update_derived_from_base(
    asset: str,
    tf: str,
    meta: dict[str, Any],
    base_meta: dict[str, Any],
    base_pad: int,
    base_ohlc: NDArray[np.int64],
    base_idle: NDArray[np.bool_],
    *,
    derived_from_map: Mapping[str, str],
    switch_ms: int,
) -> tuple[str, str, dict[str, Any], str] | None:
    """Gộp phần nến mới của khung dẫn xuất trực tiếp từ đuôi khung nền vừa cập nhật (0 lời gọi API)."""
    derived_from = meta.get("derivedFrom")
    if derived_from is None or derived_from != derived_from_map.get(tf) or meta.get("blocks"):
        raise ValueError(f"{asset} {tf}: metadata derivedFrom không hợp lệ ({derived_from!r})")
    at = meta["start"]
    first = int(slot(tf, at, at))
    switch = meta["binanceFrom"]
    expect_seam = bool(switch and slot_time(tf, first + switch, at) != switch_ms)
    has_seam = "seam" in meta
    kept_seam = meta.get("seam")
    if expect_seam:
        if not has_seam or kept_seam is None:
            raise ValueError(f"{asset} {tf}: thiếu metadata seam tại {switch}")
        kept_seam = _check_seam(kept_seam, f"{asset} {tf}")
    elif has_seam:
        raise ValueError(f"{asset} {tf}: có metadata seam không mong đợi")

    base_step = GRID[derived_from][0]
    tail_start_ms = base_meta["start"] + base_pad * base_step
    old_end = meta["end"]
    if old_end < tail_start_ms:
        return None
    next_slot = int(slot(tf, old_end, at))
    cand_slot = int(slot(tf, base_meta["end"], at))
    if slot_time(tf, cand_slot, at) > base_meta["end"]:
        cand_slot -= 1
    added = max(0, cand_slot - next_slot)
    if added > 0:
        cutoff_ms = slot_time(tf, cand_slot, at)
        idx0 = (old_end - tail_start_ms) // base_step
        idx1 = (cutoff_ms - tail_start_ms) // base_step
        if idx0 < 0 or idx1 > len(base_ohlc) or idx1 <= idx0:
            return None
        slice_t = tail_start_ms + np.arange(idx0, idx1, dtype=np.int64) * base_step
        s, out, quiet = resample(tf, slice_t, base_ohlc[idx0:idx1], base_idle[idx0:idx1], at=at)
        prev = next_slot - 1
        anchor = np.full((1, 4), meta["close"], np.int64)
        o2, i2, _ = densify(np.r_[prev, s], np.concatenate([anchor, out]), np.r_[False, quiet])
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
    return asset, tf, new, f"{asset} {tf}: +{added} nến (gộp từ {derived_from})"


def commit_staged(
    stage_dir: pathlib.Path,
    manifest_path: str | os.PathLike[str],
    updates: Sequence[tuple[str, str, dict[str, Any]]],
    old: dict[str, Any],
    *,
    fmt: int,
    block_size: int,
    overlap: int,
    save_fn: Callable[[Any, bytes], Any] = save,
) -> dict[str, Any]:
    """Đẩy các tệp .bin từ stage_dir sang thư mục đích rồi thay manifest.json sau cùng; lỗi thì hoàn nguyên."""
    target_root, stage_base = pathlib.Path(manifest_path).parent.resolve(), stage_dir.resolve()
    backup_dir = stage_dir / ".backup"
    replaced: list[tuple[pathlib.Path, pathlib.Path]] = []
    created: list[pathlib.Path] = []
    try:
        for a, tf, meta in updates:
            for b in meta["blocks"]:
                src = (stage_base / b["file"]).resolve() if isinstance(b["file"], str) and re.fullmatch(r"[a-z0-9]+/[a-z0-9]+-\d+\.bin", b["file"]) else None
                dst = (target_root / b["file"]).resolve() if src is not None else None
                if src is None or dst is None or not src.is_relative_to(stage_base) or not dst.is_relative_to(target_root) or dst == target_root:
                    raise ValueError(f"tên tệp khối không an toàn: {b['file']!r}")
                if not src.exists():
                    continue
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
        out = {"format": fmt, "block": block_size, "overlap": overlap, "built": int(time.time() * 1000), "assets": {
            a: {"digits": ASSETS[a], "tf": {tf: old[a]["tf"][tf] for tf in GRID if tf in old[a]["tf"]}} for a in ASSETS if a in old}}
        save_fn(manifest_path, json.dumps(out, separators=(",", ":")).encode())
    except BaseException:
        for bak, dst in reversed(replaced):
            if bak.exists():
                bak.replace(dst)
        for dst in reversed(created):
            dst.unlink(missing_ok=True)
        raise
    else:
        return out
