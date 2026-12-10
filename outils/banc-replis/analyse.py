"""Pourquoi les zones « echec_local » sont fausses : la decoupe montre-t-elle la valeur attendue ?
Compare la lecture du modele a celle de l'OCR local. Si le modele lit comme l'OCR local,
la decoupe montre probablement un AUTRE texte (boite voisine prise par rapprochement)."""
import json, re, sys, unicodedata, collections
from pathlib import Path
AR = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")
def norm(s): return re.sub(r"[^0-9A-Za-z]", "", unicodedata.normalize("NFKC", str(s)).translate(AR)).upper()
OUT = Path(sys.argv[1])
for f in sorted(OUT.glob("lu_*.jsonl")):
    rs = [json.loads(l) for l in f.open(encoding="utf-8")]
    ech = [r for r in rs if not r["ocr_local_juste"] and not r["erreur"] and r["lu"]]
    c = collections.Counter()
    for r in ech:
        lu, loc, att = norm(r["lu"]), norm(r["lu_ocr_local"]), r["attendu_norm"]
        c["juste" if att in lu else "comme_ocr_local" if lu == loc or (lu and lu in loc) else "autre"] += 1
    print(f"\n== {f.stem} : {len(ech)} zones echec_local lues ; {dict(c)}")
    for r in ech[:20]:
        print(f"  {r['champ'][:14]:14} att={r['attendu'][:20]!r:23} loc={r['lu_ocr_local'][:26]!r:29} mod={str(r['lu'])[:26]!r}")
