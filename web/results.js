/* Results renderer shared by the workspace (/app) and shared links (/r/<slug>). Exposes window.Results. */
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const MINUS = "−", DASH = "–";
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const sign = (v) => (v > 0 ? "+" : v < 0 ? MINUS : "");
  const fR = (v, dp = 2) => (v == null ? DASH : sign(+(+v).toFixed(dp)) + Math.abs(v).toFixed(dp) + "R");
  const fUsd = (v) => (v == null ? DASH : sign(Math.round(v)) + "$" + Math.abs(Math.round(v)).toLocaleString("en-US"));
  const fInt = (v) => (v == null ? DASH : Number(v).toLocaleString("en-US"));
  const fPct = (v) => (v == null ? DASH : (+v).toFixed(1) + "%");
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const fDate = (d) => { const [y, m, dd] = d.split("-"); return `${+dd} ${MONTHS[+m - 1]} ${y}`; };
  const fTime = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const pairName = (p) => `${p.slice(0, 3)}/${p.slice(3)}`;
  const priceDp = (pair) => (pair === "USDJPY" ? 3 : 5);
  const TAG = { pass: "Passes", fail: "Doesn't pay", warn: "Not yet", none: "No trades" };
  const ICON = {
    ok: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5l3 3 7-7"/></svg>',
    no: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4h10v16l-5-3.5L7 20z"/></svg>',
    down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  };

  function title(res) {
    return `${res.strategy === "my-idea" ? "Your rules" : res.strategy_name} on ${pairName(res.pair)}`;
  }
  function rulesText(res) {
    if (res.strategy !== "my-idea") return "";
    const i = res.params, fade = i.mode === "fade";
    const tz = i.tz === "ny" ? "New York" : "London";
    const range = i.min_range_pips || i.max_range_pips ? ` when ${i.min_range_pips || 0} to ${i.max_range_pips || "any"} pips wide` : "";
    const dir = i.sides === "buy" ? ", buys only" : i.sides === "sell" ? ", sells only" : "";
    return `Range ${fTime(i.range_start)} to ${fTime(i.range_end)} ${tz}${range}. ${fade ? "Fake-out" : "Breakout"} on a ${i.tf}-minute close before ${fTime(i.entry_end)}${dir}. ` +
      `${fade ? "Stop past the fake-out" : `Stop at the ${i.stop_mode === "opposite" ? "other side" : "middle"}`}, target ${i.rr}R, out by ${fTime(i.exit_at)}.`;
  }

  /* opt: { shared, animate, onTrade(trade), compare: [{pair, res|null|{error}}], onCompare(pair), onSave(btn) } */
  function render(host, res, opt = {}) {
    const n = res.net, g = res.gross, v = res.verdict;
    const costR = Math.abs(g.total_r - n.total_r);
    const swing = res.trades.some((x) => x.nights != null);
    let k = 0; const rise = () => (opt.animate ? ` rise" style="animation-delay:${(k++) * 60}ms` : "");
    host.innerHTML = `
      <div class="res-head">
        <div>
          <h2 class="res-title">${esc(opt.title || title(res))}</h2>
          <p class="res-idea">${esc(rulesText(res))} <span class="num">${fDate(res.date_from)}</span> to <span class="num">${fDate(res.date_to)}</span>, ${res.cost_pips} pip cost a trade${swing ? " plus swap" : ""}.</p>
        </div>
        <div class="res-actions">
          ${opt.shared ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-act="save">${ICON.save}Save and share</button>`}
          <button type="button" class="btn btn-ghost btn-sm" data-act="csv">${ICON.down}Trades CSV</button>
        </div>
      </div>
      ${opt.note ? `<p class="shared-note">${esc(opt.note)}</p>` : ""}

      <section class="verdict ${v.level}${rise()}" aria-label="Verdict">
        <div>
          <span class="v-tag">${TAG[v.level]}</span>
          <h3 class="v-head">${esc(v.headline)}</h3>
          <p class="v-body">${esc(v.body)}</p>
          <div class="v-figs">
            <div class="v-fig"><b data-count="${n.avg_r}" data-fmt="r">${fR(n.avg_r)}</b><span>a trade after costs</span></div>
            <div class="v-fig"><b data-count="${n.dollars}" data-fmt="usd">${fUsd(n.dollars)}</b><span>total at $${fInt(res.risk_usd)} a trade</span></div>
          </div>
        </div>
        <ul class="checks" aria-label="Pass mark">${v.checks.map((c) => `<li class="${c.ok ? "ok" : "no"}"><span class="mk">${c.ok ? ICON.ok : ICON.no}</span>
          <span>${esc(c.label)}</span><span class="cv">${esc(c.value)}</span></li>`).join("")}</ul>
      </section>

      ${opt.compare ? `<div class="compare${rise()}" aria-label="Same rules on other markets"><span class="compare-lab">Same rules on</span>
        ${opt.compare.map((m) => `<button type="button" class="mkt" data-pair="${m.pair}"><span class="m-dot"></span><span class="m-pair">${pairName(m.pair)}</span><span class="m-val">Testing…</span></button>`).join("")}</div>` : ""}

      <section class="kpis${rise()}" aria-label="Key figures">
        <div class="kpi"><div class="k-l">Trades</div><div class="k-v">${fInt(n.trades)}</div><div class="k-s"><b>${res.trades_per_week.toFixed(1)}</b> a week</div></div>
        <div class="kpi"><div class="k-l">Win rate</div><div class="k-v">${fPct(n.win_rate)}</div><div class="k-s">before costs <b>${fPct(g.win_rate)}</b></div></div>
        <div class="kpi"><div class="k-l">Before costs</div><div class="k-v">${fR(g.avg_r)}</div><div class="k-s">a trade, <b>${fUsd(g.dollars)}</b> total</div></div>
        <div class="kpi"><div class="k-l">Worst drop</div><div class="k-v">${n.max_dd_r.toFixed(1)}R</div><div class="k-s"><b>${fUsd(-n.max_dd_usd)}</b> from a high</div></div>
        <div class="kpi"><div class="k-l">Losses in a row</div><div class="k-v">${fInt(n.worst_losing_streak)}</div><div class="k-s">profit factor <b>${n.profit_factor == null ? DASH : n.profit_factor.toFixed(2)}</b></div></div>
      </section>

      <section class="card" aria-labelledby="eq-h">
        <div class="card-head">
          <div><h3 id="eq-h">Account, trade by trade</h3>
            <p>The gap between the lines is what the spread${swing ? " and swap" : ""} cost: <b>${costR.toFixed(1)}R</b>, or <b>${fUsd(costR * res.risk_usd).replace("+", "")}</b>.</p></div>
          <div class="legend"><span><i style="border-color:var(--ink)"></i>After costs</span><span><i class="dash" style="border-color:#6b6b73"></i>Before costs</span><span><i class="box" style="background:#1f1f25"></i>Second half</span></div>
        </div>
        <div class="chart" data-eq></div>
      </section>

      <section class="card" aria-labelledby="tr-h">
        <div class="card-head">
          <div><h3 id="tr-h">Every trade</h3><p>${opt.onTrade ? "Click a trade to see it on the chart. " : ""}Times are ${res.params.tz === "ny" || /New York/.test(res.strategy_name) ? "New York" : "London"} time.</p></div>
          <div class="filters" role="group" aria-label="Filter trades">
            <div class="quick" data-filter="outcome">${[["all", "All"], ["win", "Winners"], ["loss", "Losers"]].map(([kk, l], i) => `<button type="button" data-v="${kk}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>
            <div class="quick" data-filter="side">${[["all", "Both"], ["buy", "Buys"], ["sell", "Sells"]].map(([kk, l], i) => `<button type="button" data-v="${kk}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>
          </div>
        </div>
        <div data-trades></div>
      </section>

      <div class="grid2">
        <section class="card" aria-labelledby="dc-h">
          <div class="card-head"><div><h3 id="dc-h">First half against second half</h3><p>Split on <b>${fDate(res.split_date)}</b>. A real edge shows up in both.</p></div></div>
          ${halvesTable(res)}
          <p class="half-note">${halvesSentence(res.dev, res.check)}</p>
        </section>
        <section class="card" aria-labelledby="yr-h">
          <div class="card-head"><div><h3 id="yr-h">Year by year</h3><p>${yearsSentence(res)}</p></div></div>
          ${yearTable(res)}
        </section>
      </div>

      <div class="grid2">
        <section class="card" aria-labelledby="ex-h">
          <div class="card-head"><div><h3 id="ex-h">How the trades ended</h3><p>Targets, stops and time-outs, then buys against sells.</p></div></div>
          ${exitTable(res)}
        </section>
        <section class="card" aria-labelledby="wd-h">
          <div class="card-head"><div><h3 id="wd-h">By weekday</h3><p>After costs, by the day the setup formed.</p></div></div>
          ${weekdayTable(res)}
        </section>
      </div>`;

    const eqHost = $("[data-eq]", host);
    const drawEq = (animate) => Charts.equity(eqHost, res.curve, {
      from: res.date_from, to: res.date_to, split: res.split_date, risk: res.risk_usd, animate,
      label: `After costs the account ends at ${fR(n.total_r, 1)}; before costs at ${fR(g.total_r, 1)}.`,
    });
    drawEq(!!opt.animate);
    if (host._ro) host._ro.disconnect();
    let lastW = eqHost.clientWidth;
    host._ro = new ResizeObserver(() => { const w = eqHost.clientWidth; if (w && Math.abs(w - lastW) > 4) { lastW = w; drawEq(false); } });
    host._ro.observe(eqHost);
    if (opt.animate) countUp(host);

    const view = { outcome: "all", side: "all", sort: "date", dir: 1, limit: 50 };
    const tbox = $("[data-trades]", host);
    renderTrades(tbox, res, view, opt);
    $$("[data-filter] button", host).forEach((b) => b.addEventListener("click", () => {
      view[b.parentElement.dataset.filter] = b.dataset.v; view.limit = 50;
      $$("button", b.parentElement).forEach((x) => x.setAttribute("aria-pressed", x === b));
      renderTrades(tbox, res, view, opt);
    }));
    $("[data-act=csv]", host).addEventListener("click", () => downloadCsv(res));
    const sb = $("[data-act=save]", host);
    if (sb && opt.onSave) sb.addEventListener("click", () => opt.onSave(sb));
    $$(".mkt", host).forEach((b) => b.addEventListener("click", () => opt.onCompare && opt.onCompare(b.dataset.pair)));
    if (opt.compare) paintCompare(host, res.pair, opt.compare);
  }

  function paintCompare(host, current, list) {
    $$(".mkt", host).forEach((b) => {
      const m = list.find((x) => x.pair === b.dataset.pair), r = m && m.res;
      const dot = $(".m-dot", b), val = $(".m-val", b);
      b.setAttribute("aria-current", b.dataset.pair === current);
      if (!r) { dot.className = "m-dot"; val.textContent = "Testing…"; return; }
      if (r.error) { dot.className = "m-dot"; val.textContent = "Couldn't test"; return; }
      dot.className = "m-dot " + r.verdict.level;
      val.textContent = `${fR(r.net.avg_r)} a trade · ${fUsd(r.net.dollars)}`;
    });
  }

  function countUp(host) {
    if (reduced()) return;
    $$("[data-count]", host).forEach((elm) => {
      const end = +elm.dataset.count, fmt = elm.dataset.fmt === "usd" ? fUsd : (x) => fR(x);
      const t0 = performance.now(), dur = 900;
      const step = (t) => {
        const p = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - p, 4);
        elm.textContent = fmt(end * e);
        if (p < 1) requestAnimationFrame(step); else elm.textContent = fmt(end);
      };
      requestAnimationFrame(step);
    });
  }

  function halvesSentence(d, c) {
    if (!d.trades || !c.trades) return "One half has no trades, so the split can't be judged.";
    if (d.avg_r > 0 && c.avg_r > 0) return "Both halves made money after costs. That's what a lasting edge looks like.";
    if (d.avg_r > 0) return "Only the first half made money. Treat these rules as fitted to the past.";
    if (c.avg_r > 0) return "Only the recent half made money. That can be a lucky stretch rather than an edge; check the years.";
    return "Neither half made money after costs.";
  }
  function yearsSentence(res) {
    const ys = res.by_year;
    if (!ys.length) return "No trades in this period.";
    return `Made money in <b>${ys.filter((y) => y.total_r > 0).length} of ${ys.length}</b> years, after costs.`;
  }
  function halvesTable(res) {
    const d = res.dev, c = res.check, dg = res.dev_gross, cg = res.check_gross;
    const pf = (x) => (x.profit_factor == null ? DASH : x.profit_factor.toFixed(2));
    const rows = [["Trades", fInt(d.trades), fInt(c.trades)], ["Average after costs", fR(d.avg_r), fR(c.avg_r)], ["Average before costs", fR(dg.avg_r), fR(cg.avg_r)],
      ["Win rate", fPct(d.win_rate), fPct(c.win_rate)], ["Total", fUsd(d.dollars), fUsd(c.dollars)], ["Worst drop", d.max_dd_r.toFixed(1) + "R", c.max_dd_r.toFixed(1) + "R"],
      ["Profit factor", pf(d), pf(c)]];
    return `<table class="cmp"><thead><tr><th></th><th class="r">First half</th><th class="r">Second half</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td>${r[0]}</td><td class="r">${r[1]}</td><td class="r">${r[2]}</td></tr>`).join("")}</tbody></table>`;
  }
  const bar2 = (v, max) => `<div class="bar2" aria-hidden="true">${v ? `<i class="${v > 0 ? "p" : "n"}" style="width:${Math.min(50, (Math.abs(v) / max) * 50).toFixed(2)}%"></i>` : ""}</div>`;
  function yearTable(res) {
    const ys = res.by_year;
    if (!ys.length) return `<div class="state">No trades in this period.</div>`;
    const max = Math.max(...ys.map((y) => Math.abs(y.total_r)), 0.1);
    return `<table><thead><tr><th>Year</th><th class="r">Trades</th><th class="r hide-sm">Average</th><th style="width:32%"><span class="sr-only">Bar</span></th><th class="r">Total</th></tr></thead>
      <tbody>${ys.map((y) => `<tr><td>${y.year}</td><td class="r">${fInt(y.trades)}</td><td class="r hide-sm">${fR(y.avg_r)}</td><td>${bar2(y.total_r, max)}</td><td class="r">${fUsd(y.dollars)}</td></tr>`).join("")}</tbody></table>`;
  }
  function exitTable(res) {
    const n = res.net.trades || 1;
    const names = { target: "Hit the target", stop: "Stopped out", time: "Closed on time", trail: "Trailing exit" };
    const cls = { target: "t", stop: "s" };
    const ex = Object.entries(res.exits).sort((a, b) => b[1] - a[1]);
    const side = (kk, l) => { const s = res.sides[kk]; return `<tr><td><span class="side ${kk}">${l}</span></td><td class="r">${fInt(s.trades)}</td><td class="r">${fPct(s.win_rate)}</td><td class="r">${fR(s.avg_r)}</td><td class="r hide-sm">${fUsd(s.dollars)}</td></tr>`; };
    return `<table><thead><tr><th>Exit</th><th class="r">Trades</th><th class="r">Share</th></tr></thead>
      <tbody>${ex.length ? ex.map(([kk, c]) => `<tr><td style="width:62%"><span class="sharebar"><b class="${cls[kk] || ""}" style="width:${(c / n * 100).toFixed(1)}%"></b><span>${names[kk] || kk}</span></span></td>
        <td class="r">${fInt(c)}</td><td class="r m">${Math.round(c / n * 100)}%</td></tr>`).join("") : `<tr><td class="m" colspan="3">No trades.</td></tr>`}</tbody></table>
      <table style="margin-top:22px"><thead><tr><th>Side</th><th class="r">Trades</th><th class="r">Win rate</th><th class="r">Average</th><th class="r hide-sm">Total</th></tr></thead>
      <tbody>${side("buy", "Buys")}${side("sell", "Sells")}</tbody></table>`;
  }
  function weekdayTable(res) {
    const max = Math.max(...res.weekdays.map((w) => Math.abs(w.total_r)), 0.1);
    return `<table><thead><tr><th>Day</th><th class="r">Trades</th><th class="r">Average</th><th style="width:36%"></th><th class="r">Total</th></tr></thead>
      <tbody>${res.weekdays.map((w) => `<tr><td>${w.day}</td><td class="r">${fInt(w.trades)}</td><td class="r">${w.trades ? fR(w.avg_r) : DASH}</td><td>${bar2(w.total_r, max)}</td><td class="r">${w.trades ? fR(w.total_r, 1) : DASH}</td></tr>`).join("")}</tbody></table>`;
  }

  function renderTrades(box, res, view, opt) {
    let t = res.trades.map((x, i) => ({ ...x, _i: i }));
    if (view.outcome === "win") t = t.filter((x) => x.net_r > 0);
    if (view.outcome === "loss") t = t.filter((x) => x.net_r <= 0);
    if (view.side !== "all") t = t.filter((x) => x.side === view.side);
    const kk = view.sort, d = view.dir;
    t.sort((a, b) => (a[kk] < b[kk] ? -d : a[kk] > b[kk] ? d : 0) || (a.date < b.date ? -1 : 1));
    const rows = t.slice(0, view.limit), dp = priceDp(res.pair);
    const swing = res.trades.some((x) => x.nights != null);
    const sb = (key, l) => `<button type="button" data-sort="${key}"${view.sort === key ? ` aria-sort="${view.dir > 0 ? "ascending" : "descending"}"` : ""}>${l}</button>`;
    const wd = (s) => ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][(new Date(s + "T00:00:00Z").getUTCDay() + 6) % 7];
    box.innerHTML = !t.length ? `<div class="state">No trades match these filters.</div>` : `
      <div class="trades-wrap"><table class="trades${opt.onTrade ? " clickable" : ""}"><thead><tr><th>${sb("date", "Date")}</th><th>Side</th><th>In</th><th class="r">Entry</th>
        <th class="r hide-sm">Stop</th><th class="r hide-sm">Target</th><th class="r">${sb("risk_pips", "Risk")}</th><th>Exit</th><th class="hide-sm">Out</th>
        ${swing ? `<th class="r hide-sm">Nights</th>` : ""}<th class="r hide-sm">${sb("gross_r", "Before costs")}</th><th class="r">${sb("net_r", "After costs")}</th><th class="r">Dollars</th></tr></thead>
        <tbody>${rows.map((x) => `<tr data-i="${x._i}"${opt.onTrade ? ' tabindex="0"' : ""}><td>${x.date} <span class="m">${wd(x.date)}</span></td><td><span class="side ${x.side}">${x.side === "buy" ? "Buy" : "Sell"}</span></td>
          <td>${esc(x.entry_time)}</td><td class="r">${x.entry.toFixed(dp)}</td><td class="r hide-sm">${x.stop.toFixed(dp)}</td>
          <td class="r hide-sm">${x.tp == null ? DASH : x.tp.toFixed(dp)}</td><td class="r">${x.risk_pips.toFixed(1)} pips</td>
          <td><span class="pill ${esc(x.exit)}">${{ target: "Target", stop: "Stop", time: "Time", trail: "Trail" }[x.exit] || esc(x.exit)}</span></td>
          <td class="hide-sm">${esc(x.exit_time)}</td>${swing ? `<td class="r hide-sm">${x.nights ?? 0}</td>` : ""}
          <td class="r hide-sm m">${fR(x.gross_r)}</td><td class="r">${fR(x.net_r)}</td><td class="r">${fUsd(x.net_r * res.risk_usd)}</td></tr>`).join("")}</tbody></table></div>
      <div class="table-foot"><span>Showing ${fInt(rows.length)} of ${fInt(t.length)} trades</span>
        ${t.length > rows.length ? `<button type="button" class="link" data-more>Show ${Math.min(100, t.length - rows.length)} more</button>` : ""}</div>`;
    $$("[data-sort]", box).forEach((b) => b.addEventListener("click", () => {
      const key = b.dataset.sort;
      view.dir = view.sort === key ? -view.dir : key === "date" ? 1 : -1;
      view.sort = key; renderTrades(box, res, view, opt);
    }));
    $("[data-more]", box)?.addEventListener("click", () => { view.limit += 100; renderTrades(box, res, view, opt); });
    if (opt.onTrade) $$("tbody tr", box).forEach((tr) => {
      const go = () => { $$("tbody tr", box).forEach((x) => x.removeAttribute("aria-selected")); tr.setAttribute("aria-selected", "true"); opt.onTrade(+tr.dataset.i); };
      tr.addEventListener("click", go);
      tr.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    });
  }

  function downloadCsv(res) {
    const cols = ["date", "side", "entry_time", "entry", "stop", "tp", "risk_pips", "exit", "exit_time", "nights", "gross_r", "net_r"];
    const lines = [cols.join(",") + ",dollars"].concat(res.trades.map((t) =>
      cols.map((c) => (t[c] == null ? "" : String(t[c]).includes(",") ? `"${t[c]}"` : t[c])).join(",") + "," + Math.round(t.net_r * res.risk_usd * 100) / 100));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" }));
    a.download = `${res.strategy}_${res.pair}_${res.date_from}_${res.date_to}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  let toastTimer;
  function toast(html) {
    let t = $(".toast");
    if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.innerHTML = html;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.remove(), 8000);
  }

  window.Results = { render, paintCompare, title, toast, esc, fR, fUsd, fInt, fPct, fDate, fTime, pairName, priceDp, TAG };
})();
