"""Step 3: neighbourhood pages inside metro-district territories.

Big cities and London boroughs are one built-up area each, so they get one town page at most.
People search by neighbourhood (Clapham, Moseley, Headingley), so each metro territory gets
pages for its named localities from the ONS Index of Place Names.

Each output area is given to its nearest locality; a locality earns a page when the output
areas around it hold at least NEIGHBOURHOOD_MIN_PRS private rented homes.

Output: data/build/neighbourhoods.csv
"""
import os

import numpy as np
import pandas as pd
from sklearn.neighbors import KDTree

RAW = os.environ.get("RAW", os.path.join(os.path.dirname(__file__), "..", "data", "raw"))
B = os.path.join(os.path.dirname(__file__), "..", "data", "build")
NEIGHBOURHOOD_MIN_PRS = 900

td = pd.read_csv(os.path.join(B, "territory_districts.csv"))
metro = td[td.ttype == "metro district"]
oa = pd.read_csv(os.path.join(B, "oa_profile.csv"))
oa = oa[oa.district.isin(metro.district)].dropna(subset=["lat"])
oa = oa.merge(metro[["district", "territory_id"]], on="district")
# Northern Ireland isn't in the place-name index: its metro neighbourhoods are its wards (handled below).
ni_oa = oa[oa.oa.astype(str).str.startswith("N08")].copy()
oa = oa[~oa.oa.astype(str).str.startswith("N08")]

ipn = pd.read_csv(os.path.join(RAW, "IPN_GB_2024.csv"), encoding="latin-1", low_memory=False,
                  usecols=["place23cd", "place23nm", "descnm", "lad23nm", "lat", "long", "splitind"])
loc = ipn[(ipn.descnm == "LOC") & (ipn.splitind.astype(str) == "0")].drop_duplicates("place23cd").copy()
# The index stores some names inverted ("Allerton, Moor", "Lambeth, South"); put them back.
loc["place23nm"] = loc.place23nm.str.replace(r"^([^,]+),\s*(.+)$", r"\2 \1", regex=True)
# Skip names that are features rather than neighbourhoods people search for.
loc = loc[~loc.place23nm.str.contains(r"\b(?:Estate|Infirmary|Hospital|Industrial|Retail|Business Park)\b",
                                      regex=True)]
# Only localities that sit among the metro output areas (within ~1.5 km of one).
scale = np.array([1.0, 0.62])
tree_oa = KDTree(oa[["lat", "long"]].values * scale)
dist, _ = tree_oa.query(loc[["lat", "long"]].values * scale, k=1)
loc = loc[dist[:, 0] < 0.0135].reset_index(drop=True)

tree_loc = KDTree(loc[["lat", "long"]].values * scale)
_, idx = tree_loc.query(oa[["lat", "long"]].values * scale, k=1)
oa["loc"] = idx[:, 0]

num = ["households", "private_rented", "social_rented", "owned", "flats", "terraced", "semi", "detached",
       "students", "residents16"]
g = oa.groupby("loc")
nb = g[num].sum()
nb["territory_id"] = g.territory_id.agg(lambda s: s.mode().iat[0])
nb["district_main"] = g.apply(lambda x: x.groupby("district").households.sum().idxmax(), include_groups=False)
nb["districts"] = g.district.agg(lambda s: " ".join(sorted(set(s))))
nb = nb.join(loc[["place23cd", "place23nm", "lad23nm", "lat", "long"]])
nb = nb[nb.private_rented >= NEIGHBOURHOOD_MIN_PRS].rename(columns={"place23nm": "neighbourhood", "lad23nm": "council"})

# Belfast and other NI metro areas: one page per ward with enough lets (wards are ~1,600 households).
if len(ni_oa):
    import sys
    sys.path.insert(0, os.path.dirname(__file__))
    import scot_ni
    names = scot_ni._ni_frame(RAW, "Ward").set_index("oa").name.str.replace(r"\s*\(.*\)$", "", regex=True)
    w = ni_oa.copy()
    w["neighbourhood"] = w.oa.map(names)
    w = w[w.private_rented >= 450]
    w["place23cd"], w["council"], w["district_main"], w["districts"] = w.oa, "Belfast", w.district, w.district
    nb = pd.concat([nb, w[["place23cd", "neighbourhood", "council", "territory_id", "district_main", "districts", "lat", "long"] + num]])

# Same name twice (two Newtowns in one city): add the council or postcode district.
dup = nb.neighbourhood.duplicated(keep=False)
nb.loc[dup, "neighbourhood"] = nb.loc[dup, "neighbourhood"] + " (" + nb.loc[dup, "district_main"] + ")"
nb["prs_pct"] = (100 * nb.private_rented / nb.households).round(1)
nb["student_pct"] = (100 * nb.students / nb.residents16).round(1)
nb["flats_pct"] = (100 * nb.flats / nb.households).round(1)
nb["terraced_pct"] = (100 * nb.terraced / nb.households).round(1)
cols = ["place23cd", "neighbourhood", "territory_id", "council", "district_main", "districts", "households",
        "private_rented", "prs_pct", "social_rented", "student_pct", "flats_pct", "terraced_pct", "lat", "long"]
nb[cols].sort_values(["territory_id", "neighbourhood"]).to_csv(os.path.join(B, "neighbourhoods.csv"), index=False)
print("neighbourhood pages", len(nb), "across", nb.territory_id.nunique(), "metro territories of",
      metro.territory_id.nunique())
