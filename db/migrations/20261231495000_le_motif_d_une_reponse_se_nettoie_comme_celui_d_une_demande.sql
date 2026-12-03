-- Le motif d'une réponse se nettoie comme celui d'une demande (décision du CEO, 2 décembre 2026).
--
-- `app.motif_d_une_reponse` nettoyait avec `btrim` seul : un refus fait uniquement de retours à la
-- ligne ou de tabulations passait pour écrit et s'inscrivait tel quel, alors que le motif d'une
-- DEMANDE (`app.motif_d_une_demande`, 20261231490000) retire aussi tabulations et retours. Une
-- seule règle de nettoyage : le même jeu de blancs, ` \t\r\n`.
--
--   * un REFUS dont le motif, ainsi nettoyé, est vide est refusé (`refus.piece.motif_requis`, le
--     code déjà posé pour un refus sans motif : un refus « sans motif » et un refus « de blancs »
--     sont une seule condition, un seul code, un seul message fr/en/ar) ;
--   * une ACCEPTATION n'a besoin d'aucun motif : des blancs ne s'inscrivent pas, la note reste
--     nulle ;
--   * la longueur maximale reste `app.motif_longueur_max()`, lue en base ; rien en dur ici.
--
-- Seul le nettoyage change. `piece_repondre` n'est pas réécrite : elle appelle déjà la règle
-- APRÈS ses contrôles d'accès et d'étape (branche du propriétaire comme branche du cabinet), si
-- bien que celui qui n'a pas le droit de répondre apprend qu'il ne l'a pas, et rien sur la forme
-- attendue du motif. La transmission d'une demande accordée au cabinet ne change pas non plus : le
-- cabinet ne voit pas le motif du siège (option A du CEO).
--
-- Corps repris tel qu'en base (20261210090000) ; seule la liste des blancs de `btrim` s'y ajoute.
--
-- _Gardé par_ apps/api/src/le-motif-d-une-reponse-fige-l-existant.test.ts.

begin;

create or replace function app.motif_d_une_reponse(p_accorde boolean, p_note text)
returns text
language plpgsql
immutable
set search_path to ''
as $$
declare
  -- Le même jeu de blancs que le motif d'une demande : `btrim` seul n'ôte que les espaces.
  v_note text := nullif(btrim(p_note, E' \t\r\n'), '');
begin
  if not p_accorde and v_note is null then
    raise exception 'refus.piece.motif_requis' using errcode = 'check_violation';
  end if;
  if length(v_note) > app.motif_longueur_max() then
    raise exception 'refus.piece.motif_trop_long' using errcode = 'check_violation';
  end if;
  return v_note;
end
$$;
revoke all on function app.motif_d_une_reponse(boolean, text) from public, anon, authenticated;

commit;
