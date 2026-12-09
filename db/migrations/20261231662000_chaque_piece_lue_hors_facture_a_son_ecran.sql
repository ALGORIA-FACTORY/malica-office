-- Chaque pièce lue hors facture a son écran : statuts, extrait RNE, attestation d'affiliation CNSS,
-- contrat, bail, reçu — et la pièce lue sans grille.
--
-- ================================================================== POURQUOI
--
-- Audit des écrans par type de document (9 décembre 2026, vraie application, pièces fictives) : six
-- types sont bien lus en base (`capture.champs_lus`, sous la grille de leur type, depuis
-- `20261231661800`), mais n'avaient ni `ref.grille_vue` ni `ref.grille_ecran`. `capture.vueDeLaLecture`
-- rendait donc `null`, et l'écran de la pièce retombait sur celui de la facture : « TND TTC »,
-- « Base HT », « TVA », « n'a pas pu être lue… ni dans votre TVA », « Indiquer la date », et aucun des
-- champs lus. Une pièce lue sans grille (type non reconnu) y retombait aussi, sans rien dire.
--
-- Règle du dirigeant : un document hors facture se LIT, pour enrichir la base. Pas de TVA, pas de
-- HT ni de TTC, pas d'échéance calculée. Chaque champ montre sa valeur lue et sa citation, ou « je
-- n'ai pas lu ».
--
-- ================================================================== CE QUI CHANGE
--
-- Le mécanisme est celui de `20261231661100` (l'écran d'une pièce suit sa famille), étendu EN
-- DONNÉES. Aucun écran n'est écrit par type.
--
--   1. `ref.grille_ecran.famille` admet `juridique` (statuts, extrait RNE), `contrat` (contrat,
--      bail), `reglement` (reçu) et `non_reconnu` (lue sans grille).
--   2. `ref.grille_ecran.controle` admet `type` : le contrôle montré est la question du type, que
--      la personne tranche (« Je n'ai pas reconnu ce document »). Un tel écran n'a pas de groupe
--      clé : rien n'est affirmé.
--   3. `ref.grille_vue` pour les six grilles, réduite au minimum (règle du dirigeant, 9 décembre
--      2026) : un document de référence montre son type et sa date ; un reçu, sa date et son
--      montant, qui ne paraît que prouvé par le moteur. Aucun champ de TVA, de HT ni de TTC. Le
--      reste est lu en base pour l'IA et se voit dans l'aperçu de la pièce, jamais comme valeur.
--   4. `ref.grille_ecran` pour les six grilles, et pour la grille réservée `sans_grille` : la
--      pièce que ni un titre ni une déclaration n'a désignée (`20261231661810`). Ses onglets sont la
--      pièce et son suivi ; son contrôle est la question du type. Les autres ont aussi pour onglets
--      la pièce (son aperçu, en premier) et son suivi : rien d'autre à lire.
--   5. `ref.grille_parties` : le nom du client sur la facture (`nom_client`). Sur une facture de
--      VENTE, l'écran nomme le client, pas la société elle-même (`capture.dossier`). La liste des
--      pièces typées (`titulaire-des-pieces.ts`) ne lit pas la grille facture : rien n'y change.
--
-- Défauts livrés par Malica (R10), à valider : le cabinet les ajuste sans déploiement. Additif :
-- aucune ligne existante n'est modifiée ni retirée. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- 1 et 2. Les familles, le contrôle `type`, et un groupe clé facultatif pour lui seul.
alter table ref.grille_ecran drop constraint if exists grille_ecran_famille_check;
alter table ref.grille_ecran add constraint grille_ecran_famille_check
  check (famille in ('fiscal', 'social', 'gouvernance', 'banque', 'juridique', 'contrat',
                     'reglement', 'non_reconnu'));

alter table ref.grille_ecran drop constraint if exists grille_ecran_controle_check;
alter table ref.grille_ecran add constraint grille_ecran_controle_check
  check (controle in ('matricule', 'fermeture', 'moteur', 'type'));

alter table ref.grille_ecran alter column groupe_cle drop not null;
alter table ref.grille_ecran drop constraint if exists grille_ecran_groupe_cle_selon_controle;
alter table ref.grille_ecran add constraint grille_ecran_groupe_cle_selon_controle
  check ((groupe_cle is null) = (controle = 'type'));

comment on column ref.grille_ecran.groupe_cle is
  'Le groupe du résumé (`ref.grille_vue.groupe`) qui fait l''information clé. Nul pour le seul '
  'contrôle `type` : la pièce n''est pas reconnue, rien n''est affirmé.';

-- 3. La vue de la lecture des six grilles.
insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   masque, fondement, statut, valid_from)
select p.id, v.grille, 'resume', v.groupe, v.role, v.champ, null, v.ordre, v.masque,
       'Le champ de la grille qui porte ce rôle sur l''écran de la pièce, en lecture seule '
       '(audit des écrans par type de document, 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Documents de référence (statuts, RNE, attestation CNSS, contrat, bail) : l'écran dit le type
   -- et la date, rien d'autre (règle du dirigeant, 9 décembre 2026). Le reste de la pièce — noms,
   -- capital, prix, loyer, clauses — reste lu en base pour l'IA, et se voit dans l'aperçu de la
   -- pièce ; il n'est jamais affiché comme valeur.
   ('statuts', 'date', 'acte_du', 'date_acte', 1, null::smallint),
   ('extrait_rne', 'date', 'delivree_le', 'date_delivrance', 1, null),
   ('certificat_affiliation_cnss', 'date', 'delivree_le', 'date_cachet', 1, null),
   ('contrat_commercial', 'date', 'signe_le', 'date_signature', 1, null),
   ('bail_commercial', 'date', 'signe_le', 'date_signature', 1, null),
   -- Reçu ou quittance (de l'argent bouge) : la date, puis le montant reçu, affiché seulement
   -- prouvé par le moteur (P01a), sinon « À vérifier sur la pièce ». Pas de TVA hors facture.
   ('recu_quittance', 'sous_titre', 'paye_le', 'date_paiement', 1, null),
   ('recu_quittance', 'montant', 'montant_recu', 'montant_recu', 2, null)
 ) as v(grille, groupe, role, champ, ordre, masque)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g where g.pack_version_id = p.id and g.code = v.grille)
on conflict (pack_version_id, grille_code, section, role, valid_from) do nothing;

-- 4. L'écran de chaque grille, et celui de la pièce lue sans grille.
insert into ref.grille_ecran
  (pack_version_id, grille_code, famille, groupe_cle, controle, onglets, echeance_posee,
   fondement, statut, valid_from)
select p.id, v.grille, v.famille, v.cle, v.controle, v.onglets, false,
       'Lecture seule, sans TVA ni échéance (règle du dirigeant ; audit des écrans par type de '
       'document, 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('statuts', 'juridique', 'date', 'moteur', array['piece', 'suivi']),
   ('extrait_rne', 'juridique', 'date', 'moteur', array['piece', 'suivi']),
   ('certificat_affiliation_cnss', 'social', 'date', 'moteur', array['piece', 'suivi']),
   ('contrat_commercial', 'contrat', 'date', 'moteur', array['piece', 'suivi']),
   ('bail_commercial', 'contrat', 'date', 'moteur', array['piece', 'suivi']),
   ('recu_quittance', 'reglement', 'montant', 'moteur', array['piece', 'suivi']),
   ('sans_grille', 'non_reconnu', null, 'type', array['piece', 'suivi'])
 ) as v(grille, famille, cle, controle, onglets)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, valid_from) do nothing;

-- 5. Le nom du client sur la facture : l'écran d'une vente le nomme.
insert into ref.grille_parties
  (pack_version_id, grille_code, champ_code, nature, fondement, statut, valid_from)
select p.id, 'facture', 'nom_client', 'nom',
       'Le champ qui nomme le client de la facture : sur une vente, l''écran le nomme '
       '(audit du 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                where g.pack_version_id = p.id and g.code = 'facture' and c.code = 'nom_client')
on conflict (pack_version_id, grille_code, champ_code, valid_from) do nothing;

do $$
declare
  v_manque text;
begin
  -- Chaque rôle de la vue nomme un champ de sa grille (aucune ligne silencieusement perdue).
  select v.grille_code || '.' || v.champ_code into v_manque
    from ref.grille_vue v
   where not exists (select 1 from ref.grilles g join ref.grille_champs c on c.grille_id = g.id
                      where g.pack_version_id = v.pack_version_id and g.code = v.grille_code
                        and c.code = v.champ_code)
   limit 1;
  if v_manque is not null then
    raise exception 'vue de la lecture : le champ % n''est pas dans sa grille', v_manque;
  end if;
  -- Le groupe clé de chaque écran existe dans la vue de sa grille.
  select e.grille_code into v_manque
    from ref.grille_ecran e
   where e.groupe_cle is not null
     and not exists (select 1 from ref.grille_vue v
                      where v.pack_version_id = e.pack_version_id
                        and v.grille_code = e.grille_code and v.groupe = e.groupe_cle)
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : le groupe clé de % n''est pas dans sa vue', v_manque;
  end if;
  -- Un onglet est un onglet connu, ou un groupe du résumé de la grille.
  select e.grille_code || '.' || o into v_manque
    from ref.grille_ecran e cross join unnest(e.onglets) o
   where o not in ('lecture', 'rangees', 'piece', 'suivi')
     and not exists (select 1 from ref.grille_vue v
                      where v.pack_version_id = e.pack_version_id
                        and v.grille_code = e.grille_code and v.groupe = o)
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : l''onglet % n''est ni connu ni un groupe de la vue', v_manque;
  end if;
end $$;

commit;
