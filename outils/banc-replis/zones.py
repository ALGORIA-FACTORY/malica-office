"""Zones a VRAIE position : regenere les factures fictives avec le generateur du jeu, en notant
la boite de chaque texte au moment ou il est dessine (puis tournee comme la page degradee).
Chaque decoupe montre donc la valeur attendue, que l'OCR local la lise ou non : c'est le cas
de production, ou le moteur echoue sur une zone et la confie a l'IA.
Usage : python3 zones.py <dossier generateur> <sortie> [--polices-de-secours]
Sortie : pages/*.png, verite_terrain/*.json, zones/*.png, zones.jsonl (meme format que zones.py)."""
import json, math, os, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
from commun import norm, attendus
from PIL import Image, ImageDraw, ImageFont

GEN, OUT = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
SECOURS = "--polices-de-secours" in sys.argv  # essai local seulement : DejaVu a la place des polices absentes
sys.path.insert(0, str(GEN)); sys.argv = [sys.argv[0], str(OUT / "_gen")]
import make_invoices as G

REC, PAGE, EN_MAIN = [], {}, [None]

if SECOURS:
    _F = G.F
    def F(name, size):
        p = name if name.startswith("/") else os.path.join(G.FD, name + ".ttf")
        return _F(name if os.path.exists(p) else G.SYS + "DejaVuSans.ttf", size)
    G.F = F

_text = ImageDraw.ImageDraw.text
def text(self, xy, t, *a, **k):
    im = getattr(self, "_image", None)
    if im is not None and im.size == (G.W, G.H) and isinstance(t, str) and t.strip() and "\n" not in t:
        kk = {x: k[x] for x in ("font", "anchor", "direction", "language") if x in k}
        try: REC.append((t, self.textbbox(xy, t, **kk)))
        except Exception: pass
    return _text(self, xy, t, *a, **k)
ImageDraw.ImageDraw.text = text

_paste = Image.Image.paste
def paste(self, im, box=None, mask=None):
    if EN_MAIN[0] is not None and self.size == (G.W, G.H) and isinstance(box, tuple) and mask is not None:
        b = mask.getbbox()
        if b: REC.append((EN_MAIN[0], (box[0] + b[0], box[1] + b[1], box[0] + b[2], box[1] + b[3])))
    return _paste(self, im, box, mask)
Image.Image.paste = paste

_hand = G.hand
def hand(img, xy, s, *a, **k):
    EN_MAIN[0] = str(s)
    try: return _hand(img, xy, s, *a, **k)
    finally: EN_MAIN[0] = None
G.hand = hand

_degrade = G.degrade
def degrade(img, level, rng):
    etat = rng.getstate(); g = _degrade(img, level, rng)
    if level:
        import random; r = random.Random(); r.setstate(etat); r.random()
        ang = r.uniform(-0.6, 0.6) if level == 1 else r.uniform(-1.8, 1.8) if level == 2 else r.uniform(-3.5, 3.5)
        cx, cy, t = G.W / 2, G.H / 2, math.radians(ang)
        def tourne(x, y):  # Image.rotate : sens trigonometrique a l'ecran (y vers le bas)
            dx, dy = x - cx, y - cy
            return cx + dx * math.cos(t) + dy * math.sin(t), cy - dx * math.sin(t) + dy * math.cos(t)
        for i, (s, (x0, y0, x1, y1)) in enumerate(REC):
            pts = [tourne(x, y) for x, y in ((x0, y0), (x1, y0), (x0, y1), (x1, y1))]
            REC[i] = (s, (min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)))
    return g
G.degrade = degrade

_save = Image.Image.save
def save(self, fp, *a, **k):
    if isinstance(fp, str) and fp.endswith(".pdf"):
        nom = Path(fp).stem; (OUT / "pages").mkdir(parents=True, exist_ok=True)
        _save(self, OUT / "pages" / f"{nom}.png"); PAGE[nom] = list(REC); REC.clear(); return
    return _save(self, fp, *a, **k)
Image.Image.save = save

G.main()

from rapidocr import RapidOCR
eng = RapidOCR(); (OUT / "zones").mkdir(exist_ok=True)
sortie = (OUT / "zones.jsonl").open("w", encoding="utf-8"); manque = []
for nom, rec in sorted(PAGE.items()):
    v = json.loads((OUT / "_gen" / "verite_terrain" / f"{nom}.json").read_text(encoding="utf-8"))
    img = Image.open(OUT / "pages" / f"{nom}.png").convert("RGB"); W, H = img.size
    r = eng(str(OUT / "pages" / f"{nom}.png"))
    ocr = [] if r.boxes is None else [((min(p[0] for p in b), min(p[1] for p in b), max(p[0] for p in b), max(p[1] for p in b)), t) for b, t in zip(r.boxes, r.txts)]
    pris, n = set(), 0
    for champ, val in attendus(v):
        cible = norm(val)
        cand = [(0 if norm(s) == cible else len(norm(s)), i) for i, (s, _) in enumerate(rec) if i not in pris and cible in norm(s)]
        if not cand: manque.append((nom, champ, val)); continue
        i = min(cand)[1]; pris.add(i); x0, y0, x1, y1 = rec[i][1]
        m = 0.35 * (y1 - y0); box = (max(0, x0 - m), max(0, y0 - m), min(W, x1 + m), min(H, y1 + m))
        # ce que l'OCR local lit dans la zone : les boites dont le centre y tombe
        lus = [t for (a, b, c, d), t in ocr if box[0] <= (a + c) / 2 <= box[2] and box[1] <= (b + d) / 2 <= box[3]]
        f = OUT / "zones" / f"{nom}__{n:02d}.png"; img.crop(tuple(map(int, box))).save(f); n += 1
        sortie.write(json.dumps({"facture": nom, "style": v["style"], "degradation": v["degradation"], "champ": champ,
            "attendu": val, "attendu_norm": cible, "lu_ocr_local": " | ".join(lus), "ocr_local_juste": cible in norm("".join(lus)),
            "boite": [round(float(b) / s, 4) for b, s in zip(box, (W, H, W, H))], "fichier": f.name}, ensure_ascii=False) + "\n")
    print(nom, n, flush=True)
print("valeurs sans boite :", len(manque), manque[:10])
