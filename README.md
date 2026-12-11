# Backtest Lab

[![Tests](https://github.com/pieterbesterza/backtest-lab/actions/workflows/tests.yml/badge.svg)](https://github.com/pieterbesterza/backtest-lab/actions/workflows/tests.yml)
![Python](https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white)
![NumPy](https://img.shields.io/badge/numpy-013243?logo=numpy&logoColor=white)

Test forex trading ideas on 12 years of 1-minute data and get a straight answer: does it make money **after costs**, and does it still work on data it wasn't tuned on?

![Workspace](web/img/app-workspace.webp)

## What it does

- Runs strategies over 1-minute bars for EUR/USD, GBP/USD and USD/JPY
- Spread, commission and overnight swap are always included, so results are never better than reality
- Splits the history into a development half and a check half, so a strategy has to hold up on data it never saw
- Gives a pass or fail verdict against a pass mark: average R after costs, max drawdown, trade count
- Shows every trade on a candlestick chart (5m to 1D) in London or New York time
- Year-by-year breakdown, equity curve, trade list and CSV export
- Saved results get a public share link

<img src="web/img/app-verdict.webp" width="480" alt="Verdict panel">

## Strategies

Five presets plus a builder for your own rules:

| Preset | Idea |
|---|---|
| Asian range breakout | Trade the break of the overnight range |
| Asian range fade | Trade the fake-out back inside the range |
| New York open momentum | Trade the opening range at the New York open |
| Monday range breakout | Use Monday's range as the week's levels |
| Inside-day breakout | Trade the break of an inside day |
| Build your own | Pick any range window, breakout or fade, direction, stop, target and exit time |

If a stop and a target are both hit in the same minute, the stop is assumed.

## Stack

- **Engine:** Python and NumPy. Raw CSVs are parsed once and cached as `.npz` arrays, so a full 12-year run takes seconds.
- **Server:** Python standard library only (`http.server`). JSON API, accounts with PBKDF2-hashed passwords, sessions, free-tier limits.
- **Front end:** plain HTML, CSS and JavaScript, no build step. Charts use [TradingView Lightweight Charts](https://github.com/tradingview/lightweight-charts).

## Run it

Needs Python 3.10+ and NumPy.

1. Download 1-minute data from [HistData](https://www.histdata.com/download-free-forex-data/) (Generic ASCII, M1) and unzip it so the CSVs sit in `<data>/eurusd/unz/`, `<data>/gbpusd/unz/` and `<data>/usdjpy/unz/`.
2. Start the server:

```bash
BT_RAW_ROOT=/path/to/data python3 server.py
```

3. Open http://localhost:8420

The first run per pair takes about 15 seconds to build the cache. After that it loads instantly.

## Tests

```bash
python3 -m unittest discover -s tests -v    # engine tests on generated price data, no downloads needed
python3 -m tests.verify_against_scripts     # full check against the original research results (needs the HistData set)
```

## Layout

```
engine/
  data.py         load and cache 1-minute bars, London and New York time views
  strategies.py   the presets and the custom builder
  runner.py       stats, development/check split, per-year table, verdict
server.py         web server and API
web/              landing page, sign in, workspace, shared results
docs/guide/       user guide with screenshots
tests/            engine unit tests, and a check against the original research results
```

## History

Built locally in late 2026, starting from a set of research scripts, then turned into this app. Moved to GitHub in December 2026, so the early work is in the first commit and everything after it is tracked here.
