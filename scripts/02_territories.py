"""Step 2: draft territories from postcode districts (England & Wales first pass).

Method
  1. Seeds = towns (built-up areas) with enough private rented homes to support a clerk.
     A small seed close to a much bigger one is absorbed (Knaresborough into Harrogate).
  2. Every postcode district joins the seed its homes mostly sit in, else the nearest seed
     within REACH_KM. Districts beyond reach become rural and are grouped by council area.
  3. Territories that are too big for one clerk are split into compass-named parts
     (Birmingham North, Birmingham South...). Rural council areas too big are split the same way.
  4. Town pages: every built-up area with at least PAGE_MIN_PRS private rented homes,
     attached to the territory holding most of its households.

Outputs (data/build): territories.csv, territory_districts.csv, towns.csv
"""
import math
import os

import numpy as np
import pandas as pd
from sklearn.cluster import KMeans

RAW = os.environ.get("RAW", os.path.join(os.path.dirname(__file__), "..", "data", "raw"))
B = os.path.join(os.path.dirname(__file__), "..", "data", "build")

SEED_MIN_PRS = 1500       # a town needs this many private rented homes to anchor a territory
ABSORB_RATIO = 3          # a seed this many times bigger swallows a small one nearby
ABSORB_SMALL_PRS = 4000
ABSORB_KM = 10
REACH_KM = 18             # districts further than this from any seed are rural
SPLIT_PRS = 22000         # territories above this are split
TARGET_PRS = 15000        # size of each part when splitting
RURAL_TARGET_PRS = 6000   # rural zones per council area
PAGE_MIN_PRS = 250

d = pd.read_csv(os.path.join(B, "district_profile.csv"))
bua = pd.read_csv(os.path.join(B, "bua_profile.csv"))
oa = pd.read_csv(os.path.join(B, "oa_profile.csv"), usecols=["oa", "district", "bua", "households"])
doc = os.path.join(RAW, "Documents")
lad_names = pd.read_csv(os.path.join(doc, "LAD Local Authority District names and codes UK as at 04_25.csv"),
                        encoding="utf-8-sig", usecols=[0, 1], names=["lad", "lad_name"], header=0)
cty_names = pd.read_csv(os.path.join(doc, "CTY County names and codes UK as at 05_25_NSPL.csv"),
                        encoding="utf-8-sig", usecols=[0, 1], names=["cty", "cty_name"], header=0)
lad_name = dict(zip(lad_names.lad, lad_names.lad_name))
cty_name = dict(zip(cty_names.cty, cty_names.cty_name))


# Ceremonial counties for England (from the ONS Index of Place Names' lieutenancy areas),
# familiar county names (principal areas) for Wales.
ipn = pd.read_csv(os.path.join(RAW, "IPN_GB_2024.csv"), encoding="latin-1", low_memory=False, dtype=str,
                  usecols=["lad23cd", "ctyltnm", "ctry23nm"])
ipn = ipn[ipn.ctry23nm == "England"].dropna(subset=["ctyltnm"])
ceremonial = ipn.groupby("lad23cd").ctyltnm.agg(lambda s: s.mode().iat[0]).to_dict()
FIX = {"Durham": "County Durham", "Tyne & Wear": "Tyne and Wear", "Berwickshire": "Northumberland",
       "Dumfries": "Cumbria", "City and County of the City of L": "Greater London"}
rgn_names = pd.read_csv(os.path.join(doc, "RGN Region names and codes EN as at 05_25.csv"),
                        encoding="utf-8-sig", usecols=[0, 1], names=["rgn", "rgn_name"], header=0)
rgn_name = dict(zip(rgn_names.rgn, rgn_names.rgn_name))


def county_of(row):
    lad = str(row.lad)
    if lad.startswith("W"):
        return lad_name.get(lad, lad)
    if str(row.rgn) == "E12000007":
        return "Greater London"
    c = ceremonial.get(lad)
    if c:
        return FIX.get(c, c)
    c = cty_name.get(row.cty)
    if isinstance(c, str) and c.strip() and "(pseudo)" not in c:
        return c
    return lad_name.get(lad, lad)


def region_of(row):
    return "Wales" if str(row.lad).startswith("W") else rgn_name.get(row.rgn, "England")


def km(lat1, lon1, lat2, lon2):
    x = (np.radians(lon2) - math.radians(lon1)) * math.cos(math.radians((lat1 + np.mean(lat2)) / 2))
    y = np.radians(lat2) - math.radians(lat1)
    return 6371 * np.sqrt(x * x + y * y)


# --- 1. seeds ----------------------------------------------------------------
seeds = bua[bua.private_rented >= SEED_MIN_PRS].sort_values("private_rented", ascending=False).copy()
seeds["absorbed_into"] = None
big = seeds.reset_index(drop=True)
for i, s in big.iterrows():
    if s.private_rented >= ABSORB_SMALL_PRS:
        continue
    bigger = big[(big.private_rented >= ABSORB_RATIO * s.private_rented) & big.absorbed_into.isna()]
    if bigger.empty:
        continue
    dist = km(s.lat, s.long, bigger.lat.values, bigger.long.values)
    j = int(np.argmin(dist))
    if dist[j] <= ABSORB_KM:
        big.at[i, "absorbed_into"] = bigger.iloc[j].bua
seeds = big
active = seeds[seeds.absorbed_into.isna()].set_index("bua")
alias = dict(zip(seeds.bua, seeds.absorbed_into.fillna(seeds.bua)))
print("seed towns", len(seeds), "active after absorbing", len(active))

# --- 2. assign districts -------------------------------------------------------
dist_bua = oa.dropna(subset=["district"]).groupby(["district", "bua"]).households.sum().reset_index()
dist_bua["seed"] = dist_bua.bua.map(alias)
seed_share = dist_bua.dropna(subset=["seed"]).groupby(["district", "seed"]).households.sum().reset_index()
seed_share = seed_share.sort_values("households", ascending=False).drop_duplicates("district")
seed_share = seed_share.merge(d[["district", "households"]], on="district", suffixes=("", "_tot"))
direct = seed_share[seed_share.households >= 0.3 * seed_share.households_tot].set_index("district").seed

assign = {}
for r in d.itertuples():
    if r.district in direct.index:
        assign[r.district] = direct[r.district]
        continue
    dist = km(r.lat, r.long, active.lat.values, active.long.values)
    j = int(np.argmin(dist))
    assign[r.district] = active.index[j] if dist[j] <= REACH_KM else None
d["seed"] = d.district.map(assign)
d["county"] = d.apply(county_of, axis=1)
d["region"] = d.apply(region_of, axis=1)
d["lad_name"] = d.lad.map(lad_name)


# --- 3. territories --------------------------------------------------------------
def compass(dlat, dlon):
    if abs(dlat) < 0.01 and abs(dlon) < 0.01:
        return "Central"
    ang = math.degrees(math.atan2(dlat, dlon * 0.62))
    names = ["East", "North East", "North", "North West", "West", "South West", "South", "South East"]
    return names[int(((ang + 22.5) % 360) // 45)]


def split(frame, base_name, target):
    k = max(2, math.ceil(frame.private_rented.sum() / target))
    k = min(k, len(frame))
    xy = np.c_[frame.lat.values, frame.long.values * 0.62]
    km_ = KMeans(n_clusters=k, n_init=10, random_state=1).fit(xy, sample_weight=frame.private_rented.clip(lower=1))
    labels = km_.labels_
    clat, clon = np.average(frame.lat, weights=frame.households), np.average(frame.long, weights=frame.households)
    names = {}
    for c in range(k):
        part = frame[labels == c]
        plat, plon = np.average(part.lat, weights=part.households), np.average(part.long, weights=part.households)
        n = compass(plat - clat, plon - clon)
        names[c] = n
    seen = {}
    for c, n in list(names.items()):
        seen.setdefault(n, []).append(c)
    for n, cs in seen.items():
        if len(cs) > 1:
            for i, c in enumerate(cs, 1):
                names[c] = f"{n} {i}"
    return [f"{base_name} {names[l]}" for l in labels]


rows = []
d["territory"] = None
d["ttype"] = None
for seed, grp in d[d.seed.notna()].groupby("seed"):
    name = active.loc[seed, "bua_name"]
    london = (grp.rgn == "E12000007").mean() > 0.5
    ttype = "metro district" if london else "city or town"
    if grp.private_rented.sum() > SPLIT_PRS and len(grp) > 1:
        labels = split(grp, name, TARGET_PRS)
        d.loc[grp.index, "territory"] = labels
        d.loc[grp.index, "ttype"] = "metro district"
    else:
        d.loc[grp.index, "territory"] = name
        d.loc[grp.index, "ttype"] = ttype

rural = d[d.seed.isna()]
for lad, grp in rural.groupby("lad"):
    base = lad_name.get(lad, lad)
    if grp.private_rented.sum() > 1.6 * RURAL_TARGET_PRS and len(grp) > 1:
        labels = split(grp, f"Rural {base}", RURAL_TARGET_PRS)
    else:
        labels = [f"Rural {base}"] * len(grp)
    d.loc[grp.index, "territory"] = labels
    d.loc[grp.index, "ttype"] = "rural zone"

# Make names unique only where two different places share one (Newport in Wales and on the
# Isle of Wight). A territory that simply crosses a council boundary keeps one name.
d["gkey"] = d.seed.fillna("rural:" + d.lad.astype(str))
dup = d.groupby("territory").gkey.nunique()
for t in dup[dup > 1].index:
    for g, grp in d[d.territory == t].groupby("gkey"):
        d.loc[grp.index, "territory"] = f"{t} ({grp.county.mode().iat[0]})"

d["territory_id"] = d.territory.str.lower().str.replace(r"[^a-z0-9]+", "-", regex=True).str.strip("-")
d[["district", "territory_id", "territory", "ttype", "county", "lad_name", "households", "private_rented",
   "lat", "long"]].to_csv(os.path.join(B, "territory_districts.csv"), index=False)

t = d.groupby(["territory_id", "territory", "ttype"]).agg(
    county=("county", lambda s: s.mode().iat[0]),
    region=("region", lambda s: s.mode().iat[0]),
    council=("lad_name", lambda s: ", ".join(sorted(set(s.dropna())))),
    districts=("district", lambda s: " ".join(sorted(s))),
    n_districts=("district", "size"),
    households=("households", "sum"),
    private_rented=("private_rented", "sum"),
    lat=("lat", "mean"), long=("long", "mean"),
).reset_index()
t["prs_pct"] = (100 * t.private_rented / t.households).round(1)

# --- 4. town pages -------------------------------------------------------------------
towns = bua[bua.private_rented >= PAGE_MIN_PRS].copy()
bua_terr = oa.merge(d[["district", "territory_id"]], on="district").groupby(["bua", "territory_id"]) \
    .households.sum().reset_index().sort_values("households", ascending=False).drop_duplicates("bua")
towns = towns.merge(bua_terr[["bua", "territory_id"]], on="bua", how="left")
towns["county"] = towns.apply(county_of, axis=1)
towns["region"] = towns.apply(region_of, axis=1)
towns["prs_pct"] = (100 * towns.private_rented / towns.households).round(1)
towns["student_pct"] = (100 * towns.students / towns.residents16).round(1)
towns["flats_pct"] = (100 * towns.flats / towns.households).round(1)
towns["terraced_pct"] = (100 * towns.terraced / towns.households).round(1)
towns = towns.rename(columns={"bua_name": "town"})
towns[["bua", "town", "territory_id", "county", "region", "households", "private_rented", "prs_pct", "social_rented",
       "student_pct", "flats_pct", "terraced_pct", "lat", "long"]] \
    .to_csv(os.path.join(B, "towns.csv"), index=False)

pages = towns.groupby("territory_id").town.apply(lambda s: ", ".join(s)).rename("town_pages")
t = t.merge(pages, on="territory_id", how="left")
t["n_town_pages"] = t.town_pages.fillna("").apply(lambda s: len([x for x in s.split(", ") if x]))
t.sort_values(["county", "territory"]).to_csv(os.path.join(B, "territories.csv"), index=False)

print("territories", len(t), t.ttype.value_counts().to_dict())
print("town pages", len(towns))
print(t.private_rented.describe().round(0).to_dict())
