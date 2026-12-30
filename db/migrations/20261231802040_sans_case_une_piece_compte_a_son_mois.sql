-- Dans une société sans case, une pièce inscrite compte au mois de son écriture.
--
-- La case « Prendre dans la déclaration » n'existe que pour une société dont une déclaration de TVA
-- est au calendrier. Ailleurs, personne ne peut cocher : le calcul du mois ne portait alors aucune
-- pièce, et le procès-verbal, qui lit désormais ce calcul, n'aurait plus dit la TVA.
--
-- Repris de 20261231760000. Aucune donnée touchée.

begin;

create or replace function app.tva_inscrite_avant_la_case(p_piece uuid, p_tenant uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from socle.ecritures e
                  where e.piece_id = p_piece and e.nature = 'piece' and app.ecriture_vivante(e.id)
                    and coalesce(e.booked_at < app.tva_a_prendre_des(p_tenant), true))
$$;
comment on function app.tva_inscrite_avant_la_case(uuid, uuid) is
  'La pièce compte sans avoir été cochée : inscrite avant que la case existe, ou dans une société '
  'qui n''en a pas.';

commit;
