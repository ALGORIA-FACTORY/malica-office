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

Et ceux du 19 decembre 2026 (carte DGI, releve photographie sur fond sombre) :

  8. la feuille se cadre avant la borne seulement quand elle se voit avec assurance, sans
     couper d'encre, et la relecture cadree tombe juste (<= 0,5 px) ;
  9. `effacer_traits` efface les filets continus du tableau sans toucher aux caracteres ;
 10. `/relire` avec `detecter` rend, par boite, des lignes dont la boite est dans la page.

Et ceux du 25 decembre 2026 (une image ne fait pas tomber le service, une page tournee se lit) :

 11. une image de trop de pixels, tronquee ou illisible est refusee, sans etre decodee pour la
     premiere ; un HEIC s'ouvre, dans le bon sens ;
 12. un quart de tour refait la meme page, et `vers_la_photo` ramene dans l'image recue ;
 13. une page tournee de 90, 180 ou 270 degres se lit et se relit comme la page droite, qui ne
     paie ni sonde ni seconde detection ;
 14. la route rend 415 AVANT le flux pour une image tronquee ou trop grande, 413 pour un corps
     trop gros, 422 pour un quart de tour qui n'en est pas un.

Et celui du 26 decembre 2026 (une valeur noire imprimee par-dessus un formulaire de couleur) :

 15. `encre_noire` efface le formulaire de couleur et garde les caracteres noirs, au papier, a
     l'ombre et a la couleur pres ; sans couleur, rien n'est separe et la reponse ne le dit pas.

Toutes les images sont FICTIVES, dessinees ici : aucune piece reelle.
"""

import asyncio
import base64
import io
import json
import resource
import struct
import sys
import types
import zlib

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


# ------------------------------------------------- 8. la feuille cadree avant la borne


def _geometrie_cadree(octets: bytes, cote_lue: int, cote: int) -> dict:
    ref, cadre = r._image_et_cadre(octets, cote_lue, True)
    hd, cadre_hd = r._image_et_cadre(octets, cote, True)
    assert cadre == cadre_hd, "le cadre ne depend pas de la borne"
    t, (w_p, h_p), eclaircie = r._transformation(ref)
    sx, sy = hd.shape[1] / ref.shape[1], hd.shape[0] / ref.shape[0]
    s = max(sx, sy)
    W, H = max(1, round(w_p * s)), max(1, round(h_p * s))
    S_photo = numpy.float64([[sx, 0, (sx - 1) / 2], [0, sy, (sy - 1) / 2], [0, 0, 1]])
    S_page = numpy.float64([[W / w_p, 0, 0], [0, H / h_p, 0], [0, 0, 1]])
    return {"ref": ref, "hd": hd, "t": t, "lue": (w_p, h_p), "W": W, "H": H, "s": s, "cadre": cadre,
            "T": S_page @ t @ numpy.linalg.inv(S_photo) if t is not None else None}


def _texte_sur_la_table(x: int) -> tuple:
    """La photo de biais, et un texte clair ecrit sur la table, hors de la feuille, a partir de
    `x` : `(png, boites du texte normalisees)`."""
    octets, _ = _photo_de_biais()
    photo = cv2.imdecode(numpy.frombuffer(octets, numpy.uint8), cv2.IMREAD_COLOR)
    h, w = photo.shape[:2]
    boites = []
    for k in range(6):
        y = 300 + 450 * k
        cv2.putText(photo, "N 1234", (x, y), cv2.FONT_HERSHEY_SIMPLEX, 2.2, (235, 235, 235), 5)
        (tw, th), _ = cv2.getTextSize("N 1234", cv2.FONT_HERSHEY_SIMPLEX, 2.2, 5)
        boites.append((x / w, (y - th) / h, (x + tw) / w, y / h))
    return _png(photo), boites


def contrat_8_la_feuille_cadree() -> None:
    # un scan n'a rien a cadrer : la lecture est celle d'avant, a l'octet pres
    scan = _page_cadree()
    tableau, cadre = r._image_et_cadre(scan, 1600, True)
    assert cadre is None and numpy.array_equal(tableau, r._image(scan, 1600)[0]), "un scan ne se cadre pas"
    # sans la demande, rien ne change
    octets, cases = _photo_de_biais()
    assert r._image_et_cadre(octets, 1600, False)[1] is None
    # une feuille sur une table sombre se cadre, sans couper un seul coin d'encre
    origine = Image.open(io.BytesIO(octets)).size
    g = _geometrie_cadree(octets, 1600, 1600)
    x0, y0, x1, y1 = g["cadre"]
    for coins in cases:
        u, v = coins[:, 0] / origine[0], coins[:, 1] / origine[1]
        assert (u > x0).all() and (u < x1).all() and (v > y0).all() and (v < y1).all(), "encre coupee"
    # la feuille couvre 80 % de la hauteur de la photo : ses pixels de haut, avant et apres
    avant = r._image(octets, 1600)[0].shape[0] * 0.8
    apres = g["ref"].shape[0] * 0.8 / (y1 - y0)
    assert apres > avant * 1.2, (avant, apres)
    print(f"contrat 8 : cadre {tuple(round(c, 3) for c in g['cadre'])}, la feuille garde "
          f"~{apres:.0f} px de haut au lieu de ~{avant:.0f}")
    # un texte sur la table, hors de la feuille, a gauche ou a droite : jamais coupe
    for x in (40, 3400):
        photo, textes = _texte_sur_la_table(x)
        cadre = r._image_et_cadre(photo, 1600, True)[1]
        for bx0, by0, bx1, by1 in textes:
            assert cadre is None or (cadre[0] <= bx0 and cadre[1] <= by0 and bx1 <= cadre[2] and by1 <= cadre[3]), \
                f"un texte hors feuille a ete coupe : {cadre} contre {(bx0, by0, bx1, by1)}"
        print(f"contrat 8 : un texte sur la table (x = {x}) reste lu ({'image entiere' if cadre is None else 'dans le cadre'})")
    # la relecture cadree tombe ou la lecture cadree a vu
    for cote in (2400, 3200):
        g = _geometrie_cadree(octets, 1600, cote)
        assert g["t"] is not None, "la page doit encore etre trouvee dans le cadre"
        pire = 0.0
        x0, y0, x1, y1 = g["cadre"]
        for coins in cases:
            # le coin dans l'image cadree d'origine, puis dans ses copies bornees
            cx0, cy0 = round(x0 * origine[0]), round(y0 * origine[1])
            taille = (round(x1 * origine[0]) - cx0, round(y1 * origine[1]) - cy0)
            dans_le_cadre = coins - numpy.float64([cx0, cy0])
            dans_ref = _vers_l_image(dans_le_cadre, taille, (g["ref"].shape[1], g["ref"].shape[0]))
            lu = cv2.perspectiveTransform(dans_ref[None], g["t"])[0]
            relu = lu / numpy.float64(g["lue"]) * numpy.float64([g["W"], g["H"]])
            dans_hd = _vers_l_image(dans_le_cadre, taille, (g["hd"].shape[1], g["hd"].shape[0]))
            vrai = cv2.perspectiveTransform(dans_hd[None], g["T"])[0]
            pire = max(pire, float(numpy.abs(relu - vrai).max()))
        assert pire <= 0.5, f"cadree, a {cote} px, un coin relu tombe a {pire:.3f} px de sa place"
        decoupes, borne = r._fenetres_en_grand(octets, [[0.45, 0.48, 0.58, 0.50]], 1600, cote, 0.15, True)
        assert borne == cote and decoupes[0].size > 0
        print(f"contrat 8 : cadree, a {cote} px, ecart maximal d'un coin {pire:.3f} px <= 0,5")
    # l'ecran surligne sur la photo recue : le cadre est dans l'homographie
    t = r._vers_la_photo(None, (100, 200), (100, 200), (0.1, 0.2, 0.6, 0.9))
    assert numpy.allclose(numpy.float64(t).reshape(3, 3) @ [1, 1, 1], [0.6, 0.9, 1.0])


# ------------------------------------------- 9. les traits du tableau effaces


def _cellule(avec_traits: bool, y_du_filet: int = 70) -> numpy.ndarray:
    """Une case de carte fiscale, dessinee : « 0909090S », un filet horizontal qui la traverse a
    `y_du_filet` (70 : par le bas des chiffres ; 110 : sous eux), entre deux filets verticaux."""
    p = Image.new("RGB", (620, 120), "white")
    d = ImageDraw.Draw(p)
    d.text((40, 22), "0909090S", fill="black", font=ImageFont.load_default(size=64))
    tableau = numpy.ascontiguousarray(numpy.asarray(p)[:, :, ::-1])
    if avec_traits:
        tableau = tableau.copy()
        cv2.line(tableau, (0, y_du_filet), (619, y_du_filet), (0, 0, 0), 3)
        cv2.line(tableau, (8, 0), (8, 119), (0, 0, 0), 3)
        cv2.line(tableau, (610, 0), (610, 119), (0, 0, 0), 3)
    return tableau


def contrat_9_les_traits_effaces() -> None:
    propre, rayee = _cellule(False), _cellule(True)
    effacee = r._effacer_traits(rayee)
    encre = lambda t: cv2.cvtColor(t, cv2.COLOR_BGR2GRAY) < 128
    traits = encre(rayee) & ~encre(propre)
    caracteres = encre(propre)
    restes = float((encre(effacee) & traits).sum()) / float(traits.sum())
    gardes = float((encre(effacee) & caracteres).sum()) / float(caracteres.sum())
    assert restes <= 0.05, f"{restes:.1%} des filets restent"
    # le filet traverse les chiffres : ce qui est SOUS le filet ne se distingue pas du filet, le
    # reste du caractere est garde, recolle de part et d'autre
    assert gardes >= 0.95, f"seulement {gardes:.1%} de l'encre des caracteres gardee"
    # un filet qui ne touche aucun caractere : les caracteres restent au pixel pres
    a_cote = r._effacer_traits(_cellule(True, 110))
    assert numpy.array_equal(encre(a_cote) & caracteres, caracteres), "un caractere a ete touche"
    assert float((encre(a_cote) & ~caracteres).sum()) <= 0.05 * float((encre(_cellule(True, 110)) & ~caracteres).sum())
    # une case sans filet ne change pas
    assert numpy.array_equal(r._effacer_traits(propre), propre), "une case sans filet a change"
    print(f"contrat 9 : filets effaces ({restes:.1%} restent), caracteres gardes a {gardes:.1%}")


# ------------------------------------------- 15. l'encre noire sans le formulaire de couleur


def _surimpression(couleur: tuple, noir: bool = True, formulaire: bool = True) -> numpy.ndarray:
    """Une case preimprimee en `couleur` (BVR), son intitule et son filet, et « 0909090S »
    imprime en noir PAR-DESSUS, sur un papier teinte que l'ombre degrade."""
    p = Image.new("RGB", (620, 160), "white")
    d = ImageDraw.Draw(p)
    if formulaire:
        d.text((60, 40), "Matricule Fiscal", fill=couleur[::-1], font=ImageFont.load_default(size=52))
        d.line((0, 98, 619, 98), fill=couleur[::-1], width=4)
    if noir:
        d.text((170, 52), "0909090S", fill=(25, 25, 28), font=ImageFont.load_default(size=56))
    image = numpy.asarray(p)[:, :, ::-1].astype(numpy.float32)
    ombre = numpy.linspace(1.0, 0.75, 620)[None, :, None] * numpy.array([0.90, 0.96, 0.98])
    return numpy.ascontiguousarray(cv2.GaussianBlur(image * ombre, (0, 0), 0.8).astype(numpy.uint8))


def contrat_15_l_encre_noire_seule() -> None:
    encre = lambda t: cv2.cvtColor(t, cv2.COLOR_BGR2GRAY) < 128
    # la meme case sans formulaire : ce que l'encre noire dessine, hors du flou de ses bords
    sans_formulaire = _surimpression((0, 0, 0), formulaire=False)
    chiffres = sans_formulaire.max(axis=2) < 60
    autour = cv2.dilate(encre(sans_formulaire).astype(numpy.uint8), numpy.ones((7, 7), numpy.uint8)) > 0
    for nom, couleur in (("bleu", (200, 90, 40)), ("vert", (70, 140, 30)), ("rouge", (50, 40, 200))):
        case = _surimpression(couleur)
        images = []
        for reglage in range(1, len(r.ENCRE_REGLAGES) + 1):
            seule = r._encre_noire(case, 1.0, reglage)
            assert seule is not None and seule.shape == case.shape, nom
            gardes = float((encre(seule) & chiffres).sum()) / float(chiffres.sum())
            restes = float((seule[:, :, 0] < 200)[~autour].mean())
            assert gardes >= 0.95, f"{nom} : seulement {gardes:.1%} de l'encre noire gardee"
            assert restes <= 0.001, f"{nom} : {restes:.2%} du formulaire reste"
            images.append(seule)
        assert not any(numpy.array_equal(a, b) for a, b in zip(images, images[1:])), "deux reglages, une image"
        # sans valeur imprimee, le formulaire seul ne devient pas une valeur
        vide = r._encre_noire(_surimpression(couleur, noir=False))
        assert vide is None or float((vide[:, :, 0] < 200).mean()) <= 0.001, nom
    # une photocopie, une case tout en noir, une decoupe vide : rien ne se separe
    gris = cv2.cvtColor(cv2.cvtColor(_surimpression((200, 90, 40)), cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
    assert r._encre_noire(gris) is None
    assert r._encre_noire(_surimpression((0, 0, 0), formulaire=False)) is None
    assert r._encre_noire(numpy.zeros((0, 0, 3), numpy.uint8)) is None
    print("contrat 15 : l'encre noire seule, le formulaire bleu, vert ou rouge efface")


def _relire_l_encre_noire(s, lecteur) -> None:
    """Le contrat 15 par `/relire` : le numero se lit, et la reponse dit comment."""
    page = numpy.full((600, 900, 3), 255, numpy.uint8)
    page[200:360, 140:760] = _surimpression((200, 90, 40))
    boite = [[0.10, 0.30, 0.90, 0.62]]
    lire = lambda image, reglage: s._relire(
        lecteur, _png(image), boite, 900, 1800, False, False, True, True, 0, reglage)["lectures"][0]
    for reglage in range(1, len(r.ENCRE_REGLAGES) + 1):
        lecture = lire(page, reglage)
        assert lecture["encre_noire"] is True, lecture
        assert [l["texte"].replace(" ", "") for l in lecture["lignes"]] == ["0909090S"], lecture
    assert "encre_noire" not in lire(page, 0)
    grise = cv2.cvtColor(cv2.cvtColor(page, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
    assert "encre_noire" not in lire(grise, 1), "une photocopie n'est pas separee"
    print("contrat 15 : /relire lit « 0909090S » par-dessus « Matricule Fiscal »")


# ------------------------------------------- 11. une image ne fait pas tomber le service

# « TOTAL 234,500 », 360 x 120 px, enregistree couchee par le telephone (orientation 6) : droite,
# elle fait 120 x 360. Fabriquee par pillow-heif ; l'image, elle, n'embarque aucun encodeur.
HEIC = base64.b64decode(
    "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"
)


def _bombe(cote: int = 13_300) -> bytes:
    """Un PNG uni de `cote` pixels de cote : quelques centaines de kilo-octets, plus d'un demi
    gigaoctet une fois decode. Ecrit rangee par rangee, sans jamais tenir l'image."""
    bloc = lambda nom, corps: struct.pack(">I", len(corps)) + nom + corps + struct.pack(">I", zlib.crc32(nom + corps))
    z = zlib.compressobj(9)
    rangee = bytes(1 + 3 * cote)
    donnees = b"".join(z.compress(rangee) for _ in range(cote)) + z.flush()
    entete = struct.pack(">IIBBBBB", cote, cote, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + bloc(b"IHDR", entete) + bloc(b"IDAT", donnees) + bloc(b"IEND", b"")


def _jpeg_tronque() -> bytes:
    b = io.BytesIO()
    Image.open(io.BytesIO(_page_cadree())).save(b, "JPEG", quality=85)
    return b.getvalue()[: len(b.getvalue()) // 2]


def contrat_11_une_image_malade_est_refusee() -> None:
    bombe = _bombe()
    avant = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    for nom, octets in (("trop de pixels", bombe), ("tronquee", _jpeg_tronque()), ("pas une image", b"%PDF-1.7")):
        for cadrer in (False, True):
            try:
                r._image_et_cadre(octets, 1600, cadrer)
            except r.ImageIllisible:
                continue
            raise AssertionError(f"image acceptee a tort : {nom}")
    pris = (resource.getrusage(resource.RUSAGE_SELF).ru_maxrss - avant) // 1024
    assert pris < 100, f"{pris} Mio pris pour refuser une image"
    # la borne est inclusive : une image de la taille permise se lit
    garde, r.PIXELS_MAX = r.PIXELS_MAX, 1240 * 1754
    try:
        assert r._image(_page_cadree(), 1600)[2] == 1600
        r.PIXELS_MAX -= 1
        try:
            r._image(_page_cadree(), 1600)
            raise AssertionError("un pixel de trop accepte")
        except r.ImageIllisible:
            pass
    finally:
        r.PIXELS_MAX = garde
    tableau, largeur, hauteur = r._image(HEIC, 1600)
    assert (largeur, hauteur) == (120, 360) and int(tableau.min()) < 80, "un HEIC se lit, droit"
    print(f"contrat 11 : {len(bombe) // 1024} Ko et 13300 px de cote refuses sans decoder ({pris} Mio), HEIC lu")


# --------------------------------------------------- 12. les quarts de tour


def contrat_12_le_quart_de_tour_est_exact() -> None:
    boites = [[0.45, 0.48, 0.58, 0.50], [0.1, 0.2, 0.3, 0.22]]
    # une page de 1600 px au plus : aucun arrondi de redimension, tout doit etre EGAL
    droite, _, _ = r._image(_photo_de_biais(1600, 1200)[0], 1600)
    t, taille, _ = r._transformation(droite)
    assert t is not None
    attendues = r._fenetres_placees(_png(droite), boites, 1600, 3200, 0.15)
    for k in (1, 2, 3):
        recue = _png(numpy.ascontiguousarray(numpy.rot90(droite, k)))
        quart = 4 - k
        assert numpy.array_equal(r._image_et_cadre(recue, 1600, False, quart)[0], droite), k
        relues = r._fenetres_placees(recue, boites, 1600, 3200, 0.15, False, quart)
        assert relues[1:] == attendues[1:] and all(
            numpy.array_equal(a, b) for a, b in zip(relues[0], attendues[0])), f"la relecture, {k} quarts"
        # un point de la page, porte dans l'image droite, puis suivi a la main dans l'image recue
        h_droite = numpy.float64(r._vers_la_photo(t, (taille[1], taille[0]), droite.shape)).reshape(3, 3)
        h_recue = numpy.float64(
            r._vers_la_photo(t, (taille[1], taille[0]), droite.shape, None, quart)).reshape(3, 3)
        for u, v in ((0.0, 0.0), (0.3, 0.7), (1.0, 0.2)):
            x, y, w = h_droite @ [u, v, 1.0]
            x, y = x / w, y / w
            for _ in range(k):
                x, y = y, 1 - x  # `numpy.rot90` : la droite de l'image passe en haut
            p = h_recue @ [u, v, 1.0]
            assert numpy.allclose(p[:2] / p[2], [x, y], atol=1e-9), (k, u, v)
    assert r._vers_la_photo(None, (10, 20), (10, 20), None, 0) is None
    # la feuille cadree, puis remise droite : la page traverse le quart de tour, puis le cadre
    c = numpy.float64(r._vers_la_photo(None, (100, 200), (100, 200), (0.1, 0.2, 0.6, 0.9), 1)).reshape(3, 3)
    assert numpy.allclose(c @ [0, 0, 1], [0.6, 0.2, 1]) and numpy.allclose(c @ [1, 0, 1], [0.6, 0.9, 1])
    print("contrat 12 : un quart de tour rend la meme page, la meme relecture, et sa place dans l'image recue")


def geometrie() -> None:
    contrat_2_le_refactor_est_neutre()
    contrat_3_la_relecture_tombe_juste()
    contrat_4_le_fond_est_coherent()
    contrat_7_le_plafond()
    contrat_8_la_feuille_cadree()
    contrat_9_les_traits_effaces()
    contrat_15_l_encre_noire_seule()
    contrat_11_une_image_malade_est_refusee()
    contrat_12_le_quart_de_tour_est_exact()


# ------------------------------------------------- 1, 5, 6 : le service, ses modeles


def _lire(s, lecteur, octets: bytes, cote=None) -> list:
    """Les deux temps de `/lire`, sans la route."""
    photo, cadre = s._image_et_cadre(octets, cote)
    return list(s._vagues(lecteur, photo, cadre, cote))


def _facture(largeur: int = 1100, hauteur: int = 1500) -> Image.Image:
    """Une facture fictive, droite : un titre, un tableau, des totaux. Assez petite pour que la
    borne ne la redimensionne pas : tournee puis remise droite, elle est la meme au pixel pres."""
    p = Image.new("RGB", (largeur, hauteur), "white")
    d = ImageDraw.Draw(p)
    ecrire = lambda x, y, t, corps=30: d.text((x, y), t, fill="black", font=ImageFont.load_default(size=corps))
    ecrire(80, 70, "Facture 293/2026", 44)
    ecrire(80, 150, "Societe fictive des essais, Tunis")
    for k, ligne in enumerate((("Designation", "Quantite", "Prix", "Montant"),
                               ("Papier blanc", "12", "14,500", "174,000"),
                               ("Encre noire", "3", "82,750", "248,250"),
                               ("Classeurs", "25", "6,390", "159,750"),
                               ("Agrafeuse", "4", "37,125", "148,500"))):
        for x, t in zip((80, 480, 680, 880), ligne):
            ecrire(x, 300 + 70 * k, t)
    for k, (nom, montant) in enumerate((("Total hors taxe", "730,500"), ("Taxe", "138,795"),
                                        ("Timbre", "1,000"), ("Total a payer", "870,295"))):
        ecrire(480, 760 + 70 * k, nom)
        ecrire(880, 760 + 70 * k, montant)
    ecrire(80, 1150, "Arretee la presente facture a la somme de huit cent soixante-dix")
    return p


def contrat_13_une_page_tournee_se_lit(s, lecteur) -> None:
    droite = _facture()
    octets = lambda image: (b := io.BytesIO(), image.save(b, "PNG"))[0].getvalue()
    comptes = {"sonde": 0, "detection": 0}
    sonder, detecter = s._a_retourner, s._Detectee

    def compter(nom, f):
        def appel(*a):
            comptes[nom] += 1
            return f(*a)
        return appel

    s._a_retourner, s._Detectee = compter("sonde", sonder), compter("detection", detecter)
    try:
        attendu = _lire(s, lecteur, octets(droite))
        assert comptes == {"sonde": 0, "detection": 1}, f"une page droite ne paie rien : {comptes}"
        assert all("quart" not in t and "vers_la_photo" not in t for t in attendu), attendu[0].keys()
        textes = [l["texte"] for l in attendu[-1]["lignes"]]
        assert any("870,295" in t for t in textes) and any("Facture" in t for t in textes), textes
        boites = [l["boite"] for l in attendu[-1]["lignes"]]
        relue = s._relire(lecteur, octets(droite), boites, 1600, 3200)["lectures"]
        for k in (1, 2, 3):
            recue = octets(Image.fromarray(numpy.rot90(numpy.asarray(droite), k)))
            lue = _lire(s, lecteur, recue)
            assert [t["quart"] for t in lue] == [4 - k] * 2, (k, [t.get("quart") for t in lue])
            for a, b in zip(lue, attendu):
                assert a["lignes"] == b["lignes"], (k, [l["texte"] for l in a["lignes"]], textes)
            assert s._relire(lecteur, recue, boites, 1600, 3200, quart=4 - k)["lectures"] == relue, k
            # la premiere ligne (en haut a gauche de la page droite) a sa place dans l'image recue
            h = numpy.float64(lue[-1]["vers_la_photo"]).reshape(3, 3)
            x, y = float(numpy.mean(boites[0][::2])), float(numpy.mean(boites[0][1::2]))
            p = h @ [x, y, 1.0]
            for _ in range(k):
                x, y = y, 1 - x
            assert numpy.allclose(p[:2] / p[2], [x, y], atol=1e-6), (k, p, x, y)
    finally:
        s._a_retourner, s._Detectee = sonder, detecter
    # la meilleure des deux : une page tournee qui ne se lit pas mieux laisse la premiere lecture
    envers = numpy.ascontiguousarray(numpy.asarray(droite)[::-1, ::-1, ::-1])
    s._a_retourner, moyenne = (lambda *a: True), s._confiance_moyenne
    s._confiance_moyenne = lambda lues: 0.5
    try:
        assert s._remettre_droite(lecteur, envers)[2] == 0, "a confiance egale, l'image recue"
    finally:
        s._a_retourner, s._confiance_moyenne = sonder, moyenne
    print("contrat 13 : tournee de 90, 180, 270 degres, la page se lit et se relit comme droite")


def _appeler(s, chemin: str, corps: bytes) -> tuple:
    """Une requete a l'application, sans serveur : `(statut, corps de la reponse)`."""
    chemin, _, requete = chemin.partition("?")
    recus: list = []
    morceaux = [corps[i:i + 65536] for i in range(0, len(corps), 65536)] or [b""]

    async def lire():
        if morceaux:
            m = morceaux.pop(0)
            return {"type": "http.request", "body": m, "more_body": bool(morceaux)}
        await asyncio.sleep(3600)
        return {"type": "http.disconnect"}

    async def rendre(message):
        recus.append(message)

    portee = {"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
              "scheme": "http", "path": chemin, "raw_path": chemin.encode(), "root_path": "",
              "query_string": requete.encode(), "headers": [], "server": ("contrat", 80), "client": ("contrat", 1)}
    asyncio.run(s.app(portee, lire, rendre))
    return recus[0]["status"], b"".join(m.get("body", b"") for m in recus[1:])


def contrat_14_la_route_dit_qui_est_en_cause(s) -> None:
    b = io.BytesIO()
    _facture().save(b, "PNG")
    page = b.getvalue()
    statut, rendu = _appeler(s, "/lire?cote=1600", page)
    temps = [json.loads(l) for l in rendu.splitlines()]
    assert statut == 200 and [t["vague"] for t in temps] == [1, 2], (statut, rendu[:200])
    relire = lambda octets, **cles: _appeler(s, "/relire", json.dumps(
        {"image": base64.b64encode(octets).decode(), "boites": [[0, 0, 1, 0.1]], **cles}).encode())
    assert relire(page, cote_lue=1600, cote=1600)[0] == 200
    for nom, malade in (("tronquee", _jpeg_tronque()), ("trop grande", _bombe())):
        assert _appeler(s, "/lire?cote=1600", malade)[0] == 415, nom
        assert relire(malade)[0] == 415, nom
    for faux in (4, -1, "1", True, None, 1.5):
        assert relire(page, quart=faux)[0] == 422, faux
    for faux in (len(r.ENCRE_REGLAGES) + 1, -1, "1", True, None, 1.5):
        assert relire(page, encre_noire=faux)[0] == 422, faux
    assert relire(page, cote_lue=1600, cote=1600, encre_noire=1)[0] == 200
    garde = s.OCTETS_MAX, s.OCTETS_MAX_RELIRE
    s.OCTETS_MAX = s.OCTETS_MAX_RELIRE = 1000
    try:
        assert _appeler(s, "/lire", page)[0] == 413 and relire(page)[0] == 413
    finally:
        s.OCTETS_MAX, s.OCTETS_MAX_RELIRE = garde
    assert s._libres.qsize() == s.LECTEURS, "un lecteur n'a pas ete rendu"
    print("contrat 14 : 415 avant le flux, 413, 422 ; les lecteurs sont rendus")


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
    temps = _lire(s, lecteur, octets)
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
    borne = _lire(s, lecteur, octets, 700)[-1]
    assert borne["cote"] == 700, borne["cote"]
    print("contrat 1 :", s.MODELE, [l["texte"] for l in rendu["lignes"]])

    # 5. /relire sans borne : comme avant (la page entiere, les memes (texte, confiance))
    boites = [l["boite"] for l in rendu["lignes"]]
    tableau, _ = s._page_d_aplomb(r._image(octets)[0])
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
        assert {"texte", "confiance"} <= set(l) <= {"texte", "confiance", "caracteres", "manques", "lettres"}, l
        assert "caracteres" not in l or len(l["caracteres"]) == len(l["texte"]) == len(l["manques"]), l
        # une lettre, toutes ecritures reunies, n'est jamais moins sure que le signe lu
        assert "lettres" not in l or len(l["lettres"]) == len(l["texte"]) \
            and all(t >= c - 0.002 for t, c in zip(l["lettres"], l["caracteres"])), l
    assert any("234" in l["texte"] for l in en_grand["lectures"]), en_grand
    sans_arabe = types.SimpleNamespace(**{**vars(lecteur), "arabe": None})
    dit = s._relire(sans_arabe, octets, boites[:1], 1600, 3200, True)
    assert dit["arabe"] is False, dit
    if lecteur.arabe is not None:
        assert s._relire(lecteur, octets, boites[:1], 1600, 3200, True)["arabe"] is True
    print("contrat 6 :", [l["texte"] for l in en_grand["lectures"]])

    # 10. /relire avec detecter (et effacer_traits) : des lignes, chacune avec sa boite dans la page
    deux = s._relire(lecteur, octets, [[0.0, 0.0, 1.0, 1.0]], 1600, 3200, False, False, True, True)
    lecture = deux["lectures"][0]
    assert {"texte", "confiance", "lignes"} <= set(lecture), lecture
    assert len(lecture["lignes"]) >= 2, lecture
    for l in lecture["lignes"]:
        assert len(l["boite"]) == 4 and all(0.0 <= v <= 1.0 for v in l["boite"]), l
    assert lecture["lignes"][0]["boite"][1] < lecture["lignes"][-1]["boite"][1], "de haut en bas"
    assert any("234" in l["texte"] for l in lecture["lignes"]), lecture
    print("contrat 10 :", [l["texte"] for l in lecture["lignes"]])
    _relire_l_encre_noire(s, lecteur)
    contrat_13_une_page_tournee_se_lit(s, lecteur)
    s._libres.put(lecteur)
    contrat_14_la_route_dit_qui_est_en_cause(s)


if __name__ == "__main__":
    geometrie()
    if sys.argv[1:] != ["geometrie"]:
        service()
