"""Rebuilds src/data/airports.json from OurAirports (public domain, https://ourairports.com/data/).

Keeps airports with an IATA code and scheduled passenger service.
Row: [code, name, city, country, size (0 large, 1 medium, 2 small), lat, lon]. Run: python scripts/build-airports.py
"""
import csv, io, json, os, urllib.request

BASE = "https://davidmegginson.github.io/ourairports-data"
OUT = os.path.join(os.path.dirname(__file__), "..", "src", "data", "airports.json")


def fetch(name):
    with urllib.request.urlopen(f"{BASE}/{name}") as r:
        return list(csv.DictReader(io.StringIO(r.read().decode("utf-8"))))


countries = {c["code"]: c["name"] for c in fetch("countries.csv")}
rank = {"large_airport": 0, "medium_airport": 1, "small_airport": 2}
rows = []
for a in fetch("airports.csv"):
    code = (a["iata_code"] or "").strip().upper()
    if len(code) != 3 or not code.isalpha() or a["scheduled_service"] != "yes" or a["type"] not in rank:
        continue
    rows.append([code, a["name"].strip(), (a["municipality"] or "").strip(), countries.get(a["iso_country"], a["iso_country"]), rank[a["type"]], round(float(a["latitude_deg"]), 2), round(float(a["longitude_deg"]), 2)])

# One entry per code, preferring the bigger airport; then sort big airports first.
best = {}
for r in rows:
    if r[0] not in best or r[4] < best[r[0]][4]:
        best[r[0]] = r
out = sorted(best.values(), key=lambda r: (r[4], r[0]))
with open(OUT, "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
print(f"wrote {len(out)} airports to {os.path.normpath(OUT)}")
