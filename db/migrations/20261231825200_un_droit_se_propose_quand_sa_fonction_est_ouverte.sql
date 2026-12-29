-- Un droit ne se propose que si la fonction qu'il commande est ouverte à la tour.
--
-- Facturer les honoraires, les encaisser et poser un avoir n'ont d'objet que lorsque la tour a
-- allumé les notes d'honoraires (`plateforme.reglages_fonctions`). Tant qu'elles sont éteintes, la
-- page Rôles et la page Équipe proposaient de déléguer un geste qui n'existe pas, et l'accès de la
-- personne l'annonçait.
--
-- Le référentiel dit de quelle fonction un droit dépend. Une seule lecture en tire les droits du
-- moment (`app.droits_du_moment`) ; l'accès de la personne et le réglage du cabinet la suivent. Le
-- mandat et son forfait ne s'éteignent pas : leur droit ne dépend d'aucune fonction. Les portes ne
-- changent pas : éteintes, elles répondent toujours que la fonction arrive plus tard. Une décision
-- déjà prise par un cabinet est gardée et reparaît quand la fonction s'allume.

begin;

alter table ref.droits add column fonction text;
comment on column ref.droits.fonction is
  'La fonction de la tour (`plateforme.reglages_fonctions`) dont ce droit dépend. Vide : le droit vaut toujours.';

update ref.droits set fonction = 'notes_honoraires'
 where code in ('honoraires.facturer', 'honoraires.encaisser', 'honoraires.avoir');

create function app.droits_du_moment()
returns table (code text, sort_order smallint, reglable boolean)
language sql
stable security definer
set search_path to ''
as $function$
  select d.code, d.sort_order, d.reglable
    from ref.droits d
   where d.fonction is null or plateforme.fonction_ouverte(d.fonction)
$function$;
comment on function app.droits_du_moment() is
  'Les droits qui ont un objet aujourd''hui : ceux dont la fonction est ouverte à la tour, ou qui ne dépendent d''aucune.';
revoke all on function app.droits_du_moment() from public, anon;
grant execute on function app.droits_du_moment() to authenticated;

create or replace function app.droits_dans(p_org uuid)
returns text[]
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(array_agg(d.code order by d.sort_order), '{}')
    from app.droits_du_moment() d
   where app.a_le_droit(p_org, d.code)
$function$;

commit;
