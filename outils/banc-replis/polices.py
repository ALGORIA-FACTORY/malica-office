"""Recupere les polices du generateur (Google Fonts, licences OFL/Apache) dans generateur/fonts/.
La liste vient du generateur lui-meme (noms « famille-poids ») : rien a tenir a jour ici."""
import re, sys
from pathlib import Path
import requests
GEN = Path(sys.argv[1]); FD = GEN / "fonts"; FD.mkdir(exist_ok=True)
noms = sorted(set(re.findall(r'"([a-z]+(?:-[a-z]+)*-[1-9]00)"', "".join(p.read_text(encoding="utf-8") for p in GEN.glob("*.py")))))
manque = []
for nom in noms:
    f = FD / f"{nom}.ttf"
    if f.exists(): continue
    famille, poids = nom.rsplit("-", 1); famille = " ".join(m.capitalize() for m in famille.split("-"))
    # sans User-Agent de navigateur, l'API CSS de Google Fonts sert des TTF complets
    css = requests.get("https://fonts.googleapis.com/css2", params={"family": f"{famille}:wght@{poids}"}, timeout=30, headers={"User-Agent": "curl"})
    urls = re.findall(r"url\((https://[^)]+\.ttf)\)", css.text) if css.ok else []
    if len(urls) != 1: manque.append(f"{nom} ({css.status_code}, {len(urls)} fichiers)"); continue
    f.write_bytes(requests.get(urls[0], timeout=60).content)
print("polices :", len(noms) - len(manque), "/", len(noms))
if manque: sys.exit("polices manquantes : " + ", ".join(manque))
