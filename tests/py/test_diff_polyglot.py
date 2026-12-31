"""Đối chiếu đa ngôn ngữ Python ↔ JS 0-crate: cùng Mulberry32 và SHA-256 trên 200 chuỗi nến biên hiểm."""
from __future__ import annotations

import hashlib
import struct
import unittest
from typing import TYPE_CHECKING

import codec
import numpy as np

if TYPE_CHECKING:
    from collections.abc import Callable

    from numpy.typing import NDArray

POLYGLOT_SEED = 0x2026_1230
POLYGLOT_CASES = 200
EXPECTED_CORPUS_SHA256 = "0f31620a8a21bb164fce44e014b2c0b07e0362ace0fa55d1df7511302740c75a"

MASK32 = 0xFFFF_FFFF
PRICE_MAX = 1_073_741_823


def mulberry32(seed: int) -> Callable[[], int]:
    """Bộ sinh số giả ngẫu nhiên Mulberry32 thuần nguyên 32-bit không dấu (khớp từng bit với JS)."""
    a = seed & MASK32

    def next_u32() -> int:
        nonlocal a
        a = (a + 0x6D2B_79F5) & MASK32
        t = ((a ^ (a >> 15)) * (1 | a)) & MASK32
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & MASK32)) ^ t) & MASK32
        return (t ^ (t >> 14)) & MASK32

    return next_u32


def _clamp(v: int, lo: int, hi: int) -> int:
    if v < lo:
        return lo
    if v > hi:
        return hi
    return v


def make_edge_case(next_u32: Callable[[], int], idx: int) -> tuple[NDArray[np.int64], NDArray[np.bool_]]:
    """Sinh chuỗi nến biên hiểm xác định theo chỉ số ca `idx` (khớp 100% tests/diff-polyglot.test.js)."""
    family = idx % 8
    n = 2 + (next_u32() % 17) if family == 3 else 18 + (next_u32() % 48)
    ohlc = np.zeros((n, 4), dtype=np.int64)
    idle = np.zeros(n, dtype=np.bool_)

    unit = 1
    price = 50_000 + (next_u32() % 100_000)
    if family == 0:
        price = PRICE_MAX - 80_000 - (next_u32() % 200_000)
    elif family == 5:
        unit = 100
        price = (100 + (next_u32() % 500)) * unit
    elif family == 7:
        price = 5 + (next_u32() % 30)

    for i in range(n):
        r0 = next_u32()
        r1 = next_u32()
        r2 = next_u32()
        r3 = next_u32()

        if family == 5 and i == (n >> 1):
            unit = 1000
            price = max(unit, (price // unit) * unit)

        is_idle = i > 0 and ((family == 1 and (r0 % 3) != 0) or (family == 3 and (r0 % 6) == 0))
        if is_idle:
            idle[i] = True
            ohlc[i] = (price, price, price, price)
            continue

        if family == 2 and (r0 % 4) != 0:
            ohlc[i] = (price, price, price, price)
            continue

        if family == 4:
            max_step = 250_000
        elif family == 7:
            max_step = 8
        elif family == 5:
            max_step = 40
        else:
            max_step = 4000

        if family == 4 and (r0 % 5) == 0:
            gap_raw = (r1 % 100_001) - 50_000
        elif family == 5:
            gap_raw = ((r1 % 5) - 2) * unit
        else:
            gap_raw = (r1 % 21) - 10

        o = _clamp(price + gap_raw, unit, PRICE_MAX - unit)
        delta = ((r2 % (2 * max_step + 1)) - max_step) * unit
        c = _clamp(o + delta, unit, PRICE_MAX - unit)

        if family == 6:
            wick_scale = 6000
        elif family == 7:
            wick_scale = 6
        elif family == 5:
            wick_scale = 15
        else:
            wick_scale = 1500

        up = (r3 % (wick_scale + 1)) * unit
        dn = ((r3 >> 16) % (wick_scale + 1)) * unit
        hi = _clamp(max(o, c) + up, max(o, c), PRICE_MAX)
        lo = _clamp(min(o, c) - dn, unit, min(o, c))

        ohlc[i] = (o, hi, lo, c)
        price = c

    return ohlc, idle


class DiffPolyglotTest(unittest.TestCase):
    def test_200_edge_cases_match_js_corpus_sha256(self) -> None:
        next_u32 = mulberry32(POLYGLOT_SEED)
        digest = hashlib.sha256()

        for idx in range(POLYGLOT_CASES):
            ohlc, idle = make_edge_case(next_u32, idx)
            encoded = codec.encode(ohlc, idle)
            digest.update(struct.pack("<I", len(encoded)))
            digest.update(encoded)

            if idx % 10 == 0:
                dec_ohlc, dec_idle = codec.decode(encoded)
                self.assertEqual(dec_ohlc.tolist(), ohlc.tolist(), f"ca #{idx}: giải nén OHLC lệch")
                self.assertEqual(dec_idle.tolist(), idle.tolist(), f"ca #{idx}: giải nén idle lệch")

        self.assertEqual(
            digest.hexdigest(),
            EXPECTED_CORPUS_SHA256,
            "SHA-256 tổng hợp 200 khối nến từ Python lệch với tests/diff-polyglot.test.js",
        )
