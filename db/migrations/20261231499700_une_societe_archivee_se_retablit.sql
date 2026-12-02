-- ======================================================================
--  Une société archivée se rétablit (suite de SOC-05, décision du CEO :
--  le geste doit exister avant le lancement).
--
--  SOC-05 a fait qu'une société archivée libère sa place (`societe_comptee`).
--  Il n'existait aucun geste pour la rétablir : la règle « rétablie, elle
--  recompte » ne se jouait que sur la donnée. Ce geste est le miroir de
--  `plateforme_organisation_archiver` : même porte réservée à la plateforme
--  (`app.is_platform()`), même motif obligatoire, mêmes refus nommés, même
--  journal (`organisation.reactivee`). Rien ne s'efface (R7).
--
--  Ce que le geste fait :
--    * `archived_at` et `archived_reason` reviennent à vide : la société
--      recompte, partout où `societe_comptee` est lu (prix, places) ;
--    * il est idempotent : rétablir une société qui n'est pas archivée ne
--      change rien et ne journalise rien ;
--    * une société seulement (`kind = 'pme'`), comme l'archivage ;
--    * les plafonds de l'offre tiennent (sociétés, sièges) : la place libérée a pu être
--      reprise entre-temps, le retour refuse nommément ce qui dépasserait l'offre ;
--    * le matricule : si un autre compte actif le porte depuis, le
--      déclencheur `un_matricule_une_societe` refuse déjà, nommément
--      (`refus.societe.matricule_existant`).
--
--  Ce que le geste ne défait PAS : le mandat et l'accès du cabinet que
--  l'archivage a terminés. Un cabinet se réinvite par ses propres portes.
--
--  Ce que la facturation en fait (rien d'écrit ici qui ne soit déjà la règle) :
--    * la période en cours garde le compte qu'elle a figé ; une société rétablie
--      dans la période où elle comptait encore n'ajoute rien ;
--    * si le compte vivant dépasse celui de la période (la place libérée a été
--      reprise, ou un renouvellement a figé un compte sans elle), la société
--      payante de plus relance la période comme une montée (D3, hypothèse non
--      tranchée) : c'est le même mécanisme que pour une société qui arrive ;
--    * ce que son retour rend dû devient une demande à payer SUR LE CHAMP, comme
--      pour une société qui rejoint la licence (D7) : le déclencheur
--      `un_changement_se_facture_sur_le_champ` lit désormais aussi le
--      rétablissement (`identity.organizations.archived_at` qui redevient vide).
--      Sans cela, le retour ne se facturerait qu'au prochain passage du robot.
--
--  Aucun montant, aucun seuil, aucune offre n'est écrit ici.
-- ======================================================================

begin;

-- Le déclencheur d'un changement qui peut rendre quelque chose dû : une branche de plus (la société
-- rétablie), le reste est la définition en vigueur.
create or replace function facturation.un_changement_se_facture_sur_le_champ()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid;
  v_jour    date;
begin
  if tg_table_name = 'forfait_historique' then
    v_licence := new.licence_id;
    v_jour := new.effet_du;
  elsif tg_table_name in ('licence_organisations', 'acces') then
    v_licence := new.licence_id;
  elsif tg_table_name = 'organizations' then
    -- Une société rétablie : la licence à laquelle l'archivage l'a laissée rattachée (R7).
    select lo.licence_id into v_licence
      from facturation.licence_organisations lo where lo.tenant_id = new.id;
  else
    select lo.licence_id into v_licence
      from facturation.licence_organisations lo where lo.tenant_id = new.tenant_id;
  end if;
  begin
    perform facturation.facturer_sur_le_champ(v_licence, v_jour);
  exception when others then
    perform facturation.blocage_inscrire(
      'demande_non_posee', v_licence, facturation.societe_facturee(v_licence),
      facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('table', tg_table_name, 'etat', sqlstate));
  end;
  return null;
end
$function$;

create trigger organizations_retablies_se_facturent_sur_le_champ
  after update of archived_at on identity.organizations
  for each row
  when (old.archived_at is not null and new.archived_at is null)
  execute function facturation.un_changement_se_facture_sur_le_champ();

create or replace function public.plateforme_organisation_reactiver(p_org uuid, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_nom     text;
  v_kind    text;
  v_archive timestamptz;
  v_raison  text;
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_licence uuid;
  v_d       record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.reactivation.motif_requis' using errcode = '22023';
  end if;

  select o.name, o.kind, o.archived_at, o.archived_reason
    into v_nom, v_kind, v_archive, v_raison
    from identity.organizations o where o.id = p_org for update;
  if v_nom is null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  -- Une SOCIÉTÉ seulement, comme l'archivage : un cabinet ne s'archive pas par cette porte.
  if v_kind <> 'pme' then
    raise exception 'refus.organisation.pas_une_societe' using errcode = '22023';
  end if;

  -- Idempotent : une société qui n'est pas archivée reste telle qu'elle est, sans journal.
  if v_archive is null then
    return jsonb_build_object('organisation_id', p_org, 'reactivee_le', null, 'deja_active', true);
  end if;

  update identity.organizations
     set archived_at = null, archived_reason = null
   where id = p_org;

  -- Les plafonds de l'offre tiennent, comme pour une société qui rejoint la licence
  -- (`rattachement_legitime`) et une personne qui y entre (`place_disponible`) : la place libérée a pu
  -- être reprise entre-temps, le retour ne dépasse jamais l'offre. Le refus annule tout le geste.
  select lo.licence_id into v_licence
    from facturation.licence_organisations lo where lo.tenant_id = p_org;
  select d.organisations, d.organisations_max, d.sieges_occupes, d.sieges_max into v_d
    from facturation.droits_v d where d.licence_id = v_licence;
  if v_d.organisations > v_d.organisations_max then
    raise exception 'refus.licence.organisation_de_plus' using errcode = 'check_violation';
  end if;
  if v_d.sieges_occupes > v_d.sieges_max then
    raise exception
      '%', app.refus_avec_valeurs('refus.place.offre_pleine', 'places', (v_d.sieges_max)::text)
      using errcode = 'check_violation',
            hint = 'Passer à l''offre supérieure, ou libérer une place.';
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values (p_org, auth.uid(), 'organisation.reactivee', 'identity', 'organizations', p_org,
          jsonb_build_object('nom', v_nom, 'motif', v_motif,
                             'archivee_le', v_archive, 'motif_d_archivage', v_raison));

  return jsonb_build_object('organisation_id', p_org, 'reactivee_le', now(), 'deja_active', false);
end
$$;

revoke all on function public.plateforme_organisation_reactiver(uuid, text) from public, anon;
grant execute on function public.plateforme_organisation_reactiver(uuid, text) to authenticated;

comment on function public.plateforme_organisation_reactiver(uuid, text) is
  'La plateforme rétablit une société archivée (jamais un cabinet), motif à l''appui, sans rien effacer (R7) : '
  'elle recompte dans les sociétés et les places de sa licence. Le mandat et l''accès du cabinet que '
  'l''archivage a terminés ne reviennent pas. Idempotent. Journalisé.';

commit;
