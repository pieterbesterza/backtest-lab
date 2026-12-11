#!/usr/bin/env python3
"""Local server for Backtest Lab.

  python3 server.py            -> http://localhost:8420
  PORT=9000 python3 server.py  -> another port

Pages: /  (landing), /signin, /app (needs an account), /r/<slug> (shared result, public).
No third-party packages beyond numpy. Accounts in data/users.json, sessions in data/sessions.json,
saved results in data/runs/<slug>.json.
"""
import hashlib
import hmac
import json
import os
import re
import secrets
import sys
import threading
import time
import traceback
from datetime import datetime, timezone
from http.cookies import SimpleCookie
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import numpy as np

from engine.data import PAIRS, available_pairs, market
from engine.runner import DEFAULT_PASS, run
from engine.strategies import public_presets

APP_DIR = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(APP_DIR, "web")
DATA_DIR = os.path.join(APP_DIR, "data")
RUNS_DIR = os.path.join(DATA_DIR, "runs")
USERS_FILE = os.path.join(DATA_DIR, "users.json")
SESSIONS_FILE = os.path.join(DATA_DIR, "sessions.json")
LOCK = threading.Lock()          # one backtest at a time
STORE_LOCK = threading.Lock()    # users and sessions files
SLUG_RE = re.compile(r"^[a-z0-9-]{4,40}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}$", re.I)
COOKIE = "bl_session"
SESSION_DAYS = 30
MAX_BARS = 12000
FREE_RUNS = int(os.environ.get("FREE_RUNS", 3))
PAYMENTS_LIVE = False  # no payment provider connected yet: upgrades run in test mode
# Placeholder prices. Shown on the landing page and in the paywall.
PLANS = [
    {"id": "monthly", "name": "Pro monthly", "price": 29, "per": "month", "note": "Cancel any time"},
    {"id": "yearly", "name": "Pro yearly", "price": 199, "per": "year", "note": "Works out at $16.58 a month", "best": True},
]
FREE_PASS = {}  # email -> (signature, until): lets the "same rules on other markets" runs through after a counted run
TF_OK = {5, 15, 60, 240, 1440}

# ---------------------------------------------------------------- rate limits
RATE = {}


def allow(key, limit, window=60):
    now = time.time()
    hits = [t for t in RATE.get(key, []) if now - t < window]
    if len(hits) >= limit:
        RATE[key] = hits
        return False
    hits.append(now)
    RATE[key] = hits
    if len(RATE) > 5000:
        RATE.clear()
    return True


# ---------------------------------------------------------------- accounts
def _load(path, default):
    try:
        with open(path) as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return default


def _save(path, obj):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as fh:
        json.dump(obj, fh)
    os.replace(tmp, path)


USERS = _load(USERS_FILE, {})
SESSIONS = _load(SESSIONS_FILE, {})


def _hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 240_000).hex()


def create_user(email, password, name):
    email = (email or "").strip().lower()
    name = (name or "").strip()[:60]
    if not EMAIL_RE.match(email):
        raise ValueError("That email address doesn't look right")
    if len(password or "") < 8:
        raise ValueError("Use a password of at least 8 characters")
    with STORE_LOCK:
        if email in USERS:
            raise ValueError("There's already an account with that email. Sign in instead")
        salt = secrets.token_hex(16)
        USERS[email] = {"name": name, "salt": salt, "hash": _hash(password, salt),
                        "created": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        _save(USERS_FILE, USERS)
    return email


def check_user(email, password):
    email = (email or "").strip().lower()
    u = USERS.get(email)
    if not u or not hmac.compare_digest(u["hash"], _hash(password or "", u["salt"])):
        raise ValueError("Wrong email or password")
    return email


def new_session(email):
    token = secrets.token_urlsafe(32)
    with STORE_LOCK:
        now = time.time()
        for k in [k for k, v in SESSIONS.items() if v["exp"] < now]:
            del SESSIONS[k]
        SESSIONS[token] = {"email": email, "exp": now + SESSION_DAYS * 86400}
        _save(SESSIONS_FILE, SESSIONS)
    return token


def end_session(token):
    with STORE_LOCK:
        if SESSIONS.pop(token, None):
            _save(SESSIONS_FILE, SESSIONS)


def public_user(email):
    u = USERS.get(email, {})
    plan = u.get("plan", "free")
    used = int(u.get("runs_used", 0))
    return {"email": email, "name": u.get("name") or email.split("@")[0], "plan": plan,
            "runs_used": used, "free_runs": FREE_RUNS,
            "runs_left": None if plan == "pro" else max(0, FREE_RUNS - used), "test_mode": not PAYMENTS_LIVE}


def set_user(email, **kw):
    with STORE_LOCK:
        USERS[email].update(kw)
        _save(USERS_FILE, USERS)


def _sig(req):
    p = {k: v for k, v in (req.get("params") or {}).items() if k != "cost_pips"}
    return json.dumps([req.get("strategy"), p, req.get("date_from"), req.get("date_to"), req.get("risk_usd")], sort_keys=True)


def charge_run(email, req):
    """Free accounts get FREE_RUNS backtests. Returns None if allowed, else an error dict."""
    u = USERS[email]
    if u.get("plan") == "pro":
        return None
    if req.get("compare"):
        sig, until = FREE_PASS.get(email, ("", 0))
        if sig == _sig(req) and time.time() < until:
            return None
    used = int(u.get("runs_used", 0))
    if used >= FREE_RUNS:
        return {"error": f"You've used your {FREE_RUNS} free backtests. Upgrade to keep testing", "paywall": True}
    set_user(email, runs_used=used + 1)
    FREE_PASS[email] = (_sig(req), time.time() + 300)
    return None


# ---------------------------------------------------------------- data
def meta():
    pairs = []
    for p in available_pairs():
        mk = market(p)
        pairs.append({"id": p, "first": mk.first_date, "last": mk.last_date,
                      "cost_pips": PAIRS[p]["cost_pips"], "pip": PAIRS[p]["pip"], "digits": PAIRS[p].get("digits", 5)})
    return {"pairs": pairs, "presets": public_presets(), "pass_mark": DEFAULT_PASS}


def _day_ts(d, end=False):
    t = int(datetime.fromisoformat(d).replace(tzinfo=timezone.utc).timestamp())
    return t + 86400 if end else t


def candles(q):
    """OHLC bars on London wall-clock time, so the chart reads in London time."""
    pair = (q.get("pair") or "EURUSD").upper()
    if pair not in available_pairs():
        raise ValueError("Unknown market")
    tf = int(q.get("tf") or 60)
    if tf not in TF_OK:
        raise ValueError("Unknown timeframe")
    mk = market(pair)
    lv = mk.local("london")
    LT = lv["LT"]
    a = int(np.searchsorted(mk.T, _day_ts(q.get("from") or mk.first_date) - 3600, "left"))
    b = int(np.searchsorted(mk.T, _day_ts(q.get("to") or mk.last_date, end=True) - 3600, "left"))
    sec = tf * 60
    est = (b - a) / max(1, tf) * 1.02
    truncated = False
    if est > MAX_BARS:  # too many bars for this timeframe: keep a window around the centre
        truncated = True
        span = MAX_BARS * tf  # in 1-minute bars, roughly
        c = q.get("center")
        ci = int(np.searchsorted(mk.T, int(c), "left")) if c else b - span // 2
        a2 = max(a, ci - span // 2)
        b2 = min(b, a2 + span)
        a, b = max(a, b2 - span), b2
    if b <= a:
        return {"pair": pair, "tf": tf, "t": [], "o": [], "h": [], "l": [], "c": [], "truncated": False}
    ids = LT[a:b] // sec
    starts = np.flatnonzero(np.r_[True, ids[1:] != ids[:-1]])
    t = ids[starts] * sec
    o = mk.O[a:b][starts]
    h = np.maximum.reduceat(mk.H[a:b], starts)
    lo = np.minimum.reduceat(mk.L[a:b], starts)
    ends = np.r_[starts[1:], b - a] - 1
    cl = mk.C[a:b][ends]
    prev = np.r_[np.iinfo(np.int64).min, np.maximum.accumulate(t)[:-1]]
    keep = t > prev  # the clock goes back an hour in October: drop the repeated bars
    dg = PAIRS[pair].get("digits", 5)
    r = lambda x: np.round(x[keep], dg).tolist()  # noqa: E731
    return {"pair": pair, "tf": tf, "t": t[keep].tolist(), "o": r(o), "h": r(h), "l": r(lo), "c": r(cl),
            "truncated": truncated}


def list_runs(owner):
    out = []
    if os.path.isdir(RUNS_DIR):
        for f in os.listdir(RUNS_DIR):
            if f.endswith(".json"):
                try:
                    with open(os.path.join(RUNS_DIR, f)) as fh:
                        r = json.load(fh)
                    if r.get("owner") != owner:
                        continue
                    out.append({"slug": r["slug"], "title": r.get("title"), "saved_at": r.get("saved_at"),
                                "pair": r["result"]["pair"], "strategy_name": r["result"]["strategy_name"],
                                "avg_r": r["result"]["net"]["avg_r"], "trades": r["result"]["net"]["trades"],
                                "level": r["result"]["verdict"]["level"]})
                except (OSError, ValueError, KeyError):
                    continue
    return sorted(out, key=lambda x: x["saved_at"] or "", reverse=True)


# ---------------------------------------------------------------- http
class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=WEB_DIR, **kw)

    def end_headers(self):
        if not self.path.startswith("/api/"):
            self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        super().end_headers()

    def log_message(self, fmt, *args):
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write("%s\n" % (fmt % args))

    # helpers
    def _json(self, obj, code=200, cookie=None):
        body = json.dumps(obj, separators=(",", ":")).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def _redirect(self, to):
        self.send_response(302)
        self.send_header("Location", to)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 2_000_000:
            raise ValueError("Request too large")
        return json.loads(self.rfile.read(n) or b"{}")

    def _token(self):
        c = SimpleCookie(self.headers.get("Cookie") or "")
        return c[COOKIE].value if COOKIE in c else None

    def _user(self):
        tok = self._token()
        s = SESSIONS.get(tok) if tok else None
        if not s or s["exp"] < time.time() or s["email"] not in USERS:
            return None
        return s["email"]

    def _set_cookie(self, token, max_age):
        return f"{COOKIE}={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={max_age}"

    def _serve(self, name):
        self.path = "/" + name
        return super().do_GET()

    def do_GET(self):
        url = urlparse(self.path)
        path = url.path
        try:
            if path == "/":
                return self._serve("index.html")
            if path in ("/signin", "/signup"):
                if self._user():
                    return self._redirect("/app")
                return self._serve("signin.html")
            if path == "/app":
                if not self._user():
                    return self._redirect("/signin?next=/app")
                return self._serve("app.html")
            if path.startswith("/r/"):
                return self._serve("share.html")
            if path in ("/index.html", "/app.html", "/signin.html", "/share.html"):
                return self._redirect("/")
            if path == "/api/me":
                u = self._user()
                return self._json(public_user(u) if u else {"error": "Not signed in"}, 200 if u else 401)
            if path == "/api/plans":
                return self._json({"plans": PLANS, "free_runs": FREE_RUNS, "test_mode": not PAYMENTS_LIVE})
            if path.startswith("/api/runs/"):  # a shared result is public
                slug = path.rsplit("/", 1)[1]
                f = os.path.join(RUNS_DIR, slug + ".json")
                if not SLUG_RE.match(slug) or not os.path.exists(f):
                    return self._json({"error": "Not found"}, 404)
                with open(f) as fh:
                    doc = json.load(fh)
                doc.pop("owner", None)
                return self._json(doc)
            if path.startswith("/api/"):
                user = self._user()
                if not user:
                    return self._json({"error": "Sign in first"}, 401)
                if path == "/api/meta":
                    return self._json(meta())
                if path == "/api/plans":
                    return self._json({"plans": PLANS, "free_runs": FREE_RUNS, "test_mode": not PAYMENTS_LIVE})
                if path == "/api/runs":
                    return self._json(list_runs(user))
                if path == "/api/candles":
                    q = {k: v[0] for k, v in parse_qs(url.query).items()}
                    return self._json(candles(q))
                return self._json({"error": "Not found"}, 404)
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return self._json({"error": str(e)}, 500)
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        ip = self.client_address[0]
        try:
            req = self._body()
            if path in ("/api/signup", "/api/signin"):
                if not allow("auth:" + ip, 12):
                    return self._json({"error": "Too many tries. Wait a minute and try again"}, 429)
                if path == "/api/signup":
                    email = create_user(req.get("email"), req.get("password"), req.get("name"))
                else:
                    email = check_user(req.get("email"), req.get("password"))
                tok = new_session(email)
                return self._json(public_user(email), cookie=self._set_cookie(tok, SESSION_DAYS * 86400))
            if path == "/api/signout":
                tok = self._token()
                if tok:
                    end_session(tok)
                return self._json({"ok": True}, cookie=self._set_cookie("", 0))
            user = self._user()
            if not user:
                return self._json({"error": "Sign in first"}, 401)
            if path == "/api/run":
                if not allow("run:" + user, 40):
                    return self._json({"error": "That's a lot of tests in a minute. Give it a few seconds and try again"}, 429)
                blocked = charge_run(user, req)
                if blocked:
                    return self._json({**blocked, "me": public_user(user)}, 402)
                with LOCK:
                    res = run(req)
                return self._json({**res, "me": public_user(user)})
            if path == "/api/checkout":
                plan = next((p for p in PLANS if p["id"] == req.get("plan")), None)
                if not plan:
                    return self._json({"error": "Unknown plan"}, 400)
                if PAYMENTS_LIVE:
                    return self._json({"error": "Payments aren't set up yet"}, 501)
                set_user(user, plan="pro", pro_plan=plan["id"],
                         pro_since=datetime.now(timezone.utc).isoformat(timespec="seconds"))
                return self._json({"ok": True, "test_mode": True, "me": public_user(user)})
            if path == "/api/test/reset":  # test mode only: back to a fresh free account
                if PAYMENTS_LIVE:
                    return self._json({"error": "Not available"}, 404)
                set_user(user, plan="free", runs_used=0)
                FREE_PASS.pop(user, None)
                return self._json(public_user(user))
            if path == "/api/runs":
                res = req.get("result")
                if isinstance(res, dict):
                    res.pop("me", None)
                if not isinstance(res, dict) or "net" not in res:
                    return self._json({"error": "Nothing to save"}, 400)
                os.makedirs(RUNS_DIR, exist_ok=True)
                base = re.sub(r"[^a-z0-9]+", "-", f"{res.get('strategy', 'run')}-{res.get('pair', '')}".lower()).strip("-")
                slug = f"{base}-{secrets.token_hex(3)}"[:40]
                doc = {"slug": slug, "owner": user, "title": (req.get("title") or "").strip()[:120] or None,
                       "note": (req.get("note") or "").strip()[:2000] or None,
                       "saved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"), "result": res}
                with open(os.path.join(RUNS_DIR, slug + ".json"), "w") as fh:
                    json.dump(doc, fh)
                return self._json({"slug": slug, "url": f"/r/{slug}"})
            return self._json({"error": "Not found"}, 404)
        except KeyError as e:
            return self._json({"error": f"Missing setting {e}"}, 400)
        except ValueError as e:
            return self._json({"error": str(e)}, 400)
        except Exception as e:  # noqa: BLE001
            traceback.print_exc()
            return self._json({"error": str(e)}, 500)

    def do_DELETE(self):
        path = urlparse(self.path).path
        user = self._user()
        if not user:
            return self._json({"error": "Sign in first"}, 401)
        slug = path.rsplit("/", 1)[1] if path.startswith("/api/runs/") else ""
        f = os.path.join(RUNS_DIR, slug + ".json")
        if not SLUG_RE.match(slug or "") or not os.path.exists(f):
            return self._json({"error": "Not found"}, 404)
        if _load(f, {}).get("owner") != user:
            return self._json({"error": "That result isn't yours"}, 403)
        os.remove(f)
        return self._json({"ok": True})


def warm():
    from engine.strategies import _fx_days
    for p in available_pairs():
        market(p).local("london")
    for p in available_pairs():
        _fx_days(market(p))


def main():
    port = int(os.environ.get("PORT", 8420))
    threading.Thread(target=warm, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Backtest Lab on http://localhost:{port}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
