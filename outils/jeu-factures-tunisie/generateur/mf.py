"""Tunisian tax ID (matricule fiscal) check: 7 digits + key / TVA code / category / establishment.
Key = sum(d_i * w_i), w = 7..1, mod 23 -> letter from alphabet without I, O, U.
Source of the key algorithm: public practitioner tools (bps-solutions.tn); confirm against DGI specification."""
import re
KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTVWXYZ"
TVA_CODES = {"A": "assujetti obligatoire", "B": "assujetti par option", "P": "assujetti partiel",
             "D": "assujetti partiel par option", "N": "non assujetti"}
CATEGORIES = {"M": "personne morale", "C": "personne physique commerçante ou industrielle",
              "P": "profession libérale", "N": "employeur non soumis", "E": "établissement secondaire"}
PATTERN = re.compile(r"^(\d{7})([A-Z])/([A-Z])/([A-Z])/(\d{3})$")

def key(digits: str) -> str:
    digits = digits.zfill(7)
    return KEY_ALPHABET[sum(int(c) * w for c, w in zip(digits, range(7, 0, -1))) % 23]

def make(digits: str, tva: str, cat: str, etab: str = "000") -> str:
    digits = digits.zfill(7)
    mf = f"{digits}{key(digits)}/{tva}/{cat}/{etab}"
    errs = check(mf)
    if errs: raise ValueError(f"{mf}: {errs}")
    return mf

def check(mf: str) -> list:
    """Return the list of errors (empty list = valid)."""
    m = PATTERN.match(mf.replace(" ", "").upper())
    if not m: return ["format attendu : 1234567X/A/M/000"]
    d, k, tva, cat, etab = m.groups(); errs = []
    if k != key(d): errs.append(f"clé de contrôle {k} incorrecte (attendue {key(d)})")
    if tva not in TVA_CODES: errs.append(f"code TVA {tva} inconnu")
    if cat not in CATEGORIES: errs.append(f"code catégorie {cat} inconnu")
    if cat == "E" and etab == "000": errs.append("établissement secondaire (E) avec numéro 000")
    if cat != "E" and etab != "000": errs.append(f"numéro d'établissement {etab} réservé à la catégorie E")
    return errs

if __name__ == "__main__":
    assert key("1234567") == "R"
    print(make("1234567", "A", "M"), check("1234567A/A/M/000"))
