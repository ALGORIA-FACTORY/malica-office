"""Construit le jeu de zones : pour chaque facture fictive, les boites ou l'OCR local
(RapidOCR, modele par defaut) a trouve une valeur attendue, ou l'a presque trouvee.
Sortie : zones/<facture>__<n>.png + zones.jsonl (attendu, lu par l'OCR, boite)."""
import json, re, sys, unicodedata
from pathlib import Path
from PIL import Image
from rapidocr import RapidOCR

JEU = Path(sys.argv[1]); PAGES = Path(sys.argv[2]); OUT = Path(sys.argv[3])
(OUT / "zones").mkdir(parents=True, exist_ok=True)
AR = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", str(s)).translate(AR)
    return re.sub(r"[^0-9A-Za-z]", "", s).upper()

def attendus(v: dict) -> list[tuple[str, str]]:
    t = v["totaux"]; out = []
    for k in ("total_ht_net", "tva_due", "fodec", "droit_timbre", "total_ttc", "retenue_source", "net_a_payer"):
        x = t.get(k)
        if x not in (None, "0", "0.000"): out.append((k, x))
    for i, l in enumerate(v.get("lignes", [])): out.append((f"ligne{i+1}_total_ht", l["total_ht"]))
    out.append(("mf_emetteur", v["emetteur"]["matricule_fiscal"]))
    if v["client"].get("matricule_fiscal"): out.append(("mf_client", v["client"]["matricule_fiscal"]))
    out.append(("numero", v["numero"]))
    return out

def proche(a: str, b: str) -> bool:
    if not a or not b: return False
    if a == b: return True
    if abs(len(a) - len(b)) > 2: return False
    diff = sum(x != y for x, y in zip(a, b)) + abs(len(a) - len(b))
    return diff <= 2

eng = RapidOCR()
sortie = (OUT / "zones.jsonl").open("w", encoding="utf-8")
for vt in sorted((JEU / "verite_terrain").glob("*.json")):
    v = json.loads(vt.read_text(encoding="utf-8")); nom = vt.stem
    img = Image.open(PAGES / f"{nom}.png").convert("RGB"); W, H = img.size
    r = eng(str(PAGES / f"{nom}.png"))
    boites = [] if r.boxes is None else list(zip(r.boxes, r.txts))
    pris = set()
    for champ, val in attendus(v):
        cible = norm(val)
        for i, (b, txt) in enumerate(boites):
            if i in pris: continue
            lu = norm(txt)
            # la valeur peut etre suivie ou precedee d'un libelle : on cherche dans le texte
            if cible in lu or proche(lu, cible) or any(proche(lu[j:j+len(cible)], cible) for j in range(0, max(1, len(lu)-len(cible)+1))):
                xs = [p[0] for p in b]; ys = [p[1] for p in b]
                x0, y0, x1, y1 = min(xs), min(ys), max(xs), max(ys)
                m = 0.35 * (y1 - y0)
                box = (max(0, x0 - m), max(0, y0 - m), min(W, x1 + m), min(H, y1 + m))
                n = len(pris); pris.add(i)
                f = OUT / "zones" / f"{nom}__{n:02d}.png"; img.crop(tuple(map(int, box))).save(f)
                sortie.write(json.dumps({"facture": nom, "style": v["style"], "degradation": v["degradation"],
                    "champ": champ, "attendu": val, "attendu_norm": cible, "lu_ocr_local": txt,
                    "ocr_local_juste": bool(cible in lu),
                    "boite": [round(float(b) / s, 4) for b, s in zip(box, (W, H, W, H))], "fichier": f.name}, ensure_ascii=False) + "\n")
                break
    print(nom, len(pris), flush=True)
