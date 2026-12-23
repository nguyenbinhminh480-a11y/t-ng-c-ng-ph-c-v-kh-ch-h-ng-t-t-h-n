"""Ghép nến gốc trong .cache/ thành web/data/*.bin + manifest.json.

    python3 tools/fetch.py && python3 tools/build.py     dựng lại toàn bộ
    python3 tools/build.py 1m 1w                         chỉ dựng lại vài khung
    python3 tools/build.py update                        chỉ nối thêm nến mới (dùng trong CI)
"""
import concurrent.futures as cf
import datetime as dt
import hashlib
import io
import json
import pathlib
import sys
import time
import zipfile

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec  # noqa: E402
from fetch import CACHE, ROOT, get, save  # noqa: E402

OUT = ROOT / "web" / "data"
MIN = 60_000
DAY = 1440 * MIN
# khung -> (độ dài ms, lệch so với mốc 1970). Tuần mở thứ Hai; lưới 3 ngày theo Binance. Tháng: xử lý riêng.
GRID = {
    "1m": (MIN, 0), "3m": (3 * MIN, 0), "5m": (5 * MIN, 0), "15m": (15 * MIN, 0), "30m": (30 * MIN, 0),
    "1h": (60 * MIN, 0), "2h": (120 * MIN, 0), "4h": (240 * MIN, 0), "6h": (360 * MIN, 0),
    "8h": (480 * MIN, 0), "12h": (720 * MIN, 0), "1d": (DAY, 0), "3d": (3 * DAY, DAY), "1w": (7 * DAY, 4 * DAY),
    "1M": (0, 0),
}
SWITCH = 1502942400000  # 17/08/2017 04:00 UTC: nến Binance đầu tiên
BLOCK, OVERLAP = 262_144, 600  # mỗi tệp chứa thêm 600 nến kế tiếp để so khớp không bị cắt ở mép
API = "https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval={}&startTime={}&limit=1000"


def slot(tf, ms):
    """Số thứ tự tuyệt đối của ô nến chứa thời điểm ms."""
    ms = np.asarray(ms, np.int64)
    if tf == "1M":
        return ms.astype("datetime64[ms]").astype("datetime64[M]").astype(np.int64)
    step, off = GRID[tf]
    return (ms - off) // step


def slot_time(tf, s):
    if tf == "1M":
        return int(np.datetime64(int(s), "M").astype("datetime64[ms]").astype(np.int64))
    step, off = GRID[tf]
    return int(s) * step + off


def cents(x):
    """USD -> cent. Cả lịch sử chỉ có một nến lẻ hơn cent (1m 04/12/2018 14:13 UTC, open 4000,151 và low 3998,031); nhiều hơn là dữ liệu lạ."""
    y = np.round(x * 100)
    odd = int((np.abs(x * 100 - y) > 1e-4).sum())
    assert odd <= 2, f"{odd} giá có hơn 2 số lẻ"
    return y.astype(np.int64)


def api_klines(tf, start, stop=None):
    """Nến Binance đã đóng, từ start (ms) đến trước stop."""
    rows = []
    while True:
        page = json.loads(get(API.format(tf, start)))
        rows += [r for r in page if stop is None or r[0] < stop]
        if len(page) < 1000 or (stop is not None and page[-1][0] >= stop):
            break
        start = page[-1][0] + 1
    now = time.time() * 1000
    rows = [r for r in rows if r[6] < now]
    a = np.array([[float(x) for x in r[:6]] for r in rows]).reshape(-1, 6)
    return a[:, 0].astype(np.int64), cents(a[:, 1:5]), a[:, 5] == 0


def binance_archive(tf):
    ts, px, idle = [], [], []
    for f in sorted((CACHE / "binance" / tf.replace("1M", "1mo")).glob("*.zip")):
        z = zipfile.ZipFile(f)
        a = np.loadtxt(io.BytesIO(z.read(z.namelist()[0])), delimiter=",", usecols=range(6), ndmin=2)
        t = a[:, 0]
        ts.append(np.where(t > 1e14, t // 1000, t).astype(np.int64))  # từ 2025 tệp dùng micro giây
        px.append(cents(a[:, 1:5]))
        idle.append(a[:, 5] == 0)
    return np.concatenate(ts), np.concatenate(px), np.concatenate(idle)


def bitstamp_minutes():
    npz = CACHE / "bitstamp.npz"
    if not npz.exists():
        rows = {}
        for f in sorted((CACHE / "bitstamp").glob("*.json")):
            for r in json.loads(f.read_bytes())["data"]["ohlc"]:
                rows[int(r["timestamp"])] = [float(r[k]) for k in ("open", "high", "low", "close", "volume")]
        t = np.array(sorted(rows), np.int64)
        a = np.array([rows[int(x)] for x in t])
        np.savez(npz, t=t * 1000, px=cents(a[:, :4]), idle=a[:, 4] == 0)
    d = np.load(npz)
    return d["t"], d["px"], d["idle"]


def resample(tf, t, px, idle):
    """Gộp nến 1 phút thành khung tf; chỉ phút có giao dịch quyết định giá, ô trống giữ giá đóng trước đó."""
    s = slot(tf, t)
    first = np.flatnonzero(np.r_[True, s[1:] != s[:-1]])
    live = np.flatnonzero(~idle)
    out = np.empty((len(first), 4), np.int64)
    ends = np.r_[first[1:], len(s)]
    lo, hi = np.searchsorted(live, first), np.searchsorted(live, ends)
    quiet = lo == hi
    out[quiet] = px[first[quiet], 3][:, None]
    a, b, lp = lo[~quiet], hi[~quiet], px[live]
    if len(a):
        out[~quiet] = np.stack([lp[a, 0], np.maximum.reduceat(lp[:, 1], a), np.minimum.reduceat(lp[:, 2], a), lp[b - 1, 3]], 1)
    return s[first], out, quiet


def densify(s, px, idle):
    """Trải nến lên lưới liên tục, ô thiếu thành nến phẳng có cờ."""
    keep = np.r_[True, s[1:] != s[:-1]]
    if not keep.all():
        raise ValueError(f"{(~keep).sum()} ô nến trùng nhau")
    full = np.arange(s[0], s[-1] + 1)
    src = np.searchsorted(s, full, side="right") - 1
    have = s[src] == full
    out = np.where(have[:, None], px[src], px[src, 3][:, None])
    return out, np.where(have, idle[src], True), int((~have).sum())


def series(tf):
    t, px, idle = binance_archive(tf)
    # Tệp theo tháng có hai lỗi: bỏ sót nến vắt qua hai tháng (3d, 1w) và 20 giờ nến lệch lưới phút sau sự cố
    # 08-09/02/2018. API có bản đúng cho cả hai, nên bỏ nến lệch lưới rồi hỏi lại API từng chỗ hổng.
    s = slot(tf, t)
    if tf != "1M":
        ok = s * GRID[tf][0] + GRID[tf][1] == t
        t, px, idle, s = t[ok], px[ok], idle[ok], s[ok]
    parts = [(t, px, idle)]
    for i in np.flatnonzero(np.diff(s) > 1):
        parts.append(api_klines(tf, slot_time(tf, s[i] + 1), slot_time(tf, s[i + 1])))
    if slot_time(tf, s[0]) > slot_time(tf, slot(tf, SWITCH)):
        parts.append(api_klines(tf, slot_time(tf, slot(tf, SWITCH)), slot_time(tf, s[0])))
    parts.append(api_klines(tf, slot_time(tf, s[-1] + 1)))
    t, px, idle = (np.concatenate(x) for x in zip(*parts))
    order = np.argsort(t, kind="stable")
    s, px, idle = slot(tf, t[order]), px[order], idle[order]
    begin = slot(tf, SWITCH + (GRID[tf][0] or 31 * DAY) - 1) if slot_time(tf, slot(tf, SWITCH)) != SWITCH else slot(tf, SWITCH)
    keep = s >= begin
    s, px, idle = s[keep], px[keep], idle[keep]

    bt, bpx, bidle = bitstamp_minutes()
    bs, bpx, bidle = resample(tf, bt, bpx, bidle)
    old = bs < begin
    assert s[0] == begin and bs[old][-1] == begin - 1, (tf, s[0], begin, bs[old][-1])
    ohlc, idle, filled = densify(np.r_[bs[old], s], np.concatenate([bpx[old], px]), np.r_[bidle[old], idle])
    return int(bs[0]), ohlc, idle, int(old.sum()), filled


def write(tf, start_slot, ohlc, idle, switch, keep_blocks=0, old_blocks=()):
    assert ohlc.max() < 1 << 24
    blocks = list(old_blocks[:keep_blocks])
    for b in range(keep_blocks, -(-len(ohlc) // BLOCK)):
        part = slice(b * BLOCK, b * BLOCK + BLOCK + OVERLAP)
        data = codec.encode(ohlc[part], idle[part])
        name = f"{tf.replace('1M', '1mo')}-{b:02d}.bin"
        save(OUT / name, data)
        blocks.append({"file": name, "bytes": len(data), "hash": hashlib.sha256(data).hexdigest()[:10]})
    return {
        "start": slot_time(tf, start_slot), "step": GRID[tf][0], "count": len(ohlc), "binanceFrom": switch,
        "end": slot_time(tf, start_slot + len(ohlc)), "idle": int(idle.sum()), "blocks": blocks,
    }


def build(tf):
    t0 = time.time()
    start, ohlc, idle, switch, filled = series(tf)
    meta = write(tf, start, ohlc, idle, switch)
    size = sum(b["bytes"] for b in meta["blocks"])
    return tf, meta, f"{tf:>3} {len(ohlc):>9,} nến | {size / 1e6:6.2f} MB | điền {filled} ô thiếu | không giao dịch {meta['idle']:,} | {time.time() - t0:.0f}s"


def update(tf, meta):
    last = max(0, len(meta["blocks"]) - 2)  # khối áp chót chứa phần chồng của khối cuối
    parts = [codec.decode((OUT / b["file"]).read_bytes()) for b in meta["blocks"][last:]]
    ohlc = np.concatenate([p[0][:BLOCK] for p in parts])
    idle = np.concatenate([p[1][:BLOCK] for p in parts])
    first = int(slot(tf, meta["start"]))
    t, px, quiet = api_klines(tf, meta["end"])
    if len(t):
        prev = first + meta["count"] - 1
        o2, i2, _ = densify(np.r_[prev, slot(tf, t)], np.concatenate([ohlc[-1:], px]), np.r_[idle[-1:], quiet])
        ohlc, idle = np.concatenate([ohlc, o2[1:]]), np.r_[idle, i2[1:]]
    pad = last * BLOCK
    full = np.zeros((pad + len(ohlc), 4), np.int64)
    full[pad:] = ohlc
    flags = np.r_[np.zeros(pad, bool), idle]
    new = write(tf, first, full, flags, meta["binanceFrom"], last, meta["blocks"])
    new["idle"] = meta["idle"] + (int(i2[1:].sum()) if len(t) else 0)
    return tf, new, f"{tf}: +{len(t)} nến"


def main():
    path = OUT / "manifest.json"
    args = sys.argv[1:]
    old = json.loads(path.read_text())["tf"] if args and path.exists() else {}
    if args != ["update"]:
        bitstamp_minutes()
    with cf.ProcessPoolExecutor(4) as ex:
        jobs = [ex.submit(update, tf, old[tf]) if args == ["update"] else ex.submit(build, tf)
                for tf in GRID if not args or args == ["update"] or tf in args]
        for j in cf.as_completed(jobs):
            tf, old[tf], line = j.result()
            print(line, flush=True)
    done = [(tf, old[tf], "") for tf in GRID if tf in old]
    out = {"block": BLOCK, "overlap": OVERLAP, "built": int(time.time() * 1000), "tf": {tf: m for tf, m, _ in done}}
    save(path, json.dumps(out, separators=(",", ":")).encode())
    print("tổng", f"{sum(m['count'] for m in out['tf'].values()):,} nến,",
          f"{sum(b['bytes'] for m in out['tf'].values() for b in m['blocks']) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
