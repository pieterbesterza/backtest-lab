/* Backtest Lab drawings: the equity chart, the live day sketch for the idea builder, and the strategy art.
   All hand-made SVG, no library. Colours come from the CSS tokens. */
(function () {
  "use strict";
  const NS = "http://www.w3.org/2000/svg";
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };
  const txt = (parent, x, y, s, attrs = {}) => { const t = el("text", { x, y, ...attrs }, parent); t.textContent = s; return t; };
  const LIME = "#f4f4f5", PINK = "#f23645", INK = "#ffffff", MUTED = "#8b8b93", INK2 = "#c9c9ce";
  const MINUS = "−";
  const hhmm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

  function niceTicks(min, max, count) {
    if (min === max) { min -= 1; max += 1; }
    const step0 = (max - min) / Math.max(1, count);
    const mag = Math.pow(10, Math.floor(Math.log10(step0)));
    const e = step0 / mag;
    const step = (e >= 7.5 ? 10 : e >= 3.5 ? 5 : e >= 1.5 ? 2 : 1) * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
    return { lo, hi, ticks, step };
  }
  const toT = (d) => Date.parse(d + "T12:00:00Z");
  const fR = (v, dp) => (v > 0 ? "+" : v < 0 ? MINUS : "") + Math.abs(v).toFixed(dp ?? (Math.abs(v) >= 100 ? 0 : 1)) + "R";
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function animateDraw(path, animate) {
    if (!animate || reduced()) return;
    const len = path.getTotalLength();
    path.style.setProperty("--len", Math.ceil(len));
    path.classList.add("draw");
  }

  // ------------------------------------------------------------------ equity
  function equity(host, rows, opts) {
    host.innerHTML = "";
    const W = Math.max(280, host.clientWidth);
    const small = W < 560;
    const H1 = small ? 210 : 300, GAP = 30, H2 = small ? 60 : 84;
    const M = { l: small ? 46 : 56, r: small ? 10 : 86, t: 24, b: 24 };
    const H = M.t + H1 + GAP + H2 + M.b;
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": opts.label || "Equity curve" }, host);
    if (!rows.length) return;
    const t0 = toT(opts.from), t1 = toT(opts.to);
    const xs = rows.map((r) => toT(r[0]));
    const x = (t) => M.l + ((t - t0) / Math.max(1, t1 - t0)) * (W - M.l - M.r);
    const vals = rows.flatMap((r) => [r[1], r[2]]).concat([0]);
    const yT = niceTicks(Math.min(...vals), Math.max(...vals), small ? 4 : 5);
    const y = (v) => M.t + (1 - (v - yT.lo) / (yT.hi - yT.lo)) * H1;
    const dT = niceTicks(Math.min(-1, ...rows.map((r) => r[3])), 0, 2);
    const yd = (v) => M.t + H1 + GAP + (v / dT.lo) * H2;

    if (opts.split) {
      const xs0 = x(toT(opts.split));
      el("rect", { x: xs0, y: M.t, width: Math.max(0, W - M.r - xs0), height: H1 + GAP + H2, fill: "#18181d" }, svg);
      txt(svg, M.l + 2, M.t - 9, "First half", { "font-weight": 600 });
      txt(svg, xs0 + 8, M.t - 9, "Second half", { "font-weight": 600 });
    }
    const g = el("g", { class: "grid" }, svg);
    yT.ticks.forEach((v) => {
      el("line", { x1: M.l, x2: W - M.r, y1: y(v), y2: y(v), class: v === 0 ? "zero" : "" }, g);
      txt(svg, M.l - 10, y(v) + 4, fR(v, yT.step < 1 ? 1 : 0), { "text-anchor": "end" });
    });
    el("line", { x1: M.l, x2: W - M.r, y1: yd(0), y2: yd(0), class: "zero" }, g);
    el("line", { x1: M.l, x2: W - M.r, y1: yd(dT.lo), y2: yd(dT.lo) }, g);
    txt(svg, M.l - 10, yd(dT.lo) + 4, fR(dT.lo, 0), { "text-anchor": "end" });
    txt(svg, M.l - 10, yd(0) + 4, "0R", { "text-anchor": "end" });
    txt(svg, M.l + 2, yd(0) - 8, "Drawdown", { "font-weight": 600 });

    const y0 = new Date(t0).getUTCFullYear(), y1 = new Date(t1).getUTCFullYear();
    const every = Math.ceil((y1 - y0 + 1) / (small ? 4 : 12));
    for (let yr = y0; yr <= y1; yr++) {
      const tt = Date.UTC(yr, 0, 1);
      if (tt < t0 || (yr - y0) % every) continue;
      el("line", { x1: x(tt), x2: x(tt), y1: M.t + H1, y2: M.t + H1 + 5, stroke: "#3e3e47" }, svg);
      txt(svg, x(tt), H - 4, yr, { "text-anchor": "middle" });
    }

    const path = (idx, scale) => "M" + x(t0).toFixed(1) + "," + scale(0).toFixed(1) +
      rows.map((r, i) => "L" + x(xs[i]).toFixed(1) + "," + scale(r[idx]).toFixed(1)).join("");
    const dd = path(3, yd);
    el("path", { d: dd + `L${x(xs[xs.length - 1]).toFixed(1)},${yd(0)}Z`, fill: "rgba(242,54,69,.28)" }, svg);
    el("path", { d: dd, fill: "none", stroke: PINK, "stroke-width": 1.4, "stroke-linejoin": "round" }, svg);
    const pg = el("path", { d: path(2, y), fill: "none", stroke: "#6b6b73", "stroke-width": 1.6, "stroke-dasharray": "5 4", "stroke-linejoin": "round" }, svg);
    const pn = el("path", { d: path(1, y), fill: "none", stroke: LIME, "stroke-width": 2.6, "stroke-linejoin": "round" }, svg);
    animateDraw(pn, opts.animate);

    const last = rows[rows.length - 1];
    if (!small) {
      let yn = y(last[1]), yg = y(last[2]);
      if (Math.abs(yn - yg) < 30) { const mid = (yn + yg) / 2, s = yn >= yg ? 1 : -1; yn = mid + 15 * s; yg = mid - 15 * s; }
      txt(svg, W - M.r + 10, yn, fR(last[1]), { fill: LIME, "font-weight": 800, "font-size": 14 });
      txt(svg, W - M.r + 10, yn + 14, "after costs");
      txt(svg, W - M.r + 10, yg, fR(last[2]), { fill: INK2, "font-weight": 700, "font-size": 13 });
      txt(svg, W - M.r + 10, yg + 14, "before costs");
    }
    void pg;

    const hl = el("line", { class: "hover-line", y1: M.t, y2: M.t + H1 + GAP + H2, visibility: "hidden" }, svg);
    const dN = el("circle", { r: 5, fill: LIME, stroke: "#131316", "stroke-width": 2, visibility: "hidden" }, svg);
    const dG = el("circle", { r: 4, fill: INK2, stroke: "#131316", "stroke-width": 2, visibility: "hidden" }, svg);
    const hit = el("rect", { x: M.l, y: M.t, width: W - M.l - M.r, height: H1 + GAP + H2, fill: "transparent" }, svg);
    const tip = document.getElementById("tooltip");
    const show = (evt) => {
      const bb = svg.getBoundingClientRect();
      const px = (evt.clientX - bb.left) * (W / bb.width);
      const tt = t0 + ((px - M.l) / (W - M.l - M.r)) * (t1 - t0);
      let lo = 0, hi = xs.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (xs[m] <= tt) lo = m; else hi = m - 1; }
      const r = rows[lo], xx = x(xs[lo]);
      [hl, dN, dG].forEach((n) => n.setAttribute("visibility", "visible"));
      hl.setAttribute("x1", xx); hl.setAttribute("x2", xx);
      dN.setAttribute("cx", xx); dN.setAttribute("cy", y(r[1]));
      dG.setAttribute("cx", xx); dG.setAttribute("cy", y(r[2]));
      const usd = (v) => (v < 0 ? MINUS + "$" : "+$") + Math.abs(Math.round(v * opts.risk)).toLocaleString("en-US");
      tip.innerHTML = `<div class="t-date">${r[0]} · trade ${lo + 1}</div>
        <div class="t-row"><span>After costs</span><b>${fR(r[1])} · ${usd(r[1])}</b></div>
        <div class="t-row"><span>Before costs</span><b>${fR(r[2])}</b></div>
        <div class="t-row"><span>Drawdown</span><b>${fR(r[3])}</b></div>`;
      tip.hidden = false;
      const tw = tip.offsetWidth;
      tip.style.left = (evt.clientX + 16 + tw > window.innerWidth ? evt.clientX - tw - 16 : evt.clientX + 16) + "px";
      tip.style.top = (evt.clientY - 20) + "px";
    };
    const hide = () => { [hl, dN, dG].forEach((n) => n.setAttribute("visibility", "hidden")); tip.hidden = true; };
    hit.addEventListener("pointermove", show);
    hit.addEventListener("pointerdown", show);
    hit.addEventListener("pointerleave", hide);
  }

  // ------------------------------------------------------------------ day sketch (the idea builder's live drawing)
  function daySketch(svg, idea) {
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    const W = 420, H = 300, L = 14, R = 14, T = 26, B = 40;
    const rs = idea.range_start, re = idea.range_end, we = idea.entry_end, ex = idea.exit_at;
    const ok = re > rs && we > re && ex > we;
    const a = Math.max(0, rs - 60), z = Math.min(1440, Math.max(ex, we, re) + 60);
    const X = (m) => L + ((m - a) / Math.max(1, z - a)) * (W - L - R);
    const fade = idea.mode === "fade";
    const down = fade ? idea.sides === "buy" : idea.sides === "sell";
    const rr = Math.max(0.25, Math.min(10, +idea.rr || 1.5));
    // price in range units: low 0, high 1
    let entry, stop, target, ext = null;
    if (!fade) {
      entry = 1.08; stop = idea.stop_mode === "opposite" ? 0 : 0.5;
    } else {
      ext = 1.28; entry = 0.86; stop = ext + 0.06;
    }
    let risk = Math.abs(entry - stop);
    target = fade ? entry - rr * risk : entry + rr * risk;
    const flip = (v) => (down ? 1 - v : v);
    const top = 2.35, bot = -0.75;
    const yRaw = (v) => T + (1 - (v - bot) / (top - bot)) * (H - T - B);
    const Y = (v) => yRaw(Math.max(bot, Math.min(top, flip(v))));

    // grid hours
    for (let m = Math.ceil(a / 120) * 120; m <= z; m += 120) {
      el("line", { x1: X(m), x2: X(m), y1: T, y2: H - B, stroke: "#1d1d22" }, svg);
      txt(svg, X(m), H - B + 18, hhmm(m), { "text-anchor": "middle" });
    }
    if (!ok) {
      txt(svg, W / 2, H / 2, "Times need to run in order:", { "text-anchor": "middle", fill: "#ff5c66", "font-size": 14, "font-weight": 700 });
      txt(svg, W / 2, H / 2 + 20, "range, then last entry, then close", { "text-anchor": "middle", fill: "#ff5c66", "font-size": 13 });
      return;
    }
    // entry window and range box
    el("rect", { x: X(re), y: T, width: X(we) - X(re), height: H - T - B, fill: "rgba(212,255,58,.06)" }, svg);
    txt(svg, X(re) + 6, T + 12, "entries", { fill: LIME, "font-weight": 700 });
    el("rect", { x: X(rs), y: Math.min(Y(0), Y(1)), width: X(re) - X(rs), height: Math.abs(Y(1) - Y(0)), fill: "rgba(255,255,255,.06)",
      stroke: INK2, "stroke-width": 1.2, "stroke-dasharray": "4 3", rx: 4 }, svg);
    txt(svg, X(rs) + 6, Math.min(Y(0), Y(1)) - 7, "range", { fill: INK, "font-weight": 700 });
    el("line", { x1: X(ex), x2: X(ex), y1: T, y2: H - B, stroke: MUTED, "stroke-width": 1.2, "stroke-dasharray": "2 3" }, svg);
    txt(svg, X(ex) + 4, H - B - 6, "out", { fill: INK2, "font-weight": 700 });

    // a drawn price path (a sketch, not data)
    const pts = [];
    const span = re - rs;
    for (let i = 0; i <= 24; i++) {
      const m = rs + (span * i) / 24;
      const v = 0.5 + 0.38 * Math.sin(i * 1.7) * Math.cos(i * 0.55) + (i === 6 ? 0.12 : 0) - (i === 15 ? 0.1 : 0);
      pts.push([m, Math.max(0.04, Math.min(0.96, v))]);
    }
    const tEntry = re + (we - re) * 0.35;
    let tail;
    if (!fade) {
      tail = [[re + (tEntry - re) * 0.5, 0.8], [tEntry, entry], [tEntry + (ex - tEntry) * 0.3, entry + risk * Math.min(rr, 1.6) * 0.55],
        [tEntry + (ex - tEntry) * 0.55, entry + risk * Math.min(rr, 1.6) * 0.4], [tEntry + (ex - tEntry) * 0.8, entry + risk * Math.min(rr, 1.6) * 0.75]];
    } else {
      const tPoke = re + (tEntry - re) * 0.55;
      tail = [[re + (tEntry - re) * 0.25, 0.95], [tPoke, ext], [tEntry, entry], [tEntry + (ex - tEntry) * 0.35, entry - risk * Math.min(rr, 1.6) * 0.5],
        [tEntry + (ex - tEntry) * 0.6, entry - risk * Math.min(rr, 1.6) * 0.3], [tEntry + (ex - tEntry) * 0.85, entry - risk * Math.min(rr, 1.6) * 0.7]];
    }
    const all = pts.concat(tail);
    const d = all.map((p, i) => (i ? "L" : "M") + X(p[0]).toFixed(1) + "," + Y(p[1]).toFixed(1)).join("");
    const path = el("path", { d, fill: "none", stroke: INK, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    void path;

    // stop and target lines from the entry onwards
    const xE = X(tEntry);
    const line = (v, color, label, dash) => {
      const clipped = v > top || v < bot;
      el("line", { x1: xE, x2: X(ex), y1: Y(v), y2: Y(v), stroke: color, "stroke-width": 2, "stroke-dasharray": dash || "" }, svg);
      txt(svg, X(ex) - 6, Y(v) + (flip(v) > flip(entry) ? -7 : 15), label + (clipped ? " (off the sketch)" : ""), { fill: color, "font-weight": 700, "text-anchor": "end" });
    };
    line(stop, PINK, "stop", "6 4");
    line(target, LIME, `target ${rr}R`, "6 4");
    el("circle", { cx: xE, cy: Y(entry), r: 6, fill: LIME, stroke: "#0e0e11", "stroke-width": 3 }, svg);
    const goingUp = fade ? down : !down;
    txt(svg, xE + 10, Y(entry) + (goingUp ? 18 : -10), goingUp ? "buy" : "sell", { fill: LIME, "font-weight": 800, "font-size": 13 });
  }

  // ------------------------------------------------------------------ strategy art (one drawing per popular strategy)
  function candle(svg, x, o, c, h, l, w, col) {
    const top = Math.min(o, c), bh = Math.max(2, Math.abs(o - c));
    el("line", { x1: x, x2: x, y1: h, y2: l, stroke: col, "stroke-width": 1.5 }, svg);
    el("rect", { x: x - w / 2, y: top, width: w, height: bh, fill: col, rx: 1 }, svg);
  }
  function art(id) {
    const svg = el("svg", { viewBox: "0 0 230 120", "aria-hidden": "true" });
    const box = (x, y, w, h) => el("rect", { x, y, width: w, height: h, fill: "rgba(255,255,255,.06)", stroke: INK2, "stroke-dasharray": "3 3", rx: 3 }, svg);
    const arrow = (x1, y1, x2, y2, col) => {
      el("path", { d: `M${x1},${y1}L${x2},${y2}`, stroke: col, "stroke-width": 3, fill: "none", "stroke-linecap": "round" }, svg);
      const ang = Math.atan2(y2 - y1, x2 - x1), s = 9;
      el("path", { d: `M${x2},${y2}L${x2 - s * Math.cos(ang - .5)},${y2 - s * Math.sin(ang - .5)}L${x2 - s * Math.cos(ang + .5)},${y2 - s * Math.sin(ang + .5)}Z`, fill: col }, svg);
    };
    const wiggle = (x0, x1, yc, amp, n) => {
      let d = "";
      for (let i = 0; i <= n; i++) { const xx = x0 + (x1 - x0) * i / n; d += (i ? "L" : "M") + xx.toFixed(1) + "," + (yc + amp * Math.sin(i * 1.9) * Math.cos(i * .7)).toFixed(1); }
      return el("path", { d, stroke: INK, "stroke-width": 1.8, fill: "none", "stroke-linejoin": "round" }, svg);
    };
    if (id === "asian-breakout") {
      box(16, 50, 110, 34); wiggle(18, 124, 67, 13, 16);
      arrow(126, 62, 196, 22, LIME);
    } else if (id === "ny-open") {
      wiggle(14, 96, 72, 12, 12); box(98, 56, 36, 28); wiggle(99, 133, 70, 9, 6);
      arrow(134, 60, 200, 24, LIME);
    } else if (id === "asian-fade") {
      box(16, 50, 104, 36); wiggle(18, 118, 68, 13, 14);
      el("path", { d: "M120,56 L138,34 L152,46 L160,64", stroke: INK, "stroke-width": 1.8, fill: "none" }, svg);
      arrow(160, 64, 206, 100, PINK);
    } else if (id === "monday-range") {
      const days = [[30, 60, 48, 40, 74], [62, 54, 62, 46, 70], [94, 62, 50, 44, 68], [126, 50, 36, 30, 56]];
      box(18, 40, 26, 34);
      days.forEach(([x, o, c, h, l], i) => candle(svg, x, o, c, h, l, 12, i === 0 ? INK : INK2));
      el("line", { x1: 44, x2: 210, y1: 40, y2: 40, stroke: LIME, "stroke-dasharray": "4 3" }, svg);
      arrow(140, 34, 200, 12, LIME);
    } else if (id === "inside-day") {
      candle(svg, 44, 36, 88, 20, 104, 20, INK2); candle(svg, 84, 76, 50, 42, 84, 16, INK);
      el("line", { x1: 92, x2: 214, y1: 42, y2: 42, stroke: LIME, "stroke-dasharray": "4 3" }, svg);
      el("line", { x1: 92, x2: 214, y1: 84, y2: 84, stroke: PINK, "stroke-dasharray": "4 3" }, svg);
      arrow(126, 52, 196, 14, LIME);
    }
    return svg;
  }

  window.Charts = { equity, daySketch, art, niceTicks };
})();
