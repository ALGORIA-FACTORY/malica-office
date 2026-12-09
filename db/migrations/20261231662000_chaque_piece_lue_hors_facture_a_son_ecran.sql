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
--   3. `ref.grille_vue` réduite au minimum (décision du dirigeant, 9 décembre 2026) : un document
--      de référence (statuts, extrait RNE, attestation CNSS, contrat, bail) n'affiche AUCUN champ,
--      pas même sa date — l'écran dit son type, et l'aperçu de la pièce montre le reste. Un reçu
--      n'affiche que le montant reçu, qui ne paraît que prouvé par le moteur (sinon « À vérifier
--      sur la pièce »). Aucun champ de TVA, de HT ni de TTC. Tout reste lu en base pour l'IA.
--   4. `ref.grille_ecran` pour les six grilles, et pour la grille réservée `sans_grille` : la
--      pièce que ni un titre ni une déclaration n'a désignée (`20261231661810`). Ses onglets sont la
--      pièce et son suivi ; son contrôle est la question du type. Les autres ont aussi pour onglets
--      la pièce (son aperçu, en premier) et son suivi : rien d'autre à lire. Un document de
--      référence n'a pas de groupe clé : son écran n'affirme rien, comme celui de la pièce non
--      reconnue. Seuls les contrôles qui comparent une valeur (`matricule`, `fermeture`) exigent
--      un groupe clé.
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
-- `type` n'affirme rien : jamais de groupe clé. `matricule` et `fermeture` comparent une valeur
-- lue : toujours un groupe clé. `moteur` en a un s'il a quelque chose à montrer.
alter table ref.grille_ecran add constraint grille_ecran_groupe_cle_selon_controle
  check (case controle
           when 'type' then groupe_cle is null
           when 'moteur' then true
           else groupe_cle is not null
         end);

comment on column ref.grille_ecran.groupe_cle is
  'Le groupe du résumé (`ref.grille_vue.groupe`) qui fait l''information clé. Nul quand l''écran '
  'n''affirme aucune valeur : la pièce non reconnue (contrôle `type`), ou un document de référence '
  '(contrôle `moteur`) qui ne montre que son type et son aperçu.';

-- 3. La vue de la lecture : le reçu seul. Les documents de référence n'ont aucune ligne.
insert into ref.grille_vue
  (pack_version_id, grille_code, section, groupe, role, champ_code, sens_champ_code, ordre,
   masque, fondement, statut, valid_from)
select p.id, v.grille, 'resume', v.groupe, v.role, v.champ, null, v.ordre, v.masque,
       'Le champ de la grille qui porte ce rôle sur l''écran de la pièce, en lecture seule '
       '(audit des écrans par type de document, 9 décembre 2026).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Reçu ou quittance (de l'argent bouge) : le montant reçu seul, affiché seulement prouvé par le
   -- moteur (P01a), sinon « À vérifier sur la pièce ». Ni date, ni TVA hors facture. Les documents
   -- de référence (statuts, RNE, attestation CNSS, contrat, bail) n'ont aucune ligne : noms,
   -- dates, capital, prix, loyer, clauses restent lus en base pour l'IA, et se voient dans
   -- l'aperçu de la pièce ; aucun n'est affiché comme valeur.
   ('recu_quittance', 'montant', 'montant_recu', 'montant_recu', 1, null::smallint)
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
   ('statuts', 'juridique', null, 'moteur', array['piece', 'suivi']),
   ('extrait_rne', 'juridique', null, 'moteur', array['piece', 'suivi']),
   ('certificat_affiliation_cnss', 'social', null, 'moteur', array['piece', 'suivi']),
   ('contrat_commercial', 'contrat', null, 'moteur', array['piece', 'suivi']),
   ('bail_commercial', 'contrat', null, 'moteur', array['piece', 'suivi']),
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
  -- Un écran sans groupe clé n'affirme rien : aucune ligne de vue à montrer, et rien d'autre à
  -- lire que la pièce et son suivi (pas d'onglet de lecture qui resterait vide).
  select e.grille_code into v_manque
    from ref.grille_ecran e
   where e.groupe_cle is null
     and (exists (select 1 from ref.grille_vue v
                   where v.pack_version_id = e.pack_version_id and v.grille_code = e.grille_code)
          or exists (select 1 from unnest(e.onglets) o where o not in ('piece', 'suivi')))
   limit 1;
  if v_manque is not null then
    raise exception 'écran de famille : % n''a pas de groupe clé mais montre des valeurs', v_manque;
  end if;
end $$;

commit;
