#!/usr/bin/env python3
"""Refresh data/cache.json: a snapshot of the live data the page would otherwise
fetch from NOAA and Open-Meteo on every visit.

  waves     hourly wave height and period off Half Moon Bay (Open-Meteo marine
            model). Older hours are kept from the previous snapshot, so history
            survives past the model's 92-day window.
  observed  6-minute measured water levels (metres above MLLW) at the San
            Francisco gauge, for the days around each king tide in KINGS and
            for the last three days.

The page uses the snapshot when it is fresh enough and falls back to the live
services when it is not, so running this more often means fewer live calls.
Run from the repository root: python3 tools/refresh_cache.py
"""
import json, pathlib, time, urllib.parse, urllib.request
from datetime import datetime, timezone

OUT = pathlib.Path(__file__).resolve().parent.parent / "data" / "cache.json"
STATIONS = ["9414290"]                     # San Francisco
UNMEASURED = ["9414131"]                   # Pillar Point: NOAA publishes predictions only, so the page need not ask
KINGS = ["2026-11-25", "2026-12-24", "2027-01-21"]  # this season's king tides (Pacific dates)
HOUR, DAY, STEP = 3600_000, 86400_000, 360_000
WAVES = ("https://marine-api.open-meteo.com/v1/marine?latitude=37.5&longitude=-122.55"
         "&hourly=wave_height,wave_period&past_days=92&forecast_days=8&timezone=GMT")
NOAA = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?"


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "king-tides-cache"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def ms(s):
    return int(datetime.fromisoformat(s.replace(" ", "T")).replace(tzinfo=timezone.utc).timestamp() * 1000)


def waves(old):
    h = get(WAVES)["hourly"]
    t0 = ms(h["time"][0])
    hs, ps = h["wave_height"], h["wave_period"]
    if old and old["t0"] < t0:  # keep the hours the model no longer serves
        keep = (t0 - old["t0"]) // HOUR
        hs, ps, t0 = old["h"][:keep] + hs, old["p"][:keep] + ps, old["t0"]
    return {"t0": t0, "step": HOUR, "h": hs, "p": ps}


def spans(now):
    """Merged [start, end] ranges to hold: each king tide's day with a margin, and the last three days."""
    out = [[now - 3 * DAY, now]]
    for d in KINGS:
        noon = ms(d + " 20:00")  # about midday Pacific
        if noon - 2 * DAY < now:
            out.append([noon - 2 * DAY - 12 * HOUR, min(noon + 2 * DAY + 12 * HOUR, now)])
    out.sort()
    merged = [out[0]]
    for a, b in out[1:]:
        if a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    return merged


def observed(station, a, b):
    fmt = lambda t: datetime.fromtimestamp(t / 1000, timezone.utc).strftime("%Y%m%d %H:%M")
    q = urllib.parse.urlencode({
        "begin_date": fmt(a), "end_date": fmt(b), "station": station, "product": "water_level",
        "datum": "MLLW", "time_zone": "gmt", "units": "metric", "format": "json",
        "application": "king-tides-page"})
    rows = [(ms(r["t"]), float(r["v"])) for r in get(NOAA + q).get("data", []) if r["v"] != ""]
    if not rows:
        return None
    t0 = rows[0][0]
    v = [None] * ((rows[-1][0] - t0) // STEP + 1)
    for t, x in rows:
        v[(t - t0) // STEP] = x
    return {"t0": t0, "step": STEP, "v": v}


def main():
    now = int(time.time() * 1000) // STEP * STEP
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    out = {"fetched": now, "waves": waves(old.get("waves")), "observed": {}, "unmeasured": UNMEASURED}
    for s in STATIONS:
        segs = [x for x in (observed(s, a, b) for a, b in spans(now)) if x]
        out["observed"][s] = segs or old.get("observed", {}).get(s, [])  # keep the last good copy through a NOAA outage
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"wrote {OUT.name}: {OUT.stat().st_size} bytes,",
          f"{len(out['waves']['h'])} wave hours,",
          {s: [len(x['v']) for x in v] for s, v in out["observed"].items()})


if __name__ == "__main__":
    main()
