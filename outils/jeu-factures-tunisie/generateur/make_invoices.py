"""Generate 100 fictitious Tunisian invoices (PDF) with ground truth for OCR testing.
ALGORIA FACTORY — synthetic test data. All parties and identifiers are invented."""
import csv, json, math, os, random, sys
from decimal import Decimal as D, ROUND_HALF_UP
from datetime import date, timedelta
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps, ImageChops
from num2words import num2words
import mf as MFCHK
from data import ISSUERS, CLIENTS, EXPORT_CLIENTS, PASSAGER, PRODUCTS, SIGNERS

SEED = 20261205
OUT = sys.argv[1] if len(sys.argv) > 1 else "out"
N = 100
W, H = 1240, 1754  # A4 @ 150 dpi
FD = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")
SYS = "/usr/share/fonts/truetype/dejavu/"
TIMBRE = D("1.000")
M = D("0.001")
def LTR(x): return "\u2066" + str(x) + "\u2069"

_fc = {}
def F(name, size):
    key = (name, size)
    if key not in _fc:
        path = name if name.startswith("/") else os.path.join(FD, name + ".ttf")
        _fc[key] = ImageFont.truetype(path, size)
    return _fc[key]

TYPED_FR = [("roboto-400", "roboto-700"), (SYS + "DejaVuSans.ttf", SYS + "DejaVuSans-Bold.ttf"),
            (SYS + "DejaVuSerif.ttf", SYS + "DejaVuSerif-Bold.ttf"), ("courier-prime-400", "courier-prime-700")]
TYPED_AR = [("amiri-400", "amiri-700"), ("noto-naskh-arabic-400", "noto-naskh-arabic-700"),
            ("cairo-400", "cairo-700"), ("tajawal-400", "tajawal-700")]
HAND_FR = ["caveat-400", "homemade-apple-400", "reenie-beanie-400", "nanum-pen-script-400", "caveat-600"]
HAND_AR = ["aref-ruqaa-400", "aref-ruqaa-700"]

# ---------------------------------------------------------------- money
def q(x): return D(x).quantize(M, ROUND_HALF_UP)
def dec(s): return D(s.replace(" ", "").replace(",", "."))
def fmt(x, ar=False):
    x = q(x); s = f"{x:,.3f}"
    return s.replace(",", " ").replace(".", ",") if not ar else s.replace(",", " ").replace(".", ",")

def words_fr(x):
    x = q(x); dn = int(x); mi = int((x - dn) * 1000)
    s = f"{num2words(dn, lang='fr')} dinar{'s' if dn > 1 else ''}"
    if mi: s += f" et {num2words(mi, lang='fr')} millime{'s' if mi > 1 else ''}"
    return s
def words_ar(x):
    x = q(x); dn = int(x); mi = int((x - dn) * 1000)
    s = f"{num2words(dn, lang='ar')} دينار"
    if mi: s += f" و{num2words(mi, lang='ar')} مليم"
    return s

# ---------------------------------------------------------------- scenario plan
SCEN = (["standard"] * 12 + ["multi_taux"] * 9 + ["remise_ligne"] * 10 + ["remise_globale"] * 8 + ["fodec"] * 8 +
        ["suspension_tva"] * 6 + ["export"] * 4 + ["ras_1pct"] * 10 + ["ras_tva_public"] * 4 + ["honoraires_ras"] * 9 +
        ["avoir"] * 4 + ["acompte"] * 4 + ["client_passager"] * 4 + ["remise_ras_combine"] * 8)
assert len(SCEN) == N, len(SCEN)
STYLES = ["fr_typed"] * 38 + ["ar_typed"] * 20 + ["bilingue"] * 12 + ["hand_fr"] * 18 + ["hand_ar"] * 12
DEGR = [0] * 22 + [1] * 38 + [2] * 28 + [3] * 12

def pick_issuer(rng, scen):
    if scen == "honoraires_ras": return rng.choice([i for i in ISSUERS if i.get("prof")])
    if scen == "fodec": return rng.choice([i for i in ISSUERS if i["ind"]])
    if scen == "export": return rng.choice([i for i in ISSUERS if i["k"] in ("OLIVA", "TEXCAP")])
    if scen == "client_passager": return rng.choice([i for i in ISSUERS if i["k"] in ("ELBARAKA", "SAHEL")])
    if scen == "multi_taux": return rng.choice([i for i in ISSUERS if i["k"] in ("SAHEL", "PHARMED")])
    return rng.choice([i for i in ISSUERS if not i.get("prof")])

def build(idx, rng):
    scen = SCEN[idx]
    iss = pick_issuer(rng, scen)
    if scen == "export": cli = rng.choice(EXPORT_CLIENTS)
    elif scen == "client_passager": cli = PASSAGER
    elif scen in ("ras_tva_public",): cli = rng.choice([c for c in CLIENTS if c["public"]])
    elif scen in ("ras_1pct", "remise_ras_combine"): cli = rng.choice(CLIENTS)
    else: cli = rng.choice([c for c in CLIENTS if not c["public"]])
    prods = PRODUCTS[iss["sector"]]
    nlines = rng.randint(1, 3) if scen == "honoraires_ras" else rng.randint(2, 7)
    if scen == "multi_taux":
        rates_needed = sorted({p[5] for p in prods})
        chosen = [rng.choice([p for p in prods if p[5] == r]) for r in rates_needed]
        chosen += rng.sample(prods, k=min(len(prods), max(0, nlines - len(chosen))))
    else:
        chosen = rng.sample(prods, k=min(nlines, len(prods)))
    lines = []
    for p in chosen:
        pu = dec(p[4]) * D(str(round(rng.uniform(0.92, 1.08), 3)))
        pu = q(pu)
        unit = p[2]
        if unit in ("u", "pce", "boîte", "sac", "carton", "pack", "bidon", "barre", "flacon", "seau", "rouleau", "carnet", "ex."):
            qty = D(rng.choice([1, 2, 3, 5, 10, 12, 20, 24, 40, 50, 100, 150, 200, 500]))
            if dec(p[4]) > 500: qty = D(rng.choice([1, 2, 3, 4]))
        elif unit in ("kg",): qty = D(rng.choice([250, 500, 1200, 3500]))
        elif unit in ("m", "m²"): qty = D(str(rng.choice([12.5, 40, 85, 120, 300])))
        else: qty = D(rng.choice([1, 1, 2, 3, 4, 5, 8]))
        rem = D(0)
        if scen in ("remise_ligne", "remise_ras_combine") and rng.random() < 0.75:
            rem = D(rng.choice([2, 3, 5, 7.5, 10, 12, 15]))
        ht = q(qty * pu * (1 - rem / 100))
        lines.append(dict(fr=p[0], ar=p[1], unit_fr=p[2], unit_ar=p[3], qty=qty, pu=pu, remise_pct=rem, ht=ht, tva=p[5]))
    brut = sum((q(l["qty"] * l["pu"]) for l in lines), D(0))
    ht_lines = sum((l["ht"] for l in lines), D(0))
    rem_lignes = brut - ht_lines
    rem_glob_pct = D(rng.choice([2, 3, 5, 8, 10])) if scen in ("remise_globale", "remise_ras_combine") and rng.random() < 0.8 else D(0)
    rem_glob = q(ht_lines * rem_glob_pct / 100)
    ht_net = ht_lines - rem_glob
    fodec = q(ht_net * D("0.01")) if (scen == "fodec" or (iss["ind"] and scen in ("standard", "remise_globale") and rng.random() < 0.5)) and scen != "export" else D(0)
    # TVA base by rate, global discount and FODEC spread pro rata
    bases = {}
    for l in lines:
        share = (l["ht"] / ht_lines) if ht_lines else D(0)
        b = l["ht"] - rem_glob * share + fodec * share
        bases[l["tva"]] = bases.get(l["tva"], D(0)) + b
    bases = {r: q(b) for r, b in sorted(bases.items(), reverse=True)}
    tva = {r: q(b * D(r) / 100) for r, b in bases.items()}
    tva_total = sum(tva.values(), D(0))
    suspended = D(0); attest = None; exo = None
    if scen == "suspension_tva":
        suspended = tva_total; tva_due = D(0)
        attest = f"{rng.randint(100, 999)}/{date(2026,1,1).year}/{rng.choice(['DGI','BCF'])}-{rng.randint(10,99)}"
    elif scen == "export":
        suspended = D(0); tva = {r: D(0) for r in tva}; tva_total = D(0); tva_due = D(0)
        exo = "Exportation — vente en exonération de TVA"
    else:
        tva_due = tva_total
    is_avoir = scen == "avoir"
    timbre = D(0) if is_avoir else TIMBRE
    ttc = ht_net + fodec + tva_due + timbre
    ras = D(0); ras_label = None; ras_tva = D(0)
    if scen in ("ras_1pct", "remise_ras_combine") and ttc >= 1000:
        ras = q(ttc * D("0.01")); ras_label = "Retenue à la source 1 % (TTC d'au moins 1 000 DT)"
    if scen == "ras_tva_public":
        ras = q(ttc * D("0.01")) if ttc >= 1000 else D(0)
        ras_tva = q(tva_due * D("0.25")) if ttc >= 1000 else D(0)
        ras_label = "Retenue à la source 1 % + retenue TVA 25 % (organisme public)"
    if scen == "honoraires_ras":
        ras = q(ttc * D("0.03")); ras_label = "Retenue à la source 3 % sur honoraires"
    acompte = q(ttc * D(rng.choice([20, 30, 40, 50])) / 100) if scen == "acompte" else D(0)
    net = ttc - ras - ras_tva - acompte
    return dict(scen=scen, iss=iss, cli=cli, lines=lines, brut=brut, rem_lignes=rem_lignes, rem_glob_pct=rem_glob_pct,
                rem_glob=rem_glob, ht_net=ht_net, fodec=fodec, bases=bases, tva=tva, tva_total=tva_total, tva_due=tva_due,
                suspended=suspended, attest=attest, exo=exo, timbre=timbre, ttc=ttc, ras=ras, ras_tva=ras_tva,
                ras_label=ras_label, acompte=acompte, net=net, is_avoir=is_avoir)

# ---------------------------------------------------------------- drawing helpers
INK_BLUE = (24, 48, 140); INK_BLACK = (25, 25, 30)
def text(d, xy, s, font, fill=(20, 20, 20), anchor="la", rtl=False):
    if rtl: d.text(xy, s, font=font, fill=fill, anchor=anchor, direction="rtl", language="ar")
    else: d.text(xy, s, font=font, fill=fill, anchor=anchor)

def tw(d, s, font, rtl=False):
    return d.textlength(s, font=font, direction="rtl" if rtl else None) if rtl else d.textlength(s, font=font)

def wrap(d, s, font, width, rtl=False):
    words, out, cur = s.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if tw(d, t, font, rtl) <= width: cur = t
        else: out.append(cur); cur = w
    if cur: out.append(cur)
    return out or [""]

def hand(img, xy, s, font, color=INK_BLUE, anchor="la", rtl=False, rng=None, max_rot=1.6):
    """Draw handwriting-like text: rendered on its own layer, slightly rotated and jittered."""
    rng = rng or random
    tmp = ImageDraw.Draw(Image.new("L", (1, 1)))
    bb = tmp.textbbox((0, 0), s, font=font, direction="rtl" if rtl else None, language="ar" if rtl else None)
    w, h = bb[2] - bb[0] + 20, bb[3] - bb[1] + 30
    lay = Image.new("L", (int(w), int(h)), 0)
    ImageDraw.Draw(lay).text((10 - bb[0], 12 - bb[1]), s, font=font, fill=255, direction="rtl" if rtl else None, language="ar" if rtl else None)
    lay = lay.rotate(rng.uniform(-max_rot, max_rot), resample=Image.BICUBIC, expand=True)
    x, y = xy
    if anchor[0] == "r": x -= lay.width - 10
    elif anchor[0] == "m": x -= lay.width // 2
    y += rng.randint(-3, 3) - 12
    ink = Image.new("RGB", lay.size, color)
    img.paste(ink, (int(x - 10), int(y)), lay.point(lambda v: int(v * rng.uniform(0.82, 0.97))))

def signature(img, box, rng, color):
    x0, y0, x1, y1 = box; s = 3
    lay = Image.new("L", ((x1 - x0) * s, (y1 - y0) * s), 0); d = ImageDraw.Draw(lay)
    Wl, Hl = lay.size
    n = rng.randint(2, 3)
    for k in range(n):
        pts = []; ph = [rng.uniform(0, 6.28) for _ in range(4)]
        a = [rng.uniform(0.15, 0.35) * Hl, rng.uniform(0.05, 0.18) * Hl]
        f = [rng.uniform(2.5, 6.0), rng.uniform(7, 14)]
        xs, xe = rng.uniform(0.02, 0.3) * Wl, rng.uniform(0.6, 0.98) * Wl
        for i in range(160):
            t = i / 159; x = xs + (xe - xs) * t + math.sin(t * f[1] + ph[2]) * 0.05 * Wl
            y = Hl / 2 + a[0] * math.sin(t * f[0] + ph[0]) + a[1] * math.sin(t * f[1] + ph[1]) + (k - n / 2) * 0.12 * Hl
            pts.append((x, y))
        d.line(pts, fill=255, width=rng.randint(4, 7), joint="curve")
    if rng.random() < 0.7:
        yy = Hl * rng.uniform(0.7, 0.85); d.line([(0.1 * Wl, yy), (0.9 * Wl, yy + rng.uniform(-15, 15))], fill=255, width=5)
    lay = lay.resize((x1 - x0, y1 - y0), Image.LANCZOS).rotate(rng.uniform(-8, 8), resample=Image.BICUBIC)
    img.paste(Image.new("RGB", lay.size, color), (x0, y0), lay)

def ink_texture(alpha, rng, strength=0.35):
    noise = Image.effect_noise(alpha.size, 90).filter(ImageFilter.GaussianBlur(1.4))
    noise = noise.point(lambda v: 255 if v > 255 * strength else int(v * 1.6))
    return ImageChops.multiply(alpha, noise)

def stamp_round(iss, rng, ar_centre=True):
    S = 520; lay = Image.new("L", (S, S), 0); d = ImageDraw.Draw(lay); c = S / 2
    d.ellipse((8, 8, S - 8, S - 8), outline=255, width=9); d.ellipse((70, 70, S - 70, S - 70), outline=255, width=5)
    f = F(SYS + "DejaVuSans-Bold.ttf", 34)
    top = (iss["fr"].upper() + " " + ("- " + iss["forme"].upper() if iss["forme"] in ("SARL", "SA", "SUARL") else ""))[:46]
    bot = iss["ville_fr"].upper().split(",")[0] + " • TUNISIE"
    def arc(txt, radius, start, end, inner=False):
        n = len(txt); span = end - start
        for i, ch in enumerate(txt):
            ang = start + span * (i + 0.5) / n
            g = Image.new("L", (48, 48), 0); ImageDraw.Draw(g).text((24, 24), ch, font=f, fill=255, anchor="mm")
            rot = -math.degrees(ang) - 90 if not inner else -math.degrees(ang) + 90
            g = g.rotate(rot, resample=Image.BICUBIC)
            x = c + radius * math.cos(ang) - 24; y = c + radius * math.sin(ang) - 24
            lay.paste(255, (int(x), int(y)), g)
    arc(top, 208, math.radians(-200), math.radians(20))
    arc(bot[::-1], 208, math.radians(35), math.radians(145), inner=True)
    cf = F("noto-naskh-arabic-700", 30); mf = F(SYS + "DejaVuSans-Bold.ttf", 28); sf = F(SYS + "DejaVuSans.ttf", 22)
    y = c - 95
    if ar_centre:
        for ln in wrap(d, iss["ar"], cf, 330, rtl=True)[:2]:
            d.text((c, y), ln, font=cf, fill=255, anchor="mm", direction="rtl", language="ar"); y += 44
    d.text((c, y + 10), "M.F : " + iss["mf"], font=mf, fill=255, anchor="mm")
    d.text((c, y + 50), "Tél : " + iss["tel"], font=sf, fill=255, anchor="mm")
    d.text((c, y + 82), "Le Gérant" if not iss.get("prof") else "", font=sf, fill=255, anchor="mm")
    return lay

def stamp_rect(iss, rng):
    Wd, Hd = 640, 300; lay = Image.new("L", (Wd, Hd), 0); d = ImageDraw.Draw(lay)
    d.rectangle((4, 4, Wd - 4, Hd - 4), outline=255, width=7); d.rectangle((16, 16, Wd - 16, Hd - 16), outline=255, width=3)
    fb = F(SYS + "DejaVuSans-Bold.ttf", 30); fn = F(SYS + "DejaVuSans.ttf", 22); fa = F("amiri-700", 30)
    y = 40
    d.text((Wd / 2, y), iss["fr"][:40], font=fb, fill=255, anchor="mm"); y += 42
    d.text((Wd / 2, y), iss["ar"], font=fa, fill=255, anchor="mm", direction="rtl", language="ar"); y += 44
    for ln in [iss["act_fr"], (iss["adr_fr"] + " — " + iss["ville_fr"])[:60], "Tél : " + iss["tel"],
               "M.F : " + iss["mf"] + "   RNE : " + iss["rne"]]:
        d.text((Wd / 2, y), ln, font=fn, fill=255, anchor="mm"); y += 34
    return lay

def apply_stamp(img, lay, center, rng, color, scale):
    lay = lay.resize((int(lay.width * scale), int(lay.height * scale)), Image.LANCZOS)
    lay = lay.rotate(rng.uniform(-18, 18), resample=Image.BICUBIC, expand=True)
    lay = ink_texture(lay, rng, rng.uniform(0.2, 0.45)).point(lambda v: int(v * rng.uniform(0.7, 0.9)))
    x, y = center[0] - lay.width // 2, center[1] - lay.height // 2
    region = img.crop((x, y, x + lay.width, y + lay.height))
    ink = Image.new("RGB", lay.size, color)
    # multiply-like blending: ink darkens what is beneath it
    blended = ImageChops.multiply(region, Image.composite(ink, Image.new("RGB", lay.size, "white"), lay))
    img.paste(blended, (x, y))

def logo(d, box, iss, rng, color):
    x0, y0, x1, y1 = box; kind = rng.randint(0, 2)
    ini = "".join(w[0] for w in iss["fr"].replace("'", " ").split() if w[0].isupper())[:3]
    if kind == 0: d.ellipse(box, fill=color)
    elif kind == 1: d.rounded_rectangle(box, 14, fill=color)
    else: d.polygon([(x0, y1), ((x0 + x1) / 2, y0), (x1, y1)], fill=color)
    d.text(((x0 + x1) / 2, (y0 + y1) / 2 + (10 if kind == 2 else 0)), ini, font=F(SYS + "DejaVuSans-Bold.ttf", 30), fill="white", anchor="mm")

# ---------------------------------------------------------------- degradation
def degrade(img, level, rng):
    if level == 0: return img
    g = img
    if level >= 1:
        tint = Image.new("RGB", g.size, (250, 247, 238) if rng.random() < 0.6 else (244, 244, 244))
        g = ImageChops.multiply(g, tint)
    ang = rng.uniform(-0.6, 0.6) if level == 1 else rng.uniform(-1.8, 1.8) if level == 2 else rng.uniform(-3.5, 3.5)
    g = g.rotate(ang, resample=Image.BICUBIC, fillcolor=(235, 235, 232) if level < 3 else (90, 90, 90))
    n = Image.effect_noise(g.size, [0, 10, 18, 28][level]).convert("RGB")
    g = ImageChops.add(ImageChops.multiply(g, Image.new("RGB", g.size, (235, 235, 235))), n.point(lambda v: v // 12))
    if level >= 2: g = g.filter(ImageFilter.GaussianBlur(rng.uniform(0.4, 0.9)))
    if level == 3:
        # shadow on one edge and lower contrast, like a phone photo of a page
        mask = Image.linear_gradient("L").resize(g.size).point(lambda v: int(v * 0.35))
        if rng.random() < 0.5: mask = mask.transpose(Image.FLIP_TOP_BOTTOM)
        g = Image.composite(Image.new("RGB", g.size, (60, 60, 60)), g, mask)
        g = ImageOps.autocontrast(g, cutoff=1).point(lambda v: int(40 + v * 0.8))
    return g

# ---------------------------------------------------------------- layouts
def labels(lang):
    if lang == "ar":
        return dict(fact="فاتورة", avoir="فاتورة تعديلية (إرجاع)", hon="مذكرة أتعاب", num="عدد", date="التاريخ", client="الحريف",
                    adr="العنوان", mf="المعرف الجبائي", desig="البيان", qte="الكمية", unite="الوحدة", pu="س.ف دون أداء", rem="تخفيض",
                    tot="المجموع د.أ", tva="أ.ق.م", brut="المجموع الخام دون أداء", remg="تخفيض جملي", htnet="المجموع الصافي دون أداء",
                    fodec="معلوم فوداك 1 %", base="قاعدة أ.ق.م", tvam="مبلغ أ.ق.م", susp="أ.ق.م الموقوفة", timbre="الطابع الجبائي",
                    ttc="المجموع بإحتساب الأداءات", ras="الخصم من المورد", rastva="خصم أ.ق.م 25 %", acompte="تسبقة مدفوعة", net="الصافي للدفع",
                    arrete="أوقفت هذه الفاتورة على مبلغ :", cachet="الختم والإمضاء", reg="طريقة الخلاص : تحويل بنكي / صك",
                    attest="شهادة الشراء بتوقيف أ.ق.م عدد", exo="معفى من أ.ق.م — تصدير", ref="تخص الفاتورة عدد", tel="الهاتف", rne="المعرف الوحيد")
    return dict(fact="FACTURE", avoir="FACTURE D'AVOIR", hon="NOTE D'HONORAIRES", num="N°", date="Date", client="Client",
                adr="Adresse", mf="Matricule fiscal", desig="Désignation", qte="Qté", unite="Unité", pu="P.U. HT", rem="Rem. %",
                tot="Total HT", tva="TVA %", brut="Total HT brut", remg="Remise globale", htnet="Total HT net",
                fodec="FODEC 1 %", base="Base TVA", tvam="Montant TVA", susp="TVA suspendue", timbre="Droit de timbre",
                ttc="Total TTC", ras="Retenue à la source", rastva="Retenue TVA 25 %", acompte="Acompte reçu", net="Net à payer",
                arrete="Arrêtée la présente facture à la somme de :", cachet="Cachet et signature", reg="Règlement : virement bancaire / chèque",
                attest="Attestation d'achat en suspension de TVA n°", exo="Exonération de TVA — exportation", ref="Se rapporte à la facture n°",
                tel="Tél", rne="Identifiant RNE")

def doc_title(inv, L):
    if inv["is_avoir"]: return L["avoir"]
    if inv["iss"].get("prof"): return L["hon"]
    return L["fact"]

def totals_rows(inv, L, ar=False):
    rows = []
    if inv["rem_lignes"] or inv["rem_glob"]: rows.append((L["brut"], inv["brut"]))
    if inv["rem_lignes"]: rows.append((("تخفيضات الأسطر" if ar else "Remises lignes"), -inv["rem_lignes"]))
    if inv["rem_glob"]: rows.append((f"{L['remg']} {inv['rem_glob_pct']:g} %", -inv["rem_glob"]))
    rows.append((L["htnet"], inv["ht_net"]))
    if inv["fodec"]: rows.append((L["fodec"], inv["fodec"]))
    for r, b in inv["bases"].items():
        if inv["exo"]: continue
        rows.append((f"{L['base']} {r} %", b))
        rows.append((f"{L['tvam']} {r} %" + (" (" + ("موقوفة" if ar else "suspendue") + ")" if inv["suspended"] else ""), inv["tva"][r]))
    if inv["suspended"]: rows.append((L["susp"], inv["suspended"]))
    if inv["timbre"]: rows.append((L["timbre"], inv["timbre"]))
    rows.append((L["ttc"], inv["ttc"]))
    if inv["ras"]: rows.append((L["ras"] + (" 3 %" if inv["scen"] == "honoraires_ras" else " 1 %"), -inv["ras"]))
    if inv["ras_tva"]: rows.append((L["rastva"], -inv["ras_tva"]))
    if inv["acompte"]: rows.append((L["acompte"], -inv["acompte"]))
    if inv["ras"] or inv["ras_tva"] or inv["acompte"]: rows.append((L["net"], inv["net"]))
    return rows

def sign(x, neg):
    return ("- " if neg else "") + fmt(abs(x))

def render_typed(inv, meta, rng, lang):
    ar = lang == "ar"; bil = lang == "bil"; L = labels("ar" if ar else "fr"); LA = labels("ar")
    img = Image.new("RGB", (W, H), "white"); d = ImageDraw.Draw(img)
    fr_reg, fr_bold = rng.choice(TYPED_FR); ar_reg, ar_bold = rng.choice(TYPED_AR)
    reg, bold = (ar_reg, ar_bold) if ar else (fr_reg, fr_bold)
    accent = rng.choice([(20, 60, 110), (30, 30, 30), (120, 30, 30), (20, 90, 60), (70, 40, 110)])
    iss, cli = inv["iss"], inv["cli"]
    R = W - 80; Lx = 80
    # header
    if ar:
        logo(d, (R - 110, 60, R, 170), iss, rng, accent)
        text(d, (R - 130, 64), iss["ar"], F(bold, 34), accent, "ra", rtl=True)
        y = 112
        for ln in [iss["act_ar"], iss["adr_ar"] + " — " + iss["ville_ar"], f"{L['tel']} : {LTR(iss['tel'])}",
                   f"{L['mf']} : {LTR(iss['mf'])}", f"{L['rne']} : {LTR(iss['rne'])}"]:
            text(d, (R - 130, y), ln, F(reg, 22), (40, 40, 40), "ra", rtl=True); y += 32
    else:
        logo(d, (Lx, 60, Lx + 110, 170), iss, rng, accent)
        text(d, (Lx + 130, 62), iss["fr"], F(bold, 30), accent)
        y = 104
        sub = [f"{iss['forme']} — {iss['act_fr']}", f"{iss['adr_fr']}, {iss['ville_fr']}", f"{L['tel']} : {iss['tel']}",
               f"{L['mf']} : {iss['mf']}    {L['rne']} : {iss['rne']}"]
        for ln in sub: text(d, (Lx + 130, y), ln, F(reg, 20), (40, 40, 40)); y += 28
        if bil: text(d, (R, 66), iss["ar"], F(ar_bold, 28), accent, "ra", rtl=True)
    d.line((Lx, 285, R, 285), fill=accent, width=3)
    # title block
    title = doc_title(inv, L)
    ty = 305
    if ar:
        text(d, (R, ty), f"{title} {L['num']} {LTR(meta['numero'])}", F(bold, 38), accent, "ra", rtl=True)
        text(d, (R, ty + 56), f"{L['date']} : {meta['date_txt']}", F(reg, 24), anchor="ra", rtl=True)
        if inv["is_avoir"]: text(d, (R, ty + 90), f"{L['ref']} {LTR(meta['ref_facture'])}", F(reg, 22), anchor="ra", rtl=True)
    else:
        text(d, (Lx, ty), f"{title} {L['num']} {meta['numero']}", F(bold, 34), accent)
        if bil: text(d, (R, ty), f"{doc_title(inv, LA)} {LA['num']} {meta['numero']}", F(ar_bold, 30), accent, "ra", rtl=True)
        text(d, (Lx, ty + 52), f"{L['date']} : {meta['date_txt']}" + (f"   /   {meta['lieu']}" if rng.random() < 0.5 else ""), F(reg, 22))
        if inv["is_avoir"]: text(d, (Lx, ty + 84), f"{L['ref']} {meta['ref_facture']} du {meta['ref_date']}", F(reg, 20))
    # client box
    bx0, by0, bx1, by1 = (Lx, 430, Lx + 560, 575) if ar else (R - 560, 410, R, 560)
    d.rectangle((bx0, by0, bx1, by1), outline=(120, 120, 120), width=2)
    if ar:
        text(d, (bx1 - 16, by0 + 10), f"{L['client']} : {cli['ar']}", F(bold, 24), anchor="ra", rtl=True)
        text(d, (bx1 - 16, by0 + 52), f"{L['adr']} : {cli['adr_ar']}", F(reg, 21), anchor="ra", rtl=True)
        text(d, (bx1 - 16, by0 + 92), f"{L['mf']} : {LTR(cli['mf'] or '—')}", F(reg, 21), anchor="ra", rtl=True)
    else:
        text(d, (bx0 + 14, by0 + 10), L["client"] + " :", F(reg, 18), (90, 90, 90))
        yy = by0 + 34
        for ln in wrap(d, cli["fr"], F(bold, 22), 530)[:2]: text(d, (bx0 + 14, yy), ln, F(bold, 22)); yy += 30
        text(d, (bx0 + 14, yy), cli["adr_fr"], F(reg, 19)); yy += 28
        text(d, (bx0 + 14, yy), f"{L['mf']} : {cli['mf'] or 'non assujetti'}", F(reg, 19))
    # table
    ty0 = 610
    if ar:
        cols = [("desig", 440), ("unite", 90), ("qte", 90), ("pu", 160), ("rem", 85), ("tva", 70), ("tot", 165)]
    else:
        cols = [("desig", 450), ("unite", 80), ("qte", 90), ("pu", 140), ("rem", 80), ("tva", 70), ("tot", 170)]
    total_w = sum(c[1] for c in cols); scale = (R - Lx) / total_w; cols = [(k, w * scale) for k, w in cols]
    xs = []; x = R if ar else Lx
    for k, w in cols:
        xs.append((k, x, x - w if ar else x + w)); x = x - w if ar else x + w
    hf = F(bold, 19 if not ar else 20); rf = F(reg, 19 if not ar else 20)
    d.rectangle((Lx, ty0, R, ty0 + 44), fill=accent if rng.random() < 0.6 else (225, 225, 225))
    hc = "white" if d.im.getpixel((Lx + 2, ty0 + 2)) != (225, 225, 225) else (20, 20, 20)
    for k, a, b in xs:
        cx = (a + b) / 2
        text(d, (cx, ty0 + 22), L[k], hf, hc, "mm", rtl=ar)
    y = ty0 + 54
    for ln in inv["lines"]:
        desc = ln["ar"] if ar else ln["fr"]
        dl = wrap(d, desc, rf, abs(xs[0][2] - xs[0][1]) - 20, rtl=ar)
        vals = dict(unite=ln["unit_ar"] if ar else ln["unit_fr"], qte=f"{ln['qty']:g}".replace(".", ","), pu=fmt(ln["pu"]),
                    rem=(f"{ln['remise_pct']:g}".replace(".", ",") if ln["remise_pct"] else "—"), tva=str(ln["tva"]), tot=fmt(ln["ht"]))
        for i, s in enumerate(dl):
            if ar: text(d, (xs[0][1] - 10, y + i * 28), s, rf, anchor="ra", rtl=True)
            else: text(d, (xs[0][1] + 10, y + i * 28), s, rf)
        if bil and not ar: text(d, (xs[0][1] + 10, y + len(dl) * 28), ln["ar"], F(ar_reg, 17), (90, 90, 90), anchor="la", rtl=True)
        for k, a, b in xs[1:]:
            if k in ("pu", "tot", "qte"):
                text(d, ((min(a, b) + 8) if ar else (max(a, b) - 10), y), vals[k], rf, anchor="la" if ar else "ra")
            else:
                text(d, ((a + b) / 2, y + 12), vals[k], rf, anchor="mm", rtl=ar and k == "unite")
        y += 28 * len(dl) + (30 if bil else 0) + 14
        d.line((Lx, y - 6, R, y - 6), fill=(215, 215, 215), width=1)
    for k, a, b in xs: d.line((a, ty0, a, y), fill=(190, 190, 190), width=1)
    d.line((xs[-1][2], ty0, xs[-1][2], y), fill=(190, 190, 190), width=1)
    d.rectangle((Lx, ty0, R, y), outline=(150, 150, 150), width=2)
    # totals
    rows = totals_rows(inv, L, ar)
    tx0, tx1 = (Lx, Lx + 560) if ar else (R - 560, R)
    yy = y + 24
    for lab, val in rows:
        strong = lab in (L["ttc"], L["net"])
        fnt = F(bold if strong else reg, 22 if strong else 20)
        if strong: d.rectangle((tx0, yy - 4, tx1, yy + 30), fill=(238, 238, 238))
        if ar:
            text(d, (tx1 - 10, yy), lab, fnt, anchor="ra", rtl=True); text(d, (tx0 + 10, yy), sign(val, val < 0), fnt)
        else:
            text(d, (tx0 + 10, yy), lab, fnt); text(d, (tx1 - 10, yy), sign(val, val < 0), fnt, anchor="ra")
        yy += 34
    # notes left (FR) / right (AR)
    nx = (R if ar else Lx); ny = y + 24; nw = 520
    notes = []
    if inv["attest"]: notes.append(f"{L['attest']} {LTR(inv['attest']) if ar else inv['attest']}")
    if inv["exo"]: notes.append(L["exo"])
    if inv["ras_label"] and not ar: notes.append(inv["ras_label"])
    notes.append(L["reg"])
    if inv["acompte"]: notes.append(("تسبقة بتاريخ " if ar else "Acompte reçu le ") + meta["acompte_date"])
    for n_ in notes:
        for s in wrap(d, n_, F(reg, 19), nw, rtl=ar):
            text(d, (nx, ny), s, F(reg, 19), (50, 50, 50), "ra" if ar else "la", rtl=ar); ny += 28
        ny += 6
    yw = max(yy, ny) + 20
    amt = inv["net"] if (inv["ras"] or inv["acompte"]) and False else inv["ttc"]
    words = words_ar(amt) if ar else words_fr(amt)
    for i, s in enumerate(wrap(d, f"{L['arrete']} {words}.", F(reg, 20), R - Lx, rtl=ar)):
        text(d, (R if ar else Lx, yw + i * 30), s, F(reg, 20), anchor="ra" if ar else "la", rtl=ar)
    meta["montant_lettres"] = words
    # stamp + signature zone
    sy = min(max(yw + 60, H - 470), H - 420)
    sx = (Lx + 230) if ar else (R - 260)
    text(d, (sx, sy - 10), L["cachet"], F(bold, 20), (60, 60, 60), "mm", rtl=ar)
    return img, (sx, sy + 120), (Lx, H - 50, R)

def render_hand(inv, meta, rng, lang):
    ar = lang == "ar"; L = labels(lang)
    img = Image.new("RGB", (W, H), (252, 252, 250)); d = ImageDraw.Draw(img)
    iss, cli = inv["iss"], inv["cli"]
    pr = (30, 30, 30); red = (190, 30, 30); grid = (150, 170, 200)
    pf = F("amiri-700" if ar else SYS + "DejaVuSerif-Bold.ttf", 30); ps = F("amiri-400" if ar else SYS + "DejaVuSerif.ttf", 19)
    hf = F(rng.choice(HAND_AR if ar else HAND_FR), 34 if ar else 36); hs = F(hf.path, 30 if ar else 32)
    ink = rng.choice([INK_BLUE, INK_BLUE, INK_BLACK, (35, 35, 110)])
    R, Lx = W - 70, 70
    # pre-printed carnet header (bilingual like most Tunisian carnets)
    d.rectangle((Lx, 50, R, 250), outline=pr, width=2)
    text(d, (Lx + 20, 62), iss["fr"], F(SYS + "DejaVuSerif-Bold.ttf", 26), pr)
    text(d, (R - 20, 62), iss["ar"], F("amiri-700", 28), pr, "ra", rtl=True)
    text(d, (Lx + 20, 102), iss["act_fr"], ps, pr); text(d, (R - 20, 104), iss["act_ar"], F("amiri-400", 22), pr, "ra", rtl=True)
    text(d, (Lx + 20, 134), iss["adr_fr"] + " — " + iss["ville_fr"], F(SYS + "DejaVuSerif.ttf", 17), pr)
    text(d, (R - 20, 140), iss["adr_ar"] + " — " + iss["ville_ar"], F("amiri-400", 20), pr, "ra", rtl=True)
    text(d, (Lx + 20, 166), f"Tél : {iss['tel']}", F(SYS + "DejaVuSerif.ttf", 17), pr)
    text(d, (Lx + 20, 196), f"M.F : {iss['mf']}", F(SYS + "DejaVuSerif-Bold.ttf", 19), pr)
    text(d, (R - 20, 196), f"المعرف الجبائي : {LTR(iss['mf'])}", F("amiri-700", 22), pr, "ra", rtl=True)
    title = doc_title(inv, L)
    text(d, (W / 2, 290), title, pf, pr, "mm", rtl=ar)
    tlen = tw(d, title, pf, ar) / 2 + 30
    if ar: text(d, (W / 2 - tlen, 290), f"N° {meta['carnet_no']}", F(SYS + "DejaVuSans-Bold.ttf", 30), red, "rm")
    else: text(d, (W / 2 + tlen, 290), f"N° {meta['carnet_no']}", F(SYS + "DejaVuSans-Bold.ttf", 30), red, "lm")  # pre-printed red number
    # header fields
    y = 350
    fields = [(L["date"], meta["date_hand"]), (L["client"], cli["ar"] if ar else cli["fr"]),
              (L["adr"], cli["adr_ar"] if ar else cli["adr_fr"]), (L["mf"], cli["mf"] or "—")]
    if inv["is_avoir"]: fields.append((L["ref"], meta["ref_facture"]))
    for lab, val in fields:
        if ar:
            text(d, (R, y), lab + " :", ps, pr, "ra", rtl=True); lw = tw(d, lab + " :", ps, True)
            d.line((Lx, y + 30, R - lw - 12, y + 30), fill=grid, width=1)
            hand(img, (R - lw - 24, y - 6), val, hs, ink, "ra", rtl=True, rng=rng)
        else:
            text(d, (Lx, y), lab + " :", ps, pr); lw = tw(d, lab + " :", ps)
            d.line((Lx + lw + 12, y + 30, R, y + 30), fill=grid, width=1)
            hand(img, (Lx + lw + 24, y - 8), val, hs, ink, rng=rng)
        y += 52
    # table grid
    t0 = y + 20; rows_n = 9
    cols = [("qte", 110), ("desig", 560), ("pu", 180), ("tot", 200), ("tva", 50)] if not ar else [("tot", 200), ("pu", 180), ("desig", 560), ("qte", 110), ("tva", 50)]
    sc = (R - Lx) / sum(c[1] for c in cols); xs = []; x = Lx
    for k, w in cols: xs.append((k, x, x + w * sc)); x += w * sc
    d.rectangle((Lx, t0, R, t0 + 46 + rows_n * 52), outline=pr, width=2)
    d.line((Lx, t0 + 46, R, t0 + 46), fill=pr, width=2)
    for k, a, b in xs:
        d.line((b, t0, b, t0 + 46 + rows_n * 52), fill=pr, width=1)
        text(d, ((a + b) / 2, t0 + 23), L[k] if k != "tva" else "%", F("amiri-700" if ar else SYS + "DejaVuSerif-Bold.ttf", 18), pr, "mm", rtl=ar)
    for i in range(1, rows_n): d.line((Lx, t0 + 46 + i * 52, R, t0 + 46 + i * 52), fill=grid, width=1)
    col = {k: (a, b) for k, a, b in xs}
    for i, ln in enumerate(inv["lines"][:rows_n]):
        yy = t0 + 52 + i * 52
        desc = ln["ar"] if ar else ln["fr"]
        if ln["remise_pct"]: desc += (f" (تخفيض {ln['remise_pct']:g}%)" if ar else f" (rem. {ln['remise_pct']:g}%)")
        f2 = hs
        while tw(d, desc, f2, ar) > (col["desig"][1] - col["desig"][0]) - 16 and f2.size > 18: f2 = F(f2.path, f2.size - 2)
        if ar: hand(img, (col["desig"][1] - 10, yy), desc, f2, ink, "ra", rtl=True, rng=rng, max_rot=0.8)
        else: hand(img, (col["desig"][0] + 12, yy), desc, f2, ink, rng=rng, max_rot=0.8)
        hand(img, ((col["qte"][0] + col["qte"][1]) / 2, yy), f"{ln['qty']:g}".replace(".", ","), hs, ink, "ma", rng=rng)
        hand(img, (col["pu"][1] - 10, yy), fmt(ln["pu"]), F(hs.path, hs.size - 2), ink, "ra", rng=rng)
        hand(img, (col["tot"][1] - 10, yy), fmt(ln["ht"]), F(hs.path, hs.size - 2), ink, "ra", rng=rng)
        hand(img, ((col["tva"][0] + col["tva"][1]) / 2, yy), str(ln["tva"]), F(hs.path, hs.size - 6), ink, "ma", rng=rng)
    # totals: printed labels, handwritten amounts
    rows = totals_rows(inv, L, ar)
    ty = t0 + 46 + rows_n * 52 + 24
    tx0, tx1 = (Lx, Lx + 600) if ar else (R - 600, R)
    for lab, val in rows:
        f_ = F("amiri-400" if ar else SYS + "DejaVuSerif.ttf", 18)
        if ar:
            text(d, (tx1, ty), lab, f_, pr, "ra", rtl=True)
            hand(img, (tx0 + 150, ty - 4), sign(val, val < 0), F(hs.path, hs.size - 2), ink, "ra", rng=rng)
        else:
            text(d, (tx0, ty), lab, f_, pr)
            hand(img, (tx1 - 10, ty - 4), sign(val, val < 0), F(hs.path, hs.size - 2), ink, "ra", rng=rng)
        d.line((tx0, ty + 30, tx1, ty + 30), fill=grid, width=1); ty += 40
    ny = t0 + 46 + rows_n * 52 + 24; nx0 = R - 520 if ar else Lx
    if inv["attest"] or inv["exo"] or inv["ras_label"]:
        nt = []
        if inv["attest"]: nt.append(f"{L['attest']} {LTR(inv['attest']) if ar else inv['attest']}")
        if inv["exo"]: nt.append(L["exo"])
        if inv["ras_label"] and not ar: nt.append(inv["ras_label"])
        for n_ in nt:
            for s in wrap(d, n_, F(hs.path, 26), 500, rtl=ar):
                hand(img, ((nx0 + 500) if ar else nx0, ny), s, F(hs.path, 26), ink, "ra" if ar else "la", rtl=ar, rng=rng); ny += 40
    yw = max(ty, ny) + 16
    words = words_ar(inv["ttc"]) if ar else words_fr(inv["ttc"])
    meta["montant_lettres"] = words
    text(d, (R if ar else Lx, yw), L["arrete"], F("amiri-400" if ar else SYS + "DejaVuSerif.ttf", 18), pr, "ra" if ar else "la", rtl=ar)
    yw += 34
    for s in wrap(d, words, F(hs.path, 30), R - Lx - 40, rtl=ar)[:3]:
        hand(img, (R - 10 if ar else Lx + 10, yw), s, F(hs.path, 30), ink, "ra" if ar else "la", rtl=ar, rng=rng); yw += 44
    sy = min(max(yw + 60, H - 470), H - 420)
    sx = (Lx + 250) if ar else (R - 280)
    text(d, (sx, sy - 14), L["cachet"], F("amiri-700" if ar else SYS + "DejaVuSerif-Bold.ttf", 18), pr, "mm", rtl=ar)
    return img, (sx, sy + 120), (Lx, H - 50, R)

# ---------------------------------------------------------------- main
MONTHS_AR = ["جانفي", "فيفري", "مارس", "أفريل", "ماي", "جوان", "جويلية", "أوت", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
def main():
    for x in ISSUERS + CLIENTS:
        assert not MFCHK.check(x["mf"]), x["mf"]
    rng = random.Random(SEED)
    os.makedirs(os.path.join(OUT, "pdf"), exist_ok=True); os.makedirs(os.path.join(OUT, "verite_terrain"), exist_ok=True)
    styles = STYLES[:]; rng.shuffle(styles); degr = DEGR[:]; rng.shuffle(degr); order = list(range(N)); rng.shuffle(order)
    dates = sorted(date(2026, 1, 5) + timedelta(days=rng.randint(0, 325)) for _ in range(N))
    counters = {}; carnet = {}
    manifest = []
    invs = []
    for i in range(N):
        sc_idx = order[i]
        inv = build(sc_idx, rng)
        invs.append(inv)
    # numbering: chronological per issuer, unbroken series
    per_iss = {}
    for i, inv in enumerate(invs): per_iss.setdefault(inv["iss"]["k"], []).append(i)
    numbers = {}
    for k, idxs in per_iss.items():
        start = rng.randint(12, 380); fmt_kind = rng.randint(0, 3)
        for j, i in enumerate(idxs):
            n = start + j
            numbers[i] = [f"FA-2026/{n:05d}", f"2026-{n:04d}", f"{n:04d}/2026", f"F26{n:05d}"][fmt_kind]
            carnet[i] = f"{(start * 7 + j + 1000):06d}"
    for i, inv in enumerate(invs):
        style = styles[i]; level = degr[i]
        if style.startswith("hand") and level == 0: level = 1
        dt = dates[i]
        lang = "ar" if style in ("ar_typed", "hand_ar") else ("bil" if style == "bilingue" else "fr")
        meta = dict(numero=numbers[i], carnet_no=carnet[i],
                    date_txt=(f"{dt.day} {MONTHS_AR[dt.month-1]} {dt.year}" if lang == "ar" else dt.strftime("%d/%m/%Y")),
                    date_hand=(f"{dt.day:02d}/{dt.month:02d}/{dt.year}" if rng.random() < 0.7 else f"{dt.day}-{dt.month}-{str(dt.year)[2:]}"),
                    lieu=inv["iss"]["ville_fr"].split(",")[0] + (", le " + dt.strftime("%d/%m/%Y")),
                    ref_facture=f"FA-2026/{rng.randint(10, 300):05d}", ref_date=(dt - timedelta(days=rng.randint(5, 40))).strftime("%d/%m/%Y"),
                    acompte_date=(dt - timedelta(days=rng.randint(3, 20))).strftime("%d/%m/%Y"))
        if style.startswith("hand"):
            img, stamp_c, foot = render_hand(inv, meta, rng, "ar" if style == "hand_ar" else "fr")
        else:
            img, stamp_c, foot = render_typed(inv, meta, rng, lang)
        color = rng.choice([(30, 60, 170), (60, 50, 160), (95, 40, 140), (30, 90, 170)])
        kind = rng.choice(["round", "rect", "round", "both"])
        if kind in ("round", "both"): apply_stamp(img, stamp_round(inv["iss"], rng), (stamp_c[0] + rng.randint(-40, 40), stamp_c[1] + rng.randint(-30, 30)), rng, color, rng.uniform(0.5, 0.62))
        if kind in ("rect", "both"): apply_stamp(img, stamp_rect(inv["iss"], rng), (stamp_c[0] + rng.randint(-60, 20), stamp_c[1] + (95 if kind == "both" else 0)), rng, color, rng.uniform(0.55, 0.68))
        sig_c = rng.choice([INK_BLUE, INK_BLACK, (20, 30, 90)])
        signature(img, (stamp_c[0] - 150 + rng.randint(-40, 40), stamp_c[1] - 70 + rng.randint(-20, 20), stamp_c[0] + 150, stamp_c[1] + 70), rng, sig_c)
        d = ImageDraw.Draw(img)
        d.text(((foot[0] + foot[2]) / 2, foot[1] + 20), "Document fictif — jeu de test OCR ALGORIA FACTORY — sans valeur fiscale",
               font=F(SYS + "DejaVuSans.ttf", 13), fill=(175, 175, 175), anchor="mm")
        img = degrade(img, level, rng)
        name = f"FACT_{i+1:03d}_{style}_{inv['scen']}"
        img.save(os.path.join(OUT, "pdf", name + ".pdf"), "PDF", resolution=150.0)
        iss, cli = inv["iss"], inv["cli"]
        gt = dict(fichier=name + ".pdf", style=style, langue={"fr": "français", "ar": "arabe", "bil": "bilingue"}[lang],
                  manuscrit=style.startswith("hand"), degradation=level, scenario=inv["scen"],
                  type_document=("avoir" if inv["is_avoir"] else "note_honoraires" if iss.get("prof") else "facture"),
                  numero=meta["numero"], numero_carnet_imprime=(meta["carnet_no"] if style.startswith("hand") else None),
                  date=dt.isoformat(), facture_origine=(meta["ref_facture"] if inv["is_avoir"] else None),
                  emetteur=dict(raison_sociale=iss["fr"], raison_sociale_ar=iss["ar"], forme=iss["forme"], activite=iss["act_fr"],
                                adresse=iss["adr_fr"] + ", " + iss["ville_fr"], telephone=iss["tel"], matricule_fiscal=iss["mf"], rne=iss["rne"]),
                  client=dict(nom=cli["fr"], nom_ar=cli["ar"], adresse=cli["adr_fr"], matricule_fiscal=cli["mf"], organisme_public=cli["public"]),
                  lignes=[dict(designation=l["fr"], designation_ar=l["ar"], unite=l["unit_fr"], quantite=float(l["qty"]), pu_ht=str(l["pu"]),
                               remise_pct=float(l["remise_pct"]), total_ht=str(l["ht"]), taux_tva=l["tva"]) for l in inv["lines"]],
                  totaux=dict(total_ht_brut=str(q(inv["brut"])), remises_lignes=str(q(inv["rem_lignes"])), remise_globale_pct=float(inv["rem_glob_pct"]),
                              remise_globale=str(inv["rem_glob"]), total_ht_net=str(q(inv["ht_net"])), fodec=str(inv["fodec"]),
                              bases_tva={str(k): str(v) for k, v in inv["bases"].items()}, tva={str(k): str(v) for k, v in inv["tva"].items()},
                              tva_due=str(q(inv["tva_due"])), tva_suspendue=str(q(inv["suspended"])), droit_timbre=str(inv["timbre"]),
                              total_ttc=str(q(inv["ttc"])), retenue_source=str(inv["ras"]), retenue_tva=str(inv["ras_tva"]),
                              acompte=str(inv["acompte"]), net_a_payer=str(q(inv["net"]))),
                  attestation_suspension=inv["attest"], mention_exoneration=inv["exo"], mention_ras=inv["ras_label"],
                  montant_en_lettres=meta.get("montant_lettres"),
                  controle_mf=dict(emetteur=MFCHK.check(iss["mf"]) or "valide",
                                   client=(MFCHK.check(cli["mf"]) or "valide") if cli["mf"] and cli not in EXPORT_CLIENTS else "sans objet"),
                  cachet=kind, signature=True,
                  mentions_article_18=dict(date=True, numero=True, client_identite_adresse=True,
                                           client_mf=bool(cli["mf"]) or "non requis (client non soumis à la déclaration d'existence)",
                                           mf_emetteur=True, designation_prix_ht=True, taux_montants_tva=not inv["exo"] or "exonération mentionnée",
                                           tva_suspendue=bool(inv["attest"]) or "sans objet"))
        with open(os.path.join(OUT, "verite_terrain", name + ".json"), "w", encoding="utf-8") as fh:
            json.dump(gt, fh, ensure_ascii=False, indent=2)
        manifest.append([name + ".pdf", style, gt["langue"], gt["manuscrit"], level, inv["scen"], gt["type_document"], meta["numero"], dt.isoformat(),
                         iss["fr"], iss["mf"], cli["fr"], cli["mf"] or "", str(q(inv["ht_net"])), str(q(inv["tva_due"])), str(inv["fodec"]),
                         str(inv["timbre"]), str(q(inv["ttc"])), str(inv["ras"]), str(q(inv["net"]))])
        print(i + 1, name, flush=True)
    with open(os.path.join(OUT, "manifest.csv"), "w", newline="", encoding="utf-8-sig") as fh:
        w = csv.writer(fh, delimiter=";")
        w.writerow(["fichier", "style", "langue", "manuscrit", "degradation", "scenario", "type", "numero", "date", "emetteur", "mf_emetteur",
                    "client", "mf_client", "total_ht_net", "tva_due", "fodec", "timbre", "total_ttc", "retenue_source", "net_a_payer"])
        w.writerows(manifest)

if __name__ == "__main__":
    main()
