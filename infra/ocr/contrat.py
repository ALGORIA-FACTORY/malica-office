"""
Le contrat du lecteur OCR, eprouve a la construction de l'image (`Dockerfile`), sur chaque
moteur : une image qui ne le tient pas ne se publie pas.

    python contrat.py               tout : la geometrie, puis le service et ses modeles
    python contrat.py geometrie     la geometrie seule (`redressement.py`), sans aucun poids

Les sept points du plan du lot 1 (11 decembre 2026) :

  1. `/lire` rend la meme forme, plus `cote` (la borne appliquee) ;
  2. `_transformation` puis `_appliquer` rendent, au bit pres, l'ancien `_page_d_aplomb` ;
  3. la relecture en grand tombe ou la lecture a vu (<= 0,5 px a la resolution de relecture) ;
  4. une fenetre eclaircie voit le fond de la page entiere (<= 1 niveau de gris), au centre et
     pres du bord, a s = 1 et a s = 2 ;
  5. `/relire` sans borne rend ce qu'il rendait ;
  6. chaque lecture a la forme dite, et `arabe` sans modele le dit ;
  7. une borne au-dessus du plafond y est ramenee, et la reponse le dit.

Toutes les images sont FICTIVES, dessinees ici : aucune piece reelle.
"""

import io
import sys
import types

import cv2
import numpy
from PIL import Image, ImageDraw, ImageFont

import redressement as r

# ----------------------------------------------------------------- les images fictives


def _png(tableau_bvr: numpy.ndarray) -> bytes:
    ok, octets = cv2.imencode(".png", tableau_bvr)
    assert ok
    return octets.tobytes()


def _photo_de_biais(largeur: int = 4000, hauteur: int = 3000, angle: float = 3.0) -> tuple:
    """Une page blanche posee de biais sur une table sombre, avec une ombre, des lignes
    d'encre, et des cases dont on connait les coins dans la photo : `(png, coins_des_cases)`."""
    photo = numpy.full((hauteur, largeur, 3), 55, numpy.uint8)
    # la page : un quadrilatere legerement en perspective, tourne de `angle` degres
    cx, cy, pw, ph = largeur * 0.5, hauteur * 0.5, largeur * 0.52, hauteur * 0.8
    a = numpy.deg2rad(angle)
    rot = numpy.array([[numpy.cos(a), -numpy.sin(a)], [numpy.sin(a), numpy.cos(a)]])
    coins = numpy.array([[-pw / 2, -ph / 2], [pw / 2 * 0.97, -ph / 2], [pw / 2, ph / 2], [-pw / 2 * 0.99, ph / 2]])
    page = (coins @ rot.T + [cx, cy]).astype(numpy.float32)
    cv2.fillConvexPoly(photo, page.astype(numpy.int32), (238, 240, 242))
    # l'ombre : un degrade sur la page seulement
    masque = numpy.zeros((hauteur, largeur), numpy.uint8)
    cv2.fillConvexPoly(masque, page.astype(numpy.int32), 1)
    degrade = numpy.linspace(1.0, 0.72, largeur, dtype=numpy.float32)[None, :, None]
    photo = numpy.where(masque[:, :, None] == 1, (photo * degrade).astype(numpy.uint8), photo)
    # l'encre : des lignes de texte, et des cases aux coins connus (dans la photo)
    vers_la_photo = cv2.getPerspectiveTransform(
        numpy.float32([[0, 0], [1, 0], [1, 1], [0, 1]]), page)
    cases = []
    for k in range(14):
        y = 0.08 + k * 0.06
        for x0, x1 in ((0.08, 0.42), (0.55, 0.62), (0.70, 0.92)):
            quad = numpy.float32([[x0, y], [x1, y], [x1, y + 0.018], [x0, y + 0.018]])
            dans_la_photo = cv2.perspectiveTransform(quad[None], vers_la_photo)[0]
            cv2.fillConvexPoly(photo, dans_la_photo.astype(numpy.int32), (20, 20, 25))
            cases.append(dans_la_photo)
    return _png(photo), cases


def _page_cadree(largeur: int = 1240, hauteur: int = 1754) -> bytes:
    """Un scan : la page remplit l'image, rien a trouver."""
    p = Image.new("RGB", (largeur, hauteur), "white")
    d = ImageDraw.Draw(p)
    for k in range(20):
        d.text((80, 80 + 70 * k), f"Ligne {k} TOTAL 1 234,50{k}", fill="black",
               font=ImageFont.load_default(size=36))
    b = io.BytesIO()
    p.save(b, "PNG")
    return b.getvalue()


# -------------------------------------------------- 2. le refactor ne change rien


def _ancien_page_d_aplomb(photo: numpy.ndarray):
    """`_page_d_aplomb` tel qu'il etait avant le 11 decembre 2026 (service.py, 0.2.146), gardee
    ici comme REFERENCE du test, et seulement ici."""
    page = r._page(photo)
    if page is None:
        angle = r._inclinaison(photo)
        if angle == 0.0:
            return photo, None
        h, w = photo.shape[:2]
        rr, taille = r._rotation(w, h, angle)
        tournee = cv2.warpAffine(photo, rr[:2], taille, flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
        return numpy.ascontiguousarray(tournee), rr
    m, (larg, haut) = page
    f = min(1.0, r.INCLINAISON_ANALYSE / max(larg, haut))
    reduite = numpy.float64([[f, 0, 0], [0, f, 0], [0, 0, 1]]) @ m
    petite = cv2.warpPerspective(photo, reduite, (max(1, int(larg * f)), max(1, int(haut * f))),
                                 flags=cv2.INTER_AREA)
    angle = r._inclinaison(r._eclaircir(petite))
    rr, taille = r._rotation(larg, haut, angle) if angle else (numpy.eye(3), (larg, haut))
    t = rr @ m
    plate = cv2.warpPerspective(photo, t, taille, flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
    ancien_fond = cv2.GaussianBlur(cv2.dilate(plate, numpy.ones((15, 15), numpy.uint8)), (0, 0), 25)
    propre = numpy.clip(plate.astype(numpy.float32) / numpy.maximum(ancien_fond, 1) * 245, 0, 255).astype(numpy.uint8)
    return numpy.ascontiguousarray(propre), t


def _tournee_sans_page() -> bytes:
    """Une page cadree, tournee de 2 degres dans un cadre blanc : rien a trouver, une rotation."""
    p = Image.open(io.BytesIO(_page_cadree())).convert("RGB").rotate(2.0, expand=True, fillcolor="white")
    b = io.BytesIO()
    p.save(b, "PNG")
    return b.getvalue()


def contrat_2_le_refactor_est_neutre() -> None:
    biais, _ = _photo_de_biais()
    for nom, octets, branche in (
        ("de biais", biais, "page"),
        ("cadree", _page_cadree(), "telle quelle"),
        ("tournee", _tournee_sans_page(), "rotation"),
    ):
        photo, _, _ = r._image(octets)
        avant, t_avant = _ancien_page_d_aplomb(photo)
        t, taille, eclaircie = r._transformation(photo)
        apres = r._appliquer(photo, t, taille, eclaircie)
        assert (t is None) == (t_avant is None), nom
        assert t is None or numpy.array_equal(t, t_avant), nom
        assert avant.shape == apres.shape and numpy.array_equal(avant, apres), f"refactor : {nom}"
        vue = {"page": eclaircie and t is not None, "telle quelle": t is None,
               "rotation": t is not None and not eclaircie}
        assert vue[branche], f"{nom} : la branche attendue ({branche}) n'est pas prise"
    print("contrat 2 : _appliquer(_transformation(x)) == ancien _page_d_aplomb(x), 3 branches")


# ---------------------------------------- 3. la relecture tombe ou la lecture a vu


def _vers_l_image(points: numpy.ndarray, depuis: tuple, vers: tuple) -> numpy.ndarray:
    """Des points de la photo d'origine portes dans une copie redimensionnee (centres de pixels,
    la convention de Pillow et d'OpenCV)."""
    return (points + 0.5) * numpy.float64([vers[0] / depuis[0], vers[1] / depuis[1]]) - 0.5


def _geometrie(octets: bytes, cote_lue: int, cote: int) -> dict:
    ref, _, _ = r._image(octets, cote_lue)
    hd, _, _ = r._image(octets, cote)
    t, (w_p, h_p), eclaircie = r._transformation(ref)
    sx, sy = hd.shape[1] / ref.shape[1], hd.shape[0] / ref.shape[0]
    s = max(sx, sy)
    W, H = max(1, round(w_p * s)), max(1, round(h_p * s))
    S_photo = numpy.float64([[sx, 0, (sx - 1) / 2], [0, sy, (sy - 1) / 2], [0, 0, 1]])
    S_page = numpy.float64([[W / w_p, 0, 0], [0, H / h_p, 0], [0, 0, 1]])
    return {"ref": ref, "hd": hd, "t": t, "lue": (w_p, h_p), "W": W, "H": H, "s": s,
            "T": S_page @ t @ numpy.linalg.inv(S_photo), "eclaircie": eclaircie}


def contrat_3_la_relecture_tombe_juste() -> None:
    octets, cases = _photo_de_biais()
    origine = Image.open(io.BytesIO(octets)).size
    for cote in (1600, 2400, 3200):
        g = _geometrie(octets, 1600, cote)
        assert g["t"] is not None and g["eclaircie"], "la page de biais doit etre trouvee"
        pire = 0.0
        for coins in cases:
            # (b) ce que fait la relecture : le coin vu par /lire, normalise, pose sur la page en grand
            dans_ref = _vers_l_image(coins, origine, (g["ref"].shape[1], g["ref"].shape[0]))
            lu = cv2.perspectiveTransform(dans_ref[None], g["t"])[0]
            relu = lu / numpy.float64(g["lue"]) * numpy.float64([g["W"], g["H"]])
            # (a) ou le coin est vraiment : le meme point de la photo, pris en grand, porte par T
            dans_hd = _vers_l_image(coins, origine, (g["hd"].shape[1], g["hd"].shape[0]))
            vrai = cv2.perspectiveTransform(dans_hd[None], g["T"])[0]
            pire = max(pire, float(numpy.abs(relu - vrai).max()))
        assert pire <= 0.5, f"a {cote} px, un coin relu tombe a {pire:.3f} px de sa place"
        print(f"contrat 3 : a {cote} px (s = {g['s']:.3f}), ecart maximal d'un coin {pire:.3f} px <= 0,5")


# ----------------------------------------- 4. une fenetre voit le fond de la page


def contrat_4_le_fond_est_coherent() -> None:
    octets, _ = _photo_de_biais()
    for cote in (1600, 3200):
        g = _geometrie(octets, 1600, cote)
        entiere = r._eclaircir_a_l_echelle(
            r._deformer(g["hd"], g["T"], (g["W"], g["H"]), True), g["s"])
        boites = {
            "au centre": [0.45, 0.48, 0.58, 0.50],
            "pres du bord": [0.002, 0.003, 0.09, 0.02],
            "au coin oppose": [0.93, 0.975, 0.999, 0.998],
        }
        decoupes, borne = r._fenetres_en_grand(octets, list(boites.values()), 1600, cote, 0.15)
        assert borne == min(cote, r.COTE_PLAFOND)
        for (nom, (x0, y0, x1, y1)), d in zip(boites.items(), decoupes):
            W, H = g["W"], g["H"]
            m = 0.15 * (y1 - y0) * H
            bx0, by0 = int(max(0, x0 * W - m)), int(max(0, y0 * H - m))
            bx1, by1 = int(min(W, x1 * W + m)), int(min(H, y1 * H + m))
            attendu = entiere[by0:by1, bx0:bx1]
            assert d.shape == attendu.shape, (nom, d.shape, attendu.shape)
            ecart = int(numpy.abs(d.astype(numpy.int16) - attendu.astype(numpy.int16)).max())
            assert ecart <= 1, f"a s = {g['s']:.2f}, {nom} : ecart de {ecart} niveaux de gris"
            print(f"contrat 4 : s = {g['s']:.3f}, {nom}, ecart {ecart} <= 1 niveau de gris")


# ---------------------------------------------------------------- 7. le plafond


def contrat_7_le_plafond() -> None:
    assert r._borne(None) == r.COTE_MAX
    assert r._borne(r.COTE_PLAFOND + 1) == r.COTE_PLAFOND
    assert r._borne(1234) == 1234
    for faux in (0, -5, 1.5, True, "1600"):
        try:
            r._borne(faux)
        except ValueError:
            continue
        raise AssertionError(f"borne acceptee a tort : {faux!r}")
    octets = _page_cadree()
    _, borne = r._fenetres_en_grand(octets, [[0.1, 0.1, 0.5, 0.12]], 1600, r.COTE_PLAFOND * 10, 0.15)
    assert borne == r.COTE_PLAFOND, borne
    print(f"contrat 7 : une borne au-dessus de {r.COTE_PLAFOND} y est ramenee, et dite")


def geometrie() -> None:
    contrat_2_le_refactor_est_neutre()
    contrat_3_la_relecture_tombe_juste()
    contrat_4_le_fond_est_coherent()
    contrat_7_le_plafond()


# ------------------------------------------------- 1, 5, 6 : le service, ses modeles


def service() -> None:
    import service as s  # charge les modeles : seulement dans l'image

    lecteur = s._libres.get()
    p = Image.new("RGB", (900, 300), "white")
    d = ImageDraw.Draw(p)
    d.text((40, 60), "TOTAL TTC 1 234,500", fill="black", font=ImageFont.load_default(size=48))
    d.text((40, 170), "Facture 293/2026", fill="black", font=ImageFont.load_default(size=48))
    b = io.BytesIO()
    p.save(b, "PNG")
    octets = b.getvalue()

    # 1. la forme de /lire, plus la borne appliquee
    temps = list(s._vagues(lecteur, octets))
    assert [t["vague"] for t in temps] == [1, 2], temps
    rendu = temps[-1]
    forme = {"vague", "lignes", "millisecondes", "modele", "cote"}
    assert forme <= set(rendu) <= forme | {"marques", "vers_la_photo"}, rendu
    assert rendu["cote"] == s._borne(None), rendu["cote"]
    assert rendu["modele"] in (s.MODELE, s.MODELE_LATIN), rendu["modele"]
    assert s._a_relire_en_arabe("1 234,500", 0.10) and s._a_relire_en_arabe("Gill", 0.40) \
        and not s._a_relire_en_arabe("Facture", 0.99) and not s._a_relire_en_arabe("1 234,500", 0.99) \
        and not s._garder_l_arabe("1 234,500", "١ ٢٣٤", 0.10, 0.99) \
        and not s._choisir("1 234,500", 0.10, "١ ٢٣٤", 0.99)[2], "portes de la relecture arabe"
    assert rendu["lignes"] and all(
        {"texte", "boite", "confiance"} <= set(l) <= {"texte", "boite", "confiance", "caracteres", "manques"}
        and len(l["boite"]) == 4 and all(0.0 <= v <= 1.0 for v in l["boite"]) for l in rendu["lignes"]), rendu
    assert any("234" in l["texte"] for l in rendu["lignes"]), rendu
    assert s._ligne_arabe("دا21 ", "21 اد", [0.1, 0.2, 0.3, 0.4, 0.5], [0, 0, 0, 0, 0])[0] \
        == [0.5, 0.4, 0.1, 0.2, 0.3], "probabilites arabes retournees"
    borne = list(s._vagues(lecteur, octets, 700))[-1]
    assert borne["cote"] == 700, borne["cote"]
    print("contrat 1 :", s.MODELE, [l["texte"] for l in rendu["lignes"]])

    # 5. /relire sans borne : comme avant (la page entiere, les memes (texte, confiance))
    boites = [l["boite"] for l in rendu["lignes"]]
    tableau, _ = s._page_d_aplomb(s._image(octets)[0])
    hauteur, largeur = tableau.shape[:2]
    avant = []
    for x0, y0, x1, y1 in boites:
        m = s.RELECTURE_MARGE * (y1 - y0) * hauteur
        avant.append(tableau[int(max(0, y0 * hauteur - m)):int(min(hauteur, y1 * hauteur + m)),
                             int(max(0, x0 * largeur - m)):int(min(largeur, x1 * largeur + m))])
    attendu = [l[:2] for l in s._reconnaitre(lecteur, avant)]
    sans_borne = s._relire(lecteur, octets, boites)
    assert set(sans_borne) == {"lectures"}, sans_borne
    assert [(l["texte"], l["confiance"]) for l in sans_borne["lectures"]] == attendu, (sans_borne, attendu)
    print("contrat 5 : /relire sans borne rend ce qu'il rendait")

    # 6. la forme de chaque lecture ; l'arabe demande sans modele
    en_grand = s._relire(lecteur, octets, boites, 1600, 3200)
    assert en_grand["cote"] == 3200, en_grand
    for l in en_grand["lectures"] + sans_borne["lectures"]:
        assert {"texte", "confiance"} <= set(l) <= {"texte", "confiance", "caracteres", "manques"}, l
        assert "caracteres" not in l or len(l["caracteres"]) == len(l["texte"]) == len(l["manques"]), l
    assert any("234" in l["texte"] for l in en_grand["lectures"]), en_grand
    sans_arabe = types.SimpleNamespace(**{**vars(lecteur), "arabe": None})
    dit = s._relire(sans_arabe, octets, boites[:1], 1600, 3200, True)
    assert dit["arabe"] is False, dit
    if lecteur.arabe is not None:
        assert s._relire(lecteur, octets, boites[:1], 1600, 3200, True)["arabe"] is True
    print("contrat 6 :", [l["texte"] for l in en_grand["lectures"]])
    s._libres.put(lecteur)


if __name__ == "__main__":
    geometrie()
    if sys.argv[1:] != ["geometrie"]:
        service()
