-- Une proposition de mandat s'adresse au dirigeant.
--
-- Le dirigeant est le seul membre de la société qui accepte ou refuse un mandat
-- (`public.mandat_repondre`). La carte, l'alerte et l'état du mandat ne sollicitent que lui. Les
-- autres membres apprennent la réponse, et lisent le mandat une fois accepté. La comptabilité en
-- place garde l'avis qu'elle reçoit déjà.
--
-- L'avis se choisit à l'émission (`notif.emettre`) ; la cloche (`notif.centre`) applique la même
-- règle à la lecture, pour les avis déjà émis et pour qui change de rôle.

begin;

create function notif.attend_le_dirigeant(p_code text)
returns boolean
language sql
immutable
set search_path to ''
as $function$
  select p_code = 'mandat.propose'
$function$;

comment on function notif.attend_le_dirigeant(text) is
  'Dans la société, cet avis demande un geste réservé au dirigeant : les autres membres ne le reçoivent pas.';

revoke all on function notif.attend_le_dirigeant(text) from public, anon;
grant execute on function notif.attend_le_dirigeant(text) to authenticated;

do $mandat$
declare
  v_porte text;
  v_avant text;
  v_apres text;
  v_corps text;
begin
  for v_porte, v_avant, v_apres in values
    ('public.mandats_proposes_lire(uuid)',
     $a$       where e.pme_org_id = p_pme and e.status = 'propose'), '[]'::jsonb)$a$,
     $b$       where e.pme_org_id = p_pme and e.status = 'propose'
         and app.has_org_role(p_pme, array['dirigeant'])), '[]'::jsonb)$b$),
    ('public.mon_mandat(uuid)',
     $a$     and e.status in ('actif', 'propose')$a$,
     $b$     and (e.status = 'actif'
          or (e.status = 'propose' and app.has_org_role(p_tenant, array['dirigeant'])))$b$),
    ('notif.emettre(uuid,text,jsonb,uuid,text,interval)',
     $a$  for v_dest in select a from notif.audience(p_tenant, p_donnees, p_personne) a loop$a$,
     $b$  for v_dest in
    select a from notif.audience(p_tenant, p_donnees, p_personne) a
     where p_personne is not null
        or not notif.attend_le_dirigeant(p_code)
        or not exists (select 1 from identity.memberships m
                        where m.tenant_id = p_tenant and m.user_id = a and m.role <> 'dirigeant')
  loop$b$),
    ('notif.centre(uuid[])',
     $a$       and e.tenant_id in (select org from acces)$a$,
     $b$       and e.tenant_id in (select org from acces)
       and (not notif.attend_le_dirigeant(e.code)
            or app.has_org_role(e.tenant_id, array['dirigeant'])
            or e.tenant_id not in (select m from app.member_orgs() m))$b$)
  loop
    v_corps := pg_get_functiondef(v_porte::regprocedure);
    if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
      raise exception 'passage introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, v_avant, v_apres);
  end loop;
end;
$mandat$;

commit;
