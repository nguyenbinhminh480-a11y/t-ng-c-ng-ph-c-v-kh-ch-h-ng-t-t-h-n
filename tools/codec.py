"""Định dạng tệp nến nén, đọc được trong trình duyệt (xem web/js/core/candles.js).

Tệp = gzip( u32 n | i32 base | 4 x u32 độ dài cột | 4 cột varint )
Cột, tính bằng cent:  gap  = zigzag(open - close trước đó)
                      body = zigzag(close - open)
                      up   = (high - max(open, close)) * 2 + cờ không giao dịch
                      down = min(open, close) - low
"""
import gzip
import struct

import numpy as np


def _varint(u):
    u = u.astype(np.uint64)
    size = 1 + (u >= 1 << 7) + (u >= 1 << 14) + (u >= 1 << 21) + (u >= 1 << 28)
    out = np.empty((len(u), 5), np.uint8)
    for k in range(5):
        out[:, k] = ((u >> np.uint64(7 * k)) & np.uint64(127)).astype(np.uint8)
        out[:, k] |= ((k + 1 < size).astype(np.uint8) << 7)
    return out[np.arange(5) < size[:, None]].tobytes()


def _unvarint(raw, n):
    b = np.frombuffer(raw, np.uint8)
    ends = np.flatnonzero(b < 128)
    assert len(ends) == n
    starts = np.r_[0, ends[:-1] + 1]
    out = np.zeros(n, np.int64)
    for k in range(5):
        i = starts + k
        ok = i <= ends
        out[ok] |= (b[i[ok]].astype(np.int64) & 127) << (7 * k)
    return out


def _zig(x):
    return (x << 1) ^ (x >> 63)


def _unzig(u):
    return (u >> 1) ^ -(u & 1)


def encode(ohlc, idle):
    """ohlc: int64 (n, 4) theo cent; idle: bool (n,)."""
    o, h, l, c = ohlc.T
    base = int(o[0])
    gap = o - np.r_[base, c[:-1]]
    up, down = h - np.maximum(o, c), np.minimum(o, c) - l
    assert (up >= 0).all() and (down >= 0).all(), "nến sai: high/low không bao trùm thân"
    cols = [_varint(x) for x in (_zig(gap), _zig(c - o), up * 2 + idle, down)]
    head = struct.pack("<Ii4I", len(o), base, *map(len, cols))
    return gzip.compress(head + b"".join(cols), 9, mtime=0)


def decode(data):
    raw = gzip.decompress(data)
    n, base, *sizes = struct.unpack_from("<Ii4I", raw)
    pos, cols = 24, []
    for s in sizes:
        cols.append(_unvarint(raw[pos : pos + s], n))
        pos += s
    gap, body, up, down = _unzig(cols[0]), _unzig(cols[1]), cols[2], cols[3]
    c = base + np.cumsum(gap + body)
    o = c - body
    ohlc = np.stack([o, np.maximum(o, c) + (up >> 1), np.minimum(o, c) - down, c], 1)
    return ohlc, (up & 1).astype(bool)
