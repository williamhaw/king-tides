// Harmonic tide prediction for NOAA gauges, computed locally from published constituents.
// height(t) = Z0 + sum_i f_i * A_i * cos(speed_i * dt + V0_i + u_i - phase_i)
// The astronomical arguments (V0) and nodal corrections (f, u) come from the
// vendored Neaps tide-predictor; they are refreshed every SEGMENT so that decades
// of prediction stay accurate while each evaluation is only a sum of cosines.
import { constituents as MODELS, astro } from "../vendor/tide-predictor.js";

const RAD = Math.PI / 180;
const HOUR = 3600e3;
export const DAY = 86400e3;
const SEGMENT = 20 * DAY;

export class Gauge {
  constructor(s) {
    Object.assign(this, s);
    const d = s.datums;
    this.z0 = d.MSL - d.MLLW; // mean sea level above MLLW (m)
    this.mhhw = d.MHHW - d.MLLW; // all levels below are metres above MLLW
    this.navd = d.NAVD88 == null ? null : d.NAVD88 - d.MLLW;
    this.minorFlood = s.flood?.nos_minor != null ? s.flood.nos_minor - d.MLLW : null;
    this.cons = s.constituents.filter(([n, a]) => a > 0 && MODELS[n]);
    this._segments = new Map();
  }

  _params(tMs) {
    const k = Math.floor(tMs / SEGMENT);
    let p = this._segments.get(k);
    if (p) return p;
    const t0 = k * SEGMENT;
    const aStart = astro(new Date(t0));
    const aMid = astro(new Date(t0 + SEGMENT / 2));
    const n = this.cons.length;
    p = { t0, A: new Float64Array(n), w: new Float64Array(n), phi: new Float64Array(n) };
    this.cons.forEach(([name, amp, phase, speed], i) => {
      const m = MODELS[name];
      const { f, u } = m.correction(aMid);
      p.A[i] = amp * f;
      p.w[i] = (speed * RAD) / HOUR; // radians per millisecond
      p.phi[i] = (m.value(aStart) + u - phase) * RAD;
    });
    if (this._segments.size > 4000) this._segments.clear();
    this._segments.set(k, p);
    return p;
  }

  /** Predicted water level in metres above MLLW at a time in epoch milliseconds. */
  level(tMs) {
    const p = this._params(tMs);
    const dt = tMs - p.t0;
    let h = this.z0;
    for (let i = 0; i < p.A.length; i++) h += p.A[i] * Math.cos(p.w[i] * dt + p.phi[i]);
    return h;
  }

  /** Evenly spaced predictions: returns {t0, step, values: Float32Array}. */
  series(t0, t1, step) {
    const n = Math.floor((t1 - t0) / step) + 1;
    const values = new Float32Array(n);
    for (let i = 0; i < n; i++) values[i] = this.level(t0 + i * step);
    return { t0, step, values };
  }

  /** High and low waters between two times: [{t, level, high}]. */
  extremes(t0, t1) {
    const step = 10 * 60e3;
    const out = [];
    let a = this.level(t0 - step), b = this.level(t0);
    for (let t = t0; t <= t1; t += step) {
      const c = this.level(t + step);
      if ((b > a && b >= c) || (b < a && b <= c)) {
        // parabolic refinement through the three samples
        const den = a - 2 * b + c;
        const off = den === 0 ? 0 : (0.5 * (a - c)) / den;
        const tt = t + off * step;
        out.push({ t: tt, level: this.level(tt), high: b > a });
      }
      a = b; b = c;
    }
    return out;
  }

  /** Highest predicted tide of each UTC-8 calendar day: {day0, values (m MLLW), times}. */
  dailyMax(t0, days) {
    const values = new Float32Array(days);
    const times = new Float64Array(days);
    const step = 12 * 60e3;
    const per = DAY / step;
    for (let d = 0; d < days; d++) {
      let best = -9, bi = 0;
      const base = t0 + d * DAY;
      for (let i = 0; i < per; i++) {
        const h = this.level(base + i * step);
        if (h > best) { best = h; bi = i; }
      }
      // refine around the best sample
      const tb = base + bi * step;
      const a = this.level(tb - step), c = this.level(tb + step);
      const den = a - 2 * best + c;
      const off = den === 0 ? 0 : Math.max(-1, Math.min(1, (0.5 * (a - c)) / den));
      times[d] = tb + off * step;
      values[d] = this.level(times[d]);
    }
    return { t0, values, times };
  }
}

export async function loadGauges(url = "data/stations.json") {
  const list = await (await fetch(url)).json();
  return list.map((s) => new Gauge(s));
}

// ---------------------------------------------------------------------------
// Low-precision Sun and Moon positions (Astronomical Almanac series, good to
// roughly 0.3 degrees and a few hundred km): plenty for an explanatory diagram.
const sin = (d) => Math.sin(d * RAD), cos = (d) => Math.cos(d * RAD);
const J2000 = Date.UTC(2000, 0, 1, 12);
export const MOON_MEAN_KM = 384400;

export function sky(tMs) {
  const n = (tMs - J2000) / DAY;
  const T = n / 36525;
  const moonLon =
    218.32 + 481267.881 * T + 6.29 * sin(135.0 + 477198.87 * T) - 1.27 * sin(259.3 - 413335.36 * T) +
    0.66 * sin(235.7 + 890534.22 * T) + 0.21 * sin(269.9 + 954397.74 * T) -
    0.19 * sin(357.5 + 35999.05 * T) - 0.11 * sin(186.5 + 966404.03 * T);
  const moonLat =
    5.13 * sin(93.3 + 483202.02 * T) + 0.28 * sin(228.2 + 960400.89 * T) -
    0.28 * sin(318.3 + 6003.15 * T) - 0.17 * sin(217.6 - 407332.21 * T);
  const parallax =
    0.9508 + 0.0518 * cos(135.0 + 477198.87 * T) + 0.0095 * cos(259.3 - 413335.36 * T) +
    0.0078 * cos(235.7 + 890534.22 * T) + 0.0028 * cos(269.9 + 954397.74 * T);
  const moonKm = 6378.14 / sin(parallax);
  const g = 357.528 + 0.9856003 * n;
  const sunLon = 280.46 + 0.9856474 * n + 1.915 * sin(g) + 0.02 * sin(2 * g);
  const sunAU = 1.00014 - 0.01671 * cos(g) - 0.00014 * cos(2 * g);
  const norm = (x) => ((x % 360) + 360) % 360;
  const elong = norm(moonLon - sunLon); // 0 new, 90 first quarter, 180 full
  // Relative tide-raising strength (inverse cube of distance); Sun is 0.46 of the Moon on average.
  const moonPull = Math.pow(MOON_MEAN_KM / moonKm, 3);
  const sunPull = 0.46 * Math.pow(1 / sunAU, 3);
  // Combined semidiurnal forcing: two bulges that add when aligned, partly cancel at quarters.
  const combined = Math.sqrt(moonPull ** 2 + sunPull ** 2 + 2 * moonPull * sunPull * cos(2 * elong));
  return {
    moonLon: norm(moonLon), moonLat, moonKm, sunLon: norm(sunLon), sunAU, elong,
    illum: (1 - cos(elong)) / 2, moonPull, sunPull, combined,
  };
}

export function phaseName(elong) {
  const names = ["New moon", "Waxing crescent", "First quarter", "Waxing gibbous", "Full moon", "Waning gibbous", "Last quarter", "Waning crescent"];
  return names[Math.round(elong / 45) % 8];
}
