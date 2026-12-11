"""Run a preset on a pair and date range, and turn the trades into the results page data."""
import json
import re
import time
from datetime import date

import numpy as np

from .data import LON, PAIRS, market, tz_offsets
from .strategies import PRESET_BY_ID

_trade_cache = {}

DEFAULT_PASS = {"min_avg_r": 0.2, "max_dd_r": 10, "min_trades": 100, "min_win_rate": 0}


def resolve_params(preset, params, pair):
    p = {f["key"]: f["default"] for f in preset["params"]}
    p.update(preset["fixed"])
    for f in preset["params"]:
        if f["key"] in (params or {}):
            v = params[f["key"]]
            if f["type"] in ("number", "time"):
                v = float(v)
                if "min" in f:
                    v = max(f["min"], v)
                if "max" in f:
                    v = min(f["max"], v)
                v = int(v) if float(v).is_integer() else v
            elif f["type"] == "select":
                opts = [o[0] for o in f["options"]]
                v = next((o for o in opts if str(o) == str(v)), f["default"])
            p[f["key"]] = v
    cp = (params or {}).get("cost_pips")
    p["cost_pips"] = PAIRS[pair]["cost_pips"] if cp in (None, "") else float(cp)
    sp = (params or {}).get("swap_pips")
    if sp not in (None, ""):
        p["swap_pips"] = float(sp)
    return p


def get_trades(pair, preset_id, p):
    key = (pair, preset_id, json.dumps(p, sort_keys=True))
    if key not in _trade_cache:
        mk = market(pair)
        trades, meta = PRESET_BY_ID[preset_id]["fn"](mk, p)
        trades.sort(key=lambda t: t["date"])
        if len(_trade_cache) > 200:
            _trade_cache.clear()
        _trade_cache[key] = (trades, meta)
    return _trade_cache[key]


def summarize(trades, key="net_r", risk_usd=10.0):
    n = len(trades)
    if not n:
        return {"trades": 0, "win_rate": 0, "avg_r": 0, "total_r": 0, "max_dd_r": 0, "worst_losing_streak": 0,
                "profit_factor": None, "dollars": 0, "avg_win_r": 0, "avg_loss_r": 0, "best_r": 0, "worst_r": 0}
    rs = [t[key] for t in trades]
    eq = peak = mdd = 0.0
    streak = worst = 0
    for r in rs:
        eq += r
        peak = max(peak, eq)
        mdd = max(mdd, peak - eq)
        streak = streak + 1 if r < 0 else 0
        worst = max(worst, streak)
    wins = [r for r in rs if r > 0]
    losses = [r for r in rs if r < 0]
    gw, gl = sum(wins), -sum(losses)
    return {
        "trades": n,
        "win_rate": round(len(wins) / n * 100, 1),
        "avg_r": round(sum(rs) / n, 3),
        "total_r": round(sum(rs), 1),
        "max_dd_r": round(mdd, 1),
        "worst_losing_streak": worst,
        "profit_factor": round(gw / gl, 2) if gl > 0 else None,
        "dollars": round(sum(rs) * risk_usd),
        "max_dd_usd": round(mdd * risk_usd),
        "avg_win_r": round(gw / len(wins), 2) if wins else 0,
        "avg_loss_r": round(-gl / len(losses), 2) if losses else 0,
        "best_r": round(max(rs), 2),
        "worst_r": round(min(rs), 2),
    }


def verdict(net, gross, dev, chk, pass_mark):
    checks = [
        {"label": f"Average after costs at least +{pass_mark['min_avg_r']:g}R", "ok": net["avg_r"] >= pass_mark["min_avg_r"],
         "value": f"{net['avg_r']:+.2f}R"},
        {"label": f"Max drawdown under {pass_mark['max_dd_r']:g}R", "ok": net["max_dd_r"] < pass_mark["max_dd_r"],
         "value": f"{net['max_dd_r']:.1f}R"},
        {"label": f"At least {pass_mark['min_trades']:g} trades", "ok": net["trades"] >= pass_mark["min_trades"],
         "value": f"{net['trades']}"},
        {"label": "Profitable in the check half too", "ok": chk["trades"] > 0 and chk["avg_r"] > 0,
         "value": f"{chk['avg_r']:+.2f}R"},
    ]
    if pass_mark.get("min_win_rate"):
        checks.insert(2, {"label": f"Win rate {pass_mark['min_win_rate']:g}% or more",
                          "ok": net["win_rate"] >= pass_mark["min_win_rate"], "value": f"{net['win_rate']}%"})
    if net["trades"] == 0:
        return {"level": "none", "headline": "No trades in this period",
                "body": "The rules never triggered. Widen the date range or loosen a filter.", "checks": checks}
    if all(c["ok"] for c in checks):
        level, head = "pass", "Passes your pass mark"
        body = "It made money after costs in both halves of the data. Paper trade it next before any real money."
    elif net["avg_r"] <= 0 and gross["avg_r"] > 0.02:
        level, head = "fail", "Costs eat the edge"
        body = (f"Before costs it averages {gross['avg_r']:+.2f}R a trade, but after spread and swap it is "
                f"{net['avg_r']:+.2f}R. The idea moves price, just not by enough to pay the broker.")
    elif net["avg_r"] <= 0:
        level, head = "fail", "No edge after costs"
        body = f"It averages {net['avg_r']:+.2f}R a trade after costs. Over {net['trades']:,} trades that comes to {net['total_r']:+.1f}R."
    elif dev["avg_r"] > 0 and chk["avg_r"] <= 0:
        level, head = "warn", "Didn't hold up in the check half"
        body = (f"The first half made {dev['avg_r']:+.2f}R a trade, the second half {chk['avg_r']:+.2f}R. "
                "That pattern usually means the rules fit the past rather than a lasting edge.")
    else:
        level, head = "warn", "A small edge, not enough yet"
        body = f"Positive after costs ({net['avg_r']:+.2f}R a trade) but it misses part of your pass mark."
    body = re.sub(r"(?<![\w])-(?=\d)", "\u2212", body)
    for c in checks:
        c["value"] = re.sub(r"^-", "\u2212", c["value"])
        if c["value"].isdigit():
            c["value"] = f"{int(c['value']):,}"
    return {"level": level, "headline": head, "body": body, "checks": checks}


def _with_local(trades):
    """Copy trades and add ts_in / ts_out: entry and exit as London wall-clock epoch seconds (what the chart shows)."""
    out = [dict(t) for t in trades]
    if out and "t_in" in out[0]:
        ti = np.array([t["t_in"] for t in out], dtype=np.int64)
        to = np.array([t["t_out"] for t in out], dtype=np.int64)
        li, lo = ti + tz_offsets(ti, LON), to + tz_offsets(to, LON)
        for t, a, b in zip(out, li.tolist(), lo.tolist()):
            t["ts_in"], t["ts_out"] = int(a), int(b)
    return out


def run(req):
    t0 = time.time()
    pair = req.get("pair", "EURUSD").upper()
    preset = PRESET_BY_ID[req["strategy"]]
    p = resolve_params(preset, req.get("params"), pair)
    risk_usd = float(req.get("risk_usd") or 10)
    pass_mark = {**DEFAULT_PASS, **{k: float(v) for k, v in (req.get("pass_mark") or {}).items() if v not in (None, "")}}
    mk = market(pair)
    all_trades, meta = get_trades(pair, preset["id"], p)
    d_from = req.get("date_from") or mk.first_date
    d_to = req.get("date_to") or mk.last_date
    trades = [t for t in all_trades if d_from <= t["date"] <= d_to]

    # Development vs check: first half vs second half of the chosen period (by calendar time)
    a, b = date.fromisoformat(max(d_from, mk.first_date)), date.fromisoformat(min(d_to, mk.last_date))
    split = (a + (b - a) / 2).isoformat()
    dev_t = [t for t in trades if t["date"] < split]
    chk_t = [t for t in trades if t["date"] >= split]

    net, gross = summarize(trades, "net_r", risk_usd), summarize(trades, "gross_r", risk_usd)
    dev, chk = summarize(dev_t, "net_r", risk_usd), summarize(chk_t, "net_r", risk_usd)
    dev_g, chk_g = summarize(dev_t, "gross_r", risk_usd), summarize(chk_t, "gross_r", risk_usd)

    years = {}
    for t in trades:
        years.setdefault(t["date"][:4], []).append(t)
    by_year = [{"year": y, **{k: v for k, v in summarize(ts, "net_r", risk_usd).items()
                              if k in ("trades", "win_rate", "avg_r", "total_r", "max_dd_r", "dollars")},
                "gross_total_r": round(sum(x["gross_r"] for x in ts), 1)} for y, ts in sorted(years.items())]

    eq_n = eq_g = peak = 0.0
    curve = []
    for i, t in enumerate(trades):
        eq_n += t["net_r"]; eq_g += t["gross_r"]
        peak = max(peak, eq_n)
        curve.append([t["date"], round(eq_n, 3), round(eq_g, 3), round(eq_n - peak, 3)])

    exits = {}
    for t in trades:
        exits[t["exit"]] = exits.get(t["exit"], 0) + 1
    sides = {s: summarize([t for t in trades if t["side"] == s], "net_r", risk_usd) for s in ("buy", "sell")}
    weekdays = []
    for i, name in enumerate(["Mon", "Tue", "Wed", "Thu", "Fri"]):
        ts = [t for t in trades if date.fromisoformat(t["date"]).weekday() == i]
        s = summarize(ts, "net_r", risk_usd)
        weekdays.append({"day": name, "trades": s["trades"], "avg_r": s["avg_r"], "total_r": s["total_r"]})
    span_days = max(1, (b - a).days)
    return {
        "pair": pair, "strategy": preset["id"], "strategy_name": preset["name"], "params": p,
        "date_from": max(d_from, mk.first_date), "date_to": min(d_to, mk.last_date), "split_date": split,
        "risk_usd": risk_usd, "cost_pips": p["cost_pips"], "pip": PAIRS[pair]["pip"],
        "meta": meta, "trades_per_week": round(net["trades"] / (span_days / 7), 2),
        "net": net, "gross": gross, "dev": dev, "check": chk, "dev_gross": dev_g, "check_gross": chk_g,
        "by_year": by_year, "curve": curve, "exits": exits, "sides": sides, "weekdays": weekdays,
        "verdict": verdict(net, gross, dev, chk, pass_mark), "pass_mark": pass_mark,
        "trades": _with_local(trades), "elapsed_ms": round((time.time() - t0) * 1000),
    }
