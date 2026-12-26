-- Une offre donnée a ses dates, et le temps d'avant reste à payer (26 décembre 2026).
--
-- Cause. Une durée offerte suivait toujours ce qui était payé : la règle lisait le dernier jour offert
-- comme la frontière, sans regarder son premier jour. Une offre donnée « du… au… » plus tard aurait
-- donc rendu gratuit tout le temps qui la précède.
--
-- La règle.
-- 1. `facturation.offert_a_la_suite` : les jours offerts ne repoussent l'échéance que s'ils ont
--    commencé, ou s'ils touchent ce qui est déjà couvert. Un trou reste à payer.
-- 2. `nature` dit ce qui est donné : `duree` (l'offre du client, sans payer), `package` ou `essai` (une
--    offre complète, à dates fixes). Un package peut courir par-dessus une période payée : ce qui est
--    payé ne change pas.
-- 3. Un package ne bouge pas quand le client paie. Ses jours gratuits que la période payée recouvre
--    suivent, à l'offre du client : ni perdus, ni doublés.
--
-- REJEU (R11) : les fonctions et les vues sont remplacées ; aucune donnée de référence datée du jour.

begin;

-- ---------------------------------------------------------------- 1. ce qui est donné
alter table facturation.periodes_offertes
  add column nature text not null default 'duree' check (nature in ('duree', 'package', 'essai'));
alter table facturation.periodes_offertes
  add constraint periodes_offertes_package_nomme check (nature = 'duree' or offre_code is not null);
comment on column facturation.periodes_offertes.nature is
  'duree : des jours sans payer ; package, essai : une offre complète (lectures, places, sociétés) à dates fixes.';
grant select (nature) on facturation.periodes_offertes to authenticated;

create or replace view facturation.periodes_offertes_v with (security_invoker = true) as
  select p.id, p.licence_id, p.du, least(p.au_exclu, coalesce(c.le, p.au_exclu)) as fin, p.offre_code,
         p.nature, p.nature <> 'duree' as capacite
    from facturation.periodes_offertes p
    left join facturation.periodes_offertes_closes c on c.periode_id = p.id
   where c.le is null or c.le > p.du;

-- ---------------------------------------------------------------- 2. l'échéance, repoussée ou non
create function facturation.offert_a_la_suite(p_licence uuid, p_fin date, p_jour date)
 returns date
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_fin  date := p_fin;
  v_plus date;
begin
  -- Le premier jour à payer après p_fin, lu au jour p_jour : une fenêtre commencée compte, une
  -- fenêtre à venir seulement si rien ne la sépare de ce qui est couvert.
  loop
    select max(o.fin) into v_plus
      from facturation.periodes_offertes_v o
     where o.licence_id = p_licence and o.fin > v_fin and (o.du <= v_fin or o.du <= p_jour);
    exit when v_plus is null;
    v_fin := v_plus;
  end loop;
  return v_fin;
end
$function$;
revoke all on function facturation.offert_a_la_suite(uuid, date, date) from public, anon, authenticated;

create or replace function facturation.offertes_decaler(p_licence uuid, p_du date, p_au date)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r       record;
  v_suite date := p_au;
  v_reste integer;
  v_libre date;
  g       record;
begin
  -- Une période payée [p_du, p_au[ vient de s'ouvrir. Les jours d'un package qu'elle recouvre et que le
  -- client n'avait pas déjà payés (la période remplacée lui est déduite) se comptent d'abord.
  select greatest(p_du, max(av.au_exclu)) into v_libre
    from facturation.periodes_payees p
    left join facturation.periodes_payees av on av.id = p.remplace_id
   where p.licence_id = p_licence and p.du = p_du and p.au_exclu = p_au;
  select count(*)::integer as jours, min(x.id::text)::uuid as id into g
    from generate_series(v_libre, p_au - 1, interval '1 day') j(jour)
    cross join lateral (
      select v.id from facturation.periodes_offertes_v v
       where v.licence_id = p_licence and v.capacite and v.du <= j.jour and v.fin > j.jour
       order by v.du, v.id limit 1) x
   where not exists (select 1 from facturation.periodes_offertes_v v
                      where v.licence_id = p_licence and not v.capacite
                        and v.du <= j.jour and v.fin > j.jour);
  -- Une durée offerte se retrouve à la suite, ni perdue ni doublée ; un trou plus loin reste un trou.
  for r in
    select v.id, v.du, v.fin, p.offre_code, p.motif, p.accorde_par, p.accorde_le
      from facturation.periodes_offertes_v v
      join facturation.periodes_offertes p on p.id = v.id
     where v.licence_id = p_licence and v.fin > p_du and not v.capacite
     order by v.du, v.id
  loop
    v_reste := r.fin - greatest(r.du, p_du);
    if r.du < v_suite then
      insert into facturation.periodes_offertes_closes (periode_id, le, cause, clos_par)
      values (r.id, greatest(r.du, p_du), 'report', auth.uid());
      insert into facturation.periodes_offertes
        (licence_id, du, au_exclu, offre_code, motif, accorde_par, accorde_le, reporte_de)
      values (p_licence, v_suite, v_suite + v_reste, r.offre_code, r.motif, r.accorde_par,
              r.accorde_le, r.id);
      v_suite := v_suite + v_reste;
    else
      v_suite := r.fin;
    end if;
  end loop;
  -- Le package garde ses dates ; ses jours recouverts suivent, à l'offre du client.
  if g.jours > 0 then
    v_suite := facturation.offert_a_la_suite(p_licence, p_au, p_du);
    insert into facturation.periodes_offertes
      (licence_id, du, au_exclu, motif, accorde_par, accorde_le, reporte_de)
    select p_licence, v_suite, v_suite + g.jours, p.motif, p.accorde_par, p.accorde_le, p.id
      from facturation.periodes_offertes p where p.id = g.id;
  end if;
end
$function$;

-- ---------------------------------------------------------------- 3. ce qui se lit
create or replace view facturation.periodes_v with (security_invoker = true) as
 WITH bornes AS (
         SELECT h_1.licence_id,
            h_1.effet_du AS jour
           FROM facturation.forfait_historique h_1
        UNION
         SELECT h_1.licence_id,
            h_1.effet_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.effet_au IS NOT NULL
        UNION
         SELECT h_1.licence_id,
            h_1.garde_jusqu_au
           FROM facturation.forfait_historique h_1
          WHERE h_1.garde_jusqu_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_du
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_du IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.effet_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.effet_au IS NOT NULL
        UNION
         SELECT a.licence_id,
            a.franchise_jusqu_au
           FROM facturation.acces a
          WHERE a.licence_id IS NOT NULL AND a.franchise_jusqu_au IS NOT NULL
        UNION
         SELECT e.licence_id,
            e.debut
           FROM facturation.essais e
        UNION
         SELECT e.licence_id,
            e.converti_le
           FROM facturation.essais e
          WHERE e.converti_le IS NOT NULL
        UNION
         SELECT x.licence_id,
            x.le
           FROM facturation.service_de_licence x
        UNION
         SELECT g_1.licence_id,
            g_1.du
           FROM facturation.periodes_offertes_v g_1
        UNION
         SELECT g_1.licence_id,
            g_1.fin
           FROM facturation.periodes_offertes_v g_1
        ), segments AS (
         SELECT b.licence_id,
            b.jour AS du,
            lead(b.jour) OVER (PARTITION BY b.licence_id ORDER BY b.jour) AS au_exclu
           FROM bornes b
        )
 SELECT s.licence_id,
    s.du,
    s.au_exclu,
    s.au_exclu - 1 AS au,
    l.titulaire,
    l.origine,
    l.origine_cabinet,
    h.id AS forfait_id,
    COALESCE(g.offre_code, h.offre_code) AS offre_code,
    COALESCE(g.offre_depuis, h.offre_depuis) AS offre_depuis,
    h.canal,
    h.motif AS forfait_motif,
    o.libelle AS offre_libelle,
    o.rang AS offre_rang,
    p.organisations,
    p.sieges_occupes,
    o.prix_mensuel_ht AS prix_offre_ht,
    t.prix_total_ht,
    ca.acces_id,
    ca.acces_reference,
    ca.reference_vivante,
    ca.cabinet_tenant_id,
    ca.acces_offre_code,
    ca.plancher_rang,
    ca.plancher_offre_code,
        CASE
            WHEN COALESCE(ns.arret, false) OR po.id IS NOT NULL THEN 0::numeric
            ELSE LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_cabinet_ht,
        CASE
            WHEN es.licence_id IS NOT NULL OR COALESCE(ns.arret, false) OR po.id IS NOT NULL THEN 0::numeric
            ELSE t.prix_total_ht::numeric - LEAST(COALESCE(ca.base_cabinet, 0::numeric), t.prix_total_ht::numeric)
        END::app.money_t AS part_pme_ht,
    COALESCE(ca.vivants, 0::bigint) > 0 OR l.titulaire IS NOT NULL AS facturable,
    es.licence_id IS NOT NULL AS en_essai,
    COALESCE(ns.arret, false) AS non_servi
   FROM segments s
     JOIN facturation.licences l ON l.id = s.licence_id
     JOIN facturation.forfait_historique h ON h.licence_id = s.licence_id AND h.effet_du <= s.du AND (h.effet_au IS NULL OR h.effet_au > s.du)
     LEFT JOIN facturation.forfait_historique g ON g.id = h.garde_forfait_id AND h.garde_jusqu_au > s.du
     CROSS JOIN LATERAL ref.offre_a(COALESCE(g.offre_code, h.offre_code), COALESCE(g.offre_depuis, h.offre_depuis)) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
     JOIN facturation.places_v p ON p.licence_id = s.licence_id
     CROSS JOIN LATERAL ( SELECT (o.prix_mensuel_ht::numeric + o.prix_siege_sup::numeric * GREATEST(0, p.sieges_occupes - o.sieges_inclus)::numeric + o.prix_organisation_sup::numeric * GREATEST(0, p.organisations - o.organisations_incluses)::numeric)::app.money_t AS prix_total_ht) t
     LEFT JOIN LATERAL ( SELECT count(*) AS vivants,
            sum(oa.prix_mensuel_ht::numeric -
                CASE
                    WHEN a.franchise_jusqu_au > s.du THEN a.franchise_ht::numeric
                    ELSE 0::numeric
                END) FILTER (WHERE a.canal = 'cabinet'::text) AS base_cabinet,
            max(oa.rang) FILTER (WHERE a.canal = 'cabinet'::text) AS plancher_rang,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS plancher_offre_code,
            (array_agg(a.offre_code ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_offre_code,
            (array_agg(a.cabinet_tenant_id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS cabinet_tenant_id,
            (array_agg(a.id ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_id,
            (array_agg(a.reference ORDER BY oa.rang DESC) FILTER (WHERE a.canal = 'cabinet'::text))[1] AS acces_reference,
            (array_agg(a.reference ORDER BY oa.rang DESC))[1] AS reference_vivante
           FROM facturation.acces a
             CROSS JOIN LATERAL ref.offre_a(a.offre_code, a.offre_depuis) oa(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses)
          WHERE a.licence_id = s.licence_id AND a.effet_du IS NOT NULL AND a.effet_du <= s.du AND (a.effet_au IS NULL OR a.effet_au > s.du)) ca ON true
     LEFT JOIN facturation.essais es ON es.licence_id = s.licence_id AND es.debut <= s.du AND (es.converti_le IS NULL OR es.converti_le > s.du)
     LEFT JOIN LATERAL ( SELECT NOT x.servie AS arret
           FROM facturation.service_de_licence x
          WHERE x.licence_id = s.licence_id AND x.le <= s.du
          ORDER BY x.le DESC, x.rang DESC
         LIMIT 1) ns ON true
     LEFT JOIN LATERAL ( SELECT g_2.id
           FROM facturation.periodes_offertes_v g_2
          WHERE g_2.licence_id = s.licence_id AND g_2.du <= s.du AND g_2.fin > s.du
         LIMIT 1) po ON true
  WHERE s.au_exclu IS NULL OR s.au_exclu > s.du;

CREATE OR REPLACE FUNCTION facturation.periode_due(p_licence uuid, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l       facturation.licences;
  e       facturation.periodes_effectives_v;
  f       date;
  v_delai integer := (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer;
  v_du    date;
  v_react boolean;
  c       facturation.periodes_effectives_v;
  v_t     date;
  pv      record;
  o       record;
  v_origine date;
  v_offert  date;
  v_ancre   date;
begin
  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null or l.statut = 'resiliee'
     or not facturation.licence_servie_le(p_licence, p_jour) then
    return null;
  end if;
  -- En essai, rien n'est dû : la conversion se paie par la demande du titulaire.
  if facturation.essai_ouvert(p_licence) then
    return null;
  end if;
  select x.* into e from facturation.periodes_effectives_v x
   where x.licence_id = p_licence order by x.fin_effective desc, x.du desc limit 1;

  -- Une transmission : le nouveau titulaire paie une période neuve dès le jour de la reprise, sans rien
  -- reporter de l'ancien (décision proposée C33). La période qui court change de payeur.
  select x.* into c from facturation.periode_effective(p_licence, p_jour) x;
  if c.id is not null
     and (select f.payeur_personne from facturation.factures f where f.id = c.facture_id)
         is distinct from l.titulaire then
    select (t.le at time zone plateforme.fuseau_de_la_plateforme())::date into v_t
      from facturation.transmissions t
     where t.licence_id = p_licence and t.a = l.titulaire
     order by t.le desc limit 1;
    if v_t is not null then
      v_t := greatest(v_t, c.du);
      return jsonb_build_object('cause', 'reprise_titulaire', 'le', v_t, 'ancre', v_t);
    end if;
  end if;

  -- Une place ou une société payante de plus relance la période comme une montée (une seule règle pour
  -- la capacité) : la même offre, au prix des places et sociétés d'aujourd'hui, la valeur non utilisée
  -- déduite. Jamais tant qu'une résiliation est programmée (la montée la contredirait, D12).
  if c.id is not null
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = p_licence and r.statut = 'programmee') then
    select x.organisations, x.sieges_occupes into pv
      from facturation.places_v x where x.licence_id = p_licence;
    select * into o from ref.offre_a(c.offre_code, c.du);
    if pv.sieges_occupes is not null
       and (greatest(0, pv.sieges_occupes - o.sieges_inclus) > greatest(0, c.places - o.sieges_inclus)
            or greatest(0, pv.organisations - o.organisations_incluses)
               > greatest(0, c.societes - o.organisations_incluses)) then
      return jsonb_build_object('cause', 'montee', 'le', p_jour, 'ancre', p_jour,
                                'offre', c.offre_code);
    end if;
  end if;

  if e.id is null then
    select min(h.effet_du) into v_origine from facturation.forfait_historique h where h.licence_id = p_licence;
    v_du := facturation.debut_de_la_suite(p_licence, p_jour);
    if v_du is null then
      return null;
    end if;
    -- Payée après la fermeture du dossier (le robot était à l'arrêt) : une réactivation, ancre neuve.
    -- (Le retard se compte depuis le jour où la licence existe : une naissance antidatée, reprise de
    -- l'existant, n'est pas en retard le jour où on l'inscrit.)
    if p_jour > greatest(v_du, (l.created_at at time zone plateforme.fuseau_de_la_plateforme())::date)
                + v_delai then
      return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
    end if;
    return jsonb_build_object(
      'cause', case when exists (select 1 from facturation.essais s
                                  where s.licence_id = p_licence and s.converti_le is not null)
                    then 'conversion_essai' else 'naissance' end,
      'le', v_du, 'ancre',
      case when not exists (select 1 from facturation.essais s
                             where s.licence_id = p_licence and s.converti_le is not null)
                and v_origine is not null and v_origine < v_du
                and (facturation.echeance_de(v_origine, v_du)).debut = v_du
           then v_origine else v_du end);
  end if;

  f := e.fin_effective;
  v_ancre := e.ancre;
  -- Une durée offerte suit la période payée : la suivante commence à son terme, d'une ancre neuve.
  v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
  if v_offert > f then
    f := v_offert;
    v_ancre := v_offert;
  end if;
  -- Une réactivation (demandée après une fermeture) repart d'une ancre neuve, au jour où elle se paie.
  v_react := exists (select 1 from facturation.service_de_licence s
                      where s.licence_id = p_licence and s.cause = 'reactivation' and s.le >= f);
  -- Un arrêt (suspension, résiliation) qui enjambe l'échéance : le jour de l'échéance n'a pas été servi, le
  -- jour de la reprise l'est et n'est couvert par rien. Une période neuve, ancrée à ce jour : aucun jour
  -- non servi n'est facturé, aucun jour n'est couvert deux fois (règle simple du 28 novembre 2026, D2).
  if p_jour >= f and not facturation.licence_servie_le(p_licence, f)
     and exists (select 1 from facturation.part_du_titulaire_le(p_licence, p_jour)) then
    return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
  end if;
  while f <= p_jour loop
    if exists (select 1 from facturation.part_du_titulaire_le(p_licence, f)) then
      if v_react or p_jour > f + v_delai then
        return jsonb_build_object('cause', 'reactivation', 'le', p_jour, 'ancre', p_jour);
      end if;
      return jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', v_ancre);
    end if;
    -- Un cycle que la comptabilité paie en entier : il passe sans facture, et la frontière avance.
    f := (facturation.echeance_de(v_ancre, f)).fin;
    v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
    if v_offert > f then
      f := v_offert;
      v_ancre := v_offert;
    end if;
  end loop;
  return null;
end $function$;

CREATE OR REPLACE FUNCTION facturation.frontiere_apres(p_licence uuid, p_apres date)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e       record;
  f       date;
  v_ancre date;
  v_essai date;
  v_react date;
  v_offert date;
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
  -- Une durée offerte repousse la frontière à son terme : rien ne se paie avant.
  v_offert := facturation.offert_a_la_suite(p_licence, f, p_apres);
  if v_offert > f then
    f := v_offert;
    v_ancre := v_offert;
  end if;
  -- Un cycle que la comptabilité couvre en entier et que le robot a laissé passer son délai de fermeture :
  -- il repart d'une ancre neuve, le jour de la réactivation (D2). Une période ouverte à cette date a déjà
  -- sa propre fin : seule une réactivation APRÈS la dernière période déplace l'ancre.
  select max(x.le) into v_react
    from facturation.service_de_licence x
   where x.licence_id = p_licence and x.cause = 'reactivation'
     and (e.fin_effective is null or x.le >= e.fin_effective);
  if v_react is not null and v_react > f then
    f := v_react;
    v_ancre := v_react;
  end if;
  while f <= p_apres loop
    k := k + 1;
    if k > 1200 then
      return null;
    end if;
    f := (facturation.echeance_de(v_ancre, f)).fin;
    v_offert := facturation.offert_a_la_suite(p_licence, f, p_apres);
    if v_offert > f then
      f := v_offert;
      v_ancre := v_offert;
    end if;
  end loop;
  return f;
end $function$;

CREATE OR REPLACE FUNCTION facturation.periode_couvre_le(p_licence uuid, p_jour date)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  e       record;
  f       date;
  v_ancre date;
  v_debut date;
  v_offert date;
  k       integer := 0;
begin
  if exists (select 1 from facturation.periode_effective(p_licence, p_jour))
     or exists (select 1 from facturation.periodes_offertes_v o
                 where o.licence_id = p_licence and o.du <= p_jour and p_jour < o.fin) then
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
  -- Une durée offerte se lit comme une période servie.
  v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
  if v_offert > f then
    f := v_offert;
    v_ancre := v_offert;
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
    v_offert := facturation.offert_a_la_suite(p_licence, f, p_jour);
    if v_offert > f then
      f := v_offert;
      v_ancre := v_offert;
    end if;
  end loop;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION facturation.resiliation_poser(p_licence uuid, p_tenant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jour   date;
  v_statut text;
  v_prog   facturation.resiliations;
  v_fin    date;
  v_annee  date;
  v_effet  date;
  v_id     uuid;
  v_tenant uuid;
begin
  v_jour := facturation.jour_de_la_plateforme();
  select l.statut into v_statut from facturation.licences l where l.id = p_licence for update;
  if v_statut = 'resiliee' then
    return jsonb_build_object(
      'resiliee', true, 'immediate', true,
      'effet_le', (select r.effet_le from facturation.resiliations r
                    where r.licence_id = p_licence and r.statut = 'appliquee'
                    order by r.effet_le desc limit 1));
  end if;
  select r.* into v_prog from facturation.resiliations r
   where r.licence_id = p_licence and r.statut = 'programmee';
  if v_prog.id is not null then
    return jsonb_build_object('resiliee', false, 'immediate', false, 'effet_le', v_prog.effet_le);
  end if;

  v_fin := (facturation.periode_payee_d_avance(p_licence, v_jour)).fin;
  select max(e.au) + 1 into v_annee from facturation.engagements_annuels e
   where e.licence_id = p_licence and e.au >= v_jour;
  -- Une durée offerte va jusqu'à son terme, comme une période payée.
  v_effet := facturation.offert_a_la_suite(
    p_licence, greatest(coalesce(v_fin, v_jour), coalesce(v_annee, v_jour), v_jour), v_jour);

  insert into facturation.resiliations (licence_id, effet_le, demandee_par)
  values (p_licence, v_effet, auth.uid())
  returning id into v_id;
  insert into facturation.service_de_licence (licence_id, le, servie, cause)
  values (p_licence, v_effet, false, 'resiliation');
  -- Une licence sans société n'a pas de locataire : l'acte se journalise chez la plateforme.
  v_tenant := coalesce(p_tenant, facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.resiliation', 'facturation', 'resiliations', v_id,
            jsonb_build_object('effet_le', v_effet, 'immediate', v_effet <= v_jour));
  end if;

  if v_effet <= v_jour then
    perform facturation.resiliation_appliquer(p_licence, v_effet);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
  end if;
  return jsonb_build_object('resiliee', v_effet <= v_jour, 'immediate', v_effet <= v_jour,
                            'effet_le', v_effet);
end $function$;

commit;
