-- La tour liste tout ce qui attend une personne (lot S1, audit des silences, R8).
--
-- Cause. `plateforme.a_traiter()` ne lisait qu'une famille (les paiements reçus dont un effet reste à
-- régulariser) ; les autres états bloqués n'étaient visibles qu'à qui savait où regarder, ou nulle part.
--
-- Ce que pose cette migration : `a_traiter()` complète, une ligne par objet qui attend, avec la cause
-- nommée et la porte qui le sort quand elle existe ; `a_traiter_resume()` (nombre, plus ancien, par
-- famille) ; ce résumé entre dans `facturation_auto_etat()` pour que le compteur de la tour se lise
-- avec le reste de l'état, sans appel de plus. Familles :
--   paiement_a_regulariser, demande_non_posee, passage_en_erreur, lien_non_constate,
--   releve_non_regle (délai de blocage atteint), descente_refusee, licence_sans_tarif, solde_crediteur.
-- Une famille sans porte (porte nulle) est une décision de la tour qui n'a pas encore de geste :
-- elle se voit, elle ne se tait pas.

begin;

create or replace function plateforme.a_traiter()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_jour date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  return query
  select x.famille, x.objet_id, x.societe, x.montant, x.devise, x.depuis, x.cle_du_refus, x.porte
    from (
      select 'paiement_a_regulariser'::text as famille, v.paiement_id as objet_id, v.societe,
             v.montant::numeric as montant, v.devise, v.depuis, v.cle as cle_du_refus, v.porte
        from facturation.paiements_a_regulariser_ouverts_v v
      union all
      select b.famille, b.objet, b.societe, null::numeric, null::text, b.depuis, b.cle,
             case b.famille when 'demande_non_posee' then 'plateforme.demande_reposer'
                            else 'plateforme.facturation_rejouer' end
        from facturation.blocages_ouverts_v b
      union all
      select 'lien_non_constate'::text, r.paiement_id,
             facturation.locataire_d_audit(r.payeur, p.licence_id), p.montant_ttc::numeric,
             p.devise, r.depuis, null::text, 'plateforme.paiement_constater'
        from fabrique.paiements_a_reconcilier() r
        join facturation.paiements_en_ligne p on p.id = r.paiement_id
      union all
      select 'releve_non_regle'::text, e.releve_id, e.cabinet_id, e.montant_ttc, e.devise,
             e.bloque_le::timestamptz, null::text, null::text
        from plateforme.releves_a_encaisser() e
       where e.bloque_le is not null and e.bloque_le <= v_jour
      union all
      select 'descente_refusee'::text, d.licence_id, facturation.societe_facturee(d.licence_id),
             null::numeric, null::text, d.traitee_le, d.motif_fin, null::text
        from facturation.descentes_programmees d
       where d.statut = 'refusee'
         and not exists (select 1 from facturation.descentes_programmees n
                          where n.licence_id = d.licence_id and n.demandee_le > d.demandee_le)
      union all
      select 'licence_sans_tarif'::text, s.licence_id, facturation.societe_facturee(s.licence_id),
             null::numeric, null::text, s.offre_depuis::timestamptz, null::text, null::text
        from facturation.licences_sans_tarif() s
      union all
      select 'solde_crediteur'::text, coalesce(c.licence_id, c.cabinet_id),
             case when c.licence_id is not null then facturation.societe_facturee(c.licence_id)
                  else c.cabinet_id end,
             c.solde, c.devise, c.depuis, null::text, null::text
        from plateforme.soldes_crediteurs() c
    ) x
   order by x.depuis nulls last, x.famille, x.objet_id;
end
$function$;

create function plateforme.a_traiter_resume()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select jsonb_build_object(
             'n', coalesce(sum(t.n), 0),
             'plus_ancien', min(t.plus_ancien),
             'par_famille', coalesce(jsonb_object_agg(t.famille, t.n), '{}'::jsonb))
      from (select a.famille, count(*)::integer as n, min(a.depuis) as plus_ancien
              from plateforme.a_traiter() a group by a.famille) t);
end
$function$;
revoke all on function plateforme.a_traiter_resume() from public, anon;
grant execute on function plateforme.a_traiter_resume() to authenticated;

create or replace function plateforme.facturation_auto_etat()
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'cabinets', plateforme.facturation_auto_etat_du_perimetre('cabinets'),
    'pme', plateforme.facturation_auto_etat_du_perimetre('pme'),
    'licences_sans_tarif', (
      select jsonb_build_object('nombre', count(distinct s.licence_id),
                                'plus_ancienne_depuis', min(s.offre_depuis))
        from facturation.licences_sans_tarif() s),
    'a_traiter', plateforme.a_traiter_resume());
end
$function$;

commit;
