"""Per-page data profiles for the content writer.

For every page in data/build/pages.json (towns and neighbourhoods), gathers:
  - Census 2021 tenure and accommodation type (town: its built-up area; neighbourhood: its postcode districts)
  - VOA CTSOP 4.1 build period, weighted across the MSOAs the page's postcodes fall in
  - ONS Price Index of Private Rents, latest month, for the page's local authority
  - National park, rural/urban class and travel-to-work area from the NSPL
  - The nearest other pages, with distance and compass direction
Writes data/build/page_profiles.json.

Run: RAW=/home/claude/rawdata python3 scripts/05_profiles.py
"""
import json, math, os, zipfile, io
import pandas as pd

RAW = os.environ.get("RAW", "data/raw")
B = "data/build"
pages = json.load(open(f"{B}/pages.json"))

# ---------- NSPL: live E&W postcodes with MSOA, BUA, park, RUC, TTWA ----------
cols = ["pcds", "doterm", "lat", "long", "msoa21cd", "bua26cd", "npark16cd", "ruc21ind", "ttwa15cd", "lad26cd", "ctry26cd"]
frames = []
with zipfile.ZipFile(f"{RAW}/nspl.zip") as z:
    for n in z.namelist():
        if n.startswith("Data/multi_csv/") and n.endswith(".csv"):
            d = pd.read_csv(z.open(n), usecols=cols, dtype=str)
            d = d[d.doterm.isna() & d.ctry26cd.isin(["E92000001", "W92000004", "S92000003", "N92000002"])]
            frames.append(d.drop(columns=["doterm"]))
    parks = pd.read_csv(z.open("Documents/NPARK National Park names and codes GB as at 03_23.csv"), dtype=str)
    ttwa = pd.read_csv(z.open("Documents/TTWA Travel to Work Area names and codes UK as at 12_11 v5.csv"), dtype=str)
pc = pd.concat(frames, ignore_index=True)
pc["district"] = pc.pcds.str.split(" ").str[0]
pc["lat"] = pd.to_numeric(pc.lat, errors="coerce"); pc["long"] = pd.to_numeric(pc.long, errors="coerce")
park_name = dict(zip(parks.iloc[:, 0], parks.iloc[:, 1]))
ttwa_name = dict(zip(ttwa.iloc[:, 0], ttwa.iloc[:, 1]))
print("postcodes", len(pc))

# ---------- CTSOP build period by MSOA (all bands) ----------
with zipfile.ZipFile(f"{RAW}/ctsop41.zip") as z:
    name = [n for n in z.namelist() if n.endswith(".csv")][0]
    ct_all = pd.read_csv(z.open(name), dtype=str)
ct = ct_all[(ct_all.geography == "MSOA") & (ct_all.band == "All")].copy()
bp = [c for c in ct.columns if c.startswith("bp_")]
for c in bp + ["all_properties"]:
    ct[c] = pd.to_numeric(ct[c].replace({"-": "0", "..": "0"}), errors="coerce").fillna(0)
groups = {
    "pre1919": ["bp_pre_1900", "bp_1900_1918"],
    "pre1900": ["bp_pre_1900"],
    "interwar": ["bp_1919_1929", "bp_1930_1939"],
    "postwar": ["bp_1945_1954", "bp_1955_1964", "bp_1965_1972"],
    "late20": ["bp_1973_1982", "bp_1983_1992", "bp_1993_1999"],
    "new2000": [c for c in bp if c[3:7].isdigit() and int(c[3:7]) >= 2000],
    "new2015": [c for c in bp if c[3:7].isdigit() and len(c) == 7 and int(c[3:7]) >= 2015],
}
age = pd.DataFrame({"msoa": ct.ecode})
for g, cs in groups.items():
    age[g] = ct[cs].sum(axis=1).values
age["known"] = ct[[c for c in bp if c != "bp_unkw"]].sum(axis=1).values
age = age.set_index("msoa")

# ---------- CTSOP council tax bands by MSOA (England and Wales; Wales has band I) ----------
BANDS = list("ABCDEFGHI")
cb = ct_all[(ct_all.geography == "MSOA") & ct_all.band.isin(BANDS)].copy()
cb["n"] = pd.to_numeric(cb.all_properties.replace({"-": "0", "..": "0"}), errors="coerce").fillna(0)
bands = cb.pivot_table(index="ecode", columns="band", values="n", aggfunc="sum").reindex(columns=BANDS).fillna(0)

def build_bands(sub):
    """Council tax band shares (%) for the homes around a page, weighted by how many of its postcodes sit in each MSOA."""
    w = sub.msoa21cd.value_counts()
    b = bands.reindex(w.index).dropna(how="all").fillna(0)
    if b.empty:
        return None
    # Each MSOA counts in proportion to the page's postcodes there, scaled to its own stock mix.
    share = b.div(b.sum(axis=1).replace(0, 1), axis=0).mul(w.reindex(b.index), axis=0).sum()
    tot = share.sum()
    if tot <= 0:
        return None
    return {k: round(100 * v / tot, 1) for k, v in share.items()}

def build_age(sub):
    w = sub.msoa21cd.value_counts()
    a = age.reindex(w.index).fillna(0).mul(w, axis=0).sum()
    if a.known <= 0:
        return None
    return {g: round(100 * a[g] / a.known, 1) for g in groups}

# ---------- Rents by local authority ----------
rents = pd.read_csv(f"{RAW}/rents_latest.csv", dtype=str)
rents = rents.set_index("Area code")
# Scotland publishes rents by Broad Rental Market Area (S33...), not council: map each council to its BRMA.
SCOT_BRMA = {"Aberdeen City": "Aberdeen and Shire", "Aberdeenshire": "Aberdeen and Shire", "Argyll and Bute": "Argyll and Bute",
    "East Ayrshire": "Ayrshires", "North Ayrshire": "Ayrshires", "South Ayrshire": "Ayrshires", "Dumfries and Galloway": "Dumfries and Galloway",
    "Dundee City": "Dundee and Angus", "Angus": "Dundee and Angus", "East Dunbartonshire": "East Dunbartonshire", "Fife": "Fife",
    "Stirling": "Forth Valley", "Falkirk": "Forth Valley", "Clackmannanshire": "Forth Valley", "Glasgow City": "Greater Glasgow",
    "East Renfrewshire": "Greater Glasgow", "Highland": "Highland and Islands", "Moray": "Highland and Islands",
    "Na h-Eileanan Siar": "Highland and Islands", "Orkney Islands": "Highland and Islands", "Shetland Islands": "Highland and Islands",
    "City of Edinburgh": "Lothian", "Midlothian": "Lothian", "East Lothian": "Lothian", "North Lanarkshire": "North Lanarkshire",
    "Perth and Kinross": "Perth and Kinross", "Renfrewshire": "Renfrewshire/Inverclyde", "Inverclyde": "Renfrewshire/Inverclyde",
    "Scottish Borders": "Scottish Borders", "South Lanarkshire": "South Lanarkshire", "West Dunbartonshire": "West Dunbartonshire",
    "West Lothian": "West Lothian"}
with zipfile.ZipFile(f"{RAW}/nspl.zip") as z:
    ladn = pd.read_csv(z.open("Documents/LAD Local Authority District names and codes UK as at 04_25.csv"), dtype=str, encoding="utf-8-sig")
LADNAME = dict(zip(ladn.iloc[:, 0], ladn.iloc[:, 1]))
BRMA = {r["Area name"]: code for code, r in rents.iterrows() if str(code).startswith("S33")}
def rent_for(lad):
    if str(lad).startswith("S"):
        lad = BRMA.get(SCOT_BRMA.get(LADNAME.get(lad, ""), ""), lad)
    if lad not in rents.index:
        return None
    r = rents.loc[lad]
    def n(c):
        try:
            return int(round(float(r[c])))
        except Exception:
            return None
    return {"area": r["Area name"], "all": n("Rental price"), "b1": n("Rental price one bed"), "b2": n("Rental price two bed"),
            "b3": n("Rental price three bed"), "b4": n("Rental price four or more bed"),
            "change": round(float(r["Annual change"]), 1) if str(r["Annual change"]) not in ("[z]", "[x]", "nan") else None}

# ---------- Census profiles ----------
bua = pd.read_csv(f"{B}/bua_profile.csv").set_index("bua")
dist = pd.read_csv(f"{B}/district_profile.csv").set_index("district")
CEN = ["households", "owned", "owned_outright", "owned_mortgage", "shared_ownership", "social_rented", "private_rented",
       "rent_free", "detached", "semi", "terraced", "flats", "flats_purpose", "flats_converted", "caravan", "residents16", "students"]

def census_shares(row):
    h = row["households"] or 1
    out = {k: int(row[k]) for k in CEN}
    for k in CEN[1:15]:
        out[k + "_pct"] = round(100 * row[k] / h, 1)
    out["students_pct"] = round(100 * row["students"] / max(row["residents16"], 1), 1)
    return out

# ---------- Nearest pages ----------
def bearing(a, b):
    dy = b["lat"] - a["lat"]
    dx = (b["long"] - a["long"]) * math.cos(math.radians(a["lat"]))
    ang = (math.degrees(math.atan2(dx, dy)) + 360) % 360
    return ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][int((ang + 22.5) // 45) % 8]

def km(a, b):
    dy = (b["lat"] - a["lat"]) * 111.2
    dx = (b["long"] - a["long"]) * 111.2 * math.cos(math.radians(a["lat"]))
    return math.hypot(dx, dy)

pc_by_bua = dict(tuple(pc.groupby("bua26cd")))
pc_by_district = dict(tuple(pc.groupby("district")))
eng = {g: None for g in groups}
nat = build_age(pc)

profiles = {}
for p in pages:
    if p["kind"] == "town" and p["code"] in bua.index:
        sub = pc_by_bua.get(p["code"])
        cen = census_shares(bua.loc[p["code"]])
        lad = bua.loc[p["code"]].lad
    else:
        ds = p["districts"] or p["tDistricts"]
        sub = pd.concat([pc_by_district[d] for d in ds if d in pc_by_district]) if ds else None
        rows = dist.reindex([d for d in ds if d in dist.index])
        cen = census_shares(rows[CEN].sum()) if len(rows) else None
        lad = sub.lad26cd.mode().iloc[0] if sub is not None and len(sub) else None
    prof = {"census": cen, "bands": None, "age": None, "rent": None, "park": None, "ruc": None, "ttwa": None, "postcodes": 0, "districts": []}
    if sub is not None and len(sub):
        prof["postcodes"] = int(len(sub))
        prof["age"] = build_age(sub)
        # Bands for a neighbourhood come from the streets round its centre (1.2 km), not the whole postcode district,
        # so two neighbourhoods sharing a district still get their own mix.
        near = sub
        if p["kind"] == "neighbourhood" and p["lat"]:
            dy = (sub.lat - p["lat"]) * 111.2
            dx = (sub.long - p["long"]) * 111.2 * math.cos(math.radians(p["lat"]))
            close = sub[(dx * dx + dy * dy) <= 1.2 ** 2]
            if len(close) >= 30:
                near = close
        prof["bands"] = build_bands(near)
        prof["districts"] = sub.district.value_counts().head(6).index.tolist()
        pk = sub.npark16cd.value_counts(normalize=True)
        pk = pk[pk.index.str.match(r"^[EWS]2")] if len(pk) else pk
        if len(pk) and pk.iloc[0] >= 0.25:
            prof["park"] = park_name.get(pk.index[0])
        prof["ruc"] = sub.ruc21ind.mode().iloc[0] if sub.ruc21ind.notna().any() else None
        tw = sub.ttwa15cd.mode()
        prof["ttwa"] = ttwa_name.get(tw.iloc[0]) if len(tw) else None
    if lad:
        prof["rent"] = rent_for(lad)
    others = sorted((x for x in pages if x is not p and x["name"] != p["name"]), key=lambda x: km(p, x))[:5]
    prof["nearby"] = [{"name": o["name"], "km": round(km(p, o), 1), "dir": bearing(p, o), "kind": o["kind"]} for o in others]
    profiles[p["key"]] = prof

json.dump({"national": {"age": nat, "bands": build_bands(pc)}, "pages": profiles}, open(f"{B}/page_profiles.json", "w"))
print("profiles", len(profiles), "national age", nat)
missing = [k for k, v in profiles.items() if not v["census"] or not v["age"] or not v["rent"]]
print("missing some data:", len(missing), missing[:10])
