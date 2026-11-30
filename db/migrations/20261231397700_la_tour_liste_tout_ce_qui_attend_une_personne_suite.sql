-- La liste complète de ce qui attend une personne (lot S1, audit des silences, R8).
--
-- `plateforme.a_traiter()` a été posée par S0 (une famille), reprise par P1b (20261231397600 : famille
-- « solde_crediteur »), et complétée ici. Cette migration doit venir APRÈS 20261231397600 : une
-- redéfinition antérieure serait écrasée par elle. (Numéro hors de la plage S1 : à renuméroter par la
-- coordination si l'ordre des lots l'exige, pourvu qu'elle reste après 397600.)
--
-- Familles : paiement_a_regulariser, solde_crediteur (P1b, gardée), demande_non_posee,
-- passage_en_erreur, lien_non_constate, releve_non_regle (délai de blocage atteint), descente_refusee,
-- licence_sans_tarif, courriel_en_echec (S13). Une famille sans porte est une décision de la tour qui n'a pas encore de geste :
-- elle se voit, elle ne se tait pas.
-- _Gardé par_ apps/api/src/facturation/la-tour-liste-tout-ce-qui-attend-une-personne.test.ts.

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
      select 'courriel_en_echec'::text, e.id, e.tenant_id, null::numeric, null::text, e.cree_le,
             e.donnees ->> 'cle', null::text
        from notif.envois e
       where e.motif_abandon = 'canal_en_echec'
         and not exists (select 1 from notif.envois n
                          where n.destinataire = e.destinataire and n.code = e.code
                            and n.sujet_cle = e.sujet_cle and n.canal = e.canal
                            and n.decision = 'a_remettre' and n.cree_le > e.cree_le)
      union all
      select 'licence_sans_tarif'::text, s.licence_id, facturation.societe_facturee(s.licence_id),
             null::numeric, null::text, s.offre_depuis::timestamptz, null::text, null::text
        from facturation.licences_sans_tarif() s
      union all
      -- La famille du lot P1b (20261231397600), reprise telle quelle : même clé, même porte.
      select 'solde_crediteur'::text, coalesce(s.licence_id, s.cabinet_id), s.societe_id, s.solde,
             s.devise, s.depuis, 'solde.en_attente'::text, 'plateforme.solde_rembourser'::text
        from facturation.soldes_a_rendre() s
    ) x
   order by x.depuis nulls last, x.famille, x.objet_id;
end
$function$;

commit;
