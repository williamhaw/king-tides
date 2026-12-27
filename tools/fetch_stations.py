#!/usr/bin/env python3
"""Fetch NOAA CO-OPS station metadata for Bay Area tide gauges into data/stations.json."""
import json, urllib.request, pathlib

BASE = "https://api.tidesandcurrents.noaa.gov/mdapi/prod/webapi/stations/"
STATIONS = [
    ("9415020", "Point Reyes"), ("9414290", "San Francisco"), ("9414806", "Sausalito"),
    ("9414750", "Alameda"), ("9414523", "Redwood City"), ("9414575", "Coyote Creek"),
    ("9414863", "Richmond"), ("9415056", "Pinole Point"), ("9415102", "Martinez"),
    ("9415144", "Port Chicago"), ("9414131", "Pillar Point"),
]

def get(path):
    with urllib.request.urlopen(BASE + path, timeout=30) as r:
        return json.load(r)

out = []
for sid, label in STATIONS:
    meta = get(f"{sid}.json")["stations"][0]
    har = get(f"{sid}/harcon.json?units=metric")["HarmonicConstituents"]
    dat = get(f"{sid}/datums.json?units=metric")
    d = {x["name"]: x["value"] for x in dat["datums"]}
    try:
        fl = get(f"{sid}/floodlevels.json?units=metric")
    except Exception:
        fl = {}
    out.append({
        "id": sid, "name": label, "lat": meta["lat"], "lng": meta["lng"],
        "epoch": dat.get("epoch"),
        # all datums in metres above station datum
        "datums": {k: d.get(k) for k in ("MHHW", "MHW", "MSL", "MLLW", "NAVD88")},
        "flood": {k: fl.get(k) for k in ("nos_minor", "nos_moderate", "nos_major")},
        "constituents": [[h["name"], h["amplitude"], h["phase_GMT"], h["speed"]] for h in har],
    })
    print(sid, label, out[-1]["datums"], out[-1]["flood"])

pathlib.Path(__file__).resolve().parent.parent.joinpath("data/stations.json").write_text(json.dumps(out, separators=(",", ":")))
