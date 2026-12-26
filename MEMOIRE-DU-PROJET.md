# Mémoire du projet — Malica Office

ALGORIA FACTORY SARL. Document de référence unique du projet, établi le 3 décembre 2026. Décideur : Wissem Barouni (CEO).

Ce document remplace toute la documentation antérieure : les documents du projet et ceux du dépôt sont fusionnés ici. Les documents du projet sont supprimés à la publication de ce document ; ceux du dépôt sont retirés par la branche `chore/docs-into-project-memory`, à fusionner (chapitre 10). Il dit ce qui est vrai aujourd'hui. Ce qui a été remplacé ou abandonné n'y figure pas ; les défauts corrigés gardent une ligne de preuve au chapitre 7.

Règles de lecture :
- Le code fait foi. En cas d'écart entre ce document et le code, le code a raison et ce document doit être corrigé.
- Une décision plus récente remplace une plus ancienne ; seule la version en vigueur est écrite.
- INCERTAIN signale un point non vérifiable ici, avec la manière de le vérifier.
- Ce document se tient à jour : toute nouvelle décision, tout défaut et toute mesure s'y écrivent, et nulle part ailleurs.

État au 2 décembre 2026. Référence de code : branche `feat/facturation-regle-simple`, HEAD `12aab63e`. Cette branche a 327 commits d'avance sur `main` (`d8f2695f`, lot B du 25/11) et rien n'est poussé. Tout ce qui est dit « livré » ci-dessous vaut pour la branche d'intégration. `main`, et donc tout serveur déployé depuis `main`, porte encore l'état du 25 novembre tant que la branche n'est pas fusionnée.

Les migrations sont citées par leur numéro (préfixe `20261231` abrégé quand le contexte est clair : `499000` = `20261231499000`). Sauf mention, une valeur « par défaut » est la valeur livrée en base ; une valeur réglée depuis en production n'est pas lisible d'ici (lire la table citée).

## Sommaire
1. Le produit aujourd'hui
2. Architecture et exploitation
3. Règles métier en vigueur
4. Registre des décisions en vigueur
5. Décisions à prendre
6. Défauts et écarts ouverts
7. Registre des défauts corrigés
8. Qualité : tests, mesures et recette
9. Lancement du 5 décembre 2026
10. Fichiers conservés dans le dépôt
11. Glossaire
- Annexe A. Chronologie condensée
- Annexe B. Registre des remarques d'interface de la PME

## 1. Le produit aujourd'hui

Malica Office est la suite comptable d'ALGORIA FACTORY pour les PME et leurs experts-comptables, avec l'assistant Malica. Elle repose sur deux cerveaux : le Socle, déterministe, qui calcule, juge et propose les écritures ; Malica, qui lit, explique et cite, mais ne calcule jamais et ne rend aucun verdict comptable ou réglementaire (règles R2 et R3 d'`AGENTS.md`, test `l-ia-ne-rend-pas-de-verdict.test.ts`). Marché : Tunisie uniquement (décision du 28/11).

Trois espaces : la PME, la comptabilité (le cabinet ; « Cabinet » s'affiche « Comptabilité » à l'écran depuis le 19/10) et la Tour (l'opérateur ALGORIA). Une coque Android embarque l'espace PME.

### 1.1 Offres et paliers

Les offres de Malica Office en base sont Basic, Solo, Team et Premium. Les paliers commerciaux ALGORIA (Foundation, Compliance, Governance, Sovereign) n'existent pas dans le code de Malica Office.

Grille en vigueur à la source, valable depuis le 19/10/2026 (migration `20261022090000`, table `ref.offres`, verrouillée contre toute réécriture par `394700`) :

- Basic : 9 DT HT par mois, 30 lectures, une société, aucune place en plus.
- Solo : 19 DT HT, 70 lectures, une société, aucune place en plus.
- Team : 34 DT HT, 140 lectures, une société, 2 places incluses, place en plus à 8 DT HT (+40 lectures), sans plafond de places.
- Premium : 59 DT HT, 140 lectures par société (280 pour les 2 sociétés incluses), 4 places incluses, place en plus à 8 DT HT (+40 lectures), société en plus à 29 DT HT (+140 lectures), sans plafond de sociétés.
- Une place « Comptable interne » est incluse dans chaque offre dès Basic, hors places payantes (`ref.offres.places_comptable_incluses`).
- Recharges de lectures (`20261022120000`, sans expiration depuis `20261022410000`) : 10, 25, 45 ou 70 lectures pour 5, 10, 15 ou 20 DT HT.
- Abonnement annuel : ouvert, deux mois offerts ; report d'un mois des lectures non consommées (`plateforme.reglages_abonnement`, semé le 19/10, `20261022180000`).
- Le cabinet paie au prix public, sans remise ; rien ne lui est facturé pour lui-même.
- TVA 19 % et droit de timbre de 1 DT, lus dans le pack fiscal à la date de début de la période (voir 3.3).
- Coût d'une lecture mesuré à 0,040 TND au 11/10, soit une marge de 81 à 87 % selon l'offre (revue du 02/12 ; à remesurer).

La grille peut être republiée depuis la Tour (`grille_publier`) avec préavis ; une grille publiée en production après le 19/10 n'apparaît pas dans le dépôt. INCERTAIN en production : `select * from ref.offres order by code, effective_from`.

La licence porte l'offre et ses places, au-dessus des sociétés (`facturation.licences`, `licence_organisations`, quota commun lu par `facturation.droits_v`). Rôles d'une licence : titulaire (propriétaire principal, une personne), propriétaire sur place payée, utilisateur. Le dirigeant et l'expert n'occupent aucune place ; une même personne dans deux sociétés du groupe occupe une place.

### 1.2 Espace PME

- Inscription, connexion, mot de passe oublié (réponse toujours 202), confirmation d'adresse, mot de passe de 12 caractères au moins (`apps/api/src/app.ts`, routes `/auth/*`, limites de débit par adresse et par compte).
- Écran « arrivée » mémorisé par compte, côté serveur (UX-06 / ONB-30, migration `497000`). Les comptes existants ne sont pas rattrapés : un titulaire dont le dossier est encore vide le revoit une fois.
- Création de société : le matricule fiscal reste facultatif à l'inscription (`public.identifiant_verifier` rend vide si absent), mais le paiement en ligne exige matricule et adresse complets (`paiement_cgv_accepter`, `20261231310000`). Une seconde société n'est possible qu'avec une offre multi-sociétés (`create_organization`, refus `offre_multisociete_requise`, `20261228110000`) ; dans l'inclus de l'offre elle rejoint la licence du dirigeant avec trace d'audit ; au-delà, l'écran `/pme/societe-en-plus` exige la case d'acceptation du prix (refus `supplement_a_accepter`).
- Un matricule, une société : la base refuse deux organisations actives au même matricule complet (`un_matricule_une_societe`, `20261022290000`).
- Capture : scanner web et natif, plusieurs pages, file hors ligne en IndexedDB rejouée avec recul (`apps/web/src/lib/hors-ligne/`). La destination (société ou privé) se choisit avant la lecture. Empreinte SHA-256 à la réception, doublon signalé (`doublon_de`). Aucun binaire en base : les pièces sont sur disque (`/pieces/<tenant>/<piece>`).
- Dossier et bibliothèque : bibliothèque en cartes par mois, recherche, export ZIP + Excel (les pièces privées ne sont pas incluses), impression.
- Coffre (« Mon espace ») : pièces personnelles de leur auteur, invisibles à la comptabilité mandatée (RLS, `20261018100000`, `20261018103000`) ; rayons renommables (`480000`) ; gestes « Mettre dans la société » et « Supprimer ». La transmission au comptable est un geste séparé.
- Suppression : libre avant transmission ; après réception, accord du destinataire et motif obligatoire (`490000`).
- La PME ne voit jamais les écritures dès qu'une comptabilité est engagée (`20261205092600`).
- Factures de son abonnement, page de paiement, solde créditeur affiché.

Lecture des pièces (OCR) et refus :

- Chaîne en production : couche texte du PDF, puis OCR CPU (service `infra/ocr`, moteur ONNX PP-OCRv5 par défaut, PaddleOCR pour la relecture lourde), puis modèle de vision Qwen (`qwen-vl-ocr-2025-11-20`) en rattrapage ; le moteur de preuve « Sudoku d'abord » (`20261202100000_le_sudoku_d_abord`, `ref.lecture_sans_ia`) ; la désignation par un modèle Anthropic en principal, DeepSeek en repli, et le Sudoku seul quand les deux budgets sont épuisés (`20261202090000`, `apps/api/src/malica/lecture/designation.ts`). Le modèle ne voit jamais l'image : il désigne des positions dans le plan de jetons.
- Relecture des cellules active (`lecture.relecture_cellules`, `20261231280000`). Relecture de nuit livrée coupée (`lecture.relecture_nuit`, `20261118100000`), défaut du pack « active » depuis `20261231693100` : la tour seule l'ouvre. Tant qu'elle retient ce réglage ou `lecture.zones_ia`, l'écran du cabinet dit « coupée » (`app.retenu_par_la_tour`, `20261231693200`).
- Contrôles du Socle (huit, dont `sens_de_la_piece`), verdict le plus grave motivé, proposition d'écriture serveur.
- Compteur de lectures : `public.lecture_autorisee` avant tout appel de modèle, `public.lecture_consommer` en dernier geste (`apps/api/src/malica/lecture/read-flow.ts`). Une lecture qui échoue ne se facture pas. Le plafond arrête la lecture, jamais la capture.
- Refus de lecture nommés : `piece_deja_lue`, `plafond_atteint`, `piece_personnelle`, `licence_suspendue`, `organisation_sans_licence`, `licence_<statut>` (`20261019150000`). Le refus est inscrit au journal (`lecture.refusee`), rendu en HTTP 403 et affiché (`lecture-refusee.tsx`, liste, coffre, fiche de pièce).
- Une lecture vide (aboutie mais sans valeur lue) consomme du quota (OCR-28, statu quo décidé le 02/12).
- La date manuscrite acceptée reste « à vérifier par le cabinet » (OCR-40 / OCR-32).
- Règle stricte du moteur Rust conservée (décision du CEO) : trois pièces du jeu fictif restent à saisir à la main (norvaline/004, norvaline/005, algoria/045).
- Mémoire d'apprentissage des corrections (OCR-15) : n'existe pas ; prévue après le lancement.
- La retenue à la source non lue se choisit au crayon dans la liste des taux du référentiel, jamais en montant libre (`ref.retenues_au_reglement`, libellés traduits `498000`).

Mesures de lecture (banc de 411 pièces fictives, sans modèle) : 309 pièces prouvables au plafond mesuré le 24/11, 0 valeur fausse (283 prouvées par le moteur seul le 08/11, 304 après le plan de gains du 08/11) ; 80 pièces lues sans aucun modèle par la chaîne de production (24/11). Une seule pièce réelle au banc ; l'arabe reste faible. Rien n'est mesuré sur de vraies pièces avec la clé du désignateur (ligne hors périmètre du GO).

### 1.3 Espace comptabilité (cabinet)

- Entrée en relation : la société invite sa comptabilité (`20261221100000`) ; l'acceptation pose le mandat actif. Un seul mandat actif par société (`un_mandat_actif_a_la_fois`, refus `refus.mandat.un_seul_actif`). Seule la PME active un mandat ; révocation motivée (`mandat_revoquer`). L'invitation d'un confrère est en français seul (ONB-10, décision du 02/12, aucun code à écrire).
- Accès par société : le mandat ouvre les pièces partagées (`vis = 'partage'`) de la société, à travers `app.engaged_orgs()`. Le mandat sur les pièces garde l'accord du dirigeant.
- Propositions d'abonnement : règle décidée le 25/11 (D1·25/11) : la comptabilité agit seule quand elle paie et le dirigeant est notifié ; son accord n'est requis que s'il paie ou perd ce qu'il paie. État du code : l'affectation et la montée sont livrées ; la baisse attend encore l'accord du dirigeant (`acces_changer_offre`, 396500) ; l'ajout d'un espace par la comptabilité n'a pas de porte. La prise en charge prend effet au prochain renouvellement (règle 6 du 28/11, voir 3.1). Une proposition sans réponse est rappelée à 7 jours et périme à 30 jours (paramètres en base, `397965`, valeurs confirmées par le CEO le 30/11, décision D15).
- Propositions d'écriture : écran `cabinet.propositions`, validation en masse par client, seuils de confiance du cabinet en base ; « Forcer » contre-passe puis réimpute, jamais de modification (R7). « À valider » et « écriture prête » restent deux notions séparées (CAB-49).
- Écritures : une seule écriture vivante par pièce, nature pièce/règlement, équilibre différé (`20261022510000`), règlement à deux lignes datées, retenues à la source (`20261022200000`), immobilisations, FEC des écritures transmises, journal du jour, PV publiés avec accusé de réception, échéances et reports réservés à l'expert.
- Comptable interne : sans comptabilité externe, il tient les livres ; avec un mandat externe actif, il ne prépare ni ne valide (`20261222090000` à `110000`).
- Notes d'honoraires : codées, éteintes (`20261213090000`, interrupteur `notes_honoraires`).
- Relevé mensuel de la comptabilité et paiement : voir 1.6.

Comptabilité par matricule (décision du 24/11) : un matricule fiscal correspond à un seul dossier comptable (un grand livre, une déclaration de TVA, un bilan) et le titulaire n'est pas touché. État du code : la règle tient par `un_matricule_une_societe` ; le modèle « dossier fiscal » regroupant des boutiques (`identity.dossiers_fiscaux`) n'est pas codé ; aucune notion de boutique n'existe à l'écran. Les trous de la revue du 24/11 réglés sur la branche : facture figée (T1), société facturée désignée en un seul endroit (T5), descente refusée dite au titulaire (T6), licence choisie explicitement (T8), invariants du titulaire testés (T10), société archivée non comptée (T4). T2 (licence suivie par deux cabinets) et T3 (périodes recalculées au nombre de sociétés du jour) sont déclarés périmés par la règle simple du 28/11 (décision du 02/12) : une période payée fige son compte. Limite qui reste au code : aucune contrainte n'empêche deux accès de comptabilité sur deux sociétés d'une même licence (`acces_repondre` n'a pas le garde d'`acces_proposer`, constats R-08 et N5) ; `periodes_v` plafonne la somme par `LEAST`. Restent partiels : rattachement audité mais non notifié (T7), facture d'un cabinet sans matricule par le chemin du virement (T9).

### 1.4 La Tour (opérateur)

- Principe : la Tour voit des compteurs et des métadonnées, jamais des papiers (`app.is_platform()`, `20261019090000`). La réquisition de contenu exige deux signatures (`app.plateforme_requise`). Exception décidée le 05/11 : l'accès total d'un opérateur (motivé, daté, journalisé côté ALGORIA, `20261129090000`) ; aucune trace n'est lisible par le client.
- Clients : page PME unique avec filtres et recherche (`tour.pme.tsx`), fiches cabinet (`tour.cabinets.*`), consultation motivée d'un client, journal, gabarits, opérateurs et catalogue (`410100`). Pas d'export de la liste des clients (TOU-02, décision du 02/12).
- Sociétés : archiver (motif obligatoire, `plateforme_organisation_archiver`) et réactiver (`public.plateforme_organisation_reactiver`, `499700`), dans une section « Sociétés archivées » de la page PME. Règles en 3.7.
- Paiements : réglage unique du prestataire de paiement et de l'émetteur (TOU-09 : un seul réglage global, aucun code à écrire) ; « Relevés à encaisser » (virement au montant exact, `virement_encaisser`) ; virement d'un autre montant constaté (`virement_constater`, `397810`) ; prolongation motivée d'une demande due (`demande_prolonger`, `397800`) ; une société paie en ligne seulement, jamais par virement (décision du 11 décembre 2026, `667100` : `demande_regler_hors_ligne` et la famille `montee_a_regler` retirées) ; constat d'un paiement par la Tour (`paiement_constater`). Base neuve ou remise à zéro (`667300`) : l'essai de 14 jours décidé le 11 décembre 2026 est semé ; émetteur, banque, prestataire de paiement et ouverture de la facturation des sociétés ne se sèment pas (données réelles, dépôt public) et s'affichent dans « À traiter » (familles `reglage_manquant_*`) tant qu'ils manquent.
- Régularisation : file « à traiter » par familles (`plateforme.a_traiter`) : paiements reçus dont l'effet a échoué (`a_regulariser`), blocages de facturation rejouables (`facturation.blocages`, `facturation_rejouer`), échéances hors fenêtre (`echeances_hors_fenetre`, `397830`), dossiers fermés impayés, sociétés sans licence (porte `plateforme.licence_ouvrir`, `398140`, voir 3.7).
- Seuils d'alerte de la Tour (valeurs confirmées par le CEO le 30/11, décision D16 ; paramètres en base, `397900` à `397970`) : courriel décidé mais retenu, alerte à 60 minutes ; notifications de paiement rejetées, alerte à 5 par 60 minutes.
- Soldes créditeurs (licences et comptabilités) et leur remboursement (`solde_rembourser`, référence et motif).
- Avoirs : émis à la main depuis la Tour (`plateforme.avoir_emettre`, `394600`), raison obligatoire, lien à la facture d'origine, série propre, trace nominative ; double validation disponible, éteinte par défaut. Aucun avoir automatique.
- Réglages : grille et préavis de prix, fiscalité datée (`plateforme.fiscalite_publier`, saisie et contrôle à l'écran `398300`), délais (essai, renouvellement, relevé, lien de paiement), série et mentions des factures, réglages d'IA et de relecture, interrupteurs de fonctions.
- Suspendre et reprendre un client (`plateforme.interventions`), accorder des lectures (`plateforme.accorder_lectures`), réclamations.

### 1.5 L'assistant Malica et le conseil fiscal

- Assistant « Parler à Malica » : `POST /malica/assistant` (flux SSE), outils en lecture seule sur le dossier, garde des chiffres (aucun chiffre non vérifié n'entre dans un calcul ou une écriture), outil final `conclure_reponse`, DeepSeek en repli dans la même boucle. Débit par personne : 10 questions par minute, 200 par jour (`plateforme.assistant_debits`, `20261210100200`). Plafond propre de 150 USD par mois, valeur de départ en base (`20261209090000`). Registre des questions `agents.assistant_questions`.
- Malica répond toujours (`20261212110000`, `20261212110100`, réglage de la Tour `20261212110300`) : trois niveaux, établi, à confirmer, sans texte. Un avis qui engage le dossier d'une société suivie s'affiche en entier, marqué « à confirmer », et part à la comptabilité ; si l'envoi échoue, la réponse reste et Malica dit de la faire confirmer. Au niveau « sans texte », un chiffre tiré de la mémoire du modèle est marqué « non vérifié » et n'entre jamais dans un calcul ni une écriture (M-9, réglage par défaut ; le CEO peut choisir de le retenir jusqu'au retour de l'expert). Un montant du dossier sans source est toujours retiré (R2).
- Garde des chiffres : règle en base (`plateforme.assistant_gardes`, 124 marques, nombres à décimales ou d'au moins 10 000), confirmée par le CEO le 11/11 ; liste à revoir avec un expert-comptable. Recherche sur Internet possible (`20261212130300`) : résultats non vérifiés, pages citées en liens, jamais dans un calcul.
- Banque de cas du conseil : vide de validations jusqu'à la production, où de vrais experts-comptables l'alimenteront (décision du 11/11).
- Avis de la comptabilité : `POST /malica/avis`. Le bouton « Demander l'avis » est désactivé avec « Déjà transmise » une fois la réponse déposée ; un fil rouvert plus tard garde le bouton actif jusqu'au clic, accepté pour l'après-lancement (AST-03).
- Conseil fiscal cité : `POST /malica/conseil-cite`, recherche hybride sur le corpus juridique tunisien (`legal.*` : 11 440 articles, 16 183 versions, 31 863 fragments vectorisés, mesurés le 04/10), encodeur Qwen (`alibaba/qwen3.7-text-embedding`, 1 024 dimensions, `apps/api/src/malica/conseil/corpus.ts`), 29 règles de rédaction (`les-29-regles.json`, corpus tunisien seul), chaque affirmation citée à son article et à sa version datée. Épreuve `epreuve-conseil.json` : 19 questions et 5 pièges.
- L'erreur serveur de l'outil `conseil_fiscal` (AST-01) n'est pas tranchée : causes possibles lisibles dans le code (variables `QWEN_*` absentes, encodeur injoignable, plafond du mois). Pour trancher : lire au pilote le journal `[assistant] outil conseil_fiscal en échec`.
- `POST /malica/carte` et `/malica/pv` appellent un modèle sans quota ni journal de débit (constat RC-4, toujours présent).
- Plafonds de dépense d'IA en base : par organisation (`plateforme.reglages_ia`, 10 USD par mois à l'origine), désignation Anthropic 500 USD par mois civil dont au moins 350 USD gardés pour la lecture, DeepSeek 20 USD par mois. Valeurs de départ, réglables en Tour.

### 1.6 Facturation et paiement

État livré sur la branche (règles détaillées en partie 3) :

- Aucune facture avant le paiement (D7 du 25/11 : une TVA sur une facture non encaissée est exclue). Le robot quotidien pose une demande à payer (`du_a_payer`) ; la facture naît réglée au paiement (`facture_payee_produire`, `397000`). Aucun chemin ne crée une facture impayée (`aucun-chemin-ne-cree-une-facture-impayee.test.ts`) ; les anciennes portes d'émission sont supprimées (`398180`).
- Un paiement = une facture = une période = un timbre (`periode_ouvrir`, `395200`). La période payée fige ses places et sociétés (`periodes_payees`, `395000`).
- Règlement (DEC-FAC-16, 06/12) : plusieurs paiements ouverts d'une même licence se paient d'un geste par un paiement `reglement` chiffré par la base ; une facture, une ligne par opération, un timbre (`20261231650600`). Un paiement seul garde son chemin.
- Renouvellement PME : courriel à la date anniversaire avec un lien Malica qui ouvre une session de paiement neuve ; non payé dans le délai (14 jours par défaut, bornes 1 à 90), le dossier ferme sans facture ni dette ; un paiement le rouvre.
- Comptabilité (lot B, L-B) : un relevé non fiscal du mois écoulé naît le 1er (lignes figées, `releves_cabinet`, `370000`) ; la facture naît au paiement. Blocage des nouvelles affectations à 14 jours, suspension des abonnements qu'elle paie à 30 jours (bornes 1 à 90 et 1 à 180). Un relevé ne se paie qu'une fois (`refus.paiement.deja_regle`).
- Recharge payée : facture propre, née réglée, un timbre, rattachée à la licence, même sur une licence payée par une comptabilité (`facture_de_recharge`, `397940`, R-04). Les factures suivent la licence (R-01).
- Solde créditeur : tout argent reçu non imputé (second lien payé, `paiements_en_double`) est déduit de l'échéance suivante de la licence ; le solde d'une comptabilité se rembourse.
- Résiliation : la porte existe en base et dans le contrat (`public.abonnement_resilier`, méthode `resilierAbonnement`, annulable) ; aucun écran PME ne l'appelle (DAP-FAC-10). Licence suspendue jamais facturée (`391000`).

Moyens de paiement (`facturation.prestataires_paiement`, en table) :

- Flouci : paiement en ligne (`generate_payment`, `verify_payment`, `20261228120000`, `apps/api/src/paiement/prestataires.ts`). Notification signée HMAC-SHA256, fenêtre de 300 s, 120 appels par minute, 64 ko, puis réinterrogation de Flouci (`notification-flouci.ts`, P-WH) ; idempotence (unique `(prestataire, reference)`, P-IDEM). La page Flouci se ferme avec notre lien (`session_timeout_secs` = `lien_valide_minutes`, 60 par défaut, bornes 5 à 10 080, P-SESS). Pilote en bac à sable seulement ; aucun paiement réel mesuré (PAY-02 hors périmètre du GO).
- Un « payé » d'un prestataire qui fait entrer de l'argent ne s'inscrit que par la porte de l'API (`public.paiement_constat_de_l_api`, rôle `malica_api`) ou par la Tour (`398500`).
- Virement : inscrit à la Tour (relevé ou demande due), par toute personne de la Tour, sans seconde validation (D10 du 25/11).
- Hors ligne : prestataire `hors_ligne` (jamais choisi pour le paiement en ligne), même chemin que le paiement en ligne (`397800`).
- ClicToPay : adaptateur présent (`register.do`, `getOrderStatusExtended.do`), sans notification entrante ni délai de session (confirmation par relecture seule), jamais éprouvé contre le service réel (P-CTP, N11) ; garder le délai du lien au-dessus de la durée de sa page. En attente de l'accord du prestataire (décision du CEO).
- Prélèvement automatique : absent. Aucun adaptateur ne sait débiter sans le client ; le drapeau `debit_automatique` est faux partout, donc la recharge automatique est inerte (P-REC, N12). Décision D4 du 25/11 : rien maintenant, configuration le jour où l'API « Recurring Payments » de Flouci sera ouverte au compte ALGORIA (portefeuille Flouci seulement, carte « bientôt », relances 1/3/7 jours, annulation après la troisième ; INCERTAIN : activation du compte, modification du montant d'un abonnement).

Factures : PDF au gabarit ALGORIA en français, anglais et arabe ; courriel brandé à chaque facture de PME (genre `facture.emise.pme`) ; réimpression aux coordonnées du jour et renvoi limité à une fois par 24 h (`210000`). Série, forme et mentions en 3.2.

### 1.7 Notifications et relances

- Moteur unique `notif.emettre` (`20261226160000`) : quatre verrous (droit, cadence, silence de 21 h à 7 h au fuseau du destinataire, doublon), préférences, diffusions, gabarits en base, remise par Brevo en trois temps. Sans clé Brevo, rien ne part et le tour se met en erreur visible.
- Courriels transactionnels : ils ne se perdent pas en silence (`397850`) et se repostent en cas d'échec. Seuls les courriels de facture et de paiement passent outre les préférences de la personne ; avis d'échéance, relevé, impayé et tout autre courriel les respectent (décision D14 du CEO, 30/11 ; réglage par catégorie `notif.categories_courriel`, `facture_paiement` et `avis_de_service`, porte `plateforme.transactionnel_regler`, `398130`). INCERTAIN : la demande de paiement (`abonnement.a_payer`) et les courriels de relevé sont rangés en « avis de service » ; à confirmer par le CEO.
- Avis de l'abonnement (`notif.prevenir_les_abonnements`) : demande à payer, fermeture proche, fermeture, essai « fin proche » et « fin », descente refusée, relevé, attributions fermées, suspension proche, suspendu, facture réglée (le reçu).
- Échéances fiscales : rappel une fois par jour à l'approche (`l-echeance-qui-approche-se-dit-une-fois-par-jour.test.ts`).
- Relances d'impayé : supprimées (`a_relancer_v`, `notif.relancer_les_impayes`, `paliers_impaye` retirés par `398180`) puisqu'aucune facture impayée n'existe plus. L'impayé se traite par la fermeture du dossier (PME) ou par le blocage puis la suspension (comptabilité).
- Notification push : non livrée.

### 1.8 Mobile

- Coque Capacitor Android `com.algoriafactory.malica` (« Malica Office »), bundle web embarqué, publiée sur la piste interne de Google Play (`android.yml`, étiquette `android-v*`, versionCode = numéro d'exécution + 2). Jeton long de 30 jours ; le serveur répond 426 sous `CLIENT_MIN_VERSION` et la coque affiche « mettez à jour ».
- Mise à jour en vol par Capgo (canaux `staging`, `pilote`, `production`, étiquette `web-v*`, `ota.yml` qui attend la CI verte). Les émulateurs de la CI ne s'inscrivent plus chez Capgo (`autoUpdate: false`, `statsUrl` vide quand `MALICA_COQUE_EMULATEUR=1`, PR #466). INCERTAIN : levée du blocage du plan Capgo (cycle du 4 décembre) ; vérifier dans la console Capgo avant toute mise à jour en vol.
- La coque ne vend rien : ni prix, ni offre, ni recharge, ni paiement, ni acceptation d'abonnement (`packages/socle/src/commerce.ts`, 403 « indisponible dans l'application », garde CI `outils/coque-sans-commerce.mjs`). Conséquence : la coque n'affiche ni l'essai ni sa fin ; la base refuse déjà les pièces et les lectures d'un dossier fermé. Elle n'invite que sur une place incluse (`20261023120000`).
- Les mises à jour en vol ne sont pas signées (constat de la revue du 02/12).
- Version du code : 0.2.133 (`package.json`, source unique du site et de la coque). Le pilote porte 0.2.133 (UX-27 : la 0.2.134 attendue n'existe pas sur la branche).

### 1.9 Langues

- Français, anglais, arabe ; l'application s'ouvre en français. L'arabe bascule le document en RTL (`apps/web/src/routes/__root.tsx`). Messages dans `packages/socle/src/messages-{fr,en,ar}.ts` et les dictionnaires par espace ; libellés métier dans `ref.labels`.
- Les textes anglais et arabes n'ont pas encore été relus par un locuteur natif : lancement maintenu, relecture dans la semaine (décision du 02/12). Les lignes de relecture arabe sont hors périmètre du GO.
- Le contraste AAA n'est pas atteint sur les textes secondaires (mesure d'une seule page) ; AA respecté.

### 1.10 Essai gratuit

Livré (PR #469, migration `20261231350000`, puis lot A `360000` ; points L-ESSAI et L-A de la vérification) : durée en jours réglée en Tour (`essai_jours`, 0 à 90, 0 par défaut, donc pas d'essai tant que la Tour ne le règle pas) ; règles complètes en 3.6.

## 2. Architecture et exploitation

### 2.1 Pile technique et dépôt

- Dépôt `ALGORIA-FACTORY/malica-office`, espace de travail npm : `apps/web` (React, Vite, TanStack Start, routage par fichiers, PWA), `apps/api` (Node.js 22, Express, `pg`), `packages/socle` (domaine pur, ne dépend que de `decimal.js` et `zod`), `packages/sudoku` (moteur de preuve en Rust compilé en WebAssembly, `malica_sudoku.wasm`), `db/` (migrations, exécuteur, registre, corpus), `infra/` (composition, déploiement, sauvegarde, OCR, Google Cloud), `android/`, `contrat/`, `outils/`.
- Ports : 8080 (web), 3000 (API). Version racine 0.2.133.
- Règles d'architecture R1 à R12 d'`AGENTS.md`, tenues par des tests (domaine pur, zéro hallucination, Malica appelle sans calculer, zéro constante réglementaire en dur, un moteur pour N juridictions, isolation par la base, correction par écriture nouvelle, modèle = donnée, rien de mort avec `knip`, défaut visible et surchargeable, migration reproductible, ni orphelin ni doublon ni littéral en base).
- Le dépôt GitHub est public alors qu'il contient le dossier d'invention et le moteur (urgence de la revue du 02/12). INCERTAIN : visibilité actuelle, à lire par `gh repo view`.

### 2.2 Base de données

- PostgreSQL 17 avec pgvector, pgcrypto, btree_gist. Image `pgvector/pgvector:1.0.0-pg17-trixie`, recopiée à l’octet près sur GHCR (`malica-postgres`, job image-postgres de ci.yml) et figée par empreinte (sha256) depuis le 11/12/2026 ; serveurs, CI et bancs la tirent de GHCR, vérifié par infra/une-seule-image-postgres.test.mjs. La migration n'a jamais été mesurée sur la version exacte de PostgreSQL de production (hors périmètre du GO).
- 639 fichiers de migration au HEAD (`db/migrations`, tous `.sql`, 624 horodatages distincts : treize horodatages sont partagés par deux ou trois fichiers, départagés par le nom), la dernière étant `20261231499700_une_societe_archivee_se_retablit`. Ordre garanti par `db/ordre-des-migrations.mjs` (des migrations ont été renommées avec un horodatage postérieur, d'où des dates « futures » de décembre). Exécuteur `db/migrer.mjs` (table `app.migrations`, empreinte SHA-256 : une migration jouée ne se réécrit jamais). Migrations idempotentes et rejouables de zéro, reproductibilité gardée par `db/reproductibilite.mjs`, registre des objets par `db/registre.mjs`.
- Rôles : `malica_api` (non propriétaire, non superutilisateur, sans contournement de RLS, endosse `authenticated`) ; `malica_exploitation` (lecture de l'observabilité) ; `relecteur_de_nuit` (compte de service borné) ; le service `migrer` joue les migrations en superutilisateur et pose le mot de passe du rôle de l'API.
- Multi-tenant : clé `tenant_id` vers `identity.organizations`, RLS activée et forcée sur les tables métier (275 politiques au 24/11), fonctions `app.member_orgs()`, `app.engaged_orgs()`, `app.mandats_visibles()`, `app.has_org_role()`, `app.is_platform()`. Vues en `security_invoker`. Tests `isolation.test.ts`, `schema.test.ts`.
- Journaux en ajout seul (R7) : `audit.event_log`, `agents.agent_runs`, `audit.journal_plateforme`, `audit.journal_client`. Factures et lignes immuables (`394500`).
- Paramètres métier en base, datés, en ajout seul : `ref.offres`, `ref.recharges`, `ref.fiscal_parameters`, `ref.socle_params`, `ref.tva_rates`, `plateforme.reglages_*`.

### 2.3 API

- Contrat : `POST /rpc` (`apps/api/src/app.ts`, `rpc.ts`), contrat public `contrat/rpc.json` : 460 méthodes en 25 espaces (dont `facturation` 57, `tour` 101). Les méthodes réservées au serveur (`RESERVEES_AU_SERVEUR`, `app.exiger_origine_serveur()`) n'y figurent pas. Écritures des clients par 101 portes du `portier` seulement.
- Autres routes : `/auth/*`, `/pieces/:id/contenu` et miniature, `/exports/*`, `/impressions`, `/malica/*` (lectures, conseil, conseil cité, assistant, avis, carte, pv, briefing), `/notifications-de-paiement/flouci`, `/sante` et `/sante/profonde`.
- Limites de débit sur `/auth/*` et sur la notification Flouci ; aucune sur `/rpc` ni `/malica` (constat RC-5, toujours présent).
- Montants en entiers de millimes ou décimaux exacts, jamais en flottants ; le jour de toute facturation est le jour de la plateforme (`facturation.jour_de_la_plateforme()`, `398197`), pas celui de la session.

### 2.4 Moteur de lecture et de preuve

- Service OCR `infra/ocr` (FastAPI, ONNX PP-OCRv5 par défaut, PaddleOCR en option, poids vérifiés par SHA-256). Dans `infra/compose.yml`, il est décrit sous le profil `ocr` et ne démarre que si le profil est allumé dans le `.env` du serveur. Démarrage au pilote INCERTAIN ; vérifier `docker compose ps` sur la machine (voir DAP-INF-06).
- Sudoku : grilles en base (`ref.grilles`, `ref.grille_champs`, `ref.grille_preuves`), grille `facture` seule en production, dictionnaire de concepts, garde `ref.champs_hors_dictionnaire()`. Règle « zéro faux » d'abord.
- Sortie du moteur, trace des abstentions (Lot 1, 14/12/2026, aucune décision changée) : une pièce non prouvée porte `abstention.genre` (`ambigu`, `refuse_par_une_garde` avec sa `garde`, `insuffisant` avec `seules_impossibles`, `conflit` avec `contradiction` minimale par retrait, `hors_budget` avec `budget` recherche ou diagnostic) ; les lignes non prouvées portent `pourquoi` et `montants_non_cites`, les lignes prouvées `appuis_disjoints`. Types : `packages/sudoku/ts/index.ts`. Le diagnostic rejoue la recherche sur des parties des preuves, chaque essai sous `plafond_du_diagnostic`.
- Lexique des lignes en base (Lot 2, 14/12/2026, aucune décision changée) : le motif du pourcentage d'une ligne, sa marque `%`, les annotations `(` `)` et les mots d'une lettre (`a`, `à`, `y`, `x`, `l`, `d`) sont dans `ref.lexique_des_lignes` (vue `ref_lexique_des_lignes_v`, migration 20261231669200), lus par `lireLeContexteDuSudoku` et passés au moteur dans `pack.lexique_des_lignes`. Les équations admises d'une ligne sont la clé `formes` de la preuve `lignes` (L01 : `produit`, `produit_remise`, `produit_ttc`), exigée. Sans lexique, le moteur n'évalue pas les lignes (`lignes.pourquoi` : `lexique_absent`, `lexique_incomplet` ou `lexique_illisible`) : aucune valeur de repli. `operateur_produit` et `prefixe_taux` restent vides (Lot 2b, mode ombre). `lecture.ombre_decoupe_multiple` (`ref.socle_params`, 0) arrive au moteur dans `entree.ombre`, sans effet.
- Lexique des lignes en ombre (Lot 2b, 14/12/2026, aucune décision active changée) : une ligne de `ref.lexique_des_lignes` porte un `mode` (`actif` ou `ombre`). Les signes entre quantité et prix (`operateur_produit` : x, ×, *, @) et les préfixes de taux (`prefixe_taux` : T, TVA) sont en `ombre` (migration 20261231669300). L'interrupteur `lecture.ombre_lexique_des_lignes` (0) envoie au moteur `entree.ombre.lexique_des_lignes` (actif + ombre) ; le moteur rejoue alors la pièce avec ce lexique et rend sa sortie dans `ombre.lexique_des_lignes`, la sortie active restant identique à l'octet. Usage : un jeton fait seulement de signes entre la quantité et le prix n'est pas une désignation ; un taux préfixé se lit comme taux de ligne, jamais comme remise. Mesure : `outils/banc-des-presentations/transitions.mjs` (actif, ombre, ombre promue) et le corpus piège `generer-pieges.mjs`. Activation (migration 20261231669400) : les six formes passent en `actif` après mesure (aucune issue changée, 0 prouvé faux) ; la colonne `mode` et l'interrupteur restent pour les lots suivants, et l'API n'envoie pas de passe d'ombre quand aucune forme n'attend en ombre.
- Modèles et tarifs en base (`agents.model_pricing`, `plateforme.reglages_designation`), millésimes figés. Fournisseurs : Anthropic (désignation principale, `ANTHROPIC_API_KEY`), DeepSeek (repli), Qwen (vision et encodeur du corpus, `QWEN_BASE_URL`), Brevo (courriel), Flouci et ClicToPay (paiement).

### 2.5 Infrastructure : pilote et cible de production

Tranché par le code et la configuration (`infra/gcp/pilote.sh`, `.github/workflows/deployer.yml`, `images.yml`, et l'ancien guide d'exploitation, lisible dans l'historique git) :

- Staging : Hetzner CX23 `malica-staging` (Nuremberg), données synthétiques, redéployé à chaque poussée sur `main` par `images.yml`.
- Pilote : Google Cloud, projet `malica-office-algoria`, machine `malica-pilote` c4d-standard-4, europe-west1 (Belgique), disque Hyperdisk de 100 Go, SSH fermé à Internet et ouvert au seul tunnel IAP, adresse fixe, arrêt de nuit de 0 h à 10 h (heure de Tunis), alerte de budget à 150 USD. Données réelles du pilote. Domaine prévu `pilote.malica-office.algoria-factory.com`.
- Production : la même machine que le pilote, renommée (changement de `DOMAINE` dans le `.env` du serveur, puis `deployer.sh <version>` ; Caddy obtient le certificat). Le domaine n'est pas dans le code (variable `DOMAINE` de l'environnement GitHub). INCERTAIN : domaine de production retenu, `app.malica-office.algoria-factory.com` ou `app.malica.tn` (les deux figurent dans d'anciens documents, lisibles dans l'historique git) ; à fixer par le CEO. Il n'existe pas aujourd'hui d'environnement de production distinct. L'arrêt de nuit posé par `infra/gcp/pilote.sh` rend le service indisponible de 0 h à 10 h : à retirer avant une ouverture à tous (INCERTAIN : aucune décision trouvée à ce sujet).
- Sauvegardes hors site : Hetzner Storage Box (le pilote a son propre sous-compte), chiffrées par restic.
- Une machine porte tout : Caddy (TLS, CSP, en-têtes), API, site, PostgreSQL non exposé, sauvegarde. Images sur GHCR, étiquetées comme le dépôt.
- La convention du pilote (`docs/pilote/convention-pilote.md`, retirée du dépôt par la branche de documentation et à garder hors du dépôt, voir chapitre 10) déclare encore Hetzner Allemagne comme hébergeur et omet plusieurs sous-traitants (Google Cloud, Anthropic, Qwen, DeepSeek, Brevo, Flouci, ClicToPay, Cloudflare) : elle est fausse et doit être corrigée, avec la déclaration INPDP.

### 2.6 CI/CD

- `ci.yml` sur toute PR et sur poussée vers `main` : cinq travaux (`atelier`, `web`, `api`, `epreuves`, `image-ocr`). `main` exige ces cinq contrôles sur branche à jour, sans contournement (24/11). Budgets : 350 Ko de JS initial, 3 Mo de mise à jour en vol.
- Autres workflows : `images.yml` (images, staging), `deployer.yml` (pilote et production, à la main), `android.yml`, `android-e2e.yml` (Maestro sur émulateur, nuit), `ota.yml` (Capgo), `banc-moteur.yml` (411 pièces), `banc-ocr-qwen.yml`, `epreuve-reelle.yml`, `epreuve-assistant.yml`, `epreuve-conseil.yml`, et deux workflows manuels de mesure et de relecture par le modèle du désignateur (plafonds de dépense propres).
- Porte locale : `npm run verifier` (typage, lint, tests, épreuves de bout en bout).
- Gouvernance : un seul responsable fusionne en squash après CI verte et accord du CEO ; les autres travaillent sur des branches avec PR.
- Mesure du 02/12 (commit `d4d6d08d`, locale) : API 5 516 tests, web 2 368, socle 644, base 35, moteur 148, oracle de facturation 176, tous verts ; typage, ESLint et `knip` propres. Non mesurés : Playwright du cabinet, PostgreSQL de production, moteur en mode debug.
- Dernière mesure, sur le HEAD `12aab63e` : voir § 8.3. La QA de bout en bout attend la mesure verte.

### 2.7 Déploiement et retour arrière

- Une version est une étiquette `vX.Y.Z` posée sur `main` après CI verte ; `images.yml` publie les images. `deployer.yml` (manuel, environnement GitHub `pilote` ou `production` avec approbation) ouvre le tunnel IAP par identité fédérée (aucune clé Google), dépose le commit en paquet git, prête un jeton de registre le temps du `pull`, puis appelle `deployer <version>` derrière la porte SSH (`infra/porte-ssh.sh`, deux commandes permises, plus la relecture du journal et des lectures échouées). Le serveur ne détient ni code ni jeton.
- Sur la machine, `infra/deployer.sh` met le dépôt sur la version déposée, écrit `VERSION=` dans `.env`, `docker compose pull` puis `up -d` (le service `migrer` joue les migrations manquantes avant l'API), puis sonde `/sante/profonde` pendant 90 s ; rouge = journaux affichés et échec visible.
- Retour arrière : le même geste avec l'étiquette précédente. Il ne marche que si les migrations sont « expansion puis contraction » ; il n'existe aucun retour arrière automatique du schéma. Une ouverture à tous le 5 décembre exige un retour arrière prêt et répété (réserve de l'équipe technique, 02/12).
- Rien n'est déployé de la branche : fusion dans `main`, étiquette et déploiement attendent l'OK du CEO.

### 2.8 Sauvegarde et restauration

- Service `sauvegarde` (crond, heure de Tunis) : `pg_dump -Fc` toutes les 6 h (pilote : 11 h, 17 h, 23 h), puis dumps et pièces poussés chiffrés par restic sur la Storage Box ; rétention 24 horaires, 14 quotidiens, 8 hebdomadaires, 12 mensuels ; `restic check` le 1er du mois. Perte maximale : 6 h. Le pilote a aussi un instantané quotidien du disque Google Cloud (23 h, conservé 7 jours, stocké en UE).
- Restauration : `restaurer.sh repeter` (dans une base à côté), `remplacer <instantané>`, `pieces <instantané>`. Sans `RESTIC_PASSWORD` (dans `.env` et dans le coffre), les sauvegardes sont illisibles.
- Depuis le 10/12/2026 (MAL-02 de l'audit du 9/12) : la restauration garde propriétaires et droits (plus de `--no-owner --no-privileges`, qui rendaient la base inutilisable sous le rôle de l'API et donnaient les portes du `portier` au superutilisateur). Chaque dump part avec sa signature (`infra/sauvegarde/signature.sql` : droits, propriétaires, RLS, politiques, portes) ; `repeter` et `remplacer` exigent l'égalité avec la base chargée, sinon « NON CONFORME » et rien n'est remplacé. Sur un serveur neuf, lancer d'abord le service `migrer` (il crée les rôles), puis `remplacer`. Épreuve : `infra/sauvegarde/sauvegarde.test.mjs`, job `epreuves` de la CI.
- Dernière répétition consignée : 11/12/2026, 10 h 41 UTC, sur le pilote (v0.2.143, base neuve après la remise à zéro) : `restaurer.sh repeter` depuis le dump `malica-20261211-113051` (4,7 Mo, restic 23,6 Mo), « VÉRIFIÉE : 2 916 objets identiques à la signature », restaurée en 7 s ; base `malica_restauree` supprimée ensuite. Avant : l'image `pgvector/pgvector:pg17` (tag flottant) était passée de glibc 2.36 à 2.41 (Debian 13.8) ; `template1` et `postgres` restaient en 2.36 et toute création de base échouait. Rafraîchies (`alter database … refresh collation version`) avec l'OK du CEO, et la base restaurée part désormais de `template0`. Précédente : 04/10/2026 sur le staging (103 s, 113 tables). Une répétition de plus de 30 jours est un critère rouge du pilote.
- Depuis le 10/12/2026 (INF-03, INF-04 de l'audit) : le pilote reprend les horaires par défaut, toutes les 6 h la nuit comprise (il ne s'arrête plus la nuit) ; `pilote-installer.sh` ne pose plus 11 h, 17 h, 23 h. Le `.env` d'un serveur déjà installé garde ses horaires : vider `SAUVEGARDE_CRON`, `ELAGUER_CRON`, `VERIFIER_CRON` à la main (geste sur le serveur, avec l'OK du CEO).
- Alertes minimales, toutes sur le silence ou sur une sonde externe ; les destinataires se règlent dans le service de surveillance, jamais dans le dépôt :
  - `SAUVEGARDE_SIGNAL_URL` : moniteur « push » (Uptime Kuma, Healthchecks.io…) attendu toutes les 6 h, avec 1 h de grâce. Il se tait si la sauvegarde échoue, si la machine ou le conteneur s'arrêtent, et si le disque des pièces ou des dumps dépasse `SAUVEGARDE_DISQUE_MAX` % (85 par défaut ; la sauvegarde est faite quand même). Vide, le conteneur le dit à chaque démarrage.
  - Moniteur HTTP externe sur `https://<domaine>/sante/profonde`, toutes les 2 min, alerte après 2 échecs. La sonde ne donne plus de faux 503 quand deux sondes se croisent (témoin unique par sonde, INF-05).
  - `/sante/sauvegarde` (depuis le 10/12/2026) : 200 `{"etat":"ok"}` si la dernière sauvegarde réussie est plus récente que `observabilite.reglages_sauvegarde.age_max` (7 h au départ, la dernière décision vaut), sinon 503 `en_retard` (ou `hs` si la base ne répond pas). Chaque réussite s'inscrit par `observabilite.sauvegarde_faite()`, aux mêmes conditions que le signal (disque sous le seuil). Pour une surveillance qui interroge et ne reçoit rien : décision du CEO du 10/12, Google Cloud Monitoring du projet du pilote (vérifications de disponibilité sur `/sante/profonde` et `/sante/sauvegarde`, alerte par e-mail), sans compte externe. `/sante/profonde` ne dépend pas des sauvegardes : un retard ne bloque pas un déploiement.
  - Créées le 11/12/2026 dans Google Cloud Monitoring (projet du pilote), avec l'OK du CEO : vérification « Pilote Malica - /sante/profonde » (toutes les 5 min, alerte « site en panne » après 10 min) et « Pilote Malica - /sante/sauvegarde » (toutes les 15 min, alerte « sauvegarde en retard » après 15 min). Destinataires : deux canaux e-mail et l'application mobile Google Cloud du CEO, réglés dans la console. `SAUVEGARDE_SIGNAL_URL` reste vide sur le pilote (pas de moniteur « push »).

### 2.9 Observabilité

- `/sante` et `/sante/profonde` (version, base, stockage). Surveillance externe prévue (Uptime Kuma ou équivalent) : `/sante/profonde` toutes les 2 min, alerte de certificat à 14 jours. INCERTAIN : surveillance réellement branchée.
- Journalisation de bout en bout des parcours (`20261118130000` à `150000`, schéma `observabilite`, lecture par `malica_exploitation`), journal des pannes relisible par `deployer.yml` avec les références affichées à l'écran.
- Sentry côté web et coque (`apps/web/src/lib/telemetrie.ts`, `VITE_SENTRY_DSN` dans les `.env.coque-*`). Journaux Docker en rotation 5 × 50 Mo.

## 3. Règles métier en vigueur

### 3.1 Règle de facturation simple (décision du CEO du 28/11/2026)

Périmètre : Tunisie uniquement. Modèle de référence : celui d'Anthropic (montée = cycle remis à zéro, cycle complet moins valeur non utilisée ; descente et retrait au renouvellement ; annulation en fin de période). État : codée sur la branche (RS-1 à RS-8, migrations `394000` à `398500`), oracle de facturation 194/194 au HEAD `12aab63e`. La forme de la ligne « valeur non utilisée » et les mentions de l'avoir sont décidées par le CEO (01/12, DEC-FAC-02) ; aucun écrit de conseil externe ne les appuie (risque en cas de contrôle, DAP-FISC-05).

1. Paiement d'avance au début de chaque période ; chaque paiement donne une facture, qui naît au paiement. Livré (RS-1).
2. Montée en cours de période : la période repart le jour de la montée ; le titulaire paie un cycle complet de la nouvelle offre moins la valeur non utilisée de l'ancienne ; une facture, un timbre, aucun jour couvert deux fois, aucun complément superposé. La facture précédente reste intacte ; la déduction est une ligne de la nouvelle facture, pas un avoir. Valeur non utilisée : `VNU = floor((2·P·r + n) / (2·n))`, `n` = jours réels de la période (`facturation.valeur_non_utilisee`, `395100`). Le début de la période de montée est le jour du devis (D1·28/11) ; aucune durée de validité du devis n'est posée (INCERTAIN, à confirmer avec le CEO). Livré (RS-2).
3. Descente : effet au prochain renouvellement, sans facture ni crédit. Une montée annule une descente programmée. Une descente que l'échéance refuse (usage au-dessus de l'offre visée) se dit au titulaire et se reprend (`397930`). Livré (RS-3).
4. Résiliation : effet à la fin de la période payée, sans remboursement ; une montée est refusée tant qu'une résiliation est programmée (D12·28/11). Livré en base et dans le contrat ; aucun écran PME ne l'appelle (DAP-FAC-10).
5. Loi de finances au 1er janvier s'il y a changement. Taux de TVA et timbre : ceux du jour où la période payée commence, datés en base (`plateforme.fiscalite_publier`), jamais en dur ; taux manquant = échec bruyant. Détail en 3.3. Livré (RS-7).
6. Cabinet : prise en charge au prochain renouvellement, jamais en cours de période (`frontiere_apres`, `acces_prendre_effet`, `396500`). Un cabinet attend la fin d'une année payée (D6·28/11). Pendant l'essai, la prise en charge prend effet à la fin de l'essai (D10·28/11). Livré.
7. Une facture émise est figée, statut compris (`une_facture_emise_ne_change_jamais`, `394500`). Toute correction passe par un avoir manuel depuis la Tour : raison obligatoire, lien à la facture d'origine, série propre, trace nominative, aucun avoir automatique (`394600`). Mentions légales de l'avoir : décidées par le CEO le 01/12 (DEC-FAC-02), valeurs en paramètres (voir 3.2), sans écrit de conseil externe (DAP-FISC-05). Livré (RS-4).
8. Aucun silence : tout échec est nommé, audité, visible dans la Tour, et tout état bloqué a une porte de reprise (`facturation.blocages`, `a_regulariser`, `paiement_reprendre`, `facturation_rejouer`). Livré, avec une réserve : la colonne `montees_ouvertes.refus` n'est relue par aucune vue (la file `a_regulariser` porte l'information) (RS-8).
9. Changement de prix : il ne touche jamais ce qui est déjà facturé ni une période payée. Le prix d'une période est celui du jour où elle commence (pour un annuel, le jour de souscription = jour du paiement). Un abonnement payé avant la date d'effet, mensuel ou annuel, PME ou cabinet, garde l'ancien prix jusqu'au renouvellement suivant ; un annuel payé juste avant verrouille l'ancien prix 12 mois. Préavis d'au moins un mois, paramètre daté (`notif.preavis`, 30 jours) ; prix datés, historique en ajout seul, trace nominative ; prix manquant = échec bruyant.
   - Livré : `grille_publier` impose le préavis et refuse nommément ; colonnes de prix de `ref.offres` et `ref.recharges` protégées contre modification et suppression (RS-6) ; renouvellement chiffré au prix du jour de début de période (RS-7) ; annonce de prix créée avec la publication (`annonces_de_prix`, `394700`).
   - Partiel (RS-5) : seule l'alerte dans l'application s'écrit ; aucune diffusion par courriel n'est ouverte ; le périmètre « tous les utilisateurs » et les langues ne sont pas tranchés ; un INSERT daté du passé dans `ref.offres` n'est refusé que par la porte, pas par la table.

Fait générateur (CEO, 28/11, confirmé par l'expert-comptable le 28/11, tenu pour confirmé par le CEO le 01/12 ; DEC-FAC-01, D7·28/11) : le premier des deux événements, facture ou service, fixe le taux et le timbre.

- Abonnement payé d'avance (mensuel, annuel, montée) : la facture naît au paiement, avant le service ; taux du jour du paiement, qui est le début de la période payée.
- Exception cabinet : traité comme un bon de commande à service libre, facturé après coup pour le mois écoulé ; taux du mois de service (service de décembre facturé en janvier = taux de décembre).
- Texte : le Code de la TVA (art. 5-3, lu sur une source secondaire) parle de réalisation du service ou d'encaissement s'il précède ; sans effet ici puisque la facture naît au paiement. Texte en vigueur au JORT non consulté.

Annuel (CEO, 28/11) : 12 mois à partir de la souscription, payés en une fois, d'avance, TVA et timbre du jour de souscription, même si la période traverse un 1er janvier ; renouvellement aux taux du jour ; une montée en cours d'année relance 12 mois. Engagement annuel né avec sa période, au paiement (`395400`).

Règles complémentaires en vigueur :

- Places et sociétés en plus : même mécanisme que la montée, une seule règle (décision complémentaire du 28/11, D3·28/11 ; codée et testée, cas `m.places`, `s.societes-en-plus`). Un retrait de place ne rembourse rien.
- Valeurs par défaut de la spécification appliquées sauf objection du CEO (28/11) : jour du devis pour le début d'une période de montée (D1·28/11), tout changement de part du cabinet à la frontière de période (D4·28/11), cabinet qui attend la fin d'une année payée (D6·28/11), pas de crédit pour une suspension (D9·28/11), cabinet pendant l'essai à effet en fin d'essai (D10·28/11), montée refusée si une résiliation est programmée (D12·28/11).
- Jours de grâce (14 jours) et jours d'un dossier fermé puis réactivé : gratuits, déclarés, jamais silencieux ; une réactivation pose une nouvelle ancre, le jour même (D2·28/11 ; commit c975a8cb). Une descente programmée survit à une résiliation suivie d'une réactivation : période neuve à l'offre basse, sans facture de descente ni crédit (décision du 29/11).
- Transmission du titulaire : le nouveau titulaire paie une période neuve dès la reprise, sans report de la valeur non utilisée de l'ancien (R-C33). Codé ; décision proposée au CEO, non ratifiée.
- Payer d'avance dans tous les cas, solde créditeur « à la manière d'Anthropic » : l'argent déjà reçu se déduit de lui-même (lot A du 25/11). Une recharge ne sert qu'une fois payée.
- Comptabilité : relevé non fiscal du mois écoulé, facture née à son paiement (D8 option A du 25/11) ; virement au montant exact ou paiement en ligne ; délais 14 et 30 jours réglables (D11·25/11) ; un espace ajouté par la comptabilité en Premium lui est facturé, 2 inclus puis 29 DT HT au prorata (D1 bis·25/11 ; décidé, sans porte dans le code).
- Partage du prix quand une comptabilité paie (D9·25/11, règle antérieure citée par la revue du 25/11) : la comptabilité paie au plus le prix de l'offre qu'elle a choisie ; ce que la PME prend en plus (montée à sa charge, places, sociétés en plus) reste à la charge de la PME. Exception : un espace ajouté par la comptabilité en Premium lui est facturé (D1 bis·25/11). Codé : `periodes_v` (391000:239-244, `part_cabinet_ht = LEAST(base_cabinet, prix_total_ht)`, le reste à la PME).
- Aucun prix dans le code : la grille vit en base, datée, réglable (D13 du 25/11).
- Règles d'encaissement du CEO (25/11) : R-A, un encaissement chaque jour, est servie par le lien de paiement envoyé à chaque date anniversaire ; l'encaissement quotidien reste probable, pas garanti, tant que le prélèvement automatique n'existe pas (D4·25/11). R-B, la comptabilité affecte et fait évoluer les abonnements et paie au mois, est livrée pour l'affectation, la montée et le relevé mensuel ; la baisse sans accord et l'ajout d'un espace (D1·25/11, D1 bis·25/11) ne sont pas codés. R-C, la case « le client paie seul » qui sort la ligne du relevé de la comptabilité à la date d'effet (D2·25/11), n'existe pas dans le code (aucune colonne de payeur sur l'accès) ; décision de conception AFF-15 hors périmètre du GO.
- Abandonné : devises étrangères et Dakar (D13 du 28/11). Le code accepte techniquement toute juridiction dotée d'un pack et `ref.devises` contient XOF et EUR ; la limite à la Tunisie est une décision, pas une contrainte (RS-9).

### 3.2 Série et forme des factures

- Pas d'El Fatoora (TTN) pour Malica Office (décision du CEO du 23/11, tenue pour confirmée le 01/12, DEC-FAC-02). L'émetteur désigné dans la Tour (`facturation.emetteurs`, aujourd'hui ALGORIA FACTORY SARL) émet lui-même les factures d'abonnement.
- Série `MO-TN-I11-AAAA-000000` (`20261231200000`) : compteur de six chiffres par série et par année, sans trou ni doublon (`facturation.compteurs_factures`), qui repart à 1 chaque année ; l'année est celle du jour d'émission ; la série est celle en vigueur le jour du tirage. Format réglable dans la Tour (`plateforme.reglages_factures`, daté, motivé, en ajout seul). Les numéros émis sur le pilote avant la série (ALG-202611-00001 à 00004) restent tels quels.
- Mentions : matricule et nom du client et de l'émetteur, adresse, numéro de série continu, date, HT, TVA, timbre, TTC, « payée ». Le client est figé à l'émission (`client_nom`, `client_adresse`, `destinataire_legal_id`, `340000`) ; la facture d'une PME est adressée à la société facturée (la principale, non archivée). Adresse, RNE, conditions de paiement et coordonnées bancaires imprimées viennent de la Tour, jamais du code.
- Réserve fiscale (N1) : sur les chemins hors ligne (virement, règlement hors ligne), aucun contrôle n'exige le matricule et l'adresse du client ; une facture peut naître sans eux et ne se corrige ensuite que par avoir. À vérifier en rejouant avec une société sans matricule.
- Avoir : série `MO-TN-AV`, intitulé « Facture d'avoir », aucun timbre, TVA imputée au mois d'émission, raison de 10 caractères au moins, transmission à TTN « non requise », rien envoyé au client (`plateforme.reglages_avoirs`, semé le 28/11). Cette forme est décidée par le CEO (01/12, DEC-FAC-02) ; chaque valeur reste remplaçable par un réglage daté, sans migration de code.
- Conformité : le CEO a tranché le 01/12 (pas d'El Fatoora, série propre, pas de conseil externe). Risque en cas de contrôle, qui ne remet pas la décision en cause (DAP-FISC-05) : « TN-I11 » est le code de document de TTN et un numéro non enregistré chez TTN peut prêter à confusion ; la loi de finances 2026 étend la facture électronique aux services ; le registre ALGORIA fait passer toute facture ALGORIA par El Fatoora. Selon le CEO, le projet de loi de finances 2027 reporte El Fatoora à 2028 (texte non consulté ici).

### 3.3 TVA et timbre

- Texte (pack TN 2026.1) : TVA au taux normal de 19 % (code `TVA19`, paramètre daté `facture.code_tva_standard`, `394000`) ; droit de timbre de 1 DT par facture (CDET art. 117-I n° 6, décret-loi 2022-79 art. 69, depuis le 1er janvier 2023).
- Règle de lecture : un seul point, `facturation.date_fiscale`. Période payée d'avance : jour de début de la période (= jour du paiement). Cabinet : premier jour du mois de service. Recharge : jour de sa facture. Avoir : date fiscale de la facture corrigée.
- Taux, timbre, code du taux normal ou pack introuvable : échec nommé (`refus.referentiel.manquant`) ; deux lignes qui se chevauchent : échec (`refus.referentiel.ambigu`) ; aucun taux de repli. La base refuse une facture dont la fiscalité n'est pas celle de sa date (`refus.facturation.fiscalite_perimee`).
- Une facture porte un seul timbre (un paiement = une facture) ; l'écran de paiement affiche le timbre figé à la préparation du paiement, compris dans le TTC (`470000`, PAY-28).
- Risque en contrôle : la facturation lit un pack non ratifié (voir 3.9).

### 3.4 Retenue à la source

- Sur les pièces lues : quand la lecture n'a pas lu la retenue, le crayon propose une liste de taux tirée du référentiel à la date de la pièce (`ref.retenues_au_reglement`), jamais un montant libre (décision du 02/12, libellés fr/en/ar `498000`). Taux du pack : 10 %, 15 %, 20 % (art. 52-I), 1,5 % au-delà de 1 000 DT, retenue de TVA 25 %.
- Assiette actuelle : HT + TVA, hors droits. À faire valider par l'expert-comptable (SOC-03) ; si le total imprimé inclut le timbre, le net peut ne pas fermer de quelques millimes et l'écran le dit. La retenue dans l'écriture (SOC-13) attend la même ratification.
- Retenue de TVA (art. 19 bis), exclusion des « prix homologués » : marge passée de `confirme` à `a_confirmer`, valeur 0,06 et calculs inchangés (`499500`). Contradiction de sources non levée : 6 % (éditions 2018, 2022, 2023) contre 7 % (édition 2024 de l'Imprimerie Officielle, art. 43 de la loi 2017-66). À vérifier au JORT puis dans le texte consolidé 2026.

### 3.5 Comptabilité par matricule

- Un matricule fiscal = un dossier comptable (un grand livre, une déclaration de TVA, un bilan). Une boutique peut avoir son espace ; pour des boutiques, une seule comptabilité ; pour des sociétés distinctes, une ou plusieurs. Le titulaire, personne attachée à la licence, consolide et transmet ; on ne le casse pas (décisions du CEO, 24/11).
- En base aujourd'hui : un matricule complet = une organisation active (`un_matricule_une_societe`) ; `…/000` et `…/001` passent comme deux sociétés indépendantes. Les lectures comptables (TVA, retenues, balance) se font par société (`la-tva-par-societe-ne-lit-que-ses-societes.test.ts`).
- Non codé : le regroupement explicite et consenti d'organisations en « dossier fiscal » et le comptage de l'abonnement par dossier. INCERTAIN (expert-comptable, DGI) : dépôt de la TVA par le siège pour un matricule à établissements secondaires.
- Matricule : la forme bloque, la lettre de contrôle avertit seulement (décision du 1er/11).

### 3.6 Essai gratuit (décision du CEO du 25/11)

- Durée en jours réglée dans la Tour (Tour, Abonnement), 0 à 90 ; 0 coupe l'essai ; 0 par défaut.
- Nouvelles entrées seulement : la durée se fige à la naissance de la licence ; les licences existantes ne changent pas.
- Pendant l'essai : offre Basic, aucune facture, la société s'ouvre sans payer.
- Le client peut interrompre l'essai en payant plus tôt. Le passage à l'abonnement se fait en un clic et se paie d'abord ; au paiement, l'essai se clôt, la première facture naît payée et la date anniversaire devient le jour du paiement.
- Fin sans paiement : dossier entièrement bloqué, seule la page de paiement reste ouverte, aucune dette ; le paiement rouvre.
- Pas d'essai pour une société amenée par une comptabilité ; une prise en charge par une comptabilité clôt l'essai. Le client pour qui la comptabilité coche « le client paie seul » (R-C) aura droit à l'essai quand cet état existera : il n'existe pas encore (AFF-15, décision de conception hors périmètre du GO).
- Deux avis au titulaire, une fois chacun, dans l'application et par courriel, en fr, en et ar : « fin proche » 3 jours avant (`essai.preavis_jours`), « fin » à l'échéance.
- CGV inchangées : l'essai est une condition spécifique, dite par l'écran et par les deux avis.
- Livré : `20261231350000`, table `essais`, `mon_essai`, `plateforme.abonnement_regler`. Depuis le lot A, un essai à 0 ne crée plus de facture impayée (aucun chemin ne le peut) : la naissance pose une demande à payer. Limite connue : la coque Android n'affiche ni l'essai ni sa fin.

### 3.7 Plafonds, quotas, archivage et réactivation

Plafonds et quotas :

- Lectures par société selon l'offre, quota commun à la licence, places et sociétés en plus (voir 1.1). Volume réglable à deux niveaux : `ref.offres` pour tous, `plateforme.accorder_lectures` par client.
- Le plafond arrête la lecture, jamais la capture ; une pièce déjà lue ne se relit pas (`piece_deja_lue`) ; une lecture qui échoue ne consomme rien ; une lecture vide consomme (OCR-28).
- Plafond de places par déclencheur (`memberships_place_disponible`), invitations en attente comprises ; la coque n'invite que sur une place incluse.
- Une seconde société exige une offre multi-sociétés et l'acceptation du prix au-delà de l'inclus.
- Débits et plafonds d'IA : voir 1.5.

Société sans licence (décisions D17 du 30/11 et D18 du 01/12) :

- Une société sans aucune licence est bloquée, jamais réputée active (`app.licence_active` faux), et apparaît dans la Tour (famille `societe_sans_licence`, cause `refus.licence.absente`). L'opérateur lui ouvre une licence par `plateforme.licence_ouvrir` (geste nominatif, motivé, audité) ou l'archive (`398140`). La facturation ne lit que des licences.
- Les sociétés déjà en base ne reçoivent aucune licence automatique. Avant d'ouvrir le périmètre de facturation : jouer `db/verification/societes_sans_licence.sql` en lecture seule sur la base cible, licencier ou archiver chaque société à la main, rejouer la requête jusqu'à un compte de 0. Aucune migration ni requête ne crée de licence. Comptage réel en production : non fait (INCERTAIN). Valeurs par défaut de `licence_ouvrir` (offre, essai, date de départ) à confirmer ; la porte refuse si le dirigeant n'est pas unique.

Archivage (SOC-05, décision du 02/12, `499000`) :

- L'archivage ne détache pas la société de sa licence (R7) ; la règle est portée par le comptage, en un seul endroit (`facturation.societe_comptee`), lu par `places_v`, `places_occupees`, `place_disponible`, `places_engagees`.
- Archivée avant l'ouverture d'une période : elle n'y est pas comptée. Archivée pendant une période déjà facturée : rien ne change (ni facture, ni avoir, ni montée). Les places sont libérées tout de suite pour le plafond ; le prix les ignore à la période suivante.
- L'archivage termine le mandat et l'accès du cabinet. Geste réservé à la Tour, motif obligatoire.
- Les constats T2 et T3 de la revue du 24/11 sont périmés par la règle simple du 28/11.

Réactivation (décision du 02/12, `499700`) :

- Geste de la Tour, miroir de l'archivage : motif obligatoire, refus nommés, journal `organisation.reactivee`, idempotent, sociétés seulement.
- Le plafond de l'offre l'emporte sur le retour d'une société : si la place libérée a été reprise, le retour est refusé nommément. Le matricule repris entre-temps par un autre compte actif est refusé (`refus.societe.matricule_existant`).
- Une société rétablie recompte. Rétablie dans une période où elle comptait encore : rien de plus. Si elle fait dépasser le compte figé de la période (place reprise, ou renouvellement qui l'a exclue) et qu'elle est payante, montée immédiate avec la valeur non utilisée déduite, demande à payer sur le champ.
- Une place libérée reste réutilisable gratuitement dans la capacité déjà payée.
- Un renouvellement payé en retard lit le compte au jour du paiement.
- L'ancien accès du cabinet ne revient pas ; un nouveau mandat se crée, après le lancement, par les portes du cabinet.

### 3.8 Décisions de facturation codées mais non ratifiées

La fiche « décisions restantes » (29-30/11) proposait au CEO une règle par défaut pour dix points ; elle n'est pas dans le dépôt (constat N2). Plusieurs sont depuis couverts par une décision du CEO : R-C24 (société en plus = montée, décision du 28/11), R-C54 (cabinet pendant l'essai, D10·28/11 appliquée par défaut le 28/11), R-C60 (le devis fige le jour, D1·28/11), R-C57 (solde créditeur imputé à la période suivante ou rendu par la Tour, lot A du 25/11), R-C51 (relevé impayé : blocage à 14 jours puis suspension à 30 jours, D11·25/11).

Restent codés et testés sans ratification écrite, et pilotent des montants :

- R-C21 : descente refusée nommément si l'usage du jour dépasse l'offre visée, revérifiée à la frontière.
- R-C22 : descente sans période payée, valable tout de suite pour la prochaine période, sans facture.
- R-C33 : transmission du titulaire, période neuve pour le nouveau titulaire dès la reprise, rien reporté.
- R-C36 : périmètres PME et cabinets coupés par interrupteurs en Tour ; un périmètre coupé fige la facturation sans rien facturer et refuse la montée (`perimetre_coupe`).
- R-C68 : le jour de la plateforme est la seule source de date ; l'arrivée d'une comptabilité lit encore le jour de la session (défaut connu, effet daté la veille dans un cas de fuseau extrême).
- Durée de validité d'un devis (D1·28/11) : aucune borne.

À ratifier par le CEO avant d'ouvrir l'émission en production.

### 3.9 Pack réglementaire TN 2026.1

- Seul pack existant (`ref.jurisdiction_packs`, devise TND), semé sans ratification (`validated_by` et `validated_at` nuls, `20260824132104`). Aucune migration ne le ratifie.
- 21 paramètres `a_confirmer` : 20 cotisations CNSS (`20260831120600`) et la marge de la retenue de TVA (`499500`) ; 10 paramètres `non_trouve`. À confirmer en base : `select count(*) from ref.fiscal_parameters where confiance = 'a_confirmer'`.
- Contenu principal : TVA 19 %, timbre 1 DT, barème IRPP 0 à 40 % (seuils 5 000 à 70 000), IS 20 % et minimum 500, acomptes 30 %, FOPROLOS 1 %, TFP 2 %, retenues 10 % et 1,5 %, CNSS 25,75 / 16,57 / 9,18 %, timbre des grandes surfaces LF 2026 (1,500 DT de 50 à 100 DT, 2,000 DT au-delà).
- Statut : non ratifié. La ratification par l'expert-comptable (CAB-46) est hors périmètre du GO ; facturer sur un pack non ratifié est un risque en cas de contrôle. INCERTAIN : statut `confirme` du taux de TVA et du timbre eux-mêmes, à lire dans `ref.tva_rates` et `ref.socle_params`. Le pack Sénégal n'existe pas (SOC-12, hors périmètre Tunisie).

### 3.10 Paramètres de délai en vigueur (défauts livrés)

- Essai : 0 jour (0 à 90) ; avis « fin proche » 3 jours avant.
- Renouvellement PME non payé : dossier fermé à 14 jours (1 à 90) ; prolongation exceptionnelle possible à la Tour, sans plafond.
- Relevé de la comptabilité : blocage à 14 jours (1 à 90), suspension à 30 jours (1 à 180).
- Lien de paiement : 60 minutes (5 à 10 080).
- Préavis de changement de prix : 30 jours.
- Rattrapage du robot : borné en mois (`rattrapage_mois`) ; une échéance hors fenêtre se dit à la Tour.
- À valider hors outil sur le plan juridique : la catégorie des courriels transactionnels qui passent outre les préférences (S15, `398130`), les valeurs par défaut de `licence_ouvrir`, et le « délai de paiement de 15 jours » cité par la décision du 02/12. INCERTAIN : ce délai ne correspond à aucun paramètre en vigueur dans le code (plus aucune facture n'a d'échéance) ; faire préciser au CEO de quel délai il s'agit.

## 4. Registre des décisions en vigueur

Ce registre donne chaque décision dans sa version finale, au 2 décembre 2026. Une décision remplacée n'y figure pas ; quand c'est utile, la ligne dit ce qu'elle remplace.

Conventions de lecture :
- **Décideur.** « CEO » désigne Wissem Barouni. « Défaut appliqué » signifie une valeur par défaut de la spécification, appliquée par le CEO le 28/11 « sauf objection » : elle vaut décision tant qu'il ne la conteste pas. « Proposée, non ratifiée » signifie une règle codée et testée que le CEO n'a pas validée par écrit.
- **État dans le code.** Il est lu sur la branche d'intégration `feat/facturation-regle-simple`, HEAD 12aab63e. « Livré » vaut pour cette branche seulement : elle n'est pas fusionnée dans `main` (d8f2695f), et rien n'est poussé ni déployé. Le pilote et `main` ne portent donc aucune des livraisons postérieures au 25/11.
- **Migrations.** Elles sont citées par leurs six derniers chiffres quand le préfixe est `20261231` (par exemple 499000 pour `20261231499000_…`), et en entier sinon.
- **Homonymes.** Deux séries de décisions portent les mêmes numéros D1 à D13, avec des sens différents : « D·25/11 » (revue du 25/11) et « D·28/11 » (spécification de la règle simple, reprise par le document du 28/11). D14 à D18 sont des décisions du 30/11 et du 01/12.

### 4.1 Facturation et abonnement

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| RS-1 (règle 1) | La PME paie d'avance au début de chaque période. La facture naît au paiement, réglée. Aucun chemin ne crée de facture impayée. | 28/11 (déjà D7·25/11, le 25/11) | CEO | Livré : 360000, 397000 ; les portes qui émettaient avant l'encaissement sont retirées par 398180 | Aucune |
| RS-2 (règle 2) | Une montée en cours de période fait repartir la période le jour de la montée. Le titulaire paie un cycle complet de la nouvelle offre, moins la valeur non utilisée de l'ancienne. Il reçoit une seule facture, avec un seul timbre. La déduction est une ligne de la nouvelle facture, pas un avoir. | 28/11 | CEO | Livré : 395100 (`valeur_non_utilisee`), 395200 (`periode_ouvrir`), 395300 | La forme de la ligne « valeur non utilisée » est décidée par le CEO (01/12, DEC-FAC-02), sans écrit de conseil externe ; voir DAP-FISC-05 |
| RS-3 (règle 3) | Une descente prend effet au prochain renouvellement, sans facture ni crédit. Une montée annule une descente programmée (C18). | 28/11 | CEO | Livré : 396000, 396100, 396200 | Aucune |
| Règle 4 (D12·28/11) | La résiliation prend effet à la fin de la période payée, sans remboursement. Une montée est refusée tant qu'une résiliation est programmée ; la résiliation s'annule. | 28/11 | CEO | Livré : `public.abonnement_resilier` et `abonnement_resiliation_annuler` (391000) | La porte existe, mais aucun écran PME ne l'appelle. Les CGV (art. 8) promettent pourtant la résiliation depuis l'espace client ; voir DAP-FAC-10 |
| Règle 5 | La loi de finances s'applique le 1er janvier. Le taux de TVA et le timbre sont ceux du jour où la période payée commence. Ils sont datés en base, jamais écrits en dur. Un taux manquant produit un échec bruyant. | 28/11 | CEO | Livré : 394000, 394100 ; publication par la Tour, `plateforme.fiscalite_publier` (398300) ; code de taux en paramètre `facture.code_tva_standard` (R-19) | Les valeurs lues viennent d'un pack non ratifié ; voir DAP-FISC-02 |
| DEC-FAC-01 (fait générateur, D7·28/11) | Le premier des deux événements, la facture ou le service, fixe le taux. Un abonnement payé d'avance prend le taux du jour du paiement ; un annuel est entièrement à ce taux. Le cabinet est facturé après coup, au taux du mois de service. | 28/11 ; tenu pour confirmé le 01/12 | CEO ; confirmé par l'expert-comptable le 28/11 | Livré (lecture à `couvre_du`) | Décidé. En cas de contrôle, aucun écrit de conseil externe ; voir DAP-FISC-05 |
| Règle 6 (D4·28/11, D6·28/11) | Toute prise en charge ou tout changement de part du cabinet prend effet à la frontière de la période, jamais le jour du geste. Si la PME a payé une année, le cabinet prend effet à la fin de cette année. | 28/11 | CEO (D4·28/11 et D6·28/11 : défaut appliqué) | Livré : 396500 (`frontiere_apres`, `acces_prendre_effet`) ; le mécanisme d'écart est supprimé (395600) | Aucune |
| RS-4 (règle 7) | Une facture émise est figée : aucune colonne n'est modifiable, le statut compris. Toute correction passe par un avoir manuel émis depuis la Tour. L'accès à la Tour suffit. Le motif est obligatoire, l'avoir renvoie à la facture d'origine, il a sa propre série et sa trace nominative. Aucun avoir n'est automatique. | 28/11 | CEO | Livré : 394500 (`une_facture_emise_ne_change_jamais`), 394600 (`plateforme.avoir_emettre`) ; la double validation existe, éteinte par défaut | Les mentions légales de l'avoir relèvent de D11·28/11 ; voir DEC-FAC-02 |
| DEC-FAC-02 (D11·28/11) | Le CEO tient pour confirmés la forme de l'avoir (série `MO-TN-AV`, aucun timbre, TVA imputée au mois d'émission), la forme de la ligne « valeur non utilisée », le fait générateur, l'absence d'El Fatoora avec la série propre `MO-TN-I11` et le préavis de 30 jours. Il ne recourt pas au conseil fiscal externe. | 01/12 | CEO (décision du 01/12, donnée en conversation) | Livré : `plateforme.reglages_avoirs` (394600), série 200000, `notif.preavis` (394700) | Aucun écrit de conseil externe n'existe : risque en cas de contrôle, voir DAP-FISC-05. Restent chez l'expert-comptable (décision du 02/12) : l'assiette de la retenue à la source, le 6 % ou 7 % de la marge de retenue de TVA et la ratification du pack TN 2026.1 |
| RS-8 (règle 8) | Rien n'est silencieux : tout échec est nommé, audité et visible dans la Tour, et tout état bloqué a une porte de reprise. | 28/11 | CEO | Partiel : file `a_regulariser`, blocages rejouables (397100, R-10) ; la colonne `montees_ouvertes.refus` n'est relue par aucune fonction | Aucune |
| RS-5, RS-6, RS-7 (règle 9) | Un changement de prix fait dans la Tour ne touche jamais une facture émise ni une période payée. Le prix d'une période est celui du jour où elle commence. Le préavis est d'au moins un mois ; sa durée est un paramètre daté. Les prix sont datés et jamais réécrits. La trace est nominative. Un prix manquant produit un échec bruyant. | 28/11 | CEO | RS-6 livré (394700 : colonnes de prix de `ref.offres` et `ref.recharges` verrouillées) ; RS-7 livré (395100, prix lu par `ref.offre_a` au début de la période) ; RS-5 partiel : préavis de 30 jours en donnée (`notif.preavis`) et annonce née avec la publication, mais seule l'alerte dans l'application s'écrit | Aucun courriel de préavis n'est envoyé (DAP-FAC-03). Un INSERT daté du passé n'est refusé que par la porte `grille_publier`, pas par la table |
| DEC-FAC-03 (annuel, D5·28/11) | L'annuel dure 12 mois à partir de la souscription. Il se paie en une fois, d'avance, au taux du jour. Une montée en cours d'année relance 12 mois. Une descente est programmée à la fin des 12 mois. L'annuel offre deux mois ; leur nombre est un réglage. | 28/11 (deux mois offerts : 02/11) | CEO | Livré : 395400, 395200 ; réglage `annuel_mois_offerts` lu par `public.abonnement_reglage()` | La valeur du réglage en base n'a pas été relue |
| DEC-FAC-04 (C24, D3·28/11) | Les places et les sociétés en plus suivent le mécanisme de la montée : la période est relancée et la valeur non utilisée est déduite. | 28/11 | CEO | Livré : `periode_due` (395900) ; cas `m.places`, `s.societes-en-plus` | La matrice de traçabilité du 29/11 la classe encore « proposée ». La décision du 28/11 la tranche, mais elle n'est pas consignée dans le dépôt |
| DEC-FAC-05 (R4, C25) | Retirer une place ne rembourse rien : ni avoir, ni facture. La période suivante prend l'état du jour. | 04/11, confirmée le 28/11 | CEO | Livré : `liberer-une-place-ne-rembourse-rien.test.ts` | La validité juridique d'une descente sans avoir n'est pas confirmée ; voir DAP-FISC-07 |
| DEC-FAC-06 (D2·28/11) | Les jours de grâce (14) et les jours d'un dossier fermé sont gratuits et déclarés. Une réactivation pose une ancre neuve. Les bases impayées ne sont plus rattrapées. | 28/11 | CEO | Livré (lot A, 397800) | `rattrapage_mois` n'a pas de plafond haut (R-11) ; voir DAP-FAC-11 |
| D1·28/11 | La période d'une montée commence au jour du devis ; la facture est émise au jour du paiement. | 28/11 | Défaut appliqué | Livré : `periode_ouvrir` (395200) | Aucune durée de validité du devis n'existe (R-12) ; voir DAP-FAC-02 |
| D9·28/11 | Une suspension par la Tour laisse la période payée inchangée, sans crédit des jours suspendus. Une licence suspendue n'est pas facturée. | 28/11 | Défaut appliqué | Livré : 391000 (`service_de_licence`, R-05) | Aucune |
| D10·28/11 (C54) | Un cabinet qui arrive pendant l'essai prend effet à la fin de l'essai : le reliquat d'essai n'est pas perdu. | 28/11 | Défaut appliqué ; proposée, non ratifiée (C54) | Livré (cas `s.cabinet-pendant-l-essai`) | Voir DAP-RAT-01 |
| D7·28/11 (recharge) | La recharge de lectures est hors de la règle des périodes : sa fiscalité est lue à l'émission. Une recharge payée a sa propre facture, réglée, avec un timbre, même sur une licence payée par un cabinet (R-04). | 28/11 | CEO | Livré : `facture_de_recharge` (397940) | Aucun test dédié au cas « licence payée à 100 % par un cabinet » |
| D8·28/11 (R8) | Il n'existe pas de licence antérieure au 17/10/2026, et le tarif historique est clos. Une ancre antérieure est un échec nommé (`licences_sans_tarif`). | 28/11 | CEO | INCERTAIN : non relu au code. Vérifier `licences_sans_tarif` en base | Aucune |
| DEC-FAC-07 (T23) | Une descente programmée, puis une résiliation effective, puis une réactivation : la descente reste valable. La réactivation est un renouvellement à ancre neuve ; la période neuve naît à l'offre basse, sans facture de descente ni crédit. La règle est la même pour une réactivation immédiate ou tardive, en mensuel comme en annuel. La période d'une réactivation s'ouvre le jour même. | 29/11 | CEO | Livré : commits 4cc42b2b et c975a8cb | Aucune |
| DEC-FAC-08 (essai gratuit, D3·25/11) | La durée de l'essai est réglée en jours dans la Tour (0 à 90 ; 0 coupe l'essai) et se fige à la naissance de la licence. L'essai ne concerne que les nouvelles entrées. Pendant l'essai : offre Basic, aucune facture. Un essai échu sans paiement bloque tout le dossier sauf la page de paiement, sans créer de dette. Une société amenée par une comptabilité n'a pas d'essai, et une prise en charge clôt l'essai. Deux avis (3 jours avant et à la fin) partent en fr, en et ar. Les CGV ne changent pas : l'essai est une condition spécifique. | 25/11 | CEO | Livré : 350000 (`l_essai_gratuit_ouvre_sans_payer`), défaut 0 jour ; avis par `notif.prevenir_les_abonnements` | Le client « qui paie seul » (D2·25/11) aura droit à l'essai, mais cet état n'existe pas. La coque Android n'affiche pas l'essai |
| DEC-FAC-09 (lot A, D6·25/11, D12·25/11) | Le renouvellement pose une demande à payer. Le courriel porte un lien Malica qui ouvre une session Flouci neuve, jamais un lien brut. Un renouvellement non payé ferme le dossier après le délai de la Tour (14 jours par défaut, de 1 à 90), sans dette ; un paiement le rouvre. L'argent reçu et non imputé forme un solde créditeur, déduit de l'échéance suivante. Un second lien payé est conservé comme solde. | 25/11 | CEO | Livré : 360000 (`renouvellement_delai_jours`), `paiements_en_double` (397000) | Deux courriels partent pour un paiement (reçu, puis facture réglée) ; voir DAP-FAC-09 |
| D13·25/11 et grille | Aucun prix n'est écrit dans le code : la grille vit en base, datée. Grille en vigueur depuis le 19/10/2026 : Basic 9, Solo 19, Team 34, Premium 59 DT HT par mois ; 30, 70, 140 et 140 lectures par société (Premium : 280 pour 2 sociétés) ; place +8 HT (+40 lectures, Team et Premium) ; société +29 HT (+140 lectures, Premium). Recharges : 10, 25, 45 et 70 lectures pour 5, 10, 15 et 20 DT HT, sans expiration. | 19/10 et 25/11 | CEO | Livré : 20261022090000 | Une grille publiée en production n'apparaît pas dans le dépôt : `select * from ref.offres order by code, effective_from` |
| DEC-FAC-10 (facture Malica) | Malica n'utilise pas El Fatoora : elle émet elle-même ses factures d'abonnement, au nom de l'émetteur désigné dans la Tour (ALGORIA FACTORY). Série `MO-TN-I11-AAAA-000000`, compteur continu, remis à 1 chaque année, jamais réutilisé ; l'année du numéro est celle de l'émission. Le format se règle dans la Tour (daté, motivé, en ajout seul). Les numéros ALG-202611-00001 à 00004 du pilote restent tels quels. Le PDF suit le gabarit ALGORIA, en fr, en et ar. Le RIB et les mentions viennent de la base. Chaque facture d'une PME part avec un courriel brandé. | 23/11 | CEO | Livré : 200000, 210000 (renvoi d'un courriel au plus une fois par 24 h et par facture) | Décision confirmée par le CEO le 01/12 (DEC-FAC-02). Risque en cas de contrôle (DAP-FISC-05) : « TN-I11 » est un code de document de TTN, et l'extension de la facture électronique aux services (LF 2026, art. 53) n'est connue que par des sources secondaires. Selon le CEO, le projet de LF 2027 reporte El Fatoora à 2028 (texte non consulté ici). Le PDF arabe n'utilise une police arabe que si la machine en porte une (`apps/api/src/impression-pdf.ts:24`) : INCERTAIN en production |
| T1 et société facturée | Une facture fige le nom, le matricule et l'adresse de son client. Elle est adressée à la société facturée (la principale, non archivée), désignée en un seul endroit (`societe_facturee`). Le paiement en ligne exige un matricule et une adresse complets. | 24/11 | CEO | Livré : 340000 (T1, T5), 310000 (`paiement_cgv_accepter`), 394500 | Les chemins hors ligne (virement, règlement hors ligne) ne contrôlent pas les coordonnées (constat N1) ; voir DAP-FAC-05 |
| DEC-FAC-11 (lot B, D8·25/11 option A, D10·25/11, D11·25/11) | La comptabilité reçoit chaque mois un relevé non fiscal, aux lignes et montants figés, qui rassemble tout ce qu'elle a activé. Sa facture naît au paiement, en ligne ou par virement du montant exact. Toute personne de la Tour inscrit le virement, sans seconde validation. 14 jours après le relevé, les nouvelles attributions se bloquent ; à 30 jours, les abonnements qu'elle paie sont suspendus. Les deux délais se règlent dans la Tour. Un relevé payé deux fois : le second paiement est refusé, ou gardé en solde remboursable par la Tour. | 25/11 | CEO | Livré : 370000 (`releve_blocage_jours` 14, `releve_suspension_jours` 30), 397810 (virement d'un autre montant) | Le solde d'une comptabilité n'est pas déduit du relevé suivant : il se rembourse (DAP-FAC-08). La règle proposée C51 (« un relevé impayé ne bloque rien ») est remplacée par D11·25/11 |
| DEC-FAC-12 (licence, non service) | Malica vend des licences et non un service, à tous ses clients. | 01/12 (25/11 pour la comptabilité) | CEO (décision du 01/12, donnée en conversation) | Sans objet | Décidé, sans conseil externe ; risque en cas de contrôle, voir DAP-FISC-05 |
| D14 | Les courriels de facture et de paiement partent même si le client a coupé ses courriels. Les autres courriels transactionnels (avis d'échéance, relevé, impayé) respectent ses préférences. Le réglage est daté et vaut par catégorie. | 30/11 | CEO | Livré : 398130 (`notif.categories_courriel`, porte `plateforme.transactionnel_regler`) | INCERTAIN : `abonnement.a_payer` et `releve.*` sont classés « avis de service » ; à confirmer |
| D15 | Une proposition d'accès sans réponse est rappelée à 7 jours et périme à 30 jours. Les deux valeurs sont des paramètres en base. | 30/11 | CEO | Livré : 397965 | Aucune |
| DEC-FAC-13 (montée et cabinet) | Celui qui déclenche la montée la paie : le titulaire, ou le cabinet qui a invité son client. Le cabinet d'une PME inscrite seule n'a aucun droit sur son abonnement. Une descente garde les droits payés jusqu'à l'échéance. La case des CGV est obligatoire et son acceptation est conservée. | 23/11 et 24/11 | CEO | Livré : migrations 240000 à 270000 | Aucune |
| DEC-FAC-14 (réglages de la Tour) | Le report d'un mois, le TTC par offre et l'annuel se règlent dans la Tour. | 20/10 | Équipe technique (décideur non nommé) | Livré : 20261022180000, 20261022190000 | Aucune |
| DEC-FAC-15 (documents sans défaut) | Chaque document qui part (facture PDF, relevé, courriels de renouvellement, d'essai, de paiement et de relance) est rendu et regardé en fr, en et ar (RTL), en clair et en sombre, sur poste et sur téléphone, avant la fusion. Une épreuve vérifie les mentions obligatoires, la mention « payée », le lien qui ouvre une session de paiement neuve, l'absence de texte en dur et de clé manquante. Un courriel part une fois par événement, au montant exact de la facture ou du paiement. | 25/11 | CEO | Partiel : les épreuves de rendu existent ; le rendu sombre et sur téléphone n'a jamais été regardé en image (lot B : « regardé en texte, pas en image ») | Voir § 8.6 |
| DEC-FAC-16 (un geste, une facture) | Sur la carte « À régler » de la PME, un seul bouton par licence paie tout ce qu'elle a d'ouvert (montée ou renouvellement dû, recharges) ; le paiement fait naître UNE facture, une ligne par opération, un seul timbre. Une licence ne se paie jamais avec une autre. | 06/12 | CEO | Livré sur `feat/paiement-groupe` : `20261231650600` (`public.reglement_preparer`, `public.reglements_a_payer`, `facturation.reglement_paye_produire`), `ARegler`, `payer-en-ligne.tsx` | Choix par défaut, à confirmer : avec une période, les recharges prennent le taux et le timbre du devis de la période (jour de début de la période) ; recharges seules, la fiscalité du jour. Deux liens payés pour des règlements qui se recouvrent : le second devient un solde créditeur et une ligne à régulariser |
| R-C21 | Une descente est refusée, par un refus nommé, si l'usage du jour dépasse les limites de l'offre visée. Le refus est re-vérifié à la frontière et dit au titulaire. | 29/11 | Proposée, non ratifiée | Livré : 397930, T6 | Voir DAP-RAT-01 |
| R-C22 (T21) | Sans période payée, une descente vaut tout de suite pour la prochaine période, sans facture ni crédit. | 29/11 | Proposée, non ratifiée | Livré (cas `s.descente-sans-periode`) | Voir DAP-RAT-01 |
| R-C33 | À la transmission du titulaire, le nouveau titulaire paie une période neuve dès la reprise ; rien n'est reporté. | 29/11 | Proposée, non ratifiée | Livré : `periode_due`, cause `reprise_titulaire` (395900) ; R-01 partiel | L'ancien titulaire perd sa valeur non utilisée ; voir DAP-FAC-04 |
| R-C36 (T17bis) | Les périmètres « PME » et « Comptabilités » se coupent par des interrupteurs de la Tour. Coupé, un périmètre fige la facturation sans rien facturer, et une montée est refusée (`perimetre_coupe`). | 29/11 | Proposée, non ratifiée | Livré | Voir DAP-RAT-01 |
| R-C51 (C52, T15) | Le second paiement d'un relevé est refusé. Un relevé manqué est établi à la première occasion, un par mois civil, jamais deux fois. | 29/11 | Proposée, non ratifiée | Livré (`refus.paiement.deja_regle`) | La partie « un impayé ne bloque rien » est remplacée par DEC-FAC-11 |
| R-C57 (C58) | Le surplus d'un paiement en double est imputé à la période suivante, qui naît réglée. Seule la Tour peut le rembourser. | 25/11 (principe) ; 29/11 (détail) | Principe : CEO (lot A) ; détail : proposée, non ratifiée | Livré : `paiements_en_double`, `solde_rembourser` | Voir DAP-RAT-01 |
| R-C60 (T09) | Un paiement fait après minuit, ou k jours plus tard, garde l'échéance du devis (D1·28/11). | 29/11 | Proposée, non ratifiée | Livré (cas `j.retard`) | Lié à R-12 ; voir DAP-FAC-02 |
| R-C68 (T14) | Le jour de la plateforme, dans le fuseau de l'émetteur, est la seule source de date de la facturation. | 29/11 | Proposée, non ratifiée | Livré pour la facturation : 398197 (40 fonctions) ; des `current_date` de session subsistent hors facturation (N13) | Voir DAP-RAT-01 |

### 4.2 Paiement

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-PAY-01 | Ordre des prestataires : Flouci d'abord, Paymee en second, ClicToPay quand la banque donnera l'accès de test. La Poste (ancien D17 des moyens de paiement) est retirée de la page de paiement. | 16/11 et 24/11 | CEO | Flouci livré (`generate_payment`, `verify_payment`) ; ClicToPay partiel (adaptateur sans notification entrante ni délai de session) ; Paymee absent | Flouci ne tourne qu'en bac à sable ; voir DAP-PAY-01 et DAP-PAY-03 |
| TOU-09 | Un seul réglage global de prestataire de paiement : il n'y a pas de prestataire par juridiction. | 02/12 | CEO | Sans objet (aucun code) : le réglage global existe ; bascule éprouvée par `la-bascule-de-prestataire-de-paiement.test.ts` | Aucune |
| D4·25/11 (P-REC) | Pas de débit automatique (Flouci Recurring Payments) pour l'instant. Il sera configuré quand l'option sera disponible. D'ici là, le renouvellement se paie par un lien. La recharge automatique reste inactive tant qu'aucun prestataire ne sait débiter sans le client. | 25/11 | CEO | Non codé, volontairement : drapeau `prestataires_paiement.debit_automatique` faux, lu par `debit_automatique_ouvert()` | La fonction de recharge automatique est inerte ; à dire à l'écran (N12) ; voir DAP-PAY-02 |
| DEC-PAY-02 (durée du lien) | La durée d'un lien de paiement se règle dans la Tour (60 minutes par défaut, de 5 à 10 080). La page Flouci se ferme en même temps que le lien Malica. | 25/11 | CEO (lot A) | Livré : 20261222090000 (`lien_valide_minutes`), `session_timeout_secs` transmis à Flouci | ClicToPay ne reçoit aucun délai de session : la durée réglée doit rester supérieure à celle de sa page |
| DEC-PAY-03 (constat de l'argent) | Un « payé » ne se constate que par la porte de l'API, après réinterrogation du prestataire, ou par la Tour. La notification Flouci est signée (HMAC-SHA256, fenêtre de 300 s) ; elle n'est qu'un signal. Un même paiement ne produit jamais deux effets. | 25/11 au 01/12 | Équipe technique, sous l'exigence du CEO « sécurité du paiement avant le lancement » | Livré : 398500 (F-02), `notification-flouci.ts`, idempotence (P-WH, P-IDEM) | `public.paiement_inscrire` reste exécutable par `authenticated` pour `lien_cree` et `refuse` (RC-3, N7) |

### 4.3 Cabinet et accès

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| D1·25/11 | L'accord du dirigeant n'est demandé que s'il paie, ou s'il perd quelque chose qu'il paie. Sinon la comptabilité agit seule (affecter, monter, baisser, ajouter un espace quand elle paie) et le dirigeant est notifié. Le mandat sur les pièces garde l'accord du dirigeant. La transmission du titulaire exige l'accord du nouveau titulaire. | 25/11 | CEO | Partiel : affecter et monter sont livrés ; baisser exige encore l'accord du dirigeant (`acces_changer_offre`, 396500:601-619, effet `accord_attendu`) ; ajouter un espace : aucune porte | Le code n'applique pas encore la règle pour la baisse ni pour l'espace |
| D1 bis·25/11 | Un espace ajouté par la comptabilité n'existe qu'en Premium : 2 inclus, puis 29 DT HT par espace, facturés à la comptabilité. | 25/11 | CEO | Non codé : aucune porte d'ajout d'espace par la comptabilité (seules `societe_en_plus_devis` et `create_organization`, réservées au dirigeant titulaire) | Aucune |
| D2·25/11 (R-C, AFF-15) | La comptabilité peut cocher « le client paie seul ». Le dirigeant accepte en payant le prix TTC. La ligne sort du relevé de la comptabilité à la date d'effet, et la facture de la PME naît à son paiement. Ce client a droit à l'essai. | 25/11 | CEO | Non codé : aucune colonne de payeur sur `facturation.acces` | AFF-15 est hors du périmètre du GO ; voir DAP-CAB-01 |
| DEC-CAB-01 (mandat) | Seule la PME active un mandat ; un cabinet ne peut pas écrire un mandat actif. Un mandat actif interdit une seconde comptabilité (`refus.mandat.un_seul_actif`). | 18/09 et 12-15/11 | CEO | Livré (`mandat-consentement.test.ts`) | Deux comptabilités sur deux sociétés d'une même licence restent possibles (R-08) ; voir DAP-CAB-03 |
| DEC-CAB-02 (S2) | La PME ne voit jamais les écritures dès qu'un cabinet est engagé. | 06/11 | CEO | Livré : 20261205092600 | Le dossier sans cabinet n'est pas tranché ; voir DAP-CAB-05 |
| DEC-CAB-03 (comptable interne) | Sans comptabilité externe, le comptable interne tient les livres. Avec un mandat externe actif, il ne prépare, ne propose ni ne valide ; il garde le rôle de propriétaire non principal pour transmettre. Chaque offre inclut une place « comptable interne » dès Basic, hors places payantes. | 12/11 | CEO | Livré : 20261221090000, 20261222090000 à 110000 (`places_comptable_incluses`) | Voir DAP-CAB-04 |
| DEC-CAB-04 (retour et suppression) | Tant que personne n'a reçu une pièce, elle est libre. Dès qu'elle est reçue, il faut l'accord de celui qui l'a reçue. Le retrait d'une pièce transmise se demande, et la base refuse le retrait unilatéral. La demande de suppression se fait en deux temps, avec confirmation et motif. Le cabinet ne voit pas le motif du siège (option A). | 17/10, 11/10, 05/10 ; motif : 02/12 | CEO | Livré : 20261011220000, 490000 (motif de la demande) | Aucune |
| DEC-CAB-05 (motif de réponse) | Un refus fait uniquement de blancs est refusé : le motif d'une réponse se nettoie comme celui d'une demande. | 02/12 | CEO | Livré : 495000 (commit 61fb4c62) | Aucune |
| CAB-49 | « À valider » et « écriture prête » restent deux notions séparées à l'écran. | 02/12 | CEO | Sans objet (statu quo) | Aucune |
| DEC-CAB-06 (réactivation et mandat) | Quand une société est réactivée, l'ancien accès du cabinet ne revient pas. Un nouveau mandat sera créé, après le lancement. | 02/12 | CEO | Livré : 499700 ne rétablit ni le mandat ni l'accès | Aucune |
| DEC-CAB-07 (notes d'honoraires) | Les notes d'honoraires sont éteintes sans rien supprimer, et seront rallumées après la mise en production. | 11/11 | CEO | Livré : 20261213090000 (interrupteur `notes_honoraires`) | Six prérequis fiscaux avant de les rallumer ; voir DAP-CAB-06 |
| DEC-CAB-08 (vocabulaire) | « Cabinet » s'affiche « Comptabilité » à l'écran. Les routes `/cabinet/*` et les clés `cab.*` ne changent pas. | 19/10 | Équipe produit | Livré | Le mot arabe pour « mandat » reste à choisir (UX-07) |
| LEC-30 | L'envoi de pièces au cabinet ne déclenche aucun courriel au cabinet. | Avant le 27/11 | Décideur non nommé dans la matrice | INCERTAIN : la décision n'est gardée par aucun test | Hors du périmètre du GO |

### 4.4 Sociétés et licences

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-SOC-01 (matricule fiscal) | La comptabilité se gère par matricule fiscal : un MF correspond à un seul dossier comptable. Une boutique peut avoir son espace. Le titulaire consolide et transmet. On ne casse pas le titulaire : licence et dossier fiscal sont deux axes distincts. | 24/11 | CEO | Non codé : le modèle « dossier fiscal » est un plan en lots. La base interdit deux organisations actives au même MF (`un_matricule_une_societe`) | Voir DAP-SOC-03 |
| DEC-SOC-02 (espaces) | Plusieurs espaces (une autre société ou une boutique) sont réservés à l'offre Premium. Ajouter une société demande un second geste, avec une case d'acceptation du prix. Hors Premium, `create_organization` refuse une société de plus. | 15/11 et 24/11 | CEO | Livré : 20261228110000 ; dans l'inclus de l'offre, le rattachement est audité mais pas notifié (T7) | Aucune |
| DEC-SOC-03 (rôles) | Une licence porte le forfait et ses places. Elle a trois rôles : propriétaire principal (titulaire), propriétaire sur place payée, utilisateur. Le titulaire ne consomme pas de place ; un autre propriétaire en consomme une. | 17/10, 19/10, 02/11 | CEO | Livré : 20261018090000, 20261022110000 (`places_v` exclut le titulaire) | Aucune |
| SOC-05 | Une société archivée libère sa place à la période suivante, sans toucher aux périodes déjà facturées. La place libérée est réutilisable gratuitement dans la capacité déjà payée. Un renouvellement payé en retard lit le compte au jour du paiement. T2 et T3 sont périmés par la règle simple du 28/11. | 02/12 | CEO | Livré : 499000 (`facturation.societe_comptee`, appelé par `places_v` et 4 fonctions de places) | Aucune |
| DEC-SOC-04 (archiver, réactiver) | Le geste « Archiver » reste sur la fiche société de la Tour. Le geste « Réactiver » vit dans la section « Sociétés archivées » de la page PME de la Tour. Les deux gestes exigent un motif. Si une société payante revient après avoir été exclue par un renouvellement, ou après la reprise de sa place, la montée est immédiate et déduit la valeur non utilisée. Le plafond de l'offre l'emporte sur le retour d'une société. | 02/12 | CEO | Livré : 499700 (`public.plateforme_organisation_reactiver`, déclencheur sur `archived_at`), commit 8c556752 | Les textes arabes sont à faire relire |
| D17 | Une société sans aucune licence est bloquée et apparaît sur une ligne « à traiter » de la Tour. Elle n'est jamais réputée active. | 30/11 | CEO | Livré : 398140 (`facturation.societe_sans_licence`, porte `plateforme.licence_ouvrir`) | INCERTAIN : la porte ouvre la licence avec l'offre et l'essai par défaut, et refuse si le dirigeant n'est pas unique |
| D18 | Les sociétés déjà en base ne reçoivent aucune licence automatique. Elles sont listées avant le déploiement (`db/verification/societes_sans_licence.sql`), puis licenciées ou archivées une à une par l'opérateur. Le compte doit être à zéro avant d'ouvrir le périmètre de facturation. | 01/12 | CEO | Procédure prête ; aucune migration ne crée de licence | Le comptage en production n'a pas été fait ; voir DAP-SOC-01 |
| DEC-SOC-05 (établissements) | Un établissement s'archive, jamais il ne se supprime. Trois refus : le dernier établissement ouvert, des pièces en cours, une personne qui n'est pas dirigeante. | 18/10 | CEO | Livré : 20261018130000 | Aucune |
| DEC-SOC-06 (matricule) | Le format du matricule suit des séries énumérées, portées par le pack (`ref.identifiant_formats`). Il est enregistré en capitales. La forme bloque ; la lettre de contrôle avertit seulement, tant que la DGI ne publie pas l'algorithme. Le matricule est facultatif à la création (R10), mais exigé avant tout paiement en ligne. | 05/10, 01/11, 05/11 | CEO | Livré : 20261005160000, 20261205091700, 310000 | L'algorithme de la lettre n'est pas publié : INCERTAIN |
| RS-9 (D13·28/11) | Le périmètre est la Tunisie seule : rien sur le Sénégal, les devises étrangères ni le multi-pays. Le jour où un autre pays sera lancé, Malica Office sera dupliqué pour ce pays. | 28/11 | CEO | Partiel : un seul pack (TN 2026.1), mais aucun garde explicite ; XOF et EUR figurent dans `ref.devises` | Voir DAP-SOC-02 |

### 4.5 OCR et lecture

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-LEC-01 (aucun verdict par l'IA) | L'IA ne rend jamais de verdict. La désignation ne tranche pas : le moteur déterministe prouve (règles R2, R3). | 31/10 au 02/11 | CEO | Livré (`l-ia-ne-rend-pas-de-verdict.test.ts`) | Aucune |
| DEC-LEC-02 (règle stricte) | La règle stricte du moteur Rust est conservée : zéro fausse preuve l'emporte sur les pièces gagnées. Trois pièces du jeu fictif restent à saisir à la main (norvaline/004, norvaline/005, algoria/045). | 02/11, confirmée le 02/12 | CEO | Livré | L'objectif de 90 % (08/11) n'est pas atteint : 283 pièces sur 411 prouvées par le moteur seul le 08/11 (68,9 %), 304 (74 %) après le plan de gains, 309 au plafond mesuré le 24/11 |
| DEC-LEC-03 (Sudoku d'abord) | Le moteur Sudoku lit d'abord, et il est branché par défaut. Le numéro et la date doivent être conformes ; les montants, le sens et le matricule de l'émetteur, prouvés. | 01/11 et 08/11 | CEO | Livré : 20261202100000 (`ref.lecture_sans_ia`) | Aucune |
| DEC-LEC-04 (ordre des lecteurs) | Ordre de lecture : la couche texte du PDF, puis l'OCR local (moteur ONNX en premier lecteur depuis le 01/11), puis le modèle de vision en rattrapage. La relecture des cellules est active par défaut ; le cabinet peut la couper. | 15/10, 01/11, 24/11 | CEO | Livré : `lecture/paddle.ts`, `infra/ocr/`, 280000 | Démarrage du conteneur OCR au pilote INCERTAIN ; voir DAP-INF-06 |
| DEC-LEC-05 (désignation) | La chaîne de désignation : le modèle d'Anthropic désigne, DeepSeek prend le relais, puis le Sudoku seul quand les deux budgets sont épuisés. Plafonds de départ : 500 $ par mois pour le premier, 20 $ par mois pour DeepSeek. | 08/11 | CEO | Livré : 20261202090000 | Les clients ne sont pas informés du repli sur DeepSeek ; voir DAP-SEC-05 |
| DEC-LEC-06 (relecture de nuit) | La relecture de nuit est livrée coupée. Elle s'abstient si une personne a corrigé et ne retient une relecture que si elle est strictement meilleure. ALGORIA la paie, hors du budget IA du client. | 02/11 au 17/11 | CEO | Livré : 20261118100000, coupée ; 20261231693100 : la tour seule l'ouvre | Les plafonds de départ sont INCERTAINS ; voir DAP-LEC-03 |
| DEC-LEC-07 (décompte) | Une pièce lue compte une lecture. Le plafond arrête la lecture, jamais la capture, et une relecture est gratuite. Une lecture vide (sans extraction) consomme du quota : c'est le statu quo (OCR-28). | 17/10 ; OCR-28 : 02/12 | CEO | Livré : `read-flow.ts` (`lecture_autorisee`, `lecture_consommer`) | Épreuve `apps/api/src/malica/lecture/une-lecture-qui-echoue-ne-se-facture-pas.test.ts` présente au HEAD |
| OCR-15 | La mémoire d'apprentissage des corrections viendra après le lancement. | 02/12 | CEO | Sans objet (aucune fonction) | Aucune |
| OCR-40, OCR-32 | La limite de la date manuscrite est acceptée. Une telle date reste « à vérifier par le cabinet ». | 02/12 | CEO | Sans objet | Aucune |
| DEC-LEC-08 (retenue à la source) | L'OCR et le Sudoku doivent lire la retenue. Sinon, l'utilisateur choisit le taux au crayon, dans une liste alimentée par le référentiel ; il ne saisit jamais un montant libre. Assiette actuelle : HT + TVA, hors droits. Si le total imprimé inclut le timbre, le net peut ne pas fermer de quelques millimes, et l'écran le dit. | 02/12 | CEO | Livré : 498000, commit 72179a55 (`retenuesAChoisir`, `corrigerLaRetenue`) | L'assiette est à valider par l'expert-comptable ; voir DAP-FISC-01 |
| DEC-LEC-09 (marge de la retenue de TVA) | Le paramètre `rs_tva_exclusion_marge` (exclusion « prix homologués ») passe de `confirme` à `a_confirmer`. Sa valeur (0,06) et les calculs ne changent pas. | 02/12 | CEO | Livré : 499500 (commit 62b238a1) | La contradiction 6 % / 7 % n'est pas levée ; voir DAP-FISC-01 |
| DEC-LEC-10 (période et dates) | Pas de repli sur le mois du scan : la période reste nulle tant que la date n'est pas lue. Une pièce dont la date s'écarte de plus de 60 jours est signalée, jamais refusée. Une date dix ans trop tôt n'est pas rangée. | 05/10, 11/10 | CEO | Livré : 20261005140000, 399200 | La valeur 60 n'a pas été relue en base |
| DEC-LEC-11 (taux nul et devise) | Un taux nul suit la mention imprimée : « exonéré » donne EXO ; « export », « en suspension » ou « Article 11 » donnent EXPORT. Sans mention, la ventilation est signalée et le comptable choisit. Une pièce sans devise imprimée prend la devise du dossier (statut `deduit`). | 05/11 | CEO | Livré : 20261205091800, 20261205091900 | Le statut fiscal de la suspension est INCERTAIN |
| DEC-LEC-12 (sens et type) | Le sens d'une pièce se déduit des matricules de l'émetteur et du client comparés à celui du dossier, jamais en le demandant au modèle. Une seule question achat/vente est posée à la PME. Seul un sens confirmé passe au moteur. Le type d'une pièce est court et corrigeable. | 31/08, 13/10, 23/10, 05/11 | CEO | Livré : `sens-de-la-piece.ts`, 20261023170000 | L'auto-détection « Je ne sais pas » classe encore un achat en vente (OCR-43, hors de ce registre) |
| DEC-LEC-13 (paiement d'une pièce) | Une pièce porte huit moyens de paiement, chacun avec son compte de trésorerie dans le pack. Le reçu n'est pas comptabilisable (`porte_ecriture = false`). L'avancement n'est pas bloqué si le justificatif manque. | 07/10 au 12/10 | CEO | Livré : 20261011080000, 20261011090000, 20261012120000 | La nature exacte du reçu reste ouverte ; voir DAP-LEC-04 |
| DEC-LEC-14 (fabrique) | Une recette produit une désignation, jamais une valeur. La mutualisation des recettes entre cabinets reste éteinte. | 19-20/10 | Équipe technique | Livré (`fabrique.recettes.portee` n'est lue par aucune politique) | Aucune |
| DEC-LEC-15 (jeux d'essai) | Les matricules du jeu d'essai sont régénérés, avec la lettre calculée, là où le rendu est reproductible. | 24/11 | CEO | INCERTAIN : exécution non constatée | Aucune |
| DEC-LEC-16 (lecture sans IA) | Le banc des 100 factures tunisiennes se mesure en mode « facture suivante » (fiche du fournisseur connue). Une désignation est lue, jamais prouvée. Ce que l'OCR ne lit pas (arabe, manuscrit) passe par l'IA, qui désigne des jetons que le moteur valide (R2) ; le prouvé sans IA ne régresse pas, et aucune valeur fausse n'est affirmée. | 06/12 | CEO | Livré (PR #498, 0.2.139) : 81/100 sur les scans, 68/100 sur les photos, 0 valeur fausse ; page photographiée mise à plat et d'aplomb (`infra/ocr/service.py`), relecture zoomée (`relecture.ts`), citation surlignée sur l'image montrée | Le repère de la mention « export » contient « Suspension » : à corriger au référentiel, banc à l'appui |

### 4.6 Assistant

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| AST-03 | Une fois la réponse déposée, le bouton « Demander l'avis » est désactivé et affiche « Déjà transmise ». Un fil rouvert plus tard garde le bouton actif jusqu'au clic : c'est accepté, et sera traité après le lancement. | 02/12 | CEO | Livré : commit 7fa24c50 (`pme.malica.tsx`, signal `FinDeLaReponse.auCabinet`) | Aucune |
| DEC-AST-01 (M-6, M-9) | Malica répond toujours. Un chiffre donné de mémoire s'affiche « non vérifié » et n'entre jamais dans un calcul ni une écriture. La comptabilité est l'expert : sans comptabilité, la réponse dit « à faire confirmer par votre comptabilité ». Le brouillon validé devient un avis demandé à la comptabilité. | 11/11 | CEO | Partiel : le bouton d'avis est livré, la relance par courriel externe n'est pas construite ; le reste est INCERTAIN | Aucune |
| DEC-AST-02 (budgets) | « Parler à Malica » a son propre plafond de 150 $ par mois ; au-delà, repli sur DeepSeek, puis arrêt. La lecture garde au moins 350 $ des 500 $ du désignateur principal. Débit : 10 questions par minute et 200 par jour et par personne. Le conseil cité utilise le modèle léger par défaut, et le plus fort par règle en base. | 08/11 et 10/11 | CEO (débit : défaut) | Livré : 20261209090000, 20261210100200, 20261205094800 | Le quota par offre n'existe pas ; voir DAP-AST-01 |
| DEC-AST-03 (corpus) | Le corpus est tunisien. Un article n'est jamais dit « abrogé » sans citation : « indéterminé » vaut mieux qu'inventer. La provenance s'affiche. | 01/09 | Équipe technique | Livré (contrainte de base) | Une donnée du corpus fausse la réponse sur le taux de l'IS ; voir DAP-AST-02 |
| DEC-AST-04 (corpus et banque de cas) | Le corpus s'améliore dans un chantier séparé, à partir des sources officielles. Malica continue de tourner sur le corpus tel quel, et les deux chantiers ne s'attendent pas. La banque de cas reste vide de validations jusqu'à la production, où de vrais experts-comptables l'activeront. | 11/11 | CEO | Sans objet (aucune validation en base, volontairement) | Aucun expert-comptable n'a encore relu les réponses de droit |

### 4.7 Tour

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-TOUR-01 (périmètre de la Tour) | La Tour appartient à ALGORIA FACTORY SARL. L'accès à la Tour suffit pour tous ses gestes (avoir, virement, prix, fiscalité) ; il n'existe pas de rôle séparé. | 28/11 | CEO | Livré | Aucune |
| DEC-TOUR-02 (secret des données) | La Tour voit des compteurs, jamais des papiers. Une réquisition demande deux signatures et exclut l'espace privé. La remise est inscrite au journal du client, et le client est prévenu par défaut. | 19/10 | CEO | Livré : 20261019090000 | L'accès total (DEC-SEC-03) déroge à cette règle sans trace côté client |
| TOU-02 | La liste des clients de la Tour ne s'exporte pas. | 02/12 | CEO | Sans objet (aucun export) ; filtres éprouvés par `clients-de-la-tour.test.ts` | Aucune |
| D16 | Seuils d'alerte de la Tour : un courriel décidé mais retenu déclenche une alerte à 60 minutes ; les notifications de paiement rejetées, à 5 par heure. | 30/11 | CEO | Livré : 397900 à 397970 | Aucune |
| DEC-TOUR-03 (opérateur) | Le déclencheur qui inscrivait l'opérateur attendu est retiré, car c'était une faille. | 20/10 | CEO | Livré : 20261022250000 | Aucune |

### 4.8 Onboarding et UX

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| UX-06, ONB-30 | L'écran « arrivée » est mémorisé par compte, côté serveur. Les comptes existants ne sont pas rattrapés : un titulaire dont le dossier est encore vide le reverra une fois. | 02/12 | CEO | Livré : 497000 (commit 0e2e8cee) ; le stockage local `malica.bienvenue.vue` est retiré | Aucune |
| ONB-10 | L'invitation d'un confrère part en français seul. | 02/12 | CEO | Sans objet : `LANGUE_DES_INVITATIONS = "fr"` (`apps/api/src/courriel/invitation.ts:47`) | Aucune |
| DEC-UX-01 (deux surfaces) | Deux surfaces, deux langages : le cabinet garde son design, la PME a le sien sous `[data-surface="pme"]`. | 18/10 | CEO | Livré (`pme.tsx`) | Aucune |
| DEC-UX-02 (accueil honnête) | L'accueil compte ce qui attend une réponse. Les graphiques décoratifs en dur sont retirés. Tous les mois de l'exercice apparaissent, et la fenêtre d'affichage est distincte de la fenêtre de calcul. | 10/10 et 11/10 | CEO | INCERTAIN : non relu | Aucune |
| DEC-UX-03 (arrivée intuitive) | Un seul dessin pour l'arrivée et les espaces (maquettes A à H du 6 décembre 2026) : peu de texte, un bouton plein qui guide, la bascule clair / sombre sur chaque écran, cinq étapes (Accès, Société, Offre, Comptabilité, Téléphone). Google d'abord, puis « ou », puis l'e-mail. Un accès neuf voit « Bienvenue » ; un compte sans société qui revient voit « Bon retour » et reprend. La société confirmée à la création (raison sociale, matricule) n'est plus vérifiée une seconde fois : l'arrivée passe à l'offre. La comptabilité s'invite à l'étape 4 par son e-mail. Le choix des espaces ne montre que trois cartes : Société, Comptabilité, Tour (aux seuls opérateurs) ; le détail technique (rôle, validation, juridiction, devise) n'y est plus. | 06/12 | CEO | Livré en 0.2.136 (web) : `cadre-arrivee.tsx`, `styles-arrivee.css`, `auth.tsx`, `onboarding.tsx`, `pme.suite.tsx`, `office.tsx` | L'écran « Vérifier votre société » reste pour un dirigeant dont la société a été créée par sa comptabilité. Pas d'offre ni d'essai annoncés sur l'écran d'accès : sans session, la durée de l'essai n'est pas lisible (elle se règle dans la Tour), et l'écran ne promet que ce qu'il sait. Google n'est pas proposé dans l'application Android (Google y refuse sa connexion) |
| DEC-UX-04 (payer avec Malica) | La page de paiement de la société ne fait plus choisir de moyen : le prestataire propose lui-même la carte, son portefeuille et E-dinar. Malica encourage (« Vous, gagnez de l'argent. Malica s'occupe des papiers. ») : immobile tant que les conditions de vente ne sont pas cochées, elle sourit ensuite, et son portrait mène au paiement comme le bouton. Le prestataire ramène sur cette page, qui dit en grand « Paiement réussi » ou « Paiement refusé » (réessayer, ou continuer avec l'essai gratuit). | 06/12 | CEO | Livré en 0.2.136 : `payer-en-ligne.tsx` ; `ECRANS_DE_RETOUR.societe` = `/pme/payer/<id>` | Le moyen transmis est le premier que la base dit actif et accepté. La page de paiement du cabinet garde son choix de moyen |

### 4.9 Langues

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-LNG-01 | L'application s'ouvre en français par défaut, et non dans la langue du téléphone. | 10/10 et 11/10 | CEO | Livré : `DEFAULT_LOCALE = "fr"` (`apps/web/src/i18n/index.tsx:34`) | Aucune |
| DEC-LNG-02 | Tout texte existe en fr, en et ar, l'arabe en RTL. L'absence de relecture native des textes anglais et arabes ne retarde pas le lancement : un natif les relit dans la semaine. | 02/12 | CEO | Livré (parité des clés éprouvée) | La relecture arabe n'est pas faite ; voir DAP-LNG-01 |

### 4.10 Mobile et CI

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-MOB-01 (la coque ne vend rien) | La coque Android n'affiche aucun prix, aucune offre, aucune recharge, aucun paiement, aucune acceptation d'abonnement. Le commerce passe par le web et la PWA. Seule l'invitation sur une place incluse reste ouverte dans la coque. | 22/10 et 23/10 | CEO | Livré : `packages/socle/src/commerce.ts`, `outils/coque-sans-commerce.mjs`, 20261023120000 | La coque n'affiche donc ni l'essai ni sa fin |
| DEC-MOB-02 (émulateur de CI) | La coque de l'émulateur de CI ne suit aucun canal de mise à jour en vol et n'envoie aucune statistique à Capgo. | 24/11 | Équipe technique (PR #466) | Livré : `.env.coque-emulateur`, `capacitor.config.ts` | Le déblocage du compte Capgo est ouvert ; voir DAP-MOB-01 |
| DEC-MOB-03 (versions) | Une seule ligne de numéros de version sert aux écrans et à la coque ; aucun numéro n'est réutilisé. La source unique est `package.json`. | 06/09 | Équipe technique | Livré : 0.2.133 | Voir DAP-MOB-02 (UX-27) |
| DEC-MOB-04 (protection de `main`) | `main` exige cinq contrôles (api, web, atelier, epreuves, image-ocr) sur une branche à jour, sans contournement. La CI tourne sur toute PR. Une étiquette `v*` ne se pose que sur un commit à CI verte. Le pilote et la production se déploient par `deployer.yml`, avec l'approbation de l'environnement GitHub. Le staging suit `main` seul. | 14/11 et 24/11 | CEO | Livré (`ci.yml`, `images.yml`, gardes de `ota.yml` et `android.yml`) | L'approbation des environnements GitHub n'est pas vérifiable ici |
| DEC-MOB-05 (épreuves payantes) | Les bancs, mesures et épreuves payantes se lancent à la main seulement, sous plafond. | 11/2026 | CEO | Livré (`workflow_dispatch`) | Aucune |
| DEC-MOB-06 (Sentry) | Sentry ne reçoit que les plantages de la coque, sans corps, en-têtes, cookies ni console. | 10/11 | CEO | Livré (les `.env.coque-*` portent un DSN) | Le DSN est aussi posé pour l'émulateur, contrairement au document : écart mineur |
| DEC-MOB-07 (Android pour la PME) | L'application Android est l'espace du dirigeant de PME, rien d'autre. Le cabinet et la vitrine restent sur le web et la PWA. Dans la coque, `/` et `/office` mènent à `/pme`. | 06/09 | CEO | Livré | Les écrans du cabinet restent dans le paquet tant qu'ils partagent le code des routes : c'est une question de poids, pas de produit |

### 4.11 Infrastructure et lancement

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-INF-01 (lancement) | Malica Office est lancé le samedi 5 décembre 2026, ouvert à tous les clients. | 29/11 ; ouverture à tous : 02/12 | CEO | Sans objet | Réserve de l'équipe technique : une ouverture à tous expose tous les clients à un incident non mesuré (migration sur une vraie base, paiement réel, vraies pièces). Un retour arrière prêt est indispensable ; voir DAP-INF-01 |
| DEC-INF-02 (périmètre figé) | Le périmètre du GO est figé : aucune fonctionnalité nouvelle avant le lancement, sauf défaut bloquant un client. Les 69 lignes NON_VÉRIFIABLE_ICI (41) et ACTION_CEO (28) sortent du GO. Elles restent dans la matrice, marquées « hors périmètre du GO, à faire après », et ne sont pas vertes. | 02/12 | CEO | Sans objet | Un GO sur le périmètre restant ne dit rien du pilote réel, des pièces réelles, de la relecture arabe ni des ratifications |
| DEC-INF-03 (indispensables) | Avant le lancement, deux choses sont indispensables : la sécurité du paiement Flouci et la protection des données des clients. Les petites améliorations viendront après. | 29/11 | CEO | Voir DAP-PAY-01 et DAP-SEC-01 à 05 | Aucune |
| DEC-INF-04 (QA) | La QA de bout en bout est menée dans la session d'intégration, après la mesure finale verte. Le prompt d'une session dédiée est conservé en annexe. | 02/12 | CEO | Sans objet | Aucune |
| DEC-INF-05 (pilote) | Le pilote tourne sur Google Cloud (europe-west1, crédits Google for Startups), arrêté de 0 h à 10 h (Tunis), SSH fermé, accès par tunnel IAP. Budget : 150 $ hors crédits. Adresse : `pilote.malica-office.algoria-factory.com`. | 15/11 | CEO | Livré : `infra/gcp/pilote-domaine.sh`, `deployer.yml` | L'arrêt de nuit est incompatible avec une production ; voir DAP-INF-02 |
| DEC-INF-06 (déploiement sans clé) | Le serveur ne détient aucune clé de dépôt : la CI dépose le code (paquet git) et prête un jeton le temps d'un `pull`. | 12/10 | Organisation GitHub (clés de déploiement interdites) | Livré : `infra/porte-ssh.sh` | Aucune |
| DEC-INF-07 (archive) | Rien n'est créé sur Google Cloud Storage sans l'accord du CEO. L'archive est envisagée après le pilote. | 05/10 | CEO | Non codé, volontairement | Voir DAP-INF-05 |

### 4.12 Sécurité

| Id | Décision en vigueur | Date | Décideur | État dans le code | Réserves |
|---|---|---|---|---|---|
| DEC-SEC-01 (cloisonnement) | La RLS est activée et forcée sur toutes les tables métier. Les clients n'écrivent que par des portes `security definer`. Les vues sont en `security_invoker`. L'absence d'enregistrement vaut refus explicite. | 17/10 | Équipe technique (règles R6, R7) | Livré (`les-clients-n-ecrivent-que-par-les-portes.test.ts`, test d'architecture) | Aucune |
| DEC-SEC-02 (données réelles) | Le dépôt ne contient aucune donnée client réelle. Une épreuve ne porte jamais un identifiant réel. La seule donnée réelle du jeu d'essai est l'identité d'ALGORIA FACTORY. | 04/10 | CEO | Partiel : un mot de passe d'essai reste en clair dans `outils/comptes-de-parcours.json` (RC-1) | Voir DAP-SEC-01 |
| DEC-SEC-03 (accès total) | Un opérateur de la Tour peut s'accorder l'accès total, au rôle le plus haut, sans prendre de place : l'octroi est motivé, daté, en ajout seul et journalisé. L'espace privé des autres reste fermé. | 05/11 | CEO | Livré : 20261129090000 ; consultation journalisée dans `audit.journal_plateforme` (410100) | Aucune trace n'est lisible par le client (RC-7), contrairement à la convention de pilote ; voir DAP-SEC-03 |
| DEC-SEC-04 (journaux) | Les journaux sont en ajout seul (`audit.event_log`, `agents.agent_runs`, `audit.journal_client`). | 2026 | Équipe technique (règle R7) | Livré | Aucune |
| DEC-SEC-05 (licence du code) | Le code est sous licence propriétaire AF-PSL-1.1, avec la clause NO AI USE. | 20/11 | ALGORIA FACTORY SARL | Livré : `LICENSE.md` | La clause pénale (§12) reste à fixer par un conseil |

## 5. Décisions à prendre

Chaque question donne son identifiant, la question précise, les options, une recommandation technique, qui tranche, et l'échéance par rapport au lancement du 5 décembre 2026. Tout engagement externe, budget ou contrat est préparé par l'équipe technique et validé par le CEO hors conversation.

### 5.1 Ratifications

- **DAP-RAT-01 — Ratifier les règles proposées.** Les règles R-C21, C22, C36, C51 (partie maintenue : C52, T15), C54/D10·28/11, C57/C58, C60 et C68 sont codées et testées, sans ratification écrite. La fiche `decisions-restantes.md` est citée mais absente du dépôt. Options : ratifier telles quelles, ou amender règle par règle (le cas de test suit la référence `reference.ts`). Recommandation : ratifier en bloc. Chaque règle est la plus proche des règles R1-R9, et toutes sont jouées par l'oracle. Consigner aussi DEC-FAC-04 (C24/D3·28/11, tranchée le 28/11), ainsi que les défauts appliqués D1·28/11, D4·28/11, D6·28/11, D9·28/11, D10·28/11 et D12·28/11. Qui : CEO. Échéance : avant le 5/12, puisque ces règles chiffrent des montants réels.
- **DAP-FAC-04 — Transmission du titulaire (R-01, C33).** Quand le titulaire change, le nouveau paie une période neuve et l'ancien perd la valeur non utilisée de sa période. Options : (a) rien reporté (codé) ; (b) reporter la valeur non utilisée sur la première facture du nouveau titulaire. Recommandation : (b) si les transmissions entre personnes d'une même société sont fréquentes, car (a) fait payer deux fois les mêmes jours du point de vue de la société. Sinon, (a) avec un message clair avant le geste. Chiffrer l'impact avant de trancher. Qui : CEO. Échéance : avant le 5/12 pour la ratification ; (b) se coderait après.

### 5.2 Fiscal et réglementaire

- **DAP-FISC-01 — Marge de 6 % ou 7 % et assiette de la retenue (SOC-03, SOC-13).** Le taux de la marge d'exclusion de la retenue de TVA (art. 19 bis CTVA) est en question. 6 % figure dans les éditions 2018, 2022 et 2023 ; 7 % dans l'édition 2024 de l'Imprimerie Officielle, qui cite l'art. 43 de la loi 2017-66. La question porte aussi sur l'assiette de la retenue de 1,5 % (TTC avec ou sans timbre ; HT + TVA aujourd'hui) et sur sa place dans l'écriture. Options : garder 6 % en `a_confirmer` (état actuel), ou publier 7 % par la Tour après lecture du texte. Recommandation : lire l'art. 43 de la loi 2017-66 au JORT, puis le texte consolidé 2026. Publier la valeur confirmée par `plateforme.fiscalite_publier`, datée, sans migration. Poser aussi à l'expert-comptable les questions du dossier de retenue du 02/12 : date d'effet des 25 %, seuil par paiement ou par facture, immeubles et fonds de commerce. Qui : expert-comptable, puis CEO. Échéance : avant le 5/12 si la retenue est annoncée au lancement ; sinon, le bandeau « à confirmer » suffit.
- **DAP-FISC-02 — Pack TN 2026.1 (CAB-46, N3).** Le pack n'est pas ratifié (`validated_by` nul). 21 valeurs sont `a_confirmer` : 20 paramètres CNSS et la marge de la retenue de TVA. 10 valeurs sont `non_trouve`. La facturation lit pourtant ce pack pour le taux de TVA et le timbre. Options : (a) ratifier par l'expert-comptable ; (b) ratifier au moins la TVA et le timbre, garder le bandeau « non ratifié » sur le reste. Recommandation : (b) avant le lancement. Vérifier d'abord en base que la TVA et le timbre sont `confirme` (`ref.tva_rates`, `ref.socle_params`), puis compter : `select count(*) from ref.fiscal_parameters where confiance = 'a_confirmer'`. Facturer sur un référentiel non ratifié est un risque en cas de contrôle. Qui : expert-comptable, puis CEO. Échéance : avant le 5/12 pour la TVA et le timbre ; après pour la CNSS.
- **DAP-FISC-03 — Calendrier fiscal (TOU-21).** Il faut fixer l'article du report DGI, la date de télédéclaration du 20, et les fêtes mobiles (Aïd, Mouled, Nouvel an hégirien), absentes du référentiel. Options : poser les fêtes chaque année depuis la Tour, ou les calculer. Recommandation : les poser depuis la Tour, datées, chaque année, sur source officielle. Qui : expert-comptable. Échéance : avant la première échéance après le 5/12.
- **DAP-FISC-04 — Numérotation sans trou.** Réglé, plus aucune décision à prendre : le compteur par série et par année est verrouillé dans la transaction d'émission (`numero_de_facture`, `facturation.compteurs_factures`, 20261231200000:133-142) ; une émission annulée ne consomme pas de numéro, ce qui répond à l'exigence de série continue de l'art. 18 III-1 du CTVA. Les séries `MO-TN-I11` et `MO-TN-AV` sont décidées par le CEO (01/12, DEC-FAC-02).
- **DAP-FISC-05 — Risque en cas de contrôle sur les positions fiscales décidées.** Ce n'est plus une décision à prendre : le CEO a décidé le 01/12 que Malica vend des licences et non un service (DEC-FAC-12), et il tient pour confirmés l'absence d'El Fatoora avec la série propre `MO-TN-I11`, la forme de l'avoir, le fait générateur (confirmé par l'expert-comptable le 28/11) et le préavis de 30 jours (DEC-FAC-02). Il ne recourt pas au conseil fiscal externe. Risque qui subsiste : en cas de contrôle, aucun écrit de conseil externe n'appuie ces positions ; la LF 2026 (art. 53) étend la facture électronique aux services, d'après des sources secondaires ; selon le CEO, le projet de LF 2027 reporte El Fatoora à 2028 (texte non consulté ici). Si une obligation s'avère, elle se régularise par un passage à TTN, jamais en masquant. Qui suit : CEO.
- **DAP-FISC-06 — Mentions de la facture et de l'avoir.** Tranché par le CEO le 01/12 (DEC-FAC-02) : forme du numéro, timbre de la facture, avoir sans timbre et TVA de l'avoir imputée au mois d'émission (`plateforme.reglages_avoirs`). Plus aucune décision à prendre ; le risque en cas de contrôle est suivi en DAP-FISC-05.
- **DAP-FISC-07 — Descente sans avoir et CGV.** Une descente ne rend rien : la période payée reste due (DEC-FAC-05). Les CGV disent encore « prorata des jours ouverts, payable à réception » (art. 6) et « l'année au premier jour du mois suivant » (art. 8). Options : corriger les CGV selon la règle simple, ou changer le produit. Recommandation : corriger les CGV hors du dépôt (site) avant le lancement, et faire valider la clause « aucun avoir à la descente ». Qui : CEO et juridique. Échéance : avant le 5/12.

### 5.3 Facturation et abonnement

- **DAP-FAC-02 — Durée de validité d'un devis de montée (R-12, C60).** Le devis fige le jour (D1·28/11), mais ne se périme que s'il est remplacé ou retiré. Un devis payé longtemps après garde une période antidatée. Options : (a) pas de borne ; (b) péremption après N jours, N en paramètre daté. Recommandation : (b), avec N de l'ordre de la durée du lien de paiement ou de quelques jours ; au-delà, un nouveau devis est calculé. Qui : CEO. Échéance : après le 5/12 ; le risque est faible tant que le lien expire en 60 minutes.
- **DAP-FAC-03 — Destinataires du courriel de préavis de prix (RS-5, N8).** Le préavis de 30 jours ne produit qu'une alerte dans l'application. Options : alerte seule, courriel aux titulaires et aux comptabilités payeuses, ou courriel à tous les utilisateurs. Recommandation : un courriel aux payeurs (titulaires et comptabilités) par `notif`, en fr, en et ar, ouvert avant la première publication d'une nouvelle grille. La règle 9 dit « tous les utilisateurs » : le CEO confirme s'il veut aussi les non-payeurs. Qui : CEO. Échéance : avant toute publication de prix ; aucune n'est prévue avant le 5/12.
- **DAP-FAC-05 — Coordonnées sur les chemins hors ligne (N1, T9).** `virement_encaisser`, `virement_constater` et `demande_regler_hors_ligne` font naître une facture dont le matricule et l'adresse peuvent être nuls. Or une facture est immuable. Options : refuser sans coordonnées complètes, ou émettre puis corriger par avoir. Recommandation : refuser, avec le même contrôle que `paiement_cgv_accepter` ; l'exiger aussi à l'activation par une comptabilité. Qui : CEO. Échéance : avant le 5/12. C'est un défaut fiscal, mais il demande une décision, car il touche un geste de la Tour.
- **DAP-FAC-08 — Solde créditeur d'une comptabilité.** Aujourd'hui, ce solde se rembourse seulement. Options : déduire du relevé suivant (comme pour la PME), ou rembourser seulement. Recommandation : le déduire du relevé suivant, pour garder une seule règle. Qui : CEO. Échéance : après le 5/12.
- **DAP-FAC-09 — Un ou deux courriels par paiement.** Un paiement envoie le reçu, puis la facture réglée. Options : fondre les deux en un reçu-facture, ou garder deux courriels. Recommandation : les fondre, sur le modèle d'Anthropic, et confirmer en même temps le classement de `abonnement.a_payer` et `releve.*` (D14). Qui : CEO. Échéance : après le 5/12.
- **DAP-FAC-10 — Résiliation depuis l'espace client.** La porte `public.abonnement_resilier` existe, mais aucun écran PME ne l'appelle, alors que les CGV promettent le geste. Options : livrer l'écran, ou retirer la clause. Recommandation : livrer l'écran (peu de code, la porte et le dépôt `resilierAbonnement` existent). Le périmètre est figé : à traiter comme un défaut bloquant s'il faut tenir la promesse des CGV au lancement. Qui : CEO. Échéance : avant le 5/12, ou retrait de la clause.
- **DAP-FAC-11 — Plafond du rattrapage (R-11).** `rattrapage_mois` n'a qu'une borne basse. Options : un plafond haut en paramètre, ou statu quo. Recommandation : un plafond haut en paramètre. Qui : CEO. Échéance : après le 5/12.
- **DAP-FAC-12 — Attendus périmés de la matrice.** Les attendus AFF-02, 05, 06, 09, 10, PAY-19 et PAY-26 datent d'avant la règle du 28/11. Un « attendu proposé » est rédigé (colonne Z de la matrice) ; il faut aussi expliquer les 46 cas non jouables de l'oracle. Recommandation : valider les textes proposés. Qui : CEO. Échéance : après le 5/12 (lignes hors périmètre du GO).

### 5.4 Paiement

- **DAP-PAY-01 — Go/No-go sécurité de Flouci et premier paiement réel.** Flouci n'a tourné qu'en bac à sable. Le webhook reçu sur le pilote (PAY-02), la saisie de carte et les CGV (PAY-29) ne sont pas joués. Les clés de production doivent être posées en secret d'environnement. Options : ouvrir le paiement réel le 5/12, ou ouvrir l'inscription et l'essai en gardant le paiement réel fermé jusqu'au Go. Recommandation : ne pas ouvrir le paiement réel sans le Go. Il faut un parcours complet en bac à sable sur le pilote (inscription, essai, paiement, renouvellement, recharge, double lien, fermeture à J+14, réouverture), puis un paiement réel de faible montant remboursé. Qui : CEO. Échéance : avant le 5/12.
- **DAP-PAY-02 — Paiement récurrent Flouci (P-REC).** Options : rester sur le lien de paiement, ou intégrer l'API Recurring Payments (portefeuille Flouci seul ; carte « bientôt »). Recommandation : après le lancement. Il faut d'abord demander à Flouci si l'application ALGORIA FACTORY est activée en production et en bac à sable, comment changer le montant d'un abonnement, quels sont les frais et ce que voit le client. Il faut aussi articuler l'annulation par Flouci (environ 11 jours après le premier échec) avec la fermeture Malica à 14 jours. D'ici là, dire « non disponible » pour la recharge automatique (N12). Le jour de l'intégration, ajouter à la matrice les scénarios PAY-REC (création, première charge, renouvellement, échec et relances, annulation par le client ou le marchand, doublon 409, webhook rejoué). Qui : CEO. Échéance : après le 5/12.
- **DAP-PAY-03 — ClicToPay réel (P-CTP, N11).** L'adaptateur n'a ni délai de session ni notification entrante, et n'a jamais été éprouvé contre le service réel. On ne sait pas non plus s'il accepte un second `register.do` avec le même `orderNumber`. Options : ouvrir, ou ne pas ouvrir. Recommandation : ne pas l'ouvrir avant un essai sur le bac à sable de la banque. Qui : CEO (accès de la banque). Échéance : après le 5/12.

### 5.5 Cabinet et accès

- **DAP-CAB-01 — Case « le client paie seul » (AFF-15, D2·25/11).** La décision est prise mais pas codée. Options : la construire maintenant, ou après le lancement. Recommandation : après le lancement, sauf si des cabinets entrent en production dès le 5/12 avec des clients qui paient seuls. Qui : CEO. Échéance : après le 5/12.
- **DAP-CAB-02 — Titulaire qui perd le rôle de dirigeant (AFF-22).** Personne ne peut plus payer, changer d'offre ni transmettre. Options : un autre dirigeant reprend le paiement par une transmission confirmée, ou la Tour transmet avec motif. Recommandation : la reprise par un dirigeant actif, avec l'accord du nouveau titulaire (D1·25/11), et une porte de la Tour en secours. Qui : CEO. Échéance : après le 5/12.
- **DAP-CAB-03 — Deux comptabilités sur une licence (R-08, N5).** Options : une contrainte de base par licence, ou un garde par fonction seulement. Recommandation : la contrainte d'exclusion par licence, et le garde de `acces_proposer` recopié dans `acces_repondre`. Qui : produit et architecture. Échéance : après le 5/12 ; le plafond `LEAST` borne déjà le dégât.
- **DAP-CAB-04 — Comptable interne (C-1, C-4).** Le siège PME pris par le comptable interne est-il payant ou gratuit ? Une société qui n'a qu'un comptable interne peut-elle encore inscrire ses écritures ? Recommandation : siège gratuit ; vérifier au code le refus `refus.inscription.reservee_au_cabinet` (INCERTAIN). Si le refus existe, ne pas livrer la règle tant que l'écran du comptable interne n'existe pas. Qui : CEO. Échéance : avant le 5/12 pour la vérification.
- **DAP-CAB-05 — Écritures d'un dossier sans cabinet (S2-A, S2-B).** Qui lit les écritures d'un dossier autonome ? Les écritures de règlement restent-elles lisibles de la PME sous mandat ? Recommandation : le dirigeant lit tout dans un dossier autonome ; le geste de règlement est déplacé en base. Qui : CEO. Échéance : après le 5/12.
- **DAP-CAB-06 — Rallumer les notes d'honoraires.** Six prérequis sont à lever : le nom « note d'honoraires » (art. 18 CTVA), la retenue, la facture électronique, la confirmation avant émission, l'affichage du forfait, le dépôt chez la PME. Recommandation : rien avant l'avis du conseil fiscal. Qui : CEO et conseil fiscal. Échéance : après le 5/12.
- **DAP-CAB-07 — Lecture faite par un expert de cabinet (A-1 à A-4).** Elle est comptée sur la licence du client (choix par défaut). Recommandation : garder ce choix, et ajouter la colonne « consommée par » visible du client, par honnêteté. Qui : CEO. Échéance : après le 5/12.

### 5.6 Sociétés et licences

- **DAP-SOC-01 — Sociétés sans licence en production (D18).** Le comptage n'a pas été fait, et les valeurs par défaut de `plateforme.licence_ouvrir` (offre, date de départ, essai) ne sont pas confirmées. Recommandation : jouer la requête de lecture sur la base cible, confirmer les valeurs par défaut, licencier ou archiver chaque société, puis rejouer jusqu'à zéro. Il faut aussi saisir l'émetteur (`facturation.emetteurs`) : sans lui, aucune facture ne naît. Qui : CEO (opérateur). Échéance : avant le 5/12.
- **DAP-SOC-02 — Garde « Tunisie seule » (RS-9).** Le périmètre est décidé mais pas contraint. `create_organization` accepte toute juridiction dotée d'un pack, et la base contient XOF et EUR. Options : un garde explicite (refus nommé `refus.facturation.juridiction_non_ouverte` si la juridiction du client diffère de celle de l'émetteur, ou si la devise diffère de celle du pack), ou statu quo. Recommandation : le garde explicite, avec son test, sans toucher aux factures émises. Une facture tunisienne à un client étranger serait silencieuse et fausse. Le pack Sénégal (SOC-12) est sans objet tant que le périmètre reste la Tunisie seule. Qui : CEO. Échéance : avant le 5/12 si l'inscription est ouverte à tous ; sinon, juste après.
- **DAP-SOC-03 — Modèle « dossier fiscal » par matricule.** Trois questions : une boutique compte-t-elle comme un espace payant ? Deux MF chez un même titulaire donnent-ils une licence par MF ou une licence de groupe avec une facture par MF ? La TVA d'un MF à établissements secondaires se dépose-t-elle par le siège ? Recommandation : facturer par dossier (une boutique n'est pas payante) ; une licence par MF au départ ; la question de TVA va à l'expert. Qui : CEO, expert-comptable. Échéance : après le 5/12.
- **DAP-SOC-04 — Verrou de période close (SOC-09).** Options : construire le refus d'écriture en période close, avec réouverture tracée, ou ne rien construire. Recommandation : le construire après le lancement, avec une réouverture motivée et journalisée. Qui : CEO. Échéance : après le 5/12.

### 5.7 OCR, lecture, assistant et écrans

- **DAP-LNG-01 — Mot arabe pour « mandat » (UX-07) et relecture arabe.** Trois mots sont aujourd'hui employés. Qui : relecteur natif, puis CEO. Échéance : dans la semaine après le 5/12 (DEC-LNG-02).
- **DAP-LEC-02 — Objectif du moteur.** L'objectif de 90 % de pièces prouvées est jugé inatteignable sans preuves par type de pièce (plafond estimé à 92,2 %). Recommandation : fixer l'objectif sur les pièces prouvables, avec 100 % traitées. Qui : CEO. Échéance : après le 5/12.
- **DAP-LEC-03 — Plafonds de la relecture de nuit et rétention du journal d'observabilité.** Les valeurs de départ sont INCERTAINES : 1 $ et 200 relectures par dossier, 20 $ par 24 h, et 90 jours de rétention. Recommandation : mesurer une nuit sur le staging, puis fixer les valeurs en base. Qui : CEO. Échéance : après le 5/12.
- **DAP-LEC-04 — Nature du reçu de dépense.** Options : pièce de caisse rattachée à la pièce d'origine, ou récapitulatif. Recommandation : pièce de caisse, non comptabilisable (état du code). Qui : CEO. Échéance : après le 5/12.
- **DAP-AST-01 — Quota de l'assistant par offre (M-3).** Aujourd'hui, aucune offre ne borne le chat. Recommandation : mesurer le coût d'une question, puis fixer un quota par offre en base. Qui : CEO. Échéance : après le 5/12.
- **DAP-AST-02 — Erreur serveur sur les textes fiscaux (AST-01).** La cause probable est un double suffixe `/compatible-mode/v1` dans `QWEN_BASE_URL`, ou une clé absente. Ce n'est pas une décision, mais le CEO décide si l'assistant fiscal fait partie du lancement. Recommandation : lire le journal du pilote, corriger la variable, puis garder l'assistant fiscal au lancement seulement si l'épreuve passe. Corriger aussi la donnée du corpus qui fait refuser le taux de l'IS. Qui : CEO. Échéance : avant le 5/12.

- **DAP-UX-01 — Réponse à l'inscription (ONB-04).** Options : (a) garder l'oracle actuel (409 contre 201 : l'inscription ouvre une session immédiate) ; (b) imposer la confirmation de l'adresse avant toute session. Recommandation : (b), car la réponse ne doit rien dire de l'existence d'un compte. Le code a déjà un test qui va dans ce sens (`l-inscription-et-la-connexion-ne-disent-rien-du-compte.test.ts`) ; vérifier son périmètre. Qui : CEO. Échéance : après le 5/12 (ligne hors périmètre du GO).
- **DAP-UX-02 — « Dossier » ou « client » (REV-23).** Quatre messages de fin de mandat disent « Le dossier a mis fin au mandat ». Recommandation : écrire « le client » côté cabinet et « vous » côté PME, en fr, en et ar. Qui : CEO. Échéance : après le 5/12.
- **DAP-UX-03 — Gestes de l'écran sobre (9/12, branche `fix/family-screens`).** Défauts appliqués en attendant l'arbitrage : (a) une pièce PRIVÉE n'offre que « Classer dans la société » — le circuit (`gestesDuCircuit`) ne transmet que depuis la société ; « Transmettre » direct depuis le privé demanderait un geste qui range puis envoie. (b) Sur une pièce de la société, « Classer dans la société » porte la décision de ne pas l'envoyer (`useGarder`), la même porte que « Garder dans la société » de la facture. (c) « Garder en privé » n'apparaît ni sur une pièce déjà privée, ni sur une pièce qui n'est pas la sienne. (d) Sans cabinet engagé, une pièce de la société n'a aucun geste sobre (elle est « Rangée »). Qui : CEO. Échéance : avant la recette des écrans par type.
- **DAP-UX-04 — Note de pièce (9/12).** Longueur maximale de départ : 280 caractères, réglage daté `plateforme.reglages_note_de_piece` (INCERTAIN, à revoir sur usage). Aucun écran de la Tour ne la règle : une nouvelle valeur s'ajoute par migration (ligne datée, motivée). La note reste sur l'ancienne pièce quand la photo est reprise (version courante) : la reporter sur la nouvelle version est à décider. Qui : CEO. Échéance : après la recette.

### 5.8 Mobile, version et dépôt

- **DAP-MOB-01 — Mises à jour en vol bloquées (Capgo).** Le compte a dépassé son quota à cause des émulateurs de la CI. Le blocage dure jusqu'à la fin du cycle, le 4/12. Options : crédits, plan supérieur (39 $ par mois), ou demande au support de retirer les appareils d'émulateur. Recommandation : la demande au support d'abord ; à défaut, un build natif sur la piste interne, comme pour 0.2.129. INCERTAIN : l'état du compte au 02/12. Qui : CEO (budget). Échéance : avant le 5/12.
- **DAP-MOB-02 — Version 0.2.134 (UX-27).** `package.json` porte 0.2.133 sur `main` et sur la branche. Le pilote affiche 0.2.133, et aucun commit ne passe à 0.2.134. Options : numéroter la livraison du 5/12 en 0.2.134 (ou plus), ou garder 0.2.133. Recommandation : monter la version dans `package.json` au moment de la fusion (règle « jamais réutilisé ») et déployer ce numéro sur le pilote avant la production. Qui : CEO. Échéance : avant le 5/12.
- **DAP-MOB-03 — Nom du dépôt GitHub.** Le dépôt est `ALGORIA-FACTORY/malica-office`, mais la condition d'identité fédérée de `android.yml` n'accepte que `wbarouni/malica-office` (`.github/workflows/android.yml:18`). Options : aligner la condition côté Google Cloud, ou garder l'ancien nom. Recommandation : lire la condition Workload Identity sur Google Cloud et l'aligner sur `ALGORIA-FACTORY/malica-office`, sinon la publication Play peut échouer. Qui : CEO et exploitation. Échéance : avant la prochaine publication Android.
- **DAP-MOB-04 — Push.** Le push n'est pas livré. Recommandation : une décision de produit d'abord, puis les identifiants APNs et FCM. Qui : CEO. Échéance : après le 5/12.

### 5.9 Infrastructure et lancement

- **DAP-INF-01 — Retour arrière.** La réserve du 02/12 exige un retour arrière prêt. Il manque aujourd'hui une migration sur la version PostgreSQL de production, une restauration répétée sur le pilote et un plan pour un schéma qui n'a pas de retour arrière. Recommandation : avant l'ouverture, une sauvegarde vérifiée et une restauration chronométrée sur une copie. Il faut aussi la procédure écrite (redéployer la version précédente, restaurer la base, couper le périmètre de facturation par les interrupteurs) et une personne nommée pour la décision. Qui : CEO. Échéance : avant le 5/12.
- **DAP-INF-02 — Environnement de production.** Le pilote s'arrête de 0 h à 10 h, et l'environnement `production` n'était pas créé au 11/11 (M-12). Options : promouvoir le pilote, sans arrêt de nuit, ou créer la production. Recommandation : un environnement de production sans arrêt de nuit, avec l'approbation GitHub `production`, une limite de débit sur `/rpc` et sur `/malica` (RC-4, RC-5), et un moniteur de sauvegarde (`SAUVEGARDE_SIGNAL_URL`). Qui : CEO (budget). Échéance : avant le 5/12.
- **DAP-INF-03 — Fusion dans `main`.** La branche d'intégration n'est pas fusionnée et rien n'est poussé (§ 8). Les 459 demandes de fusion portent des signatures ajoutées automatiquement, à corriger depuis le compte GitHub du CEO. Recommandation : corriger les signatures, fusionner après la CI verte, puis ne garder que `main`. Qui : CEO. Échéance : avant le 5/12.
- **DAP-INF-04 — Convention de pilote (RC-6).** La convention du pilote (`docs/pilote/convention-pilote.md`, 23/11, retirée du dépôt par la branche de documentation, à garder hors du dépôt) déclare Hetzner en Allemagne, alors que le pilote est sur GCP europe-west1. Elle omet les sous-traitants de données : Anthropic, Qwen, DeepSeek, Brevo, Flouci, ClicToPay, Cloudflare. Elle ne dit rien de l'accès total opérateur. La déclaration INPDP est à traiter. Recommandation : réécrire la convention et la liste des sous-traitants avant le premier client réel, puis la faire relire par le juridique. Qui : CEO et juridique. Échéance : avant le 5/12.
- **DAP-INF-05 — Archive et droit à l'effacement (REV-11).** Un verrou de rétention de 10 ans (GCS) entre en conflit avec la purge sur demande. Options : deux compartiments (pièces comptables sous verrou, le reste purgeable), ou un seul. Recommandation : deux compartiments, décidés avec le juridique avant toute création. Qui : CEO et juridique. Échéance : après le 5/12.
- **DAP-INF-06 — OCR en production.** Le conteneur OCR (2 Go) est sous le profil `ocr` de `infra/compose.yml` ; son démarrage au pilote est INCERTAIN (vérifier `docker compose ps`). Options : le démarrer sur la machine actuelle, prendre une machine plus grande, ou s'en passer. Recommandation : mesurer d'abord la mémoire du modèle arabe dans le conteneur. Qui : CEO (budget). Échéance : avant le 5/12 si la lecture des photos est promise au lancement.

- **DAP-INF-07 — Revue de fin de pilote.** L'ancien modèle de revue de fin de pilote (lisible dans l'historique git) prévoit douze critères mesurés sur six semaines et signés par l'expert-comptable. Il est incompatible avec un lancement le 5/12 sur un pilote qui n'a pas tourné avec des données réelles. Options : abandonner ce modèle au profit du GO sur le périmètre figé, ou le garder comme revue à six semaines après le lancement. Recommandation : le garder comme revue après le lancement, mesurée sur la production, et le dire dans la documentation pour qu'aucun document ne promette un pilote préalable. Qui : CEO. Échéance : après le 5/12.

### 5.10 Sécurité

- **DAP-SEC-01 — Rotation des secrets (RC-1, RC-2, D22).** Un mot de passe est en clair dans `outils/comptes-de-parcours.json`. Des mots de passe de base figurent dans le fichier de consignes de la vague 1 sous `docs/` (lignes 58, 59, 518 et 531). Les clés des modèles n'ont jamais tourné, et des dumps d'avant purge restent sur le poste. Options : rotation seule, ou rotation puis purge de l'historique. Recommandation : rotation immédiate de tout secret qui a existé sur un serveur ou dans l'historique ; mots de passe d'essai sortis du dépôt (variable de CI) ; purge de l'historique avec accord explicite seulement. Qui : CEO. Échéance : avant le 5/12.
- **DAP-SEC-02 — Visibilité du dépôt.** Le dépôt GitHub est public. Il contient `docs/brevet/dossier-d-invention.md`, le moteur Sudoku et le banc : la nouveauté du brevet est en risque. Recommandation : passer le dépôt en privé tout de suite, puis consulter un conseil en propriété industrielle sur l'antériorité créée par la publication. Qui : CEO. Échéance : immédiate, avant le 5/12.
- **DAP-SEC-03 — Trace client des accès opérateur (RC-7).** L'accès total et la consultation de support sont journalisés côté plateforme seulement. Options : un journal lisible par le client, ou statu quo. Recommandation : inscrire chaque accès total et chaque consultation au journal du client (`audit.journal_client`), avec le motif, comme pour la réquisition. Qui : CEO. Échéance : avant le 5/12 si la convention promet cette trace ; sinon, juste après, en corrigeant la convention.
- **DAP-SEC-04 — Portes du paiement ouvertes au payeur (RC-3, N6, N7).** `paiement_inscrire` (`lien_cree`, `refuse`) et `paiement_signaler_anomalie` restent appelables par tout payeur, avec un détail `jsonb` non borné. Recommandation : retirer le droit `authenticated` de `paiement_inscrire`, borner le détail, et vérifier qu'aucune porte `/rpc` n'expose `set_config`. Qui : équipe technique, sur OK du CEO. Échéance : avant le 5/12, dans le cadre du Go de Flouci.
- **DAP-SEC-05 — Repli sur DeepSeek et information des clients (M-5).** Le repli transmet les mêmes données qu'au désignateur principal. Aucune désactivation par société n'existe. Recommandation : informer les clients dans la convention et les CGV, faire valider par un juriste, et prévoir un interrupteur par société. Qui : CEO et juridique. Échéance : avant le 5/12 si le repli est actif en production.

### 5.11 Opportunités relevées le 02/12 (non décidées)

- La revue du code du 02/12 relève des pistes de revenu, sans décision : programme revendeur pour les cabinets, achat au moment du quota, choix d'offre au paiement, offre Groupe, API de lecture. Qui : CEO. Échéance : après le 5/12.

## 6. Défauts et écarts ouverts

### 6.0 Cadre de lecture

- L'état est relevé au HEAD 12aab63e de la branche d'intégration `feat/facturation-regle-simple`. Un défaut dit « ouvert » ici est ouvert sur cette branche ; il l'est a fortiori sur `main` et sur tout environnement qui la suit.
- Le statut d'un point de la vérification du code (61 points) est repris tel quel : il fait foi. Les autres statuts viennent des mesures du 01 et du 02/12, de la matrice de recette v30 (HEAD de preuve d4d6d08d) et, quand c'était possible, d'une relecture du code au HEAD.
- Gravité : **bloquant** = à lever avant d'ouvrir le service à tous (argent, fiscalité, sécurité, droit) ; **majeur** = comportement faux ou non prouvé, avec un contournement ; **mineur** = gêne, dette ou défaut de forme. Quand la source ne donne pas la gravité, elle est jugée ici.
- Une campagne de correction est en cours sur des branches séparées pour RC-4, RC-5, N1, T7, T9, R-15, RC-3, RS-8, R-11, R-08, T2, R-14, RC-1 et RC-2. Ces points portent la mention « correction en cours sur branche, non intégrée » ; leur statut sera mis à jour à l'intégration.
- Identifiants homonymes : les dettes du 14/09 (D1 à D49) ne sont pas les décisions du CEO (D1 à D18) ; T1 à T10 (revue du 24/11) ne sont pas T01 à T10 (contre-analyse du 28/11) ; N1 à N14 (constats de la vérification du code) ne sont pas N1 à N8 (contre-analyse). Les seconds sont toujours suivis de « (contre-analyse) ».
- Chaque point garde un identifiant : celui de la matrice ou de la vérification du code quand il existe. Les anciens identifiants d'audit (EVA-, LD-, AUD-, G-, BANC-, etc.) ne sont repris que quand ils sont le seul nom du défaut.
- Les documents cités autrefois comme preuve ont été retirés du dépôt. Quand aucune preuve ne se lit dans le code, la ligne renvoie à l'historique git (parent du commit 75c774c2), où ils restent lisibles.
- Les points qui relèvent d'une décision et non d'un défaut sont renvoyés aux chapitres 4 et 5 (section 6.8).

### 6.1 Bloquants

#### Sécurité et secrets

- **RC-1** — Un mot de passe est en clair dans `outils/comptes-de-parcours.json`. Preuve : le fichier est suivi par git et porte une clé `motDePasse` (valeur non lue) ; le test `outils/comptes-de-parcours.test.mjs` interdit la recopie, pas le stockage. Il manque le retrait du dépôt, la rotation et la purge de l'historique. Traitement : correction en cours sur branche, non intégrée.
- **RC-2** — Des mots de passe de base et une chaîne de connexion figurent dans le fichier de consignes de la vague 1, `docs/prompts-…-vague-1.md` (lignes 58, 59, 518 et 531 ; valeurs non lues). Preuve : fichier suivi, dernier commit c25db6ee. Il manque le retrait et la rotation des secrets, car un secret commité reste dans l'historique. Même logique pour REC-JWT : un `JWT_SECRET` a été commité dans `docker/env/api.env`, fichier absent de l'arbre au HEAD mais présent dans l'historique. Traitement : correction en cours sur branche, non intégrée ; la rotation du `JWT_SECRET` reste à confirmer.
- **F-04** — Le dépôt GitHub est public alors que `LICENSE.md:10` le déclare confidentiel. Il contient le dossier d'invention (`docs/brevet/dossier-d-invention.md`), le moteur Sudoku et le banc, ce qui met en risque la nouveauté du brevet, ainsi que les secrets de RC-1 et RC-2. Preuve : revue du 02/12 et rapport de sécurité du 01/12. La visibilité réelle est INCERTAINE : la vérifier par `gh repo view`. Il manque le passage en privé après un balayage des secrets de tout l'historique (gitleaks). Traitement : décision du CEO hors conversation.
- **F-03** — La clé Brevo du staging a été lisible dans le journal public d'Actions pendant plus de cent déploiements (16/11), et aucune révocation n'est tracée. Preuve : `infra/les-cles-ne-sont-jamais-des-variables.test.mjs:1-6`, qui pose la règle depuis. INCERTAIN : vérifier dans la console Brevo la date de création de la clé active. Traitement : rotation, avec preuve conservée (CEO).
- **RC-4** — `/malica/carte` (corps jusqu'à 12 Mo, appel de modèle) et `/malica/pv` n'appellent pas `exigerLeDebit` : ces modèles payants tournent sans quota, sans budget et sans journal. Preuve : `apps/api/src/malica.ts:266` et `:550` ; `exigerLeDebit` n'est appelé qu'aux lignes 339 et 435. Traitement : correction en cours sur branche, non intégrée.
- **RC-5** — Aucune limite de débit ne protège `/rpc`. Preuve : `apps/api/src/app.ts:656` (`app.post("/rpc", exigerAppelant, …)`) ; les `rateLimit` ne couvrent que `/auth/*` et la notification Flouci. Le constat vaut aussi pour `/malica`. F-08 l'étend à `/pieces/:id/contenu` (40 Mo), `/impressions` et `/exports/bibliotheque`. Traitement : correction en cours sur branche pour `/rpc`, non intégrée ; F-08 n'est pas planifié.

#### Fiscalité et facturation

- **N1** — Une facture peut naître sans les coordonnées du client sur les chemins hors ligne. Le contrôle « matricule et adresse complets » ne vit que dans `paiement_cgv_accepter` (20261231310000:74), donc avant un paiement en ligne seulement. `plateforme.demande_regler_hors_ligne` (397800), `virement_encaisser` et `virement_constater` font naître une facture dont `destinataire_legal_id` et `client_adresse` peuvent être nuls ; la facture étant immuable (394500), l'erreur ne se répare que par un avoir. La même lacune vaut quand une comptabilité active un client sans matricule ni adresse. Points liés : **T7** (le matricule reste facultatif à `create_organization`, car `identifiant_verifier` rend null si le champ est vide, 20261110090400:20 ; le rattachement est audité, `licence.rattachee`, mais non notifié) et **T9** (`emission_du_cabinet` est supprimée, 370000:219 ; la facture du relevé reprend `o.legal_id` sans contrôle ; aucun test ne couvre le virement sans matricule). Traitement : correction en cours sur branche, non intégrée.
- **CAB-46 / N3** — La facturation lit un pack fiscal non ratifié. Le pack TN 2026.1 de `ref.jurisdiction_packs` a `validated_by` et `validated_at` nuls (20260824132104:6-9) et aucun état de publication ; il compte 21 paramètres `a_confirmer` (20 cotisations CNSS dans 20260831120600, plus `rs_tva_exclusion_marge`, passé à `a_confirmer` par 20261231499500) et 10 `non_trouve`. Le code de TVA standard et le timbre sont lus dans ce pack. INCERTAIN : statut `confirme` du taux de TVA et du timbre (lire `ref.tva_rates` et `ref.socle_params`) ; décompte à confirmer par `select count(*) from ref.fiscal_parameters where confiance = 'a_confirmer'`. Un bandeau « référentiel non ratifié » existe à l'écran. Traitement : ratification par l'expert-comptable, hors périmètre du GO.
- **N4** — Aucune correction du chapitre 7 n'est sur `main`. Un pilote ou une production qui suit `main` porte encore, entre autres, R-20, R-22, RC-3 et RC-8. Traitement : fusion de la branche d'intégration après la campagne en cours.

#### Droit et exploitation

- **F-05 / RC-6** — La notice de confidentialité et la convention de pilote sont inexactes. `apps/web/src/routes/confidentialite.tsx:97-98` annonce un hébergement Hetzner en Allemagne, alors que le pilote est sur Google Cloud (europe-west1, Belgique) ; les sous-traitants (fournisseurs de modèles, Brevo, Flouci, ClicToPay, Cloudflare) et le transfert hors de Tunisie (loi 2004-63) ne sont pas dits. La convention du pilote (dernier commit le 23/11, retirée du dépôt par la branche de documentation) est antérieure à la règle du 28/11 et aux décisions du 02/12. Il manque une notice et une convention réécrites, et la déclaration INPDP. Traitement : non planifié dans le code ; à porter au juridique.
- **P0-2 / EXP-3** — La dernière répétition de restauration consignée date du 04/10/2026, sur le staging seulement, alors que le critère est de moins de 30 jours. La décision du 02/12 exige un retour arrière prêt avant l'ouverture à tous. Preuve : registre de l'ancien guide d'exploitation (historique git). Il manque une répétition datée sur l'environnement de production, avec une preuve à J-1 et à J+7. Point lié : F-18 (rétention restic, pièces non chiffrées au niveau applicatif, promesse de dix ans de conservation). Traitement : à faire avant le 05/12.

### 6.2 Majeurs : facturation, abonnement, paiement

| Id | Défaut | Preuve | Ce qui manque | Traitement |
|---|---|---|---|---|
| R-08 / T2 / N5 | Deux accès de comptabilité sur deux sociétés d'une même licence peuvent être acceptés. La contrainte vaut par société seulement (`acces_sans_chevauchement`, 20261020110000:1116 ; `acces_un_seul_vivant` et `acces_un_seul_sortant`, 396500:66-68), et `acces_repondre` (396500:418) n'a pas le garde d'`acces_proposer` (396500:352). `periodes_v` additionne les parts, plafonnées par `LEAST(base_cabinet, prix_total_ht)` (391000:163). | `la-base-refuse-deux-comptabilites-pour-une-licence.test.ts` (même société seulement). | Une contrainte ou un garde au niveau de la licence. | Correction en cours sur branche, non intégrée. |
| R-11 | `rattrapage_mois` reste une borne sans plafond haut : `v_depuis = jour - rattrapage_mois` (397800:220) et `facturation_auto_regler` ne refuse que `< 1` (397840:79). Une échéance hors fenêtre se dit désormais (397830, `echeances_hors_fenetre`). | `une-echeance-hors-fenetre-se-dit.test.ts`. | Un plafond haut, ou la suppression de la borne. | Correction en cours sur branche, non intégrée. |
| RS-8 | Un échec d'ouverture de période s'écrit dans `montees_ouvertes.refus` (397000:224) et dans la file `a_regulariser`, mais la colonne `montees_ouvertes.refus` n'est relue par aucune fonction ni vue. | `un-paiement-recu-dont-l-effet-echoue-se-regularise.test.ts`. | Relire la colonne, ou la retirer. | Correction en cours sur branche, non intégrée. |
| R-15 | Le rattachement d'une société à la licence du dirigeant est audité (`licence.rattachee`) mais non notifié. Le retrait de proposition est corrigé (AFF-12). | `la-proposition-retiree-ne-s-accepte-plus.test.ts`. | La notification du rattachement. | Correction en cours sur branche, non intégrée. |
| R-14 | « Le cabinet repreneur ne peut pas affecter » : l'intitulé est elliptique et le cas n'est pas vérifiable. Piste : `acces_proposer` (396500:352) n'admet un entrant que si l'accès en place a `fin_demandee_le`. | `la-comptabilite-qui-n-a-pas-invite-n-attribue-rien.test.ts`. | Une reproduction du cas. | Correction en cours sur branche, non intégrée. |
| RC-3 / F-02 | `public.paiement_inscrire` reste exécutable par `authenticated` (20261023150000:226). Le « payé » qui fait entrer de l'argent est gardé (398500, `refus.paiement.constat_reserve` : API ou Tour seulement), mais les états `lien_cree` et `refuse` restent à la portée du payeur. | `l-argent-recu-se-constate-par-l-api-ou-la-tour.test.ts`. | Le retrait du droit, ou une porte dédiée. | Correction en cours sur branche, non intégrée. |
| N7 / N14 | `paiement_signaler_anomalie` et `paiement_inscrire` (`lien_cree`, `refuse`) sont appelables par tout payeur, avec une référence et un `p_detail jsonb` libres et non bornés. Cela peut polluer la file `a_regulariser` et `audit.event_log`, sans toucher à l'argent. L'état `refuse` n'est pas contrôlé contre le prestataire. | Vérification du code (N7, N14). | Une borne du `jsonb` et un contrôle du refus. | Suit RC-3 (campagne en cours). |
| N6 | La garde du paiement repose sur des variables de session (`malica.constat_de_l_api`, `malica.constat_par_la_tour`, `malica.paiement_simulateur`). Elle est sûre tant qu'aucune porte n'expose `set_config` ou du SQL libre : INCERTAIN. | Vérification du code (N6). | Un balayage du catalogue des portes. | Non planifié. |
| RS-5 / N8 | Pour le préavis de prix, seule l'alerte dans l'application s'écrit (394700) ; aucune diffusion par courriel n'existe, et les destinataires « tout le monde » sont INCERTAINS. Le trou `date_deja_publiee` est INCERTAIN. | `un-prix-publie-ne-se-reecrit-jamais.test.ts`, `la-tour-publie-la-grille.test.ts`. | L'envoi d'un courriel aux abonnés concernés. | Non planifié. |
| RS-9 / N4 (contre-analyse) | Le périmètre Tunisie n'est pas gardé : un seul pack existe (TN 2026.1), mais `create_organization` accepte toute juridiction dotée d'un pack, et `ref.devises` contient XOF et EUR. La simulation du 28/11 a facturé un client sénégalais en TND avec TVA et timbre tunisiens, sans erreur ; un émetteur tunisien avec la devise XOF étiquette des montants tunisiens en FCFA. | Vérification du code (RS-9) ; aucun garde `refus.facturation.juridiction_non_ouverte` au HEAD. | Un garde de juridiction en base. | Non planifié : la décision « Tunisie seule » n'est pas une contrainte codée. |
| P-REC / N12 / F-14 | Aucun paiement récurrent n'existe : Flouci se limite à `generate_payment` et `verify_payment` (`apps/api/src/paiement/prestataires.ts`), et `prestataires_paiement.debit_automatique` est faux partout, donc la recharge automatique est inerte. Le remboursement est un acte comptable en base, sans appel à l'API de remboursement. | `les-moyens-de-paiement-vivent-en-table.test.ts`. | Dire l'inertie à l'écran ; l'API Flouci est réservée aux partenaires. | Attente de l'ouverture par Flouci (décision D4·25/11). |
| P-CTP / N11 / P-SESS | L'adaptateur ClicToPay (`prestataires.ts:92-160`) n'a ni notification entrante ni délai de session transmis, et n'a jamais été éprouvé contre le service réel. Le délai de session est corrigé pour Flouci seulement. | `prestataires.test.ts` (simulé). | Une recette avec le prestataire. | Avant d'ouvrir ce moyen de paiement. |
| PAY-02 / Q-SANDBOX | Le paiement Flouci de bout en bout en bac à sable, avec un webhook reçu par Caddy, n'a jamais été mesuré ; le paiement réel non plus. | Décisions du 02/12 (« non mesuré »). | Une recette en bac à sable, puis les clés de production. | Hors périmètre du GO (pilote). |
| LACUNE-1 | La résiliation depuis l'espace PME n'existe pas : la porte (391000) et la méthode `resilierAbonnement` du contrat existent, mais aucun écran ne l'appelle. C'est un écart avec l'article 8 des CGV. | Recherche au HEAD : `contrat/rpc.json:198`, `apps/api/src/depots/facturation.ts:816` ; aucune occurrence dans `apps/web/src`. | Un écran. | Voir DAP-FAC-10. |
| DEF-CGV | Le produit et les CGV divergent sur la résiliation (art. 8), le prorata (art. 6), l'année (art. 8) et l'export à 90 jours. | Registre du 18/10 (historique git). | Une relecture des CGV contre la règle du 28/11. | Non planifié. |
| UI-25/11-a | `mes_factures()` filtre sur `l.titulaire = auth.uid()` sans tenir compte de la société : chaque société affiche les factures de toutes les licences du titulaire. Relu au HEAD (dernière définition 20261023130000:282-283). | Migration 20261023130000. | Un filtre par société. | Non planifié. |
| UI-25/11-g | La transmission du titulaire se fait en deux clics, de façon unilatérale, sans notification ni confirmation forte. | `abonnement-pilote.tsx:941-1019` (25/11) ; INCERTAIN au HEAD. | Une confirmation par courriel ou par matricule, et une notification. | Non planifié. |
| UI-25/11-b, UI-25/11-c, UI-25/11-d, UI-25/11-h | Parcours d'abonnement relevés le 25/11 : « Ajouter une société » n'a pas de parcours de paiement ; la date de renouvellement est invisible pour la PME ; les écrans d'abonnement n'ont pas d'état de chargement ni d'erreur ; côté cabinet, `lignesDeFacture` n'a pas d'écran, il n'y a pas de PDF, le RIB n'est que sur le PDF et la Tour est limitée aux 100 dernières factures. | Annexe du 25/11 ; INCERTAIN au HEAD, car le modèle de paiement a changé depuis. | Une relecture écran par écran. | Non planifié. |
| AFF-22 | Quand le titulaire perd le rôle de dirigeant, personne ne peut plus payer, changer d'offre ni transmettre (scénario 4.3 de la simulation du 25/11). INCERTAIN au HEAD : T10 couvre un titulaire non dirigeant. | `le-titulaire-tient-ses-regles.test.ts`. | Une règle à trancher (DAP-CAB-02). | Hors périmètre du GO. |
| R-21 | `descente_possible` compare `organisations_incluses` et `empechement_de_forfait` compare `organisations_max` : les règles du cabinet et du titulaire divergent. | Annexe du 25/11 ; non vérifié au HEAD. | Une lecture des deux fonctions. | Non planifié. |
| M-1 / D18 | Une base neuve n'a aucune ligne `facturation.emetteurs` : aucune facture n'est émissible tant que l'émetteur n'est pas désigné (cause des échecs API-F1 et API-F2 du 01/12). Les sociétés déjà en base n'ont pas de licence automatique. | Registre du 18/10 ; décision D18. | La désignation de l'émetteur et les licences, une à une, avant l'ouverture. | Mise en service (`plateforme.facturation_prerequis_manquants`). |
| R-02 (reste) | Aucun courriel de rappel du relevé impayé n'est prouvé ; le relevé impayé se traite par le blocage à 14 jours et la suspension à 30 jours. | INCERTAIN : lire `notif.prevenir_les_abonnements`. | Une vérification. | Non planifié. |
| N6 (contre-analyse) | Deux paiements concurrents ne sont pas verrouillés : `une_montee_payee_s_ouvre` n'a pas de verrou. | Non vérifiable ici ; il faudrait deux connexions parallèles dans `paiement_evenements`. | Une épreuve de concurrence. | Non planifié. |

### 6.3 Majeurs : sécurité, données, base

| Id | Défaut | Preuve | Ce qui manque | Traitement |
|---|---|---|---|---|
| RC-7 / DEF-ACCES-TOTAL | L'accès total d'un opérateur ne laisse aucune trace lisible par le client : l'octroi se journalise sous l'organisation d'ALGORIA (20261129090000), `piece_voir` n'écrit pas de « Vue », et `support_consulter` (410100) journalise côté plateforme seulement. L'accès lui-même relève d'une décision du 05/11. | `la-tour-lit-ses-journaux-ses-gabarits-ses-operateurs-et-son-catalogue.test.ts`. | Une trace côté client. | Non planifié. |
| F-06 | Des dépendances sont vulnérables : `express` et `body-parser` (déni de service), `path-to-regexp` (ReDoS), `zod` (mémoire, correction majeure), `qs`, `source-map-js`, `vite`. `npm audit` relève 6 failles hautes et 2 modérées. | `apps/api/package.json:25,31` (01/12). | Des montées de version. | Non planifié. |
| F-09 / S9 / P0-6 | Les mises à jour Capgo ne sont pas signées de bout en bout (`autoUpdate: true`, aucun `publicKey`, relu dans `apps/web/capacitor.config.ts:108-109`). `@capgo/cli@latest` n'est pas épinglé (`.github/workflows/ota.yml:144`). Le jeton long de la coque est en clair dans `@capacitor/preferences`. | Relu au HEAD. | Une clé de signature et une CLI épinglée. | Non planifié. |
| F-11 | La CSP autorise `script-src 'unsafe-inline'`, HSTS n'a pas `includeSubDomains`, et `X-Powered-By: Express` est servi. | `infra/caddy/Caddyfile:46,57` (relu). | Un nonce par réponse. | Non planifié. |
| F-10 / S7 | Des fonctions `security definer` répondent pour une société étrangère : `facturation.licence_de`, `facturation.places_occupees`, `app.retour_du_cabinet`, `app.piece_connue_du_cabinet`, `jour_du_dossier`, `app.relecture_de_nuit` (les identifiants ne sont pas devinables). | Sonde de 169 portes (01/12) ; non revérifié au HEAD. | `has_function_privilege` et un garde. | Non planifié. |
| D-1 | Onze tables de `capture` acceptent une imputation forgée : `tenant_id` et `piece_id` n'y sont pas liés. | Registre du 18/10 (historique git) ; non relu depuis. | Des clés composites. | Non planifié. |
| D-2 / D-7 | Aucun garde ne refuse une fonction privilégiée sans porte d'autorisation nommée dans son corps ; une liste blanche couvre une soixantaine de fonctions. | Registre du 18/10 (historique git). | Un garde d'architecture. | Non planifié. |
| D-6 | Des fonctions `security definer` appartiennent à `postgres` et traversent donc les politiques. | Registre du 18/10 (historique git). | Un propriétaire non superutilisateur. | Non planifié. |
| L-G-28 | La politique de `identity.engagements` (mandat) ne contrôle que le côté cabinet et n'a aucune politique DELETE ; la borne de l'ancien cabinet à sa période est INCERTAINE. | Migration 20260918100000 (contenu non relu). | `select * from pg_policies where tablename = 'engagements'`. | Non planifié. |
| L-G-29 | La visibilité `vis` n'est pas propagée aux douze tables filles d'une pièce. | 20261011200000 (nom) ; politiques non relues. | Une vérification par `pg_policy`. | Non planifié. |
| L-G-30 | La suppression dans `socle.ecritures` et `stocks.mouvements` n'est protégée qu'en partie. | 20261022450000 et 20261019150000 citent les déclencheurs ; non prouvé. | Un essai `BEGIN … ROLLBACK`. | Non planifié. |
| L-G-31 | Les codes de compte et de journal n'ont pas de clé étrangère, et la citation d'un tenant adossée à un jeton d'un autre tenant est acceptée. | Aucune migration trouvée. | Les requêtes de `db/verification/audit_defauts.sql`. | Non planifié. |
| L-G-32 / L-G-33 | Des portes latérales existent : `audit.event_log` est forgeable, `agents.budgets` est modifiable ; `auth.users` et `storage.objects` sont sans RLS par conception, et `app.platform_operators` n'a pas de politique. | Audit du 06/11 : « refus total, voulu » pour plusieurs. | Une revue des droits sur une base vivante. | Non planifié. |
| L-G-34 | L'ancre de la pièce est fragile : `storage_path` et `sha256` sont réécrivables, `sha256` est nul sur les pièces anciennes, et le stockage physique n'est pas réconcilié. | SHA-256 calculé au dépôt depuis la dette D7 ; immuabilité non relue. | Un contrôle d'intégrité. | Non planifié. |
| EVA-B1, EVA-B2, EVA-B5, EVA-B6, EVA-B7, EVA-B8, EVA-B9, EVA-B10, EVA-B11, EVA-B13 | Comptabilité : il n'y a ni clôture ni exercice (voir SOC-09), ni numérotation chronologique des écritures ; le multidevise et l'auxiliaire sont partiels ; l'équilibre n'a pas de verrou ; le gel des écritures est partiel ; il n'y a pas de ségrégation des tâches ; la contre-passation est datée du jour ; le lettrage est de 1 pour 1. | Évaluation du 31/08 ; non revérifiée. | Une revue au HEAD. | Non planifié. |
| EVA-C1, EVA-C2, EVA-C3, EVA-C4, EVA-C5, EVA-C7, EVA-C9, EVA-C11 | Référentiel : `ref.compte_du_role` n'est pas daté ; trois résolutions de compte divergent ; le plan comptable ignore le pack ; deux régimes de temporalité coexistent ; `current_date` et `"TN"` sont écrits en dur (en partie, voir N13) ; le référentiel fiscal n'est pas relié au corpus. | Évaluation du 31/08. | Une revue au HEAD. | Non planifié. |
| EVA-D4, EVA-D5, EVA-D7, EVA-D8 | La lecture n'a qu'une passe de persistance ; aucun lien montant-citation n'existe en base ; le coût par pièce n'est pas alimenté ; `audit.event_log` n'est pas chaîné. | Évaluation du 31/08. | Une revue au HEAD. | Non planifié. |
| EVA-6.1 / EVA-6.2 / EVA-16 | La RLS se lit en parcours séquentiel (le correctif `app.visible_orgs()` est mesuré, pas livré) ; la volumétrie de capture n'est pas partitionnée ; seize manques « de classe mondiale » sont relevés (facture électronique, piste d'audit chaînée, analytique…). | Aucune migration trouvée. | Une mesure et un plan. | Non planifié. |
| AUDIT-1 / AUDIT-2 | Un `TRUNCATE … CASCADE` sur `agents.model_pricing` viderait le corpus (522 Mo) ; `db/local/charger.ps1 -Recreate` supprime la base entière. | Audit avant remise à zéro. | Des garde-fous. | Non planifié. |
| DEF-PME-ECR | Après la révocation du mandat, la PME relit tout ce que le cabinet a inscrit (dossier autonome). | Registre du 18/10 (historique git). | Une règle à confirmer. | Non planifié. |
| F-12 / S10 | Les jeux d'essai d'un dépôt public contiennent deux adresses de messagerie au nom de personnes et un nom de société peut-être réel ; les matricules fictifs ne sont pas contrôlés contre de vrais matricules. | `jeux_dirigeant_ocr.json`, `outils/jeu-de-donnees.mjs`. | Une anonymisation. | Non planifié. |
| F-13 | Des IBAN d'exemple sont probablement fictifs (le contrôle mod 97 échoue). | Migration 20261205090000, `outils/jeu-de-donnees.mjs:1539`. | Une confirmation du CEO. | Non planifié. |
| D22 / D36 / D24 | Les clés des modèles n'ont pas tourné ; DashScope est cité (`server.ts:29`) ; le code appelle `deepseek-chat` et `deepseek-reasoner` (`apps/api/src/malica/modeles.ts:42`, `conseil/ask.ts`) alors que l'API sert d'autres noms, de sorte que le journal et le coût portent un nom non servi. | Relu au HEAD. | La rotation et les noms servis. | Non planifié. |

### 6.4 Majeurs : lecture des pièces et assistant

La matrice v30 compte 7 lignes vertes sur 38 dans la famille OCR du périmètre du GO : c'est le principal risque d'usage réel. Le moteur garde zéro valeur fausse sur les jeux mesurés, mais les pièces réelles (photos, arabe, manuscrit) n'ont pas été rejouées avec la clé IA du désignateur.

| Id | Défaut | Preuve | Ce qui manque | Traitement |
|---|---|---|---|---|
| AST-01 | L'assistant répond « erreur côté serveur » sur la consultation des textes fiscaux (2 questions sur 2 au pilote, 27/11). Cause probable : `QWEN_BASE_URL` de `infra/env.exemple` porte déjà `/compatible-mode/v1`, d'où une URL doublée. Le commit d6b15778, présent au HEAD, normalise l'URL en un seul point et précise le diagnostic. La cause réelle au pilote est INCERTAINE. | `assistant/outils.ts:1401` → `conseil/conseil-cite.ts` → `conseil/corpus.ts:109-165`. | La lecture du journal `[assistant] outil conseil_fiscal en échec` au pilote. | Correctif d'adresse au HEAD (d6b15778) ; cause au pilote à confirmer par le journal. |
| OCR-39, OCR-42, OCR-45 | Arabe : le séparateur de milliers se perd (vente lue 107,734 pour 25 107,734), une date est fausse (2016 pour 2026), le client est lu comme fournisseur et la ligne FODEC n'est pas lue. Le recollage des milliers et la garde arithmétique sont corrigés (290b158e, 1806f191, d63cfd95) ; la lecture réelle n'est pas rejouée. | Matrice v30 (relecteur arabe). | Un rejeu sur les pièces réelles. | Relecteur arabe, hors code. |
| OCR-06, 18, 30, 31, 33, 36, 37 | Photos arabes non lues (4 pièces muettes), FODEC, manuscrit à 13 %, ventes arabes et dates. Le code est corrigé et prouvé pour les marques de sens (OCR-37, `marques-de-sens.ts`) ; un chiffre mal reconnu (02 lu 06) ne se déduit pas sans l'image. | Matrice v30. | Une relecture arabe. | Relecteur arabe. |
| CAB-44 | Le titre de la pièce lit désormais le jugement (`montant ?? montantLu`, 036f7517) ; la valeur arabe sous-jacente (8 741,284, issue d'OCR-39) reste à vérifier. | Matrice v30. | Une relecture arabe. | Relecteur arabe. |
| OCR-01, 02, 03, 04, 05, 12 / LEC-01, LEC-02 | Exactitude en lecture réelle : sur 35 pièces, 106 champs justes, 0 faux et 97 silences ; sur 22 PDF à couche texte, 118 justes, 0 faux et 4 silences. Les PDF arabes à texte perdu et 4 PDF-image ne sont pas lus. Le « zéro faux » n'est pas démontré en général. | Mesure OCR du 02/12 (journal hors dépôt) ; `packages/sudoku/tests/retenue_sans_signe.rs`. | Un rejeu du jeu de 110 pièces avec la clé IA. | Pilote. |
| OCR-22, OCR-35 / RET-1 | La retenue à la source est lue sur 12 PDF texte sur 12 depuis 055bd6c3 et 34540a1f ; les photos et les PDF arabes ne sont pas rejoués. | `la-retenue-imprimee-se-lit.test.ts`. | Un rejeu réel. | Pilote. |
| OCR-23, OCR-24 | Avoirs : le signe est porté (470500) et l'avoir est détecté (e9fc63b8) ; aucun avoir réel n'est rejoué. | Matrice v30. | Un rejeu réel. | Pilote. |
| OCR-26, OCR-27, OCR-38 | PV, relevé et quittance sont lus par la grille de leur titre (444a0fa7, 8040585a). Au banc PDF : 86,6 %, 92,6 % et 90,5 % de champs justes, 0 faux ; les photos ne sont pas mesurées. | Grilles par type (20261231420000 à 20261231420600) ; mesure du 02/12 (journal hors dépôt). | Un rejeu des photos. | Pilote. |
| OCR-43 | L'auto-détection « Je ne sais pas » classait un achat en vente sans alerte. C'est corrigé dans le code (799f4db7 : le sens est demandé), sans rejeu. | Matrice v30. | Un rejeu du lot de 2 images. | Pilote. |
| OCR-44 | Une fausse alerte « les montants ne se recoupent pas » apparaissait sur un achat à plusieurs taux ; le taux par ligne est retrouvé (5d259dec), sans rejeu sur la pièce. | Matrice v30. | Un rejeu. | Pilote. |
| OCR-09, 11, 19, 29 | Facture de plusieurs pages, sens par matricule, manuscrit et photos des anciens échecs restent à rejouer. | Matrice v30. | Un rejeu. | Pilote. |
| LIB-20, LIB-22 | Avoirs PDF natifs ; deux ventes et le libellé « Gardée dans votre espace privé » restent à rejouer. | Matrice v30. | Un rejeu. | Pilote. |
| CAB-41 | « Réf. F- - 2026 - 3971 » : la valeur est stockée telle quelle et ne se reproduit pas sans la pièce ; l'en-tête « Total — » est corrigé. | Matrice v30. | La pièce d'origine. | Pilote. |
| LECT-1 | DeepSeek désigne pour chaque pièce, même quand le moteur l'a prouvée : il n'existe pas de mode « moteur seul ». | Audit du 06/11 (historique git). | Un troisième mode. | Non planifié. |
| LECT-2 / LECT-4 | Aucune grille `carte` (carte fiscale) n'existe ; les tickets sont à 0 sur 6 ; le manuscrit et plusieurs factures dans un même scan ne sont pas découpés (`extrairePagesScannees` s'arrête à 5 pages). | Audit du 06/11 (historique git). | Des grilles par type (voir SUD-6). | Non planifié. |
| LECT-3 / LECT-5 | Le banc « sans IA » peut appeler le modèle si `.env` est complet ; l'ancien chemin n'est pas mesurable dans le dépôt. | Audit du 06/11 (historique git). | Un garde du banc. | Non planifié. |
| BANC-2 | Silences : 304 pièces sont prouvées sur 411 après le plan de gains du 08/11 (0 faux ; 309 au plafond le 24/11), avec 3 212 à 3 424 champs en silence. Environ une pièce sur quatre demandera une saisie. | Banc sans IA du 08/11 (historique git). | Les gains du plan Sudoku. | Non planifié. |
| BANC-3 / BANC-4 / BANC-5 | Les factures arabes manuscrites ne sont pas lues (chiffres orientaux, 0 sur 13), les libellés arabes se perdent, et 82 cas du jeu synthétique ne sont pas mesurés. | Diagnostic des pièces non prouvées du 08/11 (historique git). | Une mesure. | Non planifié. |
| OCR-10 | La signature n'a pas de détecteur ; le cachet est détecté. | Banc. | Un détecteur. | Hors périmètre du GO. |
| BANC-7 / BANC-8 / BANC-9 / BANC-10 / BANC-14 | Les seuils de confiance ont une marge courte ; un tableau sans en-tête n'est pas lu ; le calibrage sur vraies photos n'est pas fait ; la relecture de nuit n'est pas mesurée ; six faux restaient sous un autre moteur OCR, retiré depuis. | Banc. | Des mesures. | Non planifié. |
| BANC-16 / DEF-MATRICULE-ESSAI | 77 pièces ne lisent que le matricule du dossier, car les matricules fictifs ont une lettre refusée par le pack (352 sur 531) ; les images du jeu du dirigeant sont absentes du dépôt. | Banc. | Un jeu corrigé. | Non planifié. |
| SUD-6 | La grille de lecture reste `facture` en production : il n'y a pas de grille par type. | Constat du 24/11 sur la lecture en production (historique git). | Des grilles par type. | Non planifié. |
| SUD-8 | La parité du moteur compilé en WebAssembly n'est pas vérifiée. | Contrat du moteur. | Un rejeu en CI. | Non planifié. |
| FAB-L1 / FAB-L2 | La fabrique de lecteurs et le moteur de preuve ne sont pas démontrés sur du réel (une seule facture réelle) ; la marge de 0,0742 n'est pas confortable. | Bilan de la fabrique de lecteurs (historique git). | Un jeu de 50 factures réelles. | Non planifié. |
| DEF-OCR-BIL / OCR-2 | L'OCR perd les lignes bilingues ; pour une facture en arabe seul, l'angle mort du contrat partiel n'est pas refermé. | `infra/ocr/service.py`. | Une correction. | Non planifié. |
| OCR-11 / EXP-7 | Les mesures ONNX sur la machine de production sont à faire avant de régler `OCR_ATTENTE_MAX_S`. Le conteneur OCR a 2 Gio, avec une marge d'environ 200 Mio, et deux chaînes (arabe) ne sont pas mesurées. | Ancien guide d'exploitation (historique git). | Une mesure. | Non planifié. |
| CHAT-17 / CHAT-22 | La qualité du chat est sous la cible (8,16 sur 9). La série 7/8 a montré des défauts graves : phrase de tête retirée, fait inventé sur le nombre de pièces, caractères arabes corrompus. | Validation du chat du 11/11 (historique git). | Une nouvelle série. | Non planifié. |
| CHAT-24 | Le modèle de repli du chat lit un instantané sans boucle d'outils, d'où des contradictions sur la société ; le chemin par défaut est l'assistant outillé. | Mesure de parité du lot A (historique git). | Une mesure. | Non planifié. |
| CHAT-04 | Les contrôles de l'assistant journalisent sans tout retirer ; la garde se règle en base (`assistant_gardes`). | `garde.test.ts`. | Une vérification. | Non planifié. |
| LD-028 / AN-2 / É3 / COR-7 | Corpus : un article du CIRPPIS est traité comme abrogé, d'où un refus du taux de l'IS deux fois sur trois ; des articles manquent ; le statut de 4 429 articles est indéterminé ; la journalisation de l'échec de recherche est INCERTAINE (`ask.ts:395,415`). | `corpus-en-vigueur.test.ts`. | Une reprise du corpus. | Non planifié. |

### 6.5 Majeurs : exploitation, appareils, notifications

| Id | Défaut | Preuve | Ce qui manque | Traitement |
|---|---|---|---|---|
| N-TEST | La vérification du code n'a pas exécuté les épreuves de base de la facturation (`apps/api/src/facturation/*.test.ts`), qui exigent `DATABASE_URL_ADMIN` ; elles sont couvertes par les lots de la mesure finale. | Vérification du code. | Un rejeu sur une copie de la base de production. | Avant fusion. |
| T17bis | Les périmètres de facturation automatique `pme` et `cabinets` sont à `actif = f` en base neuve ; leur état en production est INCERTAIN (`plateforme.reglages_facturation_auto`). | Contre-analyse du 28/11. | Une lecture en production. | Mise en service. |
| P0-5 | Les décisions fiscales ANO-010, ANO-015, ANO-020, ANO-021 et celle du forfait sont à faire signer par l'expert-comptable ; elles ne se retrouvent pas dans les documents ultérieurs (INCERTAIN). | Diagnostic du 12/11. | Une signature. | Expert-comptable. |
| P0-3 | La surveillance n'est pas prouvée (moniteur, Sentry de la coque du pilote, alerte de test) ; une panne de sauvegarde peut rester silencieuse (`SAUVEGARDE_SIGNAL_URL`). | Diagnostic du 12/11. | Une alerte de test datée. | Avant le 05/12. |
| MIG-PG17 | Les migrations n'ont jamais été jouées sur PostgreSQL 17, la version de production ; le contrôle du registre en PostgreSQL 17 et le Playwright `cabinet.spec.ts:542` ne sont pas exécutés. | Décisions du 02/12 ; mesure finale. | Une répétition sur une copie. | Avant le 05/12. |
| INT-4 | Mesure finale sur 12aab63e : le test `le-chat-de-malica-section-11.test.ts` échouait parce que la liste des clés ne connaissait pas le drapeau `auCabinet` ajouté par AST-03 ; il est corrigé sur la branche `fix/chat-response-keys` (commit 798ac939), 9/9 sur base neuve. | § 8.3. | Intégrer 798ac939, puis remesurer le lot 05. | Avant fusion. |
| EXP-2 | Le pilote est indisponible de 0 h à 10 h (heure de Tunis), et aucun déploiement n'est possible sur cette plage. | `infra/gcp/pilote.sh`. | Un arbitrage de coût. | Assumé, non planifié. |
| EXP-4 | Il n'y a pas de restauration à un instant donné (PITR) ; la perte maximale est de 6 heures. | Ancien guide d'exploitation (historique git). | pgBackRest. | Seuil de décision après le pilote. |
| EXP-6 | Pour la passe de nuit, les plafonds de départ sont INCERTAINS et aucune nuit d'essai n'est documentée. | Ancien guide d'exploitation (historique git). | Une mesure. | Non planifié. |
| COQ-1 / P0-4 / UX-25 | Les épreuves sur appareils réels sont à 0 sur 27 (scanner, mode avion, application tuée pendant l'envoi, arabe, police à 130 %) ; le protocole des appareils n'a jamais été rempli. | Protocole des appareils (historique git). | Au moins deux téléphones. | Hors périmètre du GO (CEO). |
| P0-1 / P0-7 / P0-8 | L'étiquette de version du pilote, la piste Play fermée « Pilote » et 137 remarques d'interface restent à rejouer (voir 6.7). | Diagnostic du 12/11 ; non vérifiable par le code. | Une vérification sur place. | Non planifié. |
| NOT-1 | Les notifications push ne sont pas livrées : aucun appareil ne s'inscrit, il n'y a pas d'émetteur APNs ni FCM, et chaque push s'abandonne en `canal_absent`. | Moteur `notif.emettre` (20261226160000) ; état `canal_absent` (397850). | Un émetteur push. | Non planifié. |
| NOT-2 / ONB-05 | L'envoi réel par Brevo n'est pas éprouvé ; le courriel de confirmation n'a jamais été reçu au pilote. | `la-file-reserve-sans-verrou.test.ts`. | Un envoi réel. | Hors périmètre du GO. |
| AUD-MAJ | Le bouton « mettre à jour » appelle `window.location.reload()`, ce qui est inutile dans la coque. | `mise-a-jour-requise.tsx:60` (relu). | Un lien vers le magasin. | Non planifié. |
| COQ-5 | `@capacitor/share` est absent : la coque n'a pas de bouton « Partager » pour l'export. | Recette du 14/11. | Le greffon. | Non planifié. |
| AUD-AND | La version installée sur les appareils du pilote est INCERTAINE ; les saveurs `pilote` et production ne se distinguent pas (même `applicationId`). | Audit du 04/10. | Un identifiant distinct. | Non planifié. |
| PRO-3 | La recette du 14/11 n'est pas prouvée pour plusieurs sociétés au clic, pour Android, pour la colonne TTC vide de l'export, pour les libellés arabes `pme.export.*` et pour l'écran de la Tour de `plateforme.export_regler`. | Recette du 14/11. | Un rejeu. | Non planifié. |
| PRO-5 | Les notes d'honoraires sont éteintes ; six prérequis sont à lever avant de les rallumer (numéro définitif en un clic, ligne de forfait sans désignation…). | Migration 20261213090000 ; voir DAP-CAB-06. | Les prérequis. | Éteint, non planifié. |
| LACUNE-ESPACE-COMPTABLE | L'espace du comptable interne n'a pas d'écran de propriétaire pour affecter ou retirer, et plusieurs écrans sont « non vérifiés ». | `le-comptable-interne-lit-son-espace.test.ts`. | Des écrans. | Non planifié. |
| PRO-7 | Les anomalies fiscales de la revue du 24/10 ne sont pas résolues (qualification des retenues, effets à recevoir, annulation d'un règlement inscrit). | Revue du 24/10 (historique git). | L'avis de l'expert. | Non planifié. |
| LACUNE-DOCS-CABINET | Les documents déposés par le cabinet n'ont ni donnée ni écran (`coffre.objects` sans libellé, catégorie ni exercice). | Livraison du 19/10. | Un modèle et un écran. | Non planifié. |
| ANO-021 | La garde « règlement futur » attend une validation métier. | Campagne QA. | Une validation. | Non planifié. |
| ANO-025 / ANO-031 | Le matricule lu n'est pas rapproché de `tiers.auxiliaires` ; `mise-a-jour-requise.tsx` et `/confidentialite` ne sont pas passés en i18n. | Campagne QA. | Une correction. | Non planifié. |
| D27 / D25 | Dans la WebView Android, un contenu apparu après un geste reste hors de l'arbre d'accessibilité ; l'accessibilité des écrans pleins (`inert` à reposer) est à revoir. | Exécutions de septembre ; la limite de Maestro est levée depuis le 21/10. | Une revérification. | Non planifié. |
| WEB-1 / WEB-3 / WEB-4 / WEB-5 / WEB-11 | Web mobile : Lighthouse donne 64 à 77 (objectif 95) ; des contrastes sont sous 7:1 (`--signal-warn`, `--marigold`, `--muted-foreground` du cabinet) ; le contour de focus est neutralisé sur `/auth`, `/reinitialiser` et `onboarding.tsx` ; des cibles tactiles font moins de 44 px ; `styles-comptabilite.css` porte environ 130 couleurs littérales. | Audit web du 06/11 (historique git), non revérifié ; UX-03 et UX-28 en ont corrigé une partie. | Une revérification. | Non planifié. |
| WEB-10 | Du texte technique s'affiche à l'écran (`MalicaChat.tsx:428`, `pme.malica.tsx:460`, `OuvrirDossier.tsx`, `invitation.tsx:171`, refus 4xx bruts dans `erreur-lisible.ts`). | Test `aucune-erreur-brute-a-l-ecran.test.ts` ; sites non relus. | Une relecture. | Non planifié. |

### 6.6 Mineurs

| Id | Défaut | Preuve | Traitement |
|---|---|---|---|
| N2 | Des décisions proposées au CEO sont codées et testées sans ratification écrite (C21, C22, C24, C33, C36, C51, C54, C57, C60, C68). | `apps/api/src/facturation/les-invariants-de-facturation/tracabilite.md` ; voir chapitre 5. | Ratification (DAP-RAT-01). |
| N9 | Le test de la règle T5 ne voit pas les sous-requêtes `order by … limit 1`. | `la-societe-facturee-se-fige.test.ts`, dernier cas. | Élargir le test. |
| N10 | `periodes_v` lit encore `places_v` vivant pour ses segments passés, sans effet sur un montant facturé aujourd'hui. | Vérification du code. | Garde-fou si une fonction s'en sert pour un montant. |
| N13 / BASE-5 / DATE-5 | Le `current_date` de session subsiste hors de la facturation : `public.identifiant_verifier`, `notif.carte_d_invitation`, plusieurs `plateforme.*`, `facturation.releve_etablir`, `public.echeances_deriver`, `public.montee_devis` (repli), `app.honoraires_*` ; deux migrations anciennes sont tolérées par `reproductibilite.test.mjs`. | Vérification du code. | Non planifié. |
| RS-6 | Un INSERT daté du passé dans `ref.offres` n'est pas refusé par la table ; seule la porte `grille_publier` l'interdit. | Migration 394700. | Limite connue. |
| R-12 | Une montée payée est antidatée au jour du devis, sans borne de durée du devis, puisque « le devis fige le jour » (D1·28/11). | `periode_ouvrir` (395200) ; voir DAP-FAC-02. | Borne à décider. |
| R-04 (reste) | Aucun test dédié ne couvre la recharge d'une licence payée à 100 % par un cabinet. | `les-recharges-de-lectures.test.ts:449`. | Ajouter le test. |
| T02 (contre-analyse) | Une troisième place est accordée avant paiement ; la fermeture à J+14 est réglable. | `demande_due_ouverte`, `licence_active`. | Assumé (D12·25/11). |
| T06 / N2 (contre-analyse) | Les jours de grâce ne sont pas facturés et la réouverture pose une ancre neuve (C21 non ratifiée). | Cas `s.reactivation`. | Ratification (DAP-RAT-01). |
| N8 (contre-analyse) | La fusion de sociétés n'a aucune fonction. | Contre-analyse du 28/11. | Non planifié. |
| D-5 | Une offre antérieure au 17/10 donne le message « licence introuvable » ; l'échec est nommé `licences_sans_tarif` (392000, 397500). | À vérifier en base. | Vérification en production. |
| D8-B7 (reste) | Une licence sans tarif est signalée en base, mais son affichage dans la Tour n'est pas vérifié. En production, compter par `select count(*) from facturation.licences where offre_depuis < date '2026-10-17'`. | Migrations 392000, 397500. | Requête du CEO en lecture seule. |
| DEF-SOLDE-COMPTA | Le solde d'une comptabilité (relevé payé deux fois) se rembourse dans la Tour et n'est pas déduit du relevé suivant. | Registre du 18/10 (historique git) ; voir DAP-FAC-08. | Non planifié. |
| DEF-MOIS-UTC | Le plafond mensuel d'IA compte le mois en UTC (`date_trunc('month', now())`). | 20261022590000. | Non planifié. |
| DEF-SANS-TARIF | Un modèle sans tarif ne laisse aucune ligne de coût, et le plafond en dollars ne le borne pas. | La Tour le signale. | Non planifié. |
| DEF-RELECTEUR | La révocation du relecteur pendant une relecture est raisonnée mais non éprouvée. | Registre du 18/10 (historique git). | Non planifié. |
| DEF-ESSAI-GARDES | La coque sans commerce n'affiche ni l'essai ni sa fin. | Registre du 18/10 (historique git). | Non planifié. |
| DEF-JOURS | Les sessions de l'API ne sont pas alignées sur le jour de la plateforme (il reste `sousClaims`) ; la facturation est corrigée (R-16). | Registre du 18/10 (historique git). | Non planifié. |
| D-8 | La seconde lecture d'une pièce n'est pas persistable ; elle est refusée avant dépense, avec un motif. | Registre du 18/10 (historique git). | Différé. |
| M-2 | Une fiche du staging au matricule de forme invalide est acceptée. | Registre du 18/10 (historique git). | Non planifié. |
| AUD-4 | Les clés étrangères sont en NO ACTION, les colonnes d'auteur n'ont pas de clé étrangère, et la reprise d'un partant (`siege_reprendre_sa_place`) n'a pas d'écran. | 20261018130000. | Non planifié. |
| TR-P1 / TR-C17 | Le surplus et le solde sont traités dans `periode_ouvrir` (le filet `paiements_en_double` existe) ; deux montées à des jours différents ne sont jugées que par l'oracle. | `echecs-connus.json` vide. | Non planifié. |
| F-15 / F-16 / F-17 | `console.error` écrit l'erreur complète (l'expurgation a été ajoutée, UX-12) ; les mots de passe n'ont ni maximum ni liste de mots de passe compromis, et bcrypt les tronque à 72 octets ; 78 interpolations SQL sont à revoir (heuristique). | Rapport de sécurité du 01/12. | Non planifié. |
| SEC-ENV / SEC-CI / E8 | La protection des environnements GitHub est INCERTAINE ; les connexions et le `JWT_SECRET` de la CI sont en clair (bases jetables). | `.github/workflows/ci.yml:140,148,177`. | Accepté. |
| E1 / D1 | Le déploiement automatique depuis `main` se fait sans relecture obligatoire ; la protection de branche n'est pas vérifiable ici. | `images.yml`, `branches: [main]`. | Non planifié. |
| E4 / D38 | L'inscription ouvre une session sans vérifier l'adresse (voir ONB-04, DAP-UX-01) ; la distinction des pannes à la connexion est INCERTAINE. | `app.ts:322,511`. | Voir chapitre 5. |
| E5 / D17 (edl) | `/sante/profonde` est public ; l'écriture d'un témoin sur disque est INCERTAINE (`stockage.ts`). | `app.ts:760`. | Non planifié. |
| S6 / S11 | Des messages techniques subsistent en `rpc.ts:201,210,221` et `refus.ts:176` ; le garde « la coque ne vend rien » ne contrôle que des noms de méthodes. Au 12/11, S1 à S4, S6 et S12 étaient fermés, S5, S8, S9 et S10 ouverts, S7 partiel. | Audit du 06/11 (historique git). | Non planifié. |
| S8 (reste) | `POST /journal-atelier` ne demande pas d'identité, et `X-Powered-By: Express` est servi. | Audit du 06/11 (historique git). | Non planifié. |
| G-INT-COL / G-INT-IDX | Dix colonnes n'ont pas de clé étrangère et trois cascades n'ont pas d'index (`banque.lettrage_etat`, `collab.assignments`, `collab.push_devices`). | `integrite-de-la-base.json`. | Lot D, avant purge. |
| G-INT-PORTES | Des portes n'ont pas d'écran : `facturation.a_facturer`, `a_facturer_cabinet`, `plateforme.export_regler`, `impression_regler`. | `integrite-de-la-base.json`. | Non planifié. |
| G-INT-TITRES / UI-25/11-f | Environ 48 titres de page sont figés en français dans `head()` ; le vocabulaire mêlé et des clés de refus sans traduction ont été relevés le 25/11. | `integrite-de-la-base.json` ; annexe du 25/11. | Non planifié. |
| UX-07 | Vocabulaire : il reste à choisir le mot arabe pour « mandat » et à traiter « مكتب محاسبة » (un `it.todo`). | `le-vocabulaire-est-le-meme-partout.test.ts`. | Relecteur arabe. |
| UX-27 | `package.json` porte la version 0.2.133, alors que 0.2.134 était attendue au pilote. | Relu au HEAD ; voir DAP-MOB-02. | Hors périmètre du GO. |
| UX-MIN-2 / LEC-22 | Le compteur de notifications affiche « Tout 15 » pour une alerte ; seule la cloche est corrigée. | Matrice v30. | Hors périmètre du GO. |
| ONB-01 | Le libellé « à régler » est corrigé ; reste le courriel de confirmation (ONB-05). | Matrice v30. | Pilote. |
| UX-03 / UX-13 / UX-28 | Les défauts sont corrigés et couverts par des tests ; reste la relecture visuelle (graphiques, polices, contraste). | Matrice v30. | Pilote. |
| UX-06 (reste) | Les états vides et de chargement ne sont pas balayés écran par écran ; les parcours d'erreur sont à refaire au pilote. | `erreur-lisible.test.ts`. | Pilote. |
| SOC-12 | Aucun pack Sénégal n'existe en base ; la donnée serait à fournir et à ratifier. | `le-pack-d-un-pays-ne-prete-rien-a-l-autre.test.ts`. | Sans objet tant que le périmètre est la Tunisie seule. |
| TOU-22 | Panne de l'écran de la bibliothèque du 27/11 : le coût est corrigé (777c9a8a) et le faux journal du bouton de téléchargement aussi (f5566319). La cause du plantage n'est pas prouvée au pilote. | Journal de la Tour du pilote. | Lecture des références au pilote. |
| TOU-09 (reste) | La clé masquée reste à vérifier au pilote. | `la-bascule-de-prestataire-de-paiement.test.ts`. | Pilote. |
| RA-PORTE | La porte de réactivation n'est pas une porte du `portier` : elle se garde elle-même par `app.is_platform()` et n'est pas inscrite à `apps/api/src/verrous/ecritures-des-clients.json`. C'est un écart à la consigne des portes. | Migration 20261231499700 ; `ecritures-des-clients.json` (aucune occurrence). | Arbitrage. |
| STAT-2 | `prettier --check` signale 258 fichiers non conformes au HEAD, dont des jeux de données JSON. | Mesure finale (§ 8.3). | Non planifié. |
| STAT-3 | Des valeurs en dur suspectes figurent dans des fichiers de test (`decor-de-fiscalite.ts`) et dans des paramètres techniques (`demarrer-la-reconciliation.ts`). | Analyse statique. | Sans conclusion. |
| STAT-4 | 140 fichiers suivis mentionnent un outil tiers d'assistance (137 déjà sur `main`), contrairement à la règle d'attribution à ALGORIA FACTORY. | Analyse statique. | Arbitrage du CEO. |
| DOC-5 / FAB-L8 | 639 fichiers de migration pour 624 horodatages : treize horodatages sont partagés (voir § 2.2). Des migrations portent un horodatage postérieur au 02/12. | `ls db/migrations`. | L'ordre est garanti par le registre ; l'écart reste à expliquer. |
| BASE-1 / BASE-4 | `app.relecture_de_nuit` dépendait du chemin de migration ; deux calendriers existent pour un même paramétrage. | `db/migrer.mjs:131-144` ; définition finale non relue. | Vérification. |
| BASE-3 / BASE-9 / BASE-10 / BASE-ENTRYCTL | Des fichiers de migration portent leur propre `commit;` ; des droits `service_role` sont orphelins ; des objets morts restent ; `ref.entry_controls` n'est pas appliqué par le code. | Audit du 06/11 (historique git). | Non planifié. |
| COR-1 / COR-3 / COR-5 / COR-6 / G-CONV-TXT | Corpus : le texte faisant foi manque pour 92 % des versions ; le classement lexical n'utilise pas l'IDF ; 59 clés étrangères n'ont pas d'index ; les éditions arabes sont inexploitables ; les conventions fiscales « à intégrer » ne sont pas chargées et sont à relire sur le texte officiel. | Documents du corpus (historique git) ; `db/corpus/a-integrer/`. | Non planifié. |
| D23 / LD-003 | La locale diffère entre le poste et le serveur (791 fragments) ; les identifiants de `agents.model_pricing` sont tirés au sort (31 863 orphelins à la copie). | `db/corpus/sonder.mjs`. | Rejeu sur le serveur. |
| D21 / D33 / D34 / D41 / D43 / D48 / D49 | Dettes du 14/09 encore ouvertes ou partielles : temps 2 du solveur, convention des montants ronds, droits lus à la date du jour, définitions de « charges », cohérence entre écrans (DATES-2, DX-6), absence de route de correction de la fiche d'une organisation, pièce transmise jamais effaçable. | État des lieux du 14/09 (historique git). | Non planifié. |
| D35 / UI-D6 | Environ 30 phrases de contrôle sont en français côté serveur ; `ref.fiscal_charges.label` n'est pas joint à `ref.labels`. | Coordination (historique git). | Non planifié. |
| D40 / DX-9 | Le retour du cabinet vers le client est partiel ; aucun écran ne lit `capture.analyses` côté PME (non relu). | Coordination (historique git). | Non planifié. |
| D30 | L'accueil d'une PME sans pièce affiche des tuiles vides. | Décision d'attendre. | Non planifié. |
| D46 / LD-001 / AND-L1 / LD-043 | L'épreuve `file-exports-integrations` est instable ; l'erreur d'hydratation React #418 apparaît ; react-refresh émet des avertissements. | Coordination (historique git). | Non planifié. |
| D-3 | Trois reçus sont classés `facture_vente` à la lecture ; le reclassement se fera par précision (R7). | Coordination (historique git). | Non planifié. |
| LD-027 / LD-032 / LD-039 / LD-040 / LD-042 / LD-044 / LD-045 / LD-050 / LD-014 | Le rattrapage par un moteur OCR n'a jamais été utile ; un rôle a un mot de passe local ; l'export écarte un client suspendu sans le dire ; la base calcule en français le libellé de paiement ; les clés `pme.bienvenue.*` n'ont pas d'appelant ; la purge du staging n'est pas mesurée ; le schéma du poste dérive ; un dossier du poste est illisible par PostgreSQL ; une bande blanche apparaît sous Android 15. | Coordination (historique git). | Non planifié. |
| É5 / É7 / É9 / É10 / É11 / É12 | Il n'y a pas de notion de dossier ; la PME ne peut corriger une lecture qu'en précision datée ; le stockage est sur disque local ; la conservation de dix ans n'est pas outillée ; deux échelles de statut coexistent ; le type est confirmé par l'humain. | Architecture du 04/10 (historique git). | Non planifié. |
| AN-1c / DX-4 / DX-5 / DX-10 | L'aperçu vivant est noir (hypothèse) ; un matricule sans clé est accepté à la saisie (choix R10) ; la composition des quatre contrôles n'est jamais testée ; le décompte des pièces par l'assistant n'est pas testé. | Diagnostics des 04 et 05/10 (historique git). | Non planifié. |
| UI-D1 / UI-D2 / UI-D8 / UI-D9 / UI-X | L'accueil affiche un booléen déguisé et compte par date de photo ; des lignes vides n'ont pas d'année ; `FENETRE = 12` subsiste (`use-accueil.ts:49`) ; le mois des pièces n'est pas diagnostiqué. | Revue d'interface du 10/10 (historique git). | Non planifié. |
| OCR-1 / OCR-4 / OCR-6 / OCR-8 / OCR-10 | Le FODEC est absent de `ref.fiscal_charges` (INCERTAIN) ; le total de TVA non imprimé est une limite de principe ; l'OCR secondaire a deux pertes ; les seuils du détecteur ne sont pas mesurés sur photos ; l'image GPU n'existe pas. | Lecture. | Non planifié. |
| SUD-2 / SUD-7 / SUD-9 | Des pièces justes sont rendues par la règle de libellé (accepté) ; les sorties structurées ne sont pas adoptées ; des pièges restent (timbre de 2,000, débours, acompte). | Contrat du moteur. | Accepté ou non planifié. |
| FAB-L3, FAB-L4, FAB-L5, FAB-L6, FAB-L7 / BANC-13 / BANC-15 | La fabrique a des limites assumées ; le lint d'atelier et la procédure de mise en service sont à corriger ; un écart entre bancs n'est pas expliqué ; les documents du brevet et le plan Sudoku ne sont pas relus. | Fabrique et banc (historique git). | Non planifié. |
| CONC-2 | La fréquence de relecture d'une pièce de plus d'un an est inconnue. | Conception du 05/10. | À instrumenter. |
| OBS-1 / OBS-2 | Le journal a des pertes assumées (SIGKILL, rétention) ; des parcours ne sont pas couverts par la journalisation. | Journalisation des parcours (20261118130000 à 150000). | Non planifié. |
| COQ-2 / COQ-3 | iOS n'est pas commencé ; la fiche Google Play est à compléter. | Ancien document de la coque native (historique git). | Non planifié. |
| CHAT-02 / CHAT-03 / CHAT-05 / CHAT-06 / CHAT-07 / CHAT-08 / CHAT-09 / CHAT-10 / CHAT-11 / CHAT-16 / CHAT-20 / CHAT-21 / CHAT-23 | Chat : des fragments sont coupés ; la date de l'opération manque ; `/malica/conseil-cite` n'a pas d'écran ; la latence a été mesurée trop tôt ; le contexte est limité à 500 pièces ; le sélecteur de sociétés est ignoré ; les sources ne sont pas cliquables dans un fil rouvert ; des métadonnées de modèle partent au navigateur ; le flux n'est pas compressé ; un rôle du poste a un mot de passe ; les citations n'ont pas de guillemets ; une réponse est doublée ; des éléments ne sont pas vus à l'écran. | Validation du chat (historique git). | Non planifié. |
| PRO-1 / PRO-2 / PRO-4 / PRO-10 / PRO-12 / PRO-21 | L'écran « ce que c'est » est introuvable ; la lecture IA de bout en bout n'est pas prouvée à la recette du 13/11 ; 148 remarques de la reprise web attendent, et la PWA n'a pas de copie hors connexion ; le seuil d'écart de date n'est pas confirmé ; les arbitrages de la société supplémentaire restent ouverts ; le journal des versions s'arrête à 0.2.12. | Documents produit (historique git). | Non planifié. |
| AUDIT-3 / AUDIT-5 / AUDIT-6 / AUDIT-7 / AUDIT-8 | Des tests repolluent la base locale ; `ref` n'est pas comparé aux semis ; des pièces sont orphelines ; le verrou de purge est incomplet ; des semis sont hors du dossier des migrations. | Audit avant remise à zéro. | Non planifié. |
| D13 / D14 / D15 / D16 / D19 / D20 / D37 / E3 / E6 / E9 / LD-009 / LD-033 / LD-034 / LD-048 / AUD-AUTH / AUD-IA | Dettes de poste ou d'environnement non vérifiables par le code : restes de rôles, comptes de test, alias de staging, clés sur le poste, dumps, renouvellement à 30 jours du jeton de la coque. | État des lieux du 14/09 (historique git). | Non vérifiable ici. |
| WEB-2 / WEB-6 / WEB-7 / WEB-8 / WEB-9 / WEB-13 | `/confidentialite` a un décalage de mise en page (CLS) ; des repères manquent ; `cabinet.echeances.tsx:259` n'est pas retourné en RTL ; la devise s'étale sur quatre lignes à 360 px ; un import dynamique est inefficace ; des polices `.woff` héritées restent dans le paquet. | Audit web du 06/11 (historique git). | Non planifié. |
| AUD-6 | Des restes morts subsistent (rôle `assistant`, statut `'confirmee'`, `capture.pieces.doublon_de` non exposée) ; des données nominatives sont en dur dans 20260826143655. | Audit du 18/10 ; non relu. | Non vérifiable ici. |
| AUD-D25 | Aucun outil ne vérifie l'accessibilité (aucune dépendance `axe`) ; voir D25 et D27. | `package.json`. | Non planifié. |
| AUD-D29 | Une pièce d'un autre tenant et une pièce inexistante rendent la même réponse ; le choix est défendable, l'exploitant ne les distingue pas. | Audit du 04/10. | Accepté. |
| AUD-PLAFOND-SIEGE | Le plafond de sièges est vérifié à l'acceptation, pas à l'invitation. | Livraison du 19/10 ; voir 20261023120000. | Non vérifiable ici. |
| BASE-INC / BASE-R11 | Les index jamais lus, les volumes et les membres de rôles sont à lire sur une base vivante ; `db/reproductibilite.test.mjs` nomme deux défauts R11. | Audit du 06/11 (historique git). | Non vérifiable ici. |
| COR-11 | Les chemins `provenance.json` divergent dans `db/corpus`. | `ls db/corpus`. | Non vérifiable ici. |
| G-LES4 / G-LES6 / G-LES7 | Des fuites de quota sont tolérées (concurrence, plusieurs instances, mort du processus) ; les clés fr, en et ar des motifs de refus sont à vérifier ; un rattrapage double la dépense de modèle d'une pièce comptée une fois. | `read-flow.ts`. | Tolérance assumée ; prix de l'offre. |
| LACUNE-ROUTES | Les écrans des 16 et 17/10 sont partiellement routés ; l'état des quatre axes de `pme.list` n'est pas relu. | 23 fichiers `pme.*` au HEAD. | Non planifié. |
| TESTS-MANQUANTS | Trois épreuves demandées le 18/10 sont introuvables au HEAD : `une-relecture-ne-coute-rien`, `une-piece-personnelle-ne-part-jamais-au-modele` et `le-quota-se-met-en-commun`. La quatrième existe : `apps/api/src/malica/lecture/une-lecture-qui-echoue-ne-se-facture-pas.test.ts`. | Recherche par nom dans `git ls-files` au HEAD. | Non planifié. |
| REC-A3 | `create_organization` rattache la société à la licence du dirigeant (T7) ; la création d'une licence Basic neuve hors offre reste à vérifier. | 20261228110000. | Voir N1 et T7. |
| T11, T12, T14 à T22 (contre-analyse) | Ces points n'ont pas été examinés par la contre-analyse du 28/11. | Contre-analyse du 28/11. | Non vérifiable ici. |
| UX-MIN-1 / UI-25/11-e | Le contraste AAA n'est mesuré que sur une page (5,30 à 6,49 sur les textes secondaires) ; Evergreen et Amber sont sous l'AAA en texte, Marigold sert d'état, et des couleurs sont hors charte. | Recette du 27/11 ; annexe du 25/11. | Non planifié. |
| GRILLE | La grille Basic 9, Solo 19, Team 34, Premium 59 DT HT est vraie à la source (20261022090000:76-85) ; la grille réellement en production est INCERTAINE : `select * from ref.offres order by code, effective_from`. | Vérification du code. | Lecture en production. |
| BREV-6 | La relecture d'un identifiant dont la clé échoue (mécanisme I-H du dossier d'invention) n'est pas retrouvée dans le code. | Dossier d'invention. | Non planifié. |
| AND-L3 / AND-L4 | La CI n'a pas de bouchons des modèles ; l'écran ML Kit n'a pas de test automatisé (limite connue). | Spécification Android (historique git). | Non planifié. |
| ECR-1 / REC-0268 / REC-A2 / REC-A5 / REC-A6 / REC-A7 / REC-B1-9 / REC-C / REC-D / REC-E-F / REC-G / REC-NV / G1 | Plan de correction de la recette du 13/11 : 45 routes n'ont jamais été exécutées sur une version candidate ; les lots A à G sont partiellement couverts depuis (R-17, RS-3, R-02) ; des pièces étaient sans écriture proposée le 13/11, pour une cause inconnue. | Plan de correction du 13/11 (historique git). | Non vérifiable ici. |
| LIC / G-ROBOTS | La clause pénale de `LICENSE.md` (§12) n'est pas fixée et il n'existe pas de version française ni arabe ; `robots.txt` autorise tous les robots (`Allow: /`) alors que la licence interdit la fouille. | `LICENSE.md`, `apps/web/public/robots.txt`. | Juridique. |
| LOT-B-MSG | Le message vu par une PME suspendue parce que sa comptabilité n'a pas payé son relevé n'est pas soigné. | Lot B du 25/11. | Non planifié. |

### 6.7 Lignes de recette non vertes et registre UX

Matrice v30 (HEAD de preuve d4d6d08d) : 149 lignes vertes sur 200 du périmètre du GO. Les lignes non vertes ne sont pas des défauts prouvés : elles attendent un rejeu, un relecteur ou une décision, et leur code est vert.

- **Lignes PARTIEL du périmètre** (29 « pilote et pièces réelles », 12 « relecteur arabe », 1 « expert-comptable ») : la liste, par qui peut les lever, est au § 8.4 ; le détail des défauts est en 6.4 et 6.6.
- **Décision du CEO requise** : voir 6.8.
- **Hors périmètre du GO (69), à faire après** : la liste est au § 9.2. AST-03, OCR-28, OCR-32 et ONB-30 y figurent encore, mais sont tranchées depuis le 02/12 (chapitre 4).
- **Registre UX de la PME** (148 remarques, détail en annexe B, aucune ligne fermée, contre-recette à rejouer ; 137 « non vérifiables », 11 qualités à préserver UX-003, UX-015, UX-048, UX-052, UX-055, UX-065, UX-076, UX-082, UX-100, UX-106, UX-110) :
  - P1 (43) : UX-005, UX-006, UX-010, UX-012, UX-021, UX-022, UX-023, UX-025, UX-029, UX-032, UX-034, UX-035, UX-036, UX-041, UX-042, UX-043, UX-047, UX-051, UX-056, UX-057, UX-059, UX-061, UX-062, UX-064, UX-066, UX-068, UX-073, UX-087, UX-088, UX-092, UX-095, UX-103, UX-107, UX-108, UX-115, UX-117, UX-118, UX-124, UX-133, UX-135, UX-138, UX-146, UX-147.
  - P2 (89) : UX-001, UX-002, UX-004, UX-007, UX-009, UX-011, UX-013, UX-014, UX-016, UX-017, UX-018, UX-020, UX-024, UX-026, UX-027, UX-028, UX-030, UX-031, UX-033, UX-037 à UX-040, UX-044 à UX-046, UX-049, UX-050, UX-053, UX-054, UX-058, UX-060, UX-063, UX-067, UX-069 à UX-072, UX-074, UX-075, UX-077, UX-079 à UX-081, UX-083 à UX-086, UX-089 à UX-091, UX-093, UX-094, UX-096 à UX-099, UX-101, UX-102, UX-104, UX-105, UX-109, UX-111 à UX-114, UX-116, UX-119 à UX-123, UX-125, UX-126, UX-128, UX-129, UX-131, UX-132, UX-134, UX-136, UX-137, UX-139 à UX-145, UX-148.
  - P3 (3) : UX-008, UX-019, UX-078. À vérifier (2) : UX-127, UX-130.
  - Les identifiants UX-001 à UX-148 de ce registre sont distincts des lignes UX-01 à UX-28 de la matrice de recette.

### 6.8 Points de décision (renvoi aux chapitres 4 et 5)

Ces points ne sont pas des défauts : leur état dépend d'une décision prise (chapitre 4) ou à prendre (chapitre 5). TOU-02, TOU-09, ONB-10, UX-06 / ONB-30, OCR-15, OCR-28, OCR-32 / OCR-40, SOC-05 (T2, T3, T4), CAB-49, AST-03, LEC-15 (motifs), CAB-41 (normalisation de la référence), AFF-15 (R-C, case « le client paie seul »), AFF-22, REV-11, REV-23, SOC-09, ONB-04, R-12 (D1·28/11), R-01 (C33, valeur non reportée à la transmission), N2 (ratifications C21 à C68), TVA-MARGE (6 % ou 7 %, `rs_tva_exclusion_marge`), SOC-03 et SOC-13 (assiette et écriture de la retenue), TOU-21 (fêtes mobiles), F-04 (visibilité du dépôt), Q-AVIS (qualification licence ou service et El Fatoora : décidé par le CEO le 01/12, voir DEC-FAC-12, DEC-FAC-02 et le risque en DAP-FISC-05), L-1, L-2, L-3 (questions ouvertes de la livraison du 19/10).

## 7. Registre des défauts corrigés

Ces corrections sont sur la branche d'intégration `feat/facturation-regle-simple` (HEAD 12aab63e) et **pas encore sur `main`**, sauf celles qui sont antérieures à d8f2695f, déjà sur `main`. Les tests de base de la facturation exigent `DATABASE_URL_ADMIN` : la vérification du code ne les a pas exécutés, mais la mesure finale sur 12aab63e les a joués (§ 8.3, où l'unique échec est décrit). Un test nommé ci-dessous couvre le point ; ce n'est pas une preuve d'exécution isolée. Les migrations sont abrégées : 340000 = 20261231340000, etc.

### 7.1 Facturation et abonnement (revues du 24/11 et du 25/11, règle du 28/11)

| Id | Ce qui était faux | Preuve de correction |
|---|---|---|
| T1 | La facture ne figeait pas le nom, le matricule ni l'adresse du client. | 340000 (`factures_s_figent_leur_client`), 394500 ; `la-societe-facturee-se-fige.test.ts`. |
| T3 / R-07 / T10 (contre-analyse) | Les périodes passées étaient recalculées au nombre de sociétés du jour, et une place était facturée sur toute l'échéance (scénario 5.7 du 25/11). | `periodes_payees.places / societes` (395000:56-57), `periode_due` (395900), `valeur_non_utilisee` (395100) ; `un-jour-ne-se-paie-pas-deux-fois.test.ts`, `liberer-une-place-ne-rembourse-rien.test.ts`. |
| T4 / R-09 / SOC-05-LOT | Une société archivée était comptée dans le prix et les places. | 499000 (`societe_comptee`) ; `une-societe-archivee-libere-sa-place.test.ts`. |
| G2-ARCH | Une société archivée n'avait pas de porte de réactivation. | 499700 (`plateforme_organisation_reactiver`), présente au HEAD ; même test (10/10). |
| T5 | Trois fonctions choisissaient une société au hasard. | `societe_facturee` (340000:35-47), 397000:374, 496, 984 ; test T5 (voir N9). |
| T6 | Une descente refusée ne prévenait pas le titulaire. | 340000 (`abonnement.descente_refusee`), 397850, 397930 ; `une-descente-refusee-se-reprend.test.ts`. |
| T8 | La licence était choisie par `order by id`. | `facturation.ma_licence` (20261021100000:93) ; `le-titulaire-tient-ses-regles.test.ts:54`. |
| T10 | Les invariants du titulaire n'avaient pas d'épreuve. | `le-titulaire-tient-ses-regles.test.ts` (5 cas). |
| R-03 | Aucune porte ne permettait d'inscrire un virement, un avoir ou un paiement d'un autre montant (scénario 8.4 du 25/11). | 394600 (`avoir_emettre`, `avoir_valider`, `avoir_creer`), 397810, 397800, 397000:943 ; `un-avoir-se-fait-a-la-tour.test.ts`. |
| R-04 | Une recharge payée sur une licence de cabinet n'était jamais facturée. | `facture_de_recharge` (397940:26) ; `les-recharges-de-lectures.test.ts:449`. |
| R-05 | Une licence suspendue était facturée, et la base n'avait aucune résiliation. | 391000 (`service_de_licence`, `abonnement_resilier`) ; `un-jour-non-servi-ne-se-facture-jamais.test.ts`. |
| R-10 / RC-9 | `facturer_sur_le_champ` avalait les erreurs. | 397100:152, `facturation.blocages` ; `un-silence-de-facturation-se-dit-et-se-rejoue.test.ts`. |
| R-13 | L'annuel était inséré avant le paiement. | 395400, 395200:105-110 ; `l-abonnement-annuel.test.ts`. |
| R-16 | La facturation mélangeait les fuseaux. | 398197 (40 fonctions), 398110, 398170, 398196, 398198, 399500 ; `les-portes-lisent-le-jour-de-la-plateforme-pas-celui-de-la-session.test.ts`. |
| R-17 | Le prorata se calculait sur le mois civil. | 395100:1-45 ; `reference.test.ts` (84 réussis, exécuté). |
| R-18 / R-23 | Chaque complément portait un timbre, et les factures étaient modifiables. | 395300 ; 394500:50-60, 394600:260 ; `le-paiement-dit-son-timbre.test.ts`, `une-facture-emise-ne-change-jamais.test.ts`. |
| R-19 | Le code de taux `TVA19` était écrit en dur. | 394000:29-52 (`facture.code_tva_standard`) ; `la-fiscalite-ne-s-ecrit-jamais-en-dur.test.ts`. |
| R-20 | `forfait_changer` était exécutable par `authenticated`. | 390000:25-29 ; `un-forfait-ne-change-que-par-la-porte-qui-fait-payer.test.ts`. |
| R-22 / RC-8 | L'ancien chemin `emission_de_la_licence` subsistait, et `facturation.emettre` émettait sans paiement. | 398180:28-31 ; `aucun-chemin-ne-cree-une-facture-impayee.test.ts`. |
| R-01 (partie) | La transmission du titulaire créait une double période. | `periode_due`, cause `reprise_titulaire` (395900), 395500 ; `reference.test.ts:1112`. |
| RS-1 / T07 / T08 (contre-analyse) / DEF-ESSAI0 | Une facture était émise avant le paiement ou naissait non réglée ; une demande obsolète n'était jamais retirée ; un essai à 0 créait une base Basic impayée (scénarios 1.7 et 1.8 du 25/11). | 360000, 398180, 397000:103 et 360-390 (`demande_perimee`) ; `aucun-chemin-ne-cree-une-facture-impayee.test.ts`. |
| RS-2 | La montée se facturait en complément au prorata. | 395100, 395200, 395300 ; `la-montee-se-chiffre-comme-elle-se-facture.test.ts`. |
| RS-3 / REC-A4 | Un changement d'offre prenait effet tout de suite, sans descente programmée. | 396000, 396100, 396200 ; `la-descente-suit-la-fin-de-la-periode.test.ts`. |
| RS-4 | Il n'existait aucun avoir manuel. | 394600 ; `un-avoir-se-fait-a-la-tour.test.ts`. |
| RS-6 / D8-B4 | Les prix publiés étaient réécrivables (`update ref.offres` produisait un complément). | 394700 (`app.deny_mutation`) ; `un-prix-publie-ne-se-reecrit-jamais.test.ts`. |
| RS-7 / D8-CAS (renouvellement) | Le renouvellement ne prenait pas le prix du jour de début de période. | 395100, 394000, 394100 ; `la-fiscalite-se-lit-au-debut-de-la-periode.test.ts`. |
| D8-B7 | Une licence sans tarif était facturée à zéro, en silence. | 392000, 397500 (elle est désormais signalée). |
| DEF-NUM | Un numéro de facture pouvait se perdre si l'émission échouait après le tirage. | 20261231200000 : `numero_de_facture` tire le numéro dans `facturation.compteurs_factures` par une mise à jour verrouillée dans la transaction d'émission (200000:133-142) ; une émission annulée laisse le compteur intact. |
| L-ESSAI | Il n'existait pas d'essai gratuit (lots du 25/11). | 350000 (`essai_jours`, 0 à 90) ; `l-essai-gratuit-ouvre-sans-payer.test.ts`. |
| L-A / S-X3 / T03 (contre-analyse) | Un trop-perçu se perdait, et un second lien payé était avalé (scénario 8.3 du 25/11). | `paiements_en_double` (397000:496 et suivantes), 360000, 397940 ; `un-solde-createur-attend.test.ts`. |
| L-B | Il n'existait ni relevé du cabinet, ni virement, ni délais de 14 et 30 jours. | 370000, 397810 ; `la-comptabilite-paie-son-releve.test.ts`. |
| P-WH | Le webhook Flouci n'était pas signé. | `notification-flouci.ts:51-70` (HMAC-SHA256, 300 s) ; `notification-flouci.test.ts`. |
| P-IDEM | Les paiements n'étaient pas idempotents. | Unicité `(prestataire, reference)`, `refus.paiement.deja_regle` ; `le-second-paiement-d-un-releve-se-refuse.test.ts`. |
| P-SESS (Flouci) | Le délai de session n'était pas transmis à Flouci. | `lien_valide_minutes` (20261222090000:413) ; `prestataires.test.ts`. |
| F-02 (garde du payé) | Le payeur pouvait inscrire un « payé ». | 398500 (`refus.paiement.constat_reserve`). |
| AFF-14 | La contrainte `acces_sans_chevauchement` n'avait pas de test. | 5ec2b7c3 ; `la-base-refuse-deux-comptabilites-pour-une-licence.test.ts`. |
| AFF-12 | Le retrait d'une proposition était mal libellé et non testé. | d69f1e5c ; `libelle-de-notification.test.ts`. |
| AFF-34 | L'origine de l'abonnement différait entre la Tour et la fiche du cabinet. | 0d5cde29. |
| ABO-31 | Le montant dû s'affichait dans un format différent. | 04b9d972. |
| PAY-27 / PAY-28 | La grille TTC des cinq offres n'était pas éprouvée, et le timbre manquait au récapitulatif. | 7b3c7ebd, bd8f311e, 470000 ; `la-grille-se-chiffre-ttc-aux-cinq-offres.test.ts`, `le-recap-du-paiement-dit-son-timbre.test.tsx`. |
| REV-04 / REV-25 / ONB-01 (libellé) | Un abonnement jamais payé affichait « À renouveler », et le test de place libérée était sans rapport. | `le-bandeau-d-abonnement-ne-dit-pas-renouveler.test.ts`, `liberer-une-place-ne-rembourse-rien.test.ts`. |
| TR-P3 | La réactivation après une descente et une résiliation n'était pas réglée. | Décision du 29/11 ; cas `h.reactivation-`. |
| N3 (contre-analyse) | Les tests ne voyaient pas les trous mesurés. | Oracle `les-invariants-de-facturation` (176/176). |
| TST-01 / DATE-1, DATE-2, DATE-3, DATE-4 | Les tests de facturation dépendaient de la date (ancre du 31 ; année 2026 en dur dans `la-facture-malica-a-sa-serie.test.ts`). | 288/288 aux cinq dates, puis 598/598 sur 110 fichiers ; 500f6caf. |
| API-F1, API-F2, API-F3, API-F4, API-F5, API-F6, API-F7 / F-01 | La suite API du 01/12 échouait, et la vue `plateforme.fiscalite_lignes_v` n'avait pas `security_invoker`. | 12 lots verts (02/12) ; 20261231398400. |
| PRO-8 | La TVA à deux taux n'était pas couverte. | `tva-a-deux-taux.test.ts`. |
| AUD-DEPOT | Le dépôt RPC `facturation` n'existait pas. | ecc1025, 9745771, f963be3. |
| DEF-FACT-REGLEE | Une facture déjà réglée pouvait être renvoyée. | 20261231300000. |
| DEF-PERF | Les fonctions de lisibilité étaient replanifiées à chaque appel (TVA du mois en 1 298 ms au lieu d'environ 550 ms). | 20261231350000 ; `la-lisibilite-ne-se-replanifie-plus.test.ts`. |
| RA-LIB | L'espace de libellés `retenue_au_reglement` n'avait pas de source déclarée. | 2bf62b8b, 2fec421b, 499500 (`verrous/integrite-de-la-base.json`). |
| RAS-1 | La retenue à la source se saisissait en montant libre. | 72179a55, 498000 ; `la-retenue-se-choisit-dans-la-liste.test.ts`. |

### 7.2 Sécurité

| Id | Ce qui était faux | Preuve de correction |
|---|---|---|
| D28 | Tout cabinet pouvait accéder sans consentement aux pièces d'une PME. | f038e54 ; `mandat-consentement.test.ts`. |
| LD-011 | Dix vues contournaient la RLS, et des données d'ALGORIA étaient lisibles. | `security_invoker` sur les 10 vues ; épreuve d'architecture. |
| LD-016 | Le premier inscrit à l'adresse attendue devenait opérateur. | 20261022250000. |
| LD-012 | Deux décisions de droit étaient fausses (collaborateur au plafond, lectures invisibles). | Fonction de droit `security definer` (17/10). |
| D39 | Il n'existait ni réinitialisation de mot de passe ni verrouillage. | `app.ts:410,434`, `limiteParCompte`, 20261022230000. |
| ANO-002 | Le dépôt `capture` était servi tel quel sur `/rpc`. | `RESERVEES_AU_SERVEUR` (`apps/api/src/rpc.ts`) ; `les-portes-du-serveur.test.ts`. |
| ANO-027 | La CSP et X-Frame-Options n'étaient jamais servies. | Montage du dossier `./caddy` (0.2.58). |
| S1 | Le type de contenu d'une pièce permettait une XSS stockée. | `stockage.ts:92,158,564-567`. |
| S2 | La PME lisait les écritures comptables. | 20261205092600, 20261205093600. |
| S3 | Une clé d'API survivait au départ de son auteur. | 20261205092900, 20261205093100. |
| S4 | Le jeton d'accès n'était pas révocable. | 20261205093000, 20261205093200. |
| S12 / REC-A1 | `/exports/*` et `/impressions` n'étaient pas routés par Caddy. | `infra/caddy/Caddyfile:21-22`. |
| F-07 / ONB-08 | Aucune limite d'envoi de courriel par adresse n'existait. | `limiteDeCourrielParAdresse` (5 par heure, `app.ts:295,383,463`). |
| UX-12 | Les rapports de plantage contenaient des fragments d'adresse, des secrets de lien et le matricule en clair. | `rapport-plantage.test.ts`, `aucun-secret-dans-les-journaux.test.ts` ; expurgation de 25 variantes. |
| TOU-12 | Les gardes `tour.*` et `plateforme.*` n'avaient aucun test. | Test 10/10, rouge sous mutation. |
| LD-035 | Les secrets ClicToPay n'étaient jamais transmis au conteneur. | Quatre noms câblés (16/11). |
| G-IMG | Une variable apparaissait en clair dans le journal d'Actions. | Règle « secrets seulement » dans `images.yml`. |
| BASE-6 | Une vue `definer` traversait tous les tenants. | 20261231290000. |
| LD-004 | Le rôle `malica_api` était modifié pour tout le poste. | Rétabli le 06/09. |
| AUD-COLL | Une épreuve ouvrait le dossier d'ALGORIA avec son vrai matricule. | Identité fictive. |
| STAT-1 | Des liens symboliques `node_modules` étaient suivis, ce qui cassait `npm ci`. | 35649d44 (aucun `node_modules` suivi au HEAD). |

### 7.3 Lecture, OCR, moteur et corpus

| Id | Ce qui était faux | Preuve de correction |
|---|---|---|
| OCR-34 / CAB-42 | « C'est bon » était accepté sur un total non lu, et le défaut remontait au cabinet sans alerte. | e9fc63b8 (`alerteDeLecture`, `GardeDuBon`) ; `une-valeur-fausse-ne-part-pas-sans-alerte.test.ts`. |
| OCR-26 (libellé) | « Lue » s'affichait sur une pièce où rien n'était lu. | e9fc63b8. |
| OCR-16 | Le titre « Bon de Livraison/Facture » était rejeté comme bon de livraison. | ff83dc7a, 470400. |
| OCR-40 (écran) | L'étape de vérification n'affichait ni le HT ni la TVA. | 5af76020. |
| OCR-38 (affichage) | La date de la quittance n'avait pas d'année. | `jourDeLaPiece` ; `un-type-hors-facture-a-son-en-tete.test`. |
| OCR-08 | Les cas fiscaux de la recette n'étaient pas éprouvés. | 6f661e30 ; `les-cas-fiscaux-de-la-recette-tiennent.test.ts` (32/32). |
| OCR-01, 03, 04, 12 (recompte) | Deux « faux » étaient en réalité le signe imprimé de la retenue. | `packages/sudoku/tests/retenue_sans_signe.rs` ; mesure OCR du 02/12 (journal hors dépôt). |
| #458 | Le client des grilles `facture` n'était pas repéré sous « Livré à » ni sous « السيد ». | 20261231290000 (`livre_a_nomme_le_client`). |
| PV-1 | La lecture de la quittance inventait des montants (24). | Aucun montant inventé après la troisième passe (bulletins de banc `banc-apres5-*`). |
| RET-1 (PDF texte) | La retenue n'était jamais lue, et un faux drapeau arithmétique se levait. | 055bd6c3 ; `la-retenue-imprimee-se-lit.test.ts`. |
| D32 / OCR-5 | Un montant à espace de milliers était tronqué : « 4 135,183 » était lu « + 135,183 ». | 20261005120000, `recoller-les-milliers.ts`, `jeu-d-or.test.ts`, PR #29. |
| CONC-3 | Une date écrite en lettres n'était pas lue. | `ref.mois_en_lettres`, 20261205090900. |
| EPR-2 (timbre) | Le timbre était invisible sur la fiche de la pièce. | `pme.piece.$pieceId.tsx` (`other_charges`). |
| D42 | Un identifiant machine s'affichait à l'écran. | `libelleDuChamp`, `eslint.config.js:101`. |
| DX-8 | L'écran faisait des promesses fausses (« Lus et classés »). | Chaînes retirées de `messages.ts`. |
| UI-D5 / UI-D7 | Des barres décoratives s'affichaient, et la raison d'un blocage apparaissait sous le bouton. | `pme.index.tsx`, flux du 10/10. |
| DATES-1 | La pile « date non lue » était invisible. | `enAttenteDeDate` (`pme.charges.tsx`, `pme.capturer.tsx`). |
| EPR-1 | Sept achats sur huit étaient classés en ventes. | `sens-de-la-piece.ts`. |
| É2 | L'archive était enregistrée en niveaux de gris. | `PAGE_BYTES_BUDGET = 340_000` (`scanner.ts`). |
| AN-1d | Un plantage ne laissait aucune trace. | Sentry posé sur la coque (10/11). |
| D7 / D8 / D9 / D10 | `sha256` n'était pas calculée ; la confiance par champ était vide ; la lecture n'était pas journalisée ; le verdict se rendait côté client. | 8d56941, 1d9f9cf, 37c549b, f862092. |
| D31 / CONC-1 / D47 / OCR-3 | Le coût de l'œil (modèle de vision) n'était ni tarifé ni journalisé. | 20261004120000, 20261004130000, 20261115090000. |
| D45 | Le format du matricule n'était pas validé. | 20261005160000 (`ref.identifiant_formats`). |
| D12 | `socle_ecriture_propose` posait la devise TND par défaut. | 20261110090100. |
| OCR-7 / OCR-9 / OCR-12 | Le plafond de jetons était atteint ; la panne du 01/11 venait d'un OCR pointé vers un poste ; une pièce à deux décimales était mal lue. | Découpe en bandes (`decouperEnBandes`) ; moteur ONNX (#181) ; tolérance d'un demi-centime. |
| SUD-1 / SUD-3 | Des pièces fausses étaient prouvées (TTC pris pour HT ; montant en lettres contraire). | Règle « le total HT porte son libellé » ; preuve `lettres`. |
| BANC-1 / BANC-18 | Le premier bulletin comptait 452 faux et 37 inventés, avant les lots de gains. | 0 faux, 0 inventé ; `zero_faux_du_banc.rs`, 20261208090000. |
| BREV-5 | L'OCR guidé par la contradiction était réservé au banc. | `la-relecture-des-cellules-se-branche.test.ts`. |
| DEF-RIGHT | Une photo importée ne disait pas ses défauts. | Diagnostic B21. |
| OCR-37 (code) | Les marques de sens RTL et les tirets de substitution étaient renvoyés en saisie. | `marques-de-sens.ts`. |
| COR-2 / COR-4 / COR-8 / COR-9 / COR-10 | La recherche n'était pas datée ; la base n'était pas reconstructible ; des notes étaient inversées ; 936 versions arabes avaient été effacées ; 305 articles étaient perdus. | `rechercher.mjs --au`, 20260901090000, `notes.mjs`, `reconstruire.mjs`. |
| LD-007 / LD-008 / DEF-DEEPSEEK-REPLI | Chaque conseil était copié dans la file du cabinet ; un droit abrogé était rendu ; la réponse brute du repli était rangée. | Corrections du 04/10 ; garde avant rangement. |
| CHAT-14 / CHAT-15 / CHAT-19 / CHAT-25 | Une clé manquait dans `.env.example` ; un fil se relisait dans le désordre ; des trous apparaissaient après une phrase retirée ; aucun bloc visuel n'existait. | `.env.example:62` ; `un-fil-se-relit-dans-l-ordre.test.ts`. |
| SOC-11 | Aucun test ne vérifiait que l'IA ne rend pas de verdict. | `l-ia-ne-rend-pas-de-verdict.test.ts` (8/8). |
| LACUNE-READFLOW | La lecture n'était pas bornée par le quota. | `read-flow.ts` (`lecture_autorisee`, `lecture_consommer`) ; l'ordre des appels reste INCERTAIN. |
| G-LES1 / G-LES2 / G-LES3 / G-LES5 | Une pièce déjà lue était payée de nouveau ; le refus sortait en HTTP 500 ; le refus était invisible hors ligne ; les écrans du refus manquaient. | 20261019150000 (`piece_deja_lue`), `malica.ts:131`, `une-piece-non-lue-ne-part-pas.test.ts`. |

### 7.4 Interface, parcours, Tour

| Id | Ce qui était faux | Preuve de correction |
|---|---|---|
| ONB-18 / ONB-11 / ONB-19 / ONB-10 (matricule) | Une invitation pouvait être acceptée deux fois ; l'espace n'était pas relu ; le bandeau « un lien vient de partir » s'affichait sans envoi ; le matricule manquait au courriel. | 470200, 470100, f2768c80 ; `le-double-clic-d-une-invitation-n-en-accepte-qu-une.test.ts`. |
| ONB-30 / UX-06 (accueil) | L'arrivée était mémorisée par appareil, et le bandeau « à renouveler » s'affichait pendant l'essai. | 0e2e8cee, 497000, 470300. |
| LEC-15 | La demande de suppression partait au premier clic, sans motif, et un refus fait de blancs était accepté. | 46057097, 490000, 495000. |
| LEC-03 / TOU-15 | L'avancement du dépôt en lot ne se voyait pas, et la suspension par la Tour n'avait pas de test. | `le-depot-en-lot-montre-son-avancement.test.tsx`, `la-tour-voit-ses-clients.test.ts`. |
| AST-03 (bouton) | Le bouton « Demander l'avis » restait actif après le dépôt de la réponse. | 7fa24c50. |
| UX-15 / UX-18 | « Ranger » était invisible et un rayon n'était pas renommable ; un mois était dit clos alors que des pièces étaient chez le comptable. | ab040d49, 017522d1. |
| UX-03 / UX-13 / UX-28 (code) | Le focus était retiré sur 8 champs ; la marque n'était pas éprouvée ; des couleurs étaient en dur et des flèches n'étaient pas retournées en RTL. | `le-focus-ne-se-retire-jamais.test.ts`, 41b9b8ec. |
| CAB-49 (état du mois, partie corrigée) / CAB-41 (en-tête) / CAB-44 (titre) | L'état du mois était pris de la pièce la plus pressante ; l'en-tête de lot était partiel ; le titre reprenait la lecture brute. | `bibliotheque-par-mois.ts`, 036f7517. |
| TOU-10, TOU-11, TOU-13, TOU-14 | Des écrans de la Tour manquaient (journal d'audit, gabarits, opérateurs, support, catalogue). | c5faff9b. |
| TOU-02 (filtres) / TOU-09 (bascule) | Les filtres et la bascule de prestataire n'étaient pas testés. | `clients-de-la-tour.test.ts`, `la-bascule-de-prestataire-de-paiement.test.ts`. |
| D11 / D26 / D29 | Le cabinet ne pouvait pas créer de PME ; le fil s'ouvrait au montage ; un défaut touchait le canal d'existence d'une pièce. | 5c0d80f, 946958a ; `existence-des-pieces.test.ts`. |
| LD-010 / LD-023 / LD-024 | Des épreuves étaient rouges (matricules des jeux, `usePrix`, départage aléatoire). | `matricules-des-jeux-d-essai.test.ts`, 0.2.55, 20261023180000. |
| LD-025 / LD-026 | Une contre-passation se faisait d'office et une proposition périmée était inscrite ; des comptes manquaient au pack (immobilisations). | Décisions du 24/10 ; migration corrective NC 01. |
| LD-013 / LD-015 / LD-030 / LD-031 | Une mise à jour en vol partait sur une CI rouge, et des fusions se faisaient sans PR. | Garde `portail` (`ota.yml`) ; reprises #336 et #337. |
| LD-019 / LD-049 | Le staging s'est arrêté (incident), et une sauvegarde visait un chemin volatil. | Procédure ; trois copies durables. |
| LD-037 | Des prix s'affichaient dans la coque. | `commerce.ts`, `outils/coque-sans-commerce.mjs`. |
| E7 / D5 / D6 / D18 | L'épreuve réelle avait disparu ; les épreuves de nuit tombaient en 429 ; un seul fichier de comptes servait à tout ; un commentaire d'`images.yml` était faux. | `AUTH_ESSAIS_PAR_MINUTE` dans les workflows, 67772ea. |
| ANO-001, ANO-002, ANO-003, ANO-004, ANO-005, ANO-006, ANO-007, ANO-008, ANO-009, ANO-011, ANO-012, ANO-013, ANO-014, ANO-022, ANO-023, ANO-024, ANO-027, ANO-028, ANO-029, ANO-030, ANO-032, ANO-033, ANO-034, ANO-035, ANO-036, ANO-037, ANO-CAB-002, ANO-CAB-005, ANO-CAB-006, ANO-CAB-014, ANO-FC-012, ANO-FP-015, ANO-LIVE-001, ANO-LIVE-002, ANO-LIVE-003, ANO-LIVE-004, ANO-LIVE-007, ANO-LIVE-008 | Anomalies de la campagne QA des 21 et 22/10. | Versions 0.2.45 à 0.2.64 ; migrations 20261022440000 à 20261022600000. |
| BASE-2 / BASE-7 / BASE-8 / WEB-12 | Une migration en retard était jouée ; des cascades n'avaient pas d'index ; des schémas d'amorçage étaient morts ; la couleur du manifeste était fausse. | `db/migrer.mjs:131-144`, 20261205094100, 20261231290000, `manifest.webmanifest:12`. |
| AND-L5 / G-QEMU | Le premier APK n'avait aucun greffon natif, et l'émulateur tombait en panne en CI. | `apps/web/capacitor.config.ts` ; action `emulateur-et-flux`. |
| EVA-E1 / AUD-1 / AUD-2 / AUD-3 / AUD-5 | ALGORIA manquait au modèle ; la suppression était bloquée en production ; l'espace privé était visible du dirigeant ; le lieu « société » manquait ; la règle du retour était incomplète. | Schémas `facturation.*`, 20261018120000, 20261018103000, 20261018100000. |
| EXP-5 | Une migration avait été réécrite par `--forcer`. | Aucun environnement ne porte l'ancienne empreinte. |

### 7.5 Sans objet

| Id | Raison |
|---|---|
| R-02 / S-X1 / NOT-3 | Il n'existe plus de facture impayée : `a_relancer_v`, `notif.relancer_les_impayes` et les paliers d'impayé sont supprimés (398180). |
| R-06 / T01, T04 (contre-analyse) / TR-C39/C40/T01 | Le mécanisme d'écart et les franchises sont supprimés : la comptabilité prend effet à la frontière de la période (395600, 396500 ; scénarios 5.1 et 5.6 du 25/11). |
| D-4 | `facturation.emettre` est supprimée (398180). |
| S-X2 / T05, T09, N1, N5 (contre-analyse) / CA-2, CA-3 / PRO-13 | Il n'existe plus de complément : un paiement = une facture = une période = un timbre ; le devis fige le jour (D1·28/11). |
| Scénario 1.6 (25/11) | L'annuel naît avec sa période, au paiement (R-13, RS-1) ; non rejoué. |
| N7 (contre-analyse) | `fiscalite_en_vigueur` n'a plus de jour par défaut (394000) : les émissions la lisent à `facturation.date_fiscale`, c'est-à-dire au début de la période payée (394100). |
| TR-C09/C10 / TR-C31/C32 / TR-C67/T17 | Le rattrapage de bases impayées a disparu ; la recharge est traitée à part ; la TVA est lue en base. |
| D44 / CHAT-01 | L'assistant est outillé et le flux est réel (`malica.ts:422-438`). |
| EVA-C6 / EVA-E4 / AUDIT-4 / BASE-FORCE31 / BASE-HOROD / AND-L6 | Les fonctions, schémas ou tables en cause sont retirés (20261231290000, 20261226160000) ; l'ordre des horodatages partagés est prouvé indifférent. |
| É1 / AN-3 | La transmission au cabinet se fait par un geste depuis les 10-12/10. |
| EPR-3 | La chaîne de lecture a été remplacée (18 à 21 s, puis la désignation). |
| PRO-9 | Les codes de journal sont sortis du TypeScript (0.2.12). |
| BANC-11 / BANC-12 | Les essais ont été retirés ; rien n'a été livré. |
| LD-002 / LD-020 / LD-021 / LD-022 / LD-047 / COQ-4 / EXP-1 / AND-L2 / AND-L7 / G-D27 / G-ANDROID / G-RAPPORT1 / G-ECHECS / DOC-1 / DOC-2 / DOC-3 / PRO-22 | Situations datées, résolues par l'évolution de l'environnement, ou documents dépassés. |
| G-README1 / G-README2 / G-README3 / G-ROUTES / G-BANC-HDR / G-PILLOW / G-ALG-INC / G-SYN-ND / G-REJOUER | Documentation et en-têtes périmés (README, workflows de banc, routes d'exemple), choix fiscaux du jeu de démonstration non relus en base, versions de pillow divergentes : la documentation est remplacée par ce document. |
| DOC-4 / TR-I-HOMONYME | Les anciens documents portaient des identifiants en double (A-1 à A-3 ; D1-D20 du balayage contre D1-D13 du CEO) : ces documents sont remplacés par ce document. |
| T13 (contre-analyse) | L'insertion directe dans les factures est infirmée par la mesure (SELECT seul). |
| D17 (coordination) | La voie de paiement La Poste porte un identifiant homonyme ; elle n'est pas reprise. |

## 8. Qualité : tests, mesures et recette

Le code de référence est la branche d'intégration `feat/facturation-regle-simple`, HEAD 12aab63e. Elle porte 327 commits de plus que `main` (d8f2695f) ; rien n'est fusionné ni poussé. Tout résultat de test et tout statut « vert » ou « corrigé » ci-dessous vaut pour cette branche, pas pour `main`.

### 8.1 Les suites de tests au HEAD

Les volumes en fichiers sont comptés dans le code au HEAD 12aab63e (`git ls-files`). Les volumes en tests viennent de la dernière mesure : la mesure complète du 02/12 sur d4d6d08d, et les résultats de la mesure finale sur 12aab63e (§ 8.3).

| Suite | Où | Fichiers au HEAD | Tests (dernière mesure) |
|---|---|---|---|
| Base de données | `db/*.test.mjs` (découpe SQL, ordre des migrations, encodage, reproductibilité, registre) | 5 | 35 |
| API | `apps/api/**/*.test.ts` (node:test), jouée en 12 lots | 476, dont 117 dans `apps/api/src/facturation/` | 5 575 au HEAD (partiel) |
| Invariants de facturation | `apps/api/src/facturation/les-invariants-de-facturation/` : modèle de référence `reference.test.ts` (sans base) et oracle strict + complet (avec base) | 15 | 194 au HEAD (partiel) ; balayage complet : 1 812 exécutions, 1 766 cas joués, 46 non jouables (d4d6d08d) |
| Facturation aux dates simulées | oracle + fichiers `facturation/*.test.ts` sous horloge simulée | (sous-ensemble de l'API) | 5 dates × (oracle + 110 fichiers) |
| Web | `apps/web/**/*.test.ts(x)` (vitest) | 229 | 2 416 + 1 à faire (partiel) |
| Socle | `packages/socle/**/*.test.ts` (vitest) | 56 | 651 (partiel) |
| Moteur Sudoku | `packages/sudoku/tests/*.rs` (`cargo test --release`) | 25 | 148 (partiel) |
| Navigateur (Playwright) | `apps/web/e2e/` : `cabinet.spec.ts` (22 tests), `pme.spec.ts` (11), `pme-arabe.spec.ts` (4) | 3 | non exécuté (§ 8.6) |
| Android | 7 flux Maestro (`android/maestro/*.yaml`), workflow `android-e2e.yml` sur émulateur | 7 | jouée en CI seulement |
| Infrastructure et outils | 11 autres `*.test.mjs` lancés par `npm test` (porte SSH, Caddy, clés jamais en variables, tarif OCR, comptes de parcours, etc.) | 11 | non mesurée à part |
| Statique | `tsc` (socle, api, web), ESLint, knip, prettier, contrat RPC (`contrat/relever.mjs`) | — | voir § 8.3 |

Notes :
- La coque Android de l'émulateur ne suit aucun canal de mise à jour en vol (`.env.coque-emulateur`, `capacitor.config.ts` avec `MALICA_COQUE_EMULATEUR=1`, PR #466 du 24/11) : les passages de CI ne comptent plus comme utilisateurs Capgo.
- Les flux Maestro ne prouvent que ce qui est présent au chargement d'une page (en-tête de `android-e2e.yml`).

### 8.2 Méthode de mesure

- **Base neuve.** Chaque mesure joue toutes les migrations sur une base PostgreSQL UTF-8 fraîche, par le même chemin que la CI et la production (`db/migrer.mjs`, `PGCLIENTENCODING=UTF8`). Au HEAD : 639 migrations jouées sur base vide. Une base partagée entre fichiers pollue les résultats (constat du 02/12 : des échecs disparaissaient en isolant les fichiers) ; les fichiers de facturation se jouent donc par groupes isolés.
- **Rôles.** `DATABASE_URL` désigne le rôle applicatif `malica_api` (non propriétaire, non super-utilisateur, sans contournement des règles de ligne) ; `DATABASE_URL_ADMIN` désigne le rôle propriétaire des migrations. Jamais de super-utilisateur : il fausse les tests d'isolation (constaté le 02/12, `isolation.test` en échec sous le rôle `malica`, vert sous `malica_api`).
- **Garde de base de test.** `apps/api/src/garde-base-de-test.ts`, chargée avant tout test, arrête net un test qui vise la base de travail `malica_local` (par l'URL applicative comme par l'URL d'administration) et coupe l'envoi de courriels réels. La base de test du poste `malica_test` se monte par `npm run base-de-test` (`db/base-de-test.mjs`, qui écrit `apps/api/.env.test`) ; la CI travaille sur une base jetable nommée `malica`.
- **Lots et empreintes.** L'API se joue en 12 lots ; chaque suite écrit un fichier de sortie avec son empreinte sha256, et le compte vient du fichier, pas d'un résumé.
- **Dates simulées (libfaketime).** Un cluster PostgreSQL dédié tourne sous horloge simulée (PostgreSQL et node), redémarré à l'heure voulue avant chaque groupe, base neuve par groupe, fuseau de la plateforme à +01 comme Tunis en hiver, rôle applicatif sans contournement des règles de ligne. Cinq dates : 15/12 à 12 h, 31/12 à 23 h 30, 31/01 à 12 h, 28/02 à 22 h 30, 01/03 à 0 h 30. Le résultat ne doit pas dépendre de la date du jour. Le harnais de mesure vit hors du dépôt et n'est pas versionné (INCERTAIN : à verser au dépôt pour qu'une mesure soit rejouable).
- **Lecture réelle.** La mesure OCR rejoue les pièces du jeu fictif (ALGORIA, NORVALINE) avec un service OCR local aux mêmes binaires que la production (empreintes ONNX identiques à `poids.json`), sans désignateur, et compare à la vérité de chaque pièce (juste, faux, silence, inventé).
- **Règle du vert de la matrice.** Une ligne est verte si le fichier de test cité existe au HEAD, si son lot est à 0 échec et si le titre cité se retrouve dans le fichier de sortie. Le vert prouve le code, pas son usage réel.

### 8.3 Dernière mesure

**Mesure finale du code combiné (HEAD 12aab63e) : un échec, corrigé sur branche, à intégrer puis remesurer.** Démarrée le 02/12 à 22 h 53 (heure de Tunis). Résultats partiels relevés entre le 02/12 à 23 h 55 et le 03/12 à 0 h 25 :
- API : 12 lots, 5 575 tests, 5 574 réussis, 1 échec dans le lot 05. Le test `le-chat-de-malica-section-11.test.ts` échouait parce que la liste des clés ne connaissait pas le drapeau `auCabinet` ajouté par AST-03 (commit 7fa24c50) ; ce drapeau est un simple vrai ou faux, pas une fuite. Corrigé sur la branche `fix/chat-response-keys` (commit 798ac939), 9/9 sur base neuve, à intégrer puis remesurer.
- Web 229 fichiers, 2 416 tests verts et 1 à faire ; socle 56 fichiers, 651 tests verts ; `tsc` socle, api, web : 0 ; ESLint : 0 erreur, 2 avertissements ; knip : 0 ; contrat RPC identique au fichier versionné.
- prettier : 258 fichiers signalés, dont des jeux de données JSON du moteur. Sur d4d6d08d, les écarts ne touchaient que des JSON de jeux de données, des CSS et des Markdown (hors code). À confirmer pour 12aab63e.
- Base fraîche : 639 migrations jouées ; `db/*.test.mjs` 35/35 ; moteur Sudoku 148 réussis, 0 échec ; oracle strict + complet 194/194.
- Dates simulées : aux 5 dates, oracle 24/24 et facturation hors oracle (par groupes isolés) 608/608 à chaque date (relevé du 03/12 vers 0 h 25). Aucune ligne de clôture n'est encore écrite dans le journal de la mesure.

**Dernière mesure complète : d4d6d08d, 02/12/2026.** Tout vert : API 5 516/5 516 (12 lots) ; web 226 fichiers, 2 368 tests ; socle 644 ; `tsc` 0 sur 3 projets ; ESLint 0 erreur ; knip propre ; base 35/35 ; moteur Sudoku 148 ; oracle 176/176 ; aux 5 dates simulées : oracle 23/23, 46 fichiers 288/288, 110 fichiers 598/598. Non mesurés : Playwright, PostgreSQL 17 (registre), moteur Sudoku en mode debug. Les sorties de mesure sont conservées hors du dépôt.

**Ce qui a changé dans les tests pour obtenir des suites vertes (depuis 10be681b).** Environ 476 tests ajoutés dans 43 nouveaux fichiers ; 34 fichiers de test modifiés ; 69 lignes de test retirées, dont 6 assertions, chacune remplacée par une assertion équivalente et relue. Aucun test supprimé, aucun garde retiré. Un seul vrai défaut de test trouvé : `la-facture-malica-a-sa-serie.test.ts` attendait l'année 2026 écrite en dur (échec assuré au 01/01/2027) ; il lit désormais le jour de la plateforme.

**Chronologie courte des mesures.**
- 01/12, 5b4c352b : API 5 154 tests, 18 échecs (référentiel d'émetteur absent en base neuve, clés de messages manquantes, une vue sans `security_invoker`) ; aux dates simulées, échecs de l'oracle à l'ancre du 31 et le 1er du mois. Tous traités depuis.
- 02/12, d4d6d08d : première mesure complète entièrement verte.
- 02/12 au soir, 12aab63e : mesure finale, un échec dans le lot 05 (voir plus haut), après les lots du soir (motif de réponse, arrivée vue, retenue par liste, société archivée, réactivation, bouton d'avis et marge à confirmer).

### 8.4 Matrice de recette

La matrice de recette est la source de couverture. Version en vigueur : **v30** (`matrice-recette-malica-office-v30.xlsx`, 02/12), mesurée sur d4d6d08d ; v27 à v29 sont conservées intactes. La recette du pilote du 27/11 s'est faite sur la v22. 269 lignes, réparties en familles ONB, AFF, PAY, REV, SOC, CAB, LEC, LIB, OCR, AST, TOU, UX, TST.

**Comptes v30.**
- Périmètre du GO : 200 lignes. VERT 149 (74,5 %), PARTIEL 42, décision du CEO requise 9.
- Hors périmètre du GO : 69 lignes (41 non vérifiables ici, 28 actions du CEO), « à faire après » (§ 9.2). Elles ne sont ni supprimées ni vertes.
- Sur les 269 lignes, 149 vertes font 55,4 %.

**Lignes de décision.** Les lignes de décision de la v30 ont toutes été tranchées par le CEO le 02/12, dont ONB-10, UX-06, TOU-02, TOU-09, OCR-15, OCR-40, SOC-05 et CAB-49 ; leur contenu figure dans la partie des décisions. Effet sur le code : UX-06 livré (migration 20261231497000), SOC-05 livré (migrations 20261231499000 et 20261231499700) ; les autres sans code. La v30 n'a pas été recomptée après ces décisions (INCERTAIN : aucune v31 n'existe ; les recompter sur 12aab63e une fois la mesure finale close).

**Lignes non vertes du périmètre, par qui peut les lever (v30).**
- Pilote, pièces réelles avec la clé IA du désignateur (29) : AST-01, CAB-41, LEC-01, LEC-02, LIB-20, LIB-22, OCR-01, OCR-02, OCR-03, OCR-04, OCR-05, OCR-09, OCR-11, OCR-12, OCR-19, OCR-22, OCR-23, OCR-24, OCR-26, OCR-27, OCR-29, OCR-35, OCR-38, OCR-43, OCR-44, ONB-01, UX-03, UX-13, UX-28.
- Relecteur arabe (12) : CAB-44, OCR-06, OCR-18, OCR-30, OCR-31, OCR-33, OCR-36, OCR-37, OCR-39, OCR-42, OCR-45, UX-07. Ce classement est celui de la v30 ; la v29 (document du 02/12) rangeait ces lignes hors périmètre.
- Expert-comptable (1) : SOC-12 (aucun pack Sénégal en base ; sans objet tant que le périmètre est la Tunisie seule).
- Reste de code : CAB-41 seulement (la référence lue « F- - 2026 - 3971 » n'est pas reproductible sans la pièce d'origine). ONB-01 ne peut devenir verte qu'avec ONB-05, hors périmètre.

**Lignes fermées pendant la campagne du 02/12.** Ouvertes ou partielles dans la v28 ou la v29, ces lignes sont absentes des listes non vertes de la v30, donc vertes sur d4d6d08d : AFF-12 (retrait d'une proposition), AFF-14, LEC-03, LEC-15 (confirmation et motif d'une demande de suppression, migration 20261231490000), OCR-08, OCR-16, ONB-08 (limite de débit à la connexion et par adresse), ONB-11, ONB-18, ONB-19 (bandeau « un lien vient de partir » sans envoi), PAY-27 (les 5 montants TTC de la grille nommés), PAY-28, REV-04, REV-25, SOC-11, TOU-12 (essais d'élévation refusés), TOU-15, UX-12 (aucun secret dans les journaux ni les rapports de plantage), UX-15 (renommage d'un rayon, migration 20261231480000), TST-01.

**Risque principal.** La famille OCR n'a que 7 lignes vertes sur 38 dans le périmètre. Le code de lecture est corrigé et prouvé sur le jeu fictif, mais pas sur de vraies pièces. C'est le vrai risque d'un GO fondé sur ce périmètre.

**Attentes périmées.** Sept attendus de la v27 sont périmés par la règle de facturation simple du 28/11 : AFF-02, AFF-05, AFF-06, AFF-09, AFF-10, PAY-19, PAY-26. La matrice propose un nouvel attendu (colonne « Attendu proposé »), à valider par le CEO ; PAY-26 doit aussi expliquer les 46 cas non jouables de l'oracle.

### 8.5 Recette de bout en bout du pilote et ses défauts

Campagne menée par clics sur le pilote (pilote.malica-office.algoria-factory.com) avec les seuls comptes fictifs malica1 à malica6, le 27/11 ; règle : corriger, retester, puis passer. Verdict du 27/11 : NO-GO. Les défauts ci-dessous sont classés par gravité au 27/11 ; l'état est celui de la branche d'intégration (matrice v30), pas celui du pilote, qui porte encore une version antérieure.

| Id | Défaut constaté le 27/11 | État sur la branche d'intégration |
|---|---|---|
| OCR-39, OCR-42, OCR-45 | Lecture de l'arabe : séparateur de milliers perdu, dates fausses, client lu comme fournisseur, ligne FODEC non lue | Code corrigé (recollage des milliers, date aberrante signalée, marques de sens RTL retirées par `packages/socle/src/marques-de-sens.ts`) ; PARTIEL, relecteur arabe et pièces réelles |
| OCR-43 | « Je ne sais pas » classe un achat arabe manuscrit en vente | PARTIEL, rejeu au pilote |
| OCR-44 | Fausse alerte « les montants ne se recoupent pas » sur un achat à plusieurs taux | PARTIEL, rejeu au pilote |
| OCR-40 | Manuscrit : date et HT mal lus, écran de vérification sans HT, TVA ni alerte | Limite de la date manuscrite acceptée par le CEO, reste « à vérifier par le cabinet » |
| OCR-22, OCR-35 | Retenue à la source jamais lue | Lue juste sur 12/12 PDF à couche texte et sur des photos ; correction par liste de taux du référentiel livrée (commit 72179a55, migration 20261231498000) ; PARTIEL, pièces réelles |
| OCR-23 | Avoirs traités comme achats positifs | PARTIEL, rejeu au pilote |
| OCR-26, OCR-27, OCR-38 | PV, relevé et quittance non lus | Grilles par type (migrations 20261231420000 à 20261231420600) ; banc : PV 86,6 %, relevé 92,6 %, quittance 90,5 % de champs justes, 0 faux ; PARTIEL, photos réelles |
| OCR-34, CAB-42 | « C'est bon » accepté sur un total non lu ; défaut de lecture remonté au cabinet sans alerte | Verts dans la v30 |
| AST-01 | Assistant : « erreur côté serveur » sur les textes fiscaux | PARTIEL, cause INCERTAINE. Piste lue dans le code : `QWEN_BASE_URL` avec suffixe `/compatible-mode/v1` (comme dans `infra/env.exemple`) donne une URL d'encodage doublée dans `conseil/corpus.ts`. Pour trancher : lire la valeur au pilote et le journal API (`[assistant] outil conseil_fiscal en échec`) |
| AST-03 | Mention « à confirmer » répétée, promesse d'envoi trompeuse | Bouton « Demander l'avis » désactivé avec « Déjà transmise » une fois la réponse déposée (commit 7fa24c50) ; ligne hors périmètre |
| CAB-46 | Pack TN 2026.1 « référentiel non ratifié » | Hors périmètre, ratification par l'expert-comptable |
| TST-01 | 39 échecs sur 3 251 tests financiers sur base jetable | Vert : 46 fichiers de facturation aux 5 dates simulées, puis 110 fichiers |
| TOU-22, TOU-10 à TOU-14, AFF-34, UX-18 | Panne d'écran de la bibliothèque ; écrans de Tour absents ; contradiction Tour / fiche cabinet | TOU-22 vert pour le code (coût et faux journal corrigés) ; cause du plantage du 27/11 non prouvée au pilote. TOU-10 à TOU-14, AFF-34, UX-18 : verts dans la v30 |
| CAB-41, CAB-44, CAB-49 | Référence mal affichée ; incohérence file / page ; statut agrégé du mois | CAB-41 PARTIEL ; CAB-44 relecteur arabe ; CAB-49 tranché (deux notions séparées) |
| UX-28 | Contraste AAA non atteint sur les textes secondaires (AA respecté, une page mesurée) | PARTIEL, mesure au pilote |
| LEC-22 | Compteur de notifications « Tout 15 » pour une alerte | Hors périmètre (pilote) |
| UX-27 | Version affichée 0.2.133 contre 0.2.134 | Hors périmètre. Le dépôt porte 0.2.133 (`package.json` racine) ; aucun commit ne passe à 0.2.134 |
| ABO-31 | Montant « 23.61 » au format différent | INCERTAIN : ligne absente des listes de la v30 ; vérifier dans la matrice |

Validé par clics le 27/11 : écriture en masse exacte et journal du jour équilibré, fiche fiscale vers échéances, retour au client avec motif puis réponse et renvoi (CAB-43, CAB-45, LEC-09, LEC-10) ; espace privé, révocation de mandat, protection d'une pièce prise en charge contre la suppression ; TVA du mois recalculée par l'assistant (AST-02) ; lecture arabe de droite à gauche de l'accueil PME.

Exactitude de lecture mesurée sur le jeu fictif après corrections : sur 35 pièces en OCR réel, 106 champs justes, 0 faux, 97 en silence (les deux « faux » du recomptage antérieur étaient le signe imprimé de la retenue) ; avec 22 PDF à couche texte de plus, 118 justes, 0 faux, 4 en silence. Règle stricte du moteur conservée (décision du CEO) : trois pièces du jeu fictif restent à saisir à la main (norvaline/004, norvaline/005, algoria/045), aucune fausse preuve.

### 8.6 Ce qui n'est pas mesurable dans cet environnement

- **PostgreSQL 17.** La production et la CI tournent en PostgreSQL 17 ; les mesures locales ont tourné en PostgreSQL 16. Le contrôle du registre (`db/registre.sql`) exige PostgreSQL 17 (colonne `datlocale`). À rejouer en CI.
- **Flouci réel.** Aucun paiement en bac à sable de bout en bout avec un vrai webhook reçu (PAY-02), aucune clé de production. Le prélèvement récurrent n'existe pas (seulement `generate_payment` et `verify_payment`).
- **Vraies pièces.** Pas de pièces réelles, pas de clé IA du désignateur ici : les 29 lignes « pilote » du périmètre restent PARTIEL.
- **Rendu mobile et arabe.** Ni téléphone à 360 ou 390 px, ni relecture visuelle fr/en/ar en RTL, clair et sombre.
- **Playwright du cabinet.** `cabinet.spec.ts` exige la pile vivante (API, site, base migrée avec le rôle `malica_api`, jeu de données de parcours) : non exécuté.
- **Pilote en ligne.** Version réellement déployée, journaux de l'API, valeur de `QWEN_BASE_URL`, courriel de confirmation réel (ONB-05), restauration d'une sauvegarde sur le pilote : rien n'est lisible d'ici.

## 9. Lancement du 5 décembre 2026

### 9.1 Décision d'ouverture

- **Décision.** Ouverture à tous les clients le samedi 5 décembre 2026. Décideur : Wissem Barouni (CEO), 02/12/2026.
- **Gel.** Le périmètre fonctionnel est figé : aucune fonctionnalité nouvelle avant le lancement, sauf défaut bloquant un client.
- **Réserve de l'équipe technique.** Une ouverture à tous expose tous les clients à un incident non mesuré : migration sur une vraie base de production, paiement réel, vraies pièces. Un retour arrière prêt est donc indispensable (§ 9.4).
- **Ce qu'un GO ne couvre pas.** Un GO sur le périmètre du § 9.2 ne dit rien des 69 lignes hors périmètre : ni le pilote réel, ni les pièces réelles avec la clé IA du désignateur, ni la relecture arabe, ni les ratifications de l'expert-comptable.
- **État au 02/12.** Aucun GO de production n'est donné à ce stade : la mesure finale attend l'intégration de 798ac939 et la remesure du lot 05 (§ 8.3), et la QA de bout en bout n'a pas commencé.

### 9.2 Périmètre du GO figé

Décision du CEO du 02/12/2026 à 16 h 16 : les lignes « non vérifiable ici » (41) et « action du CEO » (28) sortent du périmètre du GO. Elles restent dans la matrice, marquées « hors périmètre du GO, à faire après ». Le périmètre restant compte 200 lignes (§ 8.4).

**Non vérifiable ici (41), à faire après.**
- Pilote (34) : AFF-31, AFF-32, AFF-33, AST-02, CAB-40, CAB-47, LEC-22, LEC-30, LEC-40, LIB-21, OCR-10, OCR-17, OCR-20, OCR-21, OCR-41, ONB-05 (courriel de confirmation réel), PAY-02 (paiement Flouci en bac à sable, webhook reçu), PAY-30, REV-20, TOU-17 (série ALG- contre MO-TN-I11), TOU-18, TOU-19, TOU-20, UX-04, UX-05, UX-08, UX-10, UX-11, UX-14, UX-16 (session perdue après environ 25 min, cause INCERTAINE), UX-17, UX-20, UX-22, UX-27 (le pilote porte 0.2.133).
- Relecteur arabe (7) : OCR-46, ONB-25, PAY-15, PAY-16, UX-01, UX-02, UX-26.

**Action du CEO (28), à faire après.**
- Accès et clics : ONB-13, AFF-01 (accès malica3) ; TOU-07, TOU-08 (comptes opérateur de test) ; PAY-29 (carte de bac à sable et CGV) ; UX-25 (vrai téléphone) ; CAB-48 (accord pour télécharger un export réel).
- Attendus périmés par la règle simple du 28/11, à valider avec le texte proposé : AFF-02, AFF-05, AFF-06, AFF-09, AFF-10, PAY-19, PAY-26.
- Décisions de conception : AFF-15 (case « le client paie seul »), AFF-22 (qui paie quand le titulaire perd le rôle de dirigeant), REV-11 (effacement : porte, délais, conservation légale, avec le juridique), REV-23 (« dossier » ou « client » dans 4 messages), SOC-09 (verrou de période close), ONB-04 (réponse 409 ou 201 à l'inscription). Déjà tranchées le 02/12 : AST-03 (bouton désactivé, livré), OCR-28 (une lecture vide consomme du quota), OCR-32 (limite de la date manuscrite acceptée), ONB-30 (arrivée vue par compte, livré avec UX-06).
- Ratifications par l'expert-comptable : CAB-46 (pack TN 2026.1), SOC-03 (assiette de la retenue de 1,5 %), SOC-13 (retenue dans l'écriture), TOU-21 (report de la DGI et fêtes mobiles).

### 9.3 Plan de la QA de bout en bout

**Décision.** La QA de bout en bout est menée dans la session de travail du projet, après une mesure finale verte (décision du 02/12). Le prompt de session dédiée rédigé le 02/12 en était le support ; l'essentiel en est repris ici.

**Rôle et livrable.**
- Livrable unique : un rapport de résultats, scénario par scénario, avec preuves. Ce n'est pas un GO : la QA mesure et rapporte, le CEO décide.
- Chaque scénario reçoit un statut mesuré (RÉUSSI, ÉCHEC, BLOQUÉ, NON VÉRIFIABLE ICI) et une preuve (capture, requête SQL et son résultat, journal). Chaque échec a un niveau : BLOQUANT, MAJEUR, MINEUR, COSMÉTIQUE.

**Règles.**
- Seul un défaut BLOQUANT se corrige avant le 5/12 : un client ne peut pas finir un parcours ; perte ou corruption de données ; fuite entre sociétés ; faux calcul comptable ou fiscal affiché comme vrai. Tout le reste va dans une liste « après le 5/12 ».
- Une correction se fait en TDD (test rouge constaté, puis vert), en un commit anglais minimal signé ALGORIA FACTORY, sans aucune mention d'outil ni d'IA. Ni poussée ni demande de fusion sans l'OK explicite du CEO. Au plus deux tentatives par correction avant de remonter au CEO.
- Un écran qui présente un verdict d'IA comme définitif est un défaut : un moteur déterministe valide.

**Prérequis, dans l'ordre.**
1. Établir le commit testé et le noter en tête du rapport. Ne jamais tester un état ancien en croyant tester l'état final.
2. Lire les décisions en vigueur et la matrice v30, qui sert de couverture : chaque ligne du périmètre est rattachée à un scénario ou déclarée hors périmètre.
3. Vérifier tout de suite qu'un navigateur automatisable fonctionne (Playwright avec Chromium, ou le navigateur intégré). Sinon, le dire avant de commencer et se limiter à l'API et à la base.

**Environnement et identifiants.**
- Local par défaut : base PostgreSQL migrée de zéro, API, site, stockage de pièces, moteur de lecture (wasm Sudoku à reconstruire, il n'est pas versionné). Variables lues dans le dépôt : `JWT_SECRET` d'au moins 32 caractères, `STOCKAGE_RACINE`, `DATABASE_URL` (rôle applicatif), `DATABASE_URL_ADMIN` (rôle propriétaire). Facturation selon la date : cluster sous libfaketime (§ 8.2).
- Comptes de test créés par la QA pour l'application locale seulement, écrits dans un fichier de départ hors conversation et hors commit. Rôles minimum : propriétaire de PME en comptabilité interne, propriétaire de PME avec cabinet externe, collaborateur de PME, cabinet (plusieurs rôles), opérateur de la Tour, compte sans droits.
- Pilote en ligne : aucun mot de passe saisi par la QA. Le CEO se connecte lui-même dans le navigateur intégré ; toute écriture sur le pilote exige la liste exacte des actions et son OK. Paiement : mode test du prestataire seulement, jamais de vrai paiement.

**Méthode.** Un graphe d'états, pas une liste plate : on ne lit pas une pièce avant l'inscription, on n'archive pas avant d'avoir créé. Pour chaque nœud : préparer l'état issu des nœuds précédents, cliquer le parcours, observer l'écran (texte, boutons, erreurs, focus, RTL, mobile), observer la base avant et après, classer. Si BLOQUANT : correction puis rejeu du nœud et de ses descendants. Un nœud n'est RÉUSSI qu'après une contre-épreuve par un second vérificateur qui n'a pas vu l'exécution. Les branches indépendantes tournent en parallèle sur des bases séparées.

**Scénarios.**
- **A. Arrivée et inscription.** A1 inscription d'une PME, vérification de l'adresse, écran d'arrivée vu une seule fois (mémorisé par compte, y compris après reconnexion et sur un second navigateur). A2 français, anglais, arabe (RTL) sur tout le parcours. A3 mot de passe faible, adresse déjà prise, lien expiré.
- **B. Offres, essai, abonnement.** B1 essai gratuit : démarrage, décompte, fin, ce que voit le client à J-x et à J0. B2 passage de l'essai au payant pour chaque offre de `ref.offres`. B3 paiement en mode test : succès, échec, abandon, double clic, retour tardif ; facture émise, série, TVA, timbre. B4 renouvellement aux 5 dates simulées. B5 ajout et retrait de sociétés ; archivage (la place se libère à la période suivante, périodes déjà facturées intactes) ; réactivation ; réutilisation gratuite d'une place libérée dans la capacité payée. B6 résiliation et fin d'accès, données exportables.
- **C. Pièces, lecture, correction.** C1 envoi : photo nette, floue, PDF, image de travers, pièce vide, fichier trop gros, mauvais format. C2 lecture : émetteur, date, montants, TVA, timbre, devise, type ; deux colonnes, avoir, devise. C3 retenue à la source : lue quand le net ferme avec un taux du référentiel, sinon silence honnête ; correction au crayon par liste (taux valables à la date de la pièce, option « aucune retenue »), jamais un montant libre ; un cas chiffré à la main. C4 correction de chaque champ et effet sur l'écriture proposée. C5 date manuscrite : reste « à vérifier par le cabinet ». C6 une lecture vide consomme du quota. C7 un refus fait uniquement de blancs est refusé.
- **D. Comptabilité interne et externe.** D1 PME en comptabilité interne : aucun mandat n'existe ni n'est demandé, aucun écran ne parle de mandat ou de cabinet à tort. D2 PME avec cabinet : invitation, mandat, acceptation, droits ouverts seulement après le mandat. D3 révocation : effet immédiat sur les droits, les pièces en cours et les écritures transmises. D4 test négatif d'isolation obligatoire : un cabinet sans mandat n'a jamais accès à la société, par l'écran, par l'API, par des identifiants devinés. D5 plusieurs cabinets sur une licence ; changement de cabinet.
- **E. Le cabinet au quotidien.** E1 file des pièces, dossiers, propositions, rapprochement. E2 écritures proposées : établir la règle réelle d'activation (plan comptable, rôles de comptes, rattachement par matricule) ; point d'attention n° 1 : toute écriture légitime absente sans raison affichée est un défaut à qualifier. E3 validation, transmission, demande de suppression avec motif obligatoire, réponse ou refus motivé, pièce qui revient pour correction. E4 bibliothèque : création, rangement, recherche, suppression, partage. E5 le cabinet crée et invite ses clients, mandat, première pièce. E6 assistant : réponse déposée au cabinet, bouton « Demander l'avis » désactivé avec « Déjà transmise ».
- **F. Fin de vie des données.** F1 archivage d'une PME et d'un dossier : ce qui reste lisible, ce qui est bloqué. F2 sortie d'un compte, demande de suppression de données personnelles, conservation légale des écritures. F3 réactivation sans doublon.
- **G. La Tour.** G1 catalogue des paramètres fiscaux ; la marge de la retenue de TVA s'affiche « à confirmer ». G2 fiche société : archivage, réactivation avec motif, journal d'audit. G3 limites connues, à ne pas signaler comme nouveautés : pas d'export de la liste des clients, un seul réglage global de prestataire de paiement.
- **H. Transverse.** H1 téléphone (360 px), tablette, ordinateur ; RTL en arabe. H2 clavier, focus visible, libellés, contrastes. H3 aucun texte brut d'erreur technique, aucun écran vide muet en cas de panne, aucune clé de message manquante. H4 temps d'ouverture des écrans principaux et de lecture d'une pièce. H5 isolation entre sociétés sur chaque porte, droits par rôle, aucune fuite dans les journaux ni les URL.

**Contrôles de base après chaque nœud (lecture seule).** Orphelins (pièces sans société, écritures sans pièce, mandats sans société ou sans cabinet, factures sans série, périodes payées sans licence) ; doublons (numéros de série, écritures, invitations) ; incohérences comptables (débit différent du crédit, montants nuls ou négatifs inattendus, retenue sans base) ; échecs silencieux (tâches restées en attente, file `a_regulariser`, blocages de facturation) ; isolation par rôle ; aucune dépendance à la date du jour.

**Rapport.** En-tête (commit, environnement, date, ce qui n'a pas pu être testé) ; tableau des scénarios rattachés à la matrice ; défauts numérotés avec reproduction en trois lignes et correction (commit) ou « après le 5/12 » ; contrôles de base avec les requêtes ; règle réelle d'activation des écritures ; ce qui ne se vérifie pas hors production ; une phrase honnête sur ce que le test prouve et ne prouve pas. Jamais « tout est vert » sans que chaque nœud ait été mesuré et contre-vérifié.

### 9.4 Déploiement

**Ordre.**
1. Intégration de 798ac939, mesure finale verte, puis QA de bout en bout (§ 9.3).
2. OK du CEO, puis fusion de la branche d'intégration dans `main`. `main` doit rester verte : CI complète sur `main`.
3. Montée de version dans `package.json` (source unique, aujourd'hui 0.2.133), étiquette `v*` sur un commit dont la CI est verte. `images.yml` publie les images de l'étiquette.
4. Sauvegarde de la base cible juste avant le déploiement, et vérification que l'instantané se restaure (la restauration n'a été répétée que sur le staging, le 4 octobre ; sur le pilote : INCERTAIN).
5. Déploiement par le workflow `deployer.yml` (environnement `pilote` ou `production`, avec approbation). Sur le serveur, `infra/deployer.sh` met le dépôt sur la version déposée, écrit `VERSION=` dans `.env`, tire les images, lance le service `migrer` (les 108 migrations nouvelles par rapport à `main`) ; l'API et le site ne démarrent qu'après sa réussite ; la sonde `/sante/profonde` décide pendant 90 s, rouge = déploiement raté.
6. L'application suit le serveur : le job `application` de `deployer.yml` lance `ota.yml`, qui attend que la CI du commit soit verte. Si les mises à jour en vol Capgo restent bloquées (dépassement du plan constaté le 24/11, cycle de facturation clos le 4 décembre), passer par un build Android natif sur la piste Play interne, comme pour v0.2.129.
7. QA de fumée sur l'environnement déployé, puis ouverture.

**Retour arrière.**
- La règle du dépôt dit que revenir en arrière est le même geste avec l'étiquette d'avant, tant que les migrations restent « expansion puis contraction » (ancien guide d'exploitation, historique git ; `infra/deployer.sh`).
- Cette condition n'est pas tenue par ce lot : les 108 migrations nouvelles retirent 22 fonctions, 2 vues (`facturation.a_relancer_v`, `notif.courriels_bloques_v`) et 2 tables (`notif.paliers_impaye`, `plateforme.reglages_relances`). Redéployer les anciennes images sur le nouveau schéma n'est donc pas sûr.
- Retour arrière retenu : arrêter l'API et le site, restaurer l'instantané pris à l'étape 4 (`restaurer.sh remplacer`, la base courante est renommée `malica_avant_<horodatage>`), puis redéployer l'étiquette précédente. Toute écriture faite entre le déploiement et le retour (paiements, factures, pièces) doit alors être relevée et réinscrite à la main : la préparer avant l'ouverture (liste des tables à extraire, responsable).
- Ce plan n'a jamais été répété. Le répéter sur une copie avant le 5/12.

**Points à lever avant le déploiement en production.**
- Environnement de production : le 11/11, aucun environnement de production n'existait (point M-12) ; le pilote, sur Google Cloud, est destiné à devenir la production. INCERTAIN : existence et protection de l'environnement GitHub `production` (relecteur requis).
- Le pilote est arrêté de 0 h à 10 h (revue de code du 02/12) : à régler avant d'ouvrir à tous.
- `rs_tva_exclusion_marge` est « à confirmer » (migration 20261231499500), valeur 0,06 et calculs inchangés.
- Factures de comptabilité émises sur le pilote avant le relevé (D8·25/11) et restées impayées : les lister en lecture seule avant la migration, puis les traiter à la main (INCERTAIN : base du pilote non lue).

### 9.5 Actions du CEO hors conversation

Préparées par l'équipe, à faire par Wissem Barouni hors de la conversation.
- **Retenue de TVA, 6 % ou 7 %.** Vérifier au JORT (loi 2017-66, article 43), puis au texte consolidé 2026, la marge d'exclusion des prix homologués : 6 % dans les éditions 2018, 2022 et 2023, 7 % dans l'édition 2024 de l'Imprimerie Officielle. Le paramètre reste « à confirmer » d'ici là.
- **Expert-comptable.** Assiette de la retenue à la source (aujourd'hui HT + TVA, hors droits ; SOC-03, SOC-13) ; ratification du pack TN 2026.1 (CAB-46 : 21 paramètres « à confirmer », 10 « non trouvés ») ; report de la DGI et fêtes mobiles (TOU-21). Garder chaque réponse écrite. La forme de l'avoir, la série, le fait générateur et le préavis sont décidés par le CEO (01/12) et ne lui sont plus soumis.
- **Relecture arabe et anglaise.** Textes non encore relus par un natif : lancement maintenu, relecture dans la semaine. Lignes concernées : les 12 lignes « relecteur arabe » du périmètre et les 7 hors périmètre ; mot arabe unique pour « mandat » (UX-07).
- **Signatures des demandes de fusion.** Corriger les signatures ajoutées automatiquement dans les 459 demandes de fusion, depuis le compte GitHub du CEO.
- **Rotation des secrets.** Prouver la révocation de la clé Brevo exposée dans le journal public d'Actions le 16/11 ; retirer le mot de passe de `outils/comptes-de-parcours.json` (RC-1) et ceux d'un document de consignes de la vague 1 suivi dans `docs/` (RC-2) ; les changer, puisqu'ils restent dans l'historique.
- **Juridique.** Visibilité du dépôt GitHub, aujourd'hui public alors que la licence le déclare confidentiel et qu'il contient le dossier d'invention (risque pour la nouveauté du brevet) ; notice de confidentialité à corriger (hébergement réel sur Google Cloud en Belgique, sous-traitants de lecture et de désignation non tous cités) et transfert hors de Tunisie à faire confirmer ; droit à l'effacement et conservation légale (REV-11) ; convention de pilote périmée (RC-6).
- **Paiement.** Recette Flouci en bac à sable avec webhook réel et trace conservée (PAY-02, PAY-29), puis clés de production en secret d'environnement.
- **Capgo.** Débloquer les mises à jour en vol : crédits, passage à un plan supérieur, ou retrait des appareils d'émulateur par le support.
- **Lignes hors périmètre.** Les 69 lignes du § 9.2, « à faire après ».

## 10. Fichiers conservés dans le dépôt

Le 2 décembre 2026, le CEO a décidé que la Mémoire du projet remplace toute la documentation : les documents du projet sont supprimés à la publication de ce document, et ceux du dépôt sont retirés par la branche `chore/docs-into-project-memory`, à fusionner. Restent dans le dépôt les seuls fichiers dont le produit, les tests, la CI ou GitHub ont besoin. Chaque fichier conservé l'est pour une raison prouvée (fichier qui le lit). Branche de la suppression : `chore/docs-into-project-memory` (commits 75c774c2, 86bbd0bc, 6c7a255f), non fusionnée à ce jour.

### 10.1 Conservés parce qu'ils sont lus

| Fichier | Raison |
|---|---|
| `AGENTS.md` | règles d'architecture R1 à R12, citées par `README.md:139` et par des tests (par exemple `apps/api/src/la-tour-voit-ses-clients.test.ts:7`) comme source des règles ; aucune lecture par le code. |
| `LICENSE.md` | licence du code, affichée par GitHub. |
| `README.md` | README racine affiché par GitHub ; aucun code ne le lit. |
| `apps/api/src/facturation/les-invariants-de-facturation/tracabilite.md` | lu par apps/api/src/facturation/les-invariants-de-facturation/tracabilite.test.ts:47 et :76 (readFileSync) |
| `apps/web/public/robots.txt` | servi tel quel par l'application web (dossier public de Vite) |
| `docs/Base de connaissance/referentielmalica20260831.tar.gz` | lu par db/corpus/charger-depuis-l-archive.mjs (archive du corpus juridique) ; pas un document |
| `infra/ocr/THIRD_PARTY_NOTICES.md` | copié dans l'image par infra/ocr/Dockerfile:61 (COPY ... /licenses/) |
| `outils/jeu-algoria/rendus/*.pdf` | jeu d'essai fictif lu par apps/api/src/malica/lecture/banc-sans-ia.ts:1174 (rendus/<id>.pdf, corpus passé par .github/workflows/banc-moteur.yml:127-128) (65 fichiers) |
| `outils/jeu-synthetique/rendus/*.pdf` | jeu d'essai fictif lu par apps/api/src/malica/lecture/banc-sans-ia.ts:1174 (rendus/<id>.pdf, corpus passé par .github/workflows/banc-moteur.yml:127-128), apps/api/src/malica/lecture/jeu-synthetique.ts:146 et outils/recette/va-et-vient.mjs:303 (45 fichiers) |
| `outils/relecture-claude/consigne.md` | lu par outils/relecture-claude/relire.py:184, exécuté par .github/workflows/relecture-claude.yml:149 |

Le registre de la revue par matricule, autrefois tenu dans un document de livraison, est désormais un fichier de données à côté de son test : `apps/api/src/registre-de-la-revue-par-matricule.donnees.md`.

### 10.2 Conservés par prudence (à trancher)

Ces fichiers ne sont pas de la documentation mais aucun lecteur automatique n'a été prouvé. Ils restent jusqu'à décision.

| Fichier | Raison |
|---|---|
| `db/corpus/a-integrer/CONV-FRANCE-1973-fr.pdf` | texte de convention fiscale (donnée juridique source, « à intégrer ») ; aucun lecteur trouvé, mais c'est du corpus, pas de la documentation |
| `db/corpus/a-integrer/CONV-FRANCE-1973-fr.txt` | idem (texte extrait de la convention) ; aucun lecteur trouvé |
| `db/corpus/a-integrer/CONV-SENEGAL-sans-millesime-fr.pdf` | idem ; aucun lecteur trouvé |
| `db/corpus/a-integrer/CONV-SENEGAL-sans-millesime-fr.txt` | idem ; aucun lecteur trouvé |
| `docs/Base de connaissance/pipeline.sh` | code du pipeline du corpus (pas un document) ; cité par db/migrations/20261231290000_les_objets_orphelins_se_retirent.sql:13 ; aucune exécution par CI/tests prouvée |
| `docs/Base de connaissance/references.py` | code du pipeline du corpus (pas un document) ; cité par db/migrations/20261231290000_les_objets_orphelins_se_retirent.sql:12 ; aucune exécution prouvée |
| `docs/Base de connaissance/segmenter.py` | code du pipeline du corpus (pas un document) ; cité par db/migrations/20261231290000_les_objets_orphelins_se_retirent.sql:12 ; aucune exécution prouvée |
| `docs/Base de connaissance/verifier.sql` | SQL de vérification du corpus (pas un document) ; cité par db/migrations/20261231290000_les_objets_orphelins_se_retirent.sql:12,42 ; aucune exécution prouvée |
| `docs/Base de connaissance/versions.py` | code du pipeline du corpus (pas un document) ; cité par db/migrations/20261231290000_les_objets_orphelins_se_retirent.sql:12 ; aucune exécution prouvée |
| `docs/audit-2026-11-06/nettoyage-a-valider.sql` | SQL d'exploitation (preuve objet par objet) cité par db/migrations/20261205094000_une_vue_lit_avec_les_droits_de_son_lecteur.sql:21 et 20261231290000_les_objets_orphelins_se_retirent.sql:6 ; aucune exécution prouvée |
| `docs/brand/algoria-factory-preview-malica-office.png` | image affichée en tête de README.md:2 (rendu GitHub du README) ; pas un document, mais aucun code ne la lit |
| `docs/sudoku/grille_tunisie.json` | donnée source dont est généré le semis de db/migrations/20261105110000_le_sudoku_lit_toutes_les_pieces.sql:16,337 ; citée par packages/sudoku/tests/commun/mod.rs:47 (commentaire) ; pas un document |
| `docs/verification-referentiel.md` | écrit à ce chemin par db/verification/comparer-referentiel.mjs:51,335 ; cité par AGENTS.md:169 (R11) et db/reproductibilite.test.mjs:159 ; aucun test ne le lit |
| `outils/jeu-synthetique/RAPPORT.md` | écrit à ce chemin par outils/jeu-synthetique/mesurer.mjs:75 ; listé dans .prettierignore:17 ; aucun test ne le lit |

### 10.3 Ce qui a été retiré

258 fichiers retirés du dépôt, regroupés ainsi :

- `docs/validation-chat-malica` : 66
- `docs` : 49
- `docs/tour` : 36
- `docs/maquettes` : 34
- `docs/recette-2026-11-13` : 16
- `docs/recette-2026-11-14-export` : 13
- `docs/livraison-2026-10-19` : 12
- `docs/pilote` : 8
- `docs/audit-2026-11-06` : 4
- `docs/preuves-0.2.112` : 4
- `docs/fabrique-de-lecteurs` : 3
- `docs/recette-client` : 3
- `docs/sudoku` : 2
- `.superpowers/sdd` : 1
- `apps/web` : 1
- `db/verification` : 1
- `docs/brevet` : 1
- `docs/decisions` : 1
- `docs/superpowers` : 1
- `outils/jeu-algoria` : 1
- `outils/jeu-synthetique` : 1

Les 30 migrations qui citent un document retiré ne sont pas modifiées : `db/migrer.mjs` vérifie l'empreinte de chaque migration appliquée. Leurs renvois sont historiques. Tous les documents retirés, y compris les maquettes, captures d'écran et preuves JSON des recettes, restent lisibles dans l'historique git (parent du commit 75c774c2) ; deux d'entre eux ont une valeur juridique propre et doivent être gardés hors du dépôt par le CEO : le dossier d'invention (`docs/brevet/dossier-d-invention.md`) et la convention du pilote (`docs/pilote/convention-pilote.md`, à réécrire, voir DAP-INF-04).

## 11. Glossaire

- **ALGORIA FACTORY SARL** : société éditrice de Malica Office et émetteur des factures d'abonnement.
- **Tour (de contrôle)** : console de l'opérateur ALGORIA (dépôt RPC `tour`, garde `app.is_platform()`) ; elle voit des compteurs et des métadonnées, jamais le contenu des pièces sans réquisition.
- **Société** : un dossier client (organisation de type `pme`, `tenant_id`) ; une boutique d'une même entreprise est une société à part.
- **Titulaire** : propriétaire principal d'une licence ; il voit, paie et peut toujours monter d'offre.
- **Dirigeant** : rôle de direction dans une société ; distinct du titulaire.
- **Licence** : droit d'usage vendu par Malica, au-dessus des sociétés (`facturation.licences`, `licence_organisations`) ; Malica vend des licences, pas un service.
- **Offre** : Basic, Solo, Team, Premium, grille datée en base (`ref.offres`, en vigueur depuis le 19/10/2026, 9 / 19 / 34 / 59 DT HT).
- **Paliers ALGORIA** : les paliers Foundation, Compliance, Governance et Sovereign ne figurent pas dans le code de Malica Office ; dans le code, « palier » désigne un palier de recharge de lectures.
- **Place (siège)** : un membre qui occupe une place de la licence ; le titulaire n'en occupe pas.
- **Société en plus** : société rattachée au-delà de l'inclus de l'offre (Premium seulement), facturée en plus.
- **Lecture** : unité de quota consommée par la lecture d'une pièce ; une relecture est gratuite.
- **Recharge** : achat de lectures supplémentaires, sans expiration ; sa facture naît au paiement.
- **Essai** : période gratuite en jours réglée dans la Tour (0 à 90, 0 par défaut), pour les nouvelles entrées.
- **Demande à payer** : ce que pose un changement ou une échéance (`du_a_payer`) ; aucune facture n'existe avant le paiement.
- **Période payée** : période d'abonnement réglée d'avance ; elle fige ses places et sociétés et n'est jamais recalculée.
- **Montée** : passage à une offre supérieure, ou ajout d'une place ou d'une société payante, en cours de période ; la période repart, la valeur non utilisée de l'ancienne est déduite, une seule facture.
- **Descente** : passage à une offre inférieure ; effet au renouvellement, sans facture ni crédit.
- **Valeur non utilisée** : part payée et non consommée de la période en cours, déduite à la montée.
- **Renouvellement** : nouvelle période au prix et à la fiscalité du jour où elle commence.
- **Dossier fermé** : renouvellement de PME non payé au-delà du délai (14 jours par défaut, réglable).
- **Solde créditeur** : argent reçu en trop (second lien payé), tracé dans `paiements_en_double`, jamais avalé.
- **À régulariser** : file de la Tour où s'inscrit tout paiement reçu dont l'effet a échoué, avec une porte de reprise.
- **Blocage (de facturation)** : échec nommé de `facturer_sur_le_champ`, listé par la Tour et rejouable.
- **Relevé** : relevé mensuel non fiscal d'un cabinet, avec lien de paiement ; la facture naît à son paiement ; blocage des affectations à 14 jours, suspension à 30 jours.
- **Virement** : paiement hors ligne inscrit dans la Tour (`virement_encaisser`, `virement_constater`).
- **Avoir** : seule correction d'une facture émise ; geste de la Tour, motif obligatoire, série propre.
- **Série** : numérotation continue des factures Malica, `MO-TN-I11-AAAA-000000`, repartant à 1 chaque année.
- **Timbre** : droit de timbre fiscal, un par facture, lu dans la fiscalité datée.
- **El Fatoora** : facture électronique de TTN ; Malica ne l'utilise pas pour ses factures d'abonnement (décision du 23/11).
- **Matricule** : matricule fiscal d'une société ; un matricule ne porte qu'une société active ; la comptabilité se gère par matricule.
- **Mandat** : droit d'un cabinet sur les pièces d'une société, accordé par le dirigeant (`identity.engagements`) ; révocable.
- **Accès** : prise en charge d'une licence par un cabinet qui la paie (`facturation.acces`) ; distinct du mandat.
- **Cabinet (comptabilité)** : cabinet d'expertise comptable externe ; « comptable interne » désigne une place de comptable dans la société.
- **Espace privé** : pièces d'un membre que les autres ne voient pas.
- **Pièce** : document téléversé (facture, avoir, PV, relevé, quittance).
- **Sudoku (moteur)** : moteur déterministe en Rust (`packages/sudoku`) qui prouve chaque valeur lue par les contraintes de la pièce ; il passe avant tout modèle.
- **Désignateur** : modèle d'IA qui désigne des cellules lues sans voir l'image ; il ne rend jamais de verdict.
- **Preuve, juste, faux, silence, inventé** : issues de lecture d'un champ ; la règle est zéro faux et zéro inventé, le silence vaut mieux qu'une fausse preuve.
- **Banc (sans IA)** : mesure de la lecture sur le jeu fictif, moteur seul.
- **Grille** : modèle de lecture d'un type de pièce (facture, PV, relevé, quittance), en base.
- **RAS (retenue à la source)** : retenue lue sur la pièce ou choisie dans la liste des taux du référentiel, jamais saisie en montant libre.
- **Retenue de TVA** : retenue à la source sur la TVA (article 19 bis) ; la marge d'exclusion des prix homologués (6 % ou 7 %) est « à confirmer ».
- **FODEC** : taxe parafiscale portée sur certaines factures d'achat.
- **Pack de juridiction** : ensemble daté des paramètres fiscaux d'un pays ; seul TN 2026.1 existe, non ratifié.
- **À confirmer** : niveau de confiance d'un paramètre fiscal non encore confirmé par un texte ou par l'expert-comptable.
- **Jour de la plateforme** : date de référence de la facturation (`facturation.jour_de_la_plateforme()`), indépendante du fuseau de la session.
- **Oracle (invariants)** : suite qui rejoue des familles de cas de facturation et vérifie les invariants contre un modèle de référence.
- **Matrice de recette** : registre des 269 lignes à prouver ; statuts VERT, PARTIEL, décision requise, hors périmètre.
- **Pilote** : environnement en ligne d'essai, sur Google Cloud.
- **Staging** : environnement de préproduction, redéployé depuis `main`.
- **Coque** : application Android (Capacitor) qui embarque le site ; elle ne vend rien.
- **Mise à jour en vol** : mise à jour du site embarqué dans la coque, par Capgo.
- **Porte** : fonction de base qui est le seul chemin d'écriture autorisé pour une action.
- **R7 (ajout seul)** : règle qui interdit de supprimer ou de réécrire les journaux et les objets émis.
- **RLS** : règles de sécurité par ligne de PostgreSQL, activées et forcées sur toute table à `tenant_id`.
- **Rayon** : rangement de la bibliothèque.

## Annexe A. Chronologie condensée

- 06/09/2026 : staging en ligne (Hetzner).
- 11/09/2026 : les tests ont leur propre base ; garde contre la base de travail.
- 12/10/2026 : dépôt migré vers `ALGORIA-FACTORY/malica-office` ; déploiement sans clé SSH sur le serveur.
- 19/10/2026 : grille en vigueur Basic, Solo, Team, Premium ; livraison du 19 octobre.
- 22/10/2026 : CI complète sur `main` seulement.
- 08/11/2026 : banc sans IA, 283 pièces sur 411 prouvées par le moteur seul, 0 faux.
- 10/11/2026 : règle Git, un seul responsable fusionne après CI verte et accord du CEO.
- 15/11/2026 : pilote sur Google Cloud.
- 16/11/2026 : clé Brevo exposée dans le journal public d'Actions (rotation à prouver).
- 23/11/2026 : pas d'El Fatoora pour Malica ; série MO-TN-I11.
- 24/11/2026 : émulateurs de CI comptés par Capgo ; correctif PR #466 ; revue de la comptabilité par matricule.
- 25/11/2026 : revue de bout en bout abonnement et facturation (53 scénarios) ; décisions D1 à D13 ; essai gratuit (PR #469) ; lots A et B ; NO-GO.
- 27/11/2026 : recette de bout en bout sur le pilote, matrice v22 (269 lignes, 144 exécutées) ; NO-GO.
- 28/11/2026 : règle de facturation simple ; fait générateur confirmé par l'expert-comptable.
- 30/11/2026 : décisions D14 à D17 (courriels de facture, rappel et péremption de proposition, seuils d'alerte, société sans licence bloquée).
- 01/12/2026 : le CEO décide que Malica vend des licences, tient pour confirmés l'absence d'El Fatoora, la forme de l'avoir, le fait générateur et le préavis de 30 jours, sans conseil externe ; décision D18 (sociétés existantes sans licence) ; audit de sécurité (paiement, isolation, droits) ; mesure aux dates simulées.
- 02/12/2026 : revue du code de `main` ; matrices v28, v29, v30 ; première mesure complète entièrement verte (d4d6d08d) ; périmètre du GO figé (16 h 16) ; décisions de clôture ; ouverture à tous décidée ; mesure finale sur 12aab63e : un échec de test, corrigé sur branche (798ac939), à intégrer puis remesurer.
- 05/12/2026 : lancement prévu.

## Annexe B. Registre des remarques d'interface de la PME (UX-001 à UX-148)

Source : audit de l'espace PME du 21 octobre 2026 (version 0.2.55). La colonne « Capture » renvoie aux pages de ce rapport d'audit, retiré du dépôt ; il reste lisible dans l'historique git (parent du commit 75c774c2). Aucune ligne n'est fermée : chaque remarque attend une contre-recette sur la version candidate, une correction de code ne suffisant pas à la clore. Les lignes « BON » sont des qualités à préserver. Ces identifiants sont distincts des lignes UX-01 à UX-28 de la matrice de recette.

| ID | Niveau | Constat | Capture | État |
|---|---|---|---|---|
| UX-001 | P2 | La capture manque de libellé visible | C01 - p. 7 | À rejouer sur la candidate |
| UX-002 | P2 | « Mon espace » désigne en fait le privé | C01 - p. 7 | À rejouer sur la candidate |
| UX-003 | BON | Contexte société visible | C01 - p. 7 | À préserver et confirmer |
| UX-004 | P2 | Petits textes dans les raccourcis | C01 - p. 7 | À rejouer sur la candidate |
| UX-005 | P1 | Absence de mandat masquée par un message rassurant | C01 - p. 7 | À rejouer sur la candidate |
| UX-006 | P1 | Un tiret ne dit pas pourquoi le montant manque | C01 - p. 7 | À rejouer sur la candidate |
| UX-007 | P2 | Action principale trop générique | C01 - p. 7 | À rejouer sur la candidate |
| UX-008 | P3 | Portrait et décoration occupent la carte de travail | C01 - p. 8 | À rejouer sur la candidate |
| UX-009 | P2 | Le titre « Évolution » ne décrit pas le contenu | C01 - p. 8 | À rejouer sur la candidate |
| UX-010 | P1 | TVA inconnue sans explication | C01 - p. 8 | À rejouer sur la candidate |
| UX-011 | P2 | Quota sans contexte de renouvellement | C01 - p. 8 | À rejouer sur la candidate |
| UX-012 | P1 | Compteur d’utilisateurs difficile à réconcilier | C01 - p. 8 | À rejouer sur la candidate |
| UX-013 | P2 | Capacité du forfait trop présente dans l’accueil | C01 - p. 8 | À rejouer sur la candidate |
| UX-014 | P2 | Écriture et microphone ne se distinguent pas | C01 - p. 8 | À rejouer sur la candidate |
| UX-015 | BON | Plusieurs axes de consultation utiles | C02 - p. 9 | À préserver et confirmer |
| UX-016 | P2 | Importer est visuellement secondaire | C02 - p. 9 | À rejouer sur la candidate |
| UX-017 | P2 | Filtres verbeux | C02 - p. 9 | À rejouer sur la candidate |
| UX-018 | P2 | Montants de groupe sans base visible | C02 - p. 9 | À rejouer sur la candidate |
| UX-019 | P3 | Une règle technique remplace une aide utilisateur | C02 - p. 9 | À rejouer sur la candidate |
| UX-020 | P2 | Plusieurs pièces portent le même nom provisoire | C03 - p. 10 | À rejouer sur la candidate |
| UX-021 | P1 | État normal représenté comme une anomalie | C03 - p. 10 | À rejouer sur la candidate |
| UX-022 | P1 | Privé et échec de lecture sont confondus | C03 - p. 10 | À rejouer sur la candidate |
| UX-023 | P1 | Ancien motif de blocage présenté comme actuel | C03 - p. 10 | À rejouer sur la candidate |
| UX-024 | P2 | Identité de la pièce insuffisante | C04 - p. 11 | À rejouer sur la candidate |
| UX-025 | P1 | Zéro présenté malgré un total inconnu | C04 - p. 11 | À rejouer sur la candidate |
| UX-026 | P2 | Chaîne de rattachement ambiguë | C04 - p. 11 | À rejouer sur la candidate |
| UX-027 | P2 | Explication longue, action éloignée | C04 - p. 11 | À rejouer sur la candidate |
| UX-028 | P2 | Mouvements sans montant lisible | C05 - p. 12 | À rejouer sur la candidate |
| UX-029 | P1 | « J’ai tout payé » est présélectionné | C05 - p. 12 | À rejouer sur la candidate |
| UX-030 | P2 | Date américaine dans une interface française | C05 - p. 12 | À rejouer sur la candidate |
| UX-031 | P2 | Boutons désactivés sans explication locale | C05 - p. 12 | À rejouer sur la candidate |
| UX-032 | P1 | Choix achat/vente proposé sur un justificatif | C06 - p. 13 | À rejouer sur la candidate |
| UX-033 | P2 | Étapes trop vagues | C06 - p. 13 | À rejouer sur la candidate |
| UX-034 | P1 | Avertissement sans chemin de résolution direct | C06 - p. 13 | À rejouer sur la candidate |
| UX-035 | P1 | Bouton désactivé visuellement très actif | C06 - p. 13 | À rejouer sur la candidate |
| UX-036 | P1 | Zéro et absence de données se ressemblent | C07 - p. 14 | À rejouer sur la candidate |
| UX-037 | P2 | Alerte de quota à pleine capacité | C07 - p. 14 | À rejouer sur la candidate |
| UX-038 | P2 | Mois courant hors de la zone visible | C07 - p. 14 | À rejouer sur la candidate |
| UX-039 | P2 | État vide sans prochaine action | C07 - p. 14 | À rejouer sur la candidate |
| UX-040 | P2 | « Groupe » sur une seule société | C08 - p. 15 | À rejouer sur la candidate |
| UX-041 | P1 | Un solde nul est nommé crédit | C08 - p. 15 | À rejouer sur la candidate |
| UX-042 | P1 | Barre pleine pour un montant nul | C08 - p. 15 | À rejouer sur la candidate |
| UX-043 | P1 | Pièces exclues du calcul sans accès direct | C08 - p. 15 | À rejouer sur la candidate |
| UX-044 | P2 | Vocabulaire d’implémentation exposé | C08 - p. 15 | À rejouer sur la candidate |
| UX-045 | P2 | Titre peu précis | C09 - p. 16 | À rejouer sur la candidate |
| UX-046 | P2 | Montant manquant en titre principal | C09 - p. 16 | À rejouer sur la candidate |
| UX-047 | P1 | Promesse de traitement non démontrée | C09 - p. 16 | À rejouer sur la candidate |
| UX-048 | BON | Report et date légale sont explicites | C09 - p. 16 | À préserver et confirmer |
| UX-049 | P2 | « Vos papiers » manque de précision | C10 - p. 17 | À rejouer sur la candidate |
| UX-050 | P2 | Explication technique de la confidentialité | C10 - p. 17 | À rejouer sur la candidate |
| UX-051 | P1 | Privé et comptabilisé semblent contradictoires | C10 - p. 17 | À rejouer sur la candidate |
| UX-052 | BON | La transmission est une action explicite | C10 - p. 17 | À préserver et confirmer |
| UX-053 | P2 | Champs de profil guidés surtout par les placeholders | C11 - p. 18 | À rejouer sur la candidate |
| UX-054 | P2 | Déconnexion trop proche de l’édition du profil | C11 - p. 18 | À rejouer sur la candidate |
| UX-055 | BON | Prix, périodicité et total TTC présents | C11 - p. 18 | À préserver et confirmer |
| UX-056 | P1 | Droits difficiles à comprendre | C11 - p. 18 | À rejouer sur la candidate |
| UX-057 | P1 | Trois changements d’offre ont la même priorité | C12 - p. 19 | À rejouer sur la candidate |
| UX-058 | P2 | Comparer oblige à lire des paragraphes répétés | C12 - p. 19 | À rejouer sur la candidate |
| UX-059 | P1 | Passage annuel : effet financier à récapituler | C12 - p. 19 | À rejouer sur la candidate |
| UX-060 | P2 | Libellé de prorata mal mis en page | C13 - p. 20 | À rejouer sur la candidate |
| UX-061 | P1 | Format du montant divergent | C13 - p. 20 | À rejouer sur la candidate |
| UX-062 | P1 | Achat de recharge sans total TTC dans la carte | C13 - p. 20 | À rejouer sur la candidate |
| UX-063 | P2 | Historique vide sans explication utile | C14 - p. 21 | À rejouer sur la candidate |
| UX-064 | P1 | Automatisation de dépense trop compacte | C14 - p. 21 | À rejouer sur la candidate |
| UX-065 | BON | État désactivé annoncé en texte | C14 - p. 21 | À préserver et confirmer |
| UX-066 | P1 | Absence de comptabilité sans action associée | C15 - p. 22 | À rejouer sur la candidate |
| UX-067 | P2 | Ajouter une société malgré « 1 sur 1 » | C15 - p. 22 | À rejouer sur la candidate |
| UX-068 | P1 | Comptage d’accès contradictoire à l’écran | C15 - p. 22 | À rejouer sur la candidate |
| UX-069 | P2 | Rôle de propriétaire insuffisamment expliqué | C15 - p. 22 | À rejouer sur la candidate |
| UX-070 | P2 | Invitations en attente sans commande visible | C16 - p. 23 | À rejouer sur la candidate |
| UX-071 | P2 | Les alertes sont enfouies dans les réglages | C16 - p. 23 | À rejouer sur la candidate |
| UX-072 | P2 | Le mode automatique est décrit comme une horloge | C16 - p. 23 | À rejouer sur la candidate |
| UX-073 | P1 | Promesse de conservation à documenter | C17 - p. 24 | À rejouer sur la candidate |
| UX-074 | P2 | Bibliothèque ne signifie pas export complet | C17 - p. 24 | À rejouer sur la candidate |
| UX-075 | P2 | Assistance enfouie et sans suivi visible | C17 - p. 24 | À rejouer sur la candidate |
| UX-076 | BON | La version affichée permet de situer les constats | C18 - p. 25 | À préserver et confirmer |
| UX-077 | P2 | Retour utilisateur sans engagement visible | C18 - p. 25 | À rejouer sur la candidate |
| UX-078 | P3 | Identification technique peu actionnable | C18 - p. 25 | À rejouer sur la candidate |
| UX-079 | P2 | Historisation présentée avant la tâche | C19 - p. 26 | À rejouer sur la candidate |
| UX-080 | P2 | Acquisition de carte peu mise en valeur | C19 - p. 26 | À rejouer sur la candidate |
| UX-081 | P2 | Identifiants internes visibles | C19 - p. 26 | À rejouer sur la candidate |
| UX-082 | BON | Choix « non renseigné » prévu | C19 - p. 26 | À préserver et confirmer |
| UX-083 | P2 | « Forme juridique » ne correspond pas au choix proposé | C20 - p. 27 | À rejouer sur la candidate |
| UX-084 | P2 | Le « pack » reste du vocabulaire interne | C20 - p. 27 | À rejouer sur la candidate |
| UX-085 | P2 | Date non localisée | C20 - p. 27 | À rejouer sur la candidate |
| UX-086 | P2 | Clôture au format MM-JJ | C20 - p. 27 | À rejouer sur la candidate |
| UX-087 | P1 | Notifications sans contenu métier | C21 - p. 28 | À rejouer sur la candidate |
| UX-088 | P1 | Non lu et à traiter sont confondus | C21 - p. 28 | À rejouer sur la candidate |
| UX-089 | P2 | Boutons disproportionnés et variables | C21 - p. 28 | À rejouer sur la candidate |
| UX-090 | P2 | « Lu » ressemble à un statut déjà atteint | C21 - p. 28 | À rejouer sur la candidate |
| UX-091 | P2 | Le texte d’accueil parle d’architecture | C22 - p. 29 | À rejouer sur la candidate |
| UX-092 | P1 | Escalade indisponible sans solution de remplacement | C22 - p. 29 | À rejouer sur la candidate |
| UX-093 | P2 | Champ de saisie sans exemples ni contexte de portée | C22 - p. 29 | À rejouer sur la candidate |
| UX-094 | P2 | Limite de responsabilité trop longue en permanence | C22 - p. 29 | À rejouer sur la candidate |
| UX-095 | P1 | Statut courant et historique se contredisent en apparence | C23 - p. 30 | À rejouer sur la candidate |
| UX-096 | P2 | « Rien à régler » évoque aussi un paiement | C23 - p. 30 | À rejouer sur la candidate |
| UX-097 | P2 | Liste d’avis sans affordance d’ouverture claire | C23 - p. 30 | À rejouer sur la candidate |
| UX-098 | P2 | Documents proposés sans mandat actif | C23 - p. 30 | À rejouer sur la candidate |
| UX-099 | P2 | Message d’erreur dupliqué | C24 - p. 31 | À rejouer sur la candidate |
| UX-100 | BON | Solution de repli disponible | C24 - p. 31 | À préserver et confirmer |
| UX-101 | P2 | Consignes caméra encore visibles sans caméra | C24 - p. 31 | À rejouer sur la candidate |
| UX-102 | P2 | Obturateur inactif encore dessiné | C24 - p. 31 | À rejouer sur la candidate |
| UX-103 | P1 | Une fonction accessible annonce ne pas exister | C25 - p. 32 | À rejouer sur la candidate |
| UX-104 | P2 | Promesse de documents et actions avant l’état vide | C25 - p. 32 | À rejouer sur la candidate |
| UX-105 | P2 | Langage de développement dans un écran client | C25 - p. 32 | À rejouer sur la candidate |
| UX-106 | BON | Total, devise et fournisseur se repèrent vite | C26 - p. 33 | À préserver et confirmer |
| UX-107 | P1 | Décomposition du total incomplète | C26 - p. 33 | À rejouer sur la candidate |
| UX-108 | P1 | Le ratio sous « Reste à payer » signifie autre chose | C26 - p. 33 | À rejouer sur la candidate |
| UX-109 | P2 | L’absence de reçu ressemble à une anomalie obligatoire | C26 - p. 33 | À rejouer sur la candidate |
| UX-110 | BON | Lien concret entre champ et preuve | C27 - p. 34 | À préserver et confirmer |
| UX-111 | P2 | Barre d’outils dense et peu hiérarchisée | C27 - p. 34 | À rejouer sur la candidate |
| UX-112 | P2 | Document étroit sur grand écran | C27 - p. 34 | À rejouer sur la candidate |
| UX-113 | P2 | Le retour ne décrit pas la destination réelle | C27 - p. 34 | À rejouer sur la candidate |
| UX-114 | P2 | Code de taxe présenté comme un libellé | C29 - p. 35 | À rejouer sur la candidate |
| UX-115 | P1 | Le détail ne permet pas de réconcilier le total | C29 - p. 35 | À rejouer sur la candidate |
| UX-116 | P2 | Affirmation de complétude trop forte | C29 - p. 35 | À rejouer sur la candidate |
| UX-117 | P1 | Question rassurante malgré un contrôle bloquant | C30 - p. 36 | À rejouer sur la candidate |
| UX-118 | P1 | Confirmation désactivée mais verte | C30 - p. 36 | À rejouer sur la candidate |
| UX-119 | P2 | Correction et suppression mélangées | C30 - p. 36 | À rejouer sur la candidate |
| UX-120 | P2 | Le parcours ne dit pas qui doit agir | C30 - p. 36 | À rejouer sur la candidate |
| UX-121 | P2 | « Tenant » est exposé au grand public | C31 - p. 37 | À rejouer sur la candidate |
| UX-122 | P2 | Le choix de rôle exprime une hypothèse métier | C31 - p. 37 | À rejouer sur la candidate |
| UX-123 | P2 | Juridiction codée | C31 - p. 37 | À rejouer sur la candidate |
| UX-124 | P1 | Mode de validation engageant présenté comme option ordinaire | C31 - p. 37 | À rejouer sur la candidate |
| UX-125 | P2 | La nouvelle question ressemble à un champ | C32 - p. 38 | À rejouer sur la candidate |
| UX-126 | P2 | Retrouver un échange dépend du défilement | C32 - p. 38 | À rejouer sur la candidate |
| UX-127 | VÉRIFIER | Menu de ligne et suppression à éprouver | C32 - p. 38 | À rejouer sur la candidate |
| UX-128 | P2 | Réponse en bloc difficile à parcourir | C33 - p. 39 | À rejouer sur la candidate |
| UX-129 | P2 | Citation juridique intégrée au paragraphe | C33 - p. 39 | À rejouer sur la candidate |
| UX-130 | VÉRIFIER | Ordre question/réponse à contrôler | C33 - p. 39 | À rejouer sur la candidate |
| UX-131 | P2 | Composer et escalade partagent une zone confuse | C33 - p. 39 | À rejouer sur la candidate |
| UX-132 | P2 | Deux compteurs de tiers différents | C34 - p. 40 | À rejouer sur la candidate |
| UX-133 | P1 | Nom de l’entreprise utilisé comme tiers d’une vente | C34 - p. 40 | À rejouer sur la candidate |
| UX-134 | P2 | Libellé de ligne très répétitif | C34 - p. 40 | À rejouer sur la candidate |
| UX-135 | P1 | Synthèse annuelle contradictoire | C35 - p. 41 | À rejouer sur la candidate |
| UX-136 | P2 | Initiales des mois ambiguës | C35 - p. 41 | À rejouer sur la candidate |
| UX-137 | P2 | Matrice très discrète et cibles petites | C35 - p. 41 | À rejouer sur la candidate |
| UX-138 | P1 | Nom OCR incohérent utilisé comme tiers | C35 - p. 41 | À rejouer sur la candidate |
| UX-139 | P2 | Un seul groupe sans aide au classement | C36 - p. 42 | À rejouer sur la candidate |
| UX-140 | P2 | Information utile tronquée | C36 - p. 42 | À rejouer sur la candidate |
| UX-141 | P2 | Impossibilité de correction suggérée par la règle | C36 - p. 42 | À rejouer sur la candidate |
| UX-142 | P2 | Type répété dans la même carte | C37 - p. 43 | À rejouer sur la candidate |
| UX-143 | P2 | « Pas classés » mélange plusieurs raisons | C37 - p. 43 | À rejouer sur la candidate |
| UX-144 | P2 | Montant partiel sans qualification | C37 - p. 43 | À rejouer sur la candidate |
| UX-145 | P2 | Date au format américain | C38 - p. 44 | À rejouer sur la candidate |
| UX-146 | P1 | Complétude ne signifie pas validation métier | C38 - p. 44 | À rejouer sur la candidate |
| UX-147 | P1 | Effet d’enregistrement à rendre concret | C38 - p. 44 | À rejouer sur la candidate |
| UX-148 | P2 | Preuve documentaire et valeur saisie à distinguer | C38 - p. 44 | À rejouer sur la candidate |
