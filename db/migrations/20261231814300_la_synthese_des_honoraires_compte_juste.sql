-- La synthèse du mois compte juste.
--
--   * une facture émise est une facture : un avoir se compte à part ;
--   * le taux rapporte aux notes du mois l'argent reçu ce mois-ci POUR ELLES : une note plus
--     ancienne payée dans le mois ne le pousse plus au-delà de cent pour cent ; une note annulée
--     n'y entre pas ;
--   * « encaissé » n'additionne que l'argent ; ce que les clients ont retenu se lit à part, et les
--     deux réduisent le reste dû ;
--   * l'argent reçu d'une note annulée est à rendre : la somme et le nombre de notes se lisent.
--
-- Une seule définition, reprise de celle en vigueur (`pg_get_functiondef`).

begin;

create or replace function public.honoraires_synthese_lire(p_cabinet uuid, p_mois text)
returns jsonb
language plpgsql
set search_path to ''
as $$
declare
  v_du   date;
  v_au   date;
  v_jour date := plateforme.jour_de_la_plateforme();
  v      jsonb;
begin
  if p_cabinet not in (select app.member_orgs()) then
    raise exception 'refus.introuvable.cabinet' using errcode = '42501';
  end if;
  v_du := to_date(p_mois || '-01', 'YYYY-MM-DD');
  v_au := (v_du + interval '1 month')::date;

  with emises as (
    select f.*, app.honoraires_reste(f.id) as reste, app.honoraires_a_rendre(f.id) as a_rendre,
           f.emise_le >= v_du and f.emise_le < v_au as du_mois,
           f.avoir_de is null and f.statut <> 'annulee' as vivante
      from collab.factures_honoraires f
     where f.tenant_id = p_cabinet and f.statut <> 'brouillon'
  ),
  facture as (
    select coalesce(sum(total_ht), 0) as ht, coalesce(sum(total_ttc), 0) as ttc,
           count(*) filter (where avoir_de is null) as n,
           count(*) filter (where avoir_de is not null) as n_avoirs,
           coalesce(sum(total_ttc) filter (where vivante), 0) as ttc_vivant
      from emises where du_mois
  ),
  encaisse as (
    select coalesce(sum(e.montant), 0) as montant, count(*) as n,
           coalesce(sum(e.montant) filter (where f.du_mois and f.vivante), 0) as pour_le_mois
      from collab.encaissements_honoraires e
      join emises f on f.id = e.facture_id
     where e.encaisse_le >= v_du and e.encaisse_le < v_au
  ),
  retenu as (
    select coalesce(sum(r.montant), 0) as montant
      from collab.retenues_honoraires r
      join collab.encaissements_honoraires e on e.id = r.encaissement_id
      join emises f on f.id = r.facture_id
     where e.encaisse_le >= v_du and e.encaisse_le < v_au
  ),
  ouvertes as (
    select coalesce(sum(reste), 0) as reste, count(*) as n,
           coalesce(sum(reste) filter (where echeance_le < v_jour), 0) as retard,
           count(*) filter (where echeance_le < v_jour) as n_retard
      from emises where statut = 'emise' and total_ttc > 0
  ),
  rendre as (
    select coalesce(sum(a_rendre), 0) as montant, count(*) as n from emises where a_rendre > 0
  ),
  brouillons as (
    select count(*) as n from collab.factures_honoraires
     where tenant_id = p_cabinet and statut = 'brouillon'
  )
  select jsonb_build_object(
           'mois', p_mois,
           'devise', (select currency from identity.organizations where id = p_cabinet),
           -- Les montants voyagent en texte : un nombre JSON deviendrait un flottant.
           'factureHt', facture.ht::text,
           'factureTtc', facture.ttc::text,
           'nbFactures', facture.n,
           'nbAvoirs', facture.n_avoirs,
           'encaisse', encaisse.montant::text,
           'nbEncaissements', encaisse.n,
           'retenu', retenu.montant::text,
           'resteDu', ouvertes.reste::text,
           'nbOuvertes', ouvertes.n,
           'enRetard', ouvertes.retard::text,
           'nbRetard', ouvertes.n_retard,
           'aRendre', rendre.montant::text,
           'nbARendre', rendre.n,
           'tauxEncaissement', case when facture.ttc_vivant > 0
                                    then round(encaisse.pour_le_mois / facture.ttc_vivant, 4)::text end,
           'nbBrouillons', brouillons.n)
    into v
    from facture, encaisse, retenu, ouvertes, rendre, brouillons;
  return v;
end;
$$;

commit;
