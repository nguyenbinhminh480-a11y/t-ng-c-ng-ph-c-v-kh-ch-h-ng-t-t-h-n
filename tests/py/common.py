"""Tiện ích chung cho bộ kiểm thử Python (tests/py/)."""
from __future__ import annotations

import pathlib
import sys
import zipfile

import numpy as np

TOOLS_DIR = pathlib.Path(__file__).resolve().parent.parent.parent / "tools"


def ensure_tool_paths() -> None:
    for p in (str(TOOLS_DIR), str(TOOLS_DIR / "kernel")):
        if p not in sys.path:
            sys.path.insert(0, p)


ensure_tool_paths()


def hush(ohlc, idle):
    idle[0] = False
    ohlc[idle] = ohlc[np.maximum.accumulate(np.where(idle, 0, np.arange(len(idle)))), 3][idle, None]
    return ohlc, idle


def random_candles(n, seed=1):
    """Nến ngẫu nhiên; nến không giao dịch thì phẳng ở giá đóng trước đó, như trên sàn."""
    r = np.random.default_rng(seed)
    o = 5_000_000 + np.cumsum(r.integers(-900_000, 900_000, n) // 100)
    c = o + r.integers(-30_000, 30_000, n)
    h = np.maximum(o, c) + r.integers(0, 20_000, n)
    l = np.minimum(o, c) - r.integers(0, 20_000, n)
    return hush(np.stack([o, h, l, c], 1), r.random(n) < 0.1)


def make_zip(path, entries):
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for name, data in entries:
            z.writestr(name, data)
