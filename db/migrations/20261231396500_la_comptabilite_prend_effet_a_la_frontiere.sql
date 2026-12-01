-- La comptabilité prend en charge un client au PROCHAIN RENOUVELLEMENT, jamais au jour du geste (lot P4).
--
-- Règle du CEO (R6, décisions D4, D6, D10 ; spécification §3.7) :
--   * la prise en charge, la hausse, la baisse et le départ de la comptabilité prennent effet à la
--     frontière de la période du titulaire (payée, ou prise en charge en entier) : ni franchise, ni
--     « garde de forfait », ni complément au prorata ;
--   * sur un abonnement annuel, la frontière est la fin de l'année payée (D6) ;
--   * pendant l'essai, l'effet est posé à la fin de l'essai (D10) ;
--   * un changement de comptabilité se fait à la frontière (D4) : la sortante part, l'entrante arrive ;
--   * sans période qui couvre le jour (dossier fermé, licence qui naît), l'effet reste immédiat.
--
-- Ce que la migration pose :
--   * un statut d'accès `accepte` : accepté par le dirigeant, pas encore en effet (`effet_du` nul) ;
--   * deux colonnes `fin_demandee_le` et `fin_demandee_motif` : un accès actif dont la fin est demandée
--     (départ, ou remplacement par une autre offre) attend sa frontière ; il paie jusque-là ;
--   * `frontiere_apres`, `periode_couvre_le`, `prise_d_effet_de_la_comptabilite` : la frontière, lue
--     d'un seul endroit, sur la période payée ou prise en charge en entier ;
--   * `acces_prendre_effet(jour)` : le robot pose l'effet des accès arrivés à leur frontière ;
--   * `acces_relayer` : le changement d'offre d'un accès actif (immédiat, ou à la frontière) ;
--   * les gestes publics `acces_proposer`, `acces_repondre`, `acces_changer_offre`, `acces_arreter`,
--     `acces_descente_repondre`, qui lisent le JOUR DE LA PLATEFORME (jamais `current_date` de la
--     session : T14, C68) et n'écrivent plus de franchise ni ne relèvent plus le forfait quand l'effet
--     est différé ;
--   * la fin d'un mandat et l'archivage d'une société terminent aussi un accès `accepte`.
--
-- Choix qui reste à confirmer (INCERTAIN) : quand l'effet est différé, l'offre attribuée par la
-- comptabilité PLAFONNE sa part (`min(prix de son offre, total)`, comme la référence du lot Q) ; elle ne
-- relève plus l'offre de la société. Le relèvement historique ne reste que pour l'effet immédiat (une
-- licence sans période, qui naît par l'invitation de sa comptabilité).

begin;

-- ---------------------------------------------------------------------------------------------
-- 1. Le schéma : un statut, deux colonnes, deux index.
-- ---------------------------------------------------------------------------------------------

alter table facturation.acces
  add column fin_demandee_le date,
  add column fin_demandee_motif text references ref.fin_motifs(code) on delete restrict;

comment on column facturation.acces.fin_demandee_le is
  'Le jour où la fin de cet accès a été demandée (départ de la comptabilité, ou remplacement par une autre offre). L''accès reste actif et paie jusqu''à la prochaine frontière de période du titulaire ; `acces_prendre_effet` pose alors `effet_au`.';
comment on column facturation.acces.fin_demandee_motif is
  'Le motif de fin que `acces_prendre_effet` écrira : `retrait_cabinet` ou `changement_offre`.';

alter table facturation.acces drop constraint acces_statut_check;
alter table facturation.acces add constraint acces_statut_check
  check (statut in ('propose', 'accepte', 'actif', 'suspendu', 'termine'));

-- Un accès « proposé » ou « accepté » n'a pas d'effet ; il n'est actif qu'à sa frontière. Un accès
-- terminé avant d'avoir pris effet (remplacé, retiré) n'en a jamais eu : son `effet_du` reste nul.
alter table facturation.acces drop constraint acces_propose_sans_effet;
alter table facturation.acces add constraint acces_propose_sans_effet
  check ((statut in ('propose', 'accepte')) = (effet_du is null) or statut = 'termine');

alter table facturation.acces drop constraint acces_vivant_avec_licence;
alter table facturation.acces add constraint acces_vivant_avec_licence
  check (statut not in ('accepte', 'actif', 'suspendu') or licence_id is not null);

alter table facturation.acces add constraint acces_fin_demandee_dite
  check ((fin_demandee_le is null) = (fin_demandee_motif is null));

-- Une société n'a qu'un accès qui reste, et au plus un qui s'en va (l'ancien, pendant que le nouveau
-- attend sa frontière).
drop index facturation.acces_un_seul_vivant;
create unique index acces_un_seul_vivant on facturation.acces (tenant_id)
  where statut <> 'termine' and fin_demandee_le is null;
create unique index acces_un_seul_sortant on facturation.acces (tenant_id)
  where statut <> 'termine' and fin_demandee_le is not null;

create or replace function facturation.acces_fige()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.tenant_id is distinct from old.tenant_id
     or new.canal is distinct from old.canal
     or new.cabinet_tenant_id is distinct from old.cabinet_tenant_id
     or new.offre_code is distinct from old.offre_code
     or new.offre_depuis is distinct from old.offre_depuis
     or new.propose_le is distinct from old.propose_le
     or new.propose_par is distinct from old.propose_par
     or new.episode is distinct from old.episode
     or new.reference is distinct from old.reference
  then
    raise exception 'refus.acces.fige'
      using errcode = 'check_violation';
  end if;

  if old.statut = 'termine' then
    raise exception 'refus.acces.termine'
      using errcode = 'check_violation';
  end if;
  if old.effet_du is not null and new.effet_du is distinct from old.effet_du then
    raise exception 'refus.acces.activation_figee'
      using errcode = 'check_violation';
  end if;
  if old.licence_id is not null and new.licence_id is distinct from old.licence_id then
    raise exception 'refus.acces.licence_figee'
      using errcode = 'check_violation';
  end if;
  -- Le jour où la fin a été demandée ne se déplace pas : la frontière se compte depuis lui.
  if old.fin_demandee_le is not null and new.fin_demandee_le is distinct from old.fin_demandee_le then
    raise exception 'refus.acces.activation_figee'
      using errcode = 'check_violation';
  end if;
  -- La franchise a disparu avec la règle simple : plus aucun accès n'en écrit (les lignes d'avant,
  -- historiques, restent lues telles quelles).
  if new.franchise_ht is distinct from old.franchise_ht
     or new.franchise_jusqu_au is distinct from old.franchise_jusqu_au then
    raise exception 'refus.acces.activation_figee'
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. La frontière : lue d'un seul endroit.
-- ---------------------------------------------------------------------------------------------

-- Une période payée, ou prise en charge en entier par la comptabilité, couvre-t-elle ce jour ?
-- Le calendrier prolonge la dernière période payée par ses échéances (`echeance_de`) ; un cycle que
-- la société ne doit rien payer est une période (virtuelle), un cycle qu'elle doit est un retard.
create function facturation.periode_couvre_le(p_licence uuid, p_jour date)
returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  e       record;
  f       date;
  v_ancre date;
  v_debut date;
  k       integer := 0;
begin
  if exists (select 1 from facturation.periode_effective(p_licence, p_jour)) then
    return true;
  end if;
  select x.fin_effective, x.ancre into e
    from facturation.periodes_effectives_v x
   where x.licence_id = p_licence
   order by x.fin_effective desc, x.du desc
   limit 1;
  if e.fin_effective is not null then
    f := e.fin_effective;
    v_ancre := e.ancre;
    select min(x.du) into v_debut from facturation.periodes_payees x where x.licence_id = p_licence;
  else
    f := coalesce((select s.fin from facturation.essais s where s.licence_id = p_licence),
                  (select min(h.effet_du) from facturation.forfait_historique h
                    where h.licence_id = p_licence));
    v_ancre := f;
    v_debut := f;
  end if;
  if f is null or p_jour < v_debut or f > p_jour then
    return false;
  end if;
  while f <= p_jour loop
    k := k + 1;
    if k > 1200 then
      return false;
    end if;
    -- La société doit quelque chose pour ce cycle : il est dû, pas pris en charge.
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      return false;
    end if;
    f := (facturation.echeance_de(v_ancre, f)).fin;
  end loop;
  return true;
end $$;
revoke all on function facturation.periode_couvre_le(uuid, date) from public, anon, authenticated;

-- La première frontière de période STRICTEMENT après `p_apres` : la fin de l'essai s'il court encore,
-- sinon la fin de la dernière période payée, prolongée par ses échéances. La période relancée par une
-- montée déplace la frontière : elle se relit à chaque passage, elle ne s'écrit jamais.
create function facturation.frontiere_apres(p_licence uuid, p_apres date)
returns date
language plpgsql stable security definer set search_path = '' as $$
declare
  e       record;
  f       date;
  v_ancre date;
  v_essai date;
  k       integer := 0;
begin
  select s.fin into v_essai
    from facturation.essais s where s.licence_id = p_licence and s.converti_le is null;
  if v_essai is not null and p_apres < v_essai then
    return v_essai;
  end if;
  select x.fin_effective, x.ancre into e
    from facturation.periodes_effectives_v x
   where x.licence_id = p_licence
   order by x.fin_effective desc, x.du desc
   limit 1;
  if e.fin_effective is not null then
    f := e.fin_effective;
    v_ancre := e.ancre;
  else
    f := coalesce((select s.fin from facturation.essais s where s.licence_id = p_licence),
                  (select min(h.effet_du) from facturation.forfait_historique h
                    where h.licence_id = p_licence));
    v_ancre := f;
  end if;
  if f is null then
    return null;
  end if;
  while f <= p_apres loop
    k := k + 1;
    if k > 1200 then
      return null;
    end if;
    f := (facturation.echeance_de(v_ancre, f)).fin;
  end loop;
  return f;
end $$;
revoke all on function facturation.frontiere_apres(uuid, date) from public, anon, authenticated;

-- Quand la comptabilité prend-elle effet, si elle arrive (ou change) ce jour : « immediat » (aucune
-- période ne couvre le jour : dossier fermé, licence qui naît), ou « frontiere » (une période couvre
-- le jour, ou l'essai court encore : D10).
create function facturation.prise_d_effet_de_la_comptabilite(p_licence uuid, p_jour date)
returns text
language sql stable security definer set search_path = '' as $$
  select case
           when exists (select 1 from facturation.essais s
                         where s.licence_id = p_licence and s.converti_le is null
                           and p_jour < s.fin)
             or facturation.periode_couvre_le(p_licence, p_jour)
           then 'frontiere'
           else 'immediat'
         end
$$;
revoke all on function facturation.prise_d_effet_de_la_comptabilite(uuid, date)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Le robot pose l'effet des accès arrivés à leur frontière.
-- ---------------------------------------------------------------------------------------------

-- D'abord les fins (la sortante part), ensuite les arrivées (l'entrante arrive) : aucun jour sans
-- payeur, aucun jour payé deux fois. L'effet est daté de la FRONTIÈRE, jamais du jour du passage :
-- un robot en retard ne déplace pas ce que la période payée avait déjà dit. Un périmètre PME coupé
-- fige tout : sans renouvellement, il n'y a pas de frontière.
create function facturation.acces_prendre_effet(p_jour date)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  r   facturation.acces;
  v_b date;
  v_n integer := 0;
  v_par uuid := (plateforme.facturation_auto_en_vigueur('pme')).decide_par;
begin
  if p_jour is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    return 0;
  end if;

  for r in
    select a.* from facturation.acces a
     where a.statut in ('actif', 'suspendu') and a.fin_demandee_le is not null
     order by a.fin_demandee_le, a.id
       for update of a
  loop
    v_b := facturation.frontiere_apres(r.licence_id, r.fin_demandee_le);
    continue when v_b is null or v_b > p_jour;
    update facturation.acces
       set statut = 'termine', effet_au = greatest(v_b, r.effet_du), motif_fin = r.fin_demandee_motif
     where id = r.id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, v_par, 'acces.fin_a_la_frontiere', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'offre', r.offre_code,
                               'demandee_le', r.fin_demandee_le, 'effet_au', v_b,
                               'motif', r.fin_demandee_motif, 'jour', p_jour));
    v_n := v_n + 1;
  end loop;

  for r in
    select a.* from facturation.acces a
     where a.statut = 'accepte'
     order by a.repondu_le, a.id
       for update of a
  loop
    v_b := facturation.frontiere_apres(r.licence_id, r.repondu_le);
    continue when v_b is null or v_b > p_jour;
    -- L'accès que celui-ci remplace n'a pas encore atteint sa propre frontière : l'arrivée attend.
    continue when exists (select 1 from facturation.acces s
                           where s.tenant_id = r.tenant_id and s.statut <> 'termine'
                             and s.fin_demandee_le is not null);
    update facturation.acces set statut = 'actif', effet_du = v_b where id = r.id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (r.tenant_id, v_par, 'acces.prend_effet', 'facturation', 'acces', r.id,
            jsonb_build_object('cabinet', r.cabinet_tenant_id, 'offre', r.offre_code,
                               'accepte_le', r.repondu_le, 'effet_du', v_b, 'jour', p_jour));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;
revoke all on function facturation.acces_prendre_effet(date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. Le changement d'offre d'un accès actif : une seule porte, sans franchise.
-- ---------------------------------------------------------------------------------------------

drop function facturation.acces_relayer(uuid, text);

-- Rend `{acces_id, effet}` : « immediat » (l'ancien accès se termine ce jour, le nouveau le remplace),
-- ou « frontiere » (l'ancien reste actif et paie jusqu'à sa frontière, le nouveau attend, accepté).
create function facturation.acces_relayer(p_acces uuid, p_offre text, p_jour date)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        facturation.acces;
  v_grille ref.offres;
  v_id     uuid;
  v_effet  text;
begin
  select * into v from facturation.acces where id = p_acces for update;
  v_grille := ref.offre_a(p_offre, p_jour);
  v_effet := facturation.prise_d_effet_de_la_comptabilite(v.licence_id, p_jour);
  if v_effet = 'immediat' then
    update facturation.acces
       set statut = 'termine', effet_au = p_jour, motif_fin = 'changement_offre'
     where id = p_acces;
    insert into facturation.acces
      (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
       propose_le, propose_par, repondu_le, repondu_par, effet_du)
    values
      (v.tenant_id, v.licence_id, 'cabinet', v.cabinet_tenant_id, v_grille.code,
       v_grille.effective_from, 'actif', p_jour, auth.uid(), p_jour, auth.uid(), p_jour)
    returning id into v_id;
  else
    update facturation.acces
       set fin_demandee_le = p_jour, fin_demandee_motif = 'changement_offre'
     where id = p_acces;
    insert into facturation.acces
      (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
       propose_le, propose_par, repondu_le, repondu_par)
    values
      (v.tenant_id, v.licence_id, 'cabinet', v.cabinet_tenant_id, v_grille.code,
       v_grille.effective_from, 'accepte', p_jour, auth.uid(), p_jour, auth.uid())
    returning id into v_id;
  end if;
  return jsonb_build_object('acces_id', v_id, 'effet', v_effet);
end $$;
revoke all on function facturation.acces_relayer(uuid, text, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Les gestes publics.
-- ---------------------------------------------------------------------------------------------

create or replace function public.acces_proposer(p_cabinet uuid, p_client uuid, p_offre text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid;
  v_grille ref.offres;
  v_jour   date := plateforme.jour_de_la_plateforme();
begin
  if not app.has_org_role(p_cabinet, array['expert']) then
    raise exception 'refus.reserve.expert'
      using errcode = '42501';
  end if;
  if not exists (select 1 from identity.engagements e
                  where e.cabinet_org_id = p_cabinet and e.pme_org_id = p_client
                    and e.status = 'actif') then
    raise exception 'refus.mandat.hors_cabinet' using errcode = '42501';
  end if;
  -- Un relevé resté impayé passé le délai de la tour : plus de nouvelle attribution (D11).
  if exists (select 1 from facturation.retard_du_releve(p_cabinet) x
              where x.bloque_le <= v_jour) then
    raise exception 'refus.abonnement.releve_impaye' using errcode = 'check_violation';
  end if;
  -- La société s'est inscrite seule : son abonnement est le sien. Seule la comptabilité qui
  -- l'a invitée dans Malica peut lui en attribuer un (décision du 23 novembre 2026).
  if not facturation.comptabilite_a_invite(p_cabinet, p_client) then
    raise exception 'refus.abonnement.societe_inscrite_seule' using errcode = '42501';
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
  if exists (select 1 from facturation.licence_organisations lo
               join facturation.acces a on a.licence_id = lo.licence_id
              where lo.tenant_id = p_client and a.statut in ('accepte', 'actif')
                and a.canal = 'cabinet' and a.fin_demandee_le is null) then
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
$$;

create or replace function public.acces_repondre(p_acces uuid, p_accepte boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        facturation.acces;
  v_lic    uuid;
  v_rang_c smallint;
  v_rang_o smallint;
  v_offre  text;
  v_jour   date := plateforme.jour_de_la_plateforme();
  v_effet  text;
  v_statut text;
begin
  select * into v from facturation.acces where id = p_acces for update;
  if v.id is null or v.statut <> 'propose' then
    raise exception 'refus.abonnement.plus_en_attente' using errcode = '22023';
  end if;
  if not app.has_org_role(v.tenant_id, array['dirigeant']) then
    raise exception 'refus.reserve.dirigeant'
      using errcode = '42501';
  end if;
  select lo.licence_id into v_lic
    from facturation.licence_organisations lo where lo.tenant_id = v.tenant_id;
  if v_lic is null then
    raise exception 'refus.licence.absente' using errcode = 'P0002';
  end if;

  if not p_accepte then
    update facturation.acces
       set statut = 'termine', licence_id = v_lic, effet_du = v_jour,
           effet_au = v_jour, motif_fin = 'refus_client',
           repondu_le = v_jour, repondu_par = auth.uid()
     where id = p_acces;
    v_statut := 'termine';
  else
    -- R6, D6, D10 : une période qui couvre le jour (payée, prise en charge en entier, annuelle, ou
    -- l'essai) garde son payeur jusqu'à sa frontière. Sans période, la comptabilité paie dès ce jour.
    v_effet := facturation.prise_d_effet_de_la_comptabilite(v_lic, v_jour);
    if v_effet = 'frontiere' then
      update facturation.acces
         set statut = 'accepte', licence_id = v_lic,
             repondu_le = v_jour, repondu_par = auth.uid()
       where id = p_acces;
      v_statut := 'accepte';
    else
      update facturation.acces
         set statut = 'actif', licence_id = v_lic, effet_du = v_jour,
             repondu_le = v_jour, repondu_par = auth.uid()
       where id = p_acces;
      v_statut := 'actif';
      -- L'offre attribuée devient le forfait si elle est AU-DESSUS du forfait courant ; au-dessous,
      -- la société garde le sien et paie la différence (`periodes_v`). Seul l'effet immédiat le fait.
      select f.offre_code into v_offre
        from facturation.forfait_courant_v f where f.licence_id = v_lic;
      v_rang_c := (ref.offre_a(v_offre, v_jour)).rang;
      v_rang_o := (ref.offre_a(v.offre_code, v_jour)).rang;
      if v_rang_o > coalesce(v_rang_c, 0) then
        perform public.forfait_changer(v.offre_code, v.tenant_id, v_jour);
      end if;
    end if;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.tenant_id, auth.uid(),
          case when p_accepte then 'acces.accepte' else 'acces.refuse' end,
          'facturation', 'acces', p_acces,
          jsonb_build_object('cabinet', v.cabinet_tenant_id, 'effet', coalesce(v_effet, 'refus')));
  perform notif.emettre(v.cabinet_tenant_id, case when p_accepte then 'acces.accepte' else 'acces.refuse' end, jsonb_build_object('acces_id', p_acces, 'pme_org_id', v.tenant_id,
                             'client', (select name from identity.organizations where id = v.tenant_id),
                             'offre', v.offre_code));
  return jsonb_build_object('acces_id', p_acces, 'statut', v_statut,
                            'effet', coalesce(v_effet, 'refus'));
end
$$;

create or replace function public.acces_changer_offre(p_acces uuid, p_offre text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        facturation.acces;
  v_grille ref.offres;
  v_regle  ref.offres_par_canal;
  v_id     uuid;
  v_rang_a smallint;
  v_rang_o smallint;
  v_forfait text;
  v_nom    text;
  v_jour   date := plateforme.jour_de_la_plateforme();
  v_rel    jsonb;
begin
  select * into v from facturation.acces where id = p_acces for update;
  if v.id is null or v.canal <> 'cabinet'
     or not app.has_org_role(v.cabinet_tenant_id, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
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
    if v.statut = 'accepte' and v_grille.rang > v_rang_a
       and not facturation.comptabilite_a_invite(v.cabinet_tenant_id, v.tenant_id) then
      raise exception 'refus.abonnement.societe_inscrite_seule' using errcode = '42501';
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
  -- société : réservé à la comptabilité qui l'a invitée. Descendre ou arrêter reste possible.
  if v_rang_o > v_rang_a
     and not facturation.comptabilite_a_invite(v.cabinet_tenant_id, v.tenant_id) then
    raise exception 'refus.abonnement.societe_inscrite_seule' using errcode = '42501';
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
$$;

create or replace function public.acces_descente_repondre(p_descente uuid, p_accepte boolean)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  d        facturation.acces_descentes;
  v        facturation.acces;
  v_rel    jsonb;
  v_forfait text;
  v_jour   date := plateforme.jour_de_la_plateforme();
begin
  select * into d from facturation.acces_descentes where id = p_descente for update;
  if d.id is null or d.statut <> 'propose' then
    raise exception 'refus.abonnement.plus_en_attente' using errcode = '22023';
  end if;
  if not app.has_org_role(d.tenant_id, array['dirigeant']) then
    raise exception 'refus.reserve.dirigeant' using errcode = '42501';
  end if;
  select * into v from facturation.acces where id = d.acces_id for update;
  if v.statut <> 'actif' or v.fin_demandee_le is not null then
    update facturation.acces_descentes
       set statut = 'retiree', repondu_le = v_jour, repondu_par = auth.uid()
     where id = d.id;
    raise exception 'refus.abonnement.plus_en_attente' using errcode = '22023';
  end if;
  update facturation.acces_descentes
     set statut = case when p_accepte then 'acceptee' else 'refusee' end,
         repondu_le = v_jour, repondu_par = auth.uid()
   where id = d.id;
  if p_accepte then
    v_rel := facturation.acces_relayer(v.id, d.offre_code, v_jour);
    -- Effet immédiat (aucune période ne couvre le jour) : le forfait suit la comptabilité, sauf si le
    -- dirigeant avait monté à sa charge. À la frontière, le forfait ne bouge pas : la société paie la
    -- différence à partir de la frontière, ou descend elle-même (R3).
    if v_rel ->> 'effet' = 'immediat' then
      select f.offre_code into v_forfait
        from facturation.forfait_courant_v f where f.licence_id = v.licence_id;
      if v_forfait = v.offre_code then
        perform facturation.descente_possible(v.licence_id, d.offre_code);
        perform facturation.forfait_poser(v.licence_id, d.offre_code, v_jour);
      end if;
    end if;
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (d.tenant_id, auth.uid(),
          case when p_accepte then 'acces.descente_acceptee' else 'acces.descente_refusee' end,
          'facturation', 'acces_descentes', d.id,
          jsonb_build_object('cabinet', v.cabinet_tenant_id, 'offre', d.offre_code,
                             'effet', coalesce(v_rel ->> 'effet', 'refus')));
  perform notif.emettre(v.cabinet_tenant_id, case when p_accepte then 'acces.descente_acceptee' else 'acces.descente_refusee' end, jsonb_build_object('pme_org_id', d.tenant_id, 'offre', d.offre_code,
                             'client', (select name from identity.organizations where id = d.tenant_id)));
  return jsonb_build_object('descente_id', d.id,
                            'statut', case when p_accepte then 'acceptee' else 'refusee' end);
end
$$;

create or replace function public.acces_arreter(p_acces uuid)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v        facturation.acces;
  v_courante text;
  v_jour   date := plateforme.jour_de_la_plateforme();
  v_effet  text;
begin
  select * into v from facturation.acces where id = p_acces for update;
  if v.id is null or v.canal <> 'cabinet'
     or not app.has_org_role(v.cabinet_tenant_id, array['expert']) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  if v.statut not in ('propose', 'accepte', 'actif', 'suspendu') then
    raise exception 'refus.abonnement.plus_en_attente' using errcode = '22023';
  end if;
  update facturation.acces_descentes
     set statut = 'retiree', repondu_le = v_jour, repondu_par = auth.uid()
   where tenant_id = v.tenant_id and statut = 'propose';
  -- Une proposition, ou une prise en charge qui n'a pas encore pris effet : rien n'a commencé, elle
  -- tombe. Si elle remplaçait un accès actif, celui-ci s'en va de toute façon à sa frontière.
  if v.statut in ('propose', 'accepte') then
    update facturation.acces
       set statut = 'termine',
           effet_du = case when v.statut = 'propose' then v_jour end,
           effet_au = v_jour, motif_fin = 'retrait_cabinet'
     where id = v.id;
    update facturation.acces
       set fin_demandee_motif = 'retrait_cabinet'
     where tenant_id = v.tenant_id and statut = 'actif' and fin_demandee_le is not null
       and fin_demandee_motif is distinct from 'retrait_cabinet';
    return jsonb_build_object('acces_id', v.id, 'effet', 'retiree');
  end if;
  if v.fin_demandee_le is not null then
    -- Déjà en partance : l'arrêt annule le remplacement qui l'attendait, et le départ reste à la frontière.
    update facturation.acces
       set statut = 'termine', effet_au = v_jour, motif_fin = 'retrait_cabinet'
     where tenant_id = v.tenant_id and statut = 'accepte';
    update facturation.acces set fin_demandee_motif = 'retrait_cabinet' where id = v.id;
    v_effet := 'frontiere';
  else
    v_effet := case when v.statut = 'actif'
                    then facturation.prise_d_effet_de_la_comptabilite(v.licence_id, v_jour)
                    else 'immediat' end;
  end if;
  if v.fin_demandee_le is null then  -- sinon le départ est déjà posé à la frontière
    if v_effet = 'frontiere' then
      update facturation.acces
         set fin_demandee_le = v_jour, fin_demandee_motif = 'retrait_cabinet'
       where id = v.id;
    else
      update facturation.acces
         set statut = 'termine', effet_au = v_jour, motif_fin = 'retrait_cabinet'
       where id = v.id;
    end if;
  end if;
  -- L'alerte dit l'offre que le client garde, pas celle que la comptabilité couvrait : monté en
  -- Premium à sa charge, il continue en Premium (recette du 13 novembre, B6).
  select f.offre_code into v_courante
    from facturation.forfait_courant_v f where f.licence_id = v.licence_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.tenant_id, auth.uid(), 'acces.arrete', 'facturation', 'acces', v.id,
          jsonb_build_object('cabinet', v.cabinet_tenant_id, 'offre', coalesce(v_courante, v.offre_code),
                             'offre_couverte', v.offre_code, 'effet', v_effet));
  perform notif.emettre(v.tenant_id, 'acces.arrete', jsonb_build_object('acces_id', v.id, 'offre', coalesce(v_courante, v.offre_code),
                             'offre_couverte', v.offre_code,
                             'cabinet', (select name from identity.organizations where id = v.cabinet_tenant_id)));
  return jsonb_build_object('acces_id', v.id,
                            'effet', case when v_effet = 'frontiere' then 'frontiere' else 'rendu_au_dirigeant' end);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. Un accès accepté mais pas encore en effet tombe avec le mandat, ou l'archivage.
-- ---------------------------------------------------------------------------------------------

create or replace FUNCTION public.mandat_revoquer(p_tenant uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v record;
begin
  if not app.has_org_role(p_tenant, array['dirigeant']) then
    raise exception 'refus.reserve.dirigeant' using errcode = '42501';
  end if;
  if coalesce(btrim(p_motif), '') = '' then
    raise exception 'refus.mandat.motif_de_revocation' using errcode = '22023';
  end if;

  select e.id, e.cabinet_org_id
    into v
    from identity.engagements e
   where e.pme_org_id = p_tenant and e.status = 'actif'
   order by e.created_at desc
   limit 1
   for update;

  if v.id is null then
    raise exception 'refus.mandat.aucun_actif' using errcode = '22023';
  end if;

  update identity.engagements
     set status = 'termine', ends_on = current_date
   where id = v.id;

  -- L'abonnement attribué par ce cabinet passe à la PME, le jour même
  -- (décision du 20 octobre 2026) : l'accès se termine, la licence reste la
  -- sienne, le cabinet cesse d'être payeur. Une proposition en attente tombe.
  update facturation.acces a
     set statut = 'termine', effet_au = current_date, motif_fin = 'revocation_client'
   where a.tenant_id = p_tenant and a.cabinet_tenant_id = v.cabinet_org_id
     and a.statut in ('actif', 'suspendu');
  update facturation.acces a
     set statut = 'termine',
         licence_id = (select lo.licence_id from facturation.licence_organisations lo
                        where lo.tenant_id = p_tenant),
         effet_du = case when a.statut = 'propose' then current_date end,
         effet_au = current_date, motif_fin = 'revocation_client'
   where a.tenant_id = p_tenant and a.cabinet_tenant_id = v.cabinet_org_id
     and a.statut in ('propose', 'accepte');
  if found or exists (select 1 from facturation.acces a
                       where a.tenant_id = p_tenant and a.cabinet_tenant_id = v.cabinet_org_id
                         and a.effet_au = current_date and a.motif_fin = 'revocation_client') then
    -- La PME est avertie : son abonnement continue, à sa charge, au prix public.
    perform notif.emettre(p_tenant, 'acces.repris', jsonb_build_object('cabinet', (select name from identity.organizations where id = v.cabinet_org_id),
                               'offre', (select f.offre_code from facturation.forfait_courant_v f
                                           join facturation.licence_organisations lo on lo.licence_id = f.licence_id
                                          where lo.tenant_id = p_tenant)));
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_tenant, auth.uid(), 'engagement.revoque', 'identity', 'engagements', v.id,
          jsonb_build_object('cabinet_org_id', v.cabinet_org_id, 'motif', btrim(p_motif)));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v.cabinet_org_id, auth.uid(), 'engagement.revoque', 'identity', 'engagements', v.id,
          jsonb_build_object('pme_org_id', p_tenant, 'motif', btrim(p_motif)));

  perform notif.emettre(p_tenant, 'mandat.revoque', jsonb_build_object('engagement_id', v.id, 'motif', btrim(p_motif),
                             'cabinet', (select name from identity.organizations where id = v.cabinet_org_id),
                             'client', (select name from identity.organizations where id = p_tenant)));

  -- Le cabinet aussi l'apprend, chez LUI : la notification du dossier client
  -- lui devient invisible à l'instant où le mandat se termine.
  perform notif.emettre(v.cabinet_org_id, 'mandat.revoque', jsonb_build_object('engagement_id', v.id, 'motif', btrim(p_motif),
                             'pme_org_id', p_tenant,
                             'cabinet', (select name from identity.organizations where id = v.cabinet_org_id),
                             'client', (select name from identity.organizations where id = p_tenant)));

  return jsonb_build_object('id', v.id, 'statut', 'termine', 'le', current_date);
end
$function$;

create or replace FUNCTION public.plateforme_organisation_archiver(p_org uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_nom     text;
  v_kind    text;
  v_archive timestamptz;
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_mandat  record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.archivage.motif_requis' using errcode = '22023';
  end if;

  select o.name, o.kind, o.archived_at into v_nom, v_kind, v_archive
    from identity.organizations o where o.id = p_org for update;
  if v_nom is null or v_archive is not null then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;
  -- Une SOCIÉTÉ seulement (revue de #217). Un cabinet archivé garderait ses
  -- mandats, ses membres et l'accès de ses experts aux dossiers clients :
  -- sa sortie demande de rendre chaque mandat, ce que ce geste ne fait pas.
  if v_kind <> 'pme' then
    raise exception 'refus.organisation.pas_une_societe' using errcode = '22023';
  end if;
  -- Les factures Malica partent sous son nom : elle ne s'archive pas tant
  -- qu'elle est l'émetteur en vigueur.
  if exists (select 1 from facturation.emetteurs e
              where e.organisation_id = p_org
                and e.valide_des = (select max(x.valide_des) from facturation.emetteurs x
                                     where x.valide_des <= current_date)) then
    raise exception 'refus.organisation.emettrice' using errcode = '22023';
  end if;

  -- Le mandat actif se termine, et l'accès que son cabinet couvrait avec lui.
  for v_mandat in
    select e.id, e.cabinet_org_id from identity.engagements e
     where e.pme_org_id = p_org and e.status = 'actif' for update
  loop
    update identity.engagements set status = 'termine', ends_on = current_date
     where id = v_mandat.id;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                 object_id, payload)
    values (v_mandat.cabinet_org_id, auth.uid(), 'engagement.termine', 'identity', 'engagements',
            v_mandat.id, jsonb_build_object('pme_org_id', p_org, 'motif', v_motif,
                                            'par', 'archivage'));
  end loop;
  update facturation.acces a
     set statut = 'termine', effet_au = current_date, motif_fin = 'fin_engagement'
   where a.tenant_id = p_org and a.statut in ('actif', 'suspendu');
  -- Une proposition en attente tombe — si la société a une licence : un accès
  -- terminé en porte une (`acces_propose_sans_licence`). Sans licence, elle
  -- reste « proposée » sur une société archivée, que plus personne ne dirige
  -- ni ne voit (revue de #217) : rien ne la facture.
  update facturation.acces a
     set statut = 'termine',
         licence_id = lo.licence_id,
         effet_du = case when a.statut = 'propose' then current_date end,
         effet_au = current_date, motif_fin = 'fin_engagement'
    from facturation.licence_organisations lo
   where a.tenant_id = p_org and a.statut in ('propose', 'accepte') and lo.tenant_id = p_org;

  update identity.organizations
     set archived_at = now(), archived_reason = v_motif
   where id = p_org;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values (p_org, auth.uid(), 'organisation.archivee', 'identity', 'organizations', p_org,
          jsonb_build_object('nom', v_nom, 'motif', v_motif));

  return jsonb_build_object('organisation_id', p_org, 'archivee_le', now());
end
$function$;

commit;
