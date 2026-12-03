-- Le cabinet qui reprend un dossier paie l'abonnement (décision du dirigeant, 3 décembre 2026).
--
-- La règle du 23 novembre (20261231250000, DEC-FAC-13) : celui qui déclenche la montée la paie ; le cabinet
-- d'une PME inscrite seule n'a aucun droit sur son abonnement. Le cas du repreneur était refusé à tort :
-- une société invitée par la comptabilité A prend la comptabilité B (`mandat_proposer`, `mandat_repondre`) ;
-- B voulait payer son abonnement et recevait `refus.abonnement.societe_inscrite_seule` — faux, la société
-- avait été invitée (par A).
--
-- La règle, en une seule définition (`facturation.refus_d_attribution`), lue par toutes les portes qui
-- attribuent ou font monter un abonnement (`acces_proposer`, `acces_changer_offre`), par la page Clients
-- (`clients_du_cabinet_etat.invitee_par_nous`, qui dit désormais « peut attribuer ») et par la tour
-- (`plateforme.origine_d_abonnement`) :
--
--   * la comptabilité qui a invité la société (`comptabilite_a_invite`) : inchangé ;
--   * le cabinet qui détient le mandat accepté et en vigueur d'une société amenée par une comptabilité
--     (`amenee_par_une_comptabilite`, 20261231350000) : il peut proposer de payer, par le même circuit ;
--     la société accepte ou refuse (`acces_repondre`, inchangé) — rien ne se paie sans son accord ;
--   * la société vraiment inscrite seule (jamais amenée par une comptabilité) : `societe_inscrite_seule`,
--     inchangé ;
--   * un cabinet qui connaît la société (mandat proposé, refusé ou terminé) sans mandat accepté, quand une
--     autre comptabilité l'a invitée : `refus.abonnement.sans_mandat_accepte` ;
--   * tout autre cabinet : `refus.mandat.hors_cabinet`, comme avant (il n'apprend rien de la société).
--
-- La tour dit le repreneur par une origine nommée, `reprise` (« reprise par sa comptabilité actuelle,
-- invitée par une autre »), et non `inscrite_seule`, qui serait faux.
--
-- Les autres gardes restent (relevé impayé, une seule comptabilité par licence — 20261231500300 —, grille,
-- CGV). REJEU (R11) : aucune donnée écrite ; chaque fonction reprise de son corps EN VIGUEUR
-- (pg_get_functiondef), seuls les passages cités changent.
-- _Gardé par_ apps/api/src/facturation/une-licence-n-a-qu-une-comptabilite.test.ts (« le cabinet repreneur »).

begin;

create function facturation.refus_d_attribution(p_cabinet uuid, p_pme uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when facturation.comptabilite_a_invite(p_cabinet, p_pme) then null
           when exists (select 1 from identity.engagements e
                         where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme
                           and e.status = 'actif')
             then case when facturation.amenee_par_une_comptabilite(p_pme) then null
                       else 'refus.abonnement.societe_inscrite_seule' end
           when facturation.amenee_par_une_comptabilite(p_pme)
                and exists (select 1 from identity.engagements e
                             where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_pme)
             then 'refus.abonnement.sans_mandat_accepte'
           else 'refus.mandat.hors_cabinet'
         end
$$;
comment on function facturation.refus_d_attribution(uuid, uuid) is
  'Le refus (clé refus.*) qui empêche la comptabilité d''attribuer un abonnement à la société ou de le '
  'faire monter, ou null si elle le peut : elle l''a invitée, ou elle détient son mandat accepté et la '
  'société a été amenée par une comptabilité (décisions des 23 novembre et 3 décembre 2026). '
  'Ne dit rien du mandat de la comptabilité qui a invité : chaque porte le vérifie.';
revoke all on function facturation.refus_d_attribution(uuid, uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.acces_proposer(p_cabinet uuid, p_client uuid, p_offre text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id     uuid;
  v_grille ref.offres;
  v_jour   date;
  v_refus  text;
begin
  if not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert'
      using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- Sans mandat accepté et en vigueur, rien ne s'attribue : le refus dit pourquoi, sans rien
  -- apprendre de la société à un cabinet qui ne la connaît pas.
  if not exists (select 1 from identity.engagements e
                  where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_client
                    and e.status = 'actif') then
    raise exception '%', coalesce(facturation.refus_d_attribution(p_cabinet, p_client),
                                  'refus.mandat.hors_cabinet')
      using errcode = '42501';
  end if;
  -- Un relevé resté impayé passé le délai de la tour : plus de nouvelle attribution (D11).
  if exists (select 1 from facturation.retard_du_releve(p_cabinet) x
              where x.bloque_le <= v_jour) then
    raise exception 'refus.abonnement.releve_impaye' using errcode = 'check_violation';
  end if;
  -- La société s'est inscrite seule : son abonnement est le sien (décision du 23 novembre 2026).
  -- La comptabilité qui l'a invitée, ou celle qui l'a reprise sous mandat accepté (décision du
  -- 3 décembre 2026), peut lui proposer de le payer. Une seule définition : `refus_d_attribution`.
  v_refus := facturation.refus_d_attribution(p_cabinet, p_client);
  if v_refus is not null then
    raise exception '%', v_refus using errcode = '42501';
  end if;
  -- Un accès qui s'en va (sa fin est demandée) ne retient plus la société : une autre comptabilité
  -- peut proposer, elle prendra effet à la frontière (D4).
  if exists (select 1 from facturation.acces a
              where a.tenant_id = p_client and a.fin_demandee_le is null
                and a.statut in ('propose', 'accepte', 'actif', 'suspendu')) then
    raise exception 'refus.abonnement.deja_propose'
      using errcode = 'check_violation';
  end if;
  -- Une société rattachée à une licence que la comptabilité paie déjà est
  -- couverte : un second abonnement la ferait payer deux fois.
  if facturation.licence_deja_couverte(
       (select lo.licence_id from facturation.licence_organisations lo where lo.tenant_id = p_client),
       null) then
    raise exception 'refus.abonnement.couvert_par_la_licence' using errcode = 'check_violation';
  end if;
  v_grille := ref.offre_a(p_offre, v_jour);
  if v_grille.code is null then
    raise exception 'refus.offre.hors_grille' using errcode = '22023';
  end if;
  insert into facturation.acces
    (tenant_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut, propose_le, propose_par)
  values
    (p_client, 'cabinet', p_cabinet, v_grille.code, v_grille.effective_from, 'propose',
     v_jour, auth.uid())
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_client, auth.uid(), 'acces.propose', 'facturation', 'acces', v_id,
          jsonb_build_object('cabinet', p_cabinet, 'offre', v_grille.code));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_cabinet, auth.uid(), 'acces.propose', 'facturation', 'acces', v_id,
          jsonb_build_object('client', p_client, 'offre', v_grille.code,
                             'prix_mensuel_ht', v_grille.prix_mensuel_ht));
  perform notif.emettre(p_client, 'acces.propose', jsonb_build_object('acces_id', v_id, 'offre', v_grille.code,
                             'cabinet', (select name from identity.organizations where id = p_cabinet)));
  return v_id;
end
$function$;

CREATE OR REPLACE FUNCTION public.acces_changer_offre(p_acces uuid, p_offre text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v        facturation.acces;
  v_grille ref.offres;
  v_regle  ref.offres_par_canal;
  v_id     uuid;
  v_rang_a smallint;
  v_rang_o smallint;
  v_forfait text;
  v_nom    text;
  v_jour   date;
  v_rel    jsonb;
  v_refus  text;
begin
  select * into v from facturation.acces where id = p_acces for update;
  if v.id is null or v.canal <> 'cabinet'
     or not app.has_org_role(v.cabinet_tenant_id, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  if v.statut not in ('propose', 'accepte', 'actif') or v.fin_demandee_le is not null then
    raise exception 'refus.abonnement.plus_en_attente' using errcode = '22023';
  end if;
  v_grille := ref.offre_a(p_offre, v_jour);
  if v_grille.code is null then
    raise exception 'refus.offre.hors_grille' using errcode = '22023';
  end if;
  v_regle := ref.canal_offre_a('cabinet', v_grille.code, v_jour);
  if v_regle.canal is null or not v_regle.cabinet_peut_ouvrir then
    raise exception '%', app.refus_avec_valeurs('refus.offre.pas_par_un_cabinet', 'offre', v_grille.code)
      using errcode = 'check_violation';
  end if;
  if v_grille.code = v.offre_code then
    return jsonb_build_object('acces_id', v.id, 'effet', 'inchange');
  end if;
  v_nom := (select name from identity.organizations where id = v.cabinet_tenant_id);

  -- Le dirigeant n'a pas encore rejoint (A2), ou la prise en charge attend sa frontière : rien n'a
  -- pris effet, la proposition change, rien ne se facture.
  if v.statut in ('propose', 'accepte') then
    v_rang_a := (ref.offre_a(v.offre_code, v_jour)).rang;
    if v.statut = 'accepte' and v_grille.rang > v_rang_a then
      v_refus := facturation.refus_d_attribution(v.cabinet_tenant_id, v.tenant_id);
      if v_refus is not null then
        raise exception '%', v_refus using errcode = '42501';
      end if;
    end if;
    update facturation.acces
       set statut = 'termine',
           effet_du = case when v.statut = 'propose' then v_jour end,
           effet_au = v_jour, motif_fin = 'changement_offre',
           licence_id = case when v.statut = 'propose' then null else v.licence_id end
     where id = v.id;
    if v.statut = 'propose' then
      insert into facturation.acces
        (tenant_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
         propose_le, propose_par)
      values
        (v.tenant_id, 'cabinet', v.cabinet_tenant_id, v_grille.code, v_grille.effective_from,
         'propose', v_jour, auth.uid())
      returning id into v_id;
    else
      insert into facturation.acces
        (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
         propose_le, propose_par, repondu_le, repondu_par)
      values
        (v.tenant_id, v.licence_id, 'cabinet', v.cabinet_tenant_id, v_grille.code,
         v_grille.effective_from, 'accepte', v_jour, auth.uid(), v.repondu_le, v.repondu_par)
      returning id into v_id;
    end if;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v.cabinet_tenant_id, auth.uid(), 'acces.offre_changee', 'facturation', 'acces', v_id,
            jsonb_build_object('client', v.tenant_id, 'avant', v.offre_code, 'offre', v_grille.code));
    return jsonb_build_object('acces_id', v_id,
                              'effet', case when v.statut = 'propose' then 'proposition' else 'frontiere' end);
  end if;

  v_rang_a := (ref.offre_a(v.offre_code, v_jour)).rang;
  v_rang_o := v_grille.rang;

  -- Le client est monté à sa charge au-dessus de ce que la comptabilité paie : elle peut prendre en
  -- charge l'offre qu'il a déjà (recette du 13 novembre, B7). Monter, c'est payer plus pour la
  -- société : réservé à la comptabilité qui l'a invitée, ou qui l'a reprise sous mandat accepté
  -- (`refus_d_attribution`). Descendre ou arrêter reste possible.
  if v_rang_o > v_rang_a then
    v_refus := facturation.refus_d_attribution(v.cabinet_tenant_id, v.tenant_id);
    if v_refus is not null then
      raise exception '%', v_refus using errcode = '42501';
    end if;
  end if;

  if v_rang_o > v_rang_a then
    -- Montée : à la frontière de la période (R6, D4), le dirigeant est prévenu.
    update facturation.acces_descentes
       set statut = 'retiree', repondu_le = v_jour, repondu_par = auth.uid()
     where tenant_id = v.tenant_id and statut = 'propose';
    v_rel := facturation.acces_relayer(v.id, v_grille.code, v_jour);
    v_id := (v_rel ->> 'acces_id')::uuid;
    if v_rel ->> 'effet' = 'immediat' then
      select f.offre_code into v_forfait
        from facturation.forfait_courant_v f where f.licence_id = v.licence_id;
      if v_rang_o > coalesce((ref.offre_a(v_forfait, v_jour)).rang, 0) then
        perform facturation.forfait_poser(v.licence_id, v_grille.code, v_jour);
      end if;
    end if;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v.tenant_id, auth.uid(), 'acces.monte', 'facturation', 'acces', v_id,
            jsonb_build_object('cabinet', v.cabinet_tenant_id, 'avant', v.offre_code,
                               'offre', v_grille.code, 'effet', v_rel ->> 'effet'));
    perform notif.emettre(v.tenant_id, 'acces.monte', jsonb_build_object('acces_id', v_id, 'offre', v_grille.code, 'avant', v.offre_code, 'cabinet', v_nom));
    return jsonb_build_object('acces_id', v_id, 'effet', v_rel ->> 'effet');
  end if;

  -- Descente : elle attend l'accord du dirigeant. Elle doit tenir dans ce
  -- que la société utilise déjà (sociétés, places), si le forfait la suit.
  select f.offre_code into v_forfait
    from facturation.forfait_courant_v f where f.licence_id = v.licence_id;
  if v_forfait = v.offre_code then
    perform facturation.descente_possible(v.licence_id, v_grille.code);
  end if;
  update facturation.acces_descentes
     set statut = 'retiree', repondu_le = v_jour, repondu_par = auth.uid()
   where tenant_id = v.tenant_id and statut = 'propose';
  insert into facturation.acces_descentes (acces_id, tenant_id, offre_code, propose_le, propose_par)
  values (v.id, v.tenant_id, v_grille.code, v_jour, auth.uid())
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.tenant_id, auth.uid(), 'acces.descente_demandee', 'facturation', 'acces_descentes', v_id,
          jsonb_build_object('cabinet', v.cabinet_tenant_id, 'avant', v.offre_code,
                             'offre', v_grille.code));
  perform notif.emettre(v.tenant_id, 'acces.descente_demandee', jsonb_build_object('descente_id', v_id, 'offre', v_grille.code, 'cabinet', v_nom));
  return jsonb_build_object('acces_id', v.id, 'descente_id', v_id, 'effet', 'accord_attendu');
end
$function$;

CREATE OR REPLACE FUNCTION public.clients_du_cabinet_etat(p_cabinet uuid)
 RETURNS TABLE(tenant_id uuid, adresse text, dirigeant_present boolean, invitation_email text, invitation_envoyee timestamp with time zone, invitation_expiree boolean, acces_id uuid, acces_statut text, acces_offre text, descente_offre text, licence_id uuid, titulaire_nom text, forfait_offre text, organisations integer, organisations_incluses integer, sieges_occupes integer, sieges_inclus integer, places_en_attente integer, invitee_par_nous boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- `m` : le mandat est accepté. Sans lui, rien de la société ne sort — ni
  -- son dirigeant, ni ses invitations, ni sa licence. Seul reste ce que la
  -- comptabilité a posé elle-même (son abonnement proposé).
  select o.id,
         case when m then o.adresse end,
         m and exists (select 1 from identity.memberships ms
                        where ms.tenant_id = o.id and ms.role = 'dirigeant'),
         case when m then inv.email end,
         case when m then inv.created_at end,
         case when m then inv.expires_at <= now() end,
         a.id, a.statut, a.offre_code,
         case when m then (select d.offre_code from facturation.acces_descentes d
                            where d.tenant_id = o.id and d.statut = 'propose') end,
         case when m then lo.licence_id end,
         case when m then coalesce(nullif(trim(p.display_name), ''), u.email::text) end,
         case when m then dv.offre_code end,
         case when m then dv.organisations::int end,
         case when m then dv.organisations_incluses::int end,
         case when m then dv.sieges_occupes::int end,
         case when m then dv.sieges_inclus::int end,
         case when m then (select count(*)::int from identity.invitations i
                            where i.tenant_id = o.id and i.role <> 'dirigeant'
                              and i.accepted_at is null and i.revoked_at is null
                              and i.expires_at > now())
              else 0 end,
         facturation.refus_d_attribution(p_cabinet, o.id) is null
    from identity.engagements e
    cross join lateral (select e.status = 'actif' as m) mm(m)
    join identity.organizations o on o.id = e.pme_org_id and o.archived_at is null
    left join lateral (
      select i.email, i.created_at, i.expires_at
        from identity.invitations i
       where i.tenant_id = o.id and i.accepted_at is null and i.revoked_at is null
         and i.role = 'dirigeant'
       order by i.created_at desc limit 1
    ) inv on true
    left join lateral (
      select x.id, x.statut, x.offre_code
        from facturation.acces x
       where x.tenant_id = o.id and x.cabinet_tenant_id = p_cabinet and x.statut <> 'termine'
       order by (x.statut = 'actif') desc, x.episode desc
       limit 1
    ) a on true
    left join facturation.licence_organisations lo on lo.tenant_id = o.id
    left join facturation.licences l on l.id = lo.licence_id
    left join identity.profiles p on p.user_id = l.titulaire
    left join auth.users u on u.id = l.titulaire
    left join facturation.droits_v dv on dv.licence_id = lo.licence_id
   where e.cabinet_org_id = p_cabinet
     and e.status in ('propose', 'actif')
     and app.has_org_role(p_cabinet, array['expert', 'collaborateur', 'assistant'])
     and e.pme_org_id in (select app.mandats_visibles(p_cabinet))
$function$;

CREATE OR REPLACE FUNCTION plateforme.origine_d_abonnement(p_pme uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
           when not app.is_platform() then null
           when exists (select 1 from facturation.acces a
                         where a.tenant_id = p_pme and a.canal = 'cabinet' and a.statut <> 'termine')
             then 'attribue'
           when c.cabinet is null then 'direct'
           when facturation.comptabilite_a_invite(c.cabinet, p_pme) then 'invitee'
           when facturation.refus_d_attribution(c.cabinet, p_pme) is null then 'reprise'
           else 'inscrite_seule'
         end
    from (select (select m.cabinet_org_id from identity.engagements m
                   where m.pme_org_id = p_pme and m.status = 'actif'
                   order by m.cabinet_org_id limit 1) as cabinet) c
$function$;

commit;
