// 3D map of the Bay: MapLibre terrain, an elevation-based flood fill, NOAA's
// mapped flood extents, and deck.gl columns for water height at the tide gauges.
/* global maplibregl, deck */

const STYLES = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
};
const DEM = {
  type: "raster-dem",
  tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
  tileSize: 256, maxzoom: 14, encoding: "terrarium",
  attribution: 'Elevation: <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen terrain tiles</a>',
};
const NOAA_TILES = (ft) =>
  `https://www.coast.noaa.gov/arcgis/rest/services/dc_slr/slr_${String(ft).replace(".", "_")}ft/MapServer/tile/{z}/{y}/{x}`;

const COLORS = {
  light: { ord: "rgba(37,125,224,0.42)", extra: "rgba(214,57,124,0.78)", col: [37, 125, 224], colHi: [214, 57, 124], building: "#d9dde3", sky: "#dfe9f5" },
  dark: { ord: "rgba(51,140,237,0.42)", extra: "rgba(226,77,139,0.8)", col: [51, 140, 237], colHi: [226, 77, 139], building: "#2c3138", sky: "#0b1220" },
};
const NONE = "rgba(0,0,0,0)";

export const PLACES = {
  bay: { name: "Whole Bay", center: [-122.27, 37.8], zoom: 9.4, pitch: 48, bearing: -18 },
  wave: { name: "Along the Bay", center: [-122.25, 37.78], zoom: 9.5, pitch: 62, bearing: 32 },
  manzanita: { name: "Mill Valley", center: [-122.5165, 37.8805], zoom: 14.6, pitch: 55, bearing: -30 },
  embarcadero: { name: "Embarcadero", center: [-122.3935, 37.7955], zoom: 15.2, pitch: 58, bearing: 40 },
  hwy37: { name: "Highway 37", center: [-122.42, 38.13], zoom: 11.6, pitch: 45, bearing: 0 },
  sfo: { name: "SFO and Foster City", center: [-122.33, 37.6], zoom: 11.6, pitch: 50, bearing: -30 },
  alviso: { name: "Alviso and South Bay", center: [-122.02, 37.45], zoom: 11.8, pitch: 50, bearing: 10 },
  oakland: { name: "Oakland airport", center: [-122.22, 37.72], zoom: 12.4, pitch: 50, bearing: 60 },
  coast: { name: "Open coast", center: [-122.47, 37.57], zoom: 10.5, pitch: 52, bearing: 62 },
  pacifica: { name: "Pacifica", center: [-122.492, 37.632], zoom: 14.1, pitch: 58, bearing: 78 },
  mossbeach: { name: "Moss Beach", center: [-122.516, 37.523], zoom: 14.3, pitch: 55, bearing: 60 },
  halfmoonbay: { name: "Half Moon Bay", center: [-122.474, 37.5], zoom: 13.4, pitch: 55, bearing: 25 },
};

// The tide wave's two routes from the Golden Gate, as [lng, lat, gaugeId?].
const ROUTES = [
  [[-122.466, 37.806, "9414290"], [-122.39, 37.815], [-122.335, 37.765, "9414750"], [-122.3, 37.68], [-122.22, 37.6], [-122.165, 37.53, "9414523"]],
  [[-122.466, 37.806, "9414290"], [-122.44, 37.86], [-122.415, 37.925, "9414863"], [-122.43, 37.985], [-122.375, 38.02, "9415056"], [-122.3, 38.055], [-122.22, 38.06], [-122.135, 38.04, "9415102"], [-122.04, 38.058, "9415144"]],
];
const COLUMN_SCALE = 1500; // vertical exaggeration of gauge columns
const COLUMN_BASE = 1.2; // metres below NAVD88 that columns start from

function km(a, b) {
  const x = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180) * 111.32, y = (b[1] - a[1]) * 110.57;
  return Math.hypot(x, y);
}

export class BayMap {
  constructor(el, { theme, gauges, onGauge, padding }) {
    this.theme = theme;
    this.gauges = gauges;
    this.byId = Object.fromEntries(gauges.map((g) => [g.id, g]));
    this.onGauge = onGauge;
    this.padding = padding;
    this.noaa = new Set();
    this.noaaShown = null;
    this.water = null;
    this.showColumns = true;
    this.map = new maplibregl.Map({
      container: el, style: STYLES[theme], ...PLACES.bay, maxPitch: 75, minZoom: 8, maxZoom: 16.5,
      maxBounds: [[-124.2, 36.6], [-120.6, 39.0]], attributionControl: { compact: true },
    });
    this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-left");
    this.map.scrollZoom.disable();
    this.ready = new Promise((res) => this.map.once("load", res));
    this.tuck = () => el.querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show");
    this.map.once("load", this.tuck);
    this.map.on("style.load", () => this._decorate());
    this.overlay = new deck.MapboxOverlay({ interleaved: true, layers: [] });
    this.map.addControl(this.overlay);
    this.map.on("zoomend", () => this._gaugeArgs && this.setGauges(...this._gaugeArgs));
    this._buildSpine();
    this._buildMarkers();
  }

  _decorate() {
    const map = this.map, c = COLORS[this.theme];
    const firstSymbol = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
    this.before = firstSymbol;
    map.addSource("dem", DEM);
    map.addSource("dem-fill", DEM);
    map.setTerrain({ source: "dem", exaggeration: 1.4 });
    try { map.setSky({ "sky-color": c.sky, "horizon-color": c.sky, "fog-color": c.sky, "sky-horizon-blend": 0.6, "horizon-fog-blend": 0.6, "fog-ground-blend": 0.2 }); } catch (e) { /* older renderer */ }
    map.addLayer({ id: "hills", type: "hillshade", source: "dem-fill", paint: { "hillshade-exaggeration": 0.25, "hillshade-shadow-color": this.theme === "dark" ? "#000" : "#5a6470" } }, firstSymbol);
    map.addLayer({ id: "flood", type: "color-relief", source: "dem-fill", paint: { "color-relief-color": this._expr(-50, 0), "color-relief-opacity": 1 } }, firstSymbol);
    const vsrc = Object.entries(map.getStyle().sources).find(([, s]) => s.type === "vector")?.[0];
    if (vsrc) {
      map.addLayer({
        id: "buildings-3d", type: "fill-extrusion", source: vsrc, "source-layer": "building", minzoom: 13,
        paint: {
          "fill-extrusion-color": c.building, "fill-extrusion-opacity": 0.85,
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        },
      }, firstSymbol);
    }
    this.noaa.clear();
    const shown = this.noaaShown; this.noaaShown = null;
    if (this.water) this.setWater(this.water.level, this.water.mhhw, true);
    this.setOfficial(shown);
    this.setMode(this.mode || "fill");
  }

  // Colour ramp over ground elevation (metres NAVD88): blue below the water,
  // pink for ground above the average high tide but below the water now.
  _expr(level, mhhw) {
    const c = COLORS[this.theme];
    const lo = Math.min(level, mhhw);
    const stops = [-500, c.ord, lo, c.ord];
    let top = lo;
    if (level > mhhw + 0.03) { stops.push(lo + 0.01, c.extra, level, c.extra); top = level; }
    stops.push(top + 0.012, NONE, 9000, NONE);
    return ["interpolate", ["linear"], ["elevation"], ...stops];
  }

  /** Water level and average high tide, both in metres NAVD88. */
  setWater(level, mhhw, force) {
    const prev = this.water;
    this.water = { level, mhhw };
    if (!this.map.getLayer("flood")) return;
    if (!force && prev && Math.abs(prev.level - level) < 0.008 && prev.mhhw === mhhw) { this.water = prev; return; }
    this.map.setPaintProperty("flood", "color-relief-color", this._expr(level, mhhw));
  }

  /** NOAA Sea Level Rise Viewer extent for water `ft` feet above MHHW (0 to 10 in half feet), or null. */
  setOfficial(ft) {
    const map = this.map;
    if (!map.getLayer("flood")) { this.noaaShown = ft; return; }
    if (ft != null && !this.noaa.has(ft)) {
      map.addSource(`noaa-${ft}`, { type: "raster", tiles: [NOAA_TILES(ft)], tileSize: 256, maxzoom: 15, attribution: 'Flood mapping: <a href="https://coast.noaa.gov/slr/">NOAA Sea Level Rise Viewer</a>' });
      map.addLayer({ id: `noaa-${ft}`, type: "raster", source: `noaa-${ft}`, paint: { "raster-opacity": 0.6, "raster-saturation": -0.35, "raster-fade-duration": 0 } }, "buildings-3d");
      this.noaa.add(ft);
    }
    for (const f of this.noaa) map.setLayoutProperty(`noaa-${f}`, "visibility", f === ft && this.mode !== "fill" ? "visible" : "none");
    this.noaaShown = ft;
  }

  setMode(mode) {
    this.mode = mode;
    if (!this.map.getLayer("flood")) return;
    this.map.setLayoutProperty("flood", "visibility", mode === "official" ? "none" : "visible");
    this.setOfficial(this.noaaShown);
  }

  setTheme(theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    this.map.setStyle(STYLES[theme]);
  }

  flyTo(key, opts = {}) {
    const p = PLACES[key];
    if (!p) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.tuck(); // keep the map credits folded away; the (i) button opens them
    // wide-area views need pulling back to fit a narrow phone screen
    const zoom = p.zoom - (this.map.getContainer().clientWidth < 500 && p.zoom < 12 ? 0.7 : 0);
    this.map.flyTo({ ...p, zoom, padding: this.padding(), duration: reduce ? 0 : 2600, essential: true, ...opts });
  }

  // ---- gauges -------------------------------------------------------------
  _buildSpine() {
    this.spine = [];
    for (const route of ROUTES) {
      // cumulative distance, then interpolate each ~1.3 km sample between its neighbouring gauges
      const d = [0];
      for (let i = 1; i < route.length; i++) d.push(d[i - 1] + km(route[i - 1], route[i]));
      const anchors = route.map((p, i) => ({ id: p[2], d: d[i] })).filter((a) => a.id);
      for (let s = 0; s <= d[d.length - 1]; s += 1.3) {
        let i = 1;
        while (i < d.length - 1 && d[i] < s) i++;
        const f = (s - d[i - 1]) / (d[i] - d[i - 1] || 1);
        const pos = [route[i - 1][0] + (route[i][0] - route[i - 1][0]) * f, route[i - 1][1] + (route[i][1] - route[i - 1][1]) * f];
        let k = 1;
        while (k < anchors.length - 1 && anchors[k].d < s) k++;
        const a = anchors[k - 1], b = anchors[k];
        this.spine.push({ position: pos, a: a.id, b: b.id, f: Math.max(0, Math.min(1, (s - a.d) / (b.d - a.d))) });
      }
    }
  }

  _buildMarkers() {
    this.markers = {};
    for (const g of this.gauges) {
      const el = document.createElement("div");
      el.className = "gauge-label";
      el.addEventListener("click", () => this.onGauge(g));
      this.markers[g.id] = { el, marker: new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat([g.lng, g.lat]).addTo(this.map) };
    }
  }

  /** levels: {gaugeId: {navd, above (m above local MHHW), text}}; selected gauge id. */
  setGauges(levels, selectedId) {
    const c = COLORS[this.theme];
    this._gaugeArgs = [levels, selectedId];
    const far = this.map.getZoom() < 12.3; // columns are a whole-Bay device; hide them up close
    for (const g of this.gauges) {
      const m = this.markers[g.id], l = levels[g.id];
      const html = `${g.name} <b>${l.text}</b>`;
      if (m.html !== html) { m.html = html; m.el.innerHTML = html; }
      m.el.classList.toggle("sel", g.id === selectedId);
      m.el.style.display = this.showColumns ? "" : "none";
    }
    if (!this.showColumns || !far) { this.overlay.setProps({ layers: [] }); return; }
    const data = this.spine.map((s) => {
      const A = levels[s.a], B = levels[s.b];
      return { position: s.position, h: A.navd + (B.navd - A.navd) * s.f, above: A.above + (B.above - A.above) * s.f };
    });
    const posts = this.gauges.filter((g) => levels[g.id].navd != null).map((g) => ({ position: [g.lng, g.lat], h: levels[g.id].navd, above: levels[g.id].above }));
    const tick = performance.now();
    const common = {
      extruded: true, diskResolution: 12, elevationScale: COLUMN_SCALE, material: false,
      getElevation: (d) => Math.max(0.02, d.h + COLUMN_BASE),
      getFillColor: (d) => (d.above > 0 ? c.colHi : c.col),
      updateTriggers: { getElevation: tick, getFillColor: tick },
    };
    this.overlay.setProps({
      layers: [
        new deck.ColumnLayer({ id: "spine", data, radius: 230, opacity: 0.5, ...common }),
        new deck.ColumnLayer({ id: "posts", data: posts, radius: 520, opacity: 0.95, ...common }),
      ],
    });
  }
}
