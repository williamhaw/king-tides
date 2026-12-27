import { loadGauges, sky, phaseName, DAY, MOON_MEAN_KM } from "./tide.js";
import { BayMap, PLACES } from "./map.js";
import { SpaceScene } from "./space.js";
import { Timeline } from "./charts.js";

const $ = (s) => document.querySelector(s);
const HOUR = 3600e3;
const TZ = "America/Los_Angeles";
const FT = 0.3048;
const NOW = Date.now();

// ---------------------------------------------------------------- time zone
const offFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" });
const offCache = new Map();
function tzOffset(t) {
  const k = Math.floor(t / HOUR);
  let v = offCache.get(k);
  if (v === undefined) {
    const m = offFmt.formatToParts(t).find((p) => p.type === "timeZoneName").value.match(/GMT([+-]\d+)/);
    v = (m ? +m[1] : -8) * HOUR;
    if (offCache.size > 5000) offCache.clear();
    offCache.set(k, v);
  }
  return v;
}
const local = (t) => new Date(t + tzOffset(t)); // read with getUTC* methods
const localMidnight = (t) => { const d = local(t); const m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); return m - tzOffset(m - tzOffset(t)); };
const localYear = (t) => local(t).getUTCFullYear();
const dfDay = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric" });
const dfLong = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
const dfTime = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const dfHour = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const fmtDay = (t) => dfDay.format(t), fmtTime = (t) => dfTime.format(t);

// -------------------------------------------------------------------- state
const S = {
  time: NOW, slr: 0, scale: "day", gauge: null, flood: "fill", units: "ft", scenario: "Intermediate",
  decadeView: "levels", year: localYear(NOW), playing: false, columns: true, space: true,
};
let gauges, sf, pillar, coast, slrData, king, kings = [], bayMap, space, chart, century;
const COAST_ID = "9414131"; // Pillar Point Harbor, the open-coast gauge
let mode = "story";
const NOW_YEAR = localYear(NOW);

const toUnit = (m) => (S.units === "ft" ? m / FT : m);
const unit = () => (S.units === "ft" ? "feet" : "metres");
const fmtWave = (m) => (S.units === "ft" ? `${Math.round(m / FT)} ft` : `${m.toFixed(1)} m`);
const fmtLevel = (m) => `${toUnit(m).toFixed(S.units === "ft" ? 1 : 2)} ${S.units}`;
function fmtLen(m) {
  if (S.units === "m") return `${m.toFixed(2)} m`;
  const inches = m / 0.0254;
  return Math.abs(inches) < 18 ? `${Math.round(inches)} in` : `${(m / FT).toFixed(1)} ft`;
}
function fmtDuration(ms) {
  const min = Math.round(ms / 60e3 / 5) * 5;
  if (min < 60) return `about ${min} minutes`;
  const h = Math.floor(min / 60), r = min % 60;
  return `about ${h} hour${h > 1 ? "s" : ""}${r ? ` ${r} minutes` : ""}`;
}

// ---------------------------------------------------------- sea level rise
function slrAbs(year) { // cm relative to 2005 on the chosen NOAA scenario
  const s = slrData.scenarios[S.scenario];
  if (year <= s[0][0]) return ((s[1][1] - s[0][1]) / (s[1][0] - s[0][0])) * (year - s[0][0]);
  for (let i = 1; i < s.length; i++) if (year <= s[i][0]) return s[i - 1][1] + ((s[i][1] - s[i - 1][1]) * (year - s[i - 1][0])) / (s[i][0] - s[i - 1][0]);
  return s[s.length - 1][1];
}
const slrRel = (year) => (slrAbs(year) - slrAbs(NOW_YEAR)) / 100; // metres of rise from this year
function yearForSlr(m) {
  if (m <= 0.001) return NOW_YEAR;
  for (let y = NOW_YEAR; y <= 2150; y += 0.25) if (slrRel(y) >= m) return y;
  return null;
}
function crossYear() { // when the average high tide reaches this season's king tide
  return yearForSlr(king.level - sf.mhhw);
}

// --------------------------------------------------------------- tide data
const seasonStart = (t) => { const d = local(t); return Date.UTC(d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, 6, 1, 8); };
const yearCache = new Map();
function yearFor(g, t) {
  const t0 = seasonStart(t), key = `${g.id}:${t0}`;
  let d = yearCache.get(key);
  if (d) return d;
  const days = 365;
  const dm = g.dailyMax(t0, days);
  let ki = 0;
  for (let i = 1; i < days; i++) if (dm.values[i] > dm.values[ki]) ki = i;
  const moons = [], perigees = [];
  let prev = sky(t0), pk = [sky(t0 - 6 * HOUR).moonKm, prev.moonKm];
  for (let t = t0 + 6 * HOUR; t < t0 + days * DAY; t += 6 * HOUR) {
    const s = sky(t);
    if (prev.elong > 300 && s.elong < 60) moons.push({ t, isNew: true });
    if (prev.elong < 180 && s.elong >= 180) moons.push({ t, isNew: false });
    if (pk[1] < pk[0] && pk[1] <= s.moonKm) perigees.push(t - 6 * HOUR);
    pk = [pk[1], s.moonKm]; prev = s;
  }
  d = { t0, days, values: dm.values, times: dm.times, moons, perigees, king: { t: dm.times[ki], level: dm.values[ki] } };
  if (yearCache.size > 40) yearCache.clear();
  yearCache.set(key, d);
  return d;
}

// The winter's king tides: the three highest fortnightly peaks between November and February.
function seasonKings(g, t) {
  const d = yearFor(g, t), peaks = [];
  for (let i = 0; i < d.days; i++) {
    const m = local(d.times[i]).getUTCMonth();
    if (m > 1 && m < 10) continue;
    let top = true;
    for (let j = Math.max(0, i - 10); j <= Math.min(d.days - 1, i + 10); j++) if (d.values[j] > d.values[i]) { top = false; break; }
    if (top) peaks.push({ t: d.times[i], level: d.values[i] });
  }
  return peaks.sort((a, b) => b.level - a.level).slice(0, 3).sort((a, b) => a.t - b.t);
}
function selectKing(i) {
  king = kings[i];
  for (const el of document.querySelectorAll(".kings-seg")) pressed(`#${el.id}`, i);
  fillStory();
  chartKey = "";
  if (mode === "story") { if (activeStep) STEPS[activeStep](); }
  else { S.slr = 0; pickTime(king.t); }
  invalidate();
}

const obsCache = new Map();
let obsVersion = 0;
const noaaDate = (t) => new Date(t).toISOString().slice(0, 16).replace(/-/g, "").replace("T", " ");
// data/cache.json is a snapshot of the live data (see tools/refresh_cache.py).
// The page reads it first and only calls NOAA or Open-Meteo for what it lacks.
let snap = {};
const SNAP_LAG = 90 * 60e3;   // a snapshot this close to "now" counts as live water levels
const SNAP_WAVES = 12 * HOUR; // and one this recent counts as the current wave forecast
function snapObserved(g, t0, t1) {
  if (snap.unmeasured?.includes(g.id)) return [];
  const end = Math.min(t1, Date.now());
  for (const s of snap.observed?.[g.id] || []) {
    if (s.t0 > t0 + s.step || s.t0 + (s.v.length - 1) * s.step < end - SNAP_LAG) continue;
    const rows = [];
    for (let i = Math.max(0, Math.ceil((t0 - s.t0) / s.step)); i < s.v.length && s.t0 + i * s.step <= t1; i++)
      if (s.v[i] != null) rows.push({ t: s.t0 + i * s.step, v: s.v[i] });
    return rows;
  }
  return null;
}
function observed(g, t0, t1) {
  if (t0 > Date.now()) return null;
  const key = `${g.id}:${t0}`;
  if (obsCache.has(key)) return obsCache.get(key);
  const saved = snapObserved(g, t0, t1);
  if (saved) { obsCache.set(key, saved); if (g === sf && t1 > Date.now()) describeWeather(saved); return saved; }
  obsCache.set(key, null);
  const url = `https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=${encodeURIComponent(noaaDate(t0))}&end_date=${encodeURIComponent(noaaDate(Math.min(t1, Date.now())))}&station=${g.id}&product=water_level&datum=MLLW&time_zone=gmt&units=metric&format=json&application=king-tides-page`;
  fetch(url).then((r) => r.json()).then((j) => {
    const rows = (j.data || []).filter((r) => r.v !== "").map((r) => ({ t: Date.parse(r.t.replace(" ", "T") + "Z"), v: +r.v }));
    obsCache.set(key, rows);
    obsVersion++;
    if (g === sf) describeWeather(rows);
    invalidate();
  }).catch(() => { obsCache.set(key, []); if (g === sf) describeWeather([]); });
  return null;
}
function dayData() {
  const t0 = localMidnight(S.time) - DAY, t1 = t0 + 3 * DAY;
  if (dayData.key !== `${S.gauge.id}:${t0}`) { dayData.key = `${S.gauge.id}:${t0}`; dayData.pred = S.gauge.series(t0, t1, 6 * 60e3); }
  return { t0, t1, pred: dayData.pred, obs: Math.abs(S.slr) < 0.005 ? observed(S.gauge, t0, t1) : null };
}

// Wave forecast for open water off Half Moon Bay (Open-Meteo marine model).
// It only reaches from about three months back to a week ahead.
const BIG_WAVES = 3; // metres; this page's own rule of thumb for "big"
let swell = null, swellVersion = 0; // null = loading, false = unavailable
function setSwell(t0, h, p) { swell = { t0, t1: t0 + (h.length - 1) * HOUR, h, p }; }
function loadSwell() {
  const done = () => { swellVersion++; fillCoast(); invalidate(); };
  const w = snap.waves;
  if (w && Date.now() - snap.fetched < SNAP_WAVES) { setSwell(w.t0, w.h, w.p); return done(); }
  fetch("https://marine-api.open-meteo.com/v1/marine?latitude=37.5&longitude=-122.55&hourly=wave_height,wave_period&past_days=92&forecast_days=8&timezone=GMT")
    .then((r) => r.json()).then((j) => {
      const t0 = Date.parse(`${j.hourly.time[0]}:00Z`);
      let h = j.hourly.wave_height, p = j.hourly.wave_period;
      const keep = w ? Math.round((t0 - w.t0) / HOUR) : 0; // hours the snapshot has from before the live window
      if (keep > 0 && keep <= w.h.length) { h = w.h.slice(0, keep).concat(h); p = w.p.slice(0, keep).concat(p); setSwell(w.t0, h, p); }
      else setSwell(t0, h, p);
    }).catch(() => { if (w) setSwell(w.t0, w.h, w.p); else swell = false; }).finally(done);
}
function swellAt(t) {
  if (!swell) return null;
  const i = (t - swell.t0) / HOUR, a = Math.floor(i), b = Math.min(a + 1, swell.h.length - 1);
  if (i < 0 || a >= swell.h.length || swell.h[a] == null || swell.h[b] == null) return null;
  return { h: swell.h[a] + (swell.h[b] - swell.h[a]) * (i - a), p: swell.p[a] };
}
function swellSeries(t0, t1) {
  if (!swell || !S.gauge.coast) return null;
  const rows = [];
  for (let t = Math.ceil(t0 / HOUR) * HOUR; t <= t1; t += HOUR) { const v = swellAt(t); if (v) rows.push({ t, h: v.h }); }
  return rows.length > 1 ? rows : null;
}

async function buildCentury() {
  const years = [], max = [], maxT = [], daily = [];
  for (let y = 2000; y <= 2100; y++) {
    const t0 = Date.UTC(y, 0, 1, 8), n = Math.round((Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)) / DAY);
    const dm = sf.dailyMax(t0, n);
    let k = 0;
    for (let i = 1; i < n; i++) if (dm.values[i] > dm.values[k]) k = i;
    years.push(y); max.push(dm.values[k]); maxT.push(dm.times[k]); daily.push(dm.values);
    if (y % 8 === 0) await new Promise((r) => setTimeout(r));
  }
  return { years, max, maxT, daily };
}
function floodDays(i) {
  const rise = slrRel(century.years[i]), lim = sf.minorFlood;
  let n = 0;
  for (const v of century.daily[i]) if (v + rise >= lim) n++;
  return n;
}

// ---------------------------------------------------------------- rendering
let dirty = false, chartKey = "";
function invalidate() { if (!dirty) { dirty = true; requestAnimationFrame(render); } }

function render() {
  dirty = false;
  const g = S.gauge, s = sky(S.time);
  // At the year scale each step is a day, so the readout and map show that day's
  // highest tide instead of whatever instant the cursor happens to sit on.
  let tEff = S.time;
  const byDay = S.scale === "year";
  if (byDay) {
    const d = yearFor(g, S.time);
    tEff = d.times[Math.max(0, Math.min(d.days - 1, Math.floor((S.time - d.t0) / DAY)))];
  }
  const lv = g.level(tEff) + S.slr, above = lv - g.mhhw;
  // readout
  text("#ro-date", byDay ? `${dfLong.format(tEff)}, ${localYear(tEff)}` : fmtTime(S.time));
  text("#ro-level b", toUnit(lv).toFixed(S.units === "ft" ? 1 : 2));
  text("#ro-level span", byDay ? `${S.units} · day's highest tide` : `${S.units} at ${g.name}`);
  const sub = $("#ro-sub");
  sub.textContent = `${fmtLen(Math.abs(above))} ${above >= 0 ? "above" : "below"} average high tide` + (S.slr > 0.005 ? ` · with ${fmtLen(S.slr)} of sea level rise` : "");
  sub.classList.toggle("above", above >= 0);
  const wv = g.coast ? swellAt(tEff) : null, bigNow = !!wv && wv.h >= BIG_WAVES && above > -0.3;
  text("#ro-swell", !g.coast || swell === null ? "" : !wv ? "No wave forecast for this date"
    : `Waves ${fmtWave(wv.h)}, ${Math.round(wv.p)} s apart offshore${bigNow ? " · big waves on a high tide" : ""}`);
  $("#ro-swell").classList.toggle("big", bigNow);
  const pull = Math.round((s.moonPull - 1) * 100);
  text("#ro-moon", `${phaseName(s.elong)} · Moon's pull ${pull >= 0 ? "+" : "−"}${Math.abs(pull)}% vs average`);

  // chart
  const key = [S.scale, g.id, S.units, Math.round(S.slr * 200), S.scenario, S.decadeView, obsVersion, swellVersion,
    S.scale === "day" ? localMidnight(S.time) : S.scale === "year" ? seasonStart(S.time) : ""].join("|");
  if (key !== chartKey) { chartKey = key; chart.draw(); } else chart.cursor();

  // map (skipped while the Sun and Moon scene covers it)
  const navd = (gg, level) => level - gg.navd;
  const ft = above < -0.08 ? null : Math.max(0, Math.min(10, Math.round((above / FT) * 2) / 2));
  const mapHidden = mode === "story" && document.body.dataset.stage === "space";
  if (!mapHidden) {
    bayMap.setWater(navd(g, lv), navd(g, g.mhhw));
    bayMap.setOfficial(ft);
    const levels = {};
    for (const gg of gauges) {
      const l = gg.level(tEff) + S.slr;
      levels[gg.id] = { navd: navd(gg, l), above: l - gg.mhhw, text: fmtLevel(l) };
    }
    bayMap.setGauges(levels, g.id);
  }
  $("#lg-noaa-ft").textContent = ft == null ? "" : `${ft} ft above average high tide`;
  $("#lg-noaa").style.display = $("#lg-low").style.display = S.flood !== "fill" && ft != null ? "" : "none";
  $("#lg-fill").style.display = $("#lg-extra").style.display = $("#lg-note").style.display = S.flood !== "official" ? "" : "none";
  $("#lg-col").style.display = S.columns ? "" : "none";

  // space scene and cause meters
  const spaceOn = mode === "story" ? document.body.dataset.stage === "space" : S.space;
  if (spaceOn) {
    space.render(S.time, s, sky, { realSpin: S.scale === "day" });
    const align = (Math.cos((2 * s.elong * Math.PI) / 180) + 1) / 2;
    meter("#cause-align", align, `${Math.round(align * 100)}%`, phaseName(s.elong));
    const mp = s.moonPull - 1, sp = s.sunPull / 0.46 - 1;
    meter("#cause-moon", 0.5 + mp / 0.6, pct(mp), `${Math.round(s.moonKm / 1000) * 1000} km; average ${MOON_MEAN_KM} km`.replace(/\B(?=(\d{3})+(?!\d))/g, ","), true);
    meter("#cause-sun", 0.5 + sp / 0.6, pct(sp), `${(s.sunAU * 149.6).toFixed(0)} million km; closest in early January`, true);
    meter("#cause-total", s.combined / 1.85, `${Math.round((s.combined / 1.46) * 100)}%`);
  }
  for (const el of liveEls.futureYear) setText(el, String(S.year));
  for (const el of liveEls.noaaFt) setText(el, ft == null ? "at" : `${ft} ft`);
  if (document.activeElement !== $("#date-input")) $("#date-input").value = local(S.time).toISOString().slice(0, 10);
  if (document.activeElement !== $("#slr-input")) $("#slr-input").value = Math.max(0, S.slr);
  $("#slr-out").textContent = S.slr < 0.005 && S.slr > -0.005 ? "none" : `${S.slr > 0 ? "+" : "−"}${fmtLen(Math.abs(S.slr))}`;
  const fy = yearForSlr(S.slr);
  $("#slr-year").textContent = S.slr <= 0.005 ? "today's sea level" : fy ? `reached about ${Math.round(fy)}` : "beyond 2150";
}
// Only touch the DOM when the text actually changes; these run every frame.
function setText(el, v) { if (el._t !== v) { el._t = v; el.textContent = v; } }
const elCache = {};
function text(sel, v) { setText((elCache[sel] ||= $(sel)), v); }
const liveEls = { futureYear: [...document.querySelectorAll('[data-v="futureYear"]')], noaaFt: [...document.querySelectorAll('[data-v="noaaFt"]')] };
const pct = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))}%`;
function meter(sel, frac, value, note, mid) {
  const el = $(sel), f = Math.max(0, Math.min(1, frac));
  setText(el.querySelector("b"), value);
  const bar = el.querySelector("i");
  if (mid) { bar.style.left = `${Math.min(50, f * 100)}%`; bar.style.width = `${Math.abs(f - 0.5) * 100}%`; }
  else bar.style.width = `${f * 100}%`;
  if (note != null) setText(el.querySelector("small"), note);
}

// -------------------------------------------------------------- animation
let anim = null;
function stopAnim() { anim = null; S.playing = false; $("#play-btn").textContent = "▶ Play"; }
function animate(fn, ms, { loop = true, yoyo = false } = {}) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { fn(yoyo ? 0.5 : 1); invalidate(); return; }
  const me = (anim = { start: performance.now() });
  const tick = (now) => {
    if (anim !== me) return;
    let f = (now - me.start) / ms;
    if (f >= 1 && !loop) { fn(1); invalidate(); return; }
    f %= yoyo ? 2 : 1;
    fn(yoyo && f > 1 ? 2 - f : f);
    invalidate();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const sweep = (a, b) => (f) => { S.time = a + (b - a) * f; };

function togglePlay() {
  if (S.playing) return stopAnim();
  stopAnim();
  S.playing = true;
  $("#play-btn").textContent = "❚❚ Pause";
  if (S.scale === "day") {
    const d = dayData(), from = S.time >= d.t1 - HOUR ? d.t0 : S.time;
    animate((f) => { S.time = from + (d.t1 - from) * f; }, ((d.t1 - from) / (3 * DAY)) * 30000, { loop: false });
  } else if (S.scale === "year") {
    const d = yearFor(S.gauge, S.time), i0 = Math.min(d.days - 2, Math.max(0, Math.floor((S.time - d.t0) / DAY)));
    animate((f) => { S.time = d.times[Math.min(d.days - 1, i0 + Math.floor((d.days - 1 - i0) * f))]; }, (d.days - i0) * 90, { loop: false });
  } else {
    const y0 = S.year >= 2100 ? NOW_YEAR : S.year;
    animate((f) => pickYear(Math.round(y0 + (2100 - y0) * f), true), (2100 - y0) * 350, { loop: false });
  }
  const me = anim, wait = setInterval(() => { if (anim !== me) return clearInterval(wait); if (performance.now() - me.start > 60000) { clearInterval(wait); } }, 500);
}

// ------------------------------------------------------------ user actions
function pickTime(t, keep) {
  if (!keep) stopAnim();
  S.time = t;
  S.year = Math.max(2000, Math.min(2100, localYear(t)));
  invalidate();
}
function pickYear(y, keep) {
  if (!keep) stopAnim();
  y = Math.max(2000, Math.min(2100, y));
  S.year = y;
  S.slr = slrRel(y);
  S.time = century.maxT[y - 2000];
  invalidate();
}
function setScale(v) { S.scale = v; document.body.dataset.scale = v; pressed("#scale-seg", v); invalidate(); }
function setFlood(v) { S.flood = v; bayMap.setMode(v); pressed("#flood-seg", v); invalidate(); }
function setGauge(g) { S.gauge = g; $("#gauge-select").value = g.id; invalidate(); }
function pressed(sel, v) { for (const b of document.querySelectorAll(`${sel} button`)) b.setAttribute("aria-pressed", b.dataset.v === String(v)); }
function seg(sel, fn) { $(sel).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) fn(b.dataset.v); }); }

// -------------------------------------------------------------------- story
const mapPadding = () => {
  const wide = innerWidth > 760;
  return { top: 44, bottom: 0, right: 0, left: wide ? (mode === "story" ? 440 : 300) : 0 };
};
function base(over = {}) {
  stopAnim();
  Object.assign(S, { slr: 0, year: NOW_YEAR, gauge: sf, time: king.t }, over.state || {});
  $("#gauge-select").value = S.gauge.id;
  setScale(over.scale || "day");
  setFlood(over.flood || "fill");
  document.body.dataset.stage = over.stage || "map";
  if (over.place) bayMap.flyTo(over.place);
}
const STEPS = {
  intro: () => base({ place: "bay" }),
  breathe: () => { base({ place: "bay" }); animate(sweep(king.t - 18 * HOUR, king.t + 18 * HOUR), 26000); },
  wave: () => { base({ place: "wave" }); animate(sweep(king.t - 7 * HOUR, king.t + 6 * HOUR), 16000); },
  align: () => { base({ stage: "space", scale: "year" }); animate(sweep(king.t - 15 * DAY, king.t + 15 * DAY), 36000); },
  perigee: () => { const d = yearFor(sf, king.t); base({ stage: "space", scale: "year" }); animate(sweep(d.t0, Math.min(d.t0 + d.days * DAY - HOUR, king.t + 20 * DAY)), 60000); },
  king: () => base({ stage: "space", scale: "year" }),
  flood: () => { base({ place: "manzanita" }); animate(sweep(king.t - 3 * HOUR, king.t + 3 * HOUR), 9000, { yoyo: true }); },
  official: () => base({ place: "hwy37", flood: "both" }),
  weather: () => base({ place: "bay", state: { time: Date.now() } }),
  coast: () => { const t = coast.king.t; base({ place: "coast", state: { gauge: pillar, time: t } }); animate(sweep(t - 6 * HOUR, t + 6 * HOUR), 16000); },
  swell: () => { const t = coast.focus; base({ place: "pacifica", state: { gauge: pillar, time: t } }); animate(sweep(t - 9 * HOUR, t + 9 * HOUR), 20000); },
  lows: () => { base({ place: "mossbeach", state: { gauge: pillar, time: coast.king.t } }); animate(sweep(coast.king.t, coast.low.t), 9000, { yoyo: true }); },
  future: () => {
    base({ place: "sfo", scale: "decades" });
    S.decadeView = "levels"; pressed("#decade-seg", "levels");
    animate((f) => pickYear(Math.round(NOW_YEAR + (2100 - NOW_YEAR) * Math.min(1, f * 1.25)), true), 24000);
  },
  explore: () => { stopAnim(); },
};
let activeStep = null;
const narrow = () => innerWidth <= 760;
const stepEls = () => [...document.querySelectorAll(".step")];
function goStep(i) {
  const els = stepEls(), el = els[Math.max(0, Math.min(els.length - 1, i))];
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  $("#story").scrollTo({ left: el.offsetLeft, behavior: reduce ? "auto" : "smooth" });
}
function watchSteps() {
  const activate = (el) => {
    const id = el.dataset.step;
    if (id === activeStep) return;
    activeStep = id;
    const els = stepEls(), i = els.indexOf(el);
    els.forEach((s) => s.classList.toggle("active", s === el));
    $("#pager-count").textContent = `${i + 1} / ${els.length}`;
    $("#prev-btn").disabled = i === 0;
    $("#next-btn").disabled = i === els.length - 1;
    STEPS[id]();
    invalidate();
  };
  // Wide screens: cards scroll up the page. Phones: cards sit in a sideways strip.
  const page = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting && mode === "story" && !narrow()) activate(e.target);
  }, { rootMargin: "-45% 0px -45% 0px" });
  const strip = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting && e.intersectionRatio >= 0.6 && mode === "story" && narrow()) activate(e.target);
  }, { root: $("#story"), threshold: 0.6 });
  stepEls().forEach((s) => { page.observe(s); strip.observe(s); });
  $("#prev-btn").addEventListener("click", () => goStep(stepEls().findIndex((s) => s.dataset.step === activeStep) - 1));
  $("#next-btn").addEventListener("click", () => goStep(stepEls().findIndex((s) => s.dataset.step === activeStep) + 1));
}
function setMode(m) {
  mode = m;
  document.body.dataset.mode = m;
  $("#mode-btn").textContent = m === "story" ? "Skip to explorer" : "Back to the story";
  stopAnim();
  if (m === "explore") {
    document.body.dataset.stage = "map";
    bayMap.map.scrollZoom.enable();
    if (S.scale === "decades" && S.slr === 0) setScale("day");
  } else {
    bayMap.map.scrollZoom.disable();
    activeStep = null;
    scrollTo(0, 0);
    $("#story").scrollTo(0, 0);
  }
  bayMap.map.easeTo({ padding: mapPadding(), duration: 600 });
  setTimeout(() => { space.resize(); invalidate(); }, 50);
}

function fillStory() {
  const set = (k, v) => document.querySelectorAll(`[data-v="${k}"]`).forEach((el) => { el.textContent = v; });
  const s = sky(king.t);
  set("kingLevel", fmtLevel(king.level));
  set("kingDate", dfLong.format(king.t));
  set("kingAbove", fmtLen(king.level - sf.mhhw));
  set("kingTime", dfHour.format(king.t));
  const away = Math.round((localMidnight(king.t) - localMidnight(NOW)) / DAY);
  set("kingWhen", away === 0 ? "That is today." : away === 1 ? "That is tomorrow." : away === -1 ? "That was yesterday."
    : away > 0 ? `That is ${away} days away.` : `That was ${-away} days ago.`);
  const peak = (id) => {
    const g = gauges.find((x) => x.id === id);
    return g.extremes(king.t - HOUR, king.t + 5 * HOUR).filter((e) => e.high).sort((a, b) => b.level - a.level)[0];
  };
  const rc = peak("9414523"), pc = peak("9415144"), rcG = gauges.find((x) => x.id === "9414523");
  set("lagRedwood", fmtDuration(rc.t - king.t));
  set("ampRedwood", fmtLen(rc.level - rcG.navd - (king.level - sf.navd)));
  set("lagChicago", fmtDuration(pc.t - king.t));
  const d180 = Math.abs(s.elong - 180), d0 = Math.min(s.elong, 360 - s.elong);
  set("kingPhase", d180 < 20 ? "full" : d0 < 20 ? "new" : phaseName(s.elong).toLowerCase());
  set("kingMoonKm", `${Math.round(s.moonKm / 100) * 100} km`.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
  set("kingMoonPull", `${Math.round((s.moonPull - 1) * 100)}%`);
  set("kingSunPull", `${Math.round((s.sunPull / 0.46 - 1) * 100)}%`);
  const cy = crossYear();
  set("crossYear", cy ? Math.round(cy) : "after 2150");

  // open coast: Pillar Point's highest tide of the same king tide and the low that goes with it
  const ck = pillar.extremes(king.t - 36 * HOUR, king.t + 36 * HOUR).filter((e) => e.high).sort((a, b) => b.level - a.level)[0];
  const near = (list, t) => list.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
  const sfHigh = near(sf.extremes(ck.t - 5 * HOUR, ck.t + 5 * HOUR).filter((e) => e.high), ck.t);
  const low = pillar.extremes(ck.t - 14 * HOUR, ck.t + 14 * HOUR).filter((e) => !e.high).sort((a, b) => a.level - b.level)[0];
  coast = { king: ck, low, focus: ck.t };
  const lead = sfHigh.t - ck.t;
  set("coastLevel", fmtLevel(ck.level));
  set("coastDate", dfLong.format(ck.t));
  set("coastLead", Math.abs(lead) < 10 * 60e3 ? "at about the same time as" : `${fmtDuration(Math.abs(lead))} ${lead > 0 ? "before" : "after"}`);
  const lag = fmtDuration(Math.abs(low.t - ck.t));
  set("lowLag", `${lag[0].toUpperCase()}${lag.slice(1)} ${low.t > ck.t ? "after" : "before"}`);
  set("lowTime", dfHour.format(low.t));
  set("lowLevel", fmtLevel(low.level));
  // when the falling tide before that low passes 1 ft, the level the reserve suggests for tidepooling
  let tw = low.t;
  while (tw > low.t - 8 * HOUR && pillar.level(tw) < 0.3048) tw -= 2 * 60e3;
  set("lowWindow", dfHour.format(tw));
  fillCoast();
}
function fillCoast() {
  const el = $('[data-v="swellText"]');
  if (!coast || swell === null) return;
  if (!swell) { coast.focus = coast.king.t; el.textContent = "The wave forecast is unavailable right now, so the chart shows the tide alone."; return; }
  const band = "The grey band at the foot of the chart is the forecast wave height in open water off Half Moon Bay.";
  // Use the season's highest tide if the forecast covers it, otherwise the highest tide it does cover from now on.
  let t = coast.king.t, lead = `At this king tide's peak, on ${dfLong.format(t)},`;
  if (!swellAt(t)) {
    const highs = pillar.extremes(Date.now(), swell.t1).filter((e) => e.high).sort((a, b) => b.level - a.level);
    if (!highs.length) { el.textContent = band; return; }
    t = highs[0].t;
    lead = `The forecast only reaches a week ahead, so the chart shows the highest tide in that window, on ${dfLong.format(t)}, when`;
  }
  coast.focus = t;
  const w = swellAt(t), past = t < Date.now();
  let imax = 0;
  for (let i = 1; i < swell.h.length; i++) if ((swell.h[i] ?? 0) > swell.h[imax]) imax = i;
  el.textContent = `${band} ${lead} it ${past ? "put" : "puts"} the waves at about ${fmtWave(w.h)}, ${Math.round(w.p)} seconds apart. `
    + `Its biggest since ${dfDay.format(swell.t0)}, including the forecast ahead: ${fmtWave(swell.h[imax])} on ${dfDay.format(swell.t0 + imax * HOUR)}.`;
  if (activeStep === "swell" && mode === "story") STEPS.swell();
}
function describeWeather(rows) {
  const el = $('[data-v="obsText"]');
  if (!rows.length) { el.textContent = "Live readings from NOAA's San Francisco gauge are unavailable right now, so only the prediction is shown."; return; }
  let max = -9, last = rows[rows.length - 1];
  for (const r of rows) max = Math.max(max, r.v - sf.level(r.t));
  const now = last.v - sf.level(last.t);
  el.textContent = `The orange line is what NOAA's San Francisco gauge has measured since yesterday. At the latest reading the Bay stood ${fmtLen(Math.abs(now))} ${now >= 0 ? "above" : "below"} its prediction, and the gap reached ${fmtLen(max)} at most.`;
}

// --------------------------------------------------------------------- init
async function init() {
  const theme = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  [gauges, slrData, snap] = await Promise.all([loadGauges(), fetch("data/slr.json").then((r) => r.json()),
    fetch("data/cache.json").then((r) => r.json()).catch(() => ({}))]);
  gauges = gauges.filter((g) => g.navd != null);
  pillar = gauges.find((g) => g.id === COAST_ID);
  pillar.coast = true;
  sf = gauges.find((g) => g.id === "9414290");
  S.gauge = sf;
  kings = seasonKings(sf, NOW);
  const next = kings.findIndex((k) => k.t > NOW - 36 * HOUR); // the one coming up, or the last one once all have passed
  king = kings[next < 0 ? kings.length - 1 : next];
  S.time = king.t;

  bayMap = new BayMap($("#map"), { theme: theme(), gauges, onGauge: (g) => { setGauge(g); }, padding: mapPadding });
  space = new SpaceScene($("#space-canvas"), $("#space-labels"));
  space.setTheme(theme());
  space.shiftPx = (w) => (mode === "story" && w > 760 ? (470 + (w - 290)) / 2 - w / 2 + 20 : 0);
  const ctx = {
    S, sf, get king() { return king; }, kings, toUnit, unit, fmtLevel, fmtLen, fmtDay, fmtTime, tzOffset, dayData, slrRel, crossYear, floodDays,
    yearData: () => yearFor(S.gauge, S.time), century: () => century, pickTime, pickYear, swellSeries, swellAt, fmtWave,
    setHead(title, legend) {
      $("#chart-title").textContent = title;
      $("#chart-legend").innerHTML = legend.map(([c, l]) => `<span>${c ? `<i style="border-color:${c}"></i>` : ""}${l}</span>`).join("");
    },
  };
  chart = new Timeline($("#chart"), $("#tip"), ctx);
  century = await buildCentury();

  // controls
  $("#gauge-select").innerHTML = gauges.map((g) => `<option value="${g.id}">${g.name}</option>`).join("");
  $("#gauge-select").addEventListener("change", (e) => setGauge(gauges.find((g) => g.id === e.target.value)));
  $("#scenario-select").innerHTML = Object.keys(slrData.scenarios).map((k) => `<option${k === S.scenario ? " selected" : ""}>${k}</option>`).join("");
  $("#scenario-select").addEventListener("change", (e) => { S.scenario = e.target.value; fillStory(); invalidate(); });
  $("#slr-input").addEventListener("input", (e) => { stopAnim(); S.slr = +e.target.value; const y = yearForSlr(S.slr); S.year = Math.min(2100, Math.round(y ?? 2100)); invalidate(); });
  $("#date-input").addEventListener("change", (e) => {
    const [y, m, d] = e.target.value.split("-").map(Number);
    if (!y) return;
    const noon = Date.UTC(y, m - 1, d, 20);
    pickTime(S.gauge.dailyMax(localMidnight(noon), 1).times[0]);
  });
  const dfShort = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });
  for (const el of document.querySelectorAll(".kings-seg")) {
    el.innerHTML = kings.map((k, i) => `<button type="button" data-v="${i}" title="${dfLong.format(k.t)}, ${localYear(k.t)}">${dfShort.format(k.t)}</button>`).join("");
    seg(`#${el.id}`, (v) => selectKing(+v));
    pressed(`#${el.id}`, kings.indexOf(king));
  }
  $("#now-btn").addEventListener("click", () => { S.slr = 0; pickTime(Date.now()); });
  $("#places").innerHTML = Object.entries(PLACES).filter(([k]) => k !== "wave").map(([k, p]) => `<button type="button" data-v="${k}">${p.name}</button>`).join("");
  seg("#places", (v) => bayMap.flyTo(v));
  seg("#scale-seg", (v) => { stopAnim(); setScale(v); });
  seg("#flood-seg", setFlood);
  seg("#decade-seg", (v) => { S.decadeView = v; pressed("#decade-seg", v); invalidate(); });
  seg("#unit-seg", (v) => { S.units = v; pressed("#unit-seg", v); fillStory(); invalidate(); });
  pressed("#unit-seg", S.units); pressed("#decade-seg", S.decadeView);
  $("#gauges-check").addEventListener("change", (e) => { S.columns = bayMap.showColumns = e.target.checked; invalidate(); });
  $("#space-check").addEventListener("change", (e) => { S.space = e.target.checked; document.body.dataset.space = S.space ? "on" : "off"; setTimeout(() => { space.resize(); invalidate(); }, 30); });
  document.body.dataset.space = "on";
  $("#play-btn").addEventListener("click", togglePlay);
  $("#mode-btn").addEventListener("click", () => setMode(mode === "story" ? "explore" : "story"));
  $("#explore-btn").addEventListener("click", () => setMode("explore"));
  document.body.dataset.controls = innerWidth > 760 ? "on" : "off";
  $("#controls-btn").addEventListener("click", () => { document.body.dataset.controls = document.body.dataset.controls === "off" ? "on" : "off"; });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { bayMap.setTheme(theme()); space.setTheme(theme()); invalidate(); });

  fillStory();
  loadSwell();
  observed(sf, localMidnight(Date.now()) - DAY, localMidnight(Date.now()) + 2 * DAY);
  base({ place: null });
  watchSteps();
  invalidate();
  $("#loading").classList.add("done");
  window.__kt = { S, bayMap, pickTime, pickYear, setMode, setScale, setFlood, invalidate, kings, selectKing };
}
init().catch((e) => { console.error(e); $("#loading").textContent = "Something went wrong loading the page. Check the console."; });
