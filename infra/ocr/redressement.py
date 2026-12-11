"""
La page que l'OCR lit : l'image bornee, la page trouvee dans la photo, redressee, remise
d'aplomb et eclaircie, et la meme geometrie portee a une autre resolution pour la relecture.

Sorti de `service.py` le 11 decembre 2026 (lot 1 de la lecture, « plomberie HD ») : ce module
ne charge aucun modele. Il ne depend que d'OpenCV, de numpy et de Pillow, et son contrat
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

import cv2
import numpy
from PIL import Image, ImageOps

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


def _image(octets: bytes, cote: int | None = None):
    """L'image en tableau BVR (Paddle attend du BVR), bornee a `cote` (`_borne`).

    L'orientation que le telephone a notee dans la photo est appliquee : sans elle, une
    photo prise en portrait par un appareil qui enregistre en paysage arrive couchee, et
    chaque ligne se lit de travers. L'image passe EN MEMOIRE, jamais par un fichier : un
    chemin fixe, deux requetes simultanees l'ecraseraient l'une l'autre.

    Le tableau est rendu CONTIGU. Le retournement RVB → BVR n'est qu'une vue (pas negatif) :
    OpenCV la recopiait, image entiere, a CHAQUE decoupe de ligne. Mesure du 4 novembre
    2026, MyTek, 140 lignes, deux processeurs : decoupe 1,2 s → 0,02 s, detection 1,3 s →
    0,9 s ; decoupes et polygones identiques au pixel."""
    borne = _borne(cote)
    image = ImageOps.exif_transpose(Image.open(io.BytesIO(octets))).convert("RGB")
    if max(image.size) > borne:
        f = borne / max(image.size)
        image = image.resize((max(1, round(image.width * f)), max(1, round(image.height * f))), Image.LANCZOS)
    return numpy.ascontiguousarray(numpy.asarray(image)[:, :, ::-1]), image.width, image.height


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


def _fenetres_en_grand(octets: bytes, boites: list, cote_lue, cote, marge: float) -> tuple:
    """Les decoupes de chaque boite (normalisee dans la page de `/lire`), lues a la borne
    `cote`, et la borne appliquee. Une boite qui ne recouvre rien rend une decoupe vide."""
    ref, _, _ = _image(octets, cote_lue)
    t, (w_p, h_p), eclaircie = _transformation(ref)
    hd, _, _ = _image(octets, cote)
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
    for x0, y0, x1, y1 in boites:
        m = marge * (y1 - y0) * H
        bx0, by0 = int(max(0, x0 * W - m)), int(max(0, y0 * H - m))
        bx1, by1 = int(min(W, x1 * W + m)), int(min(H, y1 * H + m))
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
    return decoupes, _borne(cote)


def _vers_la_photo(t, page_shape, photo_shape):
    """L'homographie (3x3, ligne par ligne) qui porte un point de la page lue, en coordonnees
    normalisees (0 a 1), dans l'image recue, normalisee de meme : l'ecran surligne la valeur
    citee sur l'image qu'il montre, pas sur la page redressee que l'OCR a lue. None quand
    l'image a ete lue telle quelle."""
    if t is None:
        return None
    ph, pw = page_shape[:2]
    h, w = photo_shape[:2]
    depuis_la_page = numpy.float64([[pw, 0, 0], [0, ph, 0], [0, 0, 1]])
    vers_la_vue = numpy.float64([[1.0 / w, 0, 0], [0, 1.0 / h, 0], [0, 0, 1]])
    n = vers_la_vue @ numpy.linalg.inv(t) @ depuis_la_page
    return [float(v) for v in (n / n[2, 2]).ravel()]
