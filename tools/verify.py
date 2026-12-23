"""Đối chiếu kho nến đã nén với API của sàn.

    python3 tools/verify.py              lấy mẫu ngẫu nhiên, khoảng nửa phút
    python3 tools/verify.py 7 SOL LINK   đổi hạt giống, chỉ vài đồng
    python3 tools/verify.py all          so mọi nến Binance trong kho, khoảng 20 phút (giữ dưới giới hạn của sàn)
"""
import collections
import concurrent.futures as cf
import itertools
import json
import pathlib
import random
import sys

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec
from build import API, BLOCK, GRID, OUT, slot, slot_time, units
from fetch import ASSETS, ask

BITSTAMP = {"1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d"}


def load(asset, tf, meta):
    parts = [codec.decode((OUT / b["file"]).read_bytes()) for b in meta["blocks"]]
    parts = [(o * b.get("unit", 1), i) for (o, i), b in zip(parts, meta["blocks"], strict=True)]
    for (a, _), (b, _) in itertools.pairwise(parts):
        k = min(len(a) - BLOCK, len(b))
        assert k > 0 and (a[BLOCK : BLOCK + k] == b[:k]).all(), f"{asset} {tf}: phần chồng giữa hai khối lệch"
    ohlc = np.concatenate([p[0][:BLOCK] for p in parts])
    idle = np.concatenate([p[1][:BLOCK] for p in parts])
    at = meta["start"]
    assert len(ohlc) == meta["count"] and ohlc[-1, 3] == meta["close"], (asset, tf)
    assert slot_time(tf, slot(tf, at, at) + meta["count"], at) == meta["end"], (asset, tf)
    return ohlc, idle


def compare(asset, tf, meta, ohlc, idle, i, src):
    """So tối đa 1000 nến từ vị trí i. -> (đồng, sàn, khung, số nến đã so, [(giờ, kho, sàn) của các nến lệch])"""
    at = meta["start"]
    first = int(slot(tf, at, at))
    stop = min(i + 1000, meta["count"] if src == "binance" else meta["binanceFrom"])
    t0 = slot_time(tf, first + i, at)
    if src == "binance":
        rows = [(r[0], r[1:5], float(r[5])) for r in ask(API.format(asset, tf, t0), 40)]
    else:
        got = ask(f"https://www.bitstamp.net/api/v2/ohlc/btcusd/?step={GRID[tf][0] // 1000}&limit=1000&start={t0 // 1000}", 40)["data"]["ohlc"]
        rows = [(int(r["timestamp"]) * 1000, [r[k] for k in ("open", "high", "low", "close")], float(r["volume"])) for r in got]
    seen, bad = np.zeros(stop - i, bool), []
    when = lambda k: str(np.datetime64(slot_time(tf, first + k, at), "ms"))[:16]
    for t, px, volume in rows:
        k = int(slot(tf, t, at)) - first
        if not i <= k < stop:
            continue
        if slot_time(tf, first + k, at) != t:
            bad.append((when(k), "sàn có nến lệch lưới", t))
            continue
        want = units(asset, np.array([[float(x) for x in px]]))[0]
        seen[k - i] = True
        # Bitstamp ghi nến không giao dịch theo cách khác, nên chỉ so những nến có giao dịch.
        if (volume > 0 or src == "binance") and ((ohlc[k] != want).any() or (src == "binance" and idle[k] != (volume == 0))):
            bad.append((when(k), [*ohlc[k].tolist(), bool(idle[k])], [*want.tolist(), volume == 0]))
    bad += [(when(i + int(k)), ohlc[i + k].tolist(), "sàn không có nến này") for k in np.flatnonzero(~seen & ~idle[i:stop])]
    return asset, src, tf, int(seen.sum()), bad


def main():
    args = sys.argv[1:]
    everything = "all" in args
    random.seed(next((int(a) for a in args if a.isdigit()), 1))
    names = [a for a in ASSETS if a in args] or list(ASSETS)
    man = {(a, tf): m for a, v in json.loads((OUT / "manifest.json").read_text())["assets"].items() if a in names for tf, m in v["tf"].items()}
    total, days = {}, collections.Counter()
    with cf.ThreadPoolExecutor(16) as ex:
        data = dict(zip(man, ex.map(lambda k: load(*k, man[k]), man), strict=True))
        jobs = []
        for (a, tf), m in man.items():
            s, n = m["binanceFrom"], m["count"]
            starts = range(s, n, 1000) if everything else {s, max(s, n - 900)} | {random.randrange(s, n) for _ in range(6 if n - s > 5000 else 1)}
            jobs += [ex.submit(compare, a, tf, m, *data[a, tf], i, "binance") for i in starts]
            if s and tf in BITSTAMP and not everything:
                starts = {0, max(0, s - 1000)} | {random.randrange(0, s) for _ in range(6 if s > 5000 else 1)}
                jobs += [ex.submit(compare, a, tf, m, *data[a, tf], i, "bitstamp") for i in starts]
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
