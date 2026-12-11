"""Preset strategies, ported rule for rule from my original research scripts.

Every strategy returns a list of trades:
  {date, side, entry, stop, tp, risk_pips, entry_time, exit_time, exit, gross_r, net_r}
gross_r is before costs, net_r after costs. If a stop and a target are touched in the same
minute, the stop is assumed (conservative).
"""
from datetime import date, datetime, timedelta

import numpy as np

from .data import NY, SWAP_PIPS_PER_NIGHT, UTC

EPOCH = date(1970, 1, 1)


def day_date(n):
    return EPOCH + timedelta(days=int(n))


def xmas(d):
    return (d.month == 12 and d.day >= 24) or (d.month == 1 and d.day == 1)


def hhmm(mod):
    mod = int(mod)
    return f"{mod // 60:02d}:{mod % 60:02d}"


def london_trend(mk):
    """{date: 'buy'|'sell'}: yesterday's London close vs the 20-day average of daily closes
    (backtest_trend.py). Weekdays with at least 600 bars count as trading days."""
    lv = mk.local("london")
    starts, ends, DAY = lv["starts"], lv["ends"], lv["DAY"]
    trading, closes = [], {}
    for a, b in zip(starts, ends):
        d = day_date(DAY[a])
        if d.weekday() < 5 and b - a >= 600:
            trading.append(d)
            closes[d] = mk.C[b - 1]
    trend = {}
    for i, d in enumerate(trading):
        if i < 21:
            continue
        sma = sum(closes[x] for x in trading[i - 20:i]) / 20
        trend[d] = "buy" if closes[trading[i - 1]] > sma else "sell"
    return trend


# --------------------------------------------------------------------------------------------
# 1. Session range breakout (Asian range / London breakout v0, New York open momentum #5)
# --------------------------------------------------------------------------------------------
def range_breakout(mk, p):
    pip = mk.spec["pip"]
    cost = p["cost_pips"] * pip
    tzname = p.get("tz", "london")
    lv = mk.local(tzname)
    MOD, DAY = lv["MOD"], lv["DAY"]
    H, L, C = mk.H, mk.L, mk.C
    rs, re_, w_end0, ex_at, tf = p["range_start"], p["range_end"], p["entry_end"], p["exit_at"], p["tf"]
    min_bars = int(np.ceil(p.get("min_coverage", 0.625) * (re_ - rs)))
    rr = p["rr"]
    lo_f, hi_f = p.get("min_range_pips", 0) or 0, p.get("max_range_pips", 0) or 0
    min_stop = (p.get("min_stop_pips", 0) or 0) * pip
    trend = london_trend(mk) if p.get("trend", "off") != "off" else None
    trades, eligible, valid = [], 0, 0

    for a, b in zip(lv["starts"], lv["ends"]):
        d = day_date(DAY[a])
        wd = d.weekday()
        if wd >= 5 or xmas(d):
            continue
        if p.get("friday") == "skip" and wd == 4:
            continue
        mod = MOD[a:b]
        rmask = (mod >= rs) & (mod < re_)
        if rmask.sum() < min_bars:
            continue
        eligible += 1
        hi = H[a:b][rmask].max()
        lo = L[a:b][rmask].min()
        rng_pips = (hi - lo) / pip
        if (lo_f and rng_pips < lo_f) or (hi_f and rng_pips > hi_f):
            continue
        valid += 1
        mid = (hi + lo) / 2
        w_end = w_end0
        if wd == 4 and p.get("friday") == "cutoff":
            w_end = min(w_end, p.get("friday_cutoff", 660))
        sidx = np.flatnonzero((mod >= re_) & (mod < ex_at)) + a
        if len(sidx) == 0:
            continue
        bk = MOD[sidx] // tf
        last = np.r_[bk[1:] != bk[:-1], True]
        b_last = sidx[last]
        b_close_mod = (bk[last] + 1) * tf
        allowed = None
        if trend is not None:
            t = trend.get(d)
            if t is None:
                continue
            allowed = {t} if p["trend"] in ("with", "with_wait") else ({"buy", "sell"} - {t})
        if p.get("sides", "both") != "both":
            allowed = (allowed if allowed is not None else {"buy", "sell"}) & {p["sides"]}
        entry = None
        for i_last, cm in zip(b_last, b_close_mod):
            if cm > w_end:
                break
            c = C[i_last]
            side = "buy" if c > hi else ("sell" if c < lo else None)
            if side is None:
                continue
            if allowed is not None and side not in allowed:
                if p.get("trend") == "with_wait":
                    continue
                break
            entry = (side, c, i_last, cm)
            break
        if not entry:
            continue
        side, px, i_last, cm = entry
        if p.get("stop_mode", "mid") == "mid":
            stop = mid
        else:
            stop = lo if side == "buy" else hi
        risk = abs(px - stop)
        if risk <= 0 or risk < min_stop:
            continue
        tp = px + rr * risk if side == "buy" else px - rr * risk
        ex = sidx[np.searchsorted(sidx, i_last) + 1:]
        result, how, exit_i = None, "time", None
        if len(ex):
            if side == "buy":
                s_hit, t_hit = L[ex] <= stop, H[ex] >= tp
            else:
                s_hit, t_hit = H[ex] >= stop, L[ex] <= tp
            any_hit = s_hit | t_hit
            if any_hit.any():
                k = int(np.argmax(any_hit))
                exit_i = ex[k]
                result, how = (-1.0, "stop") if s_hit[k] else (rr, "target")
            else:
                exit_i = ex[-1]
        if result is None:
            last_close = C[ex[-1]] if len(ex) else px
            result = (last_close - px) / risk if side == "buy" else (px - last_close) / risk
        trades.append(_trade(d, side, px, stop, tp, risk, pip, cost / risk, result, how,
                             hhmm(cm), hhmm(MOD[exit_i]) if exit_i is not None else hhmm(cm),
                             range_pips=round(rng_pips, 1), range_hi=float(hi), range_lo=float(lo),
                             t_in=int(mk.T[i_last]) + 60, t_out=int(mk.T[exit_i]) + 60 if exit_i is not None else int(mk.T[i_last]) + 60))
    return trades, {"eligible_days": eligible, "valid_days": valid}


# --------------------------------------------------------------------------------------------
# 2. Asian range false-breakout fade (idea #1, backtest_fade.py)
# --------------------------------------------------------------------------------------------
def range_fade(mk, p):
    pip = mk.spec["pip"]
    cost = p["cost_pips"] * pip
    lv = mk.local(p.get("tz", "london"))
    sides = p.get("sides", "both")
    MOD, DAY = lv["MOD"], lv["DAY"]
    H, L, C = mk.H, mk.L, mk.C
    rs, re_, w_end0, ex_at, tf, rr = p["range_start"], p["range_end"], p["entry_end"], p["exit_at"], p["tf"], p["rr"]
    min_bars = int(np.ceil(0.625 * (re_ - rs)))
    lo_f, hi_f = p.get("min_range_pips", 0) or 0, p.get("max_range_pips", 0) or 0
    buffer, min_stop = p["buffer_pips"] * pip, p["min_stop_pips"] * pip
    trades, eligible, valid = [], 0, 0
    for a, b in zip(lv["starts"], lv["ends"]):
        d = day_date(DAY[a])
        if d.weekday() >= 5 or xmas(d):
            continue
        if p.get("friday") == "skip" and d.weekday() == 4:
            continue
        mod = MOD[a:b]
        rmask = (mod >= rs) & (mod < re_)
        if rmask.sum() < min_bars:
            continue
        eligible += 1
        hi, lo = H[a:b][rmask].max(), L[a:b][rmask].min()
        rng_pips = (hi - lo) / pip
        if (lo_f and rng_pips < lo_f) or (hi_f and rng_pips > hi_f):
            continue
        valid += 1
        sidx = np.flatnonzero((mod >= re_) & (mod < ex_at)) + a
        if len(sidx) == 0:
            continue
        bk = MOD[sidx] // tf
        first = np.r_[True, bk[1:] != bk[:-1]]
        bstart = np.flatnonzero(first)
        bmax = np.maximum.reduceat(H[sidx], bstart)
        bmin = np.minimum.reduceat(L[sidx], bstart)
        b_last = sidx[np.r_[bstart[1:] - 1, len(sidx) - 1]]
        b_close = (bk[bstart] + 1) * tf
        w_end = min(w_end0, 660) if d.weekday() == 4 and p.get("friday", "cutoff") == "cutoff" else w_end0
        swept_hi = swept_lo = False
        ext_hi, ext_lo = hi, lo
        entry = None
        for j in range(len(bstart)):
            if b_close[j] > w_end:
                break
            ext_hi, ext_lo = max(ext_hi, bmax[j]), min(ext_lo, bmin[j])
            swept_hi = swept_hi or ext_hi > hi
            swept_lo = swept_lo or ext_lo < lo
            c = C[b_last[j]]
            if swept_hi and lo < c < hi:
                entry = ("sell", c, b_last[j], b_close[j], ext_hi + buffer)
            elif swept_lo and lo < c < hi:
                entry = ("buy", c, b_last[j], b_close[j], ext_lo - buffer)
            if entry:
                break
        if not entry or (sides != "both" and entry[0] != sides):
            continue
        side, px, i_last, cm, stop = entry
        risk = abs(px - stop)
        if risk < min_stop or risk <= 0:
            continue
        tp = px + rr * risk if side == "buy" else px - rr * risk
        ex = sidx[np.searchsorted(sidx, i_last) + 1:]
        result, how, exit_i = None, "time", (ex[-1] if len(ex) else None)
        if len(ex):
            if side == "buy":
                s_hit, t_hit = L[ex] <= stop, H[ex] >= tp
            else:
                s_hit, t_hit = H[ex] >= stop, L[ex] <= tp
            any_hit = s_hit | t_hit
            if any_hit.any():
                k = int(np.argmax(any_hit))
                exit_i = ex[k]
                result, how = (-1.0, "stop") if s_hit[k] else (rr, "target")
        if result is None:
            last_close = C[ex[-1]] if len(ex) else px
            result = (last_close - px) / risk if side == "buy" else (px - last_close) / risk
        trades.append(_trade(d, side, px, stop, tp, risk, pip, cost / risk, result, how, hhmm(cm),
                             hhmm(MOD[exit_i]) if exit_i is not None else hhmm(cm), range_pips=round(rng_pips, 1),
                             range_hi=float(hi), range_lo=float(lo),
                             t_in=int(mk.T[i_last]) + 60, t_out=int(mk.T[exit_i]) + 60 if exit_i is not None else int(mk.T[i_last]) + 60))
    return trades, {"eligible_days": eligible, "valid_days": valid}


def _trade(d, side, px, stop, tp, risk, pip, cost_r, result, how, et, xt, **extra):
    t = {"date": d.isoformat(), "side": side, "entry": float(px), "stop": float(stop),
         "tp": None if tp is None else float(tp), "risk_pips": round(float(risk / pip), 1),
         "entry_time": et, "exit_time": xt, "exit": how,
         "gross_r": round(float(result), 3), "net_r": round(float(result - cost_r), 3)}
    t.update(extra)
    return t


# --------------------------------------------------------------------------------------------
# 3. Multi-day ideas on the forex day (backtest_swing.py): Monday range #9, inside day #8
# --------------------------------------------------------------------------------------------
class FxDays:
    """Daily bars on the forex day (17:00 New York to 17:00 New York), weekdays only."""

    def __init__(self, mk):
        lv = mk.local("ny")
        fxd = (lv["LT"] + 7 * 3600) // 86400
        starts = np.flatnonzero(np.r_[True, fxd[1:] != fxd[:-1]])
        ends = np.r_[starts[1:], len(fxd)]
        hrs = mk.T // 3600
        newhr = np.r_[True, hrs[1:] != hrs[:-1]].astype(np.int64)
        nh = np.add.reduceat(newhr, starts)
        hmax = np.maximum.reduceat(mk.H, starts)
        lmin = np.minimum.reduceat(mk.L, starts)
        self.D = []
        for k, (a, b) in enumerate(zip(starts, ends)):
            d = day_date(fxd[a])
            if d.weekday() >= 5 or nh[k] < 16:  # drop weekend and holiday stubs
                continue
            self.D.append({"d": d, "o": mk.O[a], "h": hmax[k], "l": lmin[k], "c": mk.C[b - 1], "m0": a, "m1": b - 1})


def _fx_days(mk):
    if not hasattr(mk, "_fxdays"):
        mk._fxdays = FxDays(mk).D
    return mk._fxdays


def _nights(t0, t1):
    n, t = 0, t0
    while True:
        roll = t.astimezone(NY).replace(hour=17, minute=0, second=0, microsecond=0)
        if roll <= t.astimezone(NY):
            roll += timedelta(days=1)
        if roll >= t1.astimezone(NY):
            return n
        n += 3 if roll.weekday() == 2 else (0 if roll.weekday() >= 5 else 1)
        t = roll.astimezone(UTC) + timedelta(minutes=1)


def _pending_fill(mk, m0, m1, bl, sl):
    up = mk.H[m0:m1 + 1] >= bl
    dn = mk.L[m0:m1 + 1] <= sl
    hit = up | dn
    if not hit.any():
        return None, None
    k = int(np.argmax(hit))
    return ("both" if up[k] and dn[k] else ("buy" if up[k] else "sell")), m0 + k


def _walk(mk, m, side, px, stop, tp, end_ts):
    T, O, Hi, L, C = mk.T, mk.O, mk.H, mk.L, mk.C
    e = int(np.searchsorted(T, end_ts, "left"))
    if m < e:
        if side == "buy":
            s_hit = L[m:e] <= stop
            t_hit = Hi[m:e] >= tp if tp is not None else np.zeros(e - m, bool)
        else:
            s_hit = Hi[m:e] >= stop
            t_hit = L[m:e] <= tp if tp is not None else np.zeros(e - m, bool)
        any_hit = s_hit | t_hit
        if any_hit.any():
            k = int(np.argmax(any_hit))
            i = m + k
            if s_hit[k]:
                return (min(stop, O[i]) if side == "buy" else max(stop, O[i])), "stop", int(T[i])
            return tp, "target", int(T[i])
        return C[e - 1], "time", int(T[e - 1])
    return px, "time", int(T[min(max(0, m - 1), len(T) - 1)])


def _swing_record(out, mk, p, d, side, px, stop, tp, exit_px, kind, t_in, t_out):
    pip = mk.spec["pip"]
    risk = abs(px - stop)
    gross = ((exit_px - px) if side == "buy" else (px - exit_px)) / risk
    ti, to = datetime.fromtimestamp(t_in, UTC), datetime.fromtimestamp(t_out, UTC)
    nights = _nights(ti, to)
    cost = (p["cost_pips"] + p.get("swap_pips", SWAP_PIPS_PER_NIGHT) * nights) * pip / risk
    t = _trade(d, side, px, stop, tp, risk, pip, cost, gross, kind,
               ti.astimezone(NY).strftime("%a %H:%M NY"), to.astimezone(NY).strftime("%a %H:%M NY"))
    t["days_held"] = round((t_out - t_in) / 86400, 1)
    t["t_in"], t["t_out"] = int(t_in), int(t_out)
    t["nights"] = nights
    out.append(t)


def monday_range(mk, p):
    pip = mk.spec["pip"]
    D = _fx_days(mk)
    buf, rr = p["buffer_pips"] * pip, p["rr"]
    out = []
    for k, mon in enumerate(D):
        if mon["d"].weekday() != 0 or xmas(mon["d"]):
            continue
        wk = mon["d"].isocalendar()[1]
        week = [x for x in D[k + 1:k + 5] if x["d"].isocalendar()[1] == wk]
        tue_thu = [x for x in week if x["d"].weekday() in (1, 2, 3)]
        fri = [x for x in week if x["d"].weekday() == 4]
        if not tue_thu:
            continue
        bl, sl = mon["h"] + buf, mon["l"] - buf
        mid = (mon["h"] + mon["l"]) / 2
        side, m = _pending_fill(mk, tue_thu[0]["m0"], tue_thu[-1]["m1"], bl, sl)
        if not side:
            continue
        t_in = int(mk.T[m])
        if side == "both":
            stop = mid if p["stop_mode"] == "mid" else sl
            _swing_record(out, mk, p, mon["d"], "buy", bl, stop, None, stop, "stop", t_in, t_in)
            continue
        px = bl if side == "buy" else sl
        stop = mid if p["stop_mode"] == "mid" else (sl if side == "buy" else bl)
        risk = abs(px - stop)
        tp = px + rr * risk if side == "buy" else px - rr * risk
        if (side == "buy" and mk.L[m] <= stop) or (side == "sell" and mk.H[m] >= stop):
            _swing_record(out, mk, p, mon["d"], side, px, stop, tp, stop, "stop", t_in, t_in)
            continue
        last_day = fri[0] if fri else tue_thu[-1]
        end_t = (datetime.combine(last_day["d"], datetime.min.time()).replace(tzinfo=NY)
                 + timedelta(hours=p.get("exit_hour_ny", 16))).timestamp()
        ex, kind, t_out = _walk(mk, m + 1, side, px, stop, tp, end_t)
        _swing_record(out, mk, p, mon["d"], side, px, stop, tp, ex, kind, t_in, t_out)
    return out, {}


def inside_day(mk, p):
    pip = mk.spec["pip"]
    D = _fx_days(mk)
    buf, rr, max_days = p["buffer_pips"] * pip, p["rr"], int(p["max_days"])
    out, free_from = [], None
    for k in range(2, len(D)):
        y, yy, today = D[k - 1], D[k - 2], D[k]
        if xmas(today["d"]) or not (y["h"] < yy["h"] and y["l"] > yy["l"]):
            continue
        day_open = int(mk.T[today["m0"]] // 3600 * 3600)
        if free_from is not None and day_open < free_from:
            continue
        bl, sl = y["h"] + buf, y["l"] - buf
        side, m = _pending_fill(mk, today["m0"], today["m1"], bl, sl)
        if not side:
            continue
        t_in = int(mk.T[m])
        if side == "both":
            _swing_record(out, mk, p, today["d"], "buy", bl, sl, None, sl, "stop", t_in, t_in)
            free_from = t_in + 60
            continue
        px, stop = (bl, sl) if side == "buy" else (sl, bl)
        tp = px + rr * (px - stop) if side == "buy" else px - rr * (stop - px)
        if (side == "buy" and mk.L[m] <= stop) or (side == "sell" and mk.H[m] >= stop):
            _swing_record(out, mk, p, today["d"], side, px, stop, tp, stop, "stop", t_in, t_in)
            free_from = t_in + 60
            continue
        end_k = min(k + max_days, len(D) - 1)
        end_t = int(mk.T[D[end_k]["m0"]] // 3600 * 3600)
        ex, kind, t_out = _walk(mk, m + 1, side, px, stop, tp, end_t)
        _swing_record(out, mk, p, today["d"], side, px, stop, tp, ex, kind, t_in, t_out)
        free_from = t_out + 60
    return out, {}


# --------------------------------------------------------------------------------------------
# 4. Your own idea: a session range, then a breakout or a fade, built from a sentence in the app
# --------------------------------------------------------------------------------------------
def my_idea(mk, p):
    rs, re_, we, ex = p["range_start"], p["range_end"], p["entry_end"], p["exit_at"]
    if re_ - rs < 15:
        raise ValueError("The range needs to last at least 15 minutes, and has to end after it starts")
    if we <= re_:
        raise ValueError("The last entry has to come after the range ends")
    if ex <= we:
        raise ValueError("The close-by time has to come after the last entry")
    if p.get("min_range_pips") and p.get("max_range_pips") and p["min_range_pips"] > p["max_range_pips"]:
        raise ValueError("The smallest range can't be bigger than the largest")
    q = dict(p)
    q.setdefault("min_coverage", 0.625)
    if p["mode"] == "fade":
        q.setdefault("buffer_pips", 2)
        q["min_stop_pips"] = p.get("min_stop_pips") or 0
        return range_fade(mk, q)
    return range_breakout(mk, q)


# --------------------------------------------------------------------------------------------
# Presets shown in the app. Times are minutes after midnight in the strategy's time zone.
# --------------------------------------------------------------------------------------------
def _f(key, label, kind, default, **kw):
    return {"key": key, "label": label, "type": kind, "default": default, **kw}


PRESETS = [
    {
        "id": "asian-breakout", "name": "Asian range breakout", "tag": "v0", "fn": range_breakout,
        "family": "Intraday", "tz": "London",
        "summary": "Mark the 00:00-08:00 London range. The first 15m close outside it during London is the entry. "
                   "Stop at the range midpoint, target 1.5R, out by 16:00.",
        "fixed": {"tz": "london", "min_coverage": 0.625, "friday": "cutoff", "friday_cutoff": 660, "min_stop_pips": 0},
        "params": [
            _f("range_start", "Range starts", "time", 0, group="Range"),
            _f("range_end", "Range ends", "time", 480, group="Range"),
            _f("min_range_pips", "Min range (pips)", "number", 15, min=0, step=1, group="Range", hint="0 = no minimum"),
            _f("max_range_pips", "Max range (pips)", "number", 40, min=0, step=1, group="Range", hint="0 = no maximum"),
            _f("entry_end", "Last entry", "time", 660, group="Entry", hint="Candle close, London time"),
            _f("tf", "Signal candle", "select", 15, group="Entry",
               options=[[5, "5 min"], [15, "15 min"], [30, "30 min"], [60, "1 hour"]]),
            _f("trend", "Trend filter", "select", "off", group="Entry",
               options=[["off", "Off"], ["with", "With 20-day trend"], ["with_wait", "With trend, wait for it"],
                        ["against", "Against 20-day trend"]]),
            _f("stop_mode", "Stop", "select", "mid", group="Exit",
               options=[["mid", "Range midpoint"], ["opposite", "Other side of range"]]),
            _f("rr", "Target (R)", "number", 1.5, min=0.25, step=0.25, group="Exit"),
            _f("exit_at", "Close by", "time", 960, group="Exit"),
        ],
    },
    {
        "id": "ny-open", "name": "New York open momentum", "tag": "#5", "fn": range_breakout,
        "family": "Intraday", "tz": "New York",
        "summary": "Range 08:30-09:00 New York. First 15m close outside it by 10:30 is the entry. "
                   "Stop at the other side, target 1.5R, out by 13:00. No Fridays.",
        "fixed": {"tz": "ny", "min_coverage": 0.667, "friday": "skip", "trend": "off", "stop_mode": "opposite",
                  "min_range_pips": 0, "max_range_pips": 0},
        "params": [
            _f("range_start", "Range starts", "time", 510, group="Range"),
            _f("range_end", "Range ends", "time", 540, group="Range"),
            _f("entry_end", "Last entry", "time", 630, group="Entry", hint="Candle close, New York time"),
            _f("tf", "Signal candle", "select", 15, group="Entry",
               options=[[5, "5 min"], [15, "15 min"], [30, "30 min"]]),
            _f("min_stop_pips", "Min stop (pips)", "number", 5, min=0, step=1, group="Exit"),
            _f("rr", "Target (R)", "number", 1.5, min=0.25, step=0.25, group="Exit"),
            _f("exit_at", "Close by", "time", 780, group="Exit"),
        ],
    },
    {
        "id": "asian-fade", "name": "Asian range fade", "tag": "#1", "fn": range_fade,
        "family": "Intraday", "tz": "London",
        "summary": "After price pokes outside the Asian range, the first 15m close back inside is the entry the other way. "
                   "Stop 2 pips past the extreme, target 1.5R.",
        "fixed": {},
        "params": [
            _f("range_start", "Range starts", "time", 0, group="Range"),
            _f("range_end", "Range ends", "time", 480, group="Range"),
            _f("min_range_pips", "Min range (pips)", "number", 15, min=0, step=1, group="Range"),
            _f("max_range_pips", "Max range (pips)", "number", 40, min=0, step=1, group="Range"),
            _f("entry_end", "Last entry", "time", 660, group="Entry"),
            _f("tf", "Signal candle", "select", 15, group="Entry",
               options=[[5, "5 min"], [15, "15 min"], [30, "30 min"]]),
            _f("buffer_pips", "Stop buffer (pips)", "number", 2, min=0, step=0.5, group="Exit"),
            _f("min_stop_pips", "Min stop (pips)", "number", 5, min=0, step=1, group="Exit"),
            _f("rr", "Target (R)", "number", 1.5, min=0.25, step=0.25, group="Exit"),
            _f("exit_at", "Close by", "time", 960, group="Exit"),
        ],
    },
    {
        "id": "monday-range", "name": "Monday range breakout", "tag": "#9", "fn": monday_range,
        "family": "Swing", "tz": "New York",
        "summary": "Tue-Thu: stop orders 1 pip beyond Monday's high and low. Stop at Monday's midpoint, target 2R, "
                   "out Friday 16:00 New York. One trade a week. Overnight swap is charged.",
        "fixed": {},
        "params": [
            _f("buffer_pips", "Entry buffer (pips)", "number", 1, min=0, step=0.5, group="Entry"),
            _f("stop_mode", "Stop", "select", "mid", group="Exit",
               options=[["mid", "Monday midpoint"], ["opposite", "Other side of Monday"]]),
            _f("rr", "Target (R)", "number", 2, min=0.25, step=0.25, group="Exit"),
            _f("exit_hour_ny", "Friday exit (NY hour)", "number", 16, min=1, max=17, step=1, group="Exit"),
        ],
    },
    {
        "id": "inside-day", "name": "Inside-day breakout", "tag": "#8", "fn": inside_day,
        "family": "Swing", "tz": "New York",
        "summary": "Yesterday's range inside the day before's. Stop orders 1 pip beyond yesterday's high and low, "
                   "stop at the other side, target 2R, out after 5 trading days. Overnight swap is charged.",
        "fixed": {},
        "params": [
            _f("buffer_pips", "Entry buffer (pips)", "number", 1, min=0, step=0.5, group="Entry"),
            _f("rr", "Target (R)", "number", 2, min=0.25, step=0.25, group="Exit"),
            _f("max_days", "Max days held", "number", 5, min=1, max=20, step=1, group="Exit"),
        ],
    },
]
MY_IDEA = {
    "id": "my-idea", "name": "Build your own", "tag": "custom", "fn": my_idea, "family": "Intraday", "tz": "London",
    "summary": "Mark a range at any time of day, then trade the breakout of it or the fake-out back inside.",
    "fixed": {"friday_cutoff": 660, "trend": "off"},
    "params": [
        _f("tz", "Clock", "select", "london", group="Range", options=[["london", "London"], ["ny", "New York"]]),
        _f("range_start", "Range starts", "time", 0, group="Range"),
        _f("range_end", "Range ends", "time", 480, group="Range"),
        _f("min_range_pips", "Min range (pips)", "number", 15, min=0, max=500, step=1, group="Range", hint="0 = no minimum"),
        _f("max_range_pips", "Max range (pips)", "number", 40, min=0, max=500, step=1, group="Range", hint="0 = no maximum"),
        _f("mode", "Trade", "select", "breakout", group="Entry", options=[["breakout", "Breakout"], ["fade", "Fake-out"]],
           hint="Breakout follows a close outside the range. Fake-out trades back the other way once price closes back inside."),
        _f("sides", "Direction", "select", "both", group="Entry", options=[["both", "Both"], ["buy", "Buys"], ["sell", "Sells"]]),
        _f("tf", "Signal candle", "select", 15, group="Entry", options=[[5, "5 min"], [15, "15 min"], [30, "30 min"], [60, "1 hour"]]),
        _f("entry_end", "Last entry", "time", 660, group="Entry"),
        _f("stop_mode", "Stop", "select", "mid", group="Exit", options=[["mid", "Range middle"], ["opposite", "Other side"]],
           hint="On a fake-out the stop goes 2 pips past the high or low it reached."),
        _f("rr", "Target (R)", "number", 1.5, min=0.25, max=10, step=0.25, group="Exit"),
        _f("exit_at", "Close by", "time", 960, group="Exit"),
        _f("min_stop_pips", "Min stop (pips)", "number", 0, min=0, max=200, step=1, group="Exit"),
        _f("friday", "Fridays", "select", "cutoff", group="Days", options=[["cutoff", "Until 11:00"], ["normal", "Normal"], ["skip", "Skip"]]),
    ],
}
PRESETS.append(MY_IDEA)
PRESET_BY_ID = {s["id"]: s for s in PRESETS}


# How each range preset reads in the idea sentence, so "Tweak it" can load it there
AS_IDEA = {
    "asian-breakout": {"mode": "breakout", "tz": "london", "range_start": 0, "range_end": 480, "tf": 15, "entry_end": 660,
                       "sides": "both", "stop_mode": "mid", "rr": 1.5, "exit_at": 960, "min_range_pips": 15,
                       "max_range_pips": 40, "min_stop_pips": 0, "friday": "cutoff"},
    "ny-open": {"mode": "breakout", "tz": "ny", "range_start": 510, "range_end": 540, "tf": 15, "entry_end": 630,
                "sides": "both", "stop_mode": "opposite", "rr": 1.5, "exit_at": 780, "min_range_pips": 0,
                "max_range_pips": 0, "min_stop_pips": 5, "friday": "skip"},
    "asian-fade": {"mode": "fade", "tz": "london", "range_start": 0, "range_end": 480, "tf": 15, "entry_end": 660,
                   "sides": "both", "stop_mode": "mid", "rr": 1.5, "exit_at": 960, "min_range_pips": 15,
                   "max_range_pips": 40, "min_stop_pips": 5, "friday": "cutoff"},
}


def public_presets():
    out = []
    for s in PRESETS:
        d = {k: v for k, v in s.items() if k not in ("fn", "fixed")}
        if s["id"] in AS_IDEA:
            d["as_idea"] = AS_IDEA[s["id"]]
        out.append(d)
    return out
