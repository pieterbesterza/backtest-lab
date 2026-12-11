/* Backtest Lab workspace: market tabs, rules panel, live candlestick chart with trades, results. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const R = window.Results;
  const { esc, fR, fUsd, fInt, fTime, pairName, priceDp } = R;
  const STORE = "backtest-lab:ws1";
  const TFS = [[5, "5m"], [15, "15m"], [60, "1H"], [240, "4H"], [1440, "1D"]];
  const C = { up: "#e4e4e7", down: "#d71920", pos: "#22ab94", neg: "#f23645", ink: "#ffffff", muted: "#8b8b93", line: "#222226", grid: "#161619" };

  let META = null, ME = null;
  const saved = (() => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; } })();
  const st = { pair: "EURUSD", tf: 60, strategy: "my-idea", params: {}, period: { kind: "last12" }, risk: 10, cost: {}, ...saved };
  const persist = () => { try { localStorage.setItem(STORE, JSON.stringify(st)); } catch { /* private mode */ } };

  async function api(path, body, method) {
    const r = await fetch(path, body ? { method: method || "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : { method: method || "GET" });
    if (r.status === 401) { location.href = "/signin?next=/app"; throw new Error("Sign in first"); }
    const j = await r.json().catch(() => ({ error: `The server answered ${r.status}` }));
    if (!r.ok) { const e = new Error(j.error || `The server answered ${r.status}`); e.data = j; e.status = r.status; throw e; }
    return j;
  }
  const preset = (id) => META.presets.find((p) => p.id === id);
  const pairMeta = (id) => META.pairs.find((p) => p.id === id);

  // ---------------------------------------------------------------- period
  function periodDates() {
    const pm = pairMeta(st.pair), p = st.period;
    let from = pm.first, to = pm.last;
    if (p.kind === "year") { from = `${p.year}-01-01`; to = `${p.year}-12-31`; }
    else if (p.kind === "last12") { const d = new Date(pm.last + "T00:00:00Z"); d.setUTCFullYear(d.getUTCFullYear() - 1); d.setUTCDate(d.getUTCDate() + 1); from = d.toISOString().slice(0, 10); }
    else if (p.kind === "custom") { from = p.from || pm.first; to = p.to || pm.last; }
    if (from < pm.first) from = pm.first;
    if (to > pm.last) to = pm.last;
    return { from, to };
  }
  function renderYears() {
    const pm = pairMeta(st.pair);
    const y0 = +pm.first.slice(0, 4), y1 = +pm.last.slice(0, 4);
    const btn = (kind, label, extra = {}, cls = "") => {
      const on = st.period.kind === kind && (kind !== "year" || st.period.year === extra.year);
      return `<button type="button" class="${cls}" data-kind="${kind}"${extra.year ? ` data-year="${extra.year}"` : ""} aria-pressed="${on}">${label}</button>`;
    };
    let h = btn("last12", "Last 12 months", {}, "wide") + btn("all", "All years", {}, "wide");
    for (let y = y1; y >= y0; y--) h += btn("year", y, { year: y });
    h += btn("custom", "Custom", {}, "wide");
    $("#years").innerHTML = h;
    $$("#years button").forEach((b) => b.addEventListener("click", () => {
      const kind = b.dataset.kind;
      st.period = kind === "year" ? { kind, year: +b.dataset.year } : kind === "custom" ? { kind, ...periodDates() } : { kind };
      if (kind === "all" && st.tf < 1440) st.tf = 1440;
      else if (kind !== "all" && kind !== "custom" && st.tf === 1440) st.tf = 60;
      persist(); renderYears(); renderTfs(); loadChart({ fit: true });
    }));
    const cd = $("#custom-dates");
    cd.hidden = st.period.kind !== "custom";
    if (!cd.hidden) {
      const { from, to } = periodDates();
      for (const id of ["#date-from", "#date-to"]) { $(id).min = pm.first; $(id).max = pm.last; }
      $("#date-from").value = from; $("#date-to").value = to;
    }
  }

  // ---------------------------------------------------------------- rules panel
  function fieldHtml(f, v) {
    const id = `p-${f.key}`;
    let ctl;
    if (f.type === "select" && f.options.length <= 3) {
      ctl = `<div class="seg" role="group" aria-labelledby="${id}-l" data-k="${f.key}">${f.options.map(([ov, ol]) =>
        `<button type="button" data-v="${esc(ov)}" aria-pressed="${String(ov) === String(v)}">${esc(ol)}</button>`).join("")}</div>`;
    } else if (f.type === "select") {
      ctl = `<select id="${id}" data-k="${f.key}">${f.options.map(([ov, ol]) => `<option value="${esc(ov)}"${String(ov) === String(v) ? " selected" : ""}>${esc(ol)}</option>`).join("")}</select>`;
    } else if (f.type === "time") {
      ctl = `<input id="${id}" type="time" step="300" data-k="${f.key}" value="${fTime(v)}">`;
    } else {
      ctl = `<input id="${id}" type="number" data-k="${f.key}" value="${esc(v)}" min="${f.min ?? 0}" max="${f.max ?? 999}" step="${f.step ?? 1}" inputmode="decimal">`;
    }
    const wide = (f.type === "select" && f.options.length <= 3) || (f.hint && f.hint.length > 40);
    return `<div class="f${wide ? " full" : ""}" data-field="${f.key}"><span id="${id}-l">${esc(f.label)}</span>${ctl}${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ""}</div>`;
  }
  function curParams() {
    const p = preset(st.strategy);
    const def = Object.fromEntries(p.params.map((f) => [f.key, f.default]));
    st.params[st.strategy] = { ...def, ...(st.params[st.strategy] || {}) };
    return st.params[st.strategy];
  }
  function renderParams() {
    const p = preset(st.strategy), vals = curParams();
    $("#strategy").value = st.strategy;
    $("#strat-desc").textContent = p.summary;
    $("#copy-rules").hidden = !p.as_idea;
    const groups = {};
    p.params.forEach((f) => (groups[f.group || "Settings"] ||= []).push(f));
    const NAMES = { Range: "The range", Entry: "Getting in", Exit: "Getting out", Days: "Days", Settings: "Settings" };
    $("#params").innerHTML = Object.entries(groups).map(([g, fs]) =>
      `<section class="grp"><h2>${NAMES[g] || g}</h2><div class="fields">${fs.map((f) => fieldHtml(f, vals[f.key])).join("")}</div></section>`).join("");
    $$("#params [data-k]").forEach((elm) => {
      if (elm.classList.contains("seg")) {
        $$("button", elm).forEach((b) => b.addEventListener("click", () => {
          setParam(elm.dataset.k, b.dataset.v);
          $$("button", elm).forEach((x) => x.setAttribute("aria-pressed", x === b));
        }));
      } else {
        elm.addEventListener("input", () => setParam(elm.dataset.k, elm.value, elm));
        elm.addEventListener("change", () => setParam(elm.dataset.k, elm.value, elm));
      }
    });
    validate();
  }
  function setParam(k, raw, elm) {
    const f = preset(st.strategy).params.find((x) => x.key === k), vals = curParams();
    if (f.type === "time") { if (!raw) return; const [h, m] = raw.split(":").map(Number); vals[k] = h * 60 + (m || 0); }
    else if (f.type === "number") { if (raw === "") return; vals[k] = +raw; }
    else vals[k] = typeof f.default === "number" ? +raw : raw;
    persist(); validate();
  }
  function validate() {
    const msgs = [], bad = new Set(), i = curParams();
    const has = (k) => k in i;
    if (has("range_end") && i.range_end - i.range_start < 15) { bad.add("range_start"); bad.add("range_end"); msgs.push("The range has to end at least 15 minutes after it starts."); }
    if (has("entry_end") && has("range_end") && i.entry_end <= i.range_end) { bad.add("entry_end"); msgs.push("Last entry has to come after the range ends."); }
    if (has("exit_at") && has("entry_end") && i.exit_at <= i.entry_end) { bad.add("exit_at"); msgs.push("Close by has to come after the last entry."); }
    if (i.min_range_pips && i.max_range_pips && i.min_range_pips > i.max_range_pips) { bad.add("min_range_pips"); bad.add("max_range_pips"); msgs.push("Min range can't be bigger than max range. Use 0 for no limit."); }
    if (has("rr") && !(i.rr >= 0.25 && i.rr <= 10)) { bad.add("rr"); msgs.push("Set a target between 0.25R and 10R."); }
    const { from, to } = periodDates();
    if (from > to) msgs.push("The start date has to be before the end date.");
    $$("#params input, #params select").forEach((x) => x.classList.toggle("bad", bad.has(x.dataset.k)));
    const note = $("#run-note");
    note.classList.toggle("err", msgs.length > 0);
    note.textContent = msgs[0] || `${pairName(st.pair)}, ${from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : `${from.slice(0, 4)} to ${to.slice(0, 4)}`}. Spread and swap always on.`;
    return msgs.length === 0;
  }
  function initPanel() {
    const groups = [["Build your own", META.presets.filter((p) => p.id === "my-idea")], ["Popular strategies", META.presets.filter((p) => p.id !== "my-idea")]];
    $("#strategy").innerHTML = groups.map(([g, ps]) => `<optgroup label="${g}">${ps.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</optgroup>`).join("");
    if (!preset(st.strategy)) st.strategy = "my-idea";
    $("#strategy").addEventListener("change", (e) => { st.strategy = e.target.value; persist(); renderParams(); });
    $("#copy-rules").addEventListener("click", () => {
      st.params["my-idea"] = { ...curParamsFor("my-idea"), ...preset(st.strategy).as_idea };
      st.strategy = "my-idea"; persist(); renderParams();
      R.toast("Copied into Build your own. Change anything and run it.");
    });
    $("#risk").value = st.risk;
    $("#risk").addEventListener("input", (e) => { st.risk = +e.target.value || 10; persist(); });
    $("#cost").addEventListener("input", (e) => { st.cost[st.pair] = e.target.value; persist(); });
    $("#date-from").addEventListener("change", (e) => { st.period.from = e.target.value; persist(); validate(); loadChart({ fit: true }); });
    $("#date-to").addEventListener("change", (e) => { st.period.to = e.target.value; persist(); validate(); loadChart({ fit: true }); });
    $("#rules").addEventListener("submit", (e) => { e.preventDefault(); if (validate()) runTest(); else $("#params .bad")?.focus(); });
    renderParams();
  }
  function curParamsFor(id) {
    const def = Object.fromEntries(preset(id).params.map((f) => [f.key, f.default]));
    return { ...def, ...(st.params[id] || {}) };
  }
  function syncCost() {
    const pm = pairMeta(st.pair);
    $("#cost").value = st.cost[st.pair] ?? pm.cost_pips;
    $("#cost").placeholder = pm.cost_pips;
  }

  // ---------------------------------------------------------------- market and timeframe
  function renderPairs() {
    $("#pairs").innerHTML = META.pairs.map((p) => `<button type="button" role="tab" data-pair="${p.id}" aria-selected="${p.id === st.pair}">${pairName(p.id)}</button>`).join("");
    $$("#pairs button").forEach((b) => b.addEventListener("click", () => switchPair(b.dataset.pair)));
    $("#sym").textContent = pairName(st.pair);
  }
  function switchPair(pair, keepResult) {
    if (pair === st.pair && !keepResult) return;
    st.pair = pair; persist();
    renderPairs(); renderYears(); syncCost(); validate();
    const other = compare.find((m) => m.pair === pair);
    if (keepResult && other && other.res && !other.res.error) showResult(other.res, false);
    else clearResult();
    loadChart({ fit: true });
  }
  function renderTfs() {
    $("#tfs").innerHTML = TFS.map(([v, l]) => `<button type="button" data-tf="${v}" aria-pressed="${v === st.tf}">${l}</button>`).join("");
    $$("#tfs button").forEach((b) => b.addEventListener("click", () => {
      st.tf = +b.dataset.tf; persist(); renderTfs();
      const vr = chart.timeScale().getVisibleRange();
      loadChart({ keep: vr });
    }));
  }

  // ---------------------------------------------------------------- chart
  let chart, candles, lines = {}, bars = { t: [] }, barSet = new Set(), loadTok = 0, loading = false;
  function initChart() {
    chart = LightweightCharts.createChart($("#chart"), {
      autoSize: true,
      layout: { background: { type: "solid", color: "#0a0a0b" }, textColor: C.muted, fontFamily: "IBM Plex Mono, monospace", fontSize: 12 },
      grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
      rightPriceScale: { borderColor: C.line },
      timeScale: { borderColor: C.line, timeVisible: true, secondsVisible: false, rightOffset: 4 },
      crosshair: { mode: LightweightCharts.CrosshairMode.Normal, vertLine: { color: "#55555f", labelBackgroundColor: "#26262d" }, horzLine: { color: "#55555f", labelBackgroundColor: "#26262d" } },
    });
    candles = chart.addCandlestickSeries({ upColor: C.up, downColor: C.down, borderUpColor: C.up, borderDownColor: C.down, wickUpColor: C.up, wickDownColor: C.down });
    const mk = (color, style) => chart.addLineSeries({ color, lineWidth: 2, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    lines = { entry: mk(C.ink, 0), stop: mk(C.neg, 2), tp: mk(C.pos, 2), hi: mk("#7a7a86", 1), lo: mk("#7a7a86", 1) };
    chart.subscribeClick((p) => {
      if (!p.time || !last) return;
      const i = last.trades.findIndex((t) => snap(t.ts_in) === p.time || snap(t.ts_out) === p.time);
      if (i >= 0) selectTrade(i, false);
    });
    let tmr;
    chart.timeScale().subscribeVisibleLogicalRangeChange((r) => {
      if (!r || !bars.truncated || loading) return;
      clearTimeout(tmr);
      tmr = setTimeout(() => {
        if (r.from < 20 || r.to > bars.t.length - 20) loadChart({ keep: chart.timeScale().getVisibleRange() });
      }, 250);
    });
  }
  const snap = (ts) => Math.floor(ts / (st.tf * 60)) * st.tf * 60;
  async function loadChart({ fit = false, keep = null, center = null } = {}) {
    const my = ++loadTok; loading = true;
    const { from, to } = periodDates();
    let c = center;
    if (!c && keep) c = Math.round((keep.from + keep.to) / 2);
    const q = new URLSearchParams({ pair: st.pair, tf: st.tf, from, to });
    if (c) q.set("center", c);
    const msg = $("#chart-msg");
    msg.textContent = "Loading prices…"; msg.hidden = false;
    try {
      const d = await api("/api/candles?" + q);
      if (my !== loadTok) return;
      bars = d; barSet = new Set(d.t);
      candles.applyOptions({ priceFormat: { type: "price", precision: priceDp(st.pair), minMove: st.pair === "USDJPY" ? 0.001 : 0.00001 } });
      candles.setData(d.t.map((t, i) => ({ time: t, open: d.o[i], high: d.h[i], low: d.l[i], close: d.c[i] })));
      $("#px").textContent = d.c.length && !d.truncated ? d.c[d.c.length - 1].toFixed(priceDp(st.pair)) : "";
      paintMarkers();
      if (sel != null) drawTradeLines(last.trades[sel]); else clearTradeLines();
      msg.hidden = true;
      if (keep && d.t.length) {
        const f = Math.max(keep.from, d.t[0]), t = Math.min(keep.to, d.t[d.t.length - 1]);
        if (t > f) chart.timeScale().setVisibleRange({ from: f, to: t }); else chart.timeScale().fitContent();
      } else if (fit) chart.timeScale().fitContent();
      if (!d.t.length) { msg.textContent = "No prices in this period."; msg.hidden = false; }
    } catch (e) {
      if (my === loadTok) { msg.textContent = `Couldn't load prices: ${e.message}`; msg.hidden = false; }
    } finally { if (my === loadTok) setTimeout(() => (loading = false), 50); }
  }
  function paintMarkers() {
    if (!last || last.pair !== st.pair || !last.trades.length || !last.trades[0].ts_in) { candles.setMarkers([]); return; }
    const ms = [];
    last.trades.forEach((t, i) => {
      const a = snap(t.ts_in), b = snap(t.ts_out);
      const on = i === sel;
      if (barSet.has(a)) ms.push({ time: a, position: t.side === "buy" ? "belowBar" : "aboveBar", shape: t.side === "buy" ? "arrowUp" : "arrowDown",
        color: on ? C.ink : t.side === "buy" ? C.pos : C.neg, size: on ? 1.6 : 1, text: on ? (t.side === "buy" ? "Buy" : "Sell") : "" });
      if (barSet.has(b)) ms.push({ time: b, position: t.side === "buy" ? "aboveBar" : "belowBar", shape: "circle",
        color: on ? C.ink : t.net_r > 0 ? C.pos : C.neg, size: on ? 1.3 : 0.7, text: on ? fR(t.net_r) : "" });
    });
    ms.sort((x, y) => x.time - y.time);
    candles.setMarkers(ms);
  }
  function clearTradeLines() { Object.values(lines).forEach((s) => s.setData([])); }
  function drawTradeLines(t) {
    clearTradeLines();
    if (!t || !t.ts_in) return;
    const a = snap(t.ts_in), b = Math.max(snap(t.ts_out), a);
    const seg = (s, price, from = a) => s.setData(from === b ? [{ time: from, value: price }] : [{ time: from, value: price }, { time: b, value: price }]);
    seg(lines.entry, t.entry); seg(lines.stop, t.stop);
    if (t.tp != null) seg(lines.tp, t.tp);
    if (t.range_hi != null) {
      const ra = barsBack(a, 3);
      seg(lines.hi, t.range_hi, ra); seg(lines.lo, t.range_lo, ra);
    }
  }
  function barsBack(t, hours) {
    const target = t - hours * 3600; let i = bars.t.indexOf(t);
    if (i < 0) return t;
    while (i > 0 && bars.t[i - 1] >= target) i--;
    return bars.t[i];
  }

  // ---------------------------------------------------------------- trades on the chart
  let last = null, sel = null;
  async function selectTrade(i, scroll = true) {
    if (!last) return;
    sel = i;
    const t = last.trades[i];
    renderTradeCard();
    if (!t.ts_in) return;
    const span = Math.max(t.ts_out - t.ts_in, 3600);
    const pad = span < 86400 ? 9 * 3600 : Math.max(span * 0.8, 86400);
    let tfChanged = false;
    const want_tf = span < 86400 ? 15 : 60;
    if ((span < 86400 && st.tf > 15) || (span >= 86400 && st.tf >= 1440)) { st.tf = want_tf; tfChanged = true; renderTfs(); persist(); }
    const want = { from: t.ts_in - pad, to: t.ts_out + pad * 0.6 };
    const inside = bars.t.length && snap(t.ts_in) >= bars.t[0] && snap(t.ts_out) <= bars.t[bars.t.length - 1];
    if (tfChanged || !inside) await loadChart({ keep: want, center: t.ts_in });
    else { paintMarkers(); drawTradeLines(t); chart.timeScale().setVisibleRange(want); }
    if (scroll && window.innerWidth > 860) $("#main").scrollTo({ top: 0, behavior: "smooth" });
    else if (scroll) $(".chart-box").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function renderTradeCard() {
    const box = $("#trade-card");
    if (sel == null || !last) { box.hidden = true; return; }
    const t = last.trades[sel], dp = priceDp(last.pair);
    box.innerHTML = `<div class="tc-head"><b>${t.side === "buy" ? "Buy" : "Sell"} · ${R.fDate(t.date)}</b><button type="button" class="tc-x" aria-label="Close">×</button></div>
      <div class="tc-r ${t.net_r > 0 ? "p" : "n"}">${fR(t.net_r)} <small style="font-size:15px">${fUsd(t.net_r * last.risk_usd)}</small></div>
      <div class="tc-grid"><span>In</span><span>${esc(t.entry_time)} at ${t.entry.toFixed(dp)}</span><span>Stop</span><span>${t.stop.toFixed(dp)}</span>
        <span>Target</span><span>${t.tp == null ? "–" : t.tp.toFixed(dp)}</span><span>Out</span><span>${esc(t.exit_time)}, ${{ target: "target", stop: "stopped", time: "on time" }[t.exit] || esc(t.exit)}</span>
        <span>Risk</span><span>${t.risk_pips.toFixed(1)} pips</span></div>
      <div class="tc-nav"><button type="button" data-d="-1"${sel === 0 ? " disabled" : ""}>Previous</button><button type="button" data-d="1"${sel === last.trades.length - 1 ? " disabled" : ""}>Next trade</button></div>`;
    box.hidden = false;
    $(".tc-x", box).addEventListener("click", () => { sel = null; box.hidden = true; paintMarkers(); clearTradeLines(); });
    $$(".tc-nav button", box).forEach((b) => b.addEventListener("click", () => selectTrade(sel + +b.dataset.d, false)));
  }

  // ---------------------------------------------------------------- running
  let runTok = 0, compare = [];
  function buildReq(pair) {
    const pm = pairMeta(pair), { from, to } = periodDates();
    const cost = st.cost[pair];
    const params = { ...curParams(), cost_pips: cost === undefined || cost === "" ? pm.cost_pips : cost };
    return { strategy: st.strategy, pair, params, risk_usd: +st.risk || 10, date_from: from < pm.first ? pm.first : from, date_to: to > pm.last ? pm.last : to };
  }
  async function runTest() {
    if (ME.plan !== "pro" && ME.runs_left === 0) { openPaywall("out"); return; }
    const my = ++runTok;
    const req = buildReq(st.pair);
    compare = META.pairs.map((m) => ({ pair: m.pair || m.id, res: null }));
    const btn = $("#run"); btn.disabled = true; btn.textContent = "Testing…";
    $("#results").innerHTML = `<div class="res-loading" role="status"><p>Going through every 1-minute bar from ${R.fDate(req.date_from)} to ${R.fDate(req.date_to)}, spreads included.</p><div class="bar-anim"></div></div>`;
    try {
      const res = await api("/api/run", req);
      if (res.me) { ME = res.me; delete res.me; renderPlan(); }
      if (my !== runTok) return;
      compare.find((m) => m.pair === st.pair).res = res;
      showResult(res, true);
      runOthers(req, my);
    } catch (e) {
      if (e.data && e.data.me) { ME = e.data.me; renderPlan(); }
      if (my !== runTok) return;
      if (e.data && e.data.paywall) { clearResult(); openPaywall("out"); return; }
      $("#results").innerHTML = `<div class="empty" role="alert"><h2>That test didn't run</h2><p>${esc(e.message)}.</p></div>`;
    } finally { if (my === runTok) { btn.disabled = false; renderPlan(); } }
  }
  async function runOthers(req, my) {
    for (const m of compare) {
      if (m.res) continue;
      const pm = pairMeta(m.pair), cost = st.cost[m.pair];
      const r2 = { ...req, pair: m.pair, params: { ...req.params, cost_pips: cost === undefined || cost === "" ? pm.cost_pips : cost },
        date_from: req.date_from < pm.first ? pm.first : req.date_from, date_to: req.date_to > pm.last ? pm.last : req.date_to, compare: true };
      try { m.res = await api("/api/run", r2); delete m.res.me; } catch { m.res = { error: true }; }
      if (my !== runTok) return;
      if (last) R.paintCompare($("#results"), last.pair, compare);
    }
  }
  function showResult(res, animate) {
    last = res; sel = null;
    $("#trade-card").hidden = true; clearTradeLines();
    const v = res.verdict;
    $("#summary").innerHTML = `<span class="tag ${v.level}">${R.TAG[v.level]}</span><span>${fInt(res.net.trades)} trades · ${fR(res.net.avg_r)} a trade · ${fUsd(res.net.dollars)}</span>`;
    R.render($("#results"), res, {
      animate, compare,
      onTrade: (i) => selectTrade(i, true),
      onCompare: (pair) => { if (pair !== st.pair) switchPair(pair, true); },
      onSave: (btn) => saveResult(res, btn),
    });
    paintMarkers();
  }
  function clearResult() {
    last = null; sel = null; runTok++;
    $("#summary").innerHTML = ""; $("#trade-card").hidden = true;
    if (candles) { candles.setMarkers([]); clearTradeLines(); }
    $("#results").innerHTML = `<div class="empty"><h2>Set your rules, then press Run backtest.</h2><p>Every trade lands on the chart above: arrows where you got in, dots where you got out. Click one to see its stop and target.</p></div>`;
    const btn = $("#run"); btn.disabled = false; renderPlan();
  }
  async function saveResult(res, btn) {
    btn.disabled = true;
    try {
      const out = await api("/api/runs", { result: res, title: R.title(res) });
      const url = location.origin + out.url;
      R.toast(`Saved. <a href="${esc(out.url)}" target="_blank" rel="noopener">Open the share page</a> <button type="button" class="link" id="copy-link">Copy link</button>`);
      $("#copy-link")?.addEventListener("click", (e) => navigator.clipboard?.writeText(url).then(() => { e.target.textContent = "Copied"; }));
    } catch (e) { R.toast(`Couldn't save: ${esc(e.message)}`); }
    finally { btn.disabled = false; }
  }

  // ---------------------------------------------------------------- saved and account
  async function openSaved() {
    const dlg = $("#saved-dlg"), host = $("#saved-body");
    dlg.showModal();
    host.innerHTML = `<p class="m">Loading…</p>`;
    try {
      const runs = await api("/api/runs");
      if (!runs.length) { host.innerHTML = `<p class="m">Nothing saved yet. Run a backtest and press "Save and share" to keep it here with its own link.</p>`; return; }
      const pill = { pass: "target", fail: "stop", warn: "time", none: "time" };
      host.innerHTML = `<table class="saved-list"><thead><tr><th>Result</th><th class="r">Trades</th><th class="r">A trade</th><th>Verdict</th><th></th></tr></thead>
        <tbody>${runs.map((r) => `<tr><td><a href="/r/${esc(r.slug)}" target="_blank" rel="noopener">${esc(r.title || r.strategy_name)}</a></td>
          <td class="r">${fInt(r.trades)}</td><td class="r">${fR(r.avg_r)}</td><td><span class="pill ${pill[r.level]}">${R.TAG[r.level]}</span></td>
          <td class="r"><button type="button" class="link" data-del="${esc(r.slug)}">Delete</button></td></tr>`).join("")}</tbody></table>`;
      $$("[data-del]", host).forEach((b) => b.addEventListener("click", async () => {
        if (b.dataset.confirm !== "1") { b.dataset.confirm = "1"; b.textContent = "Sure? Press again"; return; }
        try { await api("/api/runs/" + b.dataset.del, null, "DELETE"); openSaved(); } catch (e) { R.toast(esc(e.message)); }
      }));
    } catch (e) { host.innerHTML = `<p class="m">${esc(e.message)}</p>`; }
  }
  function initAccount() {
    $("#user-btn").textContent = (ME.name || ME.email)[0].toUpperCase();
    $("#user-name").textContent = ME.name; $("#user-mail").textContent = ME.email;
    const menu = $("#user-menu"), ub = $("#user-btn");
    ub.addEventListener("click", (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; ub.setAttribute("aria-expanded", !menu.hidden); });
    document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target)) { menu.hidden = true; ub.setAttribute("aria-expanded", "false"); } });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { menu.hidden = true; ub.focus(); } });
    $("#signout").addEventListener("click", async () => { await fetch("/api/signout", { method: "POST" }); location.href = "/"; });
    $("#saved-btn").addEventListener("click", openSaved);
    $("#saved-close").addEventListener("click", () => $("#saved-dlg").close());
    $("#upgrade-btn").addEventListener("click", () => openPaywall("upgrade"));
    $("#plan-chip").addEventListener("click", () => { if (ME.plan !== "pro") openPaywall("upgrade"); });
    $("#pay-close").addEventListener("click", () => $("#pay-dlg").close());
    $("#pay-dlg").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    const tr = $("#test-reset");
    tr.hidden = !ME.test_mode;
    tr.addEventListener("click", async () => { ME = await api("/api/test/reset", {}); renderPlan(); menu.hidden = true; R.toast("Back to a free account with " + ME.free_runs + " free backtests."); });
    renderPlan();
  }

  // ---------------------------------------------------------------- plan and paywall
  let PLANS = null;
  function renderPlan() {
    const chip = $("#plan-chip"), pro = ME.plan === "pro";
    $("#upgrade-btn").hidden = pro;
    chip.classList.toggle("pro", pro);
    chip.classList.toggle("empty", !pro && ME.runs_left === 0);
    chip.innerHTML = pro ? "Pro" : ME.runs_left === 0 ? "No free tests left" : `<b>${ME.runs_left}</b> of ${ME.free_runs} free tests left`;
    chip.setAttribute("role", pro ? "status" : "button");
    chip.tabIndex = pro ? -1 : 0;
    const note = $("#run-note");
    if (!pro && ME.runs_left === 0 && note && !note.classList.contains("err")) note.textContent = "You've used your free tests. Upgrade to run more.";
    const btn = $("#run");
    if (btn && !btn.disabled) btn.textContent = !pro && ME.runs_left === 0 ? "Upgrade to run" : "Run backtest";
  }
  async function openPaywall(why) {
    if (!PLANS) PLANS = await api("/api/plans");
    $("#pay-kicker").textContent = why === "out" ? `You've used all ${ME.free_runs} free backtests` : ME.plan === "pro" ? "You're on Pro" : `${ME.runs_left} of ${ME.free_runs} free backtests left`;
    $("#plans").innerHTML = PLANS.plans.map((p) => `<div class="plan${p.best ? " best" : ""}">
      ${p.best ? '<span class="plan-flag">Best value</span>' : ""}
      <h3>${esc(p.name)}</h3><p class="plan-price"><b>$${p.price}</b> / ${p.per}</p><p class="plan-note">${esc(p.note)}</p>
      <button type="button" class="btn ${p.best ? "btn-primary" : "btn-ghost"} btn-lg" data-plan="${p.id}">Get ${esc(p.name)}</button></div>`).join("");
    $("#pay-note").textContent = PLANS.test_mode ? "Test mode: payments aren't connected yet, so this switches your account to Pro without charging anything." : "Secure checkout. Cancel any time.";
    $$("#plans [data-plan]").forEach((b) => b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const out = await api("/api/checkout", { plan: b.dataset.plan });
        ME = out.me; renderPlan(); $("#pay-dlg").close();
        R.toast("You're on Pro. Unlimited backtests from now on.");
      } catch (e) { R.toast(esc(e.message)); b.disabled = false; }
    }));
    $("#pay-dlg").showModal();
  }

  async function boot() {
    try { [ME, META] = await Promise.all([api("/api/me"), api("/api/meta")]); }
    catch (e) { $("#results").innerHTML = `<div class="empty" role="alert"><h2>Can't reach the server</h2><p>${esc(e.message)}.</p></div>`; return; }
    if (!pairMeta(st.pair)) st.pair = META.pairs[0].id;
    initAccount(); renderPairs(); renderTfs(); renderYears(); initPanel(); syncCost(); initChart();
    loadChart({ fit: true });
  }
  boot();
})();
