-- Décision du CEO du 30/11/2026 (audit des silences S23) : une société sans aucune licence est BLOQUÉE, avec une
-- ligne « à traiter » dans la tour ; jamais réputée active.
--
-- `app.licence_active` rendait `coalesce(statut, 'active') = 'active'` : une société sans licence passait pour
-- active, donc servie et jamais facturée, sans que rien ne le dise. Seule une société « pme » est abonnée (un
-- cabinet ouvre des accès, la société qui émet les factures n'est l'abonnée de personne) : c'est de celle-là que
-- la licence est exigée. Ici :
--   1. `facturation.societe_sans_licence(société)` : la société « pme », non archivée, qui n'émet pas, et qui ne
--      porte aucune licence ;
--   2. `app.licence_active` la dit non active (le texte de la fonction est RELU et complété : un texte absent arrête
--      la migration au lieu d'écraser les corrections des autres lots) ;
--   3. famille `societe_sans_licence` de la tour (`a_traiter_suite`), cause `refus.licence.absente`, porte
--      `plateforme.licence_ouvrir` : la tour ouvre la licence de la société comme à sa naissance
--      (`facturation.licence_naitre`, essai compris), nominative, motivée, auditée. INCERTAIN : l'offre et l'essai
--      sont ceux de la naissance d'une société ; la tour peut ensuite changer l'offre par ses portes habituelles.
-- Les licences SANS société (S10) restent leur propre famille ; la facturation ne lit que des licences : une
-- société sans licence n'a donc rien à facturer et ne fait échouer aucun passage.

begin;

create function facturation.societe_sans_licence(p_tenant uuid)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select exists (select 1 from identity.organizations o
                  where o.id = p_tenant and o.kind = 'pme' and o.archived_at is null
                    and not exists (select 1 from facturation.emetteurs e where e.organisation_id = o.id))
     and not exists (select 1 from facturation.licence_organisations lo where lo.tenant_id = p_tenant)
$function$;
revoke all on function facturation.societe_sans_licence(uuid) from public, anon, authenticated;

do $mig$
declare
  v_def  text := pg_get_functiondef('app.licence_active(uuid)'::regprocedure);
  v_nouv text;
begin
  v_nouv := replace(v_def,
    E'        where lo.tenant_id = p_tenant),\n      ''active'') = ''active''',
    E'        where lo.tenant_id = p_tenant),\n      case when facturation.societe_sans_licence(p_tenant) then ''sans_licence'' else ''active'' end)\n      = ''active''');
  if v_nouv = v_def or position('facturation.societe_sans_licence(p_tenant)' in v_nouv) = 0 then
    raise exception 'app.licence_active n''a pas la forme attendue : la société sans licence ne s''y bloque pas';
  end if;
  execute v_nouv;
end
$mig$;

create function plateforme.a_traiter_de_la_societe_sans_licence()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'societe_sans_licence'::text, o.id, o.id, null::numeric, null::text, o.created_at,
         'refus.licence.absente'::text, 'plateforme.licence_ouvrir'::text
    from identity.organizations o
   where facturation.societe_sans_licence(o.id)
$function$;
revoke all on function plateforme.a_traiter_de_la_societe_sans_licence() from public, anon, authenticated;

do $mig$
declare
  v_def  text := pg_get_functiondef('plateforme.a_traiter_suite()'::regprocedure);
  v_nouv text;
begin
  v_nouv := replace(v_def,
    E'  select * from plateforme.a_traiter_de_la_notification_inconnue()',
    E'  select * from plateforme.a_traiter_de_la_notification_inconnue()\n  union all\n  select * from plateforme.a_traiter_de_la_societe_sans_licence()');
  if v_nouv = v_def or position('a_traiter_de_la_societe_sans_licence' in v_nouv) = 0 then
    raise exception 'a_traiter_suite n''a pas la forme attendue : la société sans licence n''y entre pas';
  end if;
  execute v_nouv;
end
$mig$;

create function plateforme.licence_ouvrir(p_societe uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif     text := btrim(coalesce(p_motif, ''));
  v_titulaire uuid;
  v_licence   uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if not facturation.societe_sans_licence(p_societe) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Le titulaire est le dirigeant de la société : s'ils sont plusieurs ou aucun, la tour ne devine pas.
  select m.user_id into v_titulaire
    from identity.memberships m where m.tenant_id = p_societe and m.role = 'dirigeant';
  if not found or (select count(*) from identity.memberships m
                    where m.tenant_id = p_societe and m.role = 'dirigeant') <> 1 then
    raise exception 'refus.licence.titulaire_introuvable' using errcode = 'no_data_found';
  end if;
  v_licence := facturation.licence_naitre(p_societe, v_titulaire, null,
                                          facturation.jour_de_la_plateforme());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_societe, auth.uid(), 'licence.ouverte_par_la_tour', 'facturation', 'licences', v_licence,
          jsonb_build_object('motif', v_motif, 'titulaire', v_titulaire));
  return jsonb_build_object('licence', v_licence, 'societe', p_societe);
end
$function$;
revoke all on function plateforme.licence_ouvrir(uuid, text) from public, anon;
grant execute on function plateforme.licence_ouvrir(uuid, text) to authenticated;

commit;
