-- Une pièce cochée que le calcul ne porte pas se nomme.
--
-- La déclaration comptait les pièces hors du calcul sans dire lesquelles, et une pièce cochée qui
-- n'arrivait pas au calcul n'était ni comptée ni signalée. Une pièce cochée au mois d'un dépôt,
-- mais absente de sa liste, n'était plus proposée nulle part : elle revient à cocher.
--
-- Aucune donnée touchée.

begin;

-- Repris de 20261231760000 : une pièce prise dans un mois déposé sans elle revient dans la liste.
create or replace function app.tva_a_cocher(p_tenant uuid, p_mois text)
returns table (piece_id uuid, libelle text, jour date, montant numeric)
language sql
stable
security definer
set search_path = ''
as $$
  select e.piece_id, e.libelle, e.date_ecriture,
         (select sum(l.debit) from socle.ecriture_lignes l where l.ecriture_id = e.id)
    from socle.ecritures e
    left join lateral (select c.mois, c.created_at, true as existe from schedule.tva_choix c
                        where c.piece_id = e.piece_id order by c.rang desc limit 1) c on true
   where e.tenant_id = p_tenant
     and (p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs()))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
     and e.date_ecriture < to_date(p_mois || '-01', 'YYYY-MM-DD') + interval '1 month'
     and exists (select 1 from app.tva_piece(e.piece_id))
     and exists (select 1 from socle.ecriture_lignes l
                  where l.ecriture_id = e.id and l.tax_code is not null)
     and case when c.existe
              then c.mois is null
                   or c.mois < to_char(e.date_ecriture, 'YYYY-MM')
                   or (app.tva_piece_figee(e.piece_id) is null
                       and exists (select 1 from schedule.declarations_tva d
                                     join schedule.echeances h on h.id = d.echeance_id
                                     join collab.depots_recus r on r.depot_id = d.depot_id
                                    where d.tenant_id = p_tenant and h.period = c.mois
                                      and r.recu_le >= c.created_at))
              else e.booked_at >= app.tva_a_prendre_des(p_tenant) end
   order by e.date_ecriture, e.piece_id
$$;

-- Les pièces hors du calcul d'un mois : celles que le calcul refuse, et celles que la comptabilité a
-- prises dans ce mois sans qu'il les porte. Chacune une fois, avec de quoi l'ouvrir.
create or replace function app.tva_hors_du_calcul(
  p_tenant uuid, p_mois text, p_comptees uuid[], p_refusees uuid[])
returns table (piece_id uuid, libelle text, jour date, montant numeric)
language sql
stable
security definer
set search_path = ''
as $$
  with prises as (
    select distinct on (c.piece_id) c.piece_id, c.mois
      from schedule.tva_choix c
     where c.tenant_id = p_tenant
     order by c.piece_id, c.rang desc
  ), dehors as (
    select x.id from unnest(p_refusees) x(id)
    union
    select c.piece_id
      from prises c
     where c.mois = p_mois and c.piece_id <> all (p_comptees)
       -- Remplacée par une autre photo, archivée ou retirée de la TVA : elle n'y est plus attendue.
       and app.version_courante(c.piece_id) = c.piece_id
       and exists (select 1 from capture.pieces p where p.id = c.piece_id and p.archivee_le is null)
       and coalesce(app.tva_piece_figee(c.piece_id), p_mois) = p_mois
       and not exists (select 1 from app.tva_a_cocher(p_tenant, p_mois) k
                        where k.piece_id = c.piece_id)
  )
  select d.id,
         coalesce(nullif(btrim(e.libelle), ''), app.numero_de_la_piece(d.id), t.libelle),
         v.jour,
         (select sum(l.debit) from socle.ecriture_lignes l where l.ecriture_id = e.id)
    from dehors d
    join capture.pieces p on p.id = d.id and p.tenant_id = p_tenant
    join ref.document_types t on t.code = p.document_kind
    cross join lateral app.tva_piece(d.id) v
    left join lateral (select w.id, w.libelle from socle.ecritures w
                        where w.piece_id = d.id and w.nature = 'piece' and app.ecriture_vivante(w.id)
                        order by w.created_at desc limit 1) e on true
   where p_tenant in (select app.member_orgs()) or p_tenant in (select app.engaged_orgs())
   order by v.jour, d.id
$$;
comment on function app.tva_hors_du_calcul(uuid, text, uuid[], uuid[]) is
  'Les pièces hors du calcul de la TVA d''un mois : refusées par lui, ou prises sans qu''il les '
  'porte. Montant nul : aucune écriture vivante.';
revoke all on function app.tva_hors_du_calcul(uuid, text, uuid[], uuid[]) from public, anon;
grant execute on function app.tva_hors_du_calcul(uuid, text, uuid[], uuid[]) to authenticated;

commit;
