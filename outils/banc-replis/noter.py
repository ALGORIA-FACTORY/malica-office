"""Note les lectures : juste (valeur normalisee identique), vide (null : le modele s'abstient), faux.
Un faux est le pire cas : c'est ce que le moteur doit attraper."""
import json, sys, collections, statistics
sys.path.insert(0, str(__import__('pathlib').Path(__file__).resolve().parent))
from commun import norm
from pathlib import Path


OUT = Path(sys.argv[1])
for f in sorted(OUT.glob("lu_*.jsonl")):
    rs = [json.loads(l) for l in f.open(encoding="utf-8")]
    par = collections.defaultdict(collections.Counter)
    for r in rs:
        k = "panne" if r["erreur"] else "vide" if not r["lu"] else "juste" if r["attendu_norm"] in norm(r["lu"]) else "faux"
        for g in ("tout", r["style"], "echec_local" if not r["ocr_local_juste"] else "ok_local"): par[g][k] += 1
    lat = [r["latence_ms"] for r in {r["facture"]: r for r in rs}.values() if not r["erreur"]]
    pages = [r for r in {r["facture"]: r for r in rs}.values() if not r["erreur"] and r.get("jetons_in")]
    jin = statistics.mean(r["jetons_in"] for r in pages) if pages else 0
    jout = statistics.mean(r["jetons_out"] or 0 for r in pages) if pages else 0
    print(f"\n== {f.stem} ({rs[0]['modele']}) latence par page : mediane {statistics.median(lat) if lat else '-'} ms, max {max(lat) if lat else '-'} ms ; jetons par page : {jin:.0f} en entree, {jout:.0f} en sortie")
    for g, c in par.items():
        n = sum(c.values()); print(f"  {g:12} n={n:4}  juste {c['juste']/n:6.1%}  vide {c['vide']/n:6.1%}  faux {c['faux']/n:6.1%}  panne {c['panne']/n:6.1%}")
