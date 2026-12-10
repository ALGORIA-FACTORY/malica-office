"""Rend chaque facture fictive en PNG a 150 dpi (resolution de generation du jeu)."""
import sys
from pathlib import Path
import fitz
src, dst = Path(sys.argv[1]), Path(sys.argv[2]); dst.mkdir(parents=True, exist_ok=True)
for pdf in sorted(src.glob("*.pdf")):
    fitz.open(pdf)[0].get_pixmap(dpi=150).save(dst / f"{pdf.stem}.png")
print("pages", len(list(dst.glob("*.png"))))
