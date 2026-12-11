"""Market data: HistData 1-minute CSVs -> cached numpy arrays, plus local-time helpers.

HistData timestamps are EST without daylight saving (fixed UTC-5). The raw files are read
from ../Backtest/data/<pair>/unz (read only) and cached once to data/cache/<PAIR>.npz.
"""
import glob
import os
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

import numpy as np

APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW_ROOT = os.environ.get("BT_RAW_ROOT", os.path.join(os.path.dirname(APP_DIR), "Backtest", "data"))
CACHE_DIR = os.path.join(APP_DIR, "data", "cache")

LON = ZoneInfo("Europe/London")
NY = ZoneInfo("America/New_York")
UTC = timezone.utc

# pip size, default cost in pips per trade (spread + commission, round trip)
PAIRS = {
    "EURUSD": {"pip": 0.0001, "cost_pips": 1.0, "digits": 5},
    "GBPUSD": {"pip": 0.0001, "cost_pips": 1.5, "digits": 5},
    "USDJPY": {"pip": 0.01, "cost_pips": 1.2, "digits": 3},
}
SWAP_PIPS_PER_NIGHT = 0.5


def _parse_histdata(files):
    ts, o, h, l, c = [], [], [], [], []
    for f in files:
        with open(f) as fh:
            for line in fh:
                p = line.split(";")
                if len(p) < 5:
                    continue
                s = p[0]
                ts.append(datetime(int(s[0:4]), int(s[4:6]), int(s[6:8]), int(s[9:11]), int(s[11:13]),
                                   tzinfo=UTC).timestamp() + 5 * 3600)
                o.append(float(p[1])); h.append(float(p[2])); l.append(float(p[3])); c.append(float(p[4]))
    T = np.array(ts, dtype=np.int64)
    order = np.argsort(T, kind="stable")
    return {"T": T[order], "O": np.array(o)[order], "H": np.array(h)[order],
            "L": np.array(l)[order], "C": np.array(c)[order]}


def build_cache(pair):
    files = sorted(glob.glob(os.path.join(RAW_ROOT, pair.lower(), "unz", f"DAT_ASCII_{pair}_M1_*.csv")))
    if not files:
        raise FileNotFoundError(f"No HistData CSVs for {pair} under {RAW_ROOT}")
    arr = _parse_histdata(files)
    os.makedirs(CACHE_DIR, exist_ok=True)
    np.savez(os.path.join(CACHE_DIR, f"{pair}.npz"), **arr)
    return arr


def tz_offsets(T, tz):
    """UTC offset in seconds for every timestamp (looked up once per hour)."""
    hrs = T // 3600
    uh, inv = np.unique(hrs, return_inverse=True)
    offs = np.array([int(datetime.fromtimestamp(int(x) * 3600, tz).utcoffset().total_seconds()) for x in uh],
                    dtype=np.int64)
    return offs[inv]


class Market:
    """1-minute bars for one pair, with London and New York local-time views."""

    def __init__(self, pair):
        self.pair = pair
        self.spec = PAIRS[pair]
        path = os.path.join(CACHE_DIR, f"{pair}.npz")
        if os.path.exists(path):
            z = np.load(path)
            arr = {k: z[k] for k in ("T", "O", "H", "L", "C")}
        else:
            arr = build_cache(pair)
        self.T, self.O, self.H, self.L, self.C = arr["T"], arr["O"], arr["H"], arr["L"], arr["C"]
        self._local = {}

    def local(self, tzname):
        """Returns dict: LT (local epoch s), DAY (local day number), MOD (minute of day), starts (day start idx)."""
        if tzname not in self._local:
            tz = LON if tzname == "london" else NY
            LT = self.T + tz_offsets(self.T, tz)
            DAY = LT // 86400
            MOD = (LT % 86400) // 60
            starts = np.flatnonzero(np.r_[True, DAY[1:] != DAY[:-1]])
            self._local[tzname] = {"LT": LT, "DAY": DAY, "MOD": MOD,
                                   "starts": starts, "ends": np.r_[starts[1:], len(DAY)]}
        return self._local[tzname]

    @property
    def first_date(self):
        return datetime.fromtimestamp(int(self.T[0]), UTC).date().isoformat()

    @property
    def last_date(self):
        return datetime.fromtimestamp(int(self.T[-1]), UTC).date().isoformat()


_cache = {}
_load_lock = __import__("threading").Lock()


def market(pair):
    pair = pair.upper()
    if pair not in PAIRS:
        raise ValueError(f"Unknown pair {pair}")
    with _load_lock:
        if pair not in _cache:
            _cache[pair] = Market(pair)
    return _cache[pair]


def available_pairs():
    out = []
    for p in PAIRS:
        if os.path.exists(os.path.join(CACHE_DIR, f"{p}.npz")) or glob.glob(
                os.path.join(RAW_ROOT, p.lower(), "unz", f"DAT_ASCII_{p}_M1_*.csv")):
            out.append(p)
    return out


if __name__ == "__main__":
    import sys, time
    for p in (sys.argv[1:] or list(PAIRS)):
        t0 = time.time()
        a = build_cache(p.upper())
        print(p, len(a["T"]), "bars", round(time.time() - t0, 1), "s")
