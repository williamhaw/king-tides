// The timeline in the dock: one chart, three time scales, one shared cursor.
/* global d3 */
import { DAY } from "./tide.js";

const M = { l: 40, r: 14, t: 16, b: 20 };

export class Timeline {
  constructor(svgEl, tipEl, ctx) {
    this.el = svgEl;
    this.svg = d3.select(svgEl);
    this.tip = tipEl;
    this.ctx = ctx;
    this.drag = false;
    svgEl.addEventListener("pointerdown", (e) => { this.drag = true; svgEl.setPointerCapture(e.pointerId); this._pick(e); });
    svgEl.addEventListener("pointermove", (e) => { if (this.drag) this._pick(e); this._hover(e); });
    svgEl.addEventListener("pointerup", () => { this.drag = false; });
    svgEl.addEventListener("pointerleave", () => { this.tip.hidden = true; this.hoverLine?.attr("opacity", 0); });
    new ResizeObserver(() => this.draw()).observe(svgEl);
  }

  draw() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.w = w; this.h = h;
    this.svg.attr("viewBox", `0 0 ${w} ${h}`).selectAll("*").remove();
    this.g = this.svg.append("g");
    this.scale = this.ctx.S.scale;
    this[`_${this.scale}`]();
    this.hoverLine = this.svg.append("line").attr("class", "hover").attr("y1", M.t).attr("y2", h - M.b).attr("opacity", 0);
    this.cur = this.svg.append("g");
    this.cur.append("line").attr("class", "cursor").attr("y1", M.t - 4).attr("y2", h - M.b);
    this.cur.append("circle").attr("class", "cursor-dot").attr("r", 4.5);
    this.cursor();
  }

  // ---- shared pieces ------------------------------------------------------
  _yAxis(y, unit) {
    const g = this.g.append("g").attr("class", "grid");
    for (const v of y.ticks(this.h < 110 ? 2 : 4)) {
      g.append("line").attr("x1", M.l).attr("x2", this.w - M.r).attr("y1", y(v)).attr("y2", y(v));
      g.append("text").attr("x", M.l - 6).attr("y", y(v) + 3.5).attr("text-anchor", "end").text(v);
    }
    this.unitText = unit;
  }
  _ref(y, v, label, cls = "ref", anchor = "start") {
    if (v == null || v < y.domain()[0] || v > y.domain()[1]) return;
    this.g.append("line").attr("class", cls).attr("x1", M.l).attr("x2", this.w - M.r).attr("y1", y(v)).attr("y2", y(v));
    this.g.append("text").attr("x", anchor === "start" ? M.l + 4 : this.w - M.r - 4).attr("y", y(v) - 4).attr("text-anchor", anchor).text(label);
  }
  _xLabel(x, text, strong) {
    this.g.append("text").attr("x", x).attr("y", this.h - 5).attr("text-anchor", "middle").attr("class", strong ? "lbl-strong" : null).text(text);
  }

  // ---- day: three days of predicted (and observed) water level --------------
  _day() {
    const { ctx } = this, { S } = ctx, d = ctx.dayData(), u = ctx.toUnit;
    const x = (this.x = d3.scaleLinear([d.t0, d.t1], [M.l, this.w - M.r]));
    const P = d.pred, n = P.values.length, slr = S.slr;
    let lo = Infinity, hi = -Infinity;
    for (const v of P.values) { lo = Math.min(lo, v); hi = Math.max(hi, v + slr); }
    for (const o of d.obs || []) { lo = Math.min(lo, o.v); hi = Math.max(hi, o.v); }
    hi = Math.max(hi, S.gauge.mhhw + 0.1);
    // On the open coast the wave forecast shares the time axis: its own small
    // panel under the tide when there is room, a strip that darkens with wave height when not.
    const sw = ctx.swellSeries(d.t0, d.t1), base = this.h - M.b;
    const panel = sw && this.h >= 125 ? Math.round((base - M.t) * 0.26) : 0;
    const bot = base - (panel ? panel + 10 : sw ? 7 : 0);
    const y = (this.y = d3.scaleLinear([u(lo - 0.15), u(hi + 0.3)], [bot, M.t]));
    this._yAxis(y);

    const off = ctx.tzOffset(d.t0);
    for (let t = Math.ceil((d.t0 + off) / (6 * 3600e3)) * 6 * 3600e3 - off; t <= d.t1; t += 6 * 3600e3) {
      const hr = new Date(t + ctx.tzOffset(t)).getUTCHours();
      if (hr === 0) this.g.append("line").attr("class", "axis-line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", M.t).attr("y2", this.h - M.b);
      if (hr === 12) this._xLabel(x(t), ctx.fmtDay(t), true);
      else if (this.w > 620 && hr !== 0) this._xLabel(x(t), hr === 6 ? "6 AM" : "6 PM");
    }
    const pts = (add) => d3.range(n).map((i) => [x(P.t0 + i * P.step), y(u(P.values[i] + add))]);
    const line = d3.line();
    this.g.append("path").attr("class", "pred-area").attr("d", d3.area().y0(bot)(pts(slr)));
    if (slr > 0.005) this.g.append("path").attr("class", "pred-base").attr("d", line(pts(0)));
    this._ref(y, u(S.gauge.mhhw), "Average high tide today");
    if (S.gauge.minorFlood) this._ref(y, u(S.gauge.minorFlood), "NOAA minor flood level", "ref-extra", "end");
    this.g.append("path").attr("class", "pred").attr("d", line(pts(slr)));
    if (d.obs?.length) this.g.append("path").attr("class", "obs").attr("d", line(d.obs.map((o) => [x(o.t), y(u(o.v))])));
    const now = Date.now();
    if (now > d.t0 && now < d.t1) {
      this.g.append("line").attr("class", "now-line").attr("x1", x(now)).attr("x2", x(now)).attr("y1", M.t).attr("y2", this.h - M.b);
      this.g.append("text").attr("x", x(now) + 4).attr("y", this.h - M.b - 5).text("now");
    }
    const legend = [["var(--series-1)", slr > 0.005 ? `Predicted + ${ctx.fmtLen(slr)} sea level rise` : "Predicted"]];
    if (d.obs?.length) legend.push(["var(--series-2)", "Observed"]);
    if (sw) {
      legend.push(["var(--ink-2)", "Waves offshore, forecast model"]);
      if (panel) {
        const top = base - panel, max = Math.max(3, d3.max(sw, (r) => r.h));
        const ys = d3.scaleLinear([0, max], [base, top + 2]), sp = sw.map((r) => [x(r.t), ys(r.h)]);
        this.g.append("path").attr("class", "swell-area").attr("d", d3.area().y0(base)(sp));
        this.g.append("path").attr("class", "swell").attr("d", line(sp));
        this.g.append("text").attr("x", M.l - 6).attr("y", top + 6).attr("text-anchor", "end").text(Math.round(u(max)));
        this.g.append("text").attr("x", M.l + 4).attr("y", top + 7).text(`Waves, ${S.units}`);
      } else {
        for (const r of sw) this.g.append("rect").attr("class", "swell-strip").attr("shape-rendering", "crispEdges").attr("x", Math.round(x(r.t - 1800e3))).attr("y", base - 5).attr("width", Math.round(x(r.t + 1800e3)) - Math.round(x(r.t - 1800e3))).attr("height", 5).attr("opacity", 0.08 + 0.8 * Math.min(1, r.h / 5));
      }
    }
    ctx.setHead(`${S.gauge.name}, ${S.units} above MLLW`, legend);
    this.valueAt = (t) => S.gauge.level(t) + slr;
    this.el.setAttribute("aria-label", `Line chart of predicted water level at ${S.gauge.name} over three days.`);
  }

  // ---- year: highest tide of each day, with moon phase and perigee marks ---
  _year() {
    const { ctx } = this, { S } = ctx, d = ctx.yearData(), u = ctx.toUnit, slr = S.slr;
    const t1 = d.t0 + d.days * DAY;
    const x = (this.x = d3.scaleLinear([d.t0, t1], [M.l, this.w - M.r]));
    const ext = d3.extent(d.values);
    const top = Math.max(ext[1] + slr, S.gauge.minorFlood ?? 0);
    const y = (this.y = d3.scaleLinear([u(ext[0] - 0.08), u(top + 0.22)], [this.h - M.b, M.t + 14]));
    this._yAxis(y);
    const tight = this.w < 480; // phone width: fewer month labels, shorter line labels, king tide named in the title
    for (let m = 0; m < 12; m++) {
      const dt = new Date(d.t0); dt.setUTCMonth(dt.getUTCMonth() + m);
      const t = dt.getTime(), mid = t + 15 * DAY;
      this.g.append("line").attr("class", "axis-line").attr("x1", x(t)).attr("x2", x(t)).attr("y1", this.h - M.b).attr("y2", this.h - M.b + 4);
      if (tight && m % 2) continue;
      this._xLabel(x(mid), new Date(mid).toLocaleString("en-US", { month: "short", timeZone: "UTC" }) + (dt.getUTCMonth() === 0 && !tight ? ` ’${String(dt.getUTCFullYear()).slice(2)}` : ""));
    }
    // moon row: filled = new moon, open = full moon, pink tick = Moon closest
    for (const m of d.moons) this.g.append("circle").attr("class", m.isNew ? "moon-new" : "moon-full").attr("cx", x(m.t)).attr("cy", M.t + 2).attr("r", 3);
    for (const p of d.perigees) this.g.append("rect").attr("class", "perigee").attr("x", x(p) - 1).attr("y", M.t + 8).attr("width", 2).attr("height", 6).attr("rx", 1);
    const pts = (add) => d3.range(d.days).map((i) => [x(d.times[i]), y(u(d.values[i] + add))]);
    if (slr > 0.005) this.g.append("path").attr("class", "pred-base").attr("d", d3.line()(pts(0)));
    this._ref(y, u(S.gauge.mhhw), tight ? "Average high" : "Average high tide today");
    if (S.gauge.minorFlood) this._ref(y, u(S.gauge.minorFlood), tight ? "Minor flood level" : "NOAA minor flood level", "ref-extra", "end");
    this.g.append("path").attr("class", "pred").attr("d", d3.line()(pts(slr)));
    // the winter's king tides at this gauge; the chosen one is filled and labelled
    let k = d.king;
    for (const kt of ctx.kings) {
      const i = Math.floor((kt.t - d.t0) / DAY);
      if (i < 0 || i >= d.days) continue;
      const on = kt === ctx.king;
      if (on) k = { t: d.times[i], level: d.values[i] };
      this.g.append("circle").attr("class", on ? "king-dot" : "king-dot other").attr("cx", x(d.times[i])).attr("cy", y(u(d.values[i] + slr))).attr("r", on ? 5 : 4);
    }
    if (k === d.king) this.g.append("circle").attr("class", "king-dot").attr("cx", x(k.t)).attr("cy", y(u(k.level + slr))).attr("r", 5);
    const right = x(k.t) < this.w - 190;
    const kText = `${ctx.fmtDay(k.t)}, ${ctx.fmtLevel(k.level + slr)}`;
    if (!tight) this.g.append("text").attr("class", "lbl-strong").attr("x", x(k.t) + (right ? 9 : -9)).attr("y", y(u(k.level + slr)) - 7)
      .attr("text-anchor", right ? "start" : "end").text(kText);
    ctx.setHead(tight ? `Daily high, ${S.units} · ● ${kText}` : `${S.gauge.name} daily high, ${S.units} above MLLW`, [["var(--series-1)", "Predicted"], [null, "● new ○ full moon"], ["var(--extra)", "Moon closest"]]);
    this.yearD = d;
    this.el.setAttribute("aria-label", `Line chart of the highest predicted tide of each day over one year at ${S.gauge.name}. The marked king tide is ${ctx.fmtLevel(k.level)} on ${ctx.fmtDay(k.t)}.`);
  }

  // ---- century: sea level rise on top of the tides' own long cycles --------
  _decades() {
    const { ctx } = this, { S } = ctx, c = ctx.century(), u = ctx.toUnit, sf = ctx.sf;
    const x = (this.x = d3.scaleLinear([c.years[0] - 0.5, c.years[c.years.length - 1] + 0.5], [M.l, this.w - M.r]));
    for (let yr = 2000; yr <= 2100; yr += this.w > 560 ? 10 : 20) this._xLabel(x(yr), yr);
    this.cent = c;
    if (S.decadeView === "days") {
      const counts = c.years.map((yr, i) => ctx.floodDays(i));
      const y = (this.y = d3.scaleLinear([0, Math.max(10, d3.max(counts))], [this.h - M.b, M.t]).nice(4));
      this._yAxis(y);
      const bw = Math.max(1, (x(1) - x(0)) - 2);
      this.g.selectAll("rect.bar").data(counts).join("rect").attr("class", "bar")
        .attr("x", (v, i) => x(c.years[i]) - bw / 2).attr("width", bw).attr("y", (v) => y(v)).attr("height", (v) => y(0) - y(v))
        .attr("rx", Math.min(2, bw / 2));
      this.g.append("line").attr("class", "axis-line").attr("x1", M.l).attr("x2", this.w - M.r).attr("y1", y(0)).attr("y2", y(0));
      ctx.setHead(`San Francisco: days a year the tide alone passes NOAA's minor flood level`, []);
      this.counts = counts;
      this.valueAt = null;
      return;
    }
    const rise = c.years.map((yr) => ctx.slrRel(yr));
    const topSeries = c.years.map((yr, i) => c.max[i] + rise[i]);
    const every = c.years.map((yr, i) => sf.mhhw + rise[i]);
    const y = (this.y = d3.scaleLinear([u(sf.mhhw + Math.min(...rise) - 0.1), u(Math.max(...topSeries) + 0.15)], [this.h - M.b, M.t]).nice(4));
    this._yAxis(y);
    const line = (arr) => d3.line()(arr.map((v, i) => [x(c.years[i]), y(u(v))]));
    this.g.append("path").attr("class", "pred-base").attr("d", line(c.max));
    this._ref(y, u(ctx.king.level), `King tide of ${ctx.fmtDay(ctx.king.t)}, ${ctx.fmtLevel(ctx.king.level)}`, "ref-extra");
    this.g.append("path").attr("class", "everyday").attr("d", line(every));
    this.g.append("path").attr("class", "pred").attr("d", line(topSeries));
    const cross = ctx.crossYear();
    if (cross) {
      this.g.append("circle").attr("class", "king-dot").attr("cx", x(cross)).attr("cy", y(u(ctx.king.level))).attr("r", 5);
      this.g.append("text").attr("class", "lbl-strong").attr("x", x(cross) - 8).attr("y", y(u(ctx.king.level)) + 15).attr("text-anchor", "end").text(Math.round(cross));
    }
    ctx.setHead(`San Francisco, ${S.units} above MLLW`, [["var(--series-1)", "Highest tide of the year"], ["var(--series-2)", "Average high tide"], [null, "thin: no sea level rise"]]);
    this.series = { topSeries, every };
    this.el.setAttribute("aria-label", `Line chart from 2000 to 2100 of the highest predicted tide of each year and the average high tide at San Francisco with sea level rise.`);
  }

  // ---- cursor, picking, hover ---------------------------------------------
  cursor() {
    if (!this.cur || this.scale !== this.ctx.S.scale) return;
    const { ctx } = this, { S } = ctx, u = ctx.toUnit;
    let cx, cy = null;
    if (this.scale === "day") { cx = this.x(S.time); cy = this.y(u(this.valueAt(S.time))); }
    else if (this.scale === "year") {
      const d = this.yearD, i = Math.max(0, Math.min(d.days - 1, Math.floor((S.time - d.t0) / DAY)));
      cx = this.x(S.time); cy = this.y(u(d.values[i] + S.slr));
    } else {
      const i = Math.max(0, Math.min(this.cent.years.length - 1, S.year - this.cent.years[0]));
      cx = this.x(S.year);
      cy = this.series && S.decadeView !== "days" ? this.y(u(this.series.topSeries[i])) : this.y(this.counts[i]);
    }
    const inside = cx >= M.l - 1 && cx <= this.w - M.r + 1;
    this.cur.attr("opacity", inside ? 1 : 0);
    this.cur.select("line").attr("x1", cx).attr("x2", cx);
    this.cur.select("circle").attr("cx", cx).attr("cy", cy);
  }

  _px(e) {
    const r = this.el.getBoundingClientRect();
    return Math.max(M.l, Math.min(this.w - M.r, e.clientX - r.left));
  }
  _pick(e) {
    const v = this.x.invert(this._px(e)), { ctx } = this;
    if (this.scale === "day") ctx.pickTime(v);
    else if (this.scale === "year") {
      const d = this.yearD, i = Math.max(0, Math.min(d.days - 1, Math.floor((v - d.t0) / DAY)));
      ctx.pickTime(d.times[i]);
    } else ctx.pickYear(Math.round(v));
  }
  _hover(e) {
    const px = this._px(e), v = this.x.invert(px), { ctx } = this, { S } = ctx;
    let html, py;
    if (this.scale === "day") {
      const lv = this.valueAt(v);
      const wv = S.gauge.coast ? ctx.swellAt(v) : null;
      html = `${ctx.fmtTime(v)}<br><b>${ctx.fmtLevel(lv)}</b>${wv ? `<br>waves <b>${ctx.fmtWave(wv.h)}</b>` : ""}`; py = this.y(ctx.toUnit(lv));
    } else if (this.scale === "year") {
      const d = this.yearD, i = Math.max(0, Math.min(d.days - 1, Math.floor((v - d.t0) / DAY)));
      html = `${ctx.fmtDay(d.times[i])}<br>highest tide <b>${ctx.fmtLevel(d.values[i] + S.slr)}</b>`; py = this.y(ctx.toUnit(d.values[i] + S.slr));
    } else {
      const c = this.cent, i = Math.max(0, Math.min(c.years.length - 1, Math.round(v) - c.years[0]));
      if (S.decadeView === "days") { html = `${c.years[i]}<br><b>${this.counts[i]}</b> days`; py = this.y(this.counts[i]); }
      else {
        html = `${c.years[i]}<br>highest tide <b>${ctx.fmtLevel(this.series.topSeries[i])}</b><br>average high tide <b>${ctx.fmtLevel(this.series.every[i])}</b>`;
        py = this.y(ctx.toUnit(this.series.topSeries[i]));
      }
    }
    this.hoverLine.attr("x1", px).attr("x2", px).attr("opacity", 1);
    this.tip.innerHTML = html;
    this.tip.hidden = false;
    const wrap = this.el.parentElement.getBoundingClientRect(), r = this.el.getBoundingClientRect();
    this.tip.style.left = `${Math.max(70, Math.min(wrap.width - 70, px + r.left - wrap.left))}px`;
    this.tip.style.top = `${Math.max(20, py + r.top - wrap.top - 10)}px`;
  }
}
