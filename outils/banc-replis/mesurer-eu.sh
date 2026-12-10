#!/usr/bin/env bash
# Mesure sur l'endpoint Vertex multi-region UE (le seul europeen qui sert Gemini 3.x Flash au 10 dec. 2026).
P="$(gcloud config get-value project 2>/dev/null)"
rm -f ~/banc-out/lu_* ~/banc-out/journal_*
BANC_URL_BASE="https://aiplatform.eu.rep.googleapis.com/v1/projects/$P/locations/eu" \
BANC_MODELES="${BANC_MODELES:-gemini-3.5-flash-lite gemini-3.8-flash gemini-3.5-flash}" \
  bash "$(dirname "$0")/lancer.sh"
