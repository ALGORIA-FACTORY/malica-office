#!/usr/bin/env bash
# Sonde : quels modeles Gemini repondent sur quels endpoints Vertex (code HTTP d'un appel texte minimal).
P="$(gcloud config get-value project 2>/dev/null)"; TOK="$(gcloud auth print-access-token)"
url() { case "$1" in global) echo "https://aiplatform.googleapis.com/v1/projects/$P/locations/global";;
  eu) echo "https://aiplatform.eu.rep.googleapis.com/v1/projects/$P/locations/eu";;
  *) echo "https://$1-aiplatform.googleapis.com/v1/projects/$P/locations/$1";; esac; }
for L in eu europe-west9 europe-west4 europe-west1 global; do
  for M in ${BANC_MODELES:-gemini-2.5-flash-lite gemini-3.1-flash-lite gemini-3.1-flash-lite-preview gemini-2.5-flash}; do
    c=$(curl -s -o /tmp/r.json -w '%{http_code}' -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
      "$(url $L)/publishers/google/models/$M:generateContent" -d '{"contents":[{"role":"user","parts":[{"text":"ok"}]}],"generationConfig":{"maxOutputTokens":5}}')
    echo "$L $M $c $(head -c 90 /tmp/r.json | tr -d '\n')"
  done
done
