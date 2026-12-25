# La carte des écrans et des parcours

Relevée le 25 décembre 2026, première passe nocturne du refactor (`REFACTOR_LOG.md`). Chaque
ligne reprend l'en-tête du fichier de la route (`apps/web/src/routes/`), qui fait foi : si un
écran change de rôle, c'est son en-tête qu'on corrige, puis cette carte.

Trois espaces, une seule application web (et la même en coque Android) :

- **la PME** — le dirigeant et les personnes de sa société, sous `/pme` ;
- **la comptabilité** — le cabinet et ses comptables, sous `/cabinet` ;
- **la tour** — les opérateurs d'ALGORIA Factory, sous `/tour`.

Une route marquée _redirection_ ne montre rien : c'est une ancienne adresse gardée pour qu'un
favori, un courriel ou une notification qui y mène encore ne tombe pas sur une page vide. Elle
n'est **pas** un orphelin : la supprimer casserait ces liens. Une route marquée _web seulement_
vend quelque chose et n'entre pas dans l'application Android (règle de Google Play,
`COMMERCE` faux dans la coque).

## Les portes communes

| Adresse              | Ce qu'elle fait                                                                 |
| -------------------- | ------------------------------------------------------------------------------- |
| `/`                  | _redirection_ vers la connexion (`/auth`), ou vers `/pme` dans la coque Android |
| `/auth`              | créer son accès, se connecter, demander un nouveau mot de passe                 |
| `/confirmer-adresse` | confirmer son adresse, depuis le lien reçu par courriel                         |
| `/reinitialiser`     | poser un nouveau mot de passe, depuis le lien reçu par courriel                 |
| `/invitation`        | rejoindre une société ou une comptabilité depuis un lien d'invitation           |
| `/office`            | choisir un espace après la connexion                                            |
| `/onboarding`        | la bienvenue, la reprise, puis la création de l'organisation                    |
| `/mon-espace`        | l'espace de la personne, indépendant de toute société                           |
| `/confidentialite`   | la politique de confidentialité publique (exigée par Google Play)               |

## L'espace de la PME

| Adresse                        | Ce qu'il fait                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------ |
| `/pme`                         | l'accueil : ce qui attend le dirigeant, ses dossiers et ses pièces récentes    |
| `/pme/bienvenue`, `/pme/suite` | l'arrivée du dirigeant, en deux écrans                                         |
| `/pme/capturer`                | de la photo à la pièce, une question par écran                                 |
| `/pme/a-lire`                  | choisir, parmi les pièces prises, celles qu'on fait lire                       |
| `/pme/piece/$pieceId`          | la fiche d'une pièce : lecture citée, règlement, suivi                         |
| `/pme/list`                    | la bibliothèque : tout ce que la société a rangé                               |
| `/pme/dossier/$type`           | un des sept dossiers de la société                                             |
| `/pme/coffre`                  | ce que le dirigeant garde pour lui, invisible à la comptabilité                |
| `/pme/regler`                  | « Mon cabinet » : les pièces retournées par le cabinet, avec leur motif        |
| `/pme/notifications`           | « Mon cabinet » : tout ce que le cabinet a dit, lu ou non                      |
| `/pme/comptabilite/$cabinetId` | le dossier d'une comptabilité qui suit la société                              |
| `/pme/tva`                     | la TVA du mois : encaissée, récupérée, reversée                                |
| `/pme/charges`                 | les charges de la période par famille, écarts signalés                         |
| `/pme/echeances`               | les dates qui viennent, annoncées à l'avance                                   |
| `/pme/fiche`                   | la situation fiscale, lue sur la carte d'identification                        |
| `/pme/malica`                  | converser avec Malica                                                          |
| `/pme/reglages`                | les réglages de la société                                                     |
| `/pme/bouton-plus`             | réglages › ce que propose le bouton +                                          |
| `/pme/societe-en-plus`         | ajouter une société                                                            |
| `/pme/payer/$paiementId`       | _web seulement_ — choisir comment régler en ligne                              |
| `/pme/societes`                | _redirection_ vers `/pme` consolidé sur toutes les sociétés (retiré le 6 déc.) |

## L'espace de la comptabilité

| Adresse                                                    | Ce qu'il fait                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `/cabinet`                                                 | « Aujourd'hui » : la journée de la comptabilité                         |
| `/cabinet/arrivee`                                         | l'arrivée d'une comptabilité nouvelle                                   |
| `/cabinet/clients`                                         | la page unique des clients                                              |
| `/cabinet/bibliotheque`                                    | les clients en cartes                                                   |
| `/cabinet/dossier/$clientId`                               | la synthèse d'un client                                                 |
| `/cabinet/pieces`                                          | les pièces reçues                                                       |
| `/cabinet/piece/$pieceId`                                  | la revue d'une pièce : superviser, valider, retourner                   |
| `/cabinet/propositions`                                    | les écritures proposées par le Socle, validées en masse                 |
| `/cabinet/demandes`                                        | ce que les sociétés clientes demandent                                  |
| `/cabinet/journal`                                         | le journal du jour d'un client                                          |
| `/cabinet/rapprochement`                                   | le rapprochement bancaire                                               |
| `/cabinet/immobilisations`                                 | le registre des immobilisations et des amortissements                   |
| `/cabinet/stocks`                                          | la valorisation des stocks, mouvement par mouvement                     |
| `/cabinet/cours`                                           | les cours de change                                                     |
| `/cabinet/export`                                          | les écritures d'un client vers son logiciel comptable                   |
| `/cabinet/echeances`                                       | le calendrier de tous les mandats                                       |
| `/cabinet/notifications`                                   | ce que les dossiers ont fait savoir au cabinet                          |
| `/cabinet/conseil`                                         | ce que Malica n'ose pas envoyer seule, et le corpus qu'elle cite        |
| `/cabinet/pv`                                              | le procès-verbal de réunion, rédigé par Malica, arrêté par le cabinet   |
| `/cabinet/pilotage`                                        | les indicateurs de production                                           |
| `/cabinet/lecteurs`                                        | les lecteurs spécialisés (fabrique de recettes)                         |
| `/cabinet/honoraires`, `/cabinet/facture/$factureId`       | les honoraires et leurs factures                                        |
| `/cabinet/profil`, `/cabinet/reglages`                     | réglages : le profil, la comptabilité et ce qu'elle délègue             |
| `/cabinet/equipe`, `/cabinet/roles`                        | réglages : qui porte quoi, et les droits de chaque rôle                 |
| `/cabinet/regles`, `/cabinet/plan`                         | réglages : les règles comptables (R10) et le plan comptable             |
| `/cabinet/calendrier`, `/cabinet/integrations`             | réglages : le calendrier des échéances, les clés d'API                  |
| `/cabinet/abonnements`                                     | _web seulement_ — l'abonnement de chaque société cliente                |
| `/cabinet/payer/$paiementId`, `/cabinet/regler/$factureId` | _web seulement_ — payer la facture Malica, y compris depuis le courriel |
| `/cabinet/mise-en-route`                                   | _redirection_ vers `/cabinet` (écran retiré le 8 novembre)              |

## La tour d'ALGORIA

| Adresse                     | Ce qu'il fait                                                           |
| --------------------------- | ----------------------------------------------------------------------- |
| `/tour`                     | _redirection_ vers la liste des cabinets (`/tour/cabinets`)             |
| `/tour/cabinets`            | les cabinets clients                                                    |
| `/tour/cabinets/$cabinetId` | un cabinet                                                              |
| `/tour/pme`                 | les PME et leurs abonnements                                            |
| `/tour/$section`            | une section de réglage de la plateforme (plafonds, factures, licences…) |

## Les parcours, de bout en bout

Ces parcours enchaînent les écrans ci-dessus. Ils décrivent ce que le code fait aujourd'hui ;
une règle métier ne se change pas ici, elle se décide avec le dirigeant.

**Le dirigeant de PME.** Il crée son accès (`/auth`), confirme son adresse
(`/confirmer-adresse`), crée sa société (`/onboarding`), puis découvre l'accueil
(`/pme/bienvenue`, `/pme/suite`, `/pme`). Au quotidien : il prend une pièce en photo ou dépose
un PDF (`/pme/capturer`), choisit ce qu'il fait lire (`/pme/a-lire`), ouvre la fiche de la pièce
(`/pme/piece/$pieceId`). Quand le cabinet retourne une pièce, il la retrouve dans « Mon cabinet »
(`/pme/regler`, `/pme/notifications`). Il suit sa TVA, ses charges et ses échéances
(`/pme/tva`, `/pme/charges`, `/pme/echeances`), et confie son dossier à une comptabilité
(`/pme/comptabilite/$cabinetId`).

**Une personne invitée dans une société ou un cabinet.** Elle ouvre son lien (`/invitation`),
crée son accès ou se connecte, puis arrive dans l'espace qui l'a invitée (`/office`).

**Le comptable.** Il crée son accès et sa comptabilité (`/auth`, `/onboarding`,
`/cabinet/arrivee`), invite ou reçoit ses clients (`/cabinet/clients`), puis travaille sa
journée depuis « Aujourd'hui » (`/cabinet`) : revue des pièces (`/cabinet/pieces`,
`/cabinet/piece/$pieceId`), validation des écritures proposées (`/cabinet/propositions`),
journal, rapprochement bancaire, immobilisations, stocks, et enfin l'export vers le logiciel du
client (`/cabinet/export`). Il facture ses honoraires (`/cabinet/honoraires`) et règle ses
paramètres dans les Réglages (profil, équipe, rôles, règles, plan comptable, calendrier,
intégrations).

**L'opérateur d'ALGORIA.** Il voit les cabinets et les PME clients (`/tour/cabinets`,
`/tour/pme`) et règle la plateforme section par section (`/tour/$section`) ; chaque réglage
exige un motif, gardé au journal.

## Ce qui éprouve ces parcours

- `apps/web/e2e/pme.spec.ts`, `pme-arabe.spec.ts` — le parcours du dirigeant dans un navigateur
  de téléphone (accueil, ajout de pièces, dossiers, réglages, pièce retournée) ;
- `apps/web/e2e/cabinet.spec.ts`, `cabinet-arabe.spec.ts` — la journée du comptable (clients,
  écriture proposée validée, demande refusée avec motif, échéances, notifications, honoraires,
  invitation) ;
- `outils/epreuves/*.mjs` — les mêmes parcours par l'API : entrée en relation, mandats et
  invitations, file du cabinet jusqu'à l'export, honoraires, mise en route et PV, hors ligne.

Les deux familles tournent en CI (job `epreuves` de `.github/workflows/ci.yml`). Ce qui n'a
pas encore d'épreuve de bout en bout est listé dans `REFACTOR_LOG.md`, au chapitre des nuits
suivantes.
