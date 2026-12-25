-- ======================================================================
--  Une recette en observation se compare, elle ne désigne pas (25 décembre 2026).
--
--  Revue du moteur, EC-06 : `observation` comptait parmi les états qui
--  DÉSIGNENT, alors que le cycle dit « elle s'exécute, on compare, on ne la
--  croit pas ». Aucune comparaison n'existait. Désormais seule une version
--  `active` désigne ; en observation, la recette s'exécute dans l'ombre, après
--  la lecture normale, et l'écart s'inscrit ici, champ par champ.
--
--  `comparaison` nulle : la recette a désigné (ou s'est abstenue) pour de bon.
--  Non nulle : une exécution d'ombre. Chaque champ y porte `accord`, `ecart`,
--  `recette_muette` ou `lecture_muette` ; jamais une valeur (R2). Vide quand la
--  recette s'est abstenue ou a échoué.
--
--  Lue par `piecesLuesParRecette` (une pièce comparée n'est pas lue par la
--  recette), `surveiller` (le désaccord) et `evaluerUneVersion` (les pièces
--  observées que le cabinet a validées mesurent la version).
-- ======================================================================

begin;

alter table fabrique.executions
  add column comparaison jsonb
  constraint executions_comparaison_objet
  check (comparaison is null or jsonb_typeof(comparaison) = 'object');

comment on column fabrique.executions.comparaison is
  'Non nulle : exécution d''ombre (recette en observation). Par champ : accord, ecart, '
  'recette_muette, lecture_muette ; jamais une valeur.';

-- Un argument de plus : la porte à sept arguments se remplace, elle ne se double pas. Il a un
-- défaut nul, donc un appel à sept arguments garde son sens (une désignation pour de bon).
drop function fabrique.execution_inscrire(uuid, uuid, uuid, fabrique.issue_t, text, smallint, integer);

create function fabrique.execution_inscrire(
  p_tenant uuid, p_version uuid, p_piece uuid, p_issue fabrique.issue_t, p_motif text,
  p_champs_designes smallint, p_duree_ms integer, p_comparaison jsonb default null
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.pieces_v p where p.id = p_piece and p.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  insert into fabrique.executions (tenant_id, recette_version_id, piece_id, issue, motif,
                                   champs_designes, duree_ms, comparaison)
  values (p_tenant, p_version, p_piece, p_issue, p_motif, p_champs_designes, p_duree_ms,
          p_comparaison);
end
$$;

alter function fabrique.execution_inscrire(
  uuid, uuid, uuid, fabrique.issue_t, text, smallint, integer, jsonb) owner to portier;
revoke all on function fabrique.execution_inscrire(
  uuid, uuid, uuid, fabrique.issue_t, text, smallint, integer, jsonb) from public, anon;
grant execute on function fabrique.execution_inscrire(
  uuid, uuid, uuid, fabrique.issue_t, text, smallint, integer, jsonb) to authenticated;

commit;
