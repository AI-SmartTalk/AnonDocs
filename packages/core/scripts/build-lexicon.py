"""Construit data/lexique.json.gz. Usage : python3 -I build-lexicon.py <match-entities/dist/index.js> <an-array-of-french-words/index.json> <sortie>"""
import gzip, json, re, sys, unicodedata
def fold(s): return re.sub(r"\s+", " ", re.sub(r"[’'`]", "'", "".join(c for c in unicodedata.normalize("NFKD", s.replace("œ", "oe").replace("Œ", "OE").replace("æ", "ae")) if not unicodedata.combining(c))).lower()).strip()
src = open(sys.argv[1], encoding="utf8").read()
runs, cur, last = [], [], None
for m in re.finditer(r'\{\s*value: "([^"]+)",\s*freq: ([0-9.e+-]+)\s*\}', src):
    if last is not None and m.start() - last > 40: runs.append(cur); cur = []
    cur.append((m[1], float(m[2]))); last = m.end()
runs.append(cur)
print([(len(r), r[0], r[-1], sorted(r, key=lambda x: -x[1])[:4]) for r in runs])
if len(sys.argv) > 3:
    pick = lambda probe: next(r for r in runs if any(v == probe for v, _ in r))
    first, last_, city = pick("CAPUCINE"), pick("KERMARREC"), pick("LEZIGNAN-LA-CEBE")
    words = sorted({w for w in (fold(x) for x in json.load(open(sys.argv[2]))) if re.fullmatch(r"[a-z]{2,}", w)})
    out = {"prenoms": sorted({fold(v) for v, _ in first}), "noms": sorted({fold(v) for v, _ in last_}), "communes": sorted({fold(v) for v, _ in city}), "mots": words}
    raw = "\n".join(k + ":" + ",".join(v) for k, v in out.items()).encode()
    open(sys.argv[3], "wb").write(gzip.compress(raw, 9, mtime=0)); print({k: len(v) for k, v in out.items()}, len(gzip.compress(raw, 9)))
