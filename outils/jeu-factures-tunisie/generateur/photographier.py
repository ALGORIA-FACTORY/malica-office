"""Le jeu des factures tunisiennes, photographie comme sur le terrain.

Chaque facture du jeu est rendue en image puis degradee comme une photo de telephone prise
sans le scanner : perspective (le telephone n'est pas a plat), la page posee sur une table,
une ombre portee, une lumiere faible ou inegale, un leger flou de bouge et une compression
JPEG. Le tirage est fixe par facture (graine = son nom) : deux executions rendent les memes
images, le banc se compare d'un jour a l'autre.

Le resultat est un PDF d'une image par page, sous le meme nom, pour que le banc le lise comme
le jeu d'origine (meme verite terrain).

    python3 photographier.py <dossier du jeu> <dossier de sortie> [--cote-capture 1800 [--poids-capture 340000]]

`--cote-capture N` mesure la borne de capture de l'application (`pdf-d-images.ts`) : la photo
est prise a DPI_DU_CAPTEUR, puis reduite a N pixels de grand cote et encodee sous un budget de
poids proportionnel a sa surface, comme sur le telephone. `--poids-capture OCTETS` fixe ce budget
au lieu de le faire grandir : il dit si une photo plus grande gagne encore a poids egal. La photo
prise est la meme pour tout N : seules la reduction et la compression changent.
"""

import argparse
import hashlib
import io
import shutil
import time
from pathlib import Path

import cv2
import numpy as np
import pypdfium2 as pdfium
from PIL import Image

# La resolution de rendu : celle d'une photo de telephone recadree sur une page A4.
DPI = 200
# Celle d'un capteur de 12 millions de pixels sur la meme page, pour `--cote-capture`.
DPI_DU_CAPTEUR = 300
# La borne et le budget de l'application (`MAX_SIDE`, `PAGE_BYTES_BUDGET`), et ses crans de qualite.
COTE_DE_REFERENCE, BUDGET_DE_REFERENCE = 1800, 340_000
QUALITE_MAX, QUALITE_MIN, CRAN = 78, 42, 8
# La facture occupe entre 72 % et 85 % de la photo ; le reste est la table.
PART_DE_LA_PAGE = (0.72, 0.85)
# Le decalage maximal d'un coin, en part du cote : un telephone tenu a peu pres a plat.
PERSPECTIVE = 0.06


def tirage(nom: str) -> np.random.Generator:
    graine = int.from_bytes(hashlib.sha256(nom.encode()).digest()[:8], "little")
    return np.random.default_rng(graine)


def photographier(page: np.ndarray, r: np.random.Generator) -> np.ndarray:
    h, w = page.shape[:2]
    part = r.uniform(*PART_DE_LA_PAGE)
    H, W = int(h / part), int(w / part)
    # la table : un fond uni legerement texture
    couleur = r.uniform(60, 150, size=3)
    fond = np.clip(couleur + r.normal(0, 6, size=(H, W, 3)), 0, 255).astype(np.uint8)
    # la page posee de travers, coins deplaces
    x0, y0 = (W - w) / 2, (H - h) / 2
    src = np.float32([[0, 0], [w, 0], [w, h], [0, h]])
    dst = np.float32([[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]])
    dst += r.uniform(-PERSPECTIVE, PERSPECTIVE, size=(4, 2)).astype(np.float32) * np.float32([w, h])
    m = cv2.getPerspectiveTransform(src, dst)
    photo = cv2.warpPerspective(page, m, (W, H), dst=fond.copy(), borderMode=cv2.BORDER_TRANSPARENT)
    # lumiere inegale : un degrade, et une ombre portee douce sur un bord
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    angle = r.uniform(0, 2 * np.pi)
    degrade = (np.cos(angle) * xx / W + np.sin(angle) * yy / H)
    lumiere = r.uniform(0.62, 0.95) + r.uniform(0.05, 0.2) * (degrade - degrade.min()) / (np.ptp(degrade) + 1e-6)
    ombre_x = r.uniform(0.2, 0.8) * W
    ombre = 1 - r.uniform(0.15, 0.35) * (1 / (1 + np.exp(-(xx - ombre_x) / (0.05 * W))))
    photo = np.clip(photo.astype(np.float32) * (lumiere * ombre)[..., None], 0, 255)
    # bruit du capteur, flou de bouge leger
    photo = np.clip(photo + r.normal(0, r.uniform(2, 6), size=photo.shape), 0, 255).astype(np.uint8)
    k = int(r.choice([1, 3, 3, 5]))
    if k > 1:
        noyau = np.zeros((k, k), np.float32)
        noyau[k // 2, :] = 1.0 / k
        rot = cv2.getRotationMatrix2D((k / 2 - 0.5, k / 2 - 0.5), r.uniform(0, 180), 1.0)
        noyau = cv2.warpAffine(noyau, rot, (k, k))
        noyau /= max(noyau.sum(), 1e-6)
        photo = cv2.filter2D(photo, -1, noyau)
    return photo


# La date ecrite dans chaque PDF : fixe, pour que deux executions rendent les memes octets
# (le cache du banc se cle sur eux).
DATE_DU_PDF = time.strptime("2026-12-06", "%Y-%m-%d")


def capturer(photo: np.ndarray, cote: int, poids: int | None) -> tuple[Image.Image, int]:
    """La photo reduite a la borne, et la qualite JPEG qui tient sous son budget."""
    h, w = photo.shape[:2]
    echelle = min(1.0, cote / max(h, w))
    taille = (round(w * echelle), round(h * echelle))
    image = Image.fromarray(cv2.resize(photo, taille, interpolation=cv2.INTER_AREA))
    budget = poids or BUDGET_DE_REFERENCE * (cote / COTE_DE_REFERENCE) ** 2
    qualite = QUALITE_MAX
    while qualite > QUALITE_MIN:
        tampon = io.BytesIO()
        image.save(tampon, "JPEG", quality=qualite)
        if tampon.tell() <= budget:
            break
        qualite = max(QUALITE_MIN, qualite - CRAN)
    return image, qualite


def main(jeu: Path, sortie: Path, cote_capture: int | None, poids_capture: int | None) -> None:
    dpi = DPI_DU_CAPTEUR if cote_capture else DPI
    (sortie / "pdf").mkdir(parents=True, exist_ok=True)
    # la meme verite terrain : la photo ne change rien a ce que la facture imprime
    shutil.copytree(jeu / "verite_terrain", sortie / "verite_terrain", dirs_exist_ok=True)
    for pdf in sorted((jeu / "pdf").glob("*.pdf")):
        r = tirage(pdf.name)
        pages, options = [], {}
        for p in pdfium.PdfDocument(str(pdf)):
            image = np.asarray(p.render(scale=dpi / 72).to_pil().convert("RGB"))
            photo = photographier(image, r)
            if cote_capture:
                reduite, qualite = capturer(photo, cote_capture, poids_capture)
                pages.append(reduite)
                options["quality"] = min(qualite, options.get("quality", QUALITE_MAX))
                continue
            tampon = io.BytesIO()
            Image.fromarray(photo).save(tampon, "JPEG", quality=int(r.integers(70, 88)))
            pages.append(Image.open(io.BytesIO(tampon.getvalue())))
        pages[0].save(sortie / "pdf" / pdf.name, "PDF", save_all=True, append_images=pages[1:], resolution=DPI,
                      creationDate=DATE_DU_PDF, modDate=DATE_DU_PDF, **options)
    print(f"{len(list((sortie / 'pdf').glob('*.pdf')))} factures photographiées dans {sortie}")


if __name__ == "__main__":
    a = argparse.ArgumentParser()
    a.add_argument("jeu", type=Path)
    a.add_argument("sortie", type=Path)
    a.add_argument("--cote-capture", type=int)
    a.add_argument("--poids-capture", type=int)
    o = a.parse_args()
    main(o.jeu, o.sortie, o.cote_capture, o.poids_capture)
