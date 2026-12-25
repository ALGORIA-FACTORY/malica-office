-- Un registre de commerce lu sans aucune lettre se vérifie, il ne s'affirme pas.
--
-- ==================================================================== POURQUOI
--
-- Un numéro de registre porte une lettre : « B… » pour l'ancien registre de commerce, sept
-- chiffres et une lettre pour l'identifiant unique. Le lecteur optique prend parfois cette
-- lettre pour un chiffre (« 8 » pour « B »), avec une confiance que rien ne contredit : le numéro
-- faux se rendait comme lu.
--
-- ===================================================================== CE QUI EST POSÉ
--
--   `ref.grille_champs.forme_attendue` : une expression que la valeur doit contenir pour être
--   affirmée ; sinon le champ garde ce qui est lu, « à vérifier ». Rien n'est corrigé. Lue par le
--   moteur (`packages/sudoku/src/entete.rs`, `nommes`). NULL : aucune exigence. Valeur de
--   pratique, à valider : le texte qui fixe la forme du numéro n'a pas été relu.

begin;

alter table ref.grille_champs add column if not exists forme_attendue text;

comment on column ref.grille_champs.forme_attendue is
  'Expression que la valeur lue doit contenir pour être affirmée ; sinon le champ est à vérifier. '
  'NULL : aucune exigence.';

update ref.grille_champs
   set forme_attendue = '[A-Za-z]'
 where code = 'registre_commerce_emetteur'
   and forme_attendue is distinct from '[A-Za-z]';

-- Ajoutée À LA FIN : `create or replace view` refuse tout autre changement.
create or replace view public.ref_grille_champs_v with (security_invoker = true) as
  select id, grille_id, parcelle, code, libelle, type, obligatoire, condition, reperes_fr,
         reperes_ar, format_code, groupe, fondement, source_fondement, statut, concept_id, role,
         repetee, marque, forme_attendue
    from ref.grille_champs;

commit;
