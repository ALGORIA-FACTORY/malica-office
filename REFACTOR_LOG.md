# Journal du refactor nocturne

Chaque nuit, une passe relit le dépôt, nettoie sans rien casser et note ici ce qu'elle a fait.
La passe suivante part de ce fichier : elle ne relit pas tout, elle reprend la liste
« À traiter les nuits suivantes ».

- **Branche unique :** `claude/refactor-nocturne`. Toutes les nuits y ajoutent leurs commits ;
  aucune autre branche n'est créée sur GitHub.
- **Une seule pull request**, en brouillon, complétée nuit après nuit : la n° 645
  (https://github.com/ALGORIA-FACTORY/malica-office/pull/645). Rien n'entre dans `main`
  sans l'accord du dirigeant ; la branche disparaît avec la fusion.
- **La règle de la passe :** mesurer avant, changer par petits lots, rejouer après chaque lot.
  Rien qui passait avant ne doit échouer. Aucune migration appliquée n'est réécrite, aucune
  donnée n'est touchée, aucune règle métier n'est changée sans décision du dirigeant.

## Indicateurs

Le tableau de bord du matin. Une colonne par nuit, et le cumul depuis le début ; la passe le
remplit avant de rendre. Une case « non mesuré » dit qu'aucune mesure n'a été faite, pas que le
résultat est nul.

### L'avancement global

**Définition.** Un module compte comme _traité_ quand il est lu ligne à ligne en entier,
nettoyé (doublons, valeurs en dur, code mort) et couvert par des tests qui passent. L'avancement
global est la part des lignes des modules traités dans les 318 388 lignes à refactorer (les
quinze modules de la table de couverture ; les migrations figées n'en font pas partie).

| Au matin du | Avancement global (modules traités) | Lu de près (même partiellement) | Allègement du code                                           |
| ----------- | ----------------------------------- | ------------------------------- | ------------------------------------------------------------ |
| 25 déc.     | **0 %** (0 module sur 15)           | ≈ 0,9 % (≈ 3 000 lignes)        | −169 lignes, 0,05 % du total ; −186 lignes, 2,4 % de la tour |

### La nuit et le cumul

| Indicateur                                 | Nuit du 25 déc.                                                                                                       | Cumul      |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- | ---------- |
| Lignes lues de près                        | ≈ 3 000                                                                                                               | ≈ 3 000    |
| Part du code à refactorer (318 388 lignes) | ≈ 0,9 %                                                                                                               | ≈ 0,9 %    |
| Modules lus en entier                      | 0 sur 15                                                                                                              | 0 sur 15   |
| Lignes de code applicatif (solde)          | −169 (360 retirées, 191 ajoutées)                                                                                     | −169       |
| Doublons relevés par l'outil (jscpd)       | 77 blocs, 1 085 lignes (0,53 %)                                                                                       | 77 blocs   |
| Doublons corrigés                          | 55 copies regroupées en 2 composants                                                                                  | 55         |
| Valeurs en dur                             | 0 relevée par le garde-fou R4 ; pas de relecture                                                                      | 0          |
| Failles ouvertes                           | 9 : critique vite ; hautes zod, express, body-parser, path-to-regexp, source-map-js ; moyennes ip-address, qs, semver | 9          |
| Failles corrigées                          | 0                                                                                                                     | 0          |
| Garde-fous rouges réparés                  | 2                                                                                                                     | 2          |
| Tests de l'application web                 | 3 379 → 3 384 (+5)                                                                                                    | +5         |
| Tests du Socle                             | 771 → 771                                                                                                             | +0         |
| Garde-fous de la racine                    | 128 → 132 réussis, 2 → 0 échec                                                                                        | +4         |
| Suite de l'API et parcours de bout en bout | verts en CI (pull request 645)                                                                                        | verts      |
| Gains de performance                       | non mesuré                                                                                                            | non mesuré |
| Régressions                                | 0                                                                                                                     | 0          |

## Couverture de la lecture, module par module

Mise à jour à chaque nuit. « Lu de près » : chaque ligne relue par la passe. « Outils
seulement » : couvert par la recherche de doublons, le lint, le typage, knip et les tests, mais
pas relu ligne à ligne. Les lignes comptent le code, tests et fichiers générés exclus.

| Module                                         |  Lignes | Lu de près                      | Nuit   |
| ---------------------------------------------- | ------: | ------------------------------- | ------ |
| Tour d'ALGORIA (écrans)                        |   7 659 | en partie (environ un quart)    | 25 déc |
| Écrans (routes)                                |  42 292 | l'en-tête des 75 écrans         | 25 déc |
| Composants PME et cabinet                      |  38 826 | non, outils seulement           |        |
| Outils de l'écran (lib, hooks, coque, langues) |  43 254 | non, outils seulement           |        |
| API · Malica, la couche agentique              |  30 836 | non, outils seulement           |        |
| API · dépôts (accès aux données)               |  20 730 | non, outils seulement           |        |
| API · lecture des pièces                       |  10 495 | non, outils seulement           |        |
| API · facturation, paiement, relances          |   8 616 | non, outils seulement           |        |
| API · fabrique de recettes                     |   7 322 | non, outils seulement           |        |
| API · serveur, courriel, observabilité         |  11 865 | non, outils seulement           |        |
| Socle (moteurs, contrats, ports)               |  42 304 | non, outils seulement           |        |
| Sudoku (moteur de contrôle)                    |  20 057 | non, outils seulement           |        |
| Base · corpus, vérifications, jeux d'essai     |   8 569 | non, outils seulement           |        |
| Outils et épreuves                             |  21 551 | non, outils seulement           |        |
| Infrastructure et Android                      |   4 012 | non, outils seulement           |        |
| Base · migrations (figées, jamais réécrites)   | 179 420 | hors du refactor, lecture seule |        |

Au 25 décembre au matin : aucun module lu en entier, environ 3 000 lignes lues de près sur les
318 388 lignes des quinze modules à refactorer (un peu moins de 1 %). À partir de la nuit
suivante, la passe lit au moins un module en entier par nuit, après les corrections de
sécurité, et met cette table à jour.

---

## Nuit du 24 au 25 décembre 2026 — première passe

Départ : `main` à `272d3a78` (version 0.2.166).

### L'état de départ, mesuré avant tout changement

| Vérification                              | Avant                                | Après                              |
| ----------------------------------------- | ------------------------------------ | ---------------------------------- |
| Typage (`npm run typecheck`)              | vert                                 | vert                               |
| Style (`npm run lint`)                    | vert, **1 alerte**                   | vert, **0 alerte**                 |
| Code mort (`npm run code-mort`, knip)     | vert                                 | vert                               |
| Tests du Socle                            | 771 / 771                            | 771 / 771                          |
| Tests de l'application web                | 3 379 / 3 379 (+1 à faire)           | 3 384 / 3 384 (+1 à faire)         |
| Garde-fous de la racine (`node --test …`) | **128 réussis, 2 rouges**            | 132 réussis, 0 rouge               |
| Suite de l'API (base PostgreSQL réelle)   | non jouée sur le poste de la passe ¹ | jouée par la CI de la pull request |

¹ La suite de l'API demande PostgreSQL 17 avec pgvector et dure près d'une heure ; la CI la
joue en quatre lots sur chaque pull request, avec les épreuves de bout en bout. Cette nuit, la
passe n'a touché aucun fichier de l'API ni de la base : la CI de la pull request est la preuve.

### Ce qui a changé, lot par lot (un commit par lot)

1. **Deux garde-fous rouges sur `main`, réparés.**
   - `npm test` ne lançait pas `infra/une-seule-image-postgres.test.mjs`, que la CI lance :
     `outils/verifier.test.mjs` le signalait. Ajouté au script de la racine.
   - Six fichiers s'ouvraient sans en-tête (rôle et raison), contre la règle de
     `outils/en-tetes.test.mjs` : cinq fichiers de tests et le crochet des entrées de la coque
     Android. Chacun a reçu le sien.
2. **La tour : un seul champ « motif » au lieu de vingt-cinq copies.** Chaque réglage de la
   plateforme exige un motif, gardé au journal. Le même champ était recopié dans dix-sept
   sections ; il vit une fois dans `tour/ui.tsx` (`ChampMotif`). Le rendu à l'écran est
   identique, au caractère près.
3. **La tour : un refus de la base se lit comme un refus, partout.** Le crochet `useRetour()`
   savait déjà dire si le retour était une erreur (retest G-03, 3 décembre 2026), mais trois
   sections seulement s'en servaient : les vingt-deux autres affichaient un refus dans le gris
   d'une réussite, sans l'annoncer aux lecteurs d'écran. Le paragraphe vit une fois
   (`RetourDuGeste`) et suit toujours le crochet. **Changement visible, voulu** : un refus
   s'écrit désormais à l'encre d'erreur dans toutes les sections ; une réussite ne change pas.
4. **Banque : la règle de la TVA « mariée » quitte le fichier du composant.**
   `tvaInscriteAvec` était exportée à côté d'un composant React, seule alerte du lint (le
   rechargement à chaud ne marche pas dans ce cas). Elle vit dans `lib/tva-inscrite-avec.ts`,
   inchangée, avec un test qui fige son comportement.
5. **Documentation.** `docs/carte-des-ecrans-et-parcours.md` : les 75 routes de
   l'application, rangées par espace (PME, comptabilité, tour), les parcours de bout en bout des
   deux côtés, et les épreuves qui les couvrent.

### Ce qui a été supprimé

Rien cette nuit. knip ne trouve aucun fichier, export ou dépendance mort.

Cinq routes semblaient orphelines (aucun lien interne n'y mène). Vérifiées une à une, elles
**restent** : ce sont d'anciennes adresses gardées pour les favoris et les notifications
(`/pme/societes`, `/cabinet/mise-en-route`) ou des adresses ouvertes depuis un courriel
(`/cabinet/regler/$factureId`, `/confirmer-adresse`, `/reinitialiser`). Les supprimer casserait
ces liens.

### Doublons : la mesure

Mesuré avec jscpd (blocs de 6 lignes et 60 jetons au moins, tests exclus) sur
`apps/web/src`, `apps/api/src`, `packages/socle/src`, `outils` et `db` : **0,53 %** de lignes
dupliquées avant la passe, 77 blocs. Les plus gros étaient dans la tour ; les lots 2 et 3 les
ont absorbés. La liste des autres est plus bas.

### Sécurité : ce que la passe a relevé

- **Dépendances.** `npm audit` relève 9 failles dans les dépendances livrées (1 critique,
  5 hautes, 3 moyennes) — toutes des dénis de service ou des failles du serveur de
  développement, aucune fuite de données relevée :
  - `vite` 8.1.5 (critique), tiré par vitest, Tailwind et TanStack Start : le serveur de
    **développement**, pas l'application servie ;
  - `express` 4.21.2 et `body-parser`, `qs`, `path-to-regexp` (hautes) : une copie d'express
    embarquée par `express-rate-limit`, à côté de l'express 4.22.3 de l'API, qui, lui, est à
    jour ;
  - `ip-address` 10.7.0 (moyenne), utilisé par `express-rate-limit` pour reconnaître une
    adresse ;
  - `zod` 3 (haute) : la correction demande zod 4, un changement de version majeure du Socle.
    La mise à jour n'a **pas** été faite : `npm audit fix` et `npm update` échouent sur ce dépôt
    (erreur interne de npm, `Cannot read properties of null (reading 'edgesOut')`, qui touche
    les espaces de travail avec `overrides`). Elle est en tête de la liste ci-dessous.
- **Injections SQL.** Relecture des requêtes de l'API qui assemblent du texte : elles n'y
  mettent que des listes de colonnes écrites dans le code ou un identifiant échappé
  (`pg.escapeIdentifier`), jamais une saisie. Les valeurs passent en paramètres (`$1`).
- **Secrets.** Le garde-fou `infra/aucun-secret-dans-le-suivi.test.mjs` est vert.
- **Isolation entre clients.** Portée par la base (RLS, R6) et éprouvée par la suite de l'API
  en CI ; la passe n'y a rien changé.

### À traiter les nuits suivantes

1. **Corriger les failles des dépendances, une par une, dans les règles de l'art** (décision
   du dirigeant, 25 décembre 2026, au matin) : on corrige à la source, en montant la
   bibliothèque fautive, sans retirer la fonction qui s'en sert ni contourner le contrôle. Chaque
   correction a son commit, les suites rejouées avant et après. Dans cet ordre :
   1. **zod** (haute, en production : il valide toutes les données entrantes du Socle). Passage
      de la version 3 à la version 4, majeure : relever d'abord chaque schéma touché, figer son
      comportement par des tests, migrer, puis rejouer toutes les suites.
   2. **ip-address** (moyenne, en production : la limite des tentatives de connexion le lit).
      Faire monter `express-rate-limit`, ou poser la version corrigée par `overrides`.
   3. **express, body-parser, qs et path-to-regexp** (hautes et moyennes) : prouver si la copie
      d'express qu'embarque `express-rate-limit` est réellement chargée à l'exécution. Si elle
      l'est, la corriger ; sinon, la retirer de l'arbre en faisant monter `express-rate-limit`.
   4. Ensuite, hors production : `vite`, `source-map-js`, `semver`.

   Préalable : contourner l'erreur interne de npm (`Cannot read properties of null (reading
'edgesOut')`) qui fait échouer `npm audit fix` et `npm update` sur ce dépôt, en régénérant le
   lockfile proprement, sans perdre aucune version figée.

2. **Monter la suite de l'API sur le poste de la passe** (PostgreSQL 17 + pgvector) pour
   éprouver localement un lot qui toucherait l'API ou la base.
3. **Doublons restants (jscpd)**, du plus gros au plus petit :
   - `db/corpus/notes.mjs` et `db/corpus/reconstruire.mjs` (41 lignes) ;
   - `apps/api/src/depots/corpus.ts` et `apps/api/src/malica/conseil/corpus.ts` (23 lignes) ;
   - `apps/api/src/malica/conseil/ask.ts`, deux blocs internes (22 lignes) ;
   - `apps/web/src/components/malica/continuer-avec-google.tsx` et
     `routes/_authenticated/onboarding.tsx` (24 lignes) ;
   - les écrans de la PME qui partagent des morceaux (`pme.echeances`, `pme.regler`,
     `pme.tva`, `pme.notifications`, `pme.bienvenue`) ;
   - le motif en zone de texte, recopié dans `tour/fiche-pme.tsx` et
     `tour/societes-archivees.tsx` ;
   - les épreuves `outils/epreuves/socle.mjs`, `outils/ouvrir-mon-cabinet.mjs`,
     `outils/epreuve-bout-en-bout.mjs` ;
   - `apps/api/src/logo-de-l-organisation.ts`, `photo-de-profil.ts`, `captures-du-guide.ts`.
4. **Performance et robustesse** : mesurer le temps des requêtes les plus appelées sur la base
   peuplée des épreuves, chercher les lectures répétées (N+1) et les index manquants, et
   proposer chaque index en **migration nouvelle**, mesure avant/après à l'appui.
5. **Passage d'une page à l'autre** : mesurer le poids de chaque route chargée à la demande
   et le temps de rendu des écrans les plus fréquentés ; vérifier états de chargement,
   d'erreur et retour arrière écran par écran.
6. **Parcours sans épreuve de bout en bout** : les sections de la tour, les commissions du
   cabinet et l'export complet vers chaque logiciel cible ont des tests unitaires, mais pas de
   parcours navigateur.
7. **En-tête sans accents** : `routes/_authenticated/pme.notifications.tsx` (commentaire
   seulement).

### Question ouverte pour le dirigeant

- « rattle » : aucun outil de ce nom n'existe dans le dépôt ni sur le poste de la passe. Rien
  n'a été installé. À préciser : de quel outil s'agit-il ?
