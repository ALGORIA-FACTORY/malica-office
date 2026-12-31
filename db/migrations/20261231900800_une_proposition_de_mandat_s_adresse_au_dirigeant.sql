-- Une proposition de mandat s'adresse au dirigeant.
--
-- Le dirigeant est le seul membre de la société qui accepte ou refuse un mandat
-- (`public.mandat_repondre`). La carte, l'alerte et l'état du mandat ne sollicitent que lui. Les
-- autres membres apprennent la réponse, et lisent le mandat une fois accepté.
--
-- La comptabilité en place garde l'avis qu'elle reçoit déjà, aussi quand son expert est membre de la
-- société. La cloche lui dit alors `information` : l'écran n'offre pas une réponse qui n'est pas la sienne.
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

-- Les personnes de la comptabilité mandatée, lues à un seul endroit.
create function notif.candidats_de_la_comptabilite(p_tenant uuid)
returns setof uuid
language sql
stable security definer
set search_path to ''
as $function$
  select m.user_id
    from identity.engagements e
    join identity.memberships m on m.tenant_id = e.cabinet_org_id
   where e.pme_org_id = p_tenant
     and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     -- La règle d'engagement ne retient d'un cabinet que ses experts et les
     -- collaborateurs affectés (ci-dessous) : les autres membres ne sont pas
     -- des candidats, et chaque candidat coûte une évaluation.
     and m.role = 'expert'
  union
  select a.collaborator_id
    from collab.assignments a
   where a.client_tenant_id = p_tenant and a.active
$function$;

revoke all on function notif.candidats_de_la_comptabilite(uuid) from public, anon, authenticated;

create or replace function notif.candidats(p_tenant uuid)
returns setof uuid
language sql
stable security definer
set search_path to ''
as $function$
  select m.user_id from identity.memberships m where m.tenant_id = p_tenant
  union
  select c from notif.candidats_de_la_comptabilite(p_tenant) c
$function$;

create function notif.recoit_la_proposition(p_tenant uuid, p_personne uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select not exists (select 1 from identity.memberships m
                      where m.tenant_id = p_tenant and m.user_id = p_personne and m.role <> 'dirigeant')
      or p_personne in (select c from notif.candidats_de_la_comptabilite(p_tenant) c)
$function$;

comment on function notif.recoit_la_proposition(uuid, uuid) is
  'Un avis qui attend le dirigeant va à lui et à la comptabilité en place, jamais à un autre membre.';

revoke all on function notif.recoit_la_proposition(uuid, uuid) from public, anon, authenticated;

-- La même règle, pour la personne de la session : c'est ce que lit la cloche.
create function notif.je_recois_la_proposition(p_tenant uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select p_tenant in (select app.member_orgs() union select app.engaged_orgs())
     and notif.recoit_la_proposition(p_tenant, auth.uid())
$function$;

revoke all on function notif.je_recois_la_proposition(uuid) from public, anon;
grant execute on function notif.je_recois_la_proposition(uuid) to authenticated;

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
        or notif.recoit_la_proposition(p_tenant, a)
  loop$b$),
    ('notif.centre(uuid[])',
     $a$       and e.tenant_id in (select org from acces)$a$,
     $b$       and e.tenant_id in (select org from acces)
       and (not notif.attend_le_dirigeant(e.code)
            or notif.je_recois_la_proposition(e.tenant_id))$b$),
    ('notif.centre(uuid[])',
     $a$              else v.donnees || jsonb_build_object('tranchee', v.issue) end,$a$,
     $b$              else v.donnees || jsonb_build_object('tranchee', v.issue) end
         || case when notif.attend_le_dirigeant(v.code)
                      and not app.has_org_role(v.tenant_id, array['dirigeant'])
                 then jsonb_build_object('information', true) else '{}'::jsonb end,$b$)
  loop
    v_corps := pg_get_functiondef(v_porte::regprocedure);
    if (length(v_corps) - length(replace(v_corps, v_avant, ''))) <> length(v_avant) then
      raise exception 'passage introuvable dans %', v_porte;
    end if;
    execute replace(v_corps, v_avant, v_apres);
  end loop;
end;
$mandat$;

-- Un avis déjà en attente chez un autre membre ne sonnera pas sur son téléphone.
insert into notif.suites (envoi_id, tenant_id, destinataire, nature)
select e.id, e.tenant_id, e.destinataire, 'lue'
  from notif.envois e
 where e.canal = 'app' and notif.attend_le_dirigeant(e.code)
   and not notif.recoit_la_proposition(e.tenant_id, e.destinataire)
   and not exists (select 1 from notif.suites s where s.envoi_id = e.id)
on conflict do nothing;

commit;
