-- Le moteur de facturation ne se tait plus quand un prérequis manque ou qu'un périmètre est coupé (lot S1a,
-- audit des silences S12 ; règle R8 : aucun silence, chaque état bloqué a sa porte).
--
-- Cause. (1) `facturation_auto_regler(actif = true)` ouvrait sans vérifier qu'un émetteur, une série, une
-- fiscalité, une grille ou un fuseau existent ; (2) `paiement_montee_preparer` et `paiement_recharge_preparer`
-- rendaient `null` sans émetteur (« rien à payer ») : le service se rendait sans qu'aucune demande ne naisse ;
-- (3) un périmètre coupé ne se comptait nulle part.
--
-- Ce que pose cette migration :
--   1. `plateforme.facturation_prerequis_manquants()` : la liste nommée (emetteur, serie, fiscalite, grille,
--      fuseau) ; `facturation_auto_regler(actif = true)` refuse par `refus.facturation_auto.prerequis_manquant`
--      avec cette liste ; couper reste toujours possible ;
--   2. `paiement_montee_preparer` et `paiement_recharge_preparer` lèvent `refus.facturation.emetteur_absent`
--      quand le périmètre PME est ouvert ; périmètre fermé : comportement inchangé (la facturation est à l'arrêt) ;
--   3. la tour liste un périmètre coupé tandis que des licences/cabinets sont dus (familles `perimetre_coupe_pme` et `perimetre_coupe_cabinets`,
--      `montant` = leur nombre) ; `plateforme.facturation_rattraper` repasse ce que la coupure a laissé, par le
--      même passage que le robot (aucune logique dupliquée).
--
-- Fonctions partagées touchées, au plus petit changement : `plateforme.facturation_auto_regler` (un bloc de
-- refus avant l'insertion), `public.paiement_montee_preparer` et `public.paiement_recharge_preparer` (un refus
-- à la place d'un `null`), `plateforme.a_traiter_suite` (une union de plus).

begin;

create or replace function plateforme.facturation_prerequis_manquants()
 returns text[]
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_manque text[] := '{}';
begin
  if not exists (select 1 from facturation.emetteurs e where e.valide_des <= current_date) then
    v_manque := array_append(v_manque, 'emetteur');
  end if;
  if not exists (select 1 from plateforme.reglages_factures x where x.valide_des <= current_date) then
    v_manque := array_append(v_manque, 'serie');
  end if;
  begin
    perform facturation.fiscalite_en_vigueur(current_date);
  exception when others then
    v_manque := array_append(v_manque, 'fiscalite');
  end;
  if not exists (select 1 from ref.offres o where o.effective_from <= current_date) then
    v_manque := array_append(v_manque, 'grille');
  end if;
  begin
    perform plateforme.fuseau_de_la_plateforme();
  exception when others then
    v_manque := array_append(v_manque, 'fuseau');
  end;
  return v_manque;
end
$function$;
revoke all on function plateforme.facturation_prerequis_manquants() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION plateforme.facturation_auto_regler(p_perimetre text, p_actif boolean, p_rattrapage_mois integer, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id uuid;
  v_manque text[];
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_perimetre is null or p_actif is null or p_rattrapage_mois is null
     or p_motif is null or length(btrim(p_motif)) = 0 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  if p_perimetre not in ('cabinets', 'pme') then
    raise exception 'refus.facturation_auto.perimetre_inconnu' using errcode = '22023';
  end if;
  if p_rattrapage_mois < 1 then
    raise exception 'refus.facturation_auto.rattrapage_hors_bornes' using errcode = '22023';
  end if;
  -- Ouvrir sans prérequis, c'est facturer en silence rien du tout (audit des silences S12) : le refus
  -- nomme ce qui manque. Couper ne demande rien.
  if p_actif then
    v_manque := plateforme.facturation_prerequis_manquants();
    if cardinality(v_manque) > 0 then
      raise exception '%', app.refus_avec_valeurs('refus.facturation_auto.prerequis_manquant', 'liste',
                                                   array_to_string(v_manque, ','))
        using errcode = 'check_violation';
    end if;
  end if;
  insert into plateforme.reglages_facturation_auto
    (perimetre, actif, rattrapage_mois, motif, decide_par)
  values (p_perimetre, p_actif, p_rattrapage_mois, btrim(p_motif), auth.uid())
  returning id into v_id;
  return (select to_jsonb(r) - 'decide_par' - 'rang' from plateforme.reglages_facturation_auto r
           where r.id = v_id);
end
$function$;

CREATE OR REPLACE FUNCTION public.paiement_montee_preparer(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_id      uuid;
begin
  -- T8 : la licence du titulaire, sans hasard ; titulaire de plusieurs, il dit laquelle.
  v_licence := facturation.ma_licence(p_tenant);
  -- La porte, nommée (`schema.test.ts`) : dirigeant d'une société de la licence, ET son propriétaire principal.
  if v_licence is null
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = v_licence
                       and app.has_org_role(lo.tenant_id, array['dirigeant']))
     or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  -- Sans émetteur désigné, périmètre ouvert : rien ne se facturera, la montée se refuse, nommée, au lieu
  -- de dire « rien à payer » (audit des silences S12). Périmètre fermé : la facturation est à l'arrêt.
  if plateforme.facturation_auto_ouverte('pme')
     and not exists (select 1 from facturation.emetteurs e where e.valide_des <= current_date) then
    raise exception 'refus.facturation.emetteur_absent' using errcode = 'no_data_found';
  end if;
  -- Ce qui est dû est une demande à payer ; la facture naîtra au paiement.
  perform facturation.facturer_sur_le_champ(v_licence, null);
  select d.paiement_id into v_id from facturation.demande_due_ouverte(v_licence) d;
  if v_id is null then
    -- Une montée demandée et pas encore payée : le même paiement, jamais un second (T08 : une demande
    -- remplacée ou retirée n'est plus à payer, la vue le dit).
    select v.paiement_id into v_id
      from facturation.paiements_en_ligne_v v
     where v.licence_id = v_licence and v.objet = 'montee_demandee' and v.etat not in ('paye', 'remplace')
     order by v.cree_le desc limit 1;
  end if;
  if v_id is null then
    return null;   -- rien à payer maintenant.
  end if;
  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id);
end $function$;

CREATE OR REPLACE FUNCTION public.paiement_recharge_preparer(p_recharge uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r     record;
  v_ttc jsonb;
  v_id  uuid;
begin
  select x.* into r from facturation.recharges x where x.id = p_recharge;
  if r.id is null
     or not exists (select 1 from facturation.licence_organisations lo
                     where lo.licence_id = r.licence_id
                       and app.has_org_role(lo.tenant_id, array['dirigeant']))
     or not facturation.titulaire_de(r.licence_id) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if r.prix_ht <= 0 then
    return null;   -- offerte par la plateforme : rien à payer.
  end if;
  if not exists (select 1 from facturation.emetteurs e where e.valide_des <= r.achetee_le) then
    -- Périmètre ouvert : la recharge ne se livre pas gratuite, le refus se nomme (audit des silences S12).
    if plateforme.facturation_auto_ouverte('pme') then
      raise exception 'refus.facturation.emetteur_absent' using errcode = 'no_data_found';
    end if;
    return null;   -- périmètre fermé : la facturation est à l'arrêt.
  end if;

  select p.id into v_id from facturation.paiements_en_ligne p where p.recharge_id = r.id;
  if v_id is null then
    v_ttc := public.prix_ttc(r.prix_ht, r.achetee_le);
    insert into facturation.paiements_en_ligne
      (licence_id, objet, recharge_id, libelle, montant_ht, taux_tva, montant_tva, timbre,
       montant_ttc, devise, cree_par)
    values
      (r.licence_id, 'recharge', r.id,
       facturation.libelle_de_recharge(r.lectures, r.origine, r.achetee_le),
       r.prix_ht, (v_ttc ->> 'taux')::numeric, (v_ttc ->> 'tva')::numeric,
       (v_ttc ->> 'timbre')::numeric, (v_ttc ->> 'ttc')::numeric, v_ttc ->> 'devise', auth.uid())
    returning id into v_id;
  end if;

  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = v_id);
end
$function$;

create or replace function plateforme.facturation_rattraper(p_perimetre text, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_jour  date;
  v_res   jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_perimetre is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if p_perimetre not in ('cabinets', 'pme') then
    raise exception 'refus.facturation_auto.perimetre_inconnu' using errcode = '22023';
  end if;
  if not plateforme.facturation_auto_ouverte(p_perimetre) then
    raise exception 'refus.facturation_auto.perimetre_ferme' using errcode = 'check_violation';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- Le même passage que celui du robot : ce que la coupure a laissé se demande, rien ne se duplique.
  v_res := case p_perimetre when 'pme' then fabrique.facturation_des_pme(v_jour)
                            else fabrique.facturation_des_cabinets(v_jour) end;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (plateforme.organisation_de_la_plateforme(), auth.uid(), 'facturation.rattrapee', 'plateforme',
          'reglages_facturation_auto', null,
          jsonb_build_object('perimetre', p_perimetre, 'jour', v_jour, 'motif', v_motif,
                             'etat', v_res ->> 'etat'));
  return v_res;
end
$function$;
revoke all on function plateforme.facturation_rattraper(text, text) from public, anon;
grant execute on function plateforme.facturation_rattraper(text, text) to authenticated;

create or replace function plateforme.a_traiter_du_perimetre_coupe()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'perimetre_coupe_' || r.perimetre, r.id, null::uuid, k.n::numeric, null::text, r.decide_le,
         'refus.facturation_auto.perimetre_coupe'::text, 'plateforme.facturation_auto_regler'::text
    from (select distinct on (x.perimetre) x.*
            from plateforme.reglages_facturation_auto x
           order by x.perimetre, x.decide_le desc, x.rang desc) r
    cross join lateral (
      select case r.perimetre
               when 'pme' then (select count(distinct pv.licence_id)
                                  from facturation.payeurs_v pv
                                  join facturation.licences l on l.id = pv.licence_id and l.statut <> 'resiliee'
                                 where pv.payeur_type = 'titulaire' and pv.du <= current_date)
               else (select count(distinct pv.payeur_tenant_id)
                       from facturation.payeurs_v pv
                      where pv.payeur_type = 'cabinet' and pv.du <= current_date)
             end as n) k
   where not r.actif and k.n > 0
     -- Une coupure : le périmètre a été ouvert par une décision avant d'être refermé (jamais l'état initial).
     and exists (select 1 from plateforme.reglages_facturation_auto o
                  where o.perimetre = r.perimetre and o.actif and o.rang < r.rang)
$function$;
revoke all on function plateforme.a_traiter_du_perimetre_coupe() from public, anon, authenticated;

create or replace function plateforme.a_traiter_suite()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
  union all
  select * from plateforme.a_traiter_de_l_echeance_hors_fenetre()
  union all
  select * from plateforme.a_traiter_du_perimetre_coupe()
$function$;

commit;
