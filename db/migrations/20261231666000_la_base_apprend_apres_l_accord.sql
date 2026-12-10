-- The reading learns from a piece only once the accounting firm has validated it.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (9 décembre 2026, rappelée le 10) : « C'est juste » valide la case tout
-- de suite, mais la base n'apprend qu'APRÈS l'accord du comptable. L'écran du cabinet le dit déjà
-- (« Valider vaut accord sur ces lectures », `cab.lecture.validerVautAccord`) ; rien ne le faisait.
--
-- Ce que « la base apprend » veut dire ici existait déjà, sans branchement : la fabrique de
-- lecteurs (`fabrique.exemples`, 20 octobre 2026). Un exemple dit OÙ chaque champ est imprimé
-- (page, ordinal), jamais sa valeur (R2) ; au seuil de `fabrique.bornes_de_generation`, la
-- fabrique propose un lecteur pour ce format, qui naît candidat et ne lit qu'après évaluation.
-- Aucune pièce de production n'y entrait : seules les épreuves qualifiaient des exemples.
--
-- ================================================================== CE QUI EST POSÉ
--
-- `fabrique.exemple_de_l_accord(piece, signature, provenance, attendu, note)` : la seule porte
-- par laquelle une validation du cabinet devient un exemple. Elle refuse :
--   * toute pièce sans écriture VIVANTE prise en charge (`app.suivi_de_la_piece(...).prise`) :
--     rien n'est appris avant l'accord, et une écriture contre-passée n'est plus un accord ;
--   * tout appelant qui ne voit pas la pièce, ou qui ne tient pas le dossier
--     (`app.prepare_le_dossier`, la règle de la validation) : la PME ne s'apprend rien ;
--   * une provenance autre que `validation_humaine` ou `correction_humaine` ;
--   * un `attendu` qui ne porte pas une section `champs` non vide.
-- Elle écrit `designation_champ` / `apprentissage` : un exemple qui nourrit une recette.
--
-- L'exemple garde l'écriture qui vaut accord (`ecriture_d_accord_id`). Une pièce ne donne qu'UN
-- exemple d'accord : l'index unique partiel le tient, et la porte rend `null` au second appel
-- (une validation rejouée, une écriture revalidée après contre-passation). Les exemples qu'un
-- expert qualifie à la main (`fabrique.exemple_qualifier`) n'y sont pas soumis.
--
-- Le calcul des désignations est dans `apps/api/src/fabrique/apprendre-de-l-accord.ts` : il ne
-- lit que le plan de jetons, les citations, les précisions et le dernier jugement. Aucun modèle
-- n'est appelé, et la valeur attendue n'est jamais transmise à une IA.
--
-- Épreuve de garde : apps/api/src/la-base-apprend-apres-l-accord.test.ts.
--
-- REJEU (R11) : `create ... if not exists`, `create or replace`.

-- L'écriture validée qui vaut accord : la trace de QUI a permis d'apprendre, et la clé qui
-- distingue un exemple d'accord de ceux qu'un expert qualifie à la main (ceux-là peuvent être
-- plusieurs par pièce, `fabrique/cycle.test.ts`).
alter table fabrique.exemples
  add column if not exists ecriture_d_accord_id uuid references socle.ecritures(id);

comment on column fabrique.exemples.ecriture_d_accord_id is
  'L''écriture validée par le cabinet qui a fait de la pièce un exemple (null : qualifié à la main).';

create unique index if not exists fabrique_exemples_un_par_accord
  on fabrique.exemples (piece_id)
  where ecriture_d_accord_id is not null;

comment on index fabrique.fabrique_exemples_un_par_accord is
  'Une pièce validée par le cabinet ne devient qu''un seul exemple d''apprentissage.';

create or replace function fabrique.exemple_de_l_accord(
  p_piece uuid, p_signature_cle text, p_provenance fabrique.provenance_t, p_attendu jsonb,
  p_note text
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant   uuid;
  v_ecriture uuid;
  v_id       uuid;
begin
  select p.tenant_id into v_tenant from public.pieces_v p where p.id = p_piece;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Seul celui qui tient le dossier donne son accord, donc apprend (comme la validation).
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.supervision.reservee'
      using errcode = '42501', hint = 'supervision.role';
  end if;
  -- Rien n'est appris avant l'accord : une écriture vivante, prise en charge par le cabinet.
  select e.id into v_ecriture
    from public.ecritures_v e
   where e.piece_id in (select app.versions_de_la_piece(p_piece))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
   limit 1;
  if v_ecriture is null or (select s.prise from app.suivi_de_la_piece(p_piece) s) is null then
    raise exception 'refus.apprentissage.sans_accord' using errcode = '42501';
  end if;
  if p_provenance not in ('validation_humaine', 'correction_humaine') then
    raise exception 'refus.apprentissage.provenance' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_signature_cle, ''))) = 0
     or jsonb_typeof(p_attendu -> 'champs') is distinct from 'object'
     or p_attendu -> 'champs' = '{}'::jsonb then
    raise exception 'refus.apprentissage.saisie' using errcode = '22023';
  end if;
  insert into fabrique.exemples (tenant_id, piece_id, signature_cle, provenance, qualification,
                                 usage, attendu, note, ecriture_d_accord_id)
  values (v_tenant, p_piece, p_signature_cle, p_provenance, 'designation_champ', 'apprentissage',
          p_attendu, p_note, v_ecriture)
  on conflict (piece_id) where ecriture_d_accord_id is not null
  do nothing
  returning id into v_id;
  return v_id;
end
$$;

comment on function fabrique.exemple_de_l_accord(uuid, text, fabrique.provenance_t, jsonb, text) is
  'Une pièce validée par le cabinet devient un exemple de son format : des désignations, jamais '
  'des valeurs. Refuse sans écriture vivante prise en charge. Un seul par pièce (null sinon).';

revoke all on function fabrique.exemple_de_l_accord(uuid, text, fabrique.provenance_t, jsonb, text)
  from public, anon;
grant execute on function fabrique.exemple_de_l_accord(uuid, text, fabrique.provenance_t, jsonb, text)
  to authenticated;

-- Une porte qui écrit appartient au portier (R6) : elle s'exécute sous les politiques de son
-- appelant, et le portier ne porte que le droit qu'elle exerce (insérer un exemple).
alter function fabrique.exemple_de_l_accord(uuid, text, fabrique.provenance_t, jsonb, text)
  owner to portier;
