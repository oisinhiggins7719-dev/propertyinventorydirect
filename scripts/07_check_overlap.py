"""Checks the written town pages for shared copy.

Rule (CLAUDE.md): no run of more than 12 words of body copy may appear on two pages.
Looks at everything the writer produced for each page: H1, lead, body, service blurbs and section labels.
Also flags duplicate titles, meta descriptions and H1s.
Run: python3 scripts/07_check_overlap.py   (exit code 1 if anything fails)
"""
import json, re, sys
from collections import defaultdict

d = json.load(open("data/content/pages.json"))
N = 13

def text(v):
    parts = [v["h1"], v["lead"], re.sub(r"<[^>]+>", " \n ", v["html"])]
    parts += [s["h"] + " \n " + s["p"] for s in v["services"]]
    parts += list(v["labels"].values())
    return " \n ".join(parts)

owners = defaultdict(set)
for k, v in d.items():
    for chunk in re.split(r"\n", text(v)):
        w = re.findall(r"[a-z0-9£%']+", chunk.lower())
        for i in range(len(w) - N + 1):
            owners[" ".join(w[i:i + N])].add(k)

shared = {g: ks for g, ks in owners.items() if len(ks) > 1}
pages_hit = set().union(*shared.values()) if shared else set()
print(f"pages: {len(d)}  shared {N}-word runs: {len(shared)}  pages involved: {len(pages_hit)}")
for g, ks in sorted(shared.items(), key=lambda x: -len(x[1]))[:15]:
    print(f"  {len(ks):4d}x  {g}")

fail = bool(shared)
for field in ["title", "description", "h1"]:
    c = defaultdict(list)
    for k, v in d.items():
        c[v[field].lower()].append(k)
    dups = {t: ks for t, ks in c.items() if len(ks) > 1}
    print(f"duplicate {field}s: {len(dups)}", list(dups.items())[:3])
    fail |= bool(dups)
lens = [len(v["description"]) for v in d.values()]
print("meta description length: min", min(lens), "max", max(lens))
sys.exit(1 if fail else 0)
