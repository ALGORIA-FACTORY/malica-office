"""Fait lire les zones par un fournisseur, avec la consigne de zones-par-ia.ts, une requete par page.
Usage : python3 lire.py <out> <fournisseur> [--echecs-seulement]
Fournisseurs : claude, gemini, deepseek, mistral-ocr. Cles lues dans l'environnement, jamais ecrites.
Le modele ne recoit que les decoupes : ni champ, ni valeur attendue."""
import base64, json, os, sys, time, collections
from pathlib import Path
import requests
from PIL import Image
import io

OUT = Path(sys.argv[1]); F = sys.argv[2]; ECHECS = "--echecs-seulement" in sys.argv
CONSIGNE = """Tu transcris des fragments d'un document scanné. Chaque image est une petite zone découpée.
Pour chaque zone, recopie EXACTEMENT les caractères imprimés ou écrits : chiffres, lettres,
séparateurs, espaces, dans l'ordre où ils apparaissent. Ne corrige rien, ne complète rien, ne
reformule rien, ne convertis rien. Si un caractère est illisible, ou si la zone ne porte rien de
lisible, rends null pour cette zone : ne devine jamais.
Réponds STRICTEMENT en JSON : {"zones":[{"n":1,"texte":"..."},{"n":2,"texte":null}]}"""
MODELE = {"claude": os.environ.get("BANC_MODELE_CLAUDE", "claude-haiku-5-5"),
          "gemini": os.environ["BANC_MODELE_GEMINI"],
          "deepseek": os.environ.get("BANC_MODELE_DEEPSEEK", "deepseek-flash"),
          "mistral-ocr": os.environ.get("BANC_MODELE_MISTRAL", "mistral-ocr-4-1")}[F]

def png(fichier):
    im = Image.open(OUT / "zones" / fichier)
    e = min(4, max(1, 64 / im.height))
    if e > 1: im = im.resize((round(im.width * e), round(im.height * e)))
    b = io.BytesIO(); im.save(b, "PNG"); return base64.b64encode(b.getvalue()).decode()

def json_souple(t):
    t = t.strip().removeprefix("```json").removeprefix("```").removesuffix("```")
    try: return json.loads(t)
    except Exception:
        i, j = t.find("{"), t.rfind("}")
        return json.loads(t[i:j+1]) if i >= 0 else {}

_jeton = [None, 0.0]
def jeton_gcp():
    """Jeton d'acces de gcloud, renouvele toutes les 20 min (il expire au bout d'une heure)."""
    if time.time() - _jeton[1] > 1200:
        import subprocess
        _jeton[0] = subprocess.run(["gcloud", "auth", "print-access-token"], capture_output=True, text=True, check=True).stdout.strip()
        _jeton[1] = time.time()
    return _jeton[0]

def appeler(images):
    if F == "claude":
        c = [x for i, b in enumerate(images) for x in ({"type": "text", "text": f"Zone {i+1} :"},
             {"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": b}})]
        r = requests.post("https://api.anthropic.com/v1/messages", timeout=90, headers={
            "x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"},
            json={"model": MODELE, "max_tokens": 2048, "system": CONSIGNE, "messages": [{"role": "user", "content": c}]})
        r.raise_for_status(); d = r.json()
        return d["content"][0]["text"], d["usage"]["input_tokens"], d["usage"]["output_tokens"]
    if F == "deepseek":
        c = [x for i, b in enumerate(images) for x in ({"type": "text", "text": f"Zone {i+1} :"},
             {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b}"}})]
        r = requests.post("https://api.deepseek.com/chat/completions", timeout=300, headers={
            "Authorization": f"Bearer {os.environ['DEEPSEEK_API_KEY']}"},
            json={"model": MODELE, "max_tokens": 2048, "messages": [{"role": "system", "content": CONSIGNE}, {"role": "user", "content": c}]})
        r.raise_for_status(); d = r.json()
        return d["choices"][0]["message"]["content"], d["usage"]["prompt_tokens"], d["usage"]["completion_tokens"]
    if F == "gemini":
        parts = [x for i, b in enumerate(images) for x in ({"text": f"Zone {i+1} :"}, {"inline_data": {"mime_type": "image/png", "data": b}})]
        # Gemini 3.x reflechit avant de repondre et ces jetons comptent dans maxOutputTokens : a 2048, la
        # reponse etait tronquee (JSON invalide). Reflexion basse, budget large et schema impose.
        schema = {"type": "OBJECT", "required": ["zones"], "properties": {"zones": {"type": "ARRAY", "items": {
            "type": "OBJECT", "required": ["n", "texte"], "properties": {"n": {"type": "INTEGER"}, "texte": {"type": "STRING", "nullable": True}}}}}}
        gc = {"maxOutputTokens": 8192, "responseMimeType": "application/json", "responseSchema": schema, "temperature": 0}
        if os.environ.get("BANC_GEMINI_REFLEXION"): gc["thinkingConfig"] = {"thinkingLevel": os.environ["BANC_GEMINI_REFLEXION"]}
        corps = {"system_instruction": {"parts": [{"text": CONSIGNE}]}, "contents": [{"role": "user", "parts": parts}], "generationConfig": gc}
        url = os.environ.get("GEMINI_URL")  # Vertex : https://<endpoint>/v1/projects/<p>/locations/<l>/publishers/google/models/<m>:generateContent
        if url:
            h = {"Authorization": f"Bearer {jeton_gcp()}"}
        else:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{MODELE}:generateContent"
            h = {"x-goog-api-key": os.environ["GEMINI_API_KEY"]}
        r = requests.post(url, timeout=90, headers=h, json=corps); r.raise_for_status(); d = r.json()
        u = d.get("usageMetadata", {})
        # La reflexion se facture au tarif de sortie : elle compte dans les jetons de sortie.
        texte = "".join(p.get("text", "") for p in d["candidates"][0]["content"]["parts"] if not p.get("thought"))
        return texte, u.get("promptTokenCount"), (u.get("candidatesTokenCount") or 0) + (u.get("thoughtsTokenCount") or 0)
    if F == "mistral-ocr":  # pas de consigne possible : une page par zone, texte brut
        textes = []
        for b in images:
            r = requests.post("https://api.mistral.ai/v1/ocr", timeout=90, headers={
                "Authorization": f"Bearer {os.environ['MISTRAL_API_KEY']}"},
                json={"model": MODELE, "document": {"type": "image_url", "image_url": f"data:image/png;base64,{b}"}})
            r.raise_for_status(); p = r.json()["pages"]
            textes.append({"n": len(textes) + 1, "texte": (p[0]["markdown"].strip() if p else None) or None})
        return json.dumps({"zones": textes}), len(images), None

zones = [json.loads(l) for l in (OUT / "zones.jsonl").open(encoding="utf-8")]
if ECHECS: zones = [z for z in zones if not z["ocr_local_juste"]]
parpage = collections.defaultdict(list)
for z in zones: parpage[z["facture"]].append(z)
sortie = (OUT / f"lu_{F}.jsonl").open("w", encoding="utf-8")
for facture, zs in parpage.items():
    t = time.time()
    try:
        texte, tin, tout = appeler([png(z["fichier"]) for z in zs]); err = None
        lu = {x.get("n"): x.get("texte") for x in json_souple(texte).get("zones", []) if isinstance(x, dict)}
    except Exception as e:
        lu, tin, tout, err = {}, None, None, f"{type(e).__name__}: {str(e)[:200]}"
    ms = round((time.time() - t) * 1000)
    for i, z in enumerate(zs):
        sortie.write(json.dumps({**z, "fournisseur": F, "modele": MODELE, "lu": lu.get(i + 1),
            "erreur": err, "latence_ms": ms, "zones_appel": len(zs), "jetons_in": tin, "jetons_out": tout}, ensure_ascii=False) + "\n")
    sortie.flush(); print(facture, len(zs), ms, err or "", flush=True)
