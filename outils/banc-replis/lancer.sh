#!/usr/bin/env bash
# Banc des replis de lecture, a lancer dans Cloud Shell du projet malica-lecture (factures FICTIVES seulement).
set -euo pipefail
ICI="$(cd "$(dirname "$0")" && pwd)"; JEU="$ICI/../jeu-factures-tunisie"; T=~/banc-out
python3 -m venv ~/banc-venv >/dev/null && . ~/banc-venv/bin/activate
pip -q install rapidocr onnxruntime requests pillow pymupdf python-bidi
python3 "$ICI/raster.py" "$JEU/pdf" "$T/pages"
[ -s "$T/zones.jsonl" ] || python3 "$ICI/zones.py" "$JEU" "$T/pages" "$T" 2>&1 | grep -v INFO | tail -1
P="$(gcloud config get-value project 2>/dev/null)"; L="${BANC_REGION:-europe-west1}"; B="${BANC_URL_BASE:-https://$L-aiplatform.googleapis.com/v1/projects/$P/locations/$L}"
for M in ${BANC_MODELES:-gemini-2.5-flash-lite gemini-3.1-flash-lite}; do
  export GEMINI_URL="$B/publishers/google/models/$M:generateContent"
  export GEMINI_TOKEN="$(gcloud auth print-access-token)" BANC_MODELE_GEMINI="$M"
  python3 "$ICI/lire.py" "$T" gemini > "$T/journal_$M.txt" 2>&1 || true
  mv "$T/lu_gemini.jsonl" "$T/lu_gemini_$M.jsonl"
done
python3 "$ICI/noter.py" "$T" | tee "$T/resultats.txt"
