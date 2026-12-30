-- Les pièces non contrôlées d'une liste se lisent d'un trait (29 décembre 2026).
--
-- La liste des pièces d'une société dit celles que le contrôle automatique n'a pas vues. Posée pièce
-- par pièce (`app.piece_non_controlee`), la question relit la version, la lecture et les droits de
-- CHAQUE pièce : 45 pages chacune, sur dix mille. Presque aucune n'est concernée.
--
-- Ici on part des seules lectures qui portent le drapeau, par un index partiel, puis la même règle
-- (`app.lecture_a_controler`) et le même droit (`app.piece_lisible`) répondent pour celles-là.
--
-- REJEU (R11) : aucune horloge, rien ne s'écrit dans `ref`.

begin;

create index if not exists extractions_sans_controle_idx
  on capture.extractions (tenant_id, piece_id)
  where flags @> '[{"code": "moteur.non_execute"}]'::jsonb;

/* Les pièces de ces sociétés que la personne lit et dont la dernière lecture attend un contrôle. */
create or replace function app.pieces_non_controlees(p_tenants uuid[])
returns setof uuid
language sql
stable security definer
set search_path to ''
as $$
  select d.piece_id
    from (select distinct x.piece_id
            from capture.extractions x
           where x.tenant_id = any(p_tenants)
             and x.flags @> '[{"code": "moteur.non_execute"}]'::jsonb) d
   where app.piece_lisible(d.piece_id)
     and app.lecture_a_controler(d.piece_id)
$$;
revoke all on function app.pieces_non_controlees(uuid[]) from public;
grant execute on function app.pieces_non_controlees(uuid[]) to authenticated, portier;

commit;
