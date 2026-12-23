"""Đối chiếu kho nến đã nén với sàn, lấy mẫu ngẫu nhiên và hỏi lại API.   python3 tools/verify.py [hạt giống]"""
import concurrent.futures as cf
import json
import pathlib
import random
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec  # noqa: E402
from build import API, BLOCK, GRID, OUT, cents, slot, slot_time  # noqa: E402
from fetch import get  # noqa: E402

BITSTAMP = {"1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"}


def load(tf, meta):
    parts = [codec.decode((OUT / b["file"]).read_bytes()) for b in meta["blocks"]]
    for (a, _), (b, _) in zip(parts, parts[1:]):
        k = min(len(a) - BLOCK, len(b))
        assert k > 0 and (a[BLOCK : BLOCK + k] == b[:k]).all(), f"{tf}: phần chồng giữa hai khối lệch"
    ohlc = np.concatenate([p[0][:BLOCK] for p in parts])
    idle = np.concatenate([p[1][:BLOCK] for p in parts])
    assert len(ohlc) == meta["count"], tf
    assert slot_time(tf, slot(tf, meta["start"]) + meta["count"]) == meta["end"], tf
    return ohlc, idle


def compare(tf, meta, ohlc, idle, i, src):
    """So 1000 nến từ vị trí i. -> (số nến so được, số nến lệch, ví dụ)"""
    first = int(slot(tf, meta["start"]))
    t0 = slot_time(tf, first + i)
    if src == "binance":
        rows = json.loads(get(API.format(tf, t0)))
        t = np.array([r[0] for r in rows], np.int64)
        px = cents(np.array([[float(x) for x in r[1:5]] for r in rows]))
        live = np.array([float(r[5]) > 0 for r in rows])
    else:
        step = GRID[tf][0] // 1000
        rows = json.loads(get(f"https://www.bitstamp.net/api/v2/ohlc/btcusd/?step={step}&limit=1000&start={t0 // 1000}"))["data"]["ohlc"]
        t = np.array([int(r["timestamp"]) * 1000 for r in rows], np.int64)
        px = cents(np.array([[float(r[k]) for k in ("open", "high", "low", "close")] for r in rows]))
        live = np.array([float(r["volume"]) > 0 for r in rows])
    at = slot(tf, t) - first
    ok = (at >= 0) & (at < (meta["count"] if src == "binance" else meta["binanceFrom"])) & live
    at, px, t = at[ok], px[ok], t[ok]
    bad = np.flatnonzero((ohlc[at] != px).any(1))
    eg = [(str(np.datetime64(int(t[k]), "ms")), ohlc[at[k]].tolist(), px[k].tolist()) for k in bad[:2]]
    return src, tf, len(at), len(bad), eg


def main():
    random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
    man = json.loads((OUT / "manifest.json").read_text())["tf"]
    with cf.ThreadPoolExecutor(12) as ex:
        data = dict(zip(man, ex.map(lambda k: load(k, man[k]), man)))
        jobs = []
        for tf, m in man.items():
            s, n = m["binanceFrom"], m["count"]
            starts = {s, max(s, n - 900)} | {random.randrange(s, n) for _ in range(6 if n - s > 5000 else 1)}
            jobs += [ex.submit(compare, tf, m, *data[tf], i, "binance") for i in starts]
            if tf in BITSTAMP:
                starts = {0, max(0, s - 1000)} | {random.randrange(0, s) for _ in range(6 if s > 5000 else 1)}
                jobs += [ex.submit(compare, tf, m, *data[tf], i, "bitstamp") for i in starts]
        res = [j.result() for j in jobs]
    total = {}
    for src, tf, n, bad, eg in res:
        x = total.setdefault((src, tf), [0, 0, []])
        x[0] += n; x[1] += bad; x[2] += eg
    for (src, tf), (n, bad, eg) in total.items():
        print(f"{src:>8} {tf:>3}: {n - bad:>6,}/{n:,} nến khớp" + (f"   LỆCH {bad}: {eg[:2]}" if bad else ""))
    n, bad = sum(v[0] for v in total.values()), sum(v[1] for v in total.values())
    print(f"Tổng: {n - bad:,}/{n:,} nến mẫu khớp tuyệt đối với sàn")
    return bad


if __name__ == "__main__":
    sys.exit(1 if main() else 0)
