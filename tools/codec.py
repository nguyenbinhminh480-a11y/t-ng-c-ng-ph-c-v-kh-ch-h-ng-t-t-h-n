"""Nén và giải tệp nến bằng chính mã của trang, chạy trong Node: phần đọc và mô tả định dạng ở web/js/core/codec.js, phần nén ở tools/codec.mjs."""
import pathlib
import subprocess

import numpy as np

CLI = pathlib.Path(__file__).with_suffix(".mjs")


def _node(op, data):
    r = subprocess.run(["node", CLI, op], input=data, capture_output=True, check=False)
    if r.returncode:
        said = r.stderr.decode()
        raise ValueError(next((x[7:] for x in said.splitlines() if x.startswith("Error: ")), said))
    return r.stdout


def encode(ohlc, idle):
    """ohlc: số nguyên (n, 4) mở, cao, thấp, đóng; idle: bool (n,)."""
    assert np.abs(ohlc).max() < 2**30, "giá vượt sức chứa của định dạng tệp"  # quá nữa thì tràn số 32 bit trước khi tới tay bộ nén
    return _node("pack", np.uint32(len(ohlc)).tobytes() + ohlc.astype("<i4").tobytes() + np.asarray(idle, np.uint8).tobytes())


def decode(data):
    raw = _node("unpack", data)
    n = int(np.frombuffer(raw, "<u4", 1)[0])
    return np.frombuffer(raw, "<i4", 4 * n, 4).reshape(-1, 4).astype(np.int64), np.frombuffer(raw, np.uint8, n, 4 + 16 * n).astype(bool)


def stamp(data):
    """Mã kiểm mà bộ nén đã ghi ở đầu tệp; danh mục chép lại để trang biết tệp có đúng bản không."""
    return data[:8].hex()
