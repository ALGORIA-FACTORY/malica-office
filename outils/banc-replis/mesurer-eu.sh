#!/usr/bin/env bash
# Mesure sur l'endpoint Vertex multi-region UE (le seul europeen qui sert Gemini 3.x Flash au 10 dec. 2026).
# Projet FORCE : le compte de Cloud Shell peut pointer ailleurs (pilote). Les mesures deja faites sont gardees.
P=malica-lecture
BANC_PROJET=$P BANC_URL_BASE="https://aiplatform.eu.rep.googleapis.com/v1/projects/$P/locations/eu" \
BANC_MODELES="${BANC_MODELES:-gemini-3.5-flash-lite gemini-3.8-flash gemini-3.5-flash}" \
  bash "$(dirname "$0")/lancer.sh"
