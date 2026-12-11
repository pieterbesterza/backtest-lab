"""Checks the app engine against the saved results of the original research scripts (../Backtest/results).
Run: python3 -m tests.verify_against_scripts
"""
import json
import os
import time

from engine.runner import get_trades, resolve_params, summarize
from engine.strategies import PRESET_BY_ID

RES = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "..", "Backtest", "results")


def load(name):
    with open(os.path.join(RES, name)) as fh:
        return json.load(fh)


def trades(pair, preset, **params):
    p = resolve_params(PRESET_BY_ID[preset], params, pair)
    t0 = time.time()
    t, _ = get_trades(pair, preset, p)
    return t, time.time() - t0


def compare(label, mine, ref_trades=None, ref_stats=None):
    s = summarize(mine)
    ok = True
    if ref_trades is not None:
        same = len(mine) == len(ref_trades) and all(
            a["date"] == b["date"] and a["side"] == b["side"] and abs(a["net_r"] - b["net_r"]) < 0.0015
            for a, b in zip(mine, ref_trades))
        ok = same
        if not same:
            for a, b in zip(mine, ref_trades):
                if a["date"] != b["date"] or a["side"] != b["side"] or abs(a["net_r"] - b["net_r"]) >= 0.0015:
                    print("   first diff:", {k: a.get(k) for k in ("date", "side", "net_r", "exit")},
                          {k: b.get(k) for k in ("date", "side", "net_r", "exit")})
                    break
    if ref_stats is not None:
        for k in ("trades", "avg_r", "total_r", "max_dd_r"):
            if abs(s[k] - ref_stats[k]) > (0.0015 if k == "avg_r" else 0.15):
                ok = False
    ref = ref_stats or summarize(ref_trades)
    print(f"{'OK  ' if ok else 'DIFF'} {label}: app {s['trades']} trades {s['avg_r']:+.3f}R {s['total_r']:+.1f}R dd {s['max_dd_r']}"
          f" | script {ref['trades']} trades {ref['avg_r']:+.3f}R {ref['total_r']:+.1f}R dd {ref['max_dd_r']}")
    return ok


def main():
    results = []
    v0 = load("eurusd_v0_2015-2026.json")
    t, dt = trades("EURUSD", "asian-breakout")
    print(f"(asian-breakout ran in {dt:.2f}s)")
    results.append(compare("v0 EURUSD 2015-2026", t, v0["v0_london_10-13_trades"]))
    t, _ = trades("EURUSD", "asian-breakout", entry_end=900)
    results.append(compare("v0 window to 15:00 London", t, v0["extended_10-17_trades"]))
    t, _ = trades("EURUSD", "asian-breakout", min_range_pips=0, max_range_pips=0)
    results.append(compare("v0 no size filter", t, ref_stats=v0["no_size_filter_v0"]["net"]))

    fade = load("idea01_fade.json")
    t, dt = trades("EURUSD", "asian-fade")
    print(f"(asian-fade ran in {dt:.2f}s)")
    results.append(compare("#1 fade 2023+", [x for x in t if x["date"] >= "2023"], fade["rr1.5_trades"]))

    three = load("ideas_6_10_5.json")
    t, dt = trades("EURUSD", "ny-open")
    print(f"(ny-open ran in {dt:.2f}s)")
    results.append(compare("#5 NY open 2023+", [x for x in t if x["date"] >= "2023"], three["idea5_ny_open_trades"]))

    sw = load("swing.json")
    for pair in ("EURUSD", "GBPUSD", "USDJPY"):
        for preset, idea in (("monday-range", "9"), ("inside-day", "8")):
            t, dt = trades(pair, preset)
            ref = [x for x in sw[f"idea{idea}_trades"] if x["pair"] == pair]
            results.append(compare(f"#{idea} {preset} {pair} ({dt:.1f}s)", t, ref))
    print(f"\n{sum(results)}/{len(results)} match")


if __name__ == "__main__":
    main()
