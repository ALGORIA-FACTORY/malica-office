-- Une question privée reste privée : la comptabilité ne reçoit que le fiscal et le comptable.
--
-- Décision du dirigeant, 30 décembre 2026 : la comptabilité d'une société ne voit que les questions
-- et les réponses fiscales ou comptables. Une question générale ne lui part pas, et ne peut pas lui
-- être soumise.
--
-- Jusqu'ici, une réponse que le modèle n'avait pas classée partait à la comptabilité « par prudence »,
-- une phrase non vérifiée l'y envoyait quel que soit le sujet, et « Demander l'avis » acceptait tout.
--
-- Désormais la réponse porte son DOMAINE, rangé avec elle par le serveur. Quels domaines se partagent
-- est une donnée (`plateforme.domaines_du_conseil`), et la porte `arbitrage_creer` refuse les autres.
-- Le doute penche du côté privé : sans domaine, rien ne part.

begin;

create table plateforme.domaines_du_conseil (
  code                  text primary key check (code ~ '^[a-z_]+$'),
  partage_comptabilite  boolean not null
);
comment on table plateforme.domaines_du_conseil is
  'Les domaines d''une réponse de Malica, et ceux que la comptabilité de la société peut recevoir.';

alter table plateforme.domaines_du_conseil enable row level security;
revoke all on table plateforme.domaines_du_conseil from public, anon;
grant select on table plateforme.domaines_du_conseil to authenticated;
create policy domaines_du_conseil_lire on plateforme.domaines_du_conseil
  for select to authenticated using (true);

insert into plateforme.domaines_du_conseil (code, partage_comptabilite) values
  ('fiscal', true), ('comptable', true),
  ('social', false), ('juridique', false), ('analyse', false), ('general', false);

-- Les réponses déjà rangées n'ont pas de domaine : elles restent privées.
alter table agents.conversation_messages
  add column domaine text references plateforme.domaines_du_conseil (code);
alter table agents.arbitrages
  add column domaine text references plateforme.domaines_du_conseil (code);
create index conversation_messages_domaine_idx on agents.conversation_messages (domaine);
create index arbitrages_domaine_idx on agents.arbitrages (domaine);

-- La réponse se range avec son domaine.
drop function public.conversation_repondre(uuid, text, text, text, text, integer, integer, integer, jsonb, jsonb, jsonb);
create function public.conversation_repondre(
  p_conversation uuid, p_question text, p_reponse text, p_raisonnement text, p_model text,
  p_tokens_in integer, p_tokens_out integer, p_latency_ms integer,
  p_sources jsonb default null, p_propositions jsonb default null, p_blocs jsonb default null,
  p_domaine text default null
) returns void
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from agents.conversations c
                  where c.id = p_conversation and c.created_by = auth.uid()) then
    raise exception 'refus.introuvable.conversation' using errcode = '42501';
  end if;
  insert into agents.conversation_messages (conversation_id, role, contenu)
  values (p_conversation, 'user', p_question);
  insert into agents.conversation_messages (conversation_id, role, contenu, raisonnement, model,
                                            tokens_in, tokens_out, latency_ms, sources, propositions,
                                            blocs, domaine)
  values (p_conversation, 'assistant', p_reponse, p_raisonnement, p_model, p_tokens_in,
          p_tokens_out, p_latency_ms,
          case when jsonb_typeof(p_sources) = 'array' and jsonb_array_length(p_sources) > 0
               then p_sources end,
          case when jsonb_typeof(p_propositions) = 'array' and jsonb_array_length(p_propositions) > 0
               then p_propositions end,
          case when jsonb_typeof(p_blocs) = 'array' and jsonb_array_length(p_blocs) > 0
               then p_blocs end,
          p_domaine);
end
$function$;
alter function public.conversation_repondre(uuid, text, text, text, text, integer, integer, integer, jsonb, jsonb, jsonb, text)
  owner to portier;
revoke all on function public.conversation_repondre(uuid, text, text, text, text, integer, integer, integer, jsonb, jsonb, jsonb, text)
  from public, anon;
grant execute on function public.conversation_repondre(uuid, text, text, text, text, integer, integer, integer, jsonb, jsonb, jsonb, text)
  to authenticated;

-- Ce que l'assistant sait avant de répondre : les domaines que cette comptabilité peut recevoir.
CREATE OR REPLACE FUNCTION public.conseil_contexte(p_pme uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cabinet uuid;
  v_nom     text;
  v_seuil   numeric;
begin
  if not (p_pme in (select app.member_orgs()) or p_pme in (select app.engaged_orgs())) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;

  select e.cabinet_org_id, o.name
    into v_cabinet, v_nom
    from identity.engagements e
    join identity.organizations o on o.id = e.cabinet_org_id
   where e.pme_org_id = p_pme and e.status = 'actif'
     and e.starts_on <= current_date and (e.ends_on is null or e.ends_on >= current_date)
     and o.archived_at is null
   order by e.starts_on desc
   limit 1;

  if v_cabinet is not null then
    select r.seuil_certitude_conseil into v_seuil
      from collab.reglages_cabinet r where r.tenant_id = v_cabinet;
    if v_seuil is null then
      select column_default::numeric into v_seuil
        from information_schema.columns
       where table_schema = 'collab' and table_name = 'reglages_cabinet'
         and column_name = 'seuil_certitude_conseil';
    end if;
  end if;

  return jsonb_build_object(
    'cabinetId', v_cabinet,
    'cabinetNom', v_nom,
    'seuil', v_seuil,
    'domainesPartages', coalesce((select jsonb_agg(d.code order by d.code)
                                    from plateforme.domaines_du_conseil d
                                   where d.partage_comptabilite), '[]'::jsonb),
    'appelantMembre', p_pme in (select app.member_orgs()));
end $function$;

-- La porte de la file. Même corps que `20261226150000`, plus le domaine.
drop function public.arbitrage_creer(uuid, uuid, text, text, jsonb, numeric, text, text, text, text, text);
CREATE FUNCTION public.arbitrage_creer(p_tenant uuid, p_conversation uuid, p_question text, p_reponse text, p_sources jsonb, p_certitude numeric, p_doute text, p_canal text, p_theme text, p_langue text, p_statut text, p_domaine text default null)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_cabinet   uuid;
  v_message   uuid;
  v_demandeur text;
  v_id        uuid;
  v_domaine   text := nullif(btrim(p_domaine), '');
begin
  if p_tenant not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;
  if p_statut not in ('en_attente', 'repondue') then
    raise exception 'refus.arbitrage.etat_initial' using errcode = 'check_violation';
  end if;

  select e.cabinet_org_id into v_cabinet
    from identity.engagements e
   where e.pme_org_id = p_tenant and e.status = 'actif'
     and e.starts_on <= current_date and (e.ends_on is null or e.ends_on >= current_date)
   order by e.starts_on desc
   limit 1;
  if v_cabinet is null then
    raise exception 'refus.conseil.sans_cabinet' using errcode = 'no_data_found';
  end if;

  select m.id into v_message
    from agents.conversation_messages m
   where m.conversation_id = p_conversation and m.role = 'user' and m.contenu = p_question
   order by m.created_at desc, m.id desc
   limit 1;

  /*
   * L'AVIS DEMANDÉ PAR LA PERSONNE (canal « avis ») ne se pose qu'une fois par
   * question. Si la réponse est déjà chez la comptabilité — parce que Malica
   * l'y a envoyée, ou parce que le bouton a déjà été pressé —, on rend la
   * ligne qui existe et rien n'est écrit : ni doublon dans la file, ni
   * seconde notification.
   */
  if coalesce(nullif(btrim(p_canal), ''), 'conversation') = 'avis' then
    select a.id into v_id
      from agents.arbitrages a
     where a.tenant_id = p_tenant
       and a.conversation_id = p_conversation
       -- La réponse que l'assistant envoie d'elle-même est posée avant que le
       -- fil range la question : sa ligne ne porte pas de message. On la
       -- reconnaît donc à la question, dans ce fil.
       and btrim(a.question) = btrim(p_question)
       and (a.message_id is null or a.message_id is not distinct from v_message)
     order by a.created_at desc, a.id desc
     limit 1;
    if v_id is not null then
      return jsonb_build_object('id', v_id, 'cabinetId', v_cabinet, 'deja', true);
    end if;
  end if;

  /*
   * SEULS LES DOMAINES PARTAGÉS PASSENT. Pour un avis demandé, le domaine est
   * celui que le serveur a rangé avec la réponse : l'appelant ne le choisit pas.
   * Un domaine inconnu, absent ou privé ne passe pas.
   */
  if coalesce(nullif(btrim(p_canal), ''), 'conversation') = 'avis' then
    select m.domaine into v_domaine
      from agents.conversation_messages m
      join agents.conversations c on c.id = m.conversation_id
     where m.conversation_id = p_conversation and c.tenant_id = p_tenant
       and m.role = 'assistant' and m.contenu = p_reponse
     order by m.created_at desc, m.id desc
     limit 1;
  end if;
  if not exists (select 1 from plateforme.domaines_du_conseil d
                  where d.code = v_domaine and d.partage_comptabilite) then
    raise exception 'refus.conseil.domaine_prive' using errcode = '42501';
  end if;

  select u.email::text into v_demandeur from auth.users u where u.id = auth.uid();

  insert into agents.arbitrages
    (tenant_id, cabinet_tenant_id, conversation_id, message_id, demandeur, question,
     reponse_proposee, sources, certitude, doute, canal, theme, langue, statut, domaine)
  values
    (p_tenant, v_cabinet, p_conversation, v_message, v_demandeur, btrim(p_question),
     p_reponse, coalesce(p_sources, '[]'::jsonb), p_certitude, nullif(btrim(p_doute), ''),
     coalesce(nullif(btrim(p_canal), ''), 'conversation'), nullif(btrim(p_theme), ''),
     coalesce(nullif(btrim(p_langue), ''), 'fr'), p_statut, v_domaine)
  returning id into v_id;

  -- Le cabinet lit les notifications de ses dossiers : c''est là qu''on la pose.
  perform notif.emettre(p_tenant, case when p_statut = 'en_attente' then 'conseil.arbitrage' else 'conseil.repondu' end, jsonb_build_object('arbitrage_id', v_id, 'conversation_id', p_conversation,
                             'certitude', p_certitude, 'theme', p_theme));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(),
          case when p_statut = 'en_attente' then 'conseil.retenu' else 'conseil.repondu' end,
          'agents', 'arbitrages', v_id,
          jsonb_build_object('cabinet', v_cabinet, 'certitude', p_certitude, 'theme', p_theme,
                             'sources', coalesce(p_sources, '[]'::jsonb)));

  return jsonb_build_object('id', v_id, 'cabinetId', v_cabinet);
end $function$;
revoke all on function public.arbitrage_creer(uuid, uuid, text, text, jsonb, numeric, text, text, text, text, text, text) from public, anon;
grant execute on function public.arbitrage_creer(uuid, uuid, text, text, jsonb, numeric, text, text, text, text, text, text) to authenticated;

commit;
