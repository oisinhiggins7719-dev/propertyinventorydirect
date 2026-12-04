"""Writes the unique body copy, headings, title and meta description for every town and neighbourhood page.

Each page is written from its own data profile (data/build/page_profiles.json):
  - which sections appear, and in what order, depends on what stands out in that place's housing data;
  - every heading and sentence is assembled from short phrase choices around the place's own facts;
  - a global index of 13-word runs (rule: nothing over 12 words shared) is kept while writing, and any paragraph that would repeat a run already
    used on another page is rewritten (re-rolled) until it doesn't.

Output: data/content/pages.json  { "<county>/<slug>": {h1, lead, title, description, html, services, labels} }
Run:    python3 scripts/06_write_content.py
"""
import json, math, os, random, re, hashlib
from collections import defaultdict, Counter

B = "data/build"
pages = json.load(open(f"{B}/pages.json"))
prof_all = json.load(open(f"{B}/page_profiles.json"))

# What landlords read as "the area": city and town areas keep their real name ("York"); city districts and
# rural zones are named after their two biggest places ("Putney and Roehampton"), never "Wandsworth West 1".
import re as _re
_by_t = {}
for _p in pages: _by_t.setdefault(_p["territory"], []).append(_p)
def _clean(n): return _re.sub(r"\s*\([^)]*\)$", "", n)
KNOWN = set(json.load(open(f"{B}/known_names.json"))) if os.path.exists(f"{B}/known_names.json") else set()
def _known_norm(n):
    n = _re.sub(r"\s*\(.*?\)", "", str(n)).lower().replace("'", "").replace("\u2019", "")
    n = _re.sub(r"\bst\.?\s", "st ", n).replace("-", " ")
    return _re.sub(r"\s+", " ", n).strip()
PUBLIC_AREA = {}
for _t, _ps in _by_t.items():
    if _ps[0]["ttype"] == "city or town":
        PUBLIC_AREA[_t] = _ps[0]["territoryName"]; continue
    _names = []
    # Names people use first (Mayfair, Soho over Bryanston); never the city itself ("Manchester and ...").
    _rank = lambda q: (_clean(q["name"]).lower() == (q["council"] or "").split(",")[0].lower(),
                       _known_norm(q["name"]) not in KNOWN, -(q["privateRented"] or 0))
    for _q in sorted(_ps, key=_rank):
        _n = _clean(_q["name"])
        if _n not in _names: _names.append(_n)
    PUBLIC_AREA[_t] = " and ".join(_names[:2]) if _names else _ps[0]["territoryName"]

# Hand-checked area names (data/build/area_names.csv, from the names review sheet) win for city districts and
# rural zones: "Headingley, Chapel Allerton and Alwoodley" rather than whichever two page names rank first.
if os.path.exists(f"{B}/area_names.csv"):
    import csv as _csv
    for _r in _csv.DictReader(open(f"{B}/area_names.csv")):
        if _r["territory_id"] in PUBLIC_AREA and _r["public_name"].strip():
            PUBLIC_AREA[_r["territory_id"]] = _r["public_name"].strip()

PROF = prof_all["pages"]
NATB = prof_all["national"].get("bands")

def _rarea(a):
    """ONS rent areas read naturally: "Bristol, City of" -> "Bristol", "Kingston upon Hull, City of" -> "Hull"."""
    a = re.sub(r",\s*City of$", "", a or "")
    return {"Kingston upon Hull": "Hull"}.get(a, a)
NAT_AGE = prof_all["national"]["age"]

# ---------------------------------------------------------------- national baselines (England and Wales, from our own district data)
import csv
# "National" means the page's own nation: England and Wales together (one census), Scotland, Northern Ireland.
def nation_of_lad(lad):
    return "S" if lad.startswith("S") else "N" if lad.startswith("N") else "EW"
tots = defaultdict(lambda: defaultdict(float))
for r in csv.DictReader(open(f"{B}/district_profile.csv")):
    t = tots[nation_of_lad(r["lad"])]
    for k, v in r.items():
        try:
            t[k] += float(v)
        except ValueError:
            pass
NATS = {}
for nat, tot in tots.items():
    H = tot["households"]
    n = {k: 100 * tot[k] / H for k in ["private_rented", "social_rented", "owned_outright", "detached", "semi", "terraced", "flats",
                                       "flats_purpose", "flats_converted", "caravan"]}
    n["students"] = 100 * tot["students"] / tot["residents16"]
    n.update({k: v for k, v in NAT_AGE.items()})
    NATS[nat] = n
NAT = NATS["EW"]

# ---------------------------------------------------------------- tiny phrase grammar: [a|b|c] picks one, nests freely
def expand(s, rnd):
    out, i = [], 0
    while i < len(s):
        c = s[i]
        if c == "[":
            depth, j, parts, start = 1, i + 1, [], i + 1
            while depth:
                if s[j] == "[":
                    depth += 1
                elif s[j] == "]":
                    depth -= 1
                elif s[j] == "|" and depth == 1:
                    parts.append(s[start:j]); start = j + 1
                j += 1
            parts.append(s[start:j - 1])
            out.append(expand(rnd.choice(parts), rnd))
            i = j
        else:
            out.append(c); i += 1
    return "".join(out)

def tidy(s):
    s = re.sub(r"\s+", " ", s).strip()
    s = re.sub(r" ([,.;:])", r"\1", s)
    s = re.sub(r"\.\.", ".", s)
    return s[0].upper() + s[1:] if s else s

# ---------------------------------------------------------------- number words
def pct(x):
    if x is None:
        return "?"
    if x < 1:
        return "under 1%"
    return f"{x:.0f}%"

FRACS = [(50, "half"), (100 / 3, "a third"), (25, "a quarter"), (20, "a fifth"), (100 / 6, "a sixth"), (12.5, "an eighth"), (10, "a tenth"),
         (40, "two-fifths"), (60, "three-fifths"), (200 / 3, "two-thirds"), (75, "three-quarters"), (80, "four-fifths"), (90, "nine-tenths"), (5, "a twentieth")]
def frac(x):
    best = min(FRACS, key=lambda f: abs(f[0] - x))
    q = "about" if abs(best[0] - x) > 1.5 else "roughly"
    return f"{q} {best[1]}"

def vs(x, nat):
    r = x / nat if nat else 1
    if r >= 2.6: return f"over twice the national {pctn(nat)}"
    if r >= 1.8: return f"about double the national {pctn(nat)}"
    if r >= 1.35: return f"well above the national {pctn(nat)}"
    if r >= 1.1: return f"a little above the national {pctn(nat)}"
    if r >= 0.9: return f"close to the national {pctn(nat)}"
    if r >= 0.65: return f"below the national {pctn(nat)}"
    return f"well under the national {pctn(nat)}"
def pctn(n): return f"{n:.0f}%"

def clean(name): return re.sub(r" \([^)]*\)$", "", name or "")
def kmtxt(k): return "under a kilometre" if k < 1 else f"{k:.0f} km"
def kmabout(k): return "under a kilometre" if k < 1 else f"about {k:.0f} km"
def money(n): return f"£{n:,.0f}"
def fmt(n): return f"{int(n):,}"
def listing(xs, conj="and"):
    xs = [x for x in xs if x]
    if len(xs) <= 1: return "".join(xs)
    return ", ".join(xs[:-1]) + f" {conj} " + xs[-1]

WALES_COUNTIES = {"Anglesey", "Isle of Anglesey", "Gwynedd", "Conwy", "Denbighshire", "Flintshire", "Wrexham", "Powys", "Ceredigion", "Pembrokeshire",
                  "Carmarthenshire", "Swansea", "Neath Port Talbot", "Bridgend", "Vale of Glamorgan", "Cardiff", "Rhondda Cynon Taf",
                  "Merthyr Tydfil", "Caerphilly", "Blaenau Gwent", "Torfaen", "Monmouthshire", "Newport"}

# ---------------------------------------------------------------- salience across all pages
def fields(p, pr):
    c = pr.get("census") or {}
    a = pr.get("age") or {}
    f = {
        "prs": p["prsPct"] or c.get("private_rented_pct", 0),
        "social": c.get("social_rented_pct", 0),
        "outright": c.get("owned_outright_pct", 0),
        "students": p["studentPct"] if p["kind"] == "neighbourhood" and p["studentPct"] else c.get("students_pct", 0),
        "flats": p["flatsPct"] if p["kind"] == "neighbourhood" and p["flatsPct"] else c.get("flats_pct", 0),
        "fp": c.get("flats_purpose_pct", 0), "fc": c.get("flats_converted_pct", 0),
        "terraced": p["terracedPct"] if p["kind"] == "neighbourhood" and p["terracedPct"] else c.get("terraced_pct", 0),
        "detached": c.get("detached_pct", 0), "semi": c.get("semi_pct", 0), "caravan": c.get("caravan_pct", 0),
        "pre1919": a.get("pre1919", 0), "pre1900": a.get("pre1900", 0), "interwar": a.get("interwar", 0), "postwar": a.get("postwar", 0),
        "late20": a.get("late20", 0), "new2000": a.get("new2000", 0), "new2015": a.get("new2015", 0),
    }
    r = pr.get("rent") or {}
    f["rent"] = r.get("all") or 0
    f["rent_change"] = r.get("change") or 0
    return f

ALLF = {p["key"]: fields(p, PROF[p["key"]]) for p in pages}
def dist(k):
    xs = sorted(v[k] for v in ALLF.values())
    return xs[len(xs) // 2], max(xs[int(len(xs) * .75)] - xs[int(len(xs) * .25)], 0.5)
STATS = {k: dist(k) for k in next(iter(ALLF.values()))}
def z(f, k): m, s = STATS[k]; return (f[k] - m) / s

# ---------------------------------------------------------------- the writer
class Page:
    def __init__(self, p, used):
        self.p, self.used = p, used
        self.pr = PROF[p["key"]]
        self.f = ALLF[p["key"]]
        self.c = self.pr.get("census") or {}
        self.seed = int(hashlib.md5(p["key"].encode()).hexdigest()[:8], 16)
        self.rnd = random.Random(self.seed)
        self.wales = p["county"] in WALES_COUNTIES or p["region"] == "Wales"
        self.scot = p["region"] == "Scotland"
        self.ni = p["region"] == "Northern Ireland"
        global NAT
        NAT = NATS["S" if self.scot else "N" if self.ni else "EW"]
        self.n = clean(p["name"])
        near = self.pr.get("nearby") or []
        self.near = near
        self.facts = self.make_facts()
        self.tail, self.clashes = "", 0

    def make_facts(self):
        p, f, c, pr = self.p, self.f, self.c, self.pr
        n = self.near + [{"name": "", "km": 0, "dir": ""}] * 3
        rent = pr.get("rent") or {}
        dep = None
        if rent.get("all"):
            dep = rent["all"] if self.wales else rent["all"] * 2 if self.scot else rent["all"] * 12 / 52 * 5
        hh = (c.get("households") or p["households"]) if p["kind"] == "town" else p["households"]
        prs_n = c.get("private_rented") if p["kind"] == "town" else p["privateRented"]
        types = sorted([("semi-detached houses", f["semi"], "semi-detached house"), ("terraced houses", f["terraced"], "terraced house"),
                        ("flats", f["flats"], "flat"), ("detached houses", f["detached"], "detached house")], key=lambda x: -x[1])
        bd = pr.get("bands") or {}
        bl, bm = bd.get("A", 0) + bd.get("B", 0), bd.get("C", 0) + bd.get("D", 0)
        bh = sum(bd.get(k, 0) for k in "EFGHI")
        btop = max("ABCDEFGHI", key=lambda k: bd.get(k, 0)) if bd else ""
        nb = NATB or {}
        nat_low = nb.get("A", 0) + nb.get("B", 0)
        self.band_kind = "" if not bd else "low" if bl >= 55 else "high" if bh >= 35 else "mid"
        return {
            "BLOW": pct(bl), "BMID": pct(bm), "BHIGH": pct(bh), "BTOP": btop, "BTOPP": pct(bd.get(btop, 0)) if bd else "",
            "BLOWVS": vs(max(bl, .1), nat_low) if nat_low else "",
            "N": self.n, "NS": self.n + ("'" if self.n.endswith("s") else "'s"), "COUNTY": p["county"], "REGION": p["region"], "AREA": PUBLIC_AREA[p["territory"]], "COUNCIL": (p["council"] or "").split(",")[0],
            "HH": fmt(hh or 0), "PRSN": fmt(prs_n or p["privateRented"]), "PRS": pct(f["prs"]), "PRSF": frac(f["prs"]),
            "PRSVS": vs(f["prs"], NAT["private_rented"]), "SOC": pct(f["social"]), "OUT": pct(f["outright"]), "MORT": pct(self.c.get("owned_mortgage_pct", 0)),
            "STU": pct(f["students"]), "STUVS": vs(max(f["students"], .1), NAT["students"]),
            "FL": pct(f["flats"]), "FLF": frac(f["flats"]), "FLVS": vs(max(f["flats"], .1), NAT["flats"]), "FP": pct(f["fp"]), "FC": pct(f["fc"]),
            "TER": pct(f["terraced"]), "TERF": frac(f["terraced"]), "TERVS": vs(max(f["terraced"], .1), NAT["terraced"]),
            "DET": pct(f["detached"]), "DETVS": vs(max(f["detached"], .1), NAT["detached"]), "SEMI": pct(f["semi"]),
            "CAR": pct(f["caravan"]), "CARN": fmt(c.get("caravan", 0)),
            "P1919": pct(f["pre1919"]), "P1919F": frac(f["pre1919"]), "P1900": pct(f["pre1900"]), "P1919VS": vs(max(f["pre1919"], .1), NAT["pre1919"]),
            "IW": pct(f["interwar"]), "PW": pct(f["postwar"]), "L20": pct(f["late20"]), "NEW": pct(f["new2000"]), "NEWF": frac(f["new2000"]),
            "NEW15": pct(f["new2015"]), "NEWVS": vs(max(f["new2000"], .1), NAT["new2000"]),
            "RENT": money(rent["all"]) if rent.get("all") else "", "R1": money(rent["b1"]) if rent.get("b1") else "",
            "R2": money(rent["b2"]) if rent.get("b2") else "", "R3": money(rent["b3"]) if rent.get("b3") else "",
            "RAREA": _rarea(rent.get("area", "")), "RCH": f"{abs(rent['change']):.1f}%" if rent.get("change") is not None else "",
            "DEP": money(dep) if dep else "",
            "N1": clean(n[0]["name"]), "N1K": kmtxt(n[0]['km']), "N1A": kmabout(n[0]['km']), "N1D": n[0]["dir"], "N2": clean(n[1]["name"]), "N2K": kmtxt(n[1]['km']), "N2D": n[1]["dir"],
            "N3": clean(n[2]["name"]), "N3K": kmtxt(n[2]['km']), "N3D": n[2]["dir"],
            "PARK": pr.get("park") or "", "TTWA": pr.get("ttwa") or "",
            "DISTS": listing((p["districts"] or self.pr.get("districts") or [])[:4]),
            "SIBS": listing([clean(x) for x in random.Random(self.seed + 1).sample(p["siblings"], len(p["siblings"]))[:4]]), "NSIB": str(len(p["siblings"])),
            "T1": types[0][0], "T1P": pct(types[0][1]), "T2": types[1][0], "T2P": pct(types[1][1]), "T3": types[2][0], "T3P": pct(types[2][1]),
            "T4": types[3][0], "T4P": pct(types[3][1]), "T1S": types[0][2], "T4S": types[3][2],
        }

    # ---- uniqueness: 13-word runs (rule: nothing over 12 words shared)
    @staticmethod
    def grams(text):
        w = re.findall(r"[a-z0-9£%']+", text.lower())
        return {" ".join(w[i:i + 13]) for i in range(len(w) - 12)}

    def say(self, *options, tries=400):
        """Pick one option, expand it, and re-roll while any 12-word run (including the run across the
        previous sentence) is already used on another page."""
        best, best_clash = None, 10 ** 9
        for t in range(tries):
            tpl = self.rnd.choice(options)
            txt = tidy(expand(tpl, self.rnd).format(**self.facts))
            g = self.grams(self.tail + " " + txt)
            clash = sum(1 for x in g if self.used.get(x, self.p["key"]) != self.p["key"])
            if clash == 0:
                best = txt; best_clash = 0; break
            if clash < best_clash:
                best, best_clash = txt, clash
        for x in self.grams(self.tail + " " + best):
            self.used.setdefault(x, self.p["key"])
        self.clashes += best_clash
        self.tail = " ".join(re.findall(r"[^\s]+", best)[-11:])
        return best

    def para(self, *sentences):
        self.tail = ""
        return "<p>" + " ".join(s for s in sentences if s) + "</p>"

    def h(self, *options):
        self.tail = ""
        out = self.say(*options)
        self.tail = ""
        return out

    # ---------------------------------------------------------------- sections
    def angles(self):
        f = self.f
        cand = {
            "students": z(f, "students") * 1.2 if f["students"] >= 12 else -9,
            "converted": z(f, "fc") if f["fc"] >= 6 else -9,
            "blocks": z(f, "fp") if f["fp"] >= 20 else -9,
            "terraces": z(f, "terraced") if f["terraced"] >= 30 else -9,
            "family": max(z(f, "detached"), z(f, "semi")) if (f["detached"] + f["semi"]) >= 55 else -9,
            "old": z(f, "pre1919") * 1.1 if f["pre1919"] >= 25 else -9,
            "interwar": z(f, "interwar") if f["interwar"] >= 18 else -9,
            "postwar": z(f, "postwar") if f["postwar"] >= 30 else -9,
            "newbuild": z(f, "new2000") * 1.1 if f["new2000"] >= 25 else -9,
            "caravan": 3 if f["caravan"] >= 4 else -9,
            "park": 1.5 if self.facts["PARK"] else -9,
            "social": z(f, "social") * .7 if f["social"] >= 25 else -9,
            "settled": z(f, "outright") * .7 if f["outright"] >= 40 else -9,
        }
        if not self.pr.get("age"):
            for k in ["old", "interwar", "postwar", "newbuild"]:
                cand[k] = -9
        ranked = sorted((v, k) for k, v in cand.items() if v > -9)
        ranked.reverse()
        picks = [k for v, k in ranked[:3]]
        for k in (["mix", "age"] if self.pr.get("age") else ["mix", "tenure"]):
            if len(picks) >= 2: break
            if k not in picks: picks.append(k)
        if self.pr.get("bands") and not self.scot and not self.ni:
            picks.insert(self.rnd.randint(0, len(picks)), "bands")
        return picks

    def intro(self):
        nb = self.p["kind"] == "neighbourhood"
        s1 = self.say(
            "[Of the|Across the|Out of] {HH} households [in|counted in] {N}[ at the 2021 Census|, according to the 2021 Census|], [{PRSN}|around {PRSN}] [rent privately|are privately rented|are let by a private landlord] – {PRS}, [{PRSVS}|which is {PRSVS}].",
            "{N} had {PRSN} privately rented homes [at the last Census|in the 2021 Census|when the Census was taken in 2021], [{PRS} of|or {PRS} of|making up {PRS} of] [its|the area's|all] {HH} households[ – {PRSVS}|].",
            "[Private renting|The private rented sector|Renting from a private landlord] [accounts for|covers] {PRS} of [homes in {N}|{NS} homes|households in {N}], [{PRSN} of {HH}|or {PRSN} homes out of {HH}], [{PRSVS}|and that is {PRSVS}].",
            "[In|Around] {N}, [{PRSF}|{PRS}] of households [rent from a private landlord|live in a private let|are private tenants]: [{PRSN} homes|{PRSN} lets|{PRSN} tenancies] [out of {HH}|from {HH} in total], [{PRSVS}|a share {PRSVS}].",
        )
        if nb:
            s2 = self.say(
                "[It sits|It falls|{N} sits] [within|inside] the {AREA} [area|patch|territory] [on this directory|we list], [covering|built from] postcode districts [such as|including|like] {DISTS}.",
                "[On this site|Here] {N} [belongs to|is part of|is grouped into] the {AREA} area, [which spans|taking in|covering] {DISTS}[ and neighbouring streets|].",
                "[For booking purposes|For this directory] {N} [is covered as part of|comes under|is handled within] {AREA}, [mainly the|chiefly the|centred on the] {DISTS} [postcode districts|postcodes].",
            )
        elif self.p["siblings"] and self.p["territoryName"] == self.p["name"]:
            s2 = self.say(
                "[The {AREA} area on this directory|The {AREA} area we list|The {AREA} patch here] [also takes in|stretches out to|also covers] {SIBS}.",
                "[Beyond {N} itself|Outside the centre of {N}|Beyond the main town], the {AREA} area [includes|takes in|reaches] {SIBS}.",
            )
        elif self.p["siblings"]:
            s2 = self.say(
                "{N} is one of [the places|several places|the towns and villages] [in|making up|that form] the {AREA} area[ on this site|], [alongside|with|together with] {SIBS}.",
                "[On this directory|Here], {N} [falls within|belongs to|is part of] {AREA}[, an area that also takes in|, which also covers|, shared with] {SIBS}.",
                "[The clerk listed for|Whoever covers|The inventory clerk for] {AREA} [covers|also takes|handles] {N}, [as well as|plus|alongside] {SIBS}.",
            )
        else:
            s2 = self.say(
                "[The nearest other|The closest] [place|town] [we list|on this directory|listed here] is {N1}, {N1A} [to the|] {N1D}[, with {N2} {N2K} {N2D}|].",
                "{N1} [lies|sits|is] {N1A} {N1D} [of {N}|of here], and {N2} [is|lies] {N2K} [away to the|off to the] {N2D}.",
            )
        return self.para(s1, s2)

    def sec(self, key):
        S = self.say
        if key == "students":
            h = self.h("Students and shared houses in {N}", "{NS} student lets", "Renting to students around {N}", "Student tenancies in {N}",
                       "Shared student homes in {N}", "{N} and the student market", "When students rent in {N}", "Student houses: {N}")
            b = self.para(
                S("[Full-time students make up|Students account for|Students are] {STU} of [residents aged 16 and over|the adult population|over-16s] in {N}, [{STUVS}|which is {STUVS}].",
                  "{STU} of [adults|people over 16] [in {N}|living in {N}] [were full-time students|were students] [in 2021|at the 2021 Census], {STUVS}."),
                S("[Expect|That brings|There are] [joint tenancies|shared houses on one tenancy|groups signing together] [in {N}|across {AREA}], [and|with] [a run of|a wave of|a cluster of] [June and July check-outs|summer check-outs|July changeovers] [in {N}|around {N}|for {AREA} clerks].",
                  "[{NS} changeover season|In {N}, the summer turnaround|The {N} summer turnaround] [is tight|leaves little slack|can be hectic]: [one group leaves|tenants move out] [in early summer|by July] and [the next {N} group|another {AREA} tenancy] [arrives|starts] [within weeks|before term starts|in September]."),
                S("[A {N} report should|Good reports in {N}|In {N}, the report should] [record each bedroom separately|list every room and its contents|treat each bedroom as its own section], [so|which means] [deductions can be split fairly|a dispute can be traced to the right room|the deposit can be divided without argument]."),
            )
            return h, b
        if key == "converted":
            h = self.h("Converted flats in {N}", "{NS} converted houses and flats", "Flats carved from older houses in {N}", "Period conversions around {N}",
                       "Flats in converted buildings, {N}", "Houses split into flats in {N}")
            b = self.para(
                S("[{FC} of homes in {N}|In {N}, {FC} of homes] [are converted flats|are flats in converted houses|sit in converted buildings], [against|compared with] {fcn} nationally.".replace("{fcn}", pctn(NAT["flats_converted"])),
                  "[Converted flats|Flats in converted houses] [make up|account for|come to] {FC} of [the housing in {N}|{NS} homes], [several times|well above|far higher than] the {fcn} national average.".replace("{fcn}", pctn(NAT["flats_converted"]))),
                S("[In {N}, shared hallways and meter cupboards|{NS} common parts and shared meters|Communal entrances in {NS} conversions] [need noting|are worth recording|belong on the report], [as tenants dispute them|as ownership is unclear|since they're shared].",
                  "[Expect|Look out for] [sloping floors and awkward room shapes|uneven floors and odd layouts|older doors, frames and floors] [in {N}|across {N}|in {NS} conversions] – [a good report describes them|the report should describe them|they are worth describing clearly] [so they aren't mistaken for damage|rather than leaving them to argument|before anyone moves in]."),
            )
            return h, b
        if key == "blocks":
            h = self.h("Flats and apartment blocks in {N}", "{NS} purpose-built flats", "Apartments in {N}", "Renting flats in {N}",
                       "Blocks of flats around {N}", ("{N}: a neighbourhood of flats" if self.p["kind"] == "neighbourhood" else "{N}: a town of flats") if self.f["flats"] > 45 else "Flats in {N}")
            b = self.para(
                S("[{FL} of homes in {N} are flats|Flats make up {FL} of {NS} homes|{FLF} of homes in {N} are flats] ({FP} [in purpose-built blocks|purpose-built]), [{FLVS}|which is {FLVS}].",
                  "[In {N}|Across {N}], {FP} of homes are [in purpose-built blocks|purpose-built flats|apartments in blocks], [part of a flat share of {FL}|with flats overall at {FL}], {FLVS}."),
                S("[In {N}, that means|A {N} check-in means|{NS} blocks mean] [fobs, permits and bin store keys|key fobs and parking permits|door fobs and meter keys] [listed on the report|counted and photographed|recorded one by one]. [{NS} meter rooms are often locked, so arrange access|Readings may come from {NS} communal meter rooms|The {N} building manager may hold the meter keys]."),
                S("[In {N} blocks, balconies and|{NS} lifts and|Around {N}, communal areas and] [restricted windows|windows that only open so far] [need noting|go on the report|get described], [so|as] [no one pays for|tenants aren't charged for|nobody argues over] [the {N} building's own wear|what the {N} managing agent looks after|the {N} block's common parts]."),
            )
            return h, b
        if key == "terraces":
            h = self.h("Terraced houses in {N}", "{NS} terraced streets", "Renting terraces in {N}", "Terraces and their quirks in {N}",
                       "{NS} rows of terraces", "The terraced house in {N}")
            b = self.para(
                S("[{TER} of homes in {N} are terraced|Terraced houses make up {TER} of {NS} homes|{TERF} of homes in {N} are terraced] – [{TERVS}|that is {TERVS}].",
                  "[{N} has a lot of terraced housing|Terraces are a big part of {N}]: {TER} of homes, {TERVS}."),
                S("[{NS} rear yards, outhouses and alleys|In {N}, back yards, gates and ginnels|Behind {NS} terraces, yards and rear access] [are easy to miss|often get skipped|are often left off reports], [but|yet] [that is where|this is where] [bins, bikes and rubbish pile up|clutter collects|things are left behind] [at a {N} check-out|when {N} tenants leave].",
                  "[In {N}, with neighbours either side,|{NS} shared walls mean that|On {N} streets,] [damp patches and condensation|marks from damp next door|mould around chimney breasts] [often lead to arguments|can cause disputes|raise awkward questions], [and dated {N} check-in photos settle them|so {N} check-in photos matter|so {N} walls need photographing closely]."),
            )
            return h, b
        if key == "family":
            h = self.h("Family houses in {N}", "Detached and semi-detached homes in {N}", "{NS} houses with gardens", "Bigger homes to let in {N}",
                       "Houses, gardens and garages in {N}", "{NS} family lets")
            b = self.para(
                S("[Houses dominate|Houses are the norm|Most homes are houses] in {N}: {DET} detached and {SEMI} semi-detached[, the detached share {DETVS}|].",
                  "[{DET} of homes in {N} are detached|In {N}, {DET} of homes are detached] and {SEMI} [semi-detached|are semis][ ({DETVS} for detached)|]."),
                S("[In {N}, gardens, garages and sheds|{NS} lawns, hedges and outbuildings|Around {N}, driveways and sheds] [add pages to a report|take time to record|lengthen an inventory], [and|but] [are where|tend to be where] [deductions arise|deposit disputes start|arguments end up]: [overgrown borders|a lawn left long|weeds and dead plants] [or|and] [a loft left full|a garage full of belongings|rubbish in the shed].",
                  "[In {N}, allow more time for|{N} visits run longer at|Book a longer {N} slot for] [a four-bed|bigger houses|homes with outbuildings], [since {N} lofts and gardens|as {NS} gardens and lofts|because the {N} garden and loft] [need the same detail|each need a section|should all be photographed]."),
            )
            return h, b
        if key == "old":
            h = self.h("Older homes in {N}", "{NS} period housing", "Victorian and older property in {N}", "Pre-1919 homes in {N}",
                       "Character property around {N}", "Old houses, old quirks in {N}")
            b = self.para(
                S("[Valuation Office records show that|Council tax records show that|VOA figures show] [{P1919} of homes around {N}|{P1919F} of homes in and around {N}] [were built before 1919|date from before 1919|are pre-1919], {P1919VS}[, and {P1900} of all homes are older than 1900|; {P1900} of all homes predate 1900|]."),
                S("[In {N}, sash windows, solid walls and fireplaces are common|{NS} older streets bring sash windows and chimney breasts|Around {N}, old plaster and timber floors crop up often], [so a {N} report should note|so the {AREA} clerk should note|and it pays to describe] [existing cracks|hairline cracks and marks|frames and floors as found] [at check-in|early], [or a {N} tenant gets blamed later|or they look like new damage at a {N} check-out|otherwise a {N} tenant risks being charged for them]."),
            )
            return h, b
        if key == "interwar":
            h = self.h("1920s and 1930s homes in {N}", "{NS} inter-war semis", "Between-the-wars housing in {N}", "Inter-war streets in {N}")
            b = self.para(
                S("[{IW} of homes around {N}|In and around {N}, {IW} of homes] [date from 1919 to 1939|are inter-war|are from between the wars], [against {iw} nationally|compared with {iw} nationally].".replace("{iw}", pctn(NAT["interwar"]))),
                S("[In {N}, bay windows, pebbledash and|{NS} bays, render and|Around {N}, bays and] [extended kitchens|later extensions|loft conversions] [are typical|turn up a lot|are common], [so a {N} report should record|and in {N} it's worth describing|so the {AREA} clerk should note] [the state of render and original doors|old and new parts separately|which parts are original]."),
            )
            return h, b
        if key == "postwar":
            h = self.h("Post-war housing in {N}", "{NS} 1950s to 1970s homes", "Post-war estates around {N}", "Mid-century homes in {N}")
            b = self.para(
                S("[{PW} of homes around {N}|Around {N}, {PW} of homes] [were built between 1945 and 1972|date from the post-war decades|went up from 1945 to 1972], [compared with {pw} nationally|against a national {pw}].".replace("{pw}", pctn(NAT["postwar"]))),
                S("[{N} homes have often been modernised more than once|Plenty of {NS} post-war houses have had several refits|Most around {N} have been updated over the years], [so a {N} report should record|so it helps a {N} landlord to note|so the {AREA} clerk should capture] [the age of kitchens and boilers|which fittings are newer|replacement windows and doors]."),
            )
            return h, b
        if key == "newbuild":
            h = self.h("New-build homes in {N}", "{NS} newer estates", "Renting new builds in {N}", "Homes built since 2000 in {N}", "Newer housing around {N}")
            b = self.para(
                S("[{NEW} of homes around {N}|{NEWF} of homes in and around {N}] [have been built since 2000|date from 2000 onwards|are post-2000], {NEWVS}[; {NEW15} since 2015|]."),
                S("[A {N} new build looks spotless at the first check-in|A first let on a {N} estate starts pristine|Fresh paint and new carpets in {N} homes], [so|which means] [every nail hole and scuff shows up at a {N} check-out|any mark on {N} walls or worktops stands out later|small marks get noticed when {N} tenants leave].",
                  "[On newer {N} estates|In {NS} new builds|For a new {N} home], [a good report|dated photos|a detailed inventory] [separates snags from tenant damage|tells builder's snags from tenant marks|keeps warranty defects apart from damage]."),
            )
            return h, b
        if key == "caravan":
            h = self.h("Park homes and caravans in {N}", "{NS} residential park homes", "Mobile and park homes in {N}")
            b = self.para(
                S("[{CARN} homes in {N}|{CAR} of households in {N}] [are caravans or park homes|live in a caravan or park home], [an unusually high share|well above most places|far more than most towns]."),
                S("[{N} park homes need|For a {N} park home, record|On {NS} park home sites, cover] [the base, skirting and steps|decking, gas bottles and steps|skirting and external cladding] [as well as the interior|alongside the rooms|plus the inside], [since|as] [these get missed|clerks used to houses skip them]."),
            )
            return h, b
        if key == "park":
            h = self.h("Renting in the {PARK}", "{N} and the {PARK}", "National park lets around {N}", "{N}, inside the {PARK}")
            b = self.para(
                S("[Most of {N}|{N}|Much of {N}] [lies within|sits inside|falls in] the {PARK}, [where|and there] [planning rules are tighter|holiday lets compete with long lets|homes are spread out]."),
                S("[Around {N}|Across {AREA}|Here in the {PARK}], [travel between jobs takes longer|clerks cover more miles|visits take longer to reach], [and|while] [oil tanks and septic tanks at {N} homes|log burners and oil boilers in {N}|private drainage around {N}] [are worth noting|belong on the report|should be photographed] [at check-in|from the start]."),
            )
            return h, b
        if key == "social":
            h = self.h("Social and private renting side by side in {N}", "{NS} mix of tenures", "Housing association and private lets in {N}")
            b = self.para(
                S("[{SOC} of households in {N} rent from a council or housing association|Social renting covers {SOC} of homes in {N}], [alongside {PRS} renting privately|with private renting at {PRS}|while {PRS} rent privately]."),
                S("[Some {N} streets mix|Estates in {N} often mix|Roads around {N} combine] social and private lets[, often side by side|]. [Every {N} private let deserves its own report|The {AREA} clerk writes each one up from scratch|In {N}, a template report won't do]."),
            )
            return h, b
        if key == "settled":
            h = self.h("A settled housing market in {N}", "{NS} owner-occupiers and landlords", "Who owns homes in {N}")
            b = self.para(
                S("[{OUT} of households in {N} own their home outright|Outright owners make up {OUT} of {NS} households|In {N}, {OUT} of homes are owned without a mortgage], [compared with {out} nationally|against a national {out}].".replace("{out}", pctn(NAT["owned_outright"]))),
                S("[{N} lets often come from|{NS} rental homes often belong to|{NS} landlords are often] [owners of a single inherited house|private owners with one property|individuals rather than portfolio landlords], [so|which means] [an independent {N} report|a clear {N} inventory|a proper {N} check-in] [protects|matters for|helps] [landlords handling their own lets|owners without an agent|people managing one property]."),
            )
            return h, b
        if key == "mix":
            h = self.h("{NS} housing mix", "What homes in {N} look like", "Types of home in {N}", "The housing stock in {N}", "{N} homes by type")
            b = self.para(
                S("[The most common home in {N} is the {T1S}|Homes in {N} are most often {T1}|Housing in {N} leans towards {T1}] ({T1P}), [then|followed by] {T2} ({T2P}) and {T3} ({T3P})[, with {T4} at {T4P}|]."),
                S("[A clerk working in {N}|Inventory work around {N}|A typical week in {N}] [moves between|covers|takes in] [{T1} and {T2}|{T1}, {T2} and the odd {T4S}], [so|and] [the report needs to fit the home|no single template fits {N}|each report is built room by room]."),
            )
            return h, b
        if key == "tenure":
            h = self.h("Who rents and who owns in {N}", "{NS} homes by tenure", "Owners and tenants in {N}", "How {N} households live", "Tenure in {N}")
            b = self.para(
                S("[In {N}, {OUT} of households own outright and {MORT} have a mortgage|{NS} households: {OUT} own outright, {MORT} with a mortgage], [while {SOC} rent socially and {PRS} rent privately|with social renting at {SOC} and private renting at {PRS}]."),
                S("[That mix shapes {N} lets|In {N}, that matters at check-in|For a {N} clerk, that means variety]: [some are first lets of a family home|many are owners letting one property|lets range from flats to family houses], [so the report starts from scratch each time|so nothing is copied from a template|each written up room by room]."),
            )
            return h, b
        if key == "bands":
            F = self.facts
            h = self.h("Council tax bands in {N}", "{NS} council tax bands", "{N} homes by council tax band", "Band A to H: {N}",
                       "Council tax and {N} lets", "What band are {NS} homes?", "{N} and council tax")
            s1 = S("[VOA records put|The Valuation Office lists|Council tax records place] {BLOW} of [homes in and around {N}|{NS} homes|properties near {N}] in bands A or B, {BMID} in C or D and {BHIGH} in E or above; [band {BTOP} is the most common, at {BTOPP}|the commonest band is {BTOP} ({BTOPP})].",
                   "[Band {BTOP} is the most common in {N}|Most often, a {N} home is band {BTOP}|The typical {N} property sits in band {BTOP}], [at {BTOPP} of homes|covering {BTOPP}|with {BTOPP} of the stock]; {BLOW} [are band A or B|sit in the two lowest bands], [against|compared with] {BHIGH} [at E and above in {N}|in the top bands for {N}|in {NS} top bands].")
            if self.band_kind == "low":
                s2 = S("[Bands A and B are {BLOWVS} in {N}|In {N}, bands A and B run {BLOWVS}|For {N}, the A and B share is {BLOWVS}], [so {N} is mostly modest housing|making {N} a lower-value patch|so most {N} homes sit at the cheaper end].")
            elif self.band_kind == "high":
                s2 = S("[That puts {N} at the pricier end|{N} is, by these numbers, a high-value area|Few places carry as many upper-band homes as {N}], [and|so] [fittings, flooring and appliances in {N} lets|the contents of a {N} let|what's inside a {N} home] [tend to cost more to put right|need describing in detail|are worth recording carefully]."
                       )
            else:
                s2 = S("[{N} sits mid-range|It's a mid-range picture in {N}|Most {N} homes are middle-band], [with few at either extreme|with few very cheap or very dear {N} homes|neither cheap nor high-end for {N}].")
            # Short pieces with {N} in each, so no 13-word run can repeat across pages.
            s3 = (S("[{N} tenants pay council tax from move-in day|Council tax moves to a {N} tenant at check-in|A {N} tenant takes on council tax from day one|In {N}, liability shifts to the tenant on the start date].") + " " +
                  S("[The {N} report dates settle the handover|In {N}, the check-in date is the one the council asks for|A dated {N} check-out shows when the bill reverts|So a {N} landlord tells the council using the report dates|Those {N} dates come straight off the inventory]."))  if not self.scot and not self.ni else ""
            return h, self.para(s1, s2, s3)
        if key == "age":
            h = self.h("When {NS} homes were built", "The age of housing in {N}", "Old and new homes in {N}", "{N} homes by age", "Building ages around {N}")
            b = self.para(
                S("[Valuation Office records for {N} show|Council tax records around {N} show|VOA figures for {N} show] {P1919} built before 1919, {IW} between the wars and {PW} from 1945 to 1972; [in {N},|for {N},|around {N},] {L20} [date from|are from] 1973 to 1999 and {NEW} [since 2000|from 2000 on].",
                  "[Of the homes in and around {N}|Across {NS} housing], {P1919} [predate 1919|are pre-1919] and {IW} are inter-war. [{N} also has|Around {N} there are] {PW} [from 1945 to 1972|post-war homes], {L20} from 1973 to 1999 and {NEW} built since 2000."),
                S("[Older and newer {N} homes|{NS} older stock and newer builds|Pre-war and post-2000 homes in {N}] [wear differently|age differently|differ], [and|so] [a {N} report describes what's there|the {AREA} clerk describes each as found|nothing in a {N} report is copied from a template]."),
            )
            return h, b
        return None, ""

    def rents(self):
        F = self.facts
        if not F["RENT"] and self.ni:
            h = self.h("Deposits in {N}", "{N} deposits and the check-out", "Protecting deposits in {N}")
            return h, self.para(self.say(
                "[Northern Ireland caps {N} deposits at one month's rent|In Northern Ireland, a {N} deposit can't exceed a month's rent|{N} deposits are capped at one month's rent], [and a {N} landlord must protect it in an approved scheme|and must sit in an approved scheme, wherever in {N} the let is|held in an approved scheme for the length of the {N} tenancy]. [The {N} check-out report decides how much goes back|At the end, the {N} inventory is the evidence|What comes back depends on the {N} check-out]."))
        if not F["RENT"]:
            return None, ""
        h = self.h("Rents and deposits in {N}", "What tenants pay in {N}", "{N} rents at a glance", "Rent levels around {N}",
                   "Typical rents in {N}", "{N}: rents and deposits", "Rent and deposit sizes in {N}")
        dep_rule = ("[In Scotland a deposit can't be more than two months' rent: about {DEP} for a {N} let|Scottish rules cap {N} deposits at two months' rent, roughly {DEP}|{N} deposits are capped at two months' rent in Scotland: around {DEP}]"
                    if self.scot else None) or ("[In Wales a deposit is capped at one month's rent, so about {DEP}|Welsh rules cap {N} deposits at one month's rent: roughly {DEP}|{N} deposits can't exceed a month's rent in Wales: around {DEP}]"
                    if self.wales else
                    "[In {N}, a five-week deposit, the legal maximum, is about {DEP}|For a {N} let, five weeks' rent comes to roughly {DEP}|{NS} deposits, capped at five weeks' rent, come to about {DEP}|At the five-week cap, a {N} deposit works out at around {DEP}]")
        s1 = self.say(
            "[ONS figures put|The ONS puts|Official ONS figures show] [the average private rent|average private rent|typical rent] [in {RAREA}|across {RAREA}|for {RAREA}, which takes in {N},] at {RENT} a month[, with one-bed homes at {R1} and three-beds at {R3}|; one-beds average {R1} and two-beds {R2}|]."
            if F["R1"] and F["R3"] else "[ONS figures put|The ONS puts] [average private rent|typical rent] [in {RAREA}|across {RAREA}|for {RAREA}, which takes in {N},] at {RENT} a month.",
            "[Private rents in {RAREA} average|Tenants in {RAREA} pay on average|{N} sits in {RAREA}, where private rents average|Landlords around {N} are looking at an {RAREA} average of] {RENT} a month[ according to the ONS|, by ONS figures|], [{R2} for a two-bed|two-beds averaging {R2}|with a two-bed at {R2}]." if F["R2"] else
            "[Private rents in {RAREA} average|Tenants in {RAREA} pay on average|{N} sits in {RAREA}, where private rents average|Landlords around {N} are looking at an {RAREA} average of] {RENT} a month.",
        )
        s2 = self.say(dep_rule + "[ – money the check-out decides|, and the check-out decides how much goes back|. The inventory decides how much is returned|].")
        return h, self.para(s1, s2)

    def nearby_para(self):
        if not self.facts["N1"]:
            return ""
        return self.para(self.say(
            "[{N1} is {N1A} {N1D}|{N1A} to the {N1D} lies {N1}|The nearest neighbour, {N1}, is {N1K} {N1D}], [and|while] {N2} [is|sits] {N2K} {N2D}[; {N3} is {N3K} {N3D}|].",
            "[Heading|Going] {N1D} [from {N}|out of {N}], {N1} is {N1A} [away|off]; {N2} [lies|is] {N2K} {N2D}.",
            "[Neighbouring pages|Nearby places] [include|cover] {N1} ({N1K} {N1D}) and {N2} ({N2K} {N2D})."))

    def services(self):
        S, a = self.say, self.angle_keys
        check = S(
            "[A dated, photographed record|A room-by-room written and photo record|A full written record with photos] of [the {N} property|the {N} home|the home in {N}] [before the tenant moves in|at the start of the tenancy|when keys are handed over]"
            + ("[, each bedroom kept separate for sharers|, bedroom by bedroom for shared houses|]" if "students" in a else "")
            + ("[, fobs and permits included|, plus keys, fobs and permits|]" if "blocks" in a else "") + ".",
            "[Condition, contents and cleanliness|Every room, fixture and item|Décor, fittings and contents] [recorded|written up|photographed] [before a {N} tenancy starts|at the start of a {N} let|on move-in day in {N}].",
        )
        out = S(
            "[The leaving visit|The end-of-tenancy visit|The final inspection] [in {N}|for a {N} let|at the {N} property]: [each room checked against the check-in|a line-by-line comparison with the check-in], [with {N} wear and tear kept apart from damage|separating wear from damage at the {N} home|so {N} landlords see wear and damage apart]"
            + ("[, garden and garage included|, outside space included|]" if "family" in a else "") + ".",
            "[A room-by-room comparison|A line-by-line check] [when {N} tenants leave|at the end of a {N} tenancy], [setting fair wear against damage|marking what's wear and what's damage].",
        )
        mid = S(
            "[A visit part-way through|An interim check during|A routine visit mid-way through] [a {N} tenancy|the let in {N}|a tenancy in {N}] to [spot repairs early|catch damp, leaks and repairs|confirm the home is being looked after]"
            + ("[, useful with older homes like many in {N}|, worth it in {NS} older housing|]" if "old" in a else "") + ".",
        )
        titles = [
            self.h("Inventory and check-in", "Check-in and inventory", "The inventory", "Inventory at the start", "Inventory in {N}", "{N} check-ins"),
            self.h("Check-out", "Check-out report", "End-of-tenancy check-out", "The check-out", "{N} check-outs", "Leaving {N} lets"),
            self.h("Interim inspection", "Interim (mid-term) inspection", "Mid-tenancy visit", "Periodic inspection", "Inspections in {N}"),
        ]
        return [{"h": titles[0], "p": check}, {"h": titles[1], "p": out}, {"h": titles[2], "p": mid}]

    def write(self):
        F, p = self.facts, self.p
        self.angle_keys = self.angles()
        blocks = [self.intro()]
        order = self.angle_keys[:]
        self.rnd.shuffle(order) if self.rnd.random() < .3 else None
        heads = []
        for k in order:
            h, b = self.sec(k)
            if h:
                heads.append(h)
                blocks.append(f"<h2>{h}</h2>{b}")
        rh, rb = self.rents()
        if rh:
            pos = self.rnd.choice([1, len(blocks)])
            blocks.insert(pos, f"<h2>{rh}</h2>{rb}")
        np_ = self.nearby_para()
        if np_:
            blocks.append(np_)
        html = "\n".join(blocks)

        # Every H1 says "property inventory": it's the phrase people search for.
        h1 = self.say(
            "Property inventory clerk in {N}", "Property inventory clerk for {N}", "{N} property inventory clerk", "Property inventories in {N}",
            "Independent property inventory clerk, {N}", "{N} property inventories and check-outs", "Local property inventory clerk in {N}",
            "Find a property inventory clerk in {N}", "{N}: property inventories, check-ins and check-outs", "Book a property inventory clerk in {N}",
            "Property inventories in {N}, {COUNTY}", "Property inventory and check-out reports, {N}", "{N} property inventory and check-in clerk")
        lead = self.say(
            "[Inventories and check-outs|Check-ins and inventories|Inventory reports and check-outs] for [landlords and agents|letting agents and landlords] [in|across|around] {N}, [booked direct with|straight from|direct with] [a local independent clerk|an independent clerk|the clerk who covers {AREA}].",
            "[Book|Arrange|Request] [a property inventory|a property inventory or check-out|your next property inventory] in {N} [directly with the local clerk|without an agency in the middle|with the independent clerk for {AREA}].",
        )
        title = self.say(
            "Property Inventory Clerk {N} | Check-ins & Check-outs", "{N} Property Inventory Clerk | Book Direct", "Property Inventories in {N} | Independent Clerk",
            "{N} Property Inventory Clerk – Check-in & Check-out", "Property Inventory Reports {N} | Local Clerk", "Property Inventories & Check-outs in {N}",
            "{N} Property Inventory, Check-in & Check-out Clerk", "Independent Property Inventory Clerk in {N}, {COUNTY}", "Local Property Inventory Clerk, {N}")
        desc = self.say(
            "[Book|Find] an independent inventory clerk in {N}. {PRSN} homes here are privately let – [get check-ins and check-outs|inventories and check-outs] [done properly|booked direct].",
            "{N} inventory clerk for landlords and agents: [inventories|check-ins], check-outs and mid-term visits, [booked direct|no agency fees].",
            "[Inventories|Check-in reports] and check-outs in {N}, {COUNTY}, by an independent local clerk. [Book direct|Contact the clerk directly], no middleman.",
            "Need an inventory in {N}? [Request one from|Contact] the independent clerk covering {AREA}[ – check-ins, check-outs and inspections|].",
        )
        if len(desc) > 158:
            desc = desc[:155].rsplit(" ", 1)[0] + "…"
        labels = {
            "rental": self.say("{NS} rental market", "Renting in {N}: the numbers", "{N} in figures", "Rented homes in {N}", "The {N} rental picture"),
            "services": self.say("What the clerk does", "Reports a clerk covers in {N}", "Services in {N}", "What you can book", "Inventory services for {N}"),
            "also": self.say("Also in the {AREA} area", "More of the {AREA} area", "Elsewhere in {AREA}", "Other places covered with {N}"),
            "nearby": self.say("Nearby areas", "Close to {N}", "Places near {N}", "Neighbouring areas", "Around {N}"),
        }
        return {"h1": h1, "lead": lead, "title": title, "description": desc, "html": html, "services": self.services(), "labels": labels,
                "angles": self.angle_keys}


PAGE = {p["key"]: p for p in pages}
def tag_for(k, group):
    """A short label that tells same-named pages apart: territory if those differ, else postcode districts, else county."""
    p = PAGE[k]
    terrs = {PUBLIC_AREA[PAGE[g]["territory"]] for g in group}
    if len(terrs) == len(group):
        return PUBLIC_AREA[p["territory"]]
    if p["districts"]:
        return " ".join(p["districts"][:2])
    return p["county"]

def main():
    used = {}
    out = {}
    clash_total = 0
    # Bigger places first so they get first pick of phrasings.
    for p in sorted(pages, key=lambda x: -x["privateRented"]):
        pg = Page(p, used)
        out[p["key"]] = pg.write()
        clash_total += pg.clashes
    # Repair pass: rewrite any page that still shares a 13-word run with another, using a fresh seed.
    def page_grams(v):
        parts = [v["h1"], v["lead"], re.sub(r"<[^>]+>", " \n ", v["html"])] + [x["h"] + " \n " + x["p"] for x in v["services"]] + list(v["labels"].values())
        g = set()
        for chunk in " \n ".join(parts).split("\n"):
            w = re.findall(r"[a-z0-9£%']+", chunk.lower())
            g |= {" ".join(w[i:i + 13]) for i in range(len(w) - 12)}
        return g
    for rnd_ in range(6):
        owners = defaultdict(set)
        G = {k: page_grams(v) for k, v in out.items()}
        for k, g in G.items():
            for x in g:
                owners[x].add(k)
        bad = sorted({k for x, ks in owners.items() if len(ks) > 1 for k in ks})
        print(f"repair round {rnd_}: {len(bad)} pages share a run")
        if __import__("os").environ.get("DIAG"):
            import pickle; pickle.dump(out, open("/tmp/out06.pkl", "wb"))
            c = Counter({x: len(ks) for x, ks in owners.items() if len(ks) > 1})
            for x, n in c.most_common(15): print(n, x)
            raise SystemExit
        if not bad:
            break
        for k in bad:
            others = {}
            for x, ks in owners.items():
                if ks - {k}:
                    others[x] = next(iter(ks - {k}))
            p = PAGE[k]
            for attempt in range(1, 40):
                pg = Page(p, dict(others))
                pg.seed += attempt * 7919
                pg.rnd = random.Random(pg.seed)
                v = pg.write()
                if not (page_grams(v) & others.keys()):
                    break
            out[k] = v
            for x in page_grams(v):
                owners[x].add(k)

    # H1s must be unique too.
    hs = defaultdict(list)
    for k, v in out.items():
        hs[v["h1"].lower()].append(k)
    for t, ks in hs.items():
        if len(ks) > 1:
            for k in ks:
                county = next(p["county"] for p in pages if p["key"] == k)
                out[k]["h1"] = f"{out[k]['h1']} ({tag_for(k, ks)})"
    # Titles must be unique: add the county where a name repeats.
    seen = defaultdict(list)
    for k, v in out.items():
        seen[v["title"]].append(k)
    names = {p["key"]: p["name"] for p in pages}
    for t, ks in seen.items():
        if len(ks) > 1:
            for k in ks:
                county = next(p["county"] for p in pages if p["key"] == k)
                tag = tag_for(k, ks)
                out[k]["title"] = out[k]["title"].replace(" | ", f", {tag} | ", 1) if " | " in t else f"{t} ({tag})"
    import os
    os.makedirs("data/content", exist_ok=True)
    json.dump(out, open("data/content/pages.json", "w"), ensure_ascii=False)
    print("pages written:", len(out), "unresolved clashes:", clash_total)

if __name__ == "__main__":
    main()
