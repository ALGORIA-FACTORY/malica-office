-- Une période payée s'écrit une fois, et se lit comme une fenêtre qui ne se superpose jamais
-- (lot P1 de la règle simple de facturation, décision du CEO du 28 novembre 2026, jalon J1).
--
-- Règle 1 : on paie d'avance au début de chaque période ; un paiement = UNE facture = UNE période.
-- Règle 2 : une montée fait repartir la période le jour du devis ; la période remplacée s'arrête ce
-- jour-là. La facture de la période remplacée reste intacte : elle garde sa fenêtre imprimée, qui
-- se chevauche donc avec celle de la période qui la remplace. La couverture réelle est celle des
-- fenêtres EFFECTIVES, et c'est cette table qui la porte.
--
-- Ce que pose cette migration, sans rien écrire dans les factures existantes :
--   1. `facturation.periodes_payees` : une ligne par paiement, en AJOUT SEUL, liée à sa facture et à
--      son paiement ; `remplace_id` désigne la période qu'une montée interrompt ;
--   2. un déclencheur qui refuse toute période dont la fenêtre effective en chevauche une autre, et
--      une exclusion (btree_gist) entre les périodes qui n'en remplacent aucune ;
--   3. `facturation.periodes_effectives_v` et `facturation.periode_effective(licence, jour)` : la
--      fin effective d'une période est le début de celle qui la remplace ;
--   4. `facturation.periode_payee_d_avance` relue sur cette table (signature inchangée : ses
--      appelants, `descente_programmer` et `abonnement_resilier`, ne changent pas) ;
--   5. `facturation.demandes_retirees` : une demande à payer devenue obsolète se RETIRE par un
--      marqueur nommé (correction de T08), et `paiements_en_ligne_v` la dit « remplacée » : son lien
--      ne s'ouvre plus ;
--   6. la nature de facture « montee » : une facture de montée a une fenêtre qui chevauche celle de
--      la facture qu'elle remplace ; elle n'entre donc pas dans l'exclusion des factures « base ».
--   7. la reprise de l'existant : une licence déjà payée d'avance avant cette migration garde sa
--      période (cause « existant »), sinon le robot lui redemanderait un mois déjà payé.

begin;

-- ---------------------------------------------------------------- 1. la nature « montee »
alter table facturation.factures drop constraint factures_nature;
alter table facturation.factures add constraint factures_nature
  check (nature in ('base', 'complement', 'montee', 'recharge', 'avoir'));

-- Deux montées le même jour donnent deux factures de même début (Basic → Solo → Team) : l'unicité
-- « une facture par nature et par début » ne vaut plus pour elles. Leur non-chevauchement effectif
-- est jugé par `periodes_payees`, pas par l'unicité de la fenêtre imprimée.
drop index facturation.factures_une_par_payeur_nature_et_debut;
create unique index factures_une_par_payeur_nature_et_debut
  on facturation.factures (licence_id, payeur_type, coalesce(payeur_tenant_id, payeur_personne),
                           nature, couvre_du)
  where avoir_de is null and nature <> 'montee';

-- ---------------------------------------------------------------- 2. la table
create table facturation.periodes_payees (
  id               uuid primary key default gen_random_uuid(),
  licence_id       uuid not null references facturation.licences (id),
  -- Pourquoi cette période est née. « existant » : reprise d'une période payée avant la règle simple.
  cause            text not null check (cause in (
                     'naissance', 'conversion_essai', 'renouvellement', 'montee', 'reactivation',
                     'reprise_titulaire', 'annuel', 'existant')),
  du               date not null,
  au_exclu         date not null,
  ancre            date not null,
  -- L'état de la licence FIGÉ au jour `du` : ce que la période a vendu, jamais relu depuis.
  offre_code       text not null,
  places           smallint not null default 0 check (places >= 0),
  societes         smallint not null default 1 check (societes >= 1),
  -- Le prix BRUT du cycle (la part du titulaire), jamais le net encaissé : c'est ce qui rend les
  -- montées successives exactes (spécification §3.2).
  prix_cycle_ht    app.money_t not null check (prix_cycle_ht::numeric > 0),
  part_cabinet_ht  app.money_t not null default 0 check (part_cabinet_ht::numeric >= 0),
  remplace_id      uuid references facturation.periodes_payees (id),
  deduction_ht     app.money_t not null default 0 check (deduction_ht::numeric >= 0),
  jours_restants   integer check (jours_restants is null or jours_restants >= 1),
  jours_du_cycle   integer check (jours_du_cycle is null or jours_du_cycle >= 1),
  -- Une période annuelle : 12 mois payés en une fois (une montée sur l'annuel en relance 12).
  annuelle         boolean not null default false,
  devise           text not null,
  facture_id       uuid not null unique references facturation.factures (id),
  -- Une période naît d'UN paiement. Seule exception : un solde créditeur qui règle tout le devis,
  -- et la reprise de l'existant.
  paiement_id      uuid unique references facturation.paiements_en_ligne (id),
  couvert_par_solde boolean not null default false,
  cree_le          timestamptz not null default now(),
  constraint periodes_payees_fenetre check (du < au_exclu and ancre <= du),
  constraint periodes_payees_un_successeur unique (remplace_id),
  constraint periodes_payees_deduction_dite check (
    (deduction_ht::numeric > 0) = (jours_restants is not null and jours_du_cycle is not null)
    and (deduction_ht::numeric = 0 or remplace_id is not null)
    and (jours_restants is null or jours_restants <= jours_du_cycle)),
  constraint periodes_payees_un_paiement check (
    paiement_id is not null or couvert_par_solde or cause = 'existant')
);
create index periodes_payees_licence_idx on facturation.periodes_payees (licence_id, du desc);
-- Deux périodes qui n'en remplacent aucune ne se chevauchent jamais, quelle que soit la route
-- d'écriture. Celles qui en remplacent une sont jugées par le déclencheur ci-dessous : leur fenêtre
-- imprimée recouvre légitimement celle de la période remplacée.
alter table facturation.periodes_payees add constraint periodes_payees_aucun_jour_deux_fois
  exclude using gist (licence_id with =, daterange(du, au_exclu, '[)') with &&)
  where (remplace_id is null);

create trigger periodes_payees_ajout_seul
  before update or delete on facturation.periodes_payees
  for each row execute function app.deny_mutation();

alter table facturation.periodes_payees enable row level security;
create policy periodes_payees_lire on facturation.periodes_payees for select to authenticated
  using ((select app.is_platform())
         or licence_id in (select l.id from facturation.licences l
                            where l.titulaire = (select auth.uid())));
revoke all on facturation.periodes_payees from public, anon, authenticated;
grant select on facturation.periodes_payees to authenticated;

comment on table facturation.periodes_payees is
  'Une période payée : une ligne par paiement, une facture, un timbre. Ajout seul. La fin effective d''une période est le début de celle qui la remplace (periodes_effectives_v).';

-- La fenêtre effective d'une période.
create view facturation.periodes_effectives_v with (security_invoker = true) as
select p.id, p.licence_id, p.cause, p.du, p.au_exclu, p.ancre, p.offre_code, p.places, p.societes,
       p.prix_cycle_ht, p.part_cabinet_ht, p.remplace_id, p.deduction_ht, p.jours_restants,
       p.jours_du_cycle, p.annuelle, p.devise, p.facture_id, p.paiement_id, p.cree_le,
       coalesce(s.du, p.au_exclu) as fin_effective
  from facturation.periodes_payees p
  left join facturation.periodes_payees s on s.remplace_id = p.id;
revoke all on facturation.periodes_effectives_v from public, anon, authenticated;
grant select on facturation.periodes_effectives_v to authenticated;

-- ---------------------------------------------------------------- 3. le déclencheur de non-chevauchement
create function facturation.une_periode_ne_chevauche_aucune_autre()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  r facturation.periodes_effectives_v;
  x record;
begin
  if new.remplace_id is not null then
    select e.* into r from facturation.periodes_effectives_v e where e.id = new.remplace_id;
    if r.id is null or r.licence_id <> new.licence_id then
      raise exception 'refus.periode.remplacee_inconnue' using errcode = 'check_violation';
    end if;
    -- On ne remplace qu'une période qui couvre encore le jour où l'autre repart.
    if not (r.du <= new.du and new.du < r.fin_effective) then
      raise exception 'refus.periode.remplacee_hors_jour' using errcode = 'check_violation';
    end if;
  end if;
  -- Aucune autre période effective (hors celle que celle-ci remplace) ne couvre un jour de la sienne.
  for x in
    select e.id, e.du, e.fin_effective
      from facturation.periodes_effectives_v e
     where e.licence_id = new.licence_id and e.id is distinct from new.remplace_id
  loop
    if x.du < new.au_exclu and new.du < x.fin_effective then
      raise exception 'refus.periode.chevauche' using errcode = 'exclusion_violation',
        detail = format('la période du %s au %s couvre déjà un jour du %s au %s',
                        x.du, x.fin_effective, new.du, new.au_exclu);
    end if;
  end loop;
  return new;
end $$;
revoke all on function facturation.une_periode_ne_chevauche_aucune_autre() from public, anon, authenticated;
create trigger periodes_payees_sans_chevauchement
  before insert on facturation.periodes_payees
  for each row execute function facturation.une_periode_ne_chevauche_aucune_autre();

-- ---------------------------------------------------------------- 4. la lecture
-- La période effective qui couvre un jour : le jour est dans [du, fin effective).
create function facturation.periode_effective(p_licence uuid, p_jour date)
returns setof facturation.periodes_effectives_v
language sql stable security definer set search_path = '' as $$
  select e.* from facturation.periodes_effectives_v e
   where e.licence_id = p_licence and e.du <= p_jour and p_jour < e.fin_effective
   order by e.du desc, e.cree_le desc
   limit 1
$$;
revoke all on function facturation.periode_effective(uuid, date) from public, anon, authenticated;

-- Les appelants gardent leur signature : `descente_programmer`, `abonnement_resilier`,
-- `franchise_de_reprise`, `echeance_suivante`. Le tarif est le prix brut du cycle, la fin est la
-- fin EFFECTIVE (après une montée, la fin de la période qui a repris).
create or replace function facturation.periode_payee_d_avance(p_licence uuid, p_jour date,
                                                              out tarif_ht numeric, out fin date)
returns record language sql stable security definer set search_path = '' as $$
  select p.prix_cycle_ht::numeric, p.fin_effective
    from facturation.periode_effective(p_licence, p_jour) p
$$;

-- ---------------------------------------------------------------- 5. la demande retirée (T08)
create table facturation.demandes_retirees (
  demande_id uuid primary key references facturation.montees_demandees (id),
  motif      text not null check (motif in ('plus_rien_a_payer', 'devis_perime', 'remplacee_par_une_periode')),
  retiree_le timestamptz not null default now()
);
create trigger demandes_retirees_ajout_seul
  before update or delete on facturation.demandes_retirees
  for each row execute function app.deny_mutation();
alter table facturation.demandes_retirees enable row level security;
create policy demandes_retirees_lire on facturation.demandes_retirees for select to authenticated
  using (demande_id in (select d.id from facturation.montees_demandees d));
revoke all on facturation.demandes_retirees from public, anon, authenticated;
grant select on facturation.demandes_retirees to authenticated;
comment on table facturation.demandes_retirees is
  'Une demande à payer devenue obsolète est retirée par ce marqueur, jamais laissée ouvrir un lien de paiement (recette du 28 novembre 2026, T08). Ajout seul.';

-- Le paiement d'une demande retirée est « remplacé » comme celui d'une demande dépassée : la base
-- refuse déjà d'ouvrir le lien d'un paiement « remplacé » (`paiement_inscrire`).
create or replace view facturation.paiements_en_ligne_v with (security_invoker = true) as
 SELECT p.id AS paiement_id,
    p.licence_id,
    p.objet,
    p.libelle,
    p.montant_ht,
    p.montant_tva,
    p.montant_ttc,
    p.devise,
    p.cree_le,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM facturation.paiement_evenements e
              WHERE ((e.paiement_id = p.id) AND (e.etat = 'paye'::text)))) THEN 'paye'::text
            WHEN ((p.objet = 'montee'::text) AND (NOT (EXISTS ( SELECT 1
               FROM facturation.forfait_historique c
              WHERE ((c.licence_id = p.licence_id) AND (c.effet_au IS NULL) AND ((c.id = p.forfait_id) OR ((c.garde_forfait_id = p.forfait_id) AND (c.garde_jusqu_au > CURRENT_DATE)))))))) THEN 'remplace'::text
            WHEN ((p.objet = 'montee_demandee'::text) AND (EXISTS ( SELECT 1
               FROM (facturation.montees_demandees d_1
                 JOIN facturation.montees_demandees s ON (((s.licence_id = d_1.licence_id) AND (s.cree_le > d_1.cree_le))))
              WHERE (d_1.id = p.montee_demandee_id)))) THEN 'remplace'::text
            WHEN ((p.objet = 'montee_demandee'::text) AND (EXISTS ( SELECT 1
               FROM facturation.demandes_retirees r
              WHERE (r.demande_id = p.montee_demandee_id)))) THEN 'remplace'::text
            WHEN ((p.objet = 'releve'::text) AND (EXISTS ( SELECT 1
               FROM facturation.releve_factures rf
              WHERE (rf.releve_id = p.releve_id)))) THEN 'remplace'::text
            WHEN ((p.objet = 'recharge'::text) AND (EXISTS ( SELECT 1
               FROM facturation.facture_recharges fr
              WHERE (fr.recharge_id = p.recharge_id)))) THEN 'remplace'::text
            WHEN ((d.etat = 'lien_cree'::text) AND (d.le < (now() - make_interval(mins => ((abonnement_reglage() ->> 'lien_valide_minutes'::text))::integer)))) THEN 'non_abouti'::text
            ELSE COALESCE(d.etat, 'a_payer'::text)
        END AS etat,
    d.prestataire,
    d.reference,
    d.lien,
    (EXISTS ( SELECT 1
           FROM facturation.paiement_imputations i
          WHERE (i.paiement_id = p.id))) AS impute,
    p.payeur_tenant_id
   FROM (facturation.paiements_en_ligne p
     LEFT JOIN LATERAL ( SELECT e.etat,
            e.prestataire,
            e.reference,
            e.lien,
            e.le
           FROM facturation.paiement_evenements e
          WHERE (e.paiement_id = p.id)
          ORDER BY e.le DESC, e.id DESC
         LIMIT 1) d ON (true));

-- ---------------------------------------------------------------- 6. la reprise de l'existant
-- Une licence déjà payée d'avance : sa dernière facture de période devient sa période courante.
-- Sans cette ligne, le robot ne verrait aucune période et redemanderait un mois déjà payé.
insert into facturation.periodes_payees
  (licence_id, cause, du, au_exclu, ancre, offre_code, places, societes, prix_cycle_ht,
   devise, facture_id)
select f.licence_id, 'existant', f.couvre_du, f.couvre_au, f.ancre,
       coalesce(f.offre_code, l.offre_code), f.sieges_payants, f.organisations,
       (select sum(x.part_mensuelle_ht)
          from facturation.factures x
         where x.licence_id = f.licence_id and x.payeur_type = 'titulaire'
           and x.ancre is not null and x.avoir_de is null and x.statut <> 'annulee'
           and x.couvre_du <= f.couvre_du and x.couvre_au > f.couvre_du)::app.money_t,
       f.devise, f.id
  from (select distinct on (x.licence_id) x.*
          from facturation.factures x
         where x.payeur_type = 'titulaire' and x.ancre is not null and x.avoir_de is null
           and x.statut <> 'annulee' and x.nature in ('base', 'complement')
         order by x.licence_id, x.couvre_au desc, x.couvre_du desc) f
  join facturation.licences l on l.id = f.licence_id
 where f.part_mensuelle_ht > 0;

commit;
