-- Une durée offerte ne se facture pas, et payer reste la règle (26 décembre 2026).
--
-- Cause. La tour savait repousser un délai de paiement (la somme reste due) et prolonger un essai,
-- mais aucune règle ne disait « ces jours-là sont offerts » : le seul moyen était de retirer une
-- demande, que le passage du lendemain reposait.
--
-- La règle.
-- 1. `facturation.periodes_offertes` : une fenêtre [du, au_exclu[ accordée à une licence, en ajout
--    seul, motivée, signée. Elle commence après ce qui est payé, en essai ou déjà offert.
-- 2. Aucun prix, donc aucune facture : une période offerte n'entre jamais dans `periodes_payees`
--    (un prix strictement positif et une facture y sont exigés), ni ce qui est payé dans celle-ci.
-- 3. Les jours offerts n'ont pas de payeur (`periodes_v`) : ni demande au titulaire, ni ligne au
--    relevé de la comptabilité. Au terme, la période suivante est due, au prix de l'offre du client,
--    d'une ancre neuve, avec le délai de paiement entier.
-- 4. Une période payée entre-temps passe d'abord : la fenêtre se clôt, ses jours restants se
--    rouvrent à la suite (`offertes_decaler`).
-- 5. Une offre plus haute offerte ne donne que ses lectures, le temps de la fenêtre. Les places et
--    les sociétés restent celles de l'offre du client : rien n'en dépasse au terme, donc rien ne
--    s'ajoute au prix qu'il connaît.
--
-- REJEU (R11) : les fonctions et les vues sont remplacées ; aucune donnée de référence datée du jour.

begin;

-- ---------------------------------------------------------------- 1. les fenêtres
create table facturation.periodes_offertes (
  id          uuid primary key default gen_random_uuid(),
  licence_id  uuid not null references facturation.licences (id),
  du          date not null,
  au_exclu    date not null,
  -- L'offre plus haute dont les lectures sont offertes ; vide : l'offre du client, telle quelle.
  offre_code  text,
  motif       text not null check (btrim(motif) <> ''),
  accorde_par uuid not null,
  accorde_le  timestamptz not null default now(),
  -- La fenêtre dont celle-ci reprend les jours restants, après une période payée.
  reporte_de  uuid references facturation.periodes_offertes (id),
  constraint periodes_offertes_fenetre check (au_exclu > du)
);
create index periodes_offertes_licence_idx on facturation.periodes_offertes (licence_id, au_exclu desc);
create index periodes_offertes_reporte_idx on facturation.periodes_offertes (reporte_de);
comment on table facturation.periodes_offertes is
  'Une durée offerte par la tour à une licence : ajout seul, motivée, signée. Sans prix, sans facture.';

create table facturation.periodes_offertes_closes (
  periode_id uuid primary key references facturation.periodes_offertes (id),
  -- Le premier jour qui n'est plus offert par cette fenêtre.
  le         date not null,
  cause      text not null check (cause in ('arret', 'report')),
  clos_par   uuid,
  clos_le    timestamptz not null default now()
);
comment on table facturation.periodes_offertes_closes is
  'Une durée offerte close avant son terme : arrêtée par la tour, ou reportée après une période payée.';

alter table facturation.periodes_offertes enable row level security;
alter table facturation.periodes_offertes_closes enable row level security;
revoke all on facturation.periodes_offertes, facturation.periodes_offertes_closes
  from public, anon, authenticated;
-- Le titulaire lit ses dates, comme ses périodes payées ; le motif et la signature restent à la tour.
grant select (id, licence_id, du, au_exclu, offre_code) on facturation.periodes_offertes to authenticated;
grant select (periode_id, le) on facturation.periodes_offertes_closes to authenticated;
create policy periodes_offertes_lire on facturation.periodes_offertes
  for select to authenticated
  using ((select app.is_platform())
         or licence_id in (select l.id from facturation.licences l
                            where l.titulaire = (select auth.uid())));
create policy periodes_offertes_closes_lire on facturation.periodes_offertes_closes
  for select to authenticated
  using (periode_id in (select p.id from facturation.periodes_offertes p));
create trigger periodes_offertes_ne_se_reecrivent_pas
  before update or delete on facturation.periodes_offertes
  for each row execute function app.deny_mutation();
create trigger periodes_offertes_closes_ne_se_reecrivent_pas
  before update or delete on facturation.periodes_offertes_closes
  for each row execute function app.deny_mutation();

create view facturation.periodes_offertes_v with (security_invoker = true) as
  select p.id, p.licence_id, p.du, least(p.au_exclu, coalesce(c.le, p.au_exclu)) as fin, p.offre_code
    from facturation.periodes_offertes p
    left join facturation.periodes_offertes_closes c on c.periode_id = p.id
   where c.le is null or c.le > p.du;
comment on view facturation.periodes_offertes_v is
  'Les jours réellement offerts : la fenêtre accordée, moins ce qui a été arrêté ou reporté.';
grant select on facturation.periodes_offertes_v to authenticated;

-- ---------------------------------------------------------------- 2. lire et déplacer
create function facturation.offert_jusqu_au(p_licence uuid)
 returns date
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  -- Le premier jour qui n'est plus offert ; vide si rien ne l'a jamais été.
  select max(o.fin) from facturation.periodes_offertes_v o where o.licence_id = p_licence
$function$;
revoke all on function facturation.offert_jusqu_au(uuid) from public, anon, authenticated;

create function facturation.offertes_decaler(p_licence uuid, p_du date, p_au date)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r       record;
  v_suite date := p_au;
  v_reste integer;
begin
  -- Une période payée [p_du, p_au[ vient de s'ouvrir : chaque jour offert qu'elle n'a pas encore vu
  -- passer se retrouve à sa suite, ni perdu ni doublé.
  for r in
    select v.id, v.du, v.fin, p.offre_code, p.motif, p.accorde_par, p.accorde_le
      from facturation.periodes_offertes_v v
      join facturation.periodes_offertes p on p.id = v.id
     where v.licence_id = p_licence and v.fin > p_du
     order by v.du, v.id
  loop
    v_reste := r.fin - greatest(r.du, p_du);
    if r.du <> v_suite then
      insert into facturation.periodes_offertes_closes (periode_id, le, cause, clos_par)
      values (r.id, greatest(r.du, p_du), 'report', auth.uid());
      insert into facturation.periodes_offertes
        (licence_id, du, au_exclu, offre_code, motif, accorde_par, accorde_le, reporte_de)
      values (p_licence, v_suite, v_suite + v_reste, r.offre_code, r.motif, r.accorde_par,
              r.accorde_le, r.id);
    end if;
    v_suite := v_suite + v_reste;
  end loop;
end
$function$;
revoke all on function facturation.offertes_decaler(uuid, date, date) from public, anon, authenticated;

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
     CROSS JOIN LATERAL ref.offre_a(COALESCE(g.offre_code, h.offre_code), COALESCE(g.offre_depuis, h.offre_depuis)) o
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
             CROSS JOIN LATERAL ref.offre_a(a.offre_code, a.offre_depuis) oa
          WHERE a.licence_id = s.licence_id AND a.effet_du IS NOT NULL AND a.effet_du <= s.du AND (a.effet_au IS NULL OR a.effet_au > s.du)) ca ON true
     LEFT JOIN facturation.essais es ON es.licence_id = s.licence_id AND es.debut <= s.du AND (es.converti_le IS NULL OR es.converti_le > s.du)
     LEFT JOIN LATERAL ( SELECT NOT x.servie AS arret
           FROM facturation.service_de_licence x
          WHERE x.licence_id = s.licence_id AND x.le <= s.du
          ORDER BY x.le DESC, x.rang DESC
         LIMIT 1) ns ON true
     LEFT JOIN facturation.periodes_offertes_v po ON po.licence_id = s.licence_id AND po.du <= s.du AND po.fin > s.du
  WHERE s.au_exclu IS NULL OR s.au_exclu > s.du;

create or replace view facturation.droits_v with (security_invoker = true) as
 SELECT l.id AS licence_id,
    l.titulaire,
    h.offre_code,
    l.statut,
    o.libelle AS offre_libelle,
    p.organisations,
    o.organisations_max,
    p.sieges_occupes,
    o.sieges_inclus,
    o.sieges_max,
    GREATEST(o.lectures_par_organisation * GREATEST(p.organisations, o.organisations_incluses::integer) + o.lectures_par_siege_sup * GREATEST(0, p.sieges_occupes - o.sieges_inclus), COALESCE(po.lectures, 0)) AS lectures_droit,
    t.prix_total_ht AS prix_mensuel_ht,
    o.rang AS offre_rang,
    h.canal,
    h.offre_depuis,
    h.id AS forfait_id,
    l.origine,
    l.origine_cabinet,
    o.prix_mensuel_ht AS prix_offre_ht,
    o.organisations_incluses
   FROM facturation.licences l
     JOIN facturation.forfait_courant_v h ON h.licence_id = l.id
     CROSS JOIN LATERAL ref.offre_a(h.offre_code, h.offre_depuis) o
     JOIN facturation.places_v p ON p.licence_id = l.id
     CROSS JOIN LATERAL ( SELECT (o.prix_mensuel_ht::numeric + o.prix_siege_sup::numeric * GREATEST(0, p.sieges_occupes - o.sieges_inclus)::numeric + o.prix_organisation_sup::numeric * GREATEST(0, p.organisations - o.organisations_incluses)::numeric)::app.money_t AS prix_total_ht) t
     -- Le temps d'une offre plus haute offerte : ses lectures. L'offre, les places et le prix restent.
     LEFT JOIN LATERAL ( SELECT max(oo.lectures_par_organisation * GREATEST(p.organisations, oo.organisations_incluses::integer) + oo.lectures_par_siege_sup * GREATEST(0, p.sieges_occupes - oo.sieges_inclus)) AS lectures
           FROM facturation.periodes_offertes_v g
             CROSS JOIN LATERAL ref.offre_a(g.offre_code, g.du) oo
          WHERE g.licence_id = l.id AND g.offre_code IS NOT NULL AND g.du <= (SELECT plateforme.jour_de_la_plateforme()) AND g.fin > (SELECT plateforme.jour_de_la_plateforme())) po ON true;

-- ---------------------------------------------------------------- 4. ce qui est dû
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
  v_offert  date := facturation.offert_jusqu_au(p_licence);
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
  v_offert date := facturation.offert_jusqu_au(p_licence);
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
  v_offert date := facturation.offert_jusqu_au(p_licence);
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
  end loop;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION facturation.periode_ouvrir(p_licence uuid, p_devis jsonb, p_paiement uuid, p_jour date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l          facturation.licences;
  v_du       date;
  v_au       date;
  v_ancre    date;
  v_nature   text;
  v_remplace uuid := nullif(p_devis ->> 'remplace_id', '')::uuid;
  v_nom      text;
  v_numero   text;
  v_facture  uuid;
  v_periode  uuid;
  v_sieges   integer;
  v_exp      smallint;
  v_ht       numeric := (p_devis ->> 'ht')::numeric;
  v_tva      numeric := (p_devis ->> 'tva')::numeric;
  v_timbre   numeric := (p_devis ->> 'timbre')::numeric;
  v_ded      jsonb := p_devis -> 'deduction';
  v_ligne    jsonb;
  v_src      record;
  v_reste_du numeric;
  v_impute   numeric;
  v_enc      uuid;
  v_restant  numeric;
  v_engagement uuid;
begin
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));

  -- Un paiement n'ouvre qu'une période : le même paiement rejoué ne fait rien de plus.
  if p_paiement is not null and exists (select 1 from facturation.periodes_payees x
                                         where x.paiement_id = p_paiement) then
    return jsonb_build_object('deja', true);
  end if;

  select x.* into l from facturation.licences x where x.id = p_licence;
  if l.id is null or l.titulaire is null then
    raise exception 'refus.introuvable.licence' using errcode = 'no_data_found';
  end if;
  v_du := (p_devis -> 'periode' ->> 'du')::date;
  v_au := (p_devis -> 'periode' ->> 'au_exclu')::date;
  v_ancre := (p_devis -> 'periode' ->> 'ancre')::date;

  -- Le devis dit ce qu'il remplace : si la licence n'est plus dans l'état où il l'a chiffré, il est
  -- périmé (jamais deux périodes pour un jour, jamais une déduction sur une période qui n'est plus).
  if v_remplace is distinct from (select c.id from facturation.periode_effective(p_licence, v_du) c) then
    raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
  end if;

  select p.display_name into v_nom from identity.profiles p where p.user_id = l.titulaire;
  if v_nom is null or length(btrim(v_nom)) = 0 then
    raise exception '%', app.refus_avec_valeurs('refus.facturation.destinataire_sans_nom',
                                                'destinataire', (l.titulaire)::text)
      using errcode = 'no_data_found';
  end if;
  v_nature := case when v_remplace is not null then 'montee' else 'base' end;
  v_sieges := greatest(0, (p_devis ->> 'places')::integer
                          - (ref.offre_a(p_devis ->> 'offre', v_du)).sieges_inclus);
  v_numero := facturation.numero_de_facture(p_jour);

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
     montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
     destinataire_nom, reference_abonne, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht,
     inclut_la_base)
  values
    (p_licence, v_numero, date_trunc('month', v_du)::date, p_jour, p_jour + facturation.jours_d_echeance(p_jour),
     p_devis ->> 'offre', (p_devis ->> 'societes')::smallint, v_sieges,
     v_ht, (p_devis ->> 'taux')::numeric, v_tva, v_timbre, v_ht + v_tva + v_timbre,
     p_devis ->> 'devise', 'titulaire', l.titulaire, v_nom, p_devis ->> 'reference', v_nature,
     v_du, v_au, v_ancre, (p_devis ->> 'prix_cycle_ht')::numeric,
     -- Tant que la comptabilité paie une part de la base, la facture du titulaire ne la contient pas
     -- (le relevé de la comptabilité la porte, lot P4).
     (p_devis ->> 'part_cabinet_ht')::numeric = 0)
  returning id into v_facture;

  for v_ligne in select e from jsonb_array_elements(p_devis -> 'lignes') e loop
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
    values (v_facture, (v_ligne ->> 'ordinal')::smallint, v_ligne ->> 'libelle', 1,
            (v_ligne ->> 'montant_ht')::numeric, (v_ligne ->> 'montant_ht')::numeric);
  end loop;
  insert into facturation.facture_recharges (facture_id, recharge_id)
  select v_facture, (e ->> 'id')::uuid from jsonb_array_elements(p_devis -> 'recharges') e;

  insert into facturation.periodes_payees
    (licence_id, cause, du, au_exclu, ancre, offre_code, places, societes, prix_cycle_ht,
     part_cabinet_ht, remplace_id, deduction_ht, jours_restants, jours_du_cycle, annuelle, devise,
     facture_id, paiement_id, couvert_par_solde)
  values
    (p_licence, p_devis ->> 'cause', v_du, v_au, v_ancre, p_devis ->> 'offre',
     (p_devis ->> 'places')::smallint, (p_devis ->> 'societes')::smallint,
     (p_devis ->> 'prix_cycle_ht')::numeric, (p_devis ->> 'part_cabinet_ht')::numeric, v_remplace,
     coalesce((v_ded ->> 'vnu')::numeric, 0), (v_ded ->> 'jours_restants')::integer,
     (v_ded ->> 'jours_du_cycle')::integer, coalesce((p_devis ->> 'annuel')::boolean, false),
     p_devis ->> 'devise', v_facture, p_paiement, p_paiement is null)
  returning id into v_periode;

  -- La période payée passe d'abord ; les jours offerts qui restaient viennent ensuite.
  perform facturation.offertes_decaler(p_licence, v_du, v_au);

  -- L'année est un engagement : 12 mois, au prix et aux mois offerts du jour de souscription. Il
  -- naît avec sa période et se lie à sa facture (la même fenêtre : du, du + 12 mois).
  if coalesce((p_devis ->> 'annuel')::boolean, false) then
    insert into facturation.engagements_annuels
      (licence_id, offre_code, du, au, prix_mensuel_ht, mois_offerts, montant_ht, souscrit_par)
    values (p_licence, p_devis ->> 'offre', v_du, v_au - 1,
            (ref.offre_a(p_devis ->> 'offre', v_du)).prix_mensuel_ht,
            (p_devis ->> 'mois_offerts')::smallint, (p_devis ->> 'prix_cycle_ht')::numeric,
            coalesce(p_acteur, l.titulaire))
    returning id into v_engagement;
    insert into facturation.facture_annuels (facture_id, engagement_id)
    values (v_facture, v_engagement);
  end if;

  -- L'argent : le paiement de la demande d'abord, puis ce qui reste de dû se règle par les soldes
  -- créditeurs (un paiement reçu sans effet, un paiement en double). Jamais deux fois le même euro.
  for v_src in
    select p.id, p.montant_ttc - coalesce(deja.montant, 0) as reste, e.reference, e.prestataire,
           e.le::date as le, facturation.moyen_encaissement_du_paiement(p.id) as moyen
      from facturation.paiements_en_ligne p
      join facturation.paiement_evenements e on e.paiement_id = p.id and e.etat = 'paye'
      join facturation.prestataires_paiement pp on pp.code = e.prestataire and pp.fait_entrer_argent
      left join lateral (select sum(en.montant) as montant
                           from facturation.paiement_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.paiement_id = p.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(p.id, null) as montant) deja on true
     where p.licence_id = p_licence and p.objet <> 'facture'
       and p.montant_ttc > coalesce(deja.montant, 0)
     order by (p.id is not distinct from p_paiement) desc, e.le, p.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen,
            v_src.prestataire || ' ' || coalesce(v_src.reference, v_src.id::text), v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.paiement_imputations (paiement_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  for v_src in
    select x.id, x.montant - coalesce(deja.montant, 0) as reste, x.reference, x.prestataire,
           x.constate_le::date as le, facturation.moyen_encaissement_du_paiement(x.paiement_id) as moyen
      from facturation.paiements_en_double x
      left join lateral (select sum(en.montant) as montant
                           from facturation.double_imputations i
                           join facturation.encaissements en on en.id = i.encaissement_id
                          where i.double_id = x.id) impute on true
      left join lateral (select coalesce(impute.montant, 0)
                                + facturation.rembourse_sur(null, x.id) as montant) deja on true
     where x.licence_id = p_licence and x.montant > coalesce(deja.montant, 0)
     order by x.constate_le, x.id
  loop
    select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
    exit when v_reste_du <= 0;
    v_impute := least(v_src.reste, v_reste_du);
    insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le, saisi_par)
    values (v_facture, v_impute, v_src.moyen, v_src.prestataire || ' ' || v_src.reference, v_src.le,
            coalesce(auth.uid(), p_acteur))
    returning id into v_enc;
    insert into facturation.double_imputations (double_id, encaissement_id) values (v_src.id, v_enc);
  end loop;
  select e.reste_du into v_reste_du from facturation.encours_v e where e.facture_id = v_facture;
  if v_reste_du > 0 then
    -- Payé moins que le devis : aucune demi-période. L'appelant dit l'échec ; l'argent reste là.
    raise exception 'refus.periode.paiement_insuffisant' using errcode = 'check_violation',
      detail = format('reste %s sur la facture %s', v_reste_du, v_numero);
  end if;
  -- Payé plus que le devis : le surplus reste un solde créditeur, imputé à la période suivante.
  if p_paiement is not null then
    select p.montant_ttc - coalesce(sum(en.montant), 0) into v_restant
      from facturation.paiements_en_ligne p
      left join facturation.paiement_imputations i on i.paiement_id = p.id
      left join facturation.encaissements en on en.id = i.encaissement_id
     where p.id = p_paiement group by p.montant_ttc;
    if v_restant > 0 then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (facturation.societe_facturee(p_licence), p_acteur, 'paiement.trop_percu', 'facturation',
              'paiements_en_ligne', p_paiement,
              jsonb_build_object('facture_id', v_facture, 'trop_percu', v_restant,
                                 'motif', 'surplus_du_devis'));
    end if;
  end if;

  -- Toute autre demande encore ouverte est obsolète : elle se retire, nommée, et ne s'ouvre plus.
  perform facturation.demandes_a_retirer(
    p_licence, 'remplacee_par_une_periode',
    (select p.montee_demandee_id from facturation.paiements_en_ligne p where p.id = p_paiement));

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, p_acteur, 'facture.emise', 'facturation', 'factures', v_facture,
         jsonb_build_object('numero', v_numero, 'nature', v_nature, 'cause', p_devis ->> 'cause',
                            'du', v_du, 'au', v_au - 1, 'ttc', v_ht + v_tva + v_timbre,
                            'par', 'periode_ouvrir')
    from (select facturation.societe_facturee(p_licence) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_facture);

  return jsonb_build_object('facture_id', v_facture, 'periode_id', v_periode, 'numero', v_numero,
                            'nature', v_nature, 'du', v_du, 'au_exclu', v_au,
                            'ttc', v_ht + v_tva + v_timbre);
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
  v_effet := greatest(coalesce(v_fin, v_jour), coalesce(v_annee, v_jour), v_jour,
                      facturation.offert_jusqu_au(p_licence));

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
