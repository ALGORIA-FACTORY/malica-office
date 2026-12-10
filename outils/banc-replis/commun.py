"""Ce que le banc attend d'une facture fictive : valeurs a lire et normalisation de comparaison."""
import re, unicodedata
AR = str.maketrans("٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "01234567890123456789")

def norm(s) -> str:
    return re.sub(r"[^0-9A-Za-z]", "", unicodedata.normalize("NFKC", str(s)).translate(AR)).upper()

def attendus(v: dict) -> list[tuple[str, str]]:
    t = v["totaux"]; out = []
    for k in ("total_ht_net", "tva_due", "fodec", "droit_timbre", "total_ttc", "retenue_source", "net_a_payer"):
        x = t.get(k)
        if x not in (None, "0", "0.000"): out.append((k, x))
    for i, l in enumerate(v.get("lignes", [])): out.append((f"ligne{i+1}_total_ht", l["total_ht"]))
    out.append(("mf_emetteur", v["emetteur"]["matricule_fiscal"]))
    if v["client"].get("matricule_fiscal"): out.append(("mf_client", v["client"]["matricule_fiscal"]))
    out.append(("numero", v["numero"]))
    return out
