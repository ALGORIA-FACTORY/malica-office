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
-- 5. Pendant le don, le client peut choisir de garder cette offre : rien à payer d'ici là, elle devient
--    celle du contrat au premier jour à payer. Un don arrêté par la tour emporte ce choix.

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
comment on function public.mon_forfait(uuid) is
  'Le forfait de l''appelant POUR UNE ORGANISATION. Titulaire : la ligne entière, sauf ce que la comptabilité paie pour lui — sous prise en charge, `prix_mensuel_ht` est le seul complément qu''il paie lui-même. Membre d''une organisation rattachée : le nom de l''offre et le compteur de lectures, le reste à null. Sans organisation, elle répond s''il n''y a qu''une réponse possible, et lève sinon. Un AFFICHAGE : la décision d''une lecture se prend dans `lecture_autorisee`. `offert` : ce que la plateforme donne en ce moment ou bientôt (offre, dates). `offre_servie` : l''offre qui sert aujourd''hui, donnée en entier ou celle du contrat.';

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

-- Le premier jour à payer si le client garde l'offre qu'on lui donne en entier ; vide si elle ne lui est
-- pas donnée jusqu'à ce jour (une période payée ou une durée offerte la dépasse).
create or replace function facturation.suite_du_don(p_licence uuid, p_offre text)
returns date
language sql
stable security definer
set search_path to ''
as $function$
  select s.le
    from (select facturation.jour_de_la_plateforme_ou_null() as jour) j
    cross join lateral (
      select facturation.offert_a_la_suite(
               p_licence,
               greatest(j.jour, (facturation.periode_payee_d_avance(p_licence, j.jour)).fin),
               j.jour) as le) s
   where not facturation.essai_ouvert(p_licence)
     and facturation.offre_servie(p_licence) = p_offre
     and p_offre <> (select f.offre_code from facturation.forfait_courant_v f where f.licence_id = p_licence)
     and exists (select 1 from facturation.periodes_offertes_v g
                  where g.licence_id = p_licence and g.capacite and g.offre_code = p_offre
                    and g.du < s.le and g.fin >= s.le)
$function$;
revoke all on function facturation.suite_du_don(uuid, text) from public;

CREATE OR REPLACE FUNCTION public.forfait_demander(p_offre text, p_tenant uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_courant text;
  v_auto    boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date := facturation.jour_de_la_plateforme_ou_null();
  v_devis   jsonb;
  v_sim     jsonb;
  v_libelle text;
  v_programmee jsonb;
  v_suite   date;
begin
  select c.offre_code into v_courant
    from facturation.forfait_courant_v c where c.licence_id = v_licence;

  -- EN ESSAI : passer à l'abonnement se paie d'abord, quelle que soit l'offre. L'essai se clôt au
  -- paiement, pas avant ; la première période commence le jour de la demande (D1).
  if facturation.essai_ouvert(v_licence) then
    if not facturation.emetteur_en_vigueur() then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    if not v_auto then
      raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
    end if;
    v_devis := facturation.devis_de_periode(v_licence, 'conversion_essai', v_jour,
                                            jsonb_build_object('offre', p_offre, 'ancre', v_jour));
    if v_devis ? 'rien' then
      raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
    end if;
    return facturation.montee_demandee_ouvrir(
      v_licence, p_tenant, v_devis,
      facturation.libelle_d_abonnement(p_offre, v_jour, (v_devis -> 'periode' ->> 'au_exclu')::date - 1),
      auth.uid(), null, 0);
  end if;

  -- Une descente ne se paie pas : elle attend la fin de la période payée (CGV, art. 8, règle 3).
  if v_licence is null or v_courant is null
     or (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang is null
     or (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang <= (ref.offre_a(v_courant, plateforme.jour_de_la_plateforme())).rang then
    if v_licence is not null and v_courant is not null
       and (ref.offre_a(p_offre, plateforme.jour_de_la_plateforme())).rang is not null then
      v_programmee := facturation.descente_programmer(v_licence, p_offre, p_tenant);
      if v_programmee is not null then
        -- Sans période payée en cours, la descente s'est appliquée d'elle-même (période due à l'offre
        -- basse) : l'offre a changé, et ce qui est dû se paie au nouveau prix.
        if coalesce((v_programmee ->> 'applique')::boolean, false) then
          return jsonb_build_object('change', true, 'paiement', public.paiement_montee_preparer(p_tenant));
        end if;
        return jsonb_build_object('change', false, 'paiement', null, 'descente', v_programmee);
      end if;
    end if;
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', public.paiement_montee_preparer(p_tenant));
  end if;

  -- Une montée annule la descente qui attendait l'échéance : le client a changé d'avis.
  perform facturation.descente_annuler_pour(v_licence, 'montee');

  -- Rien que la société paie elle-même (sa comptabilité la prend entièrement en charge) : l'offre
  -- s'ouvre tout de suite.
  if (select m.prix_mensuel_ht from public.mes_offres(p_tenant) m where m.code = p_offre) is null then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;

  -- Aucun paiement possible : aucune montée gratuite (20261231150000), et aucune montée silencieuse.
  if not facturation.emetteur_en_vigueur() then
    raise exception 'refus.forfait.paiement_indisponible' using errcode = 'check_violation';
  end if;
  -- Le périmètre des sociétés est coupé : la montée ne se paie nulle part, elle se refuse (nommée).
  if not v_auto then
    raise exception 'refus.forfait.perimetre_coupe' using errcode = 'check_violation';
  end if;
  -- D12 : une résiliation programmée refuse la montée, qui la contredirait.
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = v_licence and r.statut = 'programmee') then
    raise exception 'refus.forfait.resiliation_programmee' using errcode = 'check_violation';
  end if;

  -- Les refus du changement (la porte, l'empêchement) se disent AVANT de faire payer.
  begin
    perform public.forfait_changer(p_offre, p_tenant);
    raise exception using errcode = 'MLM01';
  exception when sqlstate 'MLM01' then
    null;
  end;

  -- L'offre lui est donnée en entier en ce moment : la garder ne se paie pas aujourd'hui. Elle devient
  -- celle du contrat au premier jour à payer, et se règle comme un renouvellement.
  v_suite := facturation.suite_du_don(v_licence, p_offre);
  if v_suite is not null then
    insert into facturation.descentes_programmees (licence_id, offre_code, effet_le, demandee_par)
    values (v_licence, p_offre, v_suite, auth.uid());
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (coalesce(p_tenant, facturation.societe_facturee(v_licence)), auth.uid(),
            'forfait.suite_programmee', 'facturation', 'licences', v_licence,
            jsonb_build_object('avant', v_courant, 'offre', p_offre, 'effet_le', v_suite));
    return jsonb_build_object('change', false, 'paiement', null,
                              'descente', jsonb_build_object('offre', p_offre, 'le', v_suite));
  end if;

  v_devis := facturation.devis_de_periode(v_licence, 'montee', v_jour,
                                          jsonb_build_object('offre', p_offre));
  if v_devis ? 'rien' then
    perform public.forfait_changer(p_offre, p_tenant);
    return jsonb_build_object('change', true, 'paiement', null);
  end if;
  v_libelle := 'Passage ' || initcap(v_courant) || ' → ' || initcap(p_offre)
    || ' — du ' || to_char((v_devis -> 'periode' ->> 'du')::date, 'DD/MM/YYYY')
    || ' au ' || to_char((v_devis -> 'periode' ->> 'au_exclu')::date - 1, 'DD/MM/YYYY');
  return facturation.montee_demandee_ouvrir(v_licence, p_tenant, v_devis, v_libelle, auth.uid(),
                                            null, 0);
end $function$;

CREATE OR REPLACE FUNCTION public.montee_devis(p_offre text, p_tenant uuid DEFAULT NULL::uuid, p_le date DEFAULT NULL::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  v_avant   facturation.forfait_historique;
  v_ouvert  boolean := plateforme.facturation_auto_ouverte('pme');
  v_jour    date;
  v_devis   jsonb;
  v_plein   numeric;
  v_rang_a  smallint;
  v_rang_o  smallint;
begin
  -- Le jour de la PLATEFORME est celui du fuseau de l'émetteur ; sans émetteur, ALGORIA ne facture
  -- pas encore : le devis se tait au lieu d'échouer (pilote du 16 novembre 2026).
  v_jour := plateforme.jour_de_la_plateforme();
  p_le := coalesce(p_le, v_jour);
  if v_licence is null then
    return null;   -- seul le propriétaire principal paie : il est le seul à qui on chiffre.
  end if;
  select h.* into v_avant from facturation.forfait_historique h
   where h.licence_id = v_licence and h.effet_au is null;
  v_rang_a := (ref.offre_a(v_avant.offre_code, p_le)).rang;
  v_rang_o := (ref.offre_a(p_offre, p_le)).rang;
  if v_avant.id is null or v_rang_o is null or v_rang_o <= v_rang_a then
    return null;   -- une descente ne se paie pas.
  end if;
  select m.prix_ttc into v_plein from public.mes_offres(p_tenant, p_le) m where m.code = p_offre;
  if not v_ouvert or not exists (select 1 from facturation.emetteurs em where em.valide_des <= p_le) then
    return jsonb_build_object('offre', p_offre, 'prix_plein_ttc', v_plein);
  end if;
  if facturation.suite_du_don(v_licence, p_offre) is not null then
    return jsonb_build_object('offre', p_offre, 'rien_a_regler', true, 'prix_plein_ttc', v_plein,
                              'continue_le', facturation.suite_du_don(v_licence, p_offre));
  end if;
  v_devis := facturation.devis_de_periode(v_licence, 'montee', p_le, jsonb_build_object('offre', p_offre));
  if v_devis ? 'rien' then
    return jsonb_build_object('offre', p_offre, 'rien_a_regler', true, 'prix_plein_ttc', v_plein);
  end if;
  return jsonb_build_object(
    'offre', p_offre,
    'ecart_mensuel_ht', null,
    'rien_a_regler', false,
    'du', v_devis -> 'periode' ->> 'du',
    'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
    'jours_restants', (v_devis -> 'deduction' ->> 'jours_restants')::int,
    'jours_du_mois', (v_devis -> 'deduction' ->> 'jours_du_cycle')::int,
    'prix_cycle_ht', (v_devis ->> 'prix_cycle_ht')::numeric,
    'deduction_ht', (v_devis -> 'deduction' ->> 'vnu')::numeric,
    'a_regler_ht', (v_devis ->> 'ht')::numeric,
    'a_regler_tva', (v_devis ->> 'tva')::numeric,
    'timbre', (v_devis ->> 'timbre')::numeric,
    'a_regler_ttc', (v_devis ->> 'ttc')::numeric,
    'devise', v_devis ->> 'devise',
    'prix_plein_ttc', v_plein);
end $function$;

CREATE OR REPLACE FUNCTION plateforme.offert_arreter(p_licence uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  v_jour   date := facturation.jour_de_la_plateforme();
  v_tenant uuid;
  v_au     date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  -- Un essai prolongé a été annoncé à son client : rien ne le raccourcit.
  if facturation.essai_ouvert(p_licence) then
    raise exception 'refus.avantage.essai_ne_se_raccourcit_pas' using errcode = 'check_violation';
  end if;
  v_au := facturation.offert_jusqu_au(p_licence);
  if v_au is null or v_au <= v_jour then
    raise exception 'refus.avantage.rien_a_arreter' using errcode = 'check_violation';
  end if;
  insert into facturation.periodes_offertes_closes (periode_id, le, cause, clos_par)
  select o.id, greatest(o.du, v_jour), 'arret', auth.uid()
    from facturation.periodes_offertes_v o
   where o.licence_id = p_licence and o.fin > v_jour
  on conflict (periode_id) do nothing;
  -- Le client avait choisi de garder l'offre donnée à la fin du don : sans don, ce choix tombe.
  update facturation.descentes_programmees d
     set statut = 'annulee', traitee_le = now(), motif_fin = 'don_arrete'
    from facturation.forfait_courant_v f
   where d.licence_id = p_licence and d.statut = 'programmee' and f.licence_id = d.licence_id
     and (ref.offre_a(d.offre_code, v_jour)).rang > (ref.offre_a(f.offre_code, v_jour)).rang;
  insert into plateforme.interventions (licence_id, acte, motif, effet_du)
  values (p_licence, 'periode_offerte_arretee', v_motif, v_jour);
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.offert_arrete', 'facturation', 'licences', p_licence,
            jsonb_build_object('le', v_jour, 'au_avant', v_au - 1, 'motif', v_motif));
  end if;
  return jsonb_build_object('le', v_jour, 'au_avant', v_au - 1);
end
$function$;

-- Le don gardé se prolonge : le choix du client attend la nouvelle fin.
create or replace function facturation.la_suite_attend_la_fin_du_don()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
begin
  update facturation.descentes_programmees d
     set effet_le = new.au_exclu
   where d.licence_id = new.licence_id and d.statut = 'programmee' and d.offre_code = new.offre_code
     and new.du <= d.effet_le and new.au_exclu > d.effet_le;
  return null;
end
$function$;
revoke all on function facturation.la_suite_attend_la_fin_du_don() from public;
drop trigger if exists la_suite_attend_la_fin_du_don on facturation.periodes_offertes;
create trigger la_suite_attend_la_fin_du_don after insert on facturation.periodes_offertes
  for each row when (new.nature <> 'duree') execute function facturation.la_suite_attend_la_fin_du_don();

commit;
