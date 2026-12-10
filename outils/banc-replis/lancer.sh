#!/usr/bin/env bash
# Banc des replis de lecture, a lancer dans Cloud Shell (factures FICTIVES seulement).
# Requis : BANC_PROJET, BANC_URL_BASE (endpoint Vertex), BANC_MODELES. Les lectures deja completes sont gardees.
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; GEN="$ICI/../jeu-factures-tunisie/generateur"; T="${BANC_SORTIE:-$HOME/banc-v2}"
: "${BANC_PROJET:?}" "${BANC_URL_BASE:?}" "${BANC_MODELES:?}"
python3 -m venv ~/banc-venv >/dev/null && . ~/banc-venv/bin/activate
pip -q install rapidocr onnxruntime requests pillow num2words
python3 "$ICI/polices.py" "$GEN"
[ -s "$T/zones.jsonl" ] || python3 "$ICI/zones.py" "$GEN" "$T" 2>&1 | grep -v INFO | tail -2
for M in $BANC_MODELES; do
  [ -s "$T/lu_gemini_$M.jsonl" ] && [ "$(wc -l < "$T/lu_gemini_$M.jsonl")" = "$(wc -l < "$T/zones.jsonl")" ] && continue
  GEMINI_URL="$BANC_URL_BASE/publishers/google/models/$M:generateContent" BANC_MODELE_GEMINI="$M" \
    python3 "$ICI/lire.py" "$T" gemini > "$T/journal_$M.txt" 2>&1 || true
  mv "$T/lu_gemini.jsonl" "$T/lu_gemini_$M.jsonl"
done
python3 "$ICI/noter.py" "$T" | tee "$T/resultats.txt"
