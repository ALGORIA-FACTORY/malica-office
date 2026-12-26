"""
Le lecteur OCR : PP-OCRv5 derrière une porte HTTP, sur le réseau interne.

========================================= ONNX D'ABORD, PADDLE LA NUIT (1er nov. 2026)

Décision du dirigeant, sur mesure. Banc du 1er novembre 2026 : 150 pièces
fictives (152 pages, jeux « 100 » et « 50 »), même redimension que ce service,
jetons passés par le code de production (`lireAvecPaddle`, `recollerLesMilliers`)
puis par le moteur Sudoku natif ; poste à 2 cœurs Xeon 2,1 GHz :

    moteur (mêmes poids)        centre prouvé  lignes prouvées  médiane  p95    pointe
    paddle (Paddle 3.3.1)            111             91          11,1 s  15,7 s  1,45 Gio
    onnx (onnxruntime 1.31.1)        111             91           3,1 s   4,6 s  0,87 Gio

Mêmes textes sur 149 pages sur 152 (3 lignes diffèrent), mêmes preuves, une
seule « fausse » au sens du banc, la même pour les deux : 100/D-08, imprimée à
deux décimales, dont le Sudoku prouve les montants IMPRIMÉS (3,28 pour
3,276). Le multilingue de RapidOCR, essayé aussi, prouve moins (110 / 81).
D'où `OCR_MOTEUR=onnx` par défaut ; `paddle` reste pour la relecture de nuit.
Chiffres complets et réserves de l'OCR : MEMOIRE-DU-PROJET.md.

================================================================== POURQUOI

13 octobre 2026. Sur une facture réelle, « 4 135,183 » imprimé en blanc sur
bande noire est reconnu « + 135,183 » : le 4 devient un +. Le total recollé
ne se lit plus, la pièce finit « anomalie à signaler », et aucune écriture ne
se propose.

Mesuré le même jour sur les treize pièces du staging : PaddleOCR trouve 20
montants que la chaîne actuelle rate, et en rate 4 qu'elle trouve — dont deux
vraies pertes. Cinq contre un. Assez pour en faire un RENFORT, jamais un
remplacement (voir MEMOIRE-DU-PROJET.md).

=========================================================== CE QU'IL NE FAIT PAS

Il ne comprend rien. Il rend du texte et des positions ; décider lequel de ces
nombres est le total reste le travail de la désignation, et R2 ne bouge pas :
le modèle qui désigne ne voit toujours pas la pièce.

Il ne décide pas non plus quand on l'appelle. C'est l'API qui le fait
(`apps/api/src/malica/lecture/vision.ts`, `relever`) : pour une photo, et pour
un PDF dont la couche de texte ne se croit pas, il passe AVANT le modèle de
vision ; un PDF qui porte son texte ne lui arrive jamais.

=================================================== LE CONTRAT, EN UNE PHRASE

POST /lire, une image en corps brut, et il rend des lignes avec leur boîte
en coordonnées NORMALISÉES — de 0 à 1 dans la page, en deux temps (une ligne
JSON chacun) : le tableau d'abord, la page entière ensuite. C'est ce que le plan de
jetons attend ; convertir des pixels côté Node demanderait de lui faire
connaître la taille de l'image, qu'il n'a pas.
"""

import base64
import io
import json
import os
import queue
import re
import time
import unicodedata
from pathlib import Path

import numpy

os.environ.setdefault("PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK", "True")

import cv2  # noqa: E402
from fastapi import FastAPI, Request  # noqa: E402
from fastapi.responses import JSONResponse, StreamingResponse  # noqa: E402
from paddleocr import TextDetection, TextRecognition  # noqa: E402
from paddlex.inference.pipelines import load_pipeline_config  # noqa: E402
from paddlex.inference.pipelines.components import CropByPolys, SortQuadBoxes  # noqa: E402
from starlette.concurrency import run_in_threadpool  # noqa: E402

import poids  # noqa: E402
from redressement import (  # noqa: E402
    ENCRE_REGLAGES,
    ImageIllisible,
    _borne,
    _effacer_traits,
    _encre_noire,
    _fenetres_placees,
    _image_et_cadre,
    _page_d_aplomb,
    _tourner,
    _vers_la_photo,
)

# ============================================================= LE MOTEUR
#
# `onnx` (défaut) : les poids PP-OCRv5 convertis en ONNX, exécutés par
# onnxruntime À TRAVERS les modules de PaddleOCR (`engine="onnxruntime"`) —
# même découpe, même post-traitement, mêmes poids vérifiés : seul le moteur de
# calcul change. C'est le PREMIER lecteur depuis le 1er novembre 2026.
#
# `paddle` : Paddle Inference, le lecteur d'avant, gardé pour la relecture
# lourde de nuit. Même contrat, mêmes poids.
#
# Un autre mot est refusé au démarrage : un moteur inconnu ne se rabat sur
# rien en silence.
MOTEUR = os.environ.get("OCR_MOTEUR", "onnx")
if MOTEUR not in poids.MANIFESTE["moteurs"]:
    raise SystemExit(f"OCR_MOTEUR inconnu : {MOTEUR}")
POIDS = Path(os.environ.get("OCR_POIDS", "/app/poids"))

# Un seul réglage de fils pour les deux moteurs : celui que le compose pose
# déjà (`OCR_FILS` → `OMP_NUM_THREADS`). Deux sur la CX23 (mesuré, plus bas).
FILS = int(os.environ.get("OMP_NUM_THREADS", "2"))

# Les modèles MOBILE, pas « server » : mesurés à 1,8 Go de pointe, quand les
# modèles medium font tomber le conteneur sur la machine de recette, partagée
# avec une base de données.
#
# Ce commentaire annonçait « une machine à 8 Go ». Mesuré le 18 octobre 2026
# sur la recette : elle en annonce 3,7 Gio, le conteneur OCR est borné à 2 Gio
# et reposait à 232 Mio. La marge existe, mais elle est bien plus mince que ce
# chiffre ne le laissait croire — et un commentaire qui double la mémoire
# disponible est celui au vu duquel on choisirait les modèles « server ».
#
# Épinglés par leur nom, jamais « le dernier » — une mise à jour silencieuse
# changerait le relevé sans qu'une ligne de code bouge (R8).
DETECTION = os.environ.get("OCR_MODELE_DETECTION", "PP-OCRv5_mobile_det")
RECONNAISSANCE = os.environ.get("OCR_MODELE_RECONNAISSANCE", "latin_PP-OCRv5_mobile_rec")
# Le second alphabet, ligne par ligne (voir plus bas) : vide = coupé.
RECONNAISSANCE_ARABE = os.environ.get("OCR_MODELE_RECONNAISSANCE_ARABE", "")

# ============================================ CE QUI EST CHARGÉ, ET SON NOM
#
# Seuls les modèles de `poids.json` existent : leurs poids sont DANS l'image,
# vérifiés à la construction, et revérifiés ici AVANT d'être chargés. Un autre
# nom, ou un fichier altéré, arrête le service au démarrage — au lieu de
# télécharger on ne sait quoi, et de rendre des relevés refusés au journal
# faute de tarif.
#
# Le nom du relevé porte les modèles ET le moteur : deux moteurs, même sur les
# mêmes poids, ne rendent pas des relevés identiques à l'octet, et le journal
# doit pouvoir les compter séparément. Chaque nom possible est tarifé
# (migrations 20261014090000, 20261025100000, 20261115090000) ; l'accord est
# vérifié par `infra/ocr/tarif.test.mjs`.
_MODELES = [m for m in (DETECTION, RECONNAISSANCE, RECONNAISSANCE_ARABE) if m]
EMPREINTES = {m: poids.verifier(POIDS, MOTEUR, m) for m in _MODELES}
_SUFFIXE = poids.MANIFESTE["moteurs"][MOTEUR]["suffixe_du_releve"]
MODELE = "+".join(_MODELES) + _SUFFIXE
# Une page sans ligne relue en arabe n'a été lue que par le modèle latin : son
# relevé porte ce nom-là (tarifé lui aussi), pas celui d'un modèle qui n'a pas
# tourné.
MODELE_LATIN = "+".join((DETECTION, RECONNAISSANCE)) + _SUFFIXE

# L'appareil : « cpu ». Mesure du 24 octobre 2026 sur une RTX 5070 (Paddle
# 3.2.1 cu129) : 0,2 s par page au lieu de 9 s, au meme taux de champs
# trouves. MAIS l'image de ce depot installe paddlepaddle POUR PROCESSEUR :
# « gpu:0 » n'y demarre pas. Le reglage n'a de sens qu'avec une image
# construite sur paddlepaddle-gpu et un compose qui reserve la carte — ni
# l'une ni l'autre n'existent encore (dit dans MEMOIRE-DU-PROJET.md).
APPAREIL = os.environ.get("OCR_APPAREIL", "cpu")

# Le redressement de page reste COUPE, et c'est mesure le 24 octobre 2026
# (banc de 48 pieces fictives) : avec orientation et redressement actives,
# les factures arabes MANUSCRITES tombent de 77 % a 48 % de champs trouves
# (PP-OCRv6 medium), sans gain ailleurs, pour un temps triple. La photo est
# deja redressee par l'ecran de capture ; son orientation EXIF est appliquee.
# Une page couchee ou a l'envers se remet droite sans ces modeles, et seulement
# quand sa premiere lecture est mauvaise (`_remettre_droite`, plus bas).
#
# `enable_mkldnn=False` n'est pas un réglage de confort : avec l'accélérateur
# activé, paddle 3.3.1 échoue sur « ConvertPirAttribute2RuntimeAttribute not
# support ». Vérifié identique sur Linux et sur Windows, le 13 octobre 2026.
#
# `lang` n'est plus passé : PaddleOCR l'ignore dès que les modèles sont
# nommés (il le dit lui-même), et un réglage sans effet est un réglage qui
# ment (`OCR_LANGUE` est retiré de l'image).
_COMMUN = (
    {"device": APPAREIL, "enable_mkldnn": False, "cpu_threads": FILS}
    if MOTEUR == "paddle"
    else {
        "device": APPAREIL,
        "engine": "onnxruntime",
        # Sans l'arène mémoire d'onnxruntime : chaque page a sa taille, et
        # l'arène garde la plus grande. Mesuré le 1er novembre 2026 sur 20
        # pages : pointe 749 Mio au lieu de 1 099, même vitesse, mêmes textes.
        "engine_config": {
            "intra_op_num_threads": FILS,
            "inter_op_num_threads": 1,
            "enable_cpu_mem_arena": False,
        },
    }
)


def _dossier(modele: str) -> str:
    return str(POIDS / MOTEUR / modele)


# =========================================== LA LECTURE, GESTE PAR GESTE (4 novembre 2026)
#
# Le pipeline de PaddleOCR detecte, trie, decoupe et reconnait d'un seul tenant. Le service
# fait ces quatre gestes LUI-MEME, avec les MEMES modules et les MEMES reglages (lus dans la
# configuration du pipeline, `load_pipeline_config("OCR")`, jamais recopies ici) : la lecture
# est celle du pipeline, mais elle rend le tableau d'abord (`/lire`, deux temps, plus bas).
_REGLAGES = load_pipeline_config("OCR")["SubModules"]
_DETECTER_AVEC = {
    cle: _REGLAGES["TextDetection"][cle]
    for cle in ("limit_side_len", "limit_type", "max_side_limit", "thresh", "box_thresh", "unclip_ratio")
}
_SEUIL_DE_RECONNAISSANCE = float(_REGLAGES["TextRecognition"]["score_thresh"])
_trier = SortQuadBoxes()
_decouper = CropByPolys(det_box_type="quad")
# Le lot de reconnaissance, pour les deux alphabets : celui du pipeline, les lignes triees
# par largeur (un lot de meme gabarit se rembourre peu). Mesure du 4 novembre 2026, banc
# sans IA (412 pieces, 210 images) : une ligne a la fois ne gagne que 2,5 % de la mediane,
# et change le bruit de lecture de quelques champs (deux faux de plus).
#
# Mesure le meme jour, et consigne pour qu'on ne la refasse pas (MyTek, deux processeurs) :
# la reconnaissance est liee au calcul, pas au Python (3,7 s de 3,9 dans onnxruntime).
#   - deux sessions a un fil, lots identiques en parallele : 3,2 s contre 3,1 s ;
#   - poids quantifies en int8 (dynamique) : 5,9 s contre 3,5 s, et 36 lignes sur 140 lues
#     autrement (« Algorla Factory », « MontantW ») — sans instructions VNNI, l'int8 perd.
LOT = int(os.environ.get("OCR_LOT", _REGLAGES["TextRecognition"]["batch_size"]))

# ======================================================== LE SECOND ALPHABET
#
# Mesure du 24 octobre 2026 (banc de 48 pieces fictives, scan et photo) : le
# modele latin lit les montants a 100 %, y compris sur les factures arabes,
# mais ne lit JAMAIS un mot arabe (raison sociale : 0 % de ressemblance). Le
# modele arabe lit la raison sociale (100 % imprimee, 85 % manuscrite), et lit
# moins bien les chiffres. Aucun des deux ne suffit seul. Combines ligne par
# ligne : 90 % des champs trouves au lieu de 88 %, raison sociale arabe lue a
# 100 % (imprimee) et 88 % (manuscrite) — pour un temps double (1,1 s au lieu
# de 0,56 s par page a travers ce service sur carte graphique, redimension
# comprise ; 0,2 s pour le modele latin seul hors service).
#
# Quand `OCR_MODELE_RECONNAISSANCE_ARABE` est posee, chaque ligne detectee qui
# peut etre arabe (portes plus bas) est relue par le modele arabe, et la ligne garde la lecture qui contient de
# l'arabe ET dont la confiance tient : un chiffre reste latin, un mot arabe
# devient arabe. Une seule detection, deux reconnaissances : le cout est celui
# de la seconde reconnaissance, pas d'une seconde lecture.
# Les lignes de la sonde (voir `_relire_en_arabe`).
SONDE_ARABE = int(os.environ.get("OCR_SONDE_ARABE", "4"))

# ============================ SEULES LES LIGNES QUI PEUVENT ÊTRE ARABES SE RELISENT
#
# 3 novembre 2026, facture MyTek (française, 140 lignes) : relire CHAQUE ligne
# en arabe doublait le relevé (4,5 s au lieu de 2,2 s sur la carte graphique)
# pour un résultat identique à l'octet. Deux portes, mesurées :
#
#   - une ligne de chiffres n'est jamais rendue à l'arabe (`_garder_l_arabe`) :
#     la relire ne peut rien changer. Écartée, le relevé est identique ;
#   - le modèle latin, devant un mot arabe, rend du bruit à basse confiance.
#     Banc du 3 novembre 2026 (85 pages fictives — 30 arabes, 15 françaises,
#     40 difficiles — et MyTek ; 2 872 lignes) : les 67 lignes que l'arabe
#     remplace avaient toutes une confiance latine ≤ 0,923. Au seuil de 0,95,
#     4 % des lignes se relisent (12 sur 140 pour MyTek) et AUCUNE ligne arabe
#     n'est perdue ; à 0,90, une l'est.
#
# Le seuil est un réglage d'exploitation, pas une règle métier : 1,01 relit
# toutes les lignes qui ne sont pas des chiffres.
ARABE_SI_CONFIANCE_SOUS = float(os.environ.get("OCR_ARABE_SI_CONFIANCE_SOUS", "0.95"))


def _a_relire_en_arabe(latin: str, score_latin: float) -> bool:
    # Une ligne de chiffres se relit aussi quand le latin doute : depuis le
    # 4 novembre 2026, c'est souvent une ligne MIXTE (« الهاتف : 00 49 600 628 »)
    # dont l'etiquette arabe a ete perdue ; relue mot par mot, elle la retrouve,
    # et ses chiffres restent au latin (`_choisir`).
    return score_latin < ARABE_SI_CONFIANCE_SOUS


def _a_de_l_arabe(texte: str) -> bool:
    return any("\u0600" <= c <= "\u06ff" or "\ufb50" <= c <= "\ufeff" for c in texte)


def _ligne_de_chiffres(latin: str) -> bool:
    """Une ligne surtout faite de chiffres (montants, dates, numeros) : elle
    reste au modele latin, qui les lit mieux. Il y faut au moins un chiffre :
    devant des chiffres arabes orientaux (« ٥٢٢١٫٨٥٠ »), le modele latin ne rend
    que leurs separateurs (« , ») — banc sans IA du 4 novembre 2026, s044 —, et
    une ligne de ponctuation n'est pas une ligne de chiffres."""
    visibles = [c for c in latin if not c.isspace()]
    chiffres = sum(1 for c in visibles if c.isdigit() or c in ",./:-")
    return any(c.isdigit() for c in visibles) and chiffres / len(visibles) >= 0.6


def _garder_l_arabe(latin: str, arabe: str, score_latin: float, score_arabe: float) -> bool:
    """Une ligne de CHIFFRES reste au modele latin, qui les lit mieux ; une
    ligne de mots arabes passe au modele arabe, si sa confiance tient."""
    if not _a_de_l_arabe(arabe):
        return False
    if _ligne_de_chiffres(latin):
        return False
    # Une ligne MIXTE (« المجموع 4 135,183 ») ne bascule que si les deux
    # lectures portent les memes nombres : le modele latin lit mieux les
    # chiffres, et un montant ne se troque pas contre un libelle mieux lu.
    # Le latin qui n'a lu AUCUN chiffre n'a rien a troquer : les nombres de l'arabe
    # (chiffres orientaux) sont les seuls lus.
    if re.findall(r"\d+", latin) and re.findall(r"\d+", latin) != re.findall(r"\d+", arabe):
        return False
    return score_arabe >= score_latin * 0.8


def _redresser(tableau: numpy.ndarray, polygone) -> numpy.ndarray:
    """La ligne, redressee sur son polygone exact : la decoupe des RELECTURES (arabe, mot par
    mot). Ce n'est pas celle du pipeline (`_decouper`, le rectangle minimal du polygone
    arrondi) : mesure du 4 novembre 2026, banc sans IA, relire l'arabe sur la decoupe du
    pipeline change la lecture de lignes arabes et mixtes, et 14 champs justes se taisent
    (dates, matricules, numeros). Le modele arabe a ete mesure sur celle-ci."""
    pts = numpy.array(polygone, dtype=numpy.float32).reshape(-1, 2)
    if len(pts) != 4:
        # Un polygone a plus de quatre points : son rectangle minimal, coins
        # dans l'ordre haut-gauche, haut-droite, bas-droite, bas-gauche.
        boite = cv2.boxPoints(cv2.minAreaRect(pts))
        somme, diff = boite.sum(axis=1), numpy.diff(boite, axis=1).ravel()
        pts = numpy.float32([boite[somme.argmin()], boite[diff.argmin()],
                             boite[somme.argmax()], boite[diff.argmax()]])
    largeur = max(1, int(max(numpy.linalg.norm(pts[0] - pts[1]), numpy.linalg.norm(pts[2] - pts[3]))))
    hauteur = max(1, int(max(numpy.linalg.norm(pts[0] - pts[3]), numpy.linalg.norm(pts[1] - pts[2]))))
    cible = numpy.float32([[0, 0], [largeur, 0], [largeur, hauteur], [0, hauteur]])
    m = cv2.getPerspectiveTransform(pts, cible)
    ligne = cv2.warpPerspective(tableau, m, (largeur, hauteur), borderMode=cv2.BORDER_REPLICATE)
    # Comme le pipeline : une boite bien plus haute que large est une ligne
    # verticale, on la couche.
    return numpy.rot90(ligne) if hauteur / largeur >= 1.5 else ligne


# ============================== UNE LIGNE MIXTE SE LIT MOT PAR MOT, CHACUN DANS SON ÉCRITURE
#
# 4 novembre 2026, banc sans IA (412 pieces) : sur une facture arabe, la ligne
# « المعرف الجبائي : 1399012W/A/M/000 » rendait « 99012W///000: » par le modele
# latin (0,63) — l'arabe de l'etiquette le derange — et le modele arabe, lui, ne
# lit pas les lettres latines : « ALGORIA FACTORY SARL : الحريف » devenait
# « LORA OY Lالحريف ». Aucun des deux modeles ne lit une ligne mixte ; choisir
# l'un des deux pour la ligne entiere perd toujours une ecriture. Le matricule
# du dossier n'etait plus lu, et le sens de la piece ne se deduisait plus.
#
# Une ligne dont les deux lectures disent deux ecritures se coupe donc a ses
# blancs (le profil d'encre de la decoupe), et chaque morceau se lit par les
# deux modeles : il garde la lecture de SON ecriture. Les morceaux sortent comme
# des lignes, chacun avec sa boite : un matricule a gauche d'une etiquette arabe
# garde sa place sur la page.

# Un blanc qui separe deux mots : au moins cette fraction de la hauteur de ligne.
BLANC_ENTRE_MOTS = float(os.environ.get("OCR_BLANC_ENTRE_MOTS", "0.2"))


def _ligne_mixte(latin: str, arabe: str) -> bool:
    """Les deux lectures disent deux ecritures : l'arabe voit des lettres
    arabes, le latin des lettres ou des chiffres."""
    return _a_de_l_arabe(arabe) and re.search(r"[A-Za-z0-9]{2,}", latin) is not None


def _morceaux(decoupe: numpy.ndarray) -> list:
    """Les intervalles [x0, x1) d'encre d'une ligne redressee, coupes a ses blancs."""
    gris = cv2.cvtColor(decoupe, cv2.COLOR_BGR2GRAY) if decoupe.ndim == 3 else decoupe
    _, encre = cv2.threshold(gris, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    colonnes = (encre > 0).sum(axis=0)
    hauteur, largeur = encre.shape[:2]
    blanc_min = max(4, int(BLANC_ENTRE_MOTS * hauteur))
    morceaux, debut, vide = [], None, 0
    for x in range(largeur):
        if colonnes[x] > 0:
            if debut is None:
                debut = x
            vide = 0
        elif debut is not None:
            vide += 1
            if vide >= blanc_min:
                morceaux.append((debut, x - vide + 1))
                debut, vide = None, 0
    if debut is not None:
        morceaux.append((debut, largeur - vide))
    return [(a, b) for a, b in morceaux if b - a >= 2]


# Un caractere latin imprime tient environ une demi-hauteur de ligne. Une
# lecture qui, pour sa boite, en rend bien moins a laisse quelque chose de cote
# — l'etiquette arabe d'un matricule (« المعرف الجبائي : 1399012W/A/M/000 » lu
# « 9012W///000: ») : meme une ligne de chiffres se relit alors.
LARGEUR_PAR_CARACTERE_MAX = float(os.environ.get("OCR_LARGEUR_PAR_CARACTERE_MAX", "0.7"))


def _trop_court(texte: str, polygone) -> bool:
    xs = [float(p[0]) for p in polygone]
    ys = [float(p[1]) for p in polygone]
    hauteur = max(1.0, max(ys) - min(ys))
    return (max(xs) - min(xs)) / max(1, len(texte.strip())) > LARGEUR_PAR_CARACTERE_MAX * hauteur


def _choisir(latin: str, s_latin: float, arabe: str, s_arabe: float):
    """La lecture d'un morceau : l'arabe s'il en a et que sa confiance tient,
    sinon le latin."""
    if _a_de_l_arabe(arabe) and not _ligne_de_chiffres(latin) and s_arabe >= s_latin * 0.8:
        return arabe, s_arabe, True
    return latin, s_latin, False


def _predire_en_arabe(lecteur: "_Lecteur", images: list) -> list:
    """La relecture arabe de chaque image : (resultat, probabilites ou None). Les probabilites
    sont celles du decodeur (`_Caracteres`), dans l'ordre des images du lot."""
    car = lecteur.caracteres_arabes
    if car is not None:
        car.lues, car.manques, car.lettres, car.emis = [], [], [], []
    res = [r.json["res"] for r in lecteur.arabe.predict(images, batch_size=LOT)]
    out = []
    for n, r in enumerate(res):
        probabilites = None
        if car is not None and n < len(car.lues) and n < len(car.manques) and n < len(car.emis):
            probabilites = _ligne_arabe(r.get("rec_text", ""), car.emis[n], car.lues[n], car.manques[n])
        out.append((r, probabilites))
    return out


_LATIN_DANS_L_ARABE = re.compile(r"[a-zA-Z0-9 :*./%+-]")


def _retourner(paires: list) -> list:
    """Le retournement du decodeur arabe de PaddleOCR (`pred_reverse`), applique a des
    paires (caractere, valeur) : les suites de caracteres latins, chiffres et espaces gardent
    leur ordre, tout le reste se retourne. Le caractere reste lie a sa valeur."""
    groupes: list = []
    latin: list = []
    for c, v in paires:
        if _LATIN_DANS_L_ARABE.search(c):
            latin.append((c, v))
            continue
        if latin:
            groupes.append(latin)
            latin = []
        groupes.append([(c, v)])
    if latin:
        groupes.append(latin)
    return [p for g in reversed(groupes) for p in g]


def _ligne_arabe(texte: str, emis: str, lues: list, manques: list):
    """Les probabilites d'une ligne relue en arabe, dans l'ordre du texte rendu. Le decodeur
    retourne le texte (droite a gauche) apres l'avoir lu dans l'ordre de l'image : chaque
    probabilite suit son caractere dans le meme retournement. Si le texte retourne n'est pas
    EXACTEMENT celui que le decodeur rend, rien ne dit quel caractere est lequel : chacun
    recoit alors la probabilite du moins sur de la ligne, et le plus fort manque (un mot n'y
    est jamais plus sur qu'il ne l'est). Rien quand le decompte ne tient pas."""
    if not texte or len(manques) != len(lues):
        return None
    if len(lues) == len(emis):
        for ordre in (lambda x: x, _retourner):
            paires = ordre(list(zip(emis, zip(lues, manques))))
            if "".join(c for c, _ in paires) == texte:
                return [v[0] for _, v in paires], [v[1] for _, v in paires]
    if len(lues) != len(texte):
        return None
    return [min(lues)] * len(texte), [max(manques)] * len(texte)


def _relire_en_arabe(lecteur: "_Lecteur", tableau, polygones, textes, scores):
    """Relire en arabe les lignes qui peuvent l'être ; garder l'arabe la ou il
    en a. Une ligne mixte se coupe en morceaux, et chacun garde sa lecture.

    Rend les lignes sous la forme (texte, score, boite_ou_None) : `None` garde
    la boite du polygone de la ligne ; une boite (x0, y0, x1, y1) en pixels est
    celle d'un morceau. Rend aussi si le modèle arabe a servi.

    `polygones`, `textes` et `scores` sont alignes index par index : les lignes
    RECONNUES (`_reconnaitre`).
    """
    n = min(len(polygones), len(textes), len(scores))
    sortie = [[(textes[i], scores[i], None)] for i in range(len(textes))]
    if lecteur.arabe is None or n == 0:
        return sortie, False
    candidates = [
        i for i in range(n)
        if _a_relire_en_arabe(textes[i], float(scores[i])) or _trop_court(textes[i], polygones[i])
    ]
    if not candidates:
        return sortie, False
    decoupes = {i: _redresser(tableau, polygones[i]) for i in candidates}
    # LA SONDE : une page sans arabe ne paie pas la relecture. Les lignes les moins sures sont
    # relues d'abord ; si aucune ne garde l'arabe, aucune autre ne sera relue. Mesure du
    # 4 novembre 2026, facture MyTek (francaise) : 0,9 s de relecture arabe pour rien.
    sonde = sorted(candidates, key=lambda i: float(scores[i]))[:SONDE_ARABE]
    if len(candidates) > len(sonde):
        lus_sonde = [r for r, _ in _predire_en_arabe(lecteur, [decoupes[i] for i in sonde])]
        if not any(
            _a_de_l_arabe(r.get("rec_text", ""))
            and float(r.get("rec_score", 0.0)) >= float(scores[i]) * 0.8
            for i, r in zip(sonde, lus_sonde)
        ):
            return sortie, False
    ordre = sorted(candidates, key=lambda i: decoupes[i].shape[1] / max(1, decoupes[i].shape[0]))
    lus = _predire_en_arabe(lecteur, [decoupes[i] for i in ordre])
    mixtes = []
    for i, (r, probabilites) in zip(ordre, lus):
        texte_ar, score_ar = r.get("rec_text", ""), float(r.get("rec_score", 0.0))
        if _ligne_mixte(textes[i], texte_ar):
            mixtes.append(i)
        elif _garder_l_arabe(textes[i], texte_ar, float(scores[i]), score_ar):
            sortie[i] = [(texte_ar, score_ar, None, probabilites)]
    if mixtes:
        _lire_mot_par_mot(lecteur, polygones, decoupes, mixtes, sortie)
    return sortie, True


def _lire_en_latin(lecteur: "_Lecteur", images: list) -> tuple:
    """La lecture latine de chaque image, dans l'ordre, et les probabilites de ses
    caracteres (`_Caracteres`)."""
    lecteur.caracteres.lues = []
    lecteur.caracteres.manques = []
    lecteur.caracteres.lettres = []
    lus = [r.json["res"] for r in lecteur.latin.predict(images, batch_size=LOT)]
    lues, manques = lecteur.caracteres.lues, lecteur.caracteres.manques
    if len(lues) != len(lus) or len(manques) != len(lus):
        return lus, [None] * len(lus)
    return lus, list(zip(lues, manques))


def _lire_mot_par_mot(lecteur: "_Lecteur", polygones, decoupes, mixtes, sortie):
    """Chaque ligne mixte, coupee a ses blancs, lue morceau par morceau par les
    deux modeles. Une ligne qu'on ne sait pas couper (un seul morceau) garde sa
    lecture latine : on ne troque pas des lettres latines contre de l'arabe."""
    taches = []  # (ligne, x0, x1, image du morceau)
    for i in mixtes:
        d = decoupes[i]
        morceaux = _morceaux(d)
        if len(morceaux) < 2:
            continue
        for a, b in morceaux:
            taches.append((i, a, b, d[:, max(0, a - 2):min(d.shape[1], b + 2)]))
    if not taches:
        return
    images = [t[3] for t in taches]
    lat, probabilites = _lire_en_latin(lecteur, images)
    ara = [r.json["res"] for r in lecteur.arabe.predict(images, batch_size=LOT)]
    par_ligne: dict = {}
    for (i, a, b, img), rl, ra, pl in zip(taches, lat, ara, probabilites):
        texte, score, arabe = _choisir(
            rl.get("rec_text", ""), float(rl.get("rec_score", 0.0)),
            ra.get("rec_text", ""), float(ra.get("rec_score", 0.0)),
        )
        if texte.strip():
            # les probabilites des caracteres, quand le morceau garde sa lecture latine
            latine = not arabe and texte == rl.get("rec_text", "") and pl is not None and len(pl[0]) == len(texte)
            par_ligne.setdefault(i, []).append([a, b, texte, score, arabe, pl if latine else None])
    # Les morceaux voisins d'une meme ecriture se rejoignent et se relisent
    # ensemble : un RIB coupe a ses blancs (« 99 | 684 | 592007571 | 5690 ») se
    # relit d'un trait, dans son ordre a lui, et le modele voit le contexte.
    groupes = []  # (ligne, x0, x1, arabe)
    for i, morceaux in par_ligne.items():
        morceaux.sort(key=lambda m: m[0])
        courant = None
        for m in morceaux:
            if courant is not None and courant[3] == m[4]:
                courant[2] = m[1]
                courant[4].append(m)
            else:
                courant = [i, m[0], m[1], m[4], [m]]
                groupes.append(courant)
    a_relire = [g for g in groupes if len(g[4]) > 1]
    if a_relire:
        crops = [decoupes[g[0]][:, max(0, g[1] - 2):min(decoupes[g[0]].shape[1], g[2] + 2)] for g in a_relire]
        latins = [g for g, c in zip(a_relire, crops) if not g[3]]
        arabes = [g for g, c in zip(a_relire, crops) if g[3]]
        for latin, lot in ((True, latins), (False, arabes)):
            if not lot:
                continue
            images = [crops[a_relire.index(g)] for g in lot]
            if latin:
                lus, probabilites = _lire_en_latin(lecteur, images)
            else:
                lus = [r.json["res"] for r in lecteur.arabe.predict(images, batch_size=LOT)]
                probabilites = [None] * len(lus)
            for g, r, pl in zip(lot, lus, probabilites):
                texte = r.get("rec_text", "")
                if texte.strip():
                    pl = pl if pl is not None and len(pl[0]) == len(texte) else None
                    g[4] = [[g[1], g[2], texte, float(r.get("rec_score", 0.0)), g[3], pl]]
    for i in par_ligne:
        xs = [float(p[0]) for p in polygones[i]]
        ys = [float(p[1]) for p in polygones[i]]
        gauche, haut, bas = min(xs), min(ys), max(ys)
        echelle = (max(xs) - gauche) / max(1, decoupes[i].shape[1])
        siens = [g for g in groupes if g[0] == i]
        # L'ordre de lecture : les groupes de droite a gauche quand l'un est
        # arabe ; a l'interieur d'un groupe latin, de gauche a droite.
        if any(g[3] for g in siens):
            siens.sort(key=lambda g: -g[1])
        sortie[i] = [
            (t, s, (gauche + a * echelle, haut, gauche + b * echelle, bas), pl)
            for g in siens
            for a, b, t, s, _, pl in g[4]
        ]


# ============================================================== LES LECTEURS
#
# Un predicteur n'est pas sur a plusieurs fils : un LECTEUR (ses trois modeles) fait une
# lecture a la fois, HORS de la boucle d'evenements. Avant, `predict` tournait dans la
# boucle elle-meme : pendant une lecture de trente secondes, le controle de sante ne
# repondait plus et le conteneur passait « unhealthy » (audit du 24 octobre 2026).
#
# `OCR_LECTEURS` lecteurs lisent en meme temps, chacun sur `OMP_NUM_THREADS` fils : le
# produit est le nombre de coeurs que le service occupe. Mesure du 4 novembre 2026 : sur
# deux coeurs, la reconnaissance est liee au calcul (voir `LOT`) — un lecteur a deux fils ;
# une machine a quatre coeurs en porte deux, et l'API lit alors deux pages a la fois (elle
# lit `lecteurs` sur `/sante`). La memoire croit d'un jeu de modeles par lecteur.
def _lettre(caractere: str) -> str:
    """Un caractere sans casse ni accent ; un signe sans lettre reste lui-meme."""
    nu = "".join(c for c in unicodedata.normalize("NFD", caractere) if not unicodedata.combining(c))
    return nu.casefold() or caractere


class _Caracteres:
    """Le decodeur CTC de la reconnaissance latine, qui garde aussi la probabilite de CHAQUE
    caractere lu, decoupe apres decoupe, dans l'ordre ou elles sont reconnues (`lues` : le
    predicteur decode tous ses lots avant de rendre la premiere). Le score d'une ligne en est la moyenne : un mot
    sous une tache (« sans fil » lu « sans fi », le i a 0,50) s'y noie a 0,96 (banc sans IA
    du 4 novembre 2026, algoria-032). Le texte rendu est celui du decodeur, inchange."""

    def __init__(self, decodeur) -> None:
        self.decodeur = decodeur
        self.lues: list = []
        # Le MANQUE apres chaque caractere (`manques`) : la plus forte probabilite d'une autre
        # lettre dans les tranches ou le blanc l'a emporte, jusqu'au caractere suivant. Une
        # lettre perdue y laisse sa trace (« Claver » pour « Clavier » : le i a 0,20 dans le
        # blanc ; algoria-029). L'espace et les deux lettres voisines n'y comptent pas : elles
        # debordent toujours sur les tranches blanches.
        self.manques: list = []
        # La LETTRE, sans casse ni accent (`lettres`, 26 decembre 2026) : la probabilite du signe
        # lu, plus celle de ses autres ecritures (« P » 0,61 et « p » 0,37 : la meme lettre a
        # 0,98). Une case qui n'imprime que des capitales se juge sur elle.
        self.lettres: list = []
        caracteres = list(getattr(decodeur, "character", []))
        self._caracteres = caracteres
        self._espaces = {k for k, c in enumerate(caracteres) if c == " "}
        self.emis: list = []
        self._familles: dict = {}
        for k, c in enumerate(caracteres):
            self._familles.setdefault(_lettre(c), []).append(k)

    def __call__(self, pred, *args, **kwargs):
        probabilites = numpy.array(pred[0])
        indices = probabilites.argmax(axis=-1)
        maxima = probabilites.max(axis=-1)
        ignores = set(self.decodeur.get_ignored_tokens())
        for b in range(len(indices)):
            garde = numpy.ones(len(indices[b]), dtype=bool)
            garde[1:] = indices[b][1:] != indices[b][:-1]
            for k in ignores:
                garde &= indices[b] != k
            self.lues.append([round(float(p), 3) for p in maxima[b][garde]])
            # les caracteres emis, dans l'ordre de l'image (avant tout retournement du texte)
            self.emis.append(
                "".join(self._caracteres[int(k)] if int(k) < len(self._caracteres) else "" for k in indices[b][garde])
            )
            emis = numpy.nonzero(garde)[0]
            self.lettres.append([self._la_lettre(probabilites[b][t], int(indices[b][t])) for t in emis])
            manques = []
            for n, t in enumerate(emis):
                fin = emis[n + 1] if n + 1 < len(emis) else len(indices[b])
                voisins = {int(indices[b][t])} | ({int(indices[b][fin])} if fin < len(indices[b]) else set())
                exclus = list(ignores | self._espaces | voisins)
                pire = 0.0
                for u in range(t + 1, fin):
                    if int(indices[b][u]) not in ignores:
                        continue
                    autres = probabilites[b][u].copy()
                    autres[exclus] = 0.0
                    pire = max(pire, float(autres.max()))
                manques.append(round(pire, 3))
            self.manques.append(manques)
        return self.decodeur(pred, *args, **kwargs)

    def _la_lettre(self, tranche: numpy.ndarray, k: int) -> float:
        """La probabilite, dans une tranche, de toutes les ecritures du caractere `k`."""
        famille = self._familles.get(_lettre(self._caracteres[k]), [k]) if k < len(self._caracteres) else [k]
        return min(1.0, round(float(tranche[famille].sum()), 3))


class _Lecteur:
    """Les modeles d'une lecture : detection, reconnaissance latine, arabe s'il est pose."""

    def __init__(self) -> None:
        self.detection = TextDetection(model_name=DETECTION, model_dir=_dossier(DETECTION), **_COMMUN)
        self.latin = TextRecognition(model_name=RECONNAISSANCE, model_dir=_dossier(RECONNAISSANCE), **_COMMUN)
        predicteur = self.latin.paddlex_predictor
        self.caracteres = _Caracteres(predicteur.post_op)
        predicteur.post_op = self.caracteres
        self.arabe = (
            TextRecognition(model_name=RECONNAISSANCE_ARABE, model_dir=_dossier(RECONNAISSANCE_ARABE), **_COMMUN)
            if RECONNAISSANCE_ARABE
            else None
        )
        # Les probabilites des caracteres de la relecture arabe (`_Caracteres`), comme la
        # latine : sans elles, aucun mot arabe ne se lit avec assurance (`_ligne_arabe`).
        self.caracteres_arabes = None
        if self.arabe is not None:
            predicteur_arabe = self.arabe.paddlex_predictor
            self.caracteres_arabes = _Caracteres(predicteur_arabe.post_op)
            predicteur_arabe.post_op = self.caracteres_arabes


LECTEURS = int(os.environ.get("OCR_LECTEURS", "1"))
if LECTEURS < 1:
    raise SystemExit(f"OCR_LECTEURS doit valoir au moins 1 : {LECTEURS}")
_libres: queue.Queue = queue.Queue()
for _ in range(LECTEURS):
    _libres.put(_Lecteur())

# Et l'attente d'un lecteur libre est BORNEE (revue du 24 octobre 2026). L'API
# renonce a 120 s ; une requete qui attendrait plus longtemps serait lue pour
# rien, et pousserait les suivantes en delai. Au-dela, « occupe » : l'API bascule
# tout de suite sur le modele de vision. Une lecture deja commencee, elle, ne
# s'interrompt pas — Paddle ne sait pas annuler — d'ou une borne bien sous
# le delai de l'API.
ATTENTE_MAX_S = float(os.environ.get("OCR_ATTENTE_MAX_S", "45"))

app = FastAPI()


# `async` : le controle de sante ne doit pas passer par le pool de fils que
# les lectures en attente occupent.
@app.get("/sante")
async def sante() -> dict:
    return {
        "ok": True,
        "moteur": MOTEUR,
        "modele": MODELE,
        "detection": DETECTION,
        "reconnaissance": RECONNAISSANCE,
        "reconnaissance_arabe": RECONNAISSANCE_ARABE or None,
        # Les lectures que le service mene en meme temps : l'API y borne ses pages.
        "lecteurs": LECTEURS,
        "appareil": APPAREIL,
        # Les empreintes vérifiées au démarrage : ce qui tourne se compare à
        # `poids.json` sans entrer dans le conteneur.
        "empreintes": EMPREINTES,
    }


# LE CORPS D'UNE REQUETE EST BORNE (25 decembre 2026) : quarante mebioctets, la plus grosse piece
# que l'API accepte (`TAILLE_MAX_PIECE`, `stockage.ts` ; `bornes.test.mjs` tient l'accord). Au-dela,
# 413 sans garder un octet de plus en memoire. `/relire` recoit la meme image en base64 (quatre
# caracteres pour trois octets), et ses boites.
OCTETS_MAX = int(os.environ.get("OCR_OCTETS_MAX", str(40 * 1024 * 1024)))
OCTETS_MAX_RELIRE = OCTETS_MAX * 4 // 3 + 1024 * 1024


async def _corps(requete: Request, maximum: int):
    """Le corps de la requete, ou None au-dela de `maximum` octets : compte a mesure qu'il
    arrive, une taille annoncee ne se croit pas."""
    morceaux, recus = [], 0
    async for morceau in requete.stream():
        recus += len(morceau)
        if recus > maximum:
            return None
        morceaux.append(morceau)
    return b"".join(morceaux)


def _cote_de_la_requete(valeur):
    """La borne demandee (`?cote=N`, ou la cle `cote` de `/relire`) : un entier positif, ou
    rien. Autre chose est refuse (`_borne`) : on ne devine pas."""
    if valeur is None:
        return None
    if isinstance(valeur, str):
        if not valeur.isdigit():
            raise ValueError(f"cote invalide : {valeur!r}")
        valeur = int(valeur)
    _borne(valeur)
    return valeur


@app.post("/lire")
async def lire(requete: Request):
    """Une image en corps brut ; ses lignes et leurs boîtes normalisées, en DEUX temps — une
    ligne JSON par temps (`_vagues`) : le tableau d'abord, la page entière ensuite. Le second
    temps est la lecture complète. Une image qui ne s'ouvre pas rend 415 : l'API la dit
    illisible sans ouvrir son coupe-circuit (audit OCR du 8 decembre 2026, E-03). Elle est
    decodee ENTIERE avant que le statut ne parte (25 decembre 2026) : un JPEG tronque, ou une
    image de trop de pixels, est la faute de la piece, jamais une panne du service.

    `?cote=N` (11 decembre 2026) : la borne de lecture, en pixels sur le grand cote, que la
    base de l'API arrete (`lecture.cote_de_lecture`, ou celle de la grille). Sans elle,
    `OCR_COTE_MAX`. Le second temps dit la borne appliquee (`cote`) : l'API la garde pour la
    relecture. Une borne qui n'est pas un entier positif rend 422."""
    try:
        cote = _cote_de_la_requete(requete.query_params.get("cote"))
    except ValueError:
        return JSONResponse({"cote_invalide": True}, status_code=422)
    # `?cadrer=1` (19 decembre 2026) : la feuille cadree avant la borne (`_image_et_cadre`).
    cadrer = requete.query_params.get("cadrer") == "1"
    octets = await _corps(requete, OCTETS_MAX)
    if octets is None:
        return JSONResponse({"trop_volumineuse": True}, status_code=413)
    debut = time.time()
    try:
        photo, cadre = await run_in_threadpool(_image_et_cadre, octets, cote, cadrer)
    except ImageIllisible:
        return JSONResponse({"illisible": True}, status_code=415)
    return StreamingResponse(_en_flux(photo, cadre, cote, time.time() - debut), media_type="application/x-ndjson")


# LA RELECTURE D'UNE CELLULE, SEULE (4 novembre 2026). Lue dans sa ligne, une cellule
# partage la decoupe de ses voisines : « 73.950 » lu « 71.950 », « 1 » lu « T ». Lue seule,
# dans sa boite elargie d'une marge, elle se lit juste : mesure sur algoria-028, les deux
# cellules relues justes (0,94 et 0,99). L'API ne relit que les cellules que l'arithmetique
# de la piece contredit ; la preuve, elle, reste l'arithmetique.
RELECTURE_MARGE = float(os.environ.get("OCR_RELECTURE_MARGE", "0.15"))  # en hauteurs de cellule


def _lectures_des_decoupes(lecteur: "_Lecteur", decoupes: list, arabe: bool) -> list:
    """La lecture de chaque decoupe, dans l'ordre : `{texte, confiance}`, et les probabilites
    de ses caracteres (`caracteres`, `manques`, `lettres`) quand elles comptent un nombre par
    caractere.
    `arabe` (et le modele pose) : chaque decoupe est relue aussi en arabe, et la lecture gardee
    est choisie aux memes portes que `/lire` (`_choisir`)."""
    valides = [i for i, d in enumerate(decoupes) if d.size > 0]
    lus: list = [("", 0.0, None)] * len(decoupes)
    for i, l in zip(valides, _reconnaitre(lecteur, [decoupes[i] for i in valides])):
        lus[i] = l
    if arabe and valides:
        relues = _predire_en_arabe(lecteur, [decoupes[i] for i in valides])
        for i, (r, probabilites) in zip(valides, relues):
            latin, s_latin, p_latin = lus[i]
            texte_ar, s_ar = r.get("rec_text", ""), float(r.get("rec_score", 0.0))
            texte, score, garde_l_arabe = _choisir(latin, s_latin, texte_ar, s_ar)
            if garde_l_arabe:
                lus[i] = (texte, score, probabilites if probabilites and len(probabilites[0]) == len(texte) else None)
    return [
        {
            "texte": t,
            "confiance": c,
            **({"caracteres": p[0], "manques": p[1]} if p is not None and len(p[0]) == len(t) else {}),
            # une lecture gardee en arabe n'en porte pas
            **({"lettres": p[2]} if p is not None and len(p) > 2 and len(p[2]) == len(t) else {}),
        }
        for t, c, p in lus
    ]


def _relire(lecteur: "_Lecteur", octets: bytes, boites: list, cote_lue=None, cote=None, arabe=False,
            cadrer=False, detecter=False, effacer_traits=False, quart=0, encre_noire=0) -> dict:
    """Les cellules relues seules. Sans `cote_lue` ni `cote` (un ancien client) : la page de
    `/lire` a `OCR_COTE_MAX`, redressee en entier, comme avant le 11 decembre 2026. Avec : la
    geometrie de `/lire` (`cote_lue`) portee a la borne `cote`, fenetre par fenetre
    (`_fenetres_placees`).

    19 decembre 2026 : `cadrer` refait le cadre de `/lire?cadrer=1` ; `effacer_traits` efface
    les filets du tableau dans chaque decoupe (`_effacer_traits`) ; `detecter` cherche les
    lignes DANS chaque decoupe avant de les reconnaitre (`_lignes_de_la_decoupe`) : deux lignes
    fondues en une boite par `/lire` (le matricule par-dessus son intitule) se separent.

    25 decembre 2026 : `quart` refait les quarts de tour que `/lire` a dits (`_tourner`).

    26 decembre 2026 : `encre_noire` (le rang d'un reglage, 0 sans) ne garde de chaque decoupe
    que l'encre noire, le formulaire de couleur efface (`_encre_noire`) ; une lecture faite ainsi porte `encre_noire: true`, une
    decoupe ou rien ne se separe est lue comme sans la demande."""
    if cote_lue is None and cote is None:
        tableau, _ = _image_et_cadre(octets, quart=quart)
        # la meme page que la lecture, redressee et d'aplomb : les boites, venues de la lecture,
        # y sont deja
        tableau, _ = _page_d_aplomb(tableau)
        hauteur, largeur = tableau.shape[:2]
        decoupes = []
        places = []
        for x0, y0, x1, y1 in boites:
            h = (y1 - y0) * hauteur
            marge = RELECTURE_MARGE * h
            bx0, by0 = int(max(0, x0 * largeur - marge)), int(max(0, y0 * hauteur - marge))
            decoupes.append(tableau[
                by0:int(min(hauteur, y1 * hauteur + marge)),
                bx0:int(min(largeur, x1 * largeur + marge)),
            ])
            places.append((bx0, by0, largeur, hauteur))
        borne = None
    else:
        decoupes, borne, places = _fenetres_placees(
            octets, boites, cote_lue, cote, RELECTURE_MARGE, cadrer, quart)
    separees = [False] * len(decoupes)
    if encre_noire:
        echelle = (borne or _borne(cote)) / _borne(cote_lue)
        noires = [_encre_noire(d, echelle, encre_noire) for d in decoupes]
        separees = [n is not None for n in noires]
        decoupes = [d if n is None else n for d, n in zip(decoupes, noires)]
    if effacer_traits:
        # l'encre noire seule n'a plus les filets du formulaire
        decoupes = [d if separee else _effacer_traits(d) for d, separee in zip(decoupes, separees)]
    relue_en_arabe = bool(arabe) and lecteur.arabe is not None
    if detecter:
        lectures = [_lignes_de_la_decoupe(lecteur, d, place, relue_en_arabe) for d, place in zip(decoupes, places)]
    else:
        lectures = _lectures_des_decoupes(lecteur, decoupes, relue_en_arabe)
    return {
        "lectures": [{**l, "encre_noire": True} if separee else l for l, separee in zip(lectures, separees)],
        **({"cote": borne} if borne is not None else {}),
        **({"arabe": relue_en_arabe} if arabe else {}),
    }


# La decoupe entouree de papier avant la detection : un texte colle au bord de la decoupe
# se detecte mal (le detecteur attend du blanc autour d'une ligne). En hauteurs de decoupe.
DETECTION_BORD = float(os.environ.get("OCR_DETECTION_BORD", "0.5"))


def _lignes_de_la_decoupe(lecteur: "_Lecteur", decoupe: numpy.ndarray, place: tuple, arabe: bool) -> dict:
    """Les lignes d'une decoupe, detectees puis reconnues : `{texte, confiance, lignes}`. Chaque
    ligne porte sa boite NORMALISEE DANS LA PAGE de `/lire` (`place` : le coin de la decoupe et
    la taille de la page en grand). `texte` les joint de haut en bas, `confiance` est la plus
    faible : un client d'avant lit une lecture comme avant."""
    if decoupe.size == 0:
        return {"texte": "", "confiance": 0.0, "lignes": []}
    bord = max(8, int(round(DETECTION_BORD * decoupe.shape[0])))
    papier = [int(v) for v in numpy.median(decoupe.reshape(-1, decoupe.shape[-1]), axis=0)] \
        if decoupe.ndim == 3 else int(numpy.median(decoupe))
    entouree = cv2.copyMakeBorder(decoupe, bord, bord, bord, bord, cv2.BORDER_CONSTANT, value=papier)
    detectes = lecteur.detection.predict(entouree, **_DETECTER_AVEC)[0].json["res"]["dt_polys"]
    polygones = list(_trier(detectes)) if len(detectes) else []
    morceaux = list(_decouper(entouree, polygones)) if polygones else []
    gardes = [i for i, d in enumerate(morceaux) if d.size > 0]
    polygones = [polygones[i] for i in gardes]
    lues = _lectures_des_decoupes(lecteur, [morceaux[i] for i in gardes], arabe)
    x0, y0, W, H = place
    lignes = []
    for p, lu in zip(polygones, lues):
        if not lu["texte"].strip():
            continue
        xs = [float(q[0]) - bord + x0 for q in p]
        ys = [float(q[1]) - bord + y0 for q in p]
        lignes.append({
            **lu,
            "boite": [max(0.0, min(xs) / W), max(0.0, min(ys) / H), min(1.0, max(xs) / W), min(1.0, max(ys) / H)],
        })
    lignes.sort(key=lambda l: (l["boite"][1], l["boite"][0]))
    return {
        "texte": " ".join(l["texte"] for l in lignes),
        "confiance": min((l["confiance"] for l in lignes), default=0.0),
        "lignes": lignes,
    }


@app.post("/relire")
async def relire(requete: Request):
    """`{"image": base64, "boites": [[x0, y0, x1, y1], ...]}` (boites normalisees dans la page
    de `/lire`) : la lecture de chaque boite, seule, dans l'ordre
    (`{"lectures": [{texte, confiance, caracteres?, manques?, lettres?}]}`). Un lecteur occupe le dit
    (`{"occupe": true}`).

    11 decembre 2026, cles facultatives : `cote_lue` (la borne que `/lire` a rendue), `cote`
    (la borne de la relecture, `lecture.cote_de_relecture`), `arabe` (relire aussi avec le
    modele arabe ; sans lui, la reponse dit `"arabe": false`). Avec une borne, la reponse dit
    celle appliquee (`cote`).

    19 decembre 2026, cles facultatives : `cadrer` (la page a ete lue `?cadrer=1`),
    `effacer_traits` (les filets du tableau effaces), `detecter` (les lignes cherchees dans
    chaque boite ; chaque lecture porte alors `lignes`, chacune avec sa boite dans la page).

    25 decembre 2026, cle facultative : `quart` (les quarts de tour que `/lire` a dits, 1 a 3 ;
    autre chose qu'un entier de 0 a 3 rend 422). Une image illisible rend 415, comme `/lire`.

    26 decembre 2026, cle facultative : `encre_noire` (le formulaire de couleur efface, voir
    `_relire` ; le rang d'un reglage de `ENCRE_REGLAGES`, tout autre chose rend 422)."""
    brut = await _corps(requete, OCTETS_MAX_RELIRE)
    if brut is None:
        return JSONResponse({"trop_volumineuse": True}, status_code=413)
    corps = json.loads(brut)
    del brut
    quart = corps.get("quart", 0)
    if isinstance(quart, bool) or quart not in (0, 1, 2, 3):
        return JSONResponse({"quart_invalide": True}, status_code=422)
    encre_noire = corps.get("encre_noire", 0)
    if type(encre_noire) is not int or not 0 <= encre_noire <= len(ENCRE_REGLAGES):
        return JSONResponse({"encre_noire_invalide": True}, status_code=422)
    try:
        cote_lue = _cote_de_la_requete(corps.get("cote_lue"))
        cote = _cote_de_la_requete(corps.get("cote"))
    except ValueError:
        return JSONResponse({"cote_invalide": True}, status_code=422)
    try:
        lecteur = await run_in_threadpool(_libres.get, True, ATTENTE_MAX_S)
    except queue.Empty:
        return {"occupe": True}
    try:
        octets = base64.b64decode(corps["image"])
        return await run_in_threadpool(
            _relire, lecteur, octets, corps["boites"], cote_lue, cote, bool(corps.get("arabe", False)),
            corps.get("cadrer") is True, corps.get("detecter") is True, corps.get("effacer_traits") is True,
            int(quart), encre_noire,
        )
    except ImageIllisible:
        return JSONResponse({"illisible": True}, status_code=415)
    finally:
        _libres.put(lecteur)


async def _en_flux(photo: numpy.ndarray, cadre=None, cote=None, decodage: float = 0.0):
    """Les deux temps de `_vagues`, une ligne JSON chacun, hors de la boucle d'evenements.

    Le statut HTTP part avant le premier temps : un lecteur occupe le dit DANS le flux
    (`{"occupe": true}`), et l'API bascule sur l'autre lecteur. Le verrou n'est rendu qu'une fois le fil de calcul revenu — une
    attente sur un fil ne s'annule pas avant lui (anyio) : deux lectures ne se recouvrent
    jamais sur un lecteur, meme si le client part en cours de route."""
    try:
        lecteur = await run_in_threadpool(_libres.get, True, ATTENTE_MAX_S)
    except queue.Empty:
        yield json.dumps({"occupe": True}) + "\n"
        return
    try:
        vagues = _vagues(lecteur, photo, cadre, cote, decodage)
        while (temps := await run_in_threadpool(next, vagues, None)) is not None:
            yield json.dumps(temps, ensure_ascii=False) + "\n"
    finally:
        _libres.put(lecteur)


# ================================================ LA LECTURE PAR VAGUES (4 novembre 2026)
#
# La detection (la geometrie : les boites des lignes) coute 0,3 a 0,5 s par page ; la
# RECONNAISSANCE fait le temps. Le tableau est ce que la preuve lit d'abord : les rangees de
# `VAGUE_RANG_DE_TABLEAU` boites ou plus, du premier au dernier rang, et hors tableau les
# boites COURTES (etiquettes, montants, identifiants). Elles sont reconnues en premier, et
# rendues aussitot (premier temps) : l'API prouve les totaux et les articles pendant que le
# reste de la page se lit. Le second temps rend TOUTES les lignes, relues en arabe la ou il
# le faut : c'est la lecture complete, a l'octet pres, dans l'ordre du pipeline. Aucune ligne
# n'est jamais sautee — mesure du 4 novembre 2026 : sauter le reste quand les totaux se
# prouvent perdait 243 champs justes (matricules, montant en lettres, mode de reglement).
#
VAGUE_RANG_DE_TABLEAU = int(os.environ.get("OCR_VAGUE_RANG_DE_TABLEAU", "4"))
VAGUE_LARGEUR_COURTE = float(os.environ.get("OCR_VAGUE_LARGEUR_COURTE", "0.35"))



def _boite(polygone, largeur: int, hauteur: int) -> list:
    """La boite alignee sur les axes qui englobe le polygone, normalisee de 0 a 1 : c'est ce
    dont la designation a besoin pour raisonner en lignes et en colonnes."""
    xs = [float(p[0]) for p in polygone]
    ys = [float(p[1]) for p in polygone]
    return [
        max(0.0, min(1.0, v))
        for v in (min(xs) / largeur, min(ys) / hauteur, max(xs) / largeur, max(ys) / hauteur)
    ]


# LE CACHET, sans modele : une empreinte d'encre de COULEUR (bleue, violette, rouge),
# compacte (ni trait, ni ligne de texte) et creuse (un anneau, un cadre : peu d'encre pour
# sa boite). Mesure du 4 novembre 2026 sur les 161 pieces du jeu d'ALGORIA (rendus du
# depot, 80 points par pouce) : 41 cachets trouves sur 81, AUCUN sur les 80 pieces sans
# cachet. Une photocopie (le cachet devenu gris) n'est pas vue : rien n'est rendu plutot
# qu'un faux.
CACHET_SATURATION_MIN = int(os.environ.get("OCR_CACHET_SATURATION_MIN", "70"))
CACHET_TAILLE = (0.07, 0.40)  # le plus grand cote, en fraction de la largeur de la page
CACHET_ALLONGEMENT = (0.55, 1.8)  # largeur / hauteur
CACHET_REMPLISSAGE_MAX = 0.45  # encre / boite


def _cachets(tableau: numpy.ndarray) -> list:
    """Les cachets d'encre de couleur de la page, en boites normalisees de 0 a 1."""
    hauteur, largeur = tableau.shape[:2]
    hsv = cv2.cvtColor(tableau, cv2.COLOR_BGR2HSV)
    encre = ((hsv[:, :, 1] > CACHET_SATURATION_MIN) & (hsv[:, :, 2] > 40) & (hsv[:, :, 2] < 235)).astype(numpy.uint8) * 255
    noyau = max(3, int(largeur * 0.006))
    encre = cv2.morphologyEx(encre, cv2.MORPH_CLOSE, numpy.ones((noyau, noyau), numpy.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(encre, 8)
    marques = []
    for c in range(1, n):
        x, y, w, h, aire = (int(v) for v in stats[c])
        cote = max(w, h) / largeur
        if not CACHET_TAILLE[0] <= cote <= CACHET_TAILLE[1]:
            continue
        if not CACHET_ALLONGEMENT[0] <= w / max(h, 1) <= CACHET_ALLONGEMENT[1]:
            continue
        if aire / (w * h) > CACHET_REMPLISSAGE_MAX:
            continue
        marques.append({"type": "cachet", "boite": [x / largeur, y / hauteur, (x + w) / largeur, (y + h) / hauteur]})
    return marques


def _premiere_vague(boites: list) -> list:
    """Les index des boites du premier temps : le tableau, et les boites courtes."""
    rangees: list = []
    for i in sorted(range(len(boites)), key=lambda k: boites[k][1]):
        b = boites[i]
        for r in rangees:
            a = boites[r[0]]
            h = min(a[3] - a[1], b[3] - b[1])
            if min(a[3], b[3]) - max(a[1], b[1]) > 0.5 * h:
                r.append(i)
                break
        else:
            rangees.append([i])
    du_tableau = [r for r in rangees if len(r) >= VAGUE_RANG_DE_TABLEAU]
    haut = min((boites[r[0]][1] for r in du_tableau), default=1.0)
    bas = max((max(boites[i][3] for i in r) for r in du_tableau), default=0.0)
    return [
        i for i, b in enumerate(boites)
        if (b[1] >= haut - 0.005 and b[3] <= bas + 0.005) or b[2] - b[0] <= VAGUE_LARGEUR_COURTE
    ]


def _reconnaitre(lecteur: "_Lecteur", decoupes: list) -> list:
    """La lecture latine de chaque decoupe : (texte, score, probabilites de ses caracteres
    ou None). Triees par largeur avant d'etre reconnues, comme le fait le pipeline (un lot
    de meme gabarit se rembourre peu). Les probabilites d'une decoupe sont celles de son lot
    (`_Caracteres`), dans le meme ordre ; elles ne valent que si elles comptent un nombre
    par caractere du texte."""
    ordre = sorted(range(len(decoupes)), key=lambda i: decoupes[i].shape[1] / float(decoupes[i].shape[0]))
    lus: list = [None] * len(decoupes)
    lecteur.caracteres.lues = []
    lecteur.caracteres.manques = []
    lecteur.caracteres.lettres = []
    for n, (i, r) in enumerate(zip(ordre, lecteur.latin.predict([decoupes[i] for i in ordre], batch_size=LOT))):
        res = r.json["res"]  # une copie profonde a chaque lecture de `json` : une seule
        texte = res.get("rec_text", "")
        lues, manques, lettres = lecteur.caracteres.lues, lecteur.caracteres.manques, lecteur.caracteres.lettres
        probabilites = (lues[n], manques[n], lettres[n]) if n < min(len(lues), len(manques), len(lettres)) else None
        if probabilites is not None and len(probabilites[0]) != len(texte):
            probabilites = None
        lus[i] = (texte, float(res.get("rec_score", 0.0)), probabilites)
    return lus


# ======================================= UNE PAGE COUCHEE OU A L'ENVERS (25 decembre 2026)
#
# Le redressement de PaddleOCR, active partout, avait fait tomber l'arabe manuscrit (plus haut).
# Ici, une rotation ne s'ESSAIE que si la premiere lecture est mauvaise, sans aucun poids de plus :
#
#   - COUCHEE (90 ou 270 degres) : la forme des boites le dit avant toute reconnaissance, les
#     lignes sont plus hautes que larges ;
#   - A L'ENVERS (180) : les boites ont la bonne forme, mais la premiere vague se lit mal.
#
# Le modele de reconnaissance tranche alors sur une SONDE de quelques lignes, lues dans les deux
# sens : le sens retenu doit etre lu nettement mieux que l'autre, et bien dans l'absolu ; sinon la
# page se lit telle quelle, comme avant. Puis la page tournee doit tenir sa promesse : des lignes
# couchees sur la largeur, ou une premiere vague plus sure que celle d'avant. Une page droite ne
# paie rien : la forme des boites et la confiance de la premiere vague sont deja calculees.
#
# Mesure du 25 decembre 2026 (21 pages du depot, dans les 4 sens : factures tunisiennes francaises,
# arabes et bilingues, imprimees et manuscrites, releve bancaire ; PP-OCRv6 small, faute d'acces
# aux poids v5) :
#   - part des lignes hautes : 0,01 au plus sur une page droite ou a l'envers, 0,92 au moins sur
#     une page couchee ;
#   - confiance moyenne d'une page, par caractere : 0,83 au moins droite, 0,74 au plus a l'envers.
# Les seuils sont des reglages techniques du service, pas des regles metier.
COUCHEE_PART = float(os.environ.get("OCR_COUCHEE_PART", "0.6"))  # part des lignes hautes
ENVERS_CONFIANCE_SOUS = float(os.environ.get("OCR_ENVERS_CONFIANCE_SOUS", "0.8"))
SONDE_LIGNES = int(os.environ.get("OCR_SONDE_LIGNES", "12"))
SONDE_LIGNES_MIN = 3  # deux boites ne disent pas le sens d'une page
SONDE_CONFIANCE_MIN = float(os.environ.get("OCR_SONDE_CONFIANCE_MIN", "0.85"))
SONDE_ECART_MIN = float(os.environ.get("OCR_SONDE_ECART_MIN", "0.1"))


class _Detectee:
    """Une image et ses lignes detectees : la page d'aplomb, les decoupes, les boites normalisees."""

    def __init__(self, lecteur: "_Lecteur", photo: numpy.ndarray) -> None:
        self.photo = photo
        # la page redressee et d'aplomb : les boites rendues sont celles de la PAGE (rangees et
        # colonnes droites pour le moteur) ; `_vers_la_photo` les ramene dans l'image recue
        self.tableau, self.transformation = _page_d_aplomb(photo)
        self.hauteur, self.largeur = self.tableau.shape[:2]
        detectes = lecteur.detection.predict(self.tableau, **_DETECTER_AVEC)[0].json["res"]["dt_polys"]
        polygones = list(_trier(detectes)) if len(detectes) else []
        # La decoupe de chaque ligne ; une decoupe vide n'est pas une ligne (comme le pipeline).
        decoupes = list(_decouper(self.tableau, polygones)) if polygones else []
        gardes = [i for i, d in enumerate(decoupes) if d.size > 0 and d.shape[0] > 0 and d.shape[1] > 0]
        self.polygones = [polygones[i] for i in gardes]
        self.decoupes = [decoupes[i] for i in gardes]
        self.boites = [_boite(p, self.largeur, self.hauteur) for p in self.polygones]


def _couchee(polygones: list) -> bool:
    """Les lignes de la page sont-elles hautes ? Chaque ligne pese sa longueur ; une boite
    presque carree (un chiffre seul) ne dit rien. Le seuil est celui de la decoupe du pipeline."""
    hautes = longues = 0.0
    lignes = 0
    for p in polygones:
        q = numpy.array(p, dtype=numpy.float32).reshape(-1, 2)
        largeur = max(1.0, float(numpy.linalg.norm(q[0] - q[1])))
        hauteur = max(1.0, float(numpy.linalg.norm(q[1] - q[2])))
        if max(largeur, hauteur) < 1.5 * min(largeur, hauteur):
            continue
        lignes += 1
        longues += max(largeur, hauteur)
        hautes += hauteur if hauteur > largeur else 0.0
    return lignes >= SONDE_LIGNES_MIN and hautes >= COUCHEE_PART * longues


def _a_retourner(lecteur: "_Lecteur", decoupes: list) -> bool | None:
    """Les lignes se lisent-elles a l'envers ? Vrai : nettement mieux retournees d'un demi-tour ;
    faux : nettement mieux telles quelles ; None : la sonde ne tranche pas. Les lignes de la
    sonde sont prises regulierement de la plus longue a la plus courte ; seule la meilleure
    moitie compte (un mot arabe est du bruit dans les deux sens pour le modele latin, les
    montants tranchent)."""
    longues = sorted(
        (i for i, d in enumerate(decoupes) if d.shape[1] >= 2 * d.shape[0]),
        key=lambda i: -decoupes[i].shape[1] / decoupes[i].shape[0],
    )
    if len(longues) < SONDE_LIGNES_MIN:
        return None
    pas = max(1.0, len(longues) / SONDE_LIGNES)
    sonde = [decoupes[longues[int(k * pas)]] for k in range(min(SONDE_LIGNES, len(longues)))]
    lues = [l[1] for l in _reconnaitre(lecteur, sonde + [_tourner(d, 2) for d in sonde])]
    meilleures = (len(sonde) + 1) // 2
    droites, retournees = (
        float(numpy.mean(sorted(scores, reverse=True)[:meilleures]))
        for scores in (lues[:len(sonde)], lues[len(sonde):])
    )
    if max(droites, retournees) < SONDE_CONFIANCE_MIN or abs(droites - retournees) < SONDE_ECART_MIN:
        return None
    return retournees > droites


def _confiance_moyenne(lues: list) -> float:
    """La confiance de lignes lues, chacune pesant ses caracteres."""
    if not lues:
        return 0.0
    return float(numpy.average([l[1] for l in lues], weights=[max(1, len(l[0])) for l in lues]))


def _remettre_droite(lecteur: "_Lecteur", photo: numpy.ndarray) -> tuple:
    """La page detectee dans le bon sens, la lecture de sa premiere vague (`{index: lecture}`), et
    le quart de tour qui l'a remise droite (0 : lue telle quelle). Voir plus haut."""

    def premiere(vue: "_Detectee") -> dict:
        ids = _premiere_vague(vue.boites)
        return dict(zip(ids, _reconnaitre(lecteur, [vue.decoupes[i] for i in ids])))

    page = _Detectee(lecteur, photo)
    if _couchee(page.polygones):
        # la decoupe couche une ligne haute d'un quart de tour (`numpy.rot90`) : lisible ainsi,
        # c'est ce quart qui remet la page droite ; lisible retournee, il en faut trois
        a_retourner = _a_retourner(lecteur, page.decoupes)
        if a_retourner is not None:
            quart = 3 if a_retourner else 1
            tournee = _Detectee(lecteur, _tourner(photo, quart))
            if not _couchee(tournee.polygones):
                return tournee, premiere(tournee), quart
        return page, premiere(page), 0
    lues = premiere(page)
    confiance = _confiance_moyenne(list(lues.values()))
    if lues and confiance < ENVERS_CONFIANCE_SOUS and _a_retourner(lecteur, page.decoupes):
        tournee = _Detectee(lecteur, _tourner(photo, 2))
        relues = premiere(tournee)
        if _confiance_moyenne(list(relues.values())) > confiance:
            return tournee, relues, 2
    return page, lues, 0


def _vagues(lecteur: "_Lecteur", photo: numpy.ndarray, cadre=None, cote=None, decodage: float = 0.0):
    """La lecture d'une page, en deux temps (voir plus haut). Chaque temps rend un dict
    `{"vague", "lignes", "modele", "millisecondes"}` ; le second est la lecture complete.
    `photo` et `cadre` viennent de `_image_et_cadre` ; le temps dit la feuille cadree
    (`"cadree": true`) et les quarts de tour qui l'ont remise droite (`quart`, absent sans eux) :
    `/relire` les reprend. `decodage` : les secondes deja passees a decoder l'image."""
    debut = time.time() - decodage
    page, lues, quart = _remettre_droite(lecteur, photo)
    tableau, largeur, hauteur = page.tableau, page.largeur, page.hauteur
    polygones, decoupes, boites = page.polygones, page.decoupes, page.boites
    vers_la_photo = _vers_la_photo(page.transformation, tableau.shape, page.photo.shape, cadre, quart)

    def temps(vague: int, lues: list, morceaux_par_ligne: list, arabe: bool, marques: list | None = None) -> dict:
        lignes = []
        for i in lues:
            for morceau in morceaux_par_ligne[i]:
                texte, score, pixels = morceau[:3]
                if not texte or not texte.strip():
                    continue
                boite = boites[i] if pixels is None else _boite(
                    ((pixels[0], pixels[1]), (pixels[2], pixels[1]),
                     (pixels[2], pixels[3]), (pixels[0], pixels[3])), largeur, hauteur)
                # les probabilites des caracteres, quand le morceau est la lecture latine de
                # toute la ligne (une relecture arabe ou un morceau n'en a pas)
                # (un morceau relu en latin porte les siennes)
                if len(morceau) > 3:
                    probabilites = morceau[3]
                else:
                    latine = lus[i] if pixels is None and lus[i] is not None and lus[i][0] == texte else None
                    probabilites = latine[2] if latine else None
                lignes.append({
                    "texte": texte,
                    "boite": boite,
                    "confiance": float(score) if score is not None else None,
                    **({"caracteres": probabilites[0], "manques": probabilites[1]} if probabilites is not None else {}),
                })
        return {
            "vague": vague,
            "lignes": lignes,
            **({"marques": marques} if marques is not None else {}),
            **({"vers_la_photo": vers_la_photo} if vers_la_photo is not None else {}),
            **({"cadree": True} if cadre is not None else {}),
            **({"quart": quart} if quart else {}),
            "modele": MODELE if arabe else MODELE_LATIN,
            # la borne appliquee (`?cote=N`, plafonnee) : l'API la garde pour la relecture
            "cote": _borne(cote),
            "millisecondes": int((time.time() - debut) * 1000),
        }

    lus: list = [lues.get(i) for i in range(len(decoupes))]
    # Le premier temps : la lecture latine du tableau et des boites courtes, sans relecture
    # arabe (un montant ne passe jamais a l'arabe, `_garder_l_arabe`).
    retenues = lambda ids: [i for i in ids if lus[i] is not None and lus[i][1] >= _SEUIL_DE_RECONNAISSANCE]
    yield temps(1, retenues(lues), [[(l[0], l[1], None)] if l else [] for l in lus], False)

    reste = [i for i in range(len(decoupes)) if lus[i] is None]
    for i, l in zip(reste, _reconnaitre(lecteur, [decoupes[i] for i in reste])):
        lus[i] = l
    # Le second temps : toutes les lignes, dans l'ordre du pipeline, relues en arabe la ou
    # il le faut — la lecture complete.
    toutes = retenues(range(len(decoupes)))
    morceaux, arabe = _relire_en_arabe(
        lecteur,
        tableau,
        [polygones[i] for i in toutes],
        [lus[i][0] for i in toutes],
        [lus[i][1] for i in toutes],
    )
    par_ligne: list = [[] for _ in decoupes]
    for k, i in enumerate(toutes):
        par_ligne[i] = morceaux[k]
    # Le second temps porte aussi les MARQUES de la page (les cachets), vues sans modele.
    marques = _cachets(tableau)
    yield temps(2, toutes, par_ligne, arabe, marques)
