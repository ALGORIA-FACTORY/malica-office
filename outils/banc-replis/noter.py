"""Note les lectures : juste (valeur normalisee identique), vide (null : le modele s'abstient), faux.
Un faux est le pire cas : c'est ce que le moteur doit attraper."""
import json, re, sys, unicodedata, collections, statistics
from pathlib import Path
AR = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
def norm(s): return re.sub(r"[^0-9A-Za-z]", "", unicodedata.normalize("NFKC", str(s)).translate(AR)).upper()
OUT = Path(sys.argv[1])
for f in sorted(OUT.glob("lu_*.jsonl")):
    rs = [json.loads(l) for l in f.open(encoding="utf-8")]
    par = collections.defaultdict(collections.Counter)
    for r in rs:
        k = "panne" if r["erreur"] else "vide" if not r["lu"] else "juste" if r["attendu_norm"] in norm(r["lu"]) else "faux"
        for g in ("tout", r["style"], "echec_local" if not r["ocr_local_juste"] else "ok_local"): par[g][k] += 1
    lat = [r["latence_ms"] for r in {r["facture"]: r for r in rs}.values() if not r["erreur"]]
    print(f"\n== {f.stem} ({rs[0]['modele']}) latence par page : mediane {statistics.median(lat) if lat else '-'} ms, max {max(lat) if lat else '-'} ms")
    for g, c in par.items():
        n = sum(c.values()); print(f"  {g:12} n={n:4}  juste {c['juste']/n:6.1%}  vide {c['vide']/n:6.1%}  faux {c['faux']/n:6.1%}  panne {c['panne']/n:6.1%}")
