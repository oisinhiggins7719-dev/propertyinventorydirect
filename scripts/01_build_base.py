"""Step 1: build base tables from raw ONS/Census downloads.

Inputs (data/raw or RAW env var):
  Data/multi_csv/NSPL_*_UK_*.csv  National Statistics Postcode Lookup
  Documents/BUA Built Up Area names and codes GB*.csv
  census2021-ts054-oa.csv  tenure
  census2021-ts044-oa.csv  accommodation type
  census2021-ts062-oa.csv  NS-SEC (full-time students)

Outputs (data/build):
  oa_profile.csv        per output area: census counts, postcode district, BUA, LAD
  district_profile.csv  per postcode district: census totals, centroid, LAD, BUA mix
  bua_profile.csv       per built-up area: census totals, centroid, LAD, county, region
"""
import glob
import os
import sys

import pandas as pd

RAW = os.environ.get("RAW", os.path.join(os.path.dirname(__file__), "..", "data", "raw"))
OUT = os.path.join(os.path.dirname(__file__), "..", "data", "build")
os.makedirs(OUT, exist_ok=True)


def census(table, mapping):
    df = pd.read_csv(os.path.join(RAW, f"census2021-{table}-oa.csv"))
    cols = {"geography code": "oa"}
    for src_start, name in mapping.items():
        match = [c for c in df.columns if c.startswith(src_start)]
        if len(match) != 1:
            sys.exit(f"{table}: expected one column starting {src_start!r}, got {match}")
        cols[match[0]] = name
    return df[list(cols)].rename(columns=cols)


tenure = census("ts054", {
    "Tenure of household: Total": "households",
    "Tenure of household: Owned: Owns outright": "owned_outright",
    "Tenure of household: Owned: Owns with a mortgage": "owned_mortgage",
    "Tenure of household: Shared ownership: Shared": "shared_ownership",
    "Tenure of household: Social rented: Rents from council": "social_council",
    "Tenure of household: Social rented: Other social": "social_other",
    "Tenure of household: Private rented: Private landlord": "private_landlord",
    "Tenure of household: Private rented: Other private": "private_other",
    "Tenure of household: Lives rent free": "rent_free",
})
accom = census("ts044", {
    "Accommodation type: Detached": "detached",
    "Accommodation type: Semi-detached": "semi",
    "Accommodation type: Terraced": "terraced",
    "Accommodation type: In a purpose-built block": "flats_purpose",
    "Accommodation type: Part of a converted or shared house": "flats_converted",
    "Accommodation type: Part of another converted building": "flats_other_conv",
    "Accommodation type: In a commercial building": "flats_commercial",
    "Accommodation type: A caravan": "caravan",
})
nssec = census("ts062", {
    "National Statistics Socio-economic Classification (NS-SEC): Total": "residents16",
    "National Statistics Socio-economic Classification (NS-SEC): L15 Full-time students": "students",
})
oa = tenure.merge(accom, on="oa").merge(nssec, on="oa")
oa["private_rented"] = oa.private_landlord + oa.private_other
oa["social_rented"] = oa.social_council + oa.social_other
oa["owned"] = oa.owned_outright + oa.owned_mortgage
oa["flats"] = oa.flats_purpose + oa.flats_converted + oa.flats_other_conv + oa.flats_commercial
print("census OAs", len(oa))

# --- postcode directory -----------------------------------------------------
use = ["pcds", "doterm", "usrtypind", "oa21cd", "cty26cd", "lad26cd", "rgn26cd",
       "ctry26cd", "bua26cd", "lat", "long"]
parts = []
for f in sorted(glob.glob(os.path.join(RAW, "Data", "multi_csv", "NSPL_*_UK_*.csv"))):
    p = pd.read_csv(f, usecols=use, dtype=str)
    p = p[p.doterm.isna() & (p.usrtypind == "0")]  # live, small-user (residential) postcodes
    parts.append(p)
pc = pd.concat(parts, ignore_index=True)
pc["district"] = pc.pcds.str.split(" ").str[0]
pc["lat"] = pc.lat.astype(float)
pc["long"] = pc.long.astype(float)
pc = pc[pc.lat < 90]
print("live residential postcodes", len(pc))
pc[["pcds", "district", "oa21cd", "lad26cd", "cty26cd", "rgn26cd", "ctry26cd", "bua26cd", "lat", "long"]] \
    .to_parquet(os.path.join(OUT, "_postcodes.parquet"), index=False)

# Each OA goes to the postcode district holding most of its residential postcodes.
oa_pc = pc.dropna(subset=["oa21cd"]).groupby(["oa21cd", "district"]).size().reset_index(name="n")
oa_pc = oa_pc.sort_values("n", ascending=False).drop_duplicates("oa21cd")
oa_geo = pc.dropna(subset=["oa21cd"]).groupby("oa21cd").agg(
    lat=("lat", "mean"), long=("long", "mean"),
    lad=("lad26cd", lambda s: s.mode().iat[0]),
    cty=("cty26cd", lambda s: s.mode().iat[0] if s.notna().any() else None),
    rgn=("rgn26cd", lambda s: s.mode().iat[0] if s.notna().any() else None),
    ctry=("ctry26cd", lambda s: s.mode().iat[0]),
    bua=("bua26cd", lambda s: s.mode().iat[0] if s.notna().any() else None),
).reset_index()
oa = oa.merge(oa_pc[["oa21cd", "district"]], left_on="oa", right_on="oa21cd", how="left") \
       .merge(oa_geo, on="oa21cd", how="left").drop(columns=["oa21cd"])
missing = oa.district.isna().sum()
print("census OAs without a postcode district", missing)
oa.to_csv(os.path.join(OUT, "oa_profile.csv"), index=False)

# --- aggregates -------------------------------------------------------------
num = ["households", "owned", "owned_outright", "owned_mortgage", "shared_ownership",
       "social_rented", "private_rented", "rent_free", "detached", "semi", "terraced", "flats",
       "flats_purpose", "flats_converted", "caravan", "residents16", "students"]


def agg(df, key):
    g = df.groupby(key)
    out = g[num].sum()
    w = df.households.clip(lower=1)
    out["lat"] = (df.lat * w).groupby(df[key]).sum() / w.groupby(df[key]).sum()
    out["long"] = (df.long * w).groupby(df[key]).sum() / w.groupby(df[key]).sum()
    for c in ["lad", "cty", "rgn", "ctry"]:
        out[c] = g[c].agg(lambda s: s.mode().iat[0] if s.notna().any() else None)
    return out.reset_index()


district = agg(oa.dropna(subset=["district"]), "district")
district["bua_main"] = oa.dropna(subset=["district"]).groupby("district").apply(
    lambda d: d.groupby(d.bua.fillna("rural")).households.sum().idxmax(), include_groups=False).values
district.to_csv(os.path.join(OUT, "district_profile.csv"), index=False)
print("postcode districts (E&W census)", len(district))

bua_names = pd.read_csv(glob.glob(os.path.join(RAW, "Documents", "BUA Built Up Area names and codes GB*.csv"))[0],
                        encoding="utf-8-sig", dtype=str)
code_col = [c for c in bua_names.columns if c.upper().startswith("BUA") and c.upper().endswith("CD")][0]
name_col = [c for c in bua_names.columns if c.upper().startswith("BUA") and c.upper().endswith("NM")][0]
bua_names = bua_names[[code_col, name_col]].rename(columns={code_col: "bua", name_col: "bua_name"})
# English names for Welsh BUAs (NSPL names file uses Welsh, e.g. Caergybi for Holyhead).
# Codes changed between 2022 and 2026, so match through output areas: each 2026 Welsh BUA
# takes the English 2022 name most of its OAs carry.
lk = pd.read_csv(os.path.join(RAW, "oa_bua.csv"), encoding="utf-8-sig", dtype=str,
                 usecols=["OA21CD", "BUA22NM", "BUA22NMW"])
lk = lk[lk.BUA22NMW.notna() & (lk.BUA22NMW != "")]
m = oa[["oa", "bua"]].merge(lk, left_on="oa", right_on="OA21CD")
english = m.groupby("bua").BUA22NM.agg(lambda s: s.mode().iat[0]).to_dict()
bua_names["bua_name"] = [english.get(c, n) if str(c).startswith("W") else n
                         for c, n in zip(bua_names.bua, bua_names.bua_name)]
rural = {"E63999999", "W45999999", "S45999999"}
bua = agg(oa.dropna(subset=["bua"]).query("bua not in @rural"), "bua").merge(bua_names, on="bua", how="left")
bua.to_csv(os.path.join(OUT, "bua_profile.csv"), index=False)
print("built-up areas (E&W census)", len(bua))
