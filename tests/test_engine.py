"""Engine tests on generated price data, so they run anywhere without the HistData files.

Run: python3 -m unittest discover -s tests -v
"""
import os
import tempfile
import unittest
from datetime import datetime, timezone

import numpy as np

from engine import data
from engine.data import Market, _parse_histdata
from engine.runner import DEFAULT_PASS, resolve_params, summarize, verdict
from engine.strategies import PRESET_BY_ID


def synthetic_market(pair="EURUSD", days=120, seed=1):
    """A random-walk market of 1-minute bars on weekdays, built without touching disk."""
    rng = np.random.default_rng(seed)
    start = int(datetime(2024, 1, 1, tzinfo=timezone.utc).timestamp())
    T = np.arange(start, start + days * 86400, 60, dtype=np.int64)
    T = T[np.array([datetime.fromtimestamp(int(t), timezone.utc).weekday() < 5 for t in T])]
    C = 1.10 + np.cumsum(rng.normal(0, 0.00012, len(T)))
    O = np.r_[C[0], C[:-1]]
    H = np.maximum(O, C) + np.abs(rng.normal(0, 0.00005, len(T)))
    L = np.minimum(O, C) - np.abs(rng.normal(0, 0.00005, len(T)))
    mk = Market.__new__(Market)
    mk.pair, mk.spec, mk._local = pair, data.PAIRS[pair], {}
    mk.T, mk.O, mk.H, mk.L, mk.C = T, O, H, L, C
    return mk


def trade(r):
    return {"net_r": r, "gross_r": r}


class ParseHistData(unittest.TestCase):
    def test_reads_rows_sorts_them_and_converts_est_to_utc(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "DAT_ASCII_EURUSD_M1_2024.csv")
            with open(path, "w") as f:
                f.write("20240102 170100;1.10010;1.10020;1.10000;1.10015;0\n")
                f.write("20240102 170000;1.10000;1.10010;1.09990;1.10005;0\n")
                f.write("garbage\n")
            arr = _parse_histdata([path])
        self.assertEqual(len(arr["T"]), 2)
        self.assertLess(arr["T"][0], arr["T"][1])
        # 17:00 EST (fixed UTC-5) is 22:00 UTC
        self.assertEqual(datetime.fromtimestamp(int(arr["T"][0]), timezone.utc).hour, 22)
        self.assertAlmostEqual(arr["C"][0], 1.10005)


class Summarize(unittest.TestCase):
    def test_empty(self):
        s = summarize([])
        self.assertEqual(s["trades"], 0)
        self.assertIsNone(s["profit_factor"])

    def test_stats_drawdown_and_streak(self):
        s = summarize([trade(r) for r in (2, -1, -1, -1, 3, -1)])
        self.assertEqual(s["trades"], 6)
        self.assertEqual(s["total_r"], 1.0)
        self.assertEqual(s["max_dd_r"], 3.0)
        self.assertEqual(s["worst_losing_streak"], 3)
        self.assertEqual(s["profit_factor"], 1.25)
        self.assertEqual(s["dollars"], 10)


class Verdict(unittest.TestCase):
    def stats(self, rs):
        return summarize([trade(r) for r in rs])

    def test_pass_needs_every_check(self):
        good = self.stats([0.5] * 120)
        v = verdict(good, good, good, good, DEFAULT_PASS)
        self.assertEqual(v["level"], "pass")

    def test_costs_eat_the_edge(self):
        net, gross = self.stats([-0.05] * 120), self.stats([0.1] * 120)
        v = verdict(net, gross, net, net, DEFAULT_PASS)
        self.assertEqual(v["headline"], "Costs eat the edge")

    def test_fails_when_check_half_loses(self):
        dev, chk = self.stats([0.6] * 60), self.stats([-0.1] * 60)
        net = self.stats([0.6] * 60 + [-0.1] * 60)
        v = verdict(net, net, dev, chk, DEFAULT_PASS)
        self.assertEqual(v["level"], "warn")
        self.assertIn("check half", v["headline"])

    def test_no_trades(self):
        empty = summarize([])
        self.assertEqual(verdict(empty, empty, empty, empty, DEFAULT_PASS)["level"], "none")


class ResolveParams(unittest.TestCase):
    def test_defaults_clamping_and_pair_costs(self):
        preset = PRESET_BY_ID["asian-breakout"]
        p = resolve_params(preset, {}, "GBPUSD")
        self.assertEqual(p["cost_pips"], data.PAIRS["GBPUSD"]["cost_pips"])
        custom = PRESET_BY_ID["my-idea"]
        field = next(f for f in custom["params"] if f["key"] == "max_range_pips")
        p = resolve_params(custom, {"max_range_pips": field["max"] + 1000}, "EURUSD")
        self.assertEqual(p["max_range_pips"], field["max"])


class Strategies(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mk = synthetic_market()

    def test_every_preset_runs_and_costs_are_always_charged(self):
        for pid, preset in PRESET_BY_ID.items():
            with self.subTest(preset=pid):
                p = resolve_params(preset, {}, "EURUSD")
                trades, _meta = preset["fn"](self.mk, p)
                self.assertGreater(len(trades), 0)
                for t in trades:
                    self.assertLess(t["net_r"], t["gross_r"])
                    self.assertIn(t["side"], ("buy", "sell"))


if __name__ == "__main__":
    unittest.main()
