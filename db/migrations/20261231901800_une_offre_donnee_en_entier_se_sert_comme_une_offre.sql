-- Une offre donnée en entier (package ou essai) se sert, et se lit, comme une offre.
--
-- La tour donne une offre plus haute que celle du client : ses lectures, ses places et ses sociétés
-- suivaient déjà. L'application continuait pourtant de nommer l'offre du contrat, et les recharges
-- restaient fermées.
--
-- 1. `facturation.offre_servie` : l'offre donnée en entier qui court, si elle dépasse celle du contrat ;
--    sinon celle du contrat. Une durée offerte n'ajoute que des lectures : elle ne change pas l'offre.
-- 2. `public.mon_forfait` rend aussi `offre_servie`. `offre` reste celle du contrat, celle qui se paie.
-- 3. Les recharges s'ouvrent selon l'offre servie. À la fin du don, elles dorment, comme après une descente.
-- 4. De deux dons de la même offre, `offert_en_cours` dit celui qui la donne en entier.

begin;

create or replace function facturation.offre_servie(p_licence uuid)
returns text
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(
    (select g.offre_code
       from facturation.periodes_offertes_v g
      where g.licence_id = p_licence and g.capacite
        and g.du <= (select facturation.jour_de_la_plateforme_ou_null())
        and g.fin > (select facturation.jour_de_la_plateforme_ou_null())
        and (ref.offre_a(g.offre_code, g.du)).rang > (ref.offre_a(h.offre_code, h.offre_depuis)).rang
      order by (ref.offre_a(g.offre_code, g.du)).rang desc, g.fin desc
      limit 1),
    h.offre_code)
    from facturation.forfait_courant_v h
   where h.licence_id = p_licence
$function$;

revoke all on function facturation.offre_servie(uuid) from public;

create or replace function facturation.recharges_ouvertes(p_licence uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(o.recharges_permises, false)
         or coalesce((ref.offre_a(facturation.offre_servie(p_licence),
                                  (select facturation.jour_de_la_plateforme_ou_null()))).recharges_permises, false)
    from facturation.forfait_courant_v h
    cross join lateral ref.offre_a(h.offre_code, h.offre_depuis) o
   where h.licence_id = p_licence
$function$;

revoke all on function facturation.recharges_ouvertes(uuid) from public;

CREATE OR REPLACE FUNCTION facturation.offert_en_cours(p_licence uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with recursive offerts as (
    select v.du, v.fin, v.offre_code, v.nature, v.capacite,
           coalesce((ref.offre_a(v.offre_code, v.du)).rang, 0) as rang
      from facturation.periodes_offertes_v v
     where v.licence_id = p_licence and v.fin > facturation.jour_de_la_plateforme()
  ), premier as (
    select * from offerts o
     order by (o.du <= facturation.jour_de_la_plateforme()) desc,
              case when o.du > facturation.jour_de_la_plateforme() then o.du end, o.rang desc, o.capacite desc, o.fin desc
     limit 1
  ), suite as (
    select p.fin from premier p
    union
    select o.fin from suite s cross join premier p
      join offerts o on o.du <= s.fin and o.fin > s.fin
                    and o.capacite = p.capacite and o.offre_code is not distinct from p.offre_code
  )
  select jsonb_build_object('offre', p.offre_code, 'nature', p.nature, 'du', p.du,
                            'au', (select max(s.fin) from suite s) - 1,
                            'commence', p.du <= facturation.jour_de_la_plateforme())
    from premier p
$function$;

-- Une colonne de plus : la fonction se recrée, avec les mêmes droits.
drop function if exists public.mon_forfait(uuid);
CREATE FUNCTION public.mon_forfait(p_tenant uuid DEFAULT NULL::uuid)
 RETURNS TABLE(licence_id uuid, tenant_id uuid, offre text, statut text, lectures_droit integer, lectures_consommees integer, lectures_restantes integer, organisations integer, sieges_occupes integer, sieges_inclus integer, sieges_max integer, prix_mensuel_ht numeric, titulaire boolean, pris_en_charge_par text, offert jsonb, offre_servie text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_n       bigint;
  v_choisie record;
  v_proprietaire boolean;
begin
  -- 1. TITULAIRE : la ligne entière — sauf ce que la comptabilité paie pour lui.
  if p_tenant is null then
    select count(*), (array_agg(l.id))[1] into v_n, v_licence
      from facturation.licences l
     where l.titulaire = auth.uid();
  else
    select count(*), (array_agg(l.id))[1] into v_n, v_licence
      from facturation.licences l
      join facturation.licence_organisations lo on lo.licence_id = l.id
     where l.titulaire = auth.uid() and lo.tenant_id = p_tenant;
  end if;

  if v_n > 1 then
    raise exception
      'plusieurs licences pour ce titulaire : precisez l''organisation (public.mon_forfait(p_tenant))'
      using errcode = '21000';
  end if;

  if v_n = 1 then
    select p.offre_code, p.comptabilite, p.offre_depuis into v_choisie
      from facturation.prise_en_charge_de(v_licence) p;
    return query
      select v_licence, p_tenant,
             c.offre_code, c.statut, c.lectures_droit, c.lectures_consommees,
             c.lectures_restantes, c.organisations, c.sieges_occupes,
             c.sieges_inclus::integer, c.sieges_max::integer,
             case
               when v_choisie.offre_code is null then c.prix_mensuel_ht::numeric
               else nullif(greatest(
                      c.prix_mensuel_ht::numeric
                        - coalesce((ref.offre_a(v_choisie.offre_code, v_choisie.offre_depuis)).prix_mensuel_ht::numeric, 0),
                      0), 0)
             end,
             true,
             v_choisie.comptabilite,
             facturation.offert_en_cours(v_licence),
             facturation.offre_servie(v_licence)
        from facturation.consommation_v c
       where c.licence_id = v_licence;
    return;
  end if;

  -- 2. MEMBRE d'une organisation rattachée : le nom de l'offre et le compteur
  -- de lectures. Ce qui limite son travail le concerne ; ce que son employeur
  -- paie, non. Un membre de cabinet n'est membre que du cabinet : il ne lit
  -- pas le compteur de sa cliente.
  if p_tenant is null then
    select count(distinct lo.licence_id), (array_agg(distinct lo.licence_id))[1]
      into v_n, v_licence
      from facturation.licence_organisations lo
     where lo.tenant_id in (select app.member_orgs());
  else
    select count(distinct lo.licence_id), (array_agg(distinct lo.licence_id))[1]
      into v_n, v_licence
      from facturation.licence_organisations lo
     where lo.tenant_id = p_tenant
       and lo.tenant_id in (select app.member_orgs());
  end if;

  v_proprietaire := exists (
    select 1 from facturation.licence_organisations lo
     where lo.licence_id = v_licence and app.has_org_role(lo.tenant_id, array['dirigeant']));

  if v_n > 1 then
    raise exception
      'plusieurs licences pour ce membre : precisez l''organisation (public.mon_forfait(p_tenant))'
      using errcode = '21000';
  end if;

  if v_n = 1 then
    -- Un PROPRIÉTAIRE (dirigeant) qui n'est pas le titulaire — un co-propriétaire,
    -- ou l'ancienne titulaire après une transmission — lit aussi les comptes :
    -- sociétés et places. Aucun prix : ce que la licence coûte reste au
    -- titulaire (recette du 11 novembre 2026, 3.9 : « Utilisateurs — / — » et
    -- une offre à vendre alors que la société l'a déjà).
    return query
      select v_licence, p_tenant,
             c.offre_code, null::text, c.lectures_droit, c.lectures_consommees,
             c.lectures_restantes,
             case when v_proprietaire then c.organisations end,
             case when v_proprietaire then c.sieges_occupes end,
             case when v_proprietaire then c.sieges_inclus::integer end,
             case when v_proprietaire then c.sieges_max::integer end,
             null::numeric, false, null::text,
             case when v_proprietaire then facturation.offert_en_cours(v_licence) end,
             facturation.offre_servie(v_licence)
        from facturation.consommation_v c
       where c.licence_id = v_licence;
  end if;

  return;
end
$function$;
revoke all on function public.mon_forfait(uuid) from public;
grant execute on function public.mon_forfait(uuid) to authenticated;

CREATE OR REPLACE FUNCTION public.recharge_acheter(p_code text, p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_permis  boolean;
  v_id      uuid;
begin
  if p_tenant is not null and not app.has_org_role(p_tenant, array['dirigeant']) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  v_licence := facturation.ma_licence(p_tenant);
  if v_licence is null then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;

  v_permis := facturation.recharges_ouvertes(v_licence);
  if not coalesce(v_permis, false) then
    raise exception 'refus.recharge.offre_sans_recharge' using errcode = 'check_violation',
      hint = 'Le Basic ne prend pas de recharge : passer au Solo ou au-dessus.';
  end if;

  -- Payer d'avance (25 novembre 2026) : une recharge payante ne s'achète que si elle peut
  -- se payer tout de suite (un émetteur désigné) ; sinon, rien n'est réservé.
  if (ref.recharge_a(p_code, (select plateforme.jour_de_la_plateforme()))).prix_ht > 0
     and not exists (select 1 from facturation.emetteurs e where e.valide_des <= (select plateforme.jour_de_la_plateforme())) then
    raise exception 'refus.recharge.paiement_indisponible' using errcode = 'check_violation';
  end if;
  v_id := facturation.recharge_inscrire(v_licence, p_code, 'achat', auth.uid());
  return (select to_jsonb(r) from facturation.recharges_v r where r.recharge_id = v_id);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.recharge_automatique_inoperante(p_licence uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage record;
  v_permis  boolean;
begin
  select * into v_reglage
    from facturation.recharge_automatique a
   where a.licence_id = p_licence
   order by a.decide_le desc, a.id desc
   limit 1;
  if v_reglage.id is null or not v_reglage.active or not facturation.licence_ouverte(p_licence) then
    return null;
  end if;
  if not facturation.debit_automatique_ouvert() then
    return 'refus.recharge.automatique_sans_debit';
  end if;
  v_permis := facturation.recharges_ouvertes(p_licence);
  if not coalesce(v_permis, false) then
    return 'refus.recharge.offre_sans_recharge';
  end if;
  if (ref.recharge_a(v_reglage.recharge_code, (select plateforme.jour_de_la_plateforme()))).code is null then
    return 'refus.recharge.palier_inconnu';
  end if;
  return null;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.recharge_automatique_possible(p_licence uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage record;
  v_palier  ref.recharges;
  v_depense numeric;
  v_permis  boolean;
begin
  select * into v_reglage
    from facturation.recharge_automatique a
   where a.licence_id = p_licence
   order by a.decide_le desc, a.id desc
   limit 1;
  if v_reglage.id is null or not v_reglage.active then
    return null;
  end if;
  -- Payer d'avance (25 novembre 2026) : une recharge automatique se paie par un débit
  -- automatique, que le prestataire n'ouvre pas encore (D4). Jusque-là, elle ne s'achète pas.
  if not facturation.debit_automatique_ouvert() then
    return null;
  end if;

  v_permis := facturation.recharges_ouvertes(p_licence);
  if not coalesce(v_permis, false) then
    return null;
  end if;

  v_palier := ref.recharge_a(v_reglage.recharge_code, (select plateforme.jour_de_la_plateforme()));
  if v_palier.code is null then
    return null;
  end if;

  select coalesce(sum(r.prix_ht), 0) into v_depense
    from facturation.recharges r
   where r.licence_id = p_licence and r.origine = 'automatique'
     and r.achetee_le >= date_trunc('month', (select plateforme.jour_de_la_plateforme()))::date;

  if v_depense + v_palier.prix_ht > v_reglage.plafond_mois_ht then
    return null;
  end if;
  return v_palier.code;
end
$function$;

create or replace view facturation.recharges_v with (security_invoker = true) as
 SELECT r.id AS recharge_id,
    r.licence_id,
    r.recharge_code,
    r.lectures,
    r.prix_ht,
    r.achetee_le,
    NULLIF(r.expire_le, 'infinity'::date) AS expire_le,
    r.origine,
    ((r.lectures - COALESCE(u.n, (0)::bigint)))::integer AS restantes,
    ((NOT ech.expiree) AND (COALESCE(o.recharges_permises, false) OR don.recharges_permises) AND pay.payee AND (NOT av.annulee)) AS utilisable,
    ((NOT ech.expiree) AND (NOT (COALESCE(o.recharges_permises, false) OR don.recharges_permises)) AND (NOT av.annulee)) AS gelee,
    ech.expiree,
    pay.payee,
    (rt.recharge_id IS NOT NULL) AS retiree,
    av.annulee
   FROM (((((((facturation.recharges r
     LEFT JOIN facturation.recharges_retirees rt ON ((rt.recharge_id = r.id)))
     LEFT JOIN LATERAL ( SELECT count(*) AS n
           FROM facturation.lectures l
          WHERE (l.recharge_id = r.id)) u ON (true))
     LEFT JOIN LATERAL ( SELECT ((r.expire_le < CURRENT_DATE) AND ((ref.recharge_a(r.recharge_code, CURRENT_DATE)).validite_mois IS NOT NULL)) AS expiree) ech ON (true))
     LEFT JOIN LATERAL ( SELECT (EXISTS ( SELECT 1
                   FROM (facturation.facture_recharges fr
                     JOIN facturation.factures f ON ((f.id = fr.facture_id)))
                  WHERE ((fr.recharge_id = r.id) AND (NOT facturation.facture_vivante(f.id))))) AS annulee) av ON (true))
     LEFT JOIN LATERAL ( SELECT ((rt.recharge_id IS NULL) AND (((r.prix_ht)::numeric <= (0)::numeric) OR (EXISTS ( SELECT 1
                   FROM ((facturation.paiements_en_ligne p
                     JOIN facturation.paiement_evenements e ON (((e.paiement_id = p.id) AND (e.etat = 'paye'::text))))
                     JOIN facturation.prestataires_paiement pp ON (((pp.code = e.prestataire) AND pp.fait_entrer_argent)))
                  WHERE (p.recharge_id = r.id))) OR (EXISTS ( SELECT 1
                   FROM ((facturation.paiements_en_ligne p
                     JOIN facturation.reglement_membres m ON ((m.membre_id = p.id)))
                     JOIN facturation.reglements_regles g ON ((g.reglement_id = m.reglement_id)))
                  WHERE (p.recharge_id = r.id))) OR ((NOT (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                  WHERE (p.recharge_id = r.id)))) AND (EXISTS ( SELECT 1
                   FROM (facturation.facture_recharges fr
                     JOIN facturation.encours_v ev ON ((ev.facture_id = fr.facture_id)))
                  WHERE ((fr.recharge_id = r.id) AND (ev.etat = 'payee'::text))))))) AS payee) pay ON (true))
     LEFT JOIN facturation.forfait_courant_v h ON ((h.licence_id = r.licence_id)))
     LEFT JOIN LATERAL ref.offre_a(h.offre_code, h.offre_depuis) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses) ON (true))
     LEFT JOIN LATERAL ( SELECT (EXISTS ( SELECT 1
                   FROM (facturation.periodes_offertes_v g
                     CROSS JOIN LATERAL ref.offre_a(g.offre_code, g.du) og)
                  WHERE ((g.licence_id = r.licence_id) AND g.capacite AND og.recharges_permises
                    AND (g.du <= ( SELECT plateforme.jour_de_la_plateforme())) AND (g.fin > ( SELECT plateforme.jour_de_la_plateforme()))))) AS recharges_permises) don ON (true);

commit;
