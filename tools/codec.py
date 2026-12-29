"""Nén và giải tệp nến bằng chính mã của trang, chạy trong Node: phần đọc và mô tả định dạng ở web/js/core/codec.js, phần nén ở tools/codec.mjs."""
from __future__ import annotations

import pathlib
import shutil
import subprocess
from typing import TYPE_CHECKING

import numpy as np

if TYPE_CHECKING:
    from numpy.typing import ArrayLike, NDArray

CLI = pathlib.Path(__file__).with_suffix(".mjs")


def _node(op: str, data: bytes) -> bytes:
    node = shutil.which("node")
    if not node:
        raise FileNotFoundError("không tìm thấy lệnh node trong PATH")
    r = subprocess.run([node, str(CLI), op], input=data, capture_output=True, check=False)
    if r.returncode:
        said = r.stderr.decode()
        raise ValueError(next((x[7:] for x in said.splitlines() if x.startswith("Error: ")), said))
    return r.stdout


def encode(ohlc: ArrayLike, idle: ArrayLike) -> bytes:
    """ohlc: số nguyên (n, 4) mở, cao, thấp, đóng; idle: bool (n,)."""
    arr = np.asarray(ohlc)
    if arr.ndim != 2 or arr.shape[1] != 4 or len(arr) == 0:
        raise ValueError("ohlc phải có dạng (n, 4) với n > 0")
    if np.issubdtype(arr.dtype, np.bool_) or not (np.issubdtype(arr.dtype, np.integer) or np.issubdtype(arr.dtype, np.floating)):
        raise ValueError("giá phải là số nguyên hữu hạn")
    if np.issubdtype(arr.dtype, np.floating) and (not np.isfinite(arr).all() or not (arr == np.trunc(arr)).all()):
        raise ValueError("giá phải là số nguyên hữu hạn")
    if arr.max() >= 2**30 or arr.min() <= -2**30:
        raise ValueError("giá vượt sức chứa của định dạng tệp")  # quá nữa thì tràn số 32 bit trước khi tới tay bộ nén
    if arr.min() < 1:
        raise ValueError("giá phải là số nguyên từ 1 tới dưới 2^30")
    quiet_raw = np.asarray(idle)
    if quiet_raw.ndim != 1 or len(quiet_raw) != len(arr):
        raise ValueError("độ dài cờ idle không khớp số nến")
    if np.issubdtype(quiet_raw.dtype, np.bool_):
        quiet = quiet_raw.astype(np.uint8)
    elif np.issubdtype(quiet_raw.dtype, np.integer):
        if ((quiet_raw != 0) & (quiet_raw != 1)).any():
            raise ValueError("cờ idle chỉ được nhận giá trị 0 hoặc 1")
        quiet = quiet_raw.astype(np.uint8)
    else:
        raise ValueError("cờ idle phải là mảng bool hoặc số nguyên 0/1")
    return _node("pack", np.uint32(len(arr)).tobytes() + arr.astype("<i4").tobytes() + quiet.tobytes())


def decode(data: bytes) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    raw = _node("unpack", data)
    if len(raw) < 4:
        raise ValueError("dữ liệu giải nén bị cắt cụt phần đầu")
    n = int(np.frombuffer(raw, "<u4", 1)[0])
    if n == 0 or len(raw) != 4 + 17 * n:
        raise ValueError(f"kích thước dữ liệu giải nén không khớp ({len(raw)} != {4 + 17 * n})")
    return np.frombuffer(raw, "<i4", 4 * n, 4).reshape(-1, 4).astype(np.int64), np.frombuffer(raw, np.uint8, n, 4 + 16 * n).astype(bool)


def stamp(data: bytes) -> str:
    """Mã kiểm mà bộ nén đã ghi ở đầu tệp; danh mục chép lại để trang biết tệp có đúng bản không."""
    return data[:8].hex()
