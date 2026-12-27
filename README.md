# King tides in San Francisco Bay

An interactive page about how king tides work in San Francisco Bay, what they flood, and how sea level rise turns them into ordinary high tides. It opens as a scroll-driven story and ends in a free explorer.

## Run it

It is plain static files with no build step. Serve the folder with any web server:

```bash
python3 -m http.server 8765
```

Then open http://localhost:8765. Opening `index.html` straight from disk will not work, because browsers block module scripts and `fetch` on `file://`.

## Publish on GitHub Pages

Push this folder to a GitHub repository, then in the repository's Settings → Pages choose "Deploy from a branch", pick the branch and the `/ (root)` folder. No keys or secrets are needed.

## What is in here

| Path | What it does |
|---|---|
| `index.html` | Page structure and the story text |
| `css/style.css` | Layout and the light and dark themes (follows the system setting) |
| `js/tide.js` | Tide prediction from harmonic constituents, plus low-precision Sun and Moon positions |
| `js/map.js` | MapLibre 3D terrain, the elevation flood fill, NOAA flood overlay, deck.gl gauge columns |
| `js/space.js` | three.js Earth, Moon and Sun diagram |
| `js/charts.js` | The day, year and century timeline (d3) |
| `js/main.js` | State, story steps, explorer controls |
| `data/stations.json` | Constituents, datums and flood levels for ten Bay Area NOAA gauges, including Pillar Point Harbor on the open coast |
| `data/slr.json` | NOAA 2022 sea level scenarios for San Francisco |
| `vendor/tide-predictor.js` | [Neaps tide-predictor](https://github.com/openwatersio/neaps) 0.11.0 (MIT), used for astronomical arguments and nodal corrections |
| `tools/fetch_stations.py` | Re-downloads `data/stations.json` from NOAA |

## Data and method

- **Predictions** are computed in the browser from NOAA's published constituents. Checked against NOAA's own predictions for December 2026 and January 2045, highs and lows agree to within about 5 cm and 4 minutes.
- **Observed water levels** come from the NOAA CO-OPS Data API. The page first looks in `data/cache.json`, a snapshot holding the San Francisco gauge's readings for the days around each king tide and the last three days, and only calls NOAA for other gauges, other dates, or when the snapshot is more than 90 minutes behind. If the call fails the page shows predictions only.
- **Wave heights** on the open coast come from Open-Meteo's marine forecast model for a point off Half Moon Bay. The page uses the copy in `data/cache.json` when it is under 12 hours old and otherwise fetches a fresh one. They describe open water rather than the beach, and are not a road or surf forecast. If neither is available the coast steps show the tide alone.
- **Refreshing the snapshot:** run `python3 tools/refresh_cache.py` and commit `data/cache.json`. The fresher the snapshot, the fewer visitors call NOAA and Open-Meteo directly.
- **Elevation flood fill** colours ground lower than the water level at the selected gauge, using Mapzen terrain tiles. It ignores levees, tide gates and whether water can reach a place, and it applies one gauge's water level to the whole map. It is illustrative, not a flood forecast.
- **NOAA overlay** shows the Sea Level Rise Viewer layer nearest to the selected water level, in half-foot steps above average high tide (MHHW).
- **Sea level rise** is added on top of today's tides, measured from the current year on the chosen NOAA 2022 scenario. Tidal datums are the 1983-2001 epoch.
- **Flood days** in the century chart count days when the predicted tide alone, plus sea level rise, passes NOAA's minor flood level. Weather is not included, so real counts today are higher.
- The Sun and Moon diagram compresses distances and exaggerates their changes so they are visible.

Libraries are bundled in `vendor/` (see `vendor/README.md`): MapLibre GL JS, deck.gl, d3 and three.js. Basemap by OpenFreeMap and OpenStreetMap contributors.

## Licence

The code in this repository is released under the [MIT licence](LICENSE). The vendored tide library in `vendor/` keeps its own MIT licence, and the data, map tiles and forecasts belong to the sources listed above.
