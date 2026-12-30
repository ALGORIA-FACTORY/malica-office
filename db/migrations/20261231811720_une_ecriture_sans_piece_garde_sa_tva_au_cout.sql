-- Une commission prise sur le compte s'inscrit sans pièce. Le motif de sa TVA au coût se relit comme
-- celui d'une facture : le droit est alors celui des écritures sans pièce
-- (`app.tva_des_ecritures_sans_piece`), la pièce n'étant pas là pour le dire.
create or replace function app.tva_au_cout_des_ecritures(p_ecritures uuid[])
returns table (ecriture_id uuid, ordinal smallint, motif text, taxe boolean, code_lu text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  return query
  -- Le fait d'abord, le droit de le lire ensuite : presque aucune écriture n'en porte, et le droit
  -- coûte à chaque pièce.
  with faits as materialized (
    select e.id, e.tenant_id, e.piece_id, f.payload
      from socle.ecritures e
      cross join lateral (
        select a.payload from audit.event_log a
         where a.object_table = 'ecritures' and a.object_id = e.id
           and a.action = 'ecriture.tva_non_deductible'
         order by a.at desc limit 1) f
     where e.id = any (p_ecritures)
  ),
  lisibles as materialized (
    select f.id, f.payload from faits f
     where case when f.piece_id is not null then app.piece_lisible(f.piece_id)
                else f.tenant_id in (select app.orgs_avec_droit('societe.tout_voir'))
                  or f.tenant_id in (select app.engaged_orgs()) end
  )
  select f.id, (x ->> 'ordinal')::smallint, x ->> 'motif', (x ->> 'taxe')::boolean,
         x ->> 'code_lu'
    from lisibles f
    cross join lateral jsonb_array_elements(f.payload -> 'lignes') x;
end
$$;
comment on function app.tva_au_cout_des_ecritures(uuid[]) is
  'La TVA qu''une écriture laisse au coût, ligne par ligne, telle qu''elle l''a consignée.';
revoke all on function app.tva_au_cout_des_ecritures(uuid[]) from public, anon;
grant execute on function app.tva_au_cout_des_ecritures(uuid[]) to authenticated;
