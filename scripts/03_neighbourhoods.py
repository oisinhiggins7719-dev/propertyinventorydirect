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
scale = np.array([1.0, 0.62])
tree_oa = KDTree(oa[["lat", "long"]].values * scale)
num = ["households", "private_rented", "social_rented", "owned", "flats", "terraced", "semi", "detached",
       "students", "residents16"]


def build(locs, min_prs, by_point):
    """Give each output area to its nearest locality in `locs`; keep localities with enough lets.
    by_point: the page's territory is the one its own centre sits in (else the most common among its areas)."""
    # Only localities that sit among the metro output areas (within ~1.5 km of one).
    dist, near = tree_oa.query(locs[["lat", "long"]].values * scale, k=1)
    keep = dist[:, 0] < 0.0135
    locs = locs[keep].reset_index(drop=True)
    near = near[keep][:, 0]
    tree_loc = KDTree(locs[["lat", "long"]].values * scale)
    _, idx = tree_loc.query(oa[["lat", "long"]].values * scale, k=1)
    o = oa.assign(loc=idx[:, 0])
    g = o.groupby("loc")
    out = g[num].sum()
    out["territory_id"] = g.territory_id.agg(lambda s: s.mode().iat[0])
    if by_point:
        out["territory_id"] = [oa.territory_id.iat[near[i]] for i in out.index]
    out["district_main"] = g.apply(lambda x: x.groupby("district").households.sum().idxmax(), include_groups=False)
    out["districts"] = g.district.agg(lambda s: " ".join(sorted(set(s))))
    out = out.join(locs[["place23cd", "place23nm", "lad23nm", "lat", "long"]])
    return out[out.private_rented >= min_prs].rename(columns={"place23nm": "neighbourhood", "lad23nm": "council"})


# Pass 1, as originally built: every named place competes. Existing pages (and the areas they sit in) stay put.
nb = build(loc, NEIGHBOURHOOD_MIN_PRS, by_point=False)

# Pass 2: only names people actually use. The place index is full of tiny named spots (squares, streets, old
# farms) that split a well-known neighbourhood into slices too small to earn a page: Mayfair lost its homes to
# Grosvenor Square and friends, Didsbury to its streets. A name counts as used if the postcode district list
# (Doogal postcode_districts.csv, each district's "Town/Area") gives it. These get a page from 600 lets.
import re as _re
def _norm(n):
    n = _re.sub(r"\s*\(.*?\)", "", str(n)).lower().replace("'", "").replace("\u2019", "")
    n = _re.sub(r"\bst\.?\s", "st ", n).replace("-", " ")
    return _re.sub(r"\s+", " ", n).strip()
pcd = pd.read_csv(os.path.join(RAW, "postcode_districts.csv"), usecols=["Postcode", "Town/Area"])
known = set()
for names in pcd[pcd.Postcode.isin(metro.district)]["Town/Area"].dropna():
    for n in str(names).split(","):
        k = _norm(n)
        if len(k) > 2:
            known.update({k, k.split(" cum ")[0]})   # Chorlton-cum-Hardy is "Chorlton" in the place index
            # "Roehampton University", "Kingsway Industrial Estate": the place is the part before the feature.
            known.add(_re.sub(r"\s+(university|industrial estate|business park|retail park|station|hospital|docks?)\b.*$", "", k))
import json as _json
_json.dump(sorted(known), open(os.path.join(B, "known_names.json"), "w"))   # used by the content writer
KNOWN_MIN_PRS = 600
extra = build(loc[loc.place23nm.map(_norm).isin(known)], KNOWN_MIN_PRS, by_point=True)
have = set(nb.neighbourhood.map(_norm))
extra = extra[~extra.neighbourhood.map(_norm).isin(have)]
# Skip places that already have their own town page (Bolton, Lewes, Otley...). Same name far away is a
# different place (Ely in Cardiff, Blackheath in London), so only a town of that name within ~5 km counts.
towns = pd.read_csv(os.path.join(B, "towns.csv"))
towns["k"] = towns.town.map(_norm)
def _is_town(r):
    t = towns[towns.k == _norm(r.neighbourhood)]
    return bool(len(t)) and (((t.lat - r.lat) ** 2 + ((t.long - r.long) * 0.62) ** 2) ** 0.5 < 0.045).any()
dup_town = extra.apply(_is_town, axis=1)
print("skipped", int(dup_town.sum()), "that already have a town page")
extra = extra[~dup_town]
# The index sometimes holds a name twice in one area (two Edgware points): keep the bigger.
extra = (extra.assign(_k=extra.neighbourhood.map(_norm)).sort_values("private_rented", ascending=False)
         .drop_duplicates(["_k", "territory_id"]).drop(columns="_k"))
# Landmarks rather than places people live.
extra = extra[~extra.neighbourhood.str.contains(r"\b(?:Square|Circus)\b|^Billingsgate$", regex=True)]
# A different place sharing a town's name (Bolton in Bradford) gets its postcode district, so it can't be
# mistaken for the town.
far_town = extra.neighbourhood.map(_norm).isin(set(towns.k))
extra.loc[far_town, "neighbourhood"] = extra.loc[far_town, "neighbourhood"] + " (" + extra.loc[far_town, "district_main"] + ")"
print("pass 1:", len(nb), "pages; pass 2 adds", len(extra), "well-known places")
nb = pd.concat([nb, extra], ignore_index=True)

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

# Which pages Google should index. A neighbourhood page earns it if people use its name (postcode district list)
# or it's a big rental market in its own right (1,000+ lets). A variant of a bigger page in the same area
# ("Headingley Hill" beside "Headingley", "Blackheath Vale" beside "Blackheath") stays out: it would only compete
# with its parent for the same searches. Everything stays on the site for visitors either way.
INDEX_MIN_PRS = 1000
base = nb.neighbourhood.map(_norm)
nb["indexed"] = base.isin(known) | (nb.private_rented >= INDEX_MIN_PRS)
for tid, grp in nb.groupby("territory_id"):
    names = set(base[grp.index])
    for i in grp.index:
        words = base[i].split()
        stem = [" ".join(words[1:]), " ".join(words[:-1])] if len(words) > 1 else []
        if any(x in names and x != base[i] for x in stem) and base[i] not in known and nb.loc[i, "private_rented"] < 2000:
            nb.loc[i, "indexed"] = False
print("indexed", int(nb.indexed.sum()), "of", len(nb), "neighbourhood pages")
nb["student_pct"] = (100 * nb.students / nb.residents16).round(1)
nb["flats_pct"] = (100 * nb.flats / nb.households).round(1)
nb["terraced_pct"] = (100 * nb.terraced / nb.households).round(1)
cols = ["place23cd", "neighbourhood", "territory_id", "council", "district_main", "districts", "households",
        "private_rented", "prs_pct", "social_rented", "student_pct", "flats_pct", "terraced_pct", "lat", "long", "indexed"]
nb[cols].sort_values(["territory_id", "neighbourhood"]).to_csv(os.path.join(B, "neighbourhoods.csv"), index=False)
print("neighbourhood pages", len(nb), "across", nb.territory_id.nunique(), "metro territories of",
      metro.territory_id.nunique())
