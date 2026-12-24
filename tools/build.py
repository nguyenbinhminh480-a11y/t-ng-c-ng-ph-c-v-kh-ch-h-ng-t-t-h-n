"""Ghép nến gốc trong .cache/ thành web/data/<đồng>/*.bin + manifest.json.

    python3 tools/fetch.py && python3 tools/build.py     dựng lại toàn bộ
    python3 tools/build.py ETH 1m 1w                     chỉ dựng lại vài đồng, vài khung
    python3 tools/build.py update                        chỉ nối thêm nến mới (dùng trong CI)
"""
import concurrent.futures as cf
import io
import json
import pathlib
import sys
import time
import zipfile

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import codec
from fetch import ASSETS, CACHE, ROOT, ask, save

OUT = ROOT / "web" / "data"
MIN = 60_000
DAY = 1440 * MIN
# khung -> (độ dài ms, lệch so với mốc 1970). Tuần mở thứ Hai. Lưới 3 ngày Binance tính từ ngày niêm yết nên mỗi đồng
# một khác: truyền at = giờ mở của một nến đã biết để lấy đúng pha. Tháng: xử lý riêng.
GRID = {
    "1m": (MIN, 0), "3m": (3 * MIN, 0), "5m": (5 * MIN, 0), "15m": (15 * MIN, 0), "30m": (30 * MIN, 0),
    "1h": (60 * MIN, 0), "2h": (120 * MIN, 0), "4h": (240 * MIN, 0), "6h": (360 * MIN, 0),
    "8h": (480 * MIN, 0), "12h": (720 * MIN, 0), "1d": (DAY, 0), "3d": (3 * DAY, DAY), "1w": (7 * DAY, 4 * DAY),
    "1M": (0, 0),
}
SWITCH = 1502942400000  # 17/08/2017 04:00 UTC: nến Binance đầu tiên; BTC trước mốc này lấy từ Bitstamp
FORMAT = 1  # cách ghi tệp nến. Đổi web/js/core/codec.js thì tăng cả ở đây lẫn trong web/js/core/catalog.js, để trang còn giữ mã cũ biết mà tự đổi bản
BLOCK, OVERLAP = 262_144, 600  # mỗi tệp chứa thêm 600 nến kế tiếp để so khớp không bị cắt ở mép
API = "https://data-api.binance.vision/api/v3/klines?symbol={}USDT&interval={}&startTime={}&limit=1000"
# Những ngày (UTC) mà tệp lưu trữ theo tháng của Binance khác với API của chính sàn, phần lớn vì tệp thiếu giao dịch.
# Tìm bằng `verify.py all`. Mọi nến mở trong các ngày này lấy từ API.
BAD_DAYS = """
    2017-08-31 2017-12-04 2017-12-07 2018-02-05 2018-02-07 2018-02-11 2018-03-04 2018-03-20 2018-03-23 2018-03-26
    2018-04-15 2018-05-16 2018-05-23 2018-05-29 2018-06-01 2018-06-05 2018-06-20 2018-09-05 2018-10-11 2019-05-08
    2019-08-20 2019-10-01 2019-12-04 2020-04-09 2020-06-14 2020-06-24 2020-10-27 2020-12-21 2021-01-11 2021-02-04
    2021-02-08 2021-04-01 2021-04-21 2021-04-22 2021-04-23 2021-06-29 2021-07-01 2021-07-25 2021-09-21 2021-09-23
    2021-09-26 2021-09-30 2021-10-20 2021-10-23 2021-10-30 2021-10-31 2021-11-01 2021-12-03 2021-12-06 2021-12-08
    2021-12-11 2021-12-12 2021-12-23 2021-12-24 2021-12-25 2021-12-26 2021-12-27 2021-12-31 2022-01-01 2022-02-05
    2022-02-23 2022-04-13 2022-04-25 2022-04-28 2022-05-01 2022-06-30
""".split()


def phase(tf, at):
    step, off = GRID[tf]
    return off if at is None else at % step


def slot(tf, ms, at=None):
    """Số thứ tự tuyệt đối của ô nến chứa thời điểm ms."""
    ms = np.asarray(ms, np.int64)
    if tf == "1M":
        return ms.astype("datetime64[ms]").astype("datetime64[M]").astype(np.int64)
    return (ms - phase(tf, at)) // GRID[tf][0]


def slot_time(tf, s, at=None):
    if tf == "1M":
        return int(np.datetime64(int(s), "M").astype("datetime64[ms]").astype(np.int64))
    return int(s) * GRID[tf][0] + phase(tf, at)


def units(asset, x):
    """USD -> số nguyên của 10^-n USD (n theo ASSETS). Vài nến tháng 12/2018 của BTC và BNB lẻ hơn bước giá của sàn
    và được làm tròn; nhiều hơn thế là dữ liệu lạ."""
    k = 10 ** ASSETS[asset]
    y = np.round(x * k)
    odd = int((np.abs(x * k - y) > 1e-4).sum())
    assert odd <= 2, f"{asset}: {odd} giá có hơn {ASSETS[asset]} số lẻ"
    return y.astype(np.int64)


def api_klines(asset, tf, start, stop=None, until=None):
    """Nến Binance đã đóng, từ start (ms) đến trước stop. Đoạn có stop là quá khứ, không đổi nữa, nên được lưu lại.
    until: giờ chung của cả lượt dựng. Khung nào cũng dừng ở đó thì khung lớn mới không dài hơn khung nhỏ, và trang mới gộp được khung lớn từ khung nhỏ."""
    kept = CACHE / "api" / asset / f"{tf}-{start}-{stop}.json".replace("1M", "1mo")
    if stop is not None and kept.exists():
        rows = json.loads(kept.read_bytes())
    else:
        rows, at = [], start
        while True:
            page = ask(API.format(asset, tf, at), 10)  # nhân 4 tiến trình
            rows += [r[:7] for r in page if stop is None or r[0] < stop]
            if len(page) < 1000 or (stop is not None and page[-1][0] >= stop):
                break
            at = page[-1][0] + 1
        if stop is not None:
            save(kept, json.dumps(rows).encode())
    settled = (until or time.time() * 1000) - MIN  # nến vừa đóng có thể còn được sàn sửa trong giây lát
    rows = [r for r in rows if r[6] < settled]
    a = np.array([[float(x) for x in r[:6]] for r in rows]).reshape(-1, 6)
    return a[:, 0].astype(np.int64), units(asset, a[:, 1:5]), a[:, 5] == 0


def binance_archive(asset, tf):
    ts, px, idle = [], [], []
    for f in sorted((CACHE / "binance" / f"{asset}USDT" / tf.replace("1M", "1mo")).glob("*.zip")):
        z = zipfile.ZipFile(f)
        a = np.loadtxt(io.BytesIO(z.read(z.namelist()[0])), delimiter=",", usecols=range(6), ndmin=2)
        t = a[:, 0]
        ts.append(np.where(t > 1e14, t // 1000, t).astype(np.int64))  # từ 2025 tệp dùng micro giây
        px.append(units(asset, a[:, 1:5]))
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
        np.savez(npz, t=t * 1000, px=units("BTC", a[:, :4]), idle=a[:, 4] == 0)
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


def series(asset, tf, until=None):
    """-> (giờ mở nến đầu, ohlc, cờ không giao dịch, vị trí nến Binance đầu tiên, số ô phải điền)"""
    t, px, idle = binance_archive(asset, tf)
    at = int(t[-1]) if tf == "3d" else None
    # Tệp theo tháng có ba lỗi: bỏ sót nến vắt qua hai tháng (3d, 1w), 20 giờ nến lệch lưới phút sau sự cố
    # 08-09/02/2018, và nến sai trong BAD_DAYS. API có bản đúng, nên bỏ nến sai rồi hỏi lại API từng chỗ hổng.
    s = slot(tf, t, at)
    ok = ~np.isin(t.astype("datetime64[ms]").astype("datetime64[D]"), np.array(BAD_DAYS, "datetime64[D]"))
    if tf != "1M":
        ok &= s * GRID[tf][0] + phase(tf, at) == t
    t, px, idle, s = t[ok], px[ok], idle[ok], s[ok]
    asks = [(slot_time(tf, s[i] + 1, at), slot_time(tf, s[i + 1], at)) for i in np.flatnonzero(np.diff(s) > 1)]
    asks += [(0, slot_time(tf, s[0], at)), (slot_time(tf, s[-1] + 1, at), None, until)]  # nến đầu tiên cũng có thể vắt qua hai tháng
    with cf.ThreadPoolExecutor(6) as ex:
        parts = [(t, px, idle), *ex.map(lambda a: api_klines(asset, tf, *a), asks)]
    t, px, idle = (np.concatenate(x) for x in zip(*parts, strict=True))
    order = np.argsort(t, kind="stable")
    s, px, idle = slot(tf, t[order], at), px[order], idle[order]
    if asset != "BTC":
        ohlc, idle, filled = densify(s, px, idle)
        return slot_time(tf, s[0], at), ohlc, idle, 0, filled
    begin = slot(tf, SWITCH + (GRID[tf][0] or 31 * DAY) - 1) if slot_time(tf, slot(tf, SWITCH)) != SWITCH else slot(tf, SWITCH)
    keep = s >= begin
    s, px, idle = s[keep], px[keep], idle[keep]

    bt, bpx, bidle = bitstamp_minutes()
    bs, bpx, bidle = resample(tf, bt, bpx, bidle)
    old = bs < begin
    assert s[0] == begin and bs[old][-1] == begin - 1, (tf, s[0], begin, bs[old][-1])
    ohlc, idle, filled = densify(np.r_[bs[old], s], np.concatenate([bpx[old], px]), np.r_[bidle[old], idle])
    return slot_time(tf, bs[0]), ohlc, idle, int(old.sum()), filled


def write(asset, tf, start, ohlc, idle, switch, keep_blocks=0, old_blocks=()):
    blocks = list(old_blocks[:keep_blocks])
    for b in range(keep_blocks, -(-len(ohlc) // BLOCK)):
        part = slice(b * BLOCK, b * BLOCK + BLOCK + OVERLAP)
        data = codec.encode(ohlc[part], idle[part])
        name = f"{asset.lower()}/{tf.replace('1M', '1mo')}-{b:02d}.bin"
        save(OUT / name, data)
        blocks.append({"file": name, "bytes": len(data), "hash": codec.stamp(data)})
    first = slot(tf, start, start)
    # Nến chứa lúc đổi sàn lấy trọn từ Bitstamp, còn khung nhỏ hơn thì nửa Bitstamp nửa Binance. Ghi ra đây để trang thay vào sau khi gộp.
    seam = {"seam": ohlc[switch - 1].tolist()} if switch and slot_time(tf, first + switch, start) != SWITCH else {}
    return {
        "start": start, "step": GRID[tf][0], "count": len(ohlc), "binanceFrom": switch,
        "end": slot_time(tf, first + len(ohlc), start), "close": int(ohlc[-1, 3]), "idle": int(idle.sum()), **seam, "blocks": blocks,
    }


def read(blocks):
    """Các khối liên tiếp -> (ohlc, idle), đã bỏ phần chồng."""
    parts = [codec.decode((OUT / b["file"]).read_bytes()) for b in blocks]
    return tuple(np.concatenate([p[k][:BLOCK] for p in parts]) for k in (0, 1))


def build(asset, tf, until=None):
    t0 = time.time()
    start, ohlc, idle, switch, filled = series(asset, tf, until)
    meta = write(asset, tf, start, ohlc, idle, switch)
    size = sum(b["bytes"] for b in meta["blocks"])
    return asset, tf, meta, f"{asset:>4} {tf:>3} {len(ohlc):>9,} nến | {size / 1e6:6.2f} MB | điền {filled} ô thiếu | không giao dịch {meta['idle']:,} | {time.time() - t0:.0f}s"


def update(asset, tf, meta, until=None):
    last = max(0, len(meta["blocks"]) - 2)  # khối áp chót chứa phần chồng của khối cuối
    ohlc, idle = read(meta["blocks"][last:])
    at = meta["start"]
    t, px, quiet = api_klines(asset, tf, meta["end"], until=until)
    if len(t):
        prev = slot(tf, meta["end"], at) - 1
        o2, i2, _ = densify(np.r_[prev, slot(tf, t, at)], np.concatenate([ohlc[-1:], px]), np.r_[idle[-1:], quiet])
        ohlc, idle = np.concatenate([ohlc, o2[1:]]), np.r_[idle, i2[1:]]
    pad = last * BLOCK
    full = np.zeros((pad + len(ohlc), 4), np.int64)
    full[pad:] = ohlc
    flags = np.r_[np.zeros(pad, bool), idle]
    new = write(asset, tf, at, full, flags, meta["binanceFrom"], last, meta["blocks"])
    new["idle"] = meta["idle"] + (int(i2[1:].sum()) if len(t) else 0)
    return asset, tf, new, f"{asset} {tf}: +{len(t)} nến"


def main():
    path, args = OUT / "manifest.json", set(sys.argv[1:])
    assert args <= {"update", *ASSETS, *GRID}, f"không hiểu: {args - {'update', *ASSETS, *GRID}}"
    names, tfs = [a for a in ASSETS if a in args] or list(ASSETS), [t for t in GRID if t in args] or list(GRID)
    old = json.loads(path.read_text())["assets"] if path.exists() else {}
    if "update" not in args and "BTC" in names:
        bitstamp_minutes()
    failed, now = [], time.time() * 1000
    with cf.ProcessPoolExecutor(4) as ex:  # khung nhỏ nặng nhất nên chạy trước
        jobs = {ex.submit(update, a, tf, old[a]["tf"][tf], now) if "update" in args else ex.submit(build, a, tf, now): (a, tf) for tf in tfs for a in names}
        for j in cf.as_completed(jobs):
            try:
                a, tf, meta, line = j.result()
            except Exception as e:  # một dãy hỏng không làm mất công các dãy khác
                failed.append(jobs[j])
                print("HỎNG", *jobs[j], repr(e), flush=True)
                continue
            old.setdefault(a, {"tf": {}})["tf"][tf] = meta
            print(line, flush=True)
    out = {"format": FORMAT, "block": BLOCK, "overlap": OVERLAP, "built": int(time.time() * 1000), "assets": {
        a: {"digits": ASSETS[a], "tf": {tf: old[a]["tf"][tf] for tf in GRID if tf in old[a]["tf"]}} for a in ASSETS if a in old}}
    save(path, json.dumps(out, separators=(",", ":")).encode())
    for a, v in out["assets"].items():
        print(f"{a}: {sum(m['count'] for m in v['tf'].values()):,} nến, {sum(b['bytes'] for m in v['tf'].values() for b in m['blocks']) / 1e6:.1f} MB")
    sys.exit(f"còn {len(failed)} dãy hỏng: {failed}" if failed else 0)


if __name__ == "__main__":
    main()
