-- Une licence n'est « sans tarif » que si AUCUN prix n'existe au premier jour de sa période (R9).
--
-- MESURÉ. `facturation.licences_sans_tarif()` (20261231392000) lisait le prix de la licence ET de
-- chaque ligne de son historique de forfait au jour où CETTE OFFRE a commencé (`offre_depuis`). Une
-- licence née avant la grille du 17 octobre 2026 qui monte d'offre aujourd'hui, ou dont la période
-- payée commence après la grille, restait donc « sans tarif » à cause d'une ligne d'historique
-- dépassée : le rejeu complet de l'invariant I32 (52 cas : famille c, licences nées 44 à 58 jours
-- avant aujourd'hui) le montrait (« la licence est déclarée sans tarif alors que la grille la
-- couvre »).
--
-- RÈGLE (R9). Le prix d'une période est celui en vigueur le jour où elle COMMENCE
-- (`ref.offre_a(offre, début de période)`), la même lecture que le devis de période
-- (`facturation.prix_du_cycle`, qui échoue sur `refus.facturation.licence_sans_tarif`). La liste
-- suit cette lecture, et elle seule :
--   1. une licence dont une période PAYÉE couvre le jour n'est jamais sans tarif (son prix a été
--      chiffré, figé et payé) ;
--   2. sinon, si une période est due ce jour (`facturation.periode_due`, la même fonction que le
--      robot), la liste regarde le prix au début de CETTE période ;
--   3. sinon, une licence qui n'a jamais payé de période (décision D8 : aucun tarif n'est inventé
--      pour un client plus ancien que la grille) est regardée au début de son offre en cours ;
--   4. une ligne d'historique de forfait que plus aucune période ne court n'est jamais regardée.
--
-- CE QUE CETTE MIGRATION NE FAIT PAS. Elle ne fixe AUCUN tarif (décision D8 du CEO) et ne change ni
-- le devis ni la facture : seule la liste se précise. Un prix absent au début de la période reste
-- un échec nommé au devis (`refus.facturation.licence_sans_tarif`), jamais un zéro ni un repli.
--
-- La fonction prend un jour (par défaut le jour de la plateforme) : le passage du jour la lit à
-- SON jour. Elle rend en plus `debut_de_periode`, le jour dont le prix manque.
--
-- REJEU (R11) : la fonction est remplacée (sa liste de colonnes grandit) ; `cycle_de_vie_du_jour`
-- est reprise de sa définition EN VIGUEUR (20261231392000), seul l'appel change.
-- _Gardé par_ apps/api/src/facturation/une-licence-n-est-sans-tarif-qu-au-debut-de-sa-periode.test.ts.

begin;

drop function facturation.licences_sans_tarif();

create function facturation.licences_sans_tarif(p_jour date default plateforme.jour_de_la_plateforme())
returns table (licence_id uuid, offre_code text, offre_depuis date, source text,
               debut_de_periode date)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.offre_code, l.offre_depuis,
         case when d.le is not null then 'periode' else 'licence' end,
         coalesce(d.le, l.offre_depuis)
    from facturation.licences l
    left join lateral (select (facturation.periode_due(l.id, p_jour) ->> 'le')::date as le) d on true
   where l.statut <> 'resiliee'
     -- 1. une période payée couvre le jour : son prix est chiffré, figé, payé
     and not exists (select 1 from facturation.periode_effective(l.id, p_jour))
     -- 2. une période est due : son prix se lit à son premier jour ; 3. aucune période n'a jamais
     --    été payée : le prix se lit au début de l'offre en cours (décision D8)
     and (d.le is not null
          or not exists (select 1 from facturation.periodes_payees pp where pp.licence_id = l.id))
     and ref.offre_a(l.offre_code, coalesce(d.le, l.offre_depuis)) is null
   order by 1
$$;
revoke all on function facturation.licences_sans_tarif(date) from public, anon, authenticated;
comment on function facturation.licences_sans_tarif(date) is
  'Les licences vivantes dont la période due (ou l''offre en cours, si rien n''a jamais été payé) '
  'n''a aucun prix à son premier jour (R9) : jamais facturées, jamais chiffrées par repli. Lue par '
  'le passage du jour et par la tour ; aucun tarif inventé.';

-- ------------------------------------------------ le passage du jour les compte à SON jour
create or replace function fabrique.cycle_de_vie_du_jour(p_jour date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n integer := 0;
  v_sans integer;
  v_signalees integer := 0;
begin
  for r in
    select x.id, x.licence_id, x.effet_le, x.demandee_par,
           facturation.societe_facturee(x.licence_id) as tenant
      from facturation.resiliations x
     where x.statut = 'programmee' and x.effet_le <= p_jour
     order by x.effet_le, x.id
     for update of x skip locked
  loop
    perform facturation.resiliation_appliquer(r.licence_id, r.effet_le);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = r.id;
    if r.tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (r.tenant, r.demandee_par, 'abonnement.resiliee', 'facturation', 'resiliations', r.id,
              jsonb_build_object('effet_le', r.effet_le, 'jour', p_jour));
    end if;
    v_n := v_n + 1;
  end loop;

  -- Les licences que la grille ne sait pas chiffrer au début de leur période : comptées à chaque
  -- passage, signalées une fois.
  select count(distinct s.licence_id) into v_sans from facturation.licences_sans_tarif(p_jour) s;
  with a_signaler as (
    select distinct s.licence_id, l.titulaire, s.debut_de_periode,
           facturation.societe_facturee(s.licence_id) as tenant
      from facturation.licences_sans_tarif(p_jour) s
      join facturation.licences l on l.id = s.licence_id
     where not exists (select 1 from audit.event_log e
                        where e.action = 'facturation.licence_sans_tarif'
                          and e.object_id = s.licence_id)
  ), pose as (
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    select a.tenant, a.titulaire, 'facturation.licence_sans_tarif', 'facturation', 'licences',
           a.licence_id,
           jsonb_build_object('jour', p_jour, 'raison', 'aucun_prix_au_debut_de_la_periode',
                              'debut_de_periode', a.debut_de_periode)
      from a_signaler a
     where a.tenant is not null
    returning 1
  )
  select count(*) into v_signalees from pose;

  return jsonb_build_object('resiliations_appliquees', v_n,
                            'sans_tarif', v_sans,
                            'sans_tarif_signalees', v_signalees);
end
$$;
revoke all on function fabrique.cycle_de_vie_du_jour(date) from public, anon, authenticated;

commit;
