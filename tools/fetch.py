"""Tải nến gốc từ sàn về .cache/ (chạy lại sẽ bỏ qua phần đã có).

    python3 tools/fetch.py            mọi tài sản
    python3 tools/fetch.py ETH SOL    chỉ vài tài sản

- Binance <đồng>USDT: file nén chính thức theo tháng, đủ 15 khung, từ ngày niêm yết.
- Bitstamp BTC/USD: nến 1 phút qua API công khai, 08/2011 -> hết 08/2017 (chỉ cho BTC).
"""
import concurrent.futures as cf
import json
import pathlib
import re
import sys
import threading
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / ".cache"
# Tài sản -> số lẻ của giá trong kho (giá lưu bằng số nguyên của 10^-n USD). Muốn thêm đồng: thêm vào đây rồi
# chạy fetch.py và build.py cho đồng đó; trang web tự nhận ra qua manifest.json.
ASSETS = {"BTC": 2, "ETH": 2, "BNB": 4, "SOL": 4, "LINK": 4}
TFS = ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "3d", "1w", "1mo"]
LISTING = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision?delimiter=/&prefix="
ARCHIVE = "https://data.binance.vision/"
BITSTAMP = "https://www.bitstamp.net/api/v2/ohlc/btcusd/?step=60&limit=1000&start={}"
BITSTAMP_START = 1313671020 // 60000 * 60000  # khối 1000 phút chứa nến đầu tiên (18/08/2011 12:37 UTC)
BITSTAMP_END = 1504224000  # 01/09/2017 00:00 UTC


def get(url, tries=6):
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "candle-archive"})
            with urllib.request.urlopen(req, timeout=40) as r:
                return r.read()
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if isinstance(e, urllib.error.HTTPError) and e.code == 404:
                raise
            if attempt == tries - 1:
                raise
            busy = isinstance(e, urllib.error.HTTPError) and e.code in (418, 429)  # sàn bảo hỏi chậm lại
            time.sleep(int(e.headers.get("Retry-After", 60)) if busy else 1.5 * 2**attempt)


gate, due = threading.Lock(), [0.0]


def ask(url, rate):
    """Hỏi API, không quá rate lần một giây trong tiến trình này. Binance cho 6000 điểm một phút, hỏi nến tốn 2 điểm."""
    with gate:
        due[0] = max(due[0], time.time()) + 1 / rate
        wait = due[0] - time.time()
    time.sleep(wait)
    return json.loads(get(url))


def save(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(data)
    tmp.replace(path)


def binance_jobs(asset):
    pair = f"{asset}USDT"

    def keys(tf):
        xml = get(f"{LISTING}data/spot/monthly/klines/{pair}/{tf}/").decode()
        return tf, re.findall(r"<Key>([^<]+\.zip)</Key>", xml)

    with cf.ThreadPoolExecutor(8) as ex:
        for tf, ks in ex.map(keys, TFS):
            for k in ks:
                yield ARCHIVE + k, CACHE / "binance" / pair / tf / k.rsplit("/", 1)[1]


def bitstamp_jobs():
    for t in range(BITSTAMP_START, BITSTAMP_END, 60000):
        yield BITSTAMP.format(t), CACHE / "bitstamp" / f"{t}.json"


def run(jobs, workers, label):
    todo = [(u, p) for u, p in jobs if not p.exists()]
    done, t0 = 0, time.time()

    def one(job):
        url, path = job
        data = get(url)
        if path.suffix == ".json":
            json.loads(data)["data"]["ohlc"]  # lỗi sớm nếu API trả về thứ khác
        save(path, data)

    with cf.ThreadPoolExecutor(workers) as ex:
        for _ in ex.map(one, todo):
            done += 1
            if done % 200 == 0:
                print(f"{label}: {done}/{len(todo)} ({time.time() - t0:.0f}s)", flush=True)
    print(f"{label}: xong {len(todo)} tệp trong {time.time() - t0:.0f}s", flush=True)


if __name__ == "__main__":
    for name in sys.argv[1:] or ASSETS:
        run(binance_jobs(name), 24, name)
        if name == "BTC":
            run(bitstamp_jobs(), 24, "bitstamp")
