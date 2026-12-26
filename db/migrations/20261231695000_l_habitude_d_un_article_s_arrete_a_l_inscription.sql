-- L'habitude d'un article s'arrête à l'inscription de la vente (26 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Le mois de TVA d'une vente suit désormais la nature que la comptabilité a choisie, ou l'habitude
-- de l'article (`apps/api/src/scan/mois-de-tva.ts`). L'habitude se lisait au jour de la question :
-- une nature retenue en décembre aurait déplacé la TVA d'une vente inscrite en janvier. Une vente
-- inscrite garde l'habitude connue quand son écriture a été passée ; une vente encore à inscrire
-- prend la dernière.
--
-- Aucune écriture, aucun choix n'est modifié.

begin;

-- L'instant où l'écriture vivante de la pièce a été inscrite ; nul sans écriture. La société dont un
-- cabinet tient les livres ne lit pas les écritures : elle lit cet instant, pour une pièce lisible.
create function app.piece_inscrite_le(p_piece uuid)
returns timestamptz
language sql stable security definer set search_path = ''
as $$
  select max(e.booked_at)
    from socle.ecritures e
   where e.piece_id = any (array(select app.versions_de_la_piece(p_piece)))
     and e.nature = 'piece'
     and app.ecriture_vivante(e.id)
     and app.piece_lisible(p_piece)
$$;

revoke all on function app.piece_inscrite_le(uuid) from public, anon;
grant execute on function app.piece_inscrite_le(uuid) to authenticated;

create or replace function public.natures_de_la_vente(p_pieces uuid[])
returns table (piece_id uuid, designation text, choisie text, pour_l_article boolean, habitude text)
language sql stable set search_path = ''
as $$
  with articles as (
    select a.piece_id, min(a.ordinal) as ordinal, min(btrim(a.designation)) as designation,
           app.designation_comparable(a.designation) as article
      from capture.piece_articles a
     where a.piece_id = any (p_pieces)
     group by a.piece_id, app.designation_comparable(a.designation)
    union all
    select p.id, 0, null, null
      from capture.pieces p
     where p.id = any (p_pieces)
       and not exists (select 1 from capture.piece_articles a where a.piece_id = p.id)),
  pieces as materialized (
    select p.id, p.tenant_id, coalesce(app.piece_inscrite_le(p.id), 'infinity') as jusqu_au
      from capture.pieces p
     where p.id = any (p_pieces))
  select l.piece_id, l.designation, c.nature, coalesce(c.pour_l_article, false), h.nature
    from articles l
    join pieces p on p.id = l.piece_id
    left join lateral (
      select x.nature, x.pour_l_article from capture.natures_de_vente_choisies x
       where x.piece_id = l.piece_id and (x.designation is null or x.designation = l.article)
       order by x.decided_at desc limit 1) c on true
    left join lateral (
      select x.nature from capture.natures_de_vente_choisies x
       where x.tenant_id = p.tenant_id and x.piece_id <> l.piece_id
         and x.pour_l_article and x.designation = l.article
         and x.decided_at <= p.jusqu_au
         -- Décochée ensuite sur la même vente, elle n'est plus retenue.
         and not exists (select 1 from capture.natures_de_vente_choisies y
                          where y.piece_id = x.piece_id and y.designation = x.designation
                            and y.decided_at > x.decided_at and y.decided_at <= p.jusqu_au)
       order by x.decided_at desc limit 1) h on true
   order by l.piece_id, l.ordinal
$$;

commit;
