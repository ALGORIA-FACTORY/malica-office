"""
La page que l'OCR lit : l'image bornee, la page trouvee dans la photo, redressee, remise
d'aplomb et eclaircie, et la meme geometrie portee a une autre resolution pour la relecture.

Sorti de `service.py` le 11 decembre 2026 (lot 1 de la lecture, « plomberie HD ») : ce module
ne charge aucun modele. Il ne depend que d'OpenCV, de numpy, de Pillow et de pi_heif, et son contrat
(`contrat.py`) s'eprouve sans les poids. Les noms et les calculs de `/lire` sont ceux d'avant,
a l'octet pres (contrat n° 2).

Les reglages de ce module sont des reglages TECHNIQUES du traitement d'image (tailles,
seuils, marges) : ils restent en variables d'environnement `OCR_*`, comme avant (decision du
dirigeant, 11 decembre 2026). Les BORNES de lecture, elles, viennent de la base, par requete
(`lecture.cote_de_lecture`, `lecture.cote_de_relecture`, `ref.grilles.cote_de_lecture`) :
`COTE_MAX` ne sert plus qu'a une requete qui n'en donne pas (un ancien client).
"""

import io
import os
import threading

import cv2
import numpy
import pi_heif
from PIL import Image, ImageOps

# Les photos HEIC des iPhone, que le depot admet : Pillow ne les ouvre pas seul. `pi_heif` est la
# version sans encodeur de pillow-heif (LGPL, jamais x265) ; elle lit la taille dans l'en-tete et ne
# decode qu'a la demande, comme les autres formats.
pi_heif.register_heif_opener()

# ============================= ON BORNE CE QU'ON REGARDE, ET ON MESURE POURQUOI
#
# 14 octobre 2026, sur la facture reelle, machine de staging, deux fils :
#
#     300 dpi (1913x2700)  46 s   tous les montants
#     200 dpi (1275x1800)  34 s   tous les montants
#     150 dpi ( 957x1350)  28 s   tous les montants
#     120 dpi ( 765x1080)  27 s   tous les montants
#     100 dpi ( 638x 900)  26 s   tous les montants
#
# Huit secondes gagnees sans perdre un seul chiffre — y compris le
# « 4 135,183 » de la bande noire, qui est le cas difficile.
#
# En dessous de 150 dpi le gain s'eteint : le temps ne vient plus des
# pixels mais du NOMBRE de lignes a reconnaitre, quatre-vingt-six ici, et
# celui-la ne depend pas de la taille. On borne donc a 1600 pixels sur le
# grand cote — environ 140 dpi pour une A4 — et on s'arrete la.
#
# Mesure aussi, et consignee pour qu'on ne la refasse pas : ni le nombre de
# fils (1 : 37 s, 2 : 28 s, 4 : 30 s) ni le modele (PP-OCRv6 tiny : 31 s,
# small : 30 s) ne font mieux. Le plancher de cette machine est la.
#
# 11 decembre 2026 : la borne vient de la REQUETE (la base de l'API la donne), et
# `COTE_MAX` n'est plus que celle d'une requete qui n'en donne pas.
COTE_MAX = int(os.environ.get("OCR_COTE_MAX", "1600"))

# Le PLAFOND de la memoire, pas une regle de lecture : une borne demandee au-dessus est
# ramenee ici, et la reponse dit la borne appliquee. Une photo de 12 MP bornee a 4000 px
# tient en 48 Mo par copie ; le conteneur est borne a 2 Gio (compose).
COTE_PLAFOND = int(os.environ.get("OCR_COTE_PLAFOND", "4000"))
if not 0 < COTE_MAX <= COTE_PLAFOND:
    raise SystemExit(f"OCR_COTE_MAX ({COTE_MAX}) doit etre positif et sous OCR_COTE_PLAFOND ({COTE_PLAFOND})")


def _borne(cote) -> int:
    """La borne appliquee : celle de la requete, ramenee sous le plafond ; `COTE_MAX` sans elle.
    Une borne qui n'est pas un entier positif est refusee (l'appelant se trompe, on ne devine
    pas)."""
    if cote is None:
        return COTE_MAX
    if isinstance(cote, bool) or not isinstance(cote, int) or cote <= 0:
        raise ValueError(f"cote invalide : {cote!r}")
    return min(cote, COTE_PLAFOND)


# ======================================= UNE IMAGE NE FAIT PAS TOMBER LE SERVICE (25 decembre 2026)
#
# Un PNG uni de 13 300 px de cote pese 553 Ko et demande plus d'un gigaoctet une fois decode : le
# conteneur (2 Gio) mourait avec toutes les lectures en cours. Trois bornes :
#
#   - les dimensions se lisent dans l'EN-TETE, et une image de plus de `PIXELS_MAX` pixels n'est
#     jamais decodee (la meme borne que le depot de l'API, `PLAFOND_PIXELS` de `miniature.ts` ;
#     `bornes.test.mjs` tient l'accord) ;
#   - une seule image se decode a la fois en pleine taille, quel que soit le nombre de requetes ;
#   - l'image se decode ENTIERE ici : un fichier tronque leve `ImageIllisible` avant que le
#     service n'ait promis une lecture.
PIXELS_MAX = int(os.environ.get("OCR_PIXELS_MAX", "50000000"))
_DECODAGE = threading.Lock()


class ImageIllisible(ValueError):
    """La piece est en cause, pas le service : une image qui ne s'ouvre pas, tronquee, ou trop
    grande pour etre decodee."""


def _decoder(octets: bytes) -> Image.Image:
    """L'image entiere, en RVB, droite selon l'orientation que le telephone a notee : sans elle,
    une photo prise en portrait par un appareil qui enregistre en paysage arrive couchee. L'image
    passe EN MEMOIRE, jamais par un fichier : un chemin fixe, deux requetes simultanees
    l'ecraseraient l'une l'autre. A appeler sous `_DECODAGE`."""
    try:
        with Image.open(io.BytesIO(octets)) as image:
            if image.width * image.height > PIXELS_MAX:
                raise ImageIllisible(f"{image.width} x {image.height} px : au-dela de {PIXELS_MAX} pixels")
            # sur place : une copie de moins en pleine taille
            ImageOps.exif_transpose(image, in_place=True)
            return image.convert("RGB")
    except (ImageIllisible, MemoryError):
        raise
    except Exception as e:  # noqa: BLE001 - toute image illisible est la meme reponse
        raise ImageIllisible(str(e)) from e


def _image(octets: bytes, cote: int | None = None):
    """L'image en tableau BVR (Paddle attend du BVR), bornee a `cote` (`_borne`), et sa taille."""
    tableau, _ = _image_et_cadre(octets, cote)
    return tableau, tableau.shape[1], tableau.shape[0]


# ============================================ LA FEUILLE CADREE AVANT LA BORNE (19 decembre 2026)
#
# Une photo de telephone sur un fond sombre (une table, un bureau noir) : la feuille n'occupe
# que la moitie de l'image, et la borne de lecture s'applique a l'IMAGE. Mesure sur le releve
# du pilote (cas 137) : a 1600 px, la feuille ne garde que ~880 px de haut. `_page` la retrouve
# bien, mais APRES la borne : les pixels perdus le sont deja.
#
# On cadre donc la feuille sur l'image d'origine, AVANT la borne, quand elle se voit avec
# assurance : une region claire, d'un seul tenant, nettement plus claire que son tour, ni trop
# petite ni deja toute l'image. Puis la borne s'applique au cadre. Le cadre est CONSERVATEUR :
#
#   - il deborde de la feuille d'une marge (`OCR_CADRE_MARGE`, en fraction de chaque cote) ;
#   - ce qu'il ecarte ne porte pas d'encre : un texte au bord de la photo, hors de la region
#     claire, laisse l'image entiere (pas plus de `OCR_CADRE_ENCRE_MAX_PX` pixels de bord dans
#     ce qui est ecarte, sur la copie d'analyse : un seul mot suffit a renoncer) ;
#   - un gain trop petit ne vaut pas un cadre (`OCR_CADRE_GAIN_MIN`).
#
# Le cadre se calcule sur une copie reduite de l'image d'ORIGINE, sans dependre de la borne :
# `/lire` a 1600 px et `/relire` a 3200 px cadrent la meme region, et la geometrie de la
# relecture reste exacte (contrat n° 8). Il est demande par requete (`cadrer`), la base de l'API
# decide (`lecture.cadrer_la_feuille`) ; sans la demande, rien ne change (contrat n° 2).
CADRE_PART_MIN = float(os.environ.get("OCR_CADRE_PART_MIN", "0.15"))  # la feuille, au moins
CADRE_PART_MAX = float(os.environ.get("OCR_CADRE_PART_MAX", "0.85"))  # au-dela, rien a cadrer
CADRE_REMPLISSAGE_MIN = float(os.environ.get("OCR_CADRE_REMPLISSAGE_MIN", "0.6"))  # feuille / sa boite
CADRE_MARGE = float(os.environ.get("OCR_CADRE_MARGE", "0.03"))
CADRE_ENCRE_MAX_PX = int(os.environ.get("OCR_CADRE_ENCRE_MAX_PX", "24"))  # bords dans ce qui est ecarte
CADRE_GAIN_MIN = float(os.environ.get("OCR_CADRE_GAIN_MIN", "0.15"))  # part de l'image ecartee


def _cadre(image: Image.Image):
    """Le cadre de la feuille dans l'image d'origine, normalise `(x0, y0, x1, y1)`, ou None
    quand rien ne se cadre avec assurance (voir plus haut)."""
    w, h = image.size
    f = PAGE_ANALYSE / max(w, h)
    petit = image.resize((max(1, round(w * f)), max(1, round(h * f))), Image.BILINEAR)
    gris = cv2.GaussianBlur(numpy.asarray(petit.convert("L")), (5, 5), 0)
    seuil, clair = cv2.threshold(gris, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    # l'encre de la feuille (sombre) ne coupe pas la feuille en morceaux
    clair = cv2.morphologyEx(clair, cv2.MORPH_CLOSE, numpy.ones((15, 15), numpy.uint8))
    n, etiquettes, stats, _ = cv2.connectedComponentsWithStats((clair > 0).astype(numpy.uint8), 8)
    if n < 2:
        return None
    k = 1 + int(numpy.argmax(stats[1:, cv2.CC_STAT_AREA]))
    x, y, bw, bh, aire = (int(v) for v in stats[k])
    ph, pw = gris.shape
    if not CADRE_PART_MIN <= aire / (pw * ph) <= CADRE_PART_MAX or aire / (bw * bh) < CADRE_REMPLISSAGE_MIN:
        return None
    feuille = etiquettes == k
    if float(gris[~feuille].mean()) > float(gris[feuille].mean()) - PAGE_CONTRASTE:
        return None
    mx, my = CADRE_MARGE * pw, CADRE_MARGE * ph
    x0, y0 = max(0, int(x - mx)), max(0, int(y - my))
    x1, y1 = min(pw, int(numpy.ceil(x + bw + mx))), min(ph, int(numpy.ceil(y + bh + my)))
    if 1 - (x1 - x0) * (y1 - y0) / (pw * ph) < CADRE_GAIN_MIN:
        return None
    # ce qui est ecarte ne porte pas d'encre : un texte hors de la feuille garde l'image entiere
    bords = cv2.Canny(gris, 50, 150) > 0
    ecarte = numpy.ones_like(bords)
    ecarte[y0:y1, x0:x1] = False
    if int(bords[ecarte].sum()) > CADRE_ENCRE_MAX_PX:
        return None
    return (x0 / pw, y0 / ph, x1 / pw, y1 / ph)


def _image_et_cadre(octets: bytes, cote: int | None = None, cadrer: bool = False, quart: int = 0):
    """L'image recue, en tableau BVR borne a `cote` : `(tableau, cadre)`. `cadrer` : la feuille
    cadree d'abord (`_cadre`) ; le cadre est normalise dans l'image d'origine, None quand l'image
    est lue entiere. `quart` : l'image remise droite apres la borne (`_tourner`).

    Le tableau est rendu CONTIGU. Le retournement RVB → BVR n'est qu'une vue (pas negatif) :
    OpenCV la recopiait, image entiere, a CHAQUE decoupe de ligne. Mesure du 4 novembre
    2026, MyTek, 140 lignes, deux processeurs : decoupe 1,2 s → 0,02 s, detection 1,3 s →
    0,9 s ; decoupes et polygones identiques au pixel."""
    borne = _borne(cote)
    with _DECODAGE:
        image = _decoder(octets)
        cadre = _cadre(image) if cadrer else None
        if cadre is not None:
            w, h = image.size
            image = image.crop((round(cadre[0] * w), round(cadre[1] * h), round(cadre[2] * w), round(cadre[3] * h)))
        if max(image.size) > borne:
            f = borne / max(image.size)
            image = image.resize((max(1, round(image.width * f)), max(1, round(image.height * f))), Image.LANCZOS)
    return _tourner(numpy.ascontiguousarray(numpy.asarray(image)[:, :, ::-1]), quart), cadre


# ================================================ LA PAGE COUCHEE OU A L'ENVERS (25 decembre 2026)
#
# Une page tournee de 90, 180 ou 270 degres se remet droite par QUARTS DE TOUR, sans perdre un
# pixel : `quart` est le nombre de quarts de tour, dans le sens inverse des aiguilles d'une montre
# (celui de `numpy.rot90`), qui remet droite l'image recue. `service.py` le decide (il a les
# modeles) ; ce module le porte, a UNE place : juste apres la borne et le cadre, avant toute autre
# geometrie. Tout le reste (page, inclinaison, relecture en grand) voit une image droite.
#
# La convention est donc unique, celle d'avant : les boites sont dans la PAGE LUE, droite, et
# `vers_la_photo` les ramene dans l'image recue. `/lire` dit le quart de tour, `/relire` le reprend.


def _tourner(tableau: numpy.ndarray, quart: int) -> numpy.ndarray:
    return numpy.ascontiguousarray(numpy.rot90(tableau, quart)) if quart % 4 else tableau


# Un quart de tour, de l'image tournee vers celle d'avant, en coordonnees normalisees :
# le point (u, v) de l'image tournee etait en (1 - v, u).
_QUART = numpy.float64([[0, -1, 1], [1, 0, 0], [0, 0, 1]])


# La page dans la photo (`_page`) : une facture photographiee sans le scanner du telephone
# (WhatsApp, galerie, courriel) arrive posee sur une table, de biais, avec une ombre. Comme
# un scanner de documents, on retrouve ses quatre coins, on la redresse a plat et on efface
# l'ombre ; l'OCR lit une page propre. Une image deja cadree (un scan, un PDF, une photo du
# scanner) n'a pas de bord a trouver : elle passe telle quelle.
PAGE_PART_MIN = float(os.environ.get("OCR_PAGE_PART_MIN", "0.25"))  # la page couvre au moins ce quart
PAGE_PART_MAX = float(os.environ.get("OCR_PAGE_PART_MAX", "0.95"))  # au-dela, l'image EST la page
PAGE_ANALYSE = 640  # cote de l'image reduite ou se cherchent les coins
PAGE_CONTRASTE = float(os.environ.get("OCR_PAGE_CONTRASTE", "25"))  # la table, plus sombre que le papier


def _ordonner(coins: numpy.ndarray) -> numpy.ndarray:
    """Les quatre coins dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche."""
    s, d = coins.sum(axis=1), numpy.diff(coins, axis=1).ravel()
    return numpy.float32([coins[s.argmin()], coins[d.argmin()], coins[s.argmax()], coins[d.argmax()]])


def _page(tableau: numpy.ndarray):
    """L'homographie qui mene de la photo a la page redressee, et la taille de celle-ci ; ou
    None quand aucune page n'est trouvee avec assurance (un seul quadrilatere convexe, ni trop
    petit ni toute l'image). La photo n'est pas deformee ici (`_page_d_aplomb`)."""
    h, w = tableau.shape[:2]
    f = PAGE_ANALYSE / max(h, w)
    petit = cv2.resize(tableau, (max(1, int(w * f)), max(1, int(h * f))), interpolation=cv2.INTER_AREA)
    gris = cv2.GaussianBlur(cv2.cvtColor(petit, cv2.COLOR_BGR2GRAY), (5, 5), 0)
    bords = cv2.dilate(cv2.Canny(gris, 50, 150), numpy.ones((3, 3), numpy.uint8))
    contours, _ = cv2.findContours(bords, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    aire = petit.shape[0] * petit.shape[1]
    for c in sorted(contours, key=cv2.contourArea, reverse=True)[:3]:
        approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True)
        part = cv2.contourArea(approx) / aire
        if len(approx) != 4 or not cv2.isContourConvex(approx) or not PAGE_PART_MIN <= part <= PAGE_PART_MAX:
            continue
        # autour de la page, la table, pas du papier : un cadre imprime sur une page
        # blanche (le bord d'un carnet) n'est pas une page dans une photo
        masque = numpy.zeros(gris.shape, numpy.uint8)
        cv2.fillConvexPoly(masque, approx.reshape(-1, 2), 1)
        dedans, dehors = gris[masque == 1], gris[masque == 0]
        if dehors.size == 0 or float(dehors.mean()) > float(dedans.mean()) - PAGE_CONTRASTE:
            continue
        coins = _ordonner(approx.reshape(4, 2).astype(numpy.float32) / f)
        larg = int(max(numpy.linalg.norm(coins[1] - coins[0]), numpy.linalg.norm(coins[2] - coins[3])))
        haut = int(max(numpy.linalg.norm(coins[3] - coins[0]), numpy.linalg.norm(coins[2] - coins[1])))
        if larg < 100 or haut < 100:
            continue
        cible = numpy.float32([[0, 0], [larg - 1, 0], [larg - 1, haut - 1], [0, haut - 1]])
        return cv2.getPerspectiveTransform(coins, cible), (larg, haut)
    return None


# Le fond du papier : l'encre effacee (dilatation sur `ECLAIRCIR_NOYAU` px), puis floue (sigma
# `ECLAIRCIR_SIGMA` px), a la resolution de `/lire`. A une autre resolution, les deux suivent
# l'echelle (`_eclaircir_a_l_echelle`) : le fond vu par la relecture est celui que `/lire` voyait.
ECLAIRCIR_NOYAU = 15
ECLAIRCIR_SIGMA = 25


def _noyau_a_l_echelle(s: float) -> int:
    """Le cote, impair, du noyau de dilatation a l'echelle `s`."""
    k = max(1, round(ECLAIRCIR_NOYAU * s))
    return k if k % 2 else k + 1


def _eclaircir_a_l_echelle(plate: numpy.ndarray, s: float) -> numpy.ndarray:
    """`_eclaircir` a l'echelle `s` : noyau `impair(round(15 s))`, sigma `25 s`. A `s = 1`, le
    calcul de `/lire`, a l'octet pres."""
    k = _noyau_a_l_echelle(s)
    fond = cv2.GaussianBlur(cv2.dilate(plate, numpy.ones((k, k), numpy.uint8)), (0, 0), ECLAIRCIR_SIGMA * s)
    propre = numpy.clip(plate.astype(numpy.float32) / numpy.maximum(fond, 1) * 245, 0, 255).astype(numpy.uint8)
    return numpy.ascontiguousarray(propre)


def _eclaircir(plate: numpy.ndarray) -> numpy.ndarray:
    """L'ombre et la lumiere inegale otees : chaque canal divise par son fond (le papier), flou."""
    return _eclaircir_a_l_echelle(plate, 1.0)


def _portee_de_l_eclaircie(s: float) -> int:
    """Jusqu'ou un pixel eclairci depend de ses voisins, en pixels, a l'echelle `s` : le rayon
    du noyau de dilatation plus celui du flou. OpenCV prend pour un flou 8 bits un noyau de
    `round(6 sigma + 1) | 1` (voir `cv::GaussianBlur`). Une fenetre qui garde cette marge autour
    de sa boite voit, dans la boite, le meme fond que la page entiere."""
    flou = (int(round(ECLAIRCIR_SIGMA * s * 6 + 1)) | 1) // 2
    return (_noyau_a_l_echelle(s) - 1) // 2 + flou


# L'INCLINAISON d'une page prise de travers (le telephone tenu un peu en biais, la feuille
# posee de biais sur le scanner) : les lignes de texte descendent vers la droite, et une
# rangee du tableau se melange a la suivante (jeu tunisien, FACT_080 : le total TTC dans la
# rangee du montant en lettres). L'angle est celui qui rend les rangees d'encre les plus
# NETTES (le profil de projection : la somme de l'encre par rangee de pixels varie le plus
# d'une rangee a l'autre quand les lignes sont horizontales), cherche par pas d'un demi-degre
# puis d'un vingtieme, sur une copie reduite : ni modele ni detection. L'angle des polygones
# de la detection ne vaut pas : l'arabe les penche (mesure du 6 decembre 2026, quatre pages
# tournees a tort). Mesure sur le jeu tunisien : le meme angle a 100 et a 200 points par
# pouce, au vingtieme de degre ; 70 ms par page.
INCLINAISON_MIN = float(os.environ.get("OCR_INCLINAISON_MIN", "0.5"))  # en degres
INCLINAISON_MAX = float(os.environ.get("OCR_INCLINAISON_MAX", "8"))
INCLINAISON_ANALYSE = 1000  # le plus grand cote de la copie mesuree, en pixels


def _nettete(encre: numpy.ndarray, angle: float) -> float:
    """La nettete des rangees de l'encre tournee de `angle` degres : la somme des carres des
    ecarts d'une rangee de pixels a la suivante."""
    h, w = encre.shape
    m = cv2.getRotationMatrix2D((w / 2.0, h / 2.0), angle, 1.0)
    tournee = cv2.warpAffine(encre, m, (w, h), flags=cv2.INTER_NEAREST, borderValue=0)
    profil = tournee.sum(axis=1, dtype=numpy.float64)
    return float(numpy.sum(numpy.diff(profil) ** 2))


def _inclinaison(tableau: numpy.ndarray) -> float:
    """L'angle, en degres, qui remet la page d'aplomb (positif quand le texte descend vers la
    droite) ; 0 sous le seuil, ou sur une page sans encre."""
    h, w = tableau.shape[:2]
    f = min(1.0, INCLINAISON_ANALYSE / max(h, w))
    petit = cv2.resize(tableau, (max(1, int(w * f)), max(1, int(h * f))), interpolation=cv2.INTER_AREA)
    gris = cv2.cvtColor(petit, cv2.COLOR_BGR2GRAY) if petit.ndim == 3 else petit
    encre = cv2.threshold(gris, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    if not encre.any():
        return 0.0
    grossier = numpy.arange(-INCLINAISON_MAX, INCLINAISON_MAX + 1e-9, 0.5)
    a0 = float(grossier[int(numpy.argmax([_nettete(encre, a) for a in grossier]))])
    fin = numpy.arange(a0 - 0.5, a0 + 0.5 + 1e-9, 0.05)
    angle = round(float(fin[int(numpy.argmax([_nettete(encre, a) for a in fin]))]), 2)
    return angle if INCLINAISON_MIN <= abs(angle) <= INCLINAISON_MAX else 0.0


def _rotation(largeur: int, hauteur: int, angle: float):
    """La rotation de `angle` degres d'une page, en matrice 3x3, et la taille qui la contient
    entiere."""
    m = cv2.getRotationMatrix2D((largeur / 2.0, hauteur / 2.0), angle, 1.0)
    c, s = abs(m[0, 0]), abs(m[0, 1])
    lw, lh = int(hauteur * s + largeur * c), int(hauteur * c + largeur * s)
    m[0, 2] += lw / 2.0 - largeur / 2.0
    m[1, 2] += lh / 2.0 - hauteur / 2.0
    return numpy.vstack([m, [0.0, 0.0, 1.0]]), (lw, lh)


def _transformation(photo: numpy.ndarray):
    """Le CALCUL de `_page_d_aplomb`, sans la deformation de la photo en pleine taille :
    `(t, taille, eclaircie)`. `t` (3x3, en pixels) mene de la photo a la page, ou None quand la
    photo est lue telle quelle ; `taille` est celle de la page ; `eclaircie` est vrai quand la
    page a ete trouvee dans la photo, et seulement alors (une page seulement tournee n'est pas
    eclaircie : c'est le comportement de `/lire` depuis le 6 decembre 2026)."""
    page = _page(photo)
    if page is None:
        angle = _inclinaison(photo)
        h, w = photo.shape[:2]
        if angle == 0.0:
            return None, (w, h), False
        r, taille = _rotation(w, h, angle)
        return r, taille, False
    m, (larg, haut) = page
    f = min(1.0, INCLINAISON_ANALYSE / max(larg, haut))
    reduite = numpy.float64([[f, 0, 0], [0, f, 0], [0, 0, 1]]) @ m
    petite = cv2.warpPerspective(photo, reduite, (max(1, int(larg * f)), max(1, int(haut * f))),
                                 flags=cv2.INTER_AREA)
    angle = _inclinaison(_eclaircir(petite))
    r, taille = _rotation(larg, haut, angle) if angle else (numpy.eye(3), (larg, haut))
    return r @ m, taille, True


def _deformer(photo: numpy.ndarray, t, taille, eclaircie: bool) -> numpy.ndarray:
    """La photo portee par `t` dans un cadre de `taille` : une rotation seule par `warpAffine`,
    une mise a plat par `warpPerspective`, au meme INTER_CUBIC et sur le meme fond blanc."""
    if eclaircie:
        return cv2.warpPerspective(photo, t, taille, flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
    return cv2.warpAffine(photo, t[:2], taille, flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))


def _appliquer(photo: numpy.ndarray, t, taille, eclaircie: bool) -> numpy.ndarray:
    """La DEFORMATION de `_page_d_aplomb` : la page entiere, depuis `_transformation`."""
    if t is None:
        return photo
    plate = _deformer(photo, t, taille, eclaircie)
    return _eclaircir(plate) if eclaircie else numpy.ascontiguousarray(plate)


def _page_d_aplomb(photo: numpy.ndarray):
    """La page redressee (`_page`) puis remise d'aplomb (`_inclinaison`), et la transformation
    (3x3, en pixels) qui y mene depuis la photo, ou None quand la photo est lue telle quelle.

    La photo n'est deformee qu'UNE fois en pleine taille : l'angle se lit sur une petite page
    redressee (et eclaircie : l'ombre trompe le seuil de l'encre), puis la rotation se compose
    avec la mise a plat (deux interpolations de suite adoucissent le trait, et coutent deux
    fois). Le fond hors de la page est blanc, comme le papier."""
    t, taille, eclaircie = _transformation(photo)
    return _appliquer(photo, t, taille, eclaircie), t


# ================================================ LA RELECTURE EN GRAND (11 decembre 2026)
#
# `/relire` relit des boites que `/lire` a trouvees sur SA page : bornee a `cote_lue`,
# redressee, remise d'aplomb. Relire en plus grand ne doit pas changer cette page. On ne
# redresse donc JAMAIS l'image en grand : on refait le calcul de `/lire` a la borne de `/lire`
# (memes octets, meme code, meme transformation `t`, au bit pres), puis on le porte a la
# resolution de la relecture :
#
#     S_photo = diag(sx, sy, 1)          sx = largeur HD / largeur lue, sy de meme,
#               + ((sx - 1) / 2, (sy - 1) / 2)   le demi-pixel : un pixel est pris en son
#                                                CENTRE (Pillow, OpenCV), pas en son coin
#     s       = max(sx, sy)
#     taille  = (round(w_p s), round(h_p s))      la page en grand
#     S_page  = diag(W_p / w_p, H_p / h_p, 1)
#     T       = S_page . t . S_photo^-1
#
# Sans le demi-pixel, un coin relu a 3200 px tombait a 0,527 px de sa place (contrat n° 3) ;
# avec, a 0,000. Et on ne deforme que des FENETRES autour des boites, jamais la page entiere
# en grand.


def _fenetres_en_grand(octets: bytes, boites: list, cote_lue, cote, marge: float, cadrer: bool = False,
                       quart: int = 0) -> tuple:
    """Les decoupes de chaque boite (normalisee dans la page de `/lire`), lues a la borne
    `cote`, et la borne appliquee. Une boite qui ne recouvre rien rend une decoupe vide.
    `cadrer`, `quart` : la page de `/lire` a ete lue la feuille cadree, ou remise droite
    (`_image_et_cadre`)."""
    decoupes, borne, _ = _fenetres_placees(octets, boites, cote_lue, cote, marge, cadrer, quart)
    return decoupes, borne


def _fenetres_placees(octets: bytes, boites: list, cote_lue, cote, marge: float, cadrer: bool = False,
                      quart: int = 0) -> tuple:
    """`_fenetres_en_grand`, et la PLACE de chaque decoupe sur la page en grand :
    `(x0, y0, W, H)`, son coin haut-gauche et la taille de la page, en pixels. De quoi ramener
    ce qu'une detection voit dans la decoupe a la page de `/lire`, normalise."""
    ref, _ = _image_et_cadre(octets, cote_lue, cadrer, quart)
    t, (w_p, h_p), eclaircie = _transformation(ref)
    hd, _ = _image_et_cadre(octets, cote, cadrer, quart)
    sx = hd.shape[1] / ref.shape[1]
    sy = hd.shape[0] / ref.shape[0]
    s = max(sx, sy)
    if t is None:
        # la photo lue telle quelle : la page EST l'image, en grand
        W, H = hd.shape[1], hd.shape[0]
        T = None
    else:
        W, H = max(1, round(w_p * s)), max(1, round(h_p * s))
        S_photo = numpy.float64([[sx, 0, (sx - 1) / 2], [0, sy, (sy - 1) / 2], [0, 0, 1]])
        S_page = numpy.float64([[W / w_p, 0, 0], [0, H / h_p, 0], [0, 0, 1]])
        T = S_page @ t @ numpy.linalg.inv(S_photo)
    contexte = _portee_de_l_eclaircie(s) if eclaircie else 0
    decoupes = []
    places = []
    for x0, y0, x1, y1 in boites:
        m = marge * (y1 - y0) * H
        bx0, by0 = int(max(0, x0 * W - m)), int(max(0, y0 * H - m))
        bx1, by1 = int(min(W, x1 * W + m)), int(min(H, y1 * H + m))
        places.append((bx0, by0, W, H))
        if bx1 <= bx0 or by1 <= by0:
            decoupes.append(numpy.zeros((0, 0, 3), numpy.uint8))
            continue
        if T is None:
            decoupes.append(numpy.ascontiguousarray(hd[by0:by1, bx0:bx1]))
            continue
        # la fenetre : la boite et sa marge, plus la portee de l'eclaircie, coupee au bord de la
        # page (ou la page entiere voyait le meme bord)
        fx0, fy0 = max(0, bx0 - contexte), max(0, by0 - contexte)
        fx1, fy1 = min(W, bx1 + contexte), min(H, by1 + contexte)
        vers_la_fenetre = numpy.float64([[1, 0, -fx0], [0, 1, -fy0], [0, 0, 1]]) @ T
        fenetre = _deformer(hd, vers_la_fenetre, (fx1 - fx0, fy1 - fy0), eclaircie)
        if eclaircie:
            fenetre = _eclaircir_a_l_echelle(fenetre, s)
        decoupes.append(numpy.ascontiguousarray(fenetre[by0 - fy0:by1 - fy0, bx0 - fx0:bx1 - fx0]))
    return decoupes, _borne(cote), places


def _vers_la_photo(t, page_shape, photo_shape, cadre=None, quart: int = 0):
    """L'homographie (3x3, ligne par ligne) qui porte un point de la page lue, en coordonnees
    normalisees (0 a 1), dans l'image recue, normalisee de meme : l'ecran surligne la valeur
    citee sur l'image qu'il montre, pas sur la page redressee que l'OCR a lue. None quand
    l'image a ete lue telle quelle. `cadre` : la feuille cadree dans l'image recue
    (`_image_et_cadre`) ; `quart` : les quarts de tour qui l'ont remise droite (`_tourner`) ;
    l'homographie traverse l'un et l'autre. `photo_shape` est celle de l'image remise droite."""
    if t is None and cadre is None and not quart % 4:
        return None
    ph, pw = page_shape[:2]
    h, w = photo_shape[:2]
    if t is None:
        n = numpy.eye(3)
    else:
        depuis_la_page = numpy.float64([[pw, 0, 0], [0, ph, 0], [0, 0, 1]])
        vers_la_vue = numpy.float64([[1.0 / w, 0, 0], [0, 1.0 / h, 0], [0, 0, 1]])
        n = vers_la_vue @ numpy.linalg.inv(t) @ depuis_la_page
    n = numpy.linalg.matrix_power(_QUART, quart % 4) @ n
    if cadre is not None:
        x0, y0, x1, y1 = cadre
        n = numpy.float64([[x1 - x0, 0, x0], [0, y1 - y0, y0], [0, 0, 1]]) @ n
    return [float(v) for v in (n / n[2, 2]).ravel()]


# ================================================ LES TRAITS DU TABLEAU EFFACES (19 decembre 2026)
#
# La carte d'identification fiscale imprime ses cases dans un tableau : le matricule, petit,
# deborde sur le filet de sa case, et la reconnaissance lit le filet comme un « 1 », un « l »
# ou un « _ ». On efface les traits CONTINUS (un filet horizontal qui traverse la decoupe, un
# filet vertical qui la traverse de haut en bas) par morphologie : une ouverture par un segment
# plus long que tout caractere. Un caractere n'a pas de trait aussi long : il n'est pas touche.
# La ou un filet croise un caractere, les pixels du caractere de part et d'autre du filet sont
# recolles (une fermeture limitee au filet), pour ne pas couper le trait de la lettre.
TRAIT_HORIZONTAL = float(os.environ.get("OCR_TRAIT_HORIZONTAL", "0.5"))  # part de la largeur
TRAIT_VERTICAL = float(os.environ.get("OCR_TRAIT_VERTICAL", "0.9"))  # part de la hauteur
TRAIT_MIN_PX = int(os.environ.get("OCR_TRAIT_MIN_PX", "20"))


def _effacer_traits(decoupe: numpy.ndarray) -> numpy.ndarray:
    """La decoupe sans ses filets continus, peints de la couleur du papier."""
    if decoupe.size == 0:
        return decoupe
    h, w = decoupe.shape[:2]
    gris = cv2.cvtColor(decoupe, cv2.COLOR_BGR2GRAY) if decoupe.ndim == 3 else decoupe
    encre = cv2.threshold(gris, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    lh = max(TRAIT_MIN_PX, int(round(TRAIT_HORIZONTAL * w)))
    lv = max(TRAIT_MIN_PX, int(round(TRAIT_VERTICAL * h)))
    horizontaux = cv2.morphologyEx(encre, cv2.MORPH_OPEN, numpy.ones((1, lh), numpy.uint8)) if lh <= w else numpy.zeros_like(encre)
    verticaux = cv2.morphologyEx(encre, cv2.MORPH_OPEN, numpy.ones((lv, 1), numpy.uint8)) if lv <= h else numpy.zeros_like(encre)
    traits = cv2.dilate(cv2.bitwise_or(horizontaux, verticaux), numpy.ones((3, 3), numpy.uint8))
    if not traits.any():
        return decoupe
    reste = cv2.bitwise_and(encre, cv2.bitwise_not(traits))
    # le trait d'une lettre coupe par un filet : recolle de part et d'autre, dans le filet seul
    # (le noyau franchit l'epaisseur du filet, dilatation comprise, sans depasser un tiers de la
    # decoupe)
    ev = min(max(3, h // 3), int(horizontaux.any(axis=1).sum()) + 5)
    eh = min(max(3, w // 3), int(verticaux.any(axis=0).sum()) + 5)
    recolle_v = cv2.morphologyEx(reste, cv2.MORPH_CLOSE, numpy.ones((ev, 1), numpy.uint8))
    recolle_h = cv2.morphologyEx(reste, cv2.MORPH_CLOSE, numpy.ones((1, eh), numpy.uint8))
    croix = numpy.ones((3, 3), numpy.uint8)
    recolle = cv2.bitwise_or(cv2.bitwise_and(recolle_v, cv2.dilate(horizontaux, croix)),
                             cv2.bitwise_and(recolle_h, cv2.dilate(verticaux, croix)))
    a_effacer = cv2.bitwise_and(traits, cv2.bitwise_not(recolle)) > 0
    papier = numpy.median(decoupe[encre == 0], axis=0) if (encre == 0).any() else 255
    propre = decoupe.copy()
    propre[a_effacer] = papier
    return numpy.ascontiguousarray(propre)


# ================================================ L'ENCRE NOIRE, SANS LE FORMULAIRE (26 decembre 2026)
#
# Un formulaire preimprime en COULEUR (la carte d'identification fiscale : cadres, filets et
# intitules bleus) recoit ses valeurs en NOIR, d'une seconde impression qui tombe rarement en
# face. Le matricule s'imprime par-dessus son intitule et son filet : en gris, les deux encres
# se valent, et la ligne se lit « Mofiscal ». En couleur, elles se separent : une encre noire
# est sombre dans les TROIS canaux, une encre de couleur reste claire dans un au moins. Le
# canal le plus clair de chaque pixel (max(B, V, R)) garde donc le noir et efface la couleur,
# quelle que soit cette couleur.
#
#   1. chaque canal est divise par son papier (`_eclaircir_a_l_echelle`) : l'ombre et la teinte
#      de la lumiere partent avec le fond ;
#   2. l'encre est ce qui est nettement plus sombre que le papier ; de couleur, quand ses canaux
#      s'ecartent de plus de `ENCRE_CHROMA_MIN` ;
#   3. le blanc se pose au niveau de l'encre de couleur, le noir a celui de l'encre noire. Ce
#      niveau de couleur est un quantile de l'encre de couleur (`ENCRE_REGLAGES`) : chaque
#      reglage donne son image, donc une lecture qui ne recopie pas l'autre. Le plus bas separe
#      le mieux une rangee ; les plus hauts gardent les traits fins d'une valeur decoupee seule ;
#   4. le bord d'un trait de couleur reste gris pale, et ce fantome de l'intitule se lit. Un
#      trait n'est donc garde que s'il CONTIENT de l'encre franchement noire (`ENCRE_COEUR`) ;
#      tout ce qui lui est relie jusqu'a `ENCRE_BORD` reste, pour ne pas amaigrir le chiffre.
#
# Sans formulaire de couleur (une photocopie, un scan en gris) ou sans encre noire, rien ne se
# separe : None, et l'appelant le DIT (`encre_noire` absent de la lecture).
ENCRE_SOMBRE = float(os.environ.get("OCR_ENCRE_SOMBRE", "0.75"))  # part du papier (245)
ENCRE_CHROMA_MIN = int(os.environ.get("OCR_ENCRE_CHROMA_MIN", "60"))  # max - min des canaux
ENCRE_PART_MIN = float(os.environ.get("OCR_ENCRE_PART_MIN", "0.002"))  # de couleur, dans la decoupe
ENCRE_ECART_MIN = int(os.environ.get("OCR_ENCRE_ECART_MIN", "30"))  # du noir a la couleur
ENCRE_REGLAGES = tuple(int(q) for q in os.environ.get("OCR_ENCRE_REGLAGES", "25,50,75").split(","))
ENCRE_COEUR = float(os.environ.get("OCR_ENCRE_COEUR", "0.25"))  # 0 noir, 1 blanc
ENCRE_BORD = float(os.environ.get("OCR_ENCRE_BORD", "0.85"))
ENCRE_COEUR_PIXELS = int(os.environ.get("OCR_ENCRE_COEUR_PIXELS", "4"))


def _encre_noire(decoupe: numpy.ndarray, echelle: float = 1.0, reglage: int = 1):
    """La decoupe reduite a son encre NOIRE sur fond blanc, ou None quand aucun formulaire de
    couleur ne s'y separe. `echelle` : celle de la decoupe par rapport a la page de `/lire` ;
    `reglage` : le rang, depuis 1, dans `ENCRE_REGLAGES`."""
    if decoupe.size == 0 or decoupe.ndim != 3:
        return None
    propre = _eclaircir_a_l_echelle(decoupe, echelle)
    clair, fonce = propre.max(axis=2), propre.min(axis=2)
    sombre = cv2.cvtColor(propre, cv2.COLOR_BGR2GRAY) < ENCRE_SOMBRE * 245
    couleur = sombre & (clair - fonce > ENCRE_CHROMA_MIN)
    noire = sombre & ~couleur
    if float(couleur.mean()) < ENCRE_PART_MIN or not noire.any():
        return None
    niveau_couleur = float(numpy.percentile(clair[couleur], ENCRE_REGLAGES[reglage - 1]))
    niveau_noir = float(numpy.percentile(clair[noire], 10))
    if niveau_couleur - niveau_noir < ENCRE_ECART_MIN:
        return None
    blanc = niveau_noir + 0.9 * (niveau_couleur - niveau_noir)
    gris = numpy.clip((clair.astype(numpy.float32) - niveau_noir) / (blanc - niveau_noir), 0, 1)
    nombre, traits = cv2.connectedComponents((gris < ENCRE_BORD).astype(numpy.uint8), connectivity=8)
    garde = numpy.bincount(traits[gris < ENCRE_COEUR], minlength=nombre) >= ENCRE_COEUR_PIXELS
    garde[0] = False  # le fond
    gris = numpy.where(garde[traits], gris * 255, 255).astype(numpy.uint8)
    return numpy.ascontiguousarray(numpy.repeat(gris[:, :, None], 3, axis=2))
