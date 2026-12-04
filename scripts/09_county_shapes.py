"""County outlines for the clickable "browse by county" map, built from our own county definitions.

Every live postcode (NSPL) is placed in a ~4 km grid cell; each cell goes to the county most of its postcodes
belong to (via postcode district -> territory -> county); cells are merged into one smoothed outline per county.
Writes public/counties.geojson (small: simplified, 3 decimal places).
"""
import json, os, re, zipfile, unicodedata
import pandas as pd
from shapely.geometry import box, mapping
from shapely.ops import unary_union

RAW = os.environ.get("RAW", "data/raw")
B = "data/build"
lock = pd.read_csv(f"{B}/territory_districts_lock.csv", dtype=str)
terr = pd.read_csv(f"{B}/territories.csv", dtype=str)
dcol = "district" if "district" in lock.columns else lock.columns[0]
tcol = "territory_id" if "territory_id" in lock.columns else lock.columns[1]
county_of = dict(zip(lock[dcol], lock[tcol].map(dict(zip(terr.territory_id, terr.county)))))

frames = []
with zipfile.ZipFile(f"{RAW}/nspl.zip") as z:
    for n in z.namelist():
        if n.startswith("Data/multi_csv/") and n.endswith(".csv"):
            d = pd.read_csv(z.open(n), usecols=["pcds", "doterm", "lat", "long"], dtype={"pcds": str})
            frames.append(d[d.doterm.isna()][["pcds", "lat", "long"]])
pc = pd.concat(frames, ignore_index=True)
pc = pc[(pc.lat > 49) & (pc.lat < 61)]
pc["county"] = pc.pcds.str.split(" ").str[0].map(county_of)
pc = pc.dropna(subset=["county"])

DLAT, DLON = 0.036, 0.06
pc["gy"] = (pc.lat // DLAT).astype(int)
pc["gx"] = (pc.long // DLON).astype(int)
cell = pc.groupby(["gy", "gx"]).county.agg(lambda s: s.value_counts().index[0]).reset_index()
print("cells", len(cell))

def slugify(t):
    t = unicodedata.normalize("NFD", t)
    t = "".join(c for c in t if unicodedata.category(c) != "Mn").lower().replace("&", "and")
    t = re.sub(r"['’]", "", t)
    return re.sub(r"[^a-z0-9]+", "-", t).strip("-")

feats = []
for county, g in cell.groupby("county"):
    shape = unary_union([box(x * DLON, y * DLAT, (x + 1) * DLON, (y + 1) * DLAT) for y, x in zip(g.gy, g.gx)])
    shape = shape.buffer(0.02, join_style=1).buffer(-0.02, join_style=1).simplify(0.012, preserve_topology=True)
    geo = json.loads(json.dumps(mapping(shape)), parse_float=lambda f: round(float(f), 3))
    feats.append({"type": "Feature", "properties": {"n": county, "s": slugify(county)}, "geometry": geo})
os.makedirs("public", exist_ok=True)
json.dump({"type": "FeatureCollection", "features": feats}, open("public/counties.geojson", "w"), separators=(",", ":"))
print("counties", len(feats), os.path.getsize("public/counties.geojson") // 1024, "KB")
