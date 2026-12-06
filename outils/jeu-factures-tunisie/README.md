# Jeu de test OCR — 100 factures tunisiennes fictives

ALGORIA FACTORY — décembre 2026. Données synthétiques : toutes les sociétés, personnes, adresses et matricules sont inventés. Chaque page porte en pied la mention « Document fictif — jeu de test OCR — sans valeur fiscale ».

## Contenu

| Dossier / fichier | Rôle |
|---|---|
| `pdf/` | 100 factures, 1 page A4 par PDF (image 150 dpi, aspect scan) |
| `verite_terrain/` | 1 JSON par facture : toutes les valeurs attendues (en-tête, lignes, totaux, mentions, contrôle du MF) |
| `manifest.csv` | Vue d'ensemble (séparateur `;`, UTF-8) |
| `generateur/` | Script Python qui régénère le lot à l'identique (graine fixe) |

## Répartition

**Styles :** 38 français imprimés, 20 arabes imprimés, 12 bilingues, 18 carnets manuscrits français, 12 carnets manuscrits arabes (en-tête pré-imprimé bilingue, numéro de carnet rouge, remplissage à la main).

**Dégradation (pour l'OCR) :** 0 = propre (22), 1 = scan léger (38), 2 = scan moyen, rotation ±1,8°, flou (28), 3 = photo de téléphone, rotation ±3,5°, ombre, contraste faible (12).

**Cas :**

| Cas | Nb | Contenu |
|---|---|---|
| standard | 12 | TVA 19 %, avec FODEC 1 % pour la moitié des industriels |
| multi_taux | 9 | TVA 19 %, 13 % et 7 % sur la même facture |
| remise_ligne | 10 | remises par ligne de 2 % à 15 % |
| remise_globale | 8 | remise globale de 2 % à 10 %, répartie au prorata sur les bases TVA |
| remise_ras_combine | 8 | remises ligne et globale avec retenue à la source 1 % |
| fodec | 8 | FODEC 1 % (inclus dans la base TVA) |
| suspension_tva | 6 | TVA calculée et suspendue, avec n° d'attestation d'achat |
| export | 4 | client étranger, exonération de TVA à l'export |
| ras_1pct | 10 | retenue à la source 1 % si TTC d'au moins 1 000 DT, net à payer |
| ras_tva_public | 4 | organisme public : RAS 1 % et retenue TVA 25 % |
| honoraires_ras | 9 | notes d'honoraires (avocate, architecte) avec RAS 3 % |
| avoir | 4 | facture d'avoir avec référence à la facture d'origine, sans timbre |
| acompte | 4 | acompte reçu, déduit du net à payer |
| client_passager | 4 | vente au détail à un client sans matricule fiscal |

## Conformité à l'article 18 du Code de la TVA

Chaque facture porte : date, numéro dans une série continue par émetteur et par ordre chronologique, nom et adresse du client, MF du client lorsqu'il en a un, MF de l'émetteur, désignation, prix HT, taux et montants de TVA, et la TVA suspendue avec l'attestation le cas échéant. Elle porte aussi le droit de timbre (1,000 DT), le montant en lettres, un cachet et une signature.

**Cachets :** ronds (raison sociale et forme juridique sur la couronne, nom arabe, MF, téléphone, « Le Gérant ») ou rectangulaires (raison sociale FR/AR, activité, adresse, téléphone, MF, identifiant RNE). Encre bleue ou violette, texture irrégulière, rotation, chevauchement possible avec le texte.

## Matricules fiscaux

Tous les MF tunisiens sont valides au format `1234567X/A/M/000` :
- clé de contrôle : somme des 7 chiffres pondérés de 7 à 1, reste de la division par 23, lettre de l'alphabet sans I, O ni U (`generateur/mf.py`) ;
- code TVA dans A, B, P, D, N ; catégorie dans M, C, P, N, E ;
- établissement 000, sauf catégorie E (un client facturé sur sa succursale 002).

L'algorithme de la clé vient d'outils publics de praticiens (bps-solutions.tn). Il n'a pas été recoupé avec un cahier des charges de la DGI. `mf.check()` peut servir de contrôle de saisie dans Malica.

## Hypothèses à valider (paramètres du générateur)

- Les taux de TVA par produit sont illustratifs.
- Timbre de 1,000 DT sur toutes les factures sauf les avoirs, y compris à l'export.
- Les retenues à la source (1 %, 3 %, TVA 25 %) sont calculées sur le TTC.

## Régénérer

```
pip install pillow num2words
python generateur/make_invoices.py sortie
```
Les polices (arabe, manuscrit) se placent dans `generateur/fonts/` (licences SIL OFL / Apache, via Fontsource) : elles ne sont pas versionnées dans le dépôt, faute d'y porter le texte de leurs licences ; le banc lit les PDF déjà rendus. Le rendu arabe demande Pillow avec libraqm, présent dans les roues Linux et macOS récentes. Sous Windows, vérifier `PIL.features.check('raqm')`.

## Dans le dépôt Malica Office

Ce jeu est LE corpus du banc (décision du 5 décembre 2026, il remplace les jeux d'ALGORIA, synthétique et du dirigeant) : `banc-sans-ia.ts --corpus factures-tunisie:outils/jeu-factures-tunisie` (moteur seul) et `tests/real/banc-designation.ts` (de bout en bout, avec la désignation par l'IA).
