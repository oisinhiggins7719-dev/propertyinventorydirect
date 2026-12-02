"""Scotland and Northern Ireland inputs, shaped like the England & Wales output-area rows.

Scotland: Scotland's Census 2022 output-area tables (UV404 tenure, UV402 accommodation type, UV601 economic activity).
          Bulk file: scotlandscensus.gov.uk "2022 output area data" -> RAW/scot/oa_topic.zip
Northern Ireland: NISRA Census 2021 main statistics at ward level (MS-E15 tenure, MS-E06 accommodation type,
          MS-H02 economic activity) -> RAW/ni/ms-e15.xlsx, ms-e06.xlsx, p3/census-2021-ms-h02.xlsx.
          The NSPL gives NI postcodes a ward but no built-up area, so NI wards stand in for output areas, and
          settlements (NISRA Settlement 2015, over 500 residents) stand in for built-up areas: postcodes are
          placed in a settlement by point-in-polygon against RAW/ni/sdl/settlements-2015-above-500-threshold.shp.
"""
import glob
import io
import os
import zipfile

import numpy as np
import pandas as pd

COLS = ["oa", "households", "owned_outright", "owned_mortgage", "shared_ownership", "social_council", "social_other",
        "private_landlord", "private_other", "rent_free", "detached", "semi", "terraced", "flats_purpose",
        "flats_converted", "flats_other_conv", "flats_commercial", "caravan", "residents16", "students"]


def _num(s):
    return pd.to_numeric(s.astype(str).str.replace(",", "").replace({"-": "0", "": "0", "nan": "0"}), errors="coerce").fillna(0)


# ---------------------------------------------------------------- Scotland
def _scot_table(z, prefix):
    name = [n for n in z.namelist() if n.startswith(prefix)][0]
    df = pd.read_csv(z.open(name), skiprows=3, dtype=str, encoding="latin-1")
    df = df.rename(columns={df.columns[0]: "oa"})
    df = df[df.oa.astype(str).str.match(r"^S00\d+$")]
    for c in df.columns[1:]:
        df[c] = _num(df[c])
    return df


def scotland_oas(raw):
    z = zipfile.ZipFile(os.path.join(raw, "scot", "oa_topic.zip"))
    t = _scot_table(z, "UV404")
    a = _scot_table(z, "UV402")
    e = _scot_table(z, "UV601")
    col = lambda df, start: [c for c in df.columns if c.startswith(start)][0]
    out = pd.DataFrame({"oa": t.oa})
    out["households"] = t[col(t, "All occupied households")]
    out["owned_outright"] = t[col(t, "Owned: Owned outright")]
    out["owned_mortgage"] = t[col(t, "Owned: Owned with a mortgage")]
    out["shared_ownership"] = t[col(t, "Owned: Shared ownership")] + t[col(t, "Owned: Shared Equity")]
    out["social_council"] = t[col(t, "Social Rented")]
    out["social_other"] = 0
    out["private_landlord"] = t[col(t, "Private rented: Private landlord")]
    out["private_other"] = t[col(t, "Private rented: Other")]
    out["rent_free"] = t[col(t, "Lives Rent Free")]
    a = a.set_index("oa").reindex(out.oa).reset_index()
    out["detached"] = a[col(a, "Whole house or bungalow: Detached")].values
    out["semi"] = a[col(a, "Whole house or bungalow: Semi-detached")].values
    out["terraced"] = a[col(a, "Whole house or bungalow: Terraced")].values
    out["flats_purpose"] = a[col(a, "Flat, maisonette or apartment: Purpose-built")].values
    out["flats_converted"] = a[col(a, "Flat, maisonette or apartment: Part of a converted")].values
    out["flats_other_conv"] = 0
    out["flats_commercial"] = a[col(a, "Flat, maisonette or apartment: In a commercial")].values
    out["caravan"] = a[col(a, "Caravan")].values
    e = e.set_index("oa").reindex(out.oa).reset_index()
    out["residents16"] = e[e.columns[1]].values
    out["students"] = (e[col(e, "Economically Active full-time students - Total")] + e[col(e, "Economically inactive - Student")]).values
    return out[COLS].fillna(0)


# ---------------------------------------------------------------- Northern Ireland
def _ni_sheet(path, sheet):
    raw = pd.read_excel(path, sheet_name=sheet, header=None, dtype=object)
    start = raw.index[raw[0] == "Geography"][0]
    header = [str(x).replace("\n", " ").strip() for x in raw.iloc[start]]
    rows = []
    for i in range(start + 1, len(raw)):
        if pd.isna(raw.iat[i, 0]):
            break
        rows.append(raw.iloc[i].tolist())
    df = pd.DataFrame(rows, columns=header)
    df = df.rename(columns={"Geography": "name", "Geography code": "code"})
    for c in df.columns[2:]:
        df[c] = _num(df[c])
    return df


def _ni_frame(raw, sheet):
    ni = os.path.join(raw, "ni")
    t = _ni_sheet(os.path.join(ni, "ms-e15.xlsx"), sheet)
    a = _ni_sheet(os.path.join(ni, "ms-e06.xlsx"), sheet).set_index("code").reindex(t.code)
    e = _ni_sheet(os.path.join(ni, "p3", "census-2021-ms-h02.xlsx"), sheet).set_index("code").reindex(t.code)
    col = lambda df, part: [c for c in df.columns if part.lower() in c.lower()][0]
    out = pd.DataFrame({"oa": t.code.values, "name": t.name.values})
    out["households"] = t[col(t, "All households")].values
    out["owned_outright"] = t[col(t, "Owns outright")].values
    out["owned_mortgage"] = t[col(t, "Owns with a mortgage")].values
    out["shared_ownership"] = t[col(t, "Shared ownership")].values
    out["social_council"] = t[col(t, "Housing Executive")].values
    out["social_other"] = t[col(t, "Housing association")].values
    prs = [c for c in t.columns if c.startswith("Private rented")]
    out["private_landlord"] = t[[c for c in prs if "Private landlord" in c or "Letting agency" in c]].sum(axis=1).values
    out["private_other"] = t[[c for c in prs if not ("Private landlord" in c or "Letting agency" in c)]].sum(axis=1).values
    out["rent_free"] = t[col(t, "Lives rent free")].values
    out["detached"] = a[col(a, "Detached")].values
    out["semi"] = a[col(a, "Semi-detached")].values
    out["terraced"] = a[col(a, "Terraced")].values
    out["flats_purpose"] = a[col(a, "Purpose-built")].values
    out["flats_converted"] = a[col(a, "converted or shared")].values
    out["flats_other_conv"] = 0
    out["flats_commercial"] = a[col(a, "commercial building")].values
    out["caravan"] = a[col(a, "Caravan")].values
    out["residents16"] = e[e.columns[1]].values
    out["students"] = (e["Usual residents aged 16 and over: Economically active: Full-time student"]
                       + e["Usual residents aged 16 and over: Economically inactive: Student (including full-time students)"]).values
    return out.fillna(0)


def ni_wards(raw):
    return _ni_frame(raw, "Ward")[COLS]


def ni_settlements(raw):
    """Settlement rows (code N11...) with the same columns plus name, and a lat/long centroid."""
    s = _ni_frame(raw, "Settlement")
    cent = settlement_shapes(raw)[1]
    s["lat"] = s.oa.map(lambda c: cent.get(c, (None, None))[0])
    s["long"] = s.oa.map(lambda c: cent.get(c, (None, None))[1])
    return s


_shapes = None


def settlement_shapes(raw):
    """Returns ({code: [matplotlib Paths in Irish Grid]}, {code: (lat, long)}, transformer to Irish Grid)."""
    global _shapes
    if _shapes:
        return _shapes
    import shapefile
    from matplotlib.path import Path
    from pyproj import Transformer
    shp = glob.glob(os.path.join(raw, "ni", "sdl", "*.shp"))[0]
    r = shapefile.Reader(shp)
    to_ll = Transformer.from_crs("EPSG:29902", "EPSG:4326", always_xy=True)
    to_ig = Transformer.from_crs("EPSG:4326", "EPSG:29902", always_xy=True)
    paths, cent = {}, {}
    for sr in r.iterShapeRecords():
        code = sr.record["Code"]
        pts = sr.shape.points
        parts = list(sr.shape.parts) + [len(pts)]
        ps = [Path(np.array(pts[parts[i]:parts[i + 1]])) for i in range(len(parts) - 1)]
        paths.setdefault(code, []).extend(ps)
        arr = np.array(pts)
        lon, lat = to_ll.transform(arr[:, 0].mean(), arr[:, 1].mean())
        cent[code] = (lat, lon)
    _shapes = (paths, cent, to_ig)
    return _shapes


def ni_postcode_settlements(raw, pcs):
    """pcs: DataFrame with lat, long (NI postcodes). Returns a Series of settlement codes (None outside any settlement)."""
    paths, _, to_ig = settlement_shapes(raw)
    x, y = to_ig.transform(pcs.long.values, pcs.lat.values)
    xy = np.column_stack([x, y])
    out = np.array([None] * len(pcs), dtype=object)
    for code, ps in paths.items():
        for p in ps:
            ext = p.get_extents()
            box = (xy[:, 0] >= ext.x0) & (xy[:, 0] <= ext.x1) & (xy[:, 1] >= ext.y0) & (xy[:, 1] <= ext.y1)
            if not box.any():
                continue
            idx = np.where(box)[0]
            inside = p.contains_points(xy[idx])
            out[idx[inside]] = code
    return pd.Series(out, index=pcs.index)
