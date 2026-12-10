-- Où virer se lit dans la base, à un seul endroit (MAL-20, décision du 10 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Tant que le paiement en ligne est fermé (aucun prestataire en service), la page de
-- paiement disait « Votre offre est active ; ce montant figurera sur la facture du
-- mois » : deux fois faux. L'offre ne s'ouvre qu'au règlement constaté, et aucune
-- facture du mois ne reprend ce montant. Et rien ne disait comment payer.
--
-- Les coordonnées de virement de l'émetteur existent déjà, réglées à la tour
-- (`plateforme.reglages_factures`, jamais dans le code), mais leur choix et leur forme
-- étaient écrits deux fois : dans l'en-tête de facture et dans les relevés du cabinet.
--
-- ================================================================= LA RÈGLE
--
--   1. `plateforme.banque_en_vigueur()` rend la banque du réglage en vigueur au jour de
--      la plateforme (titulaire, banque, agence, RIB, IBAN, BIC, devise), ou `null` tant
--      qu'aucun RIB ni IBAN n'est réglé. Ce sont les coordonnées que toute facture
--      imprime : tout compte connecté peut les lire, rien d'autre du réglage (série,
--      motif, auteur) ne sort.
--   2. L'en-tête de facture et les relevés du cabinet la lisent ; la page de paiement
--      aussi, pour dire où virer tant que le paiement en ligne est fermé.
--   3. `facturation.se_regle_par_virement(objet)` dit ce qu'un virement peut régler : ce
--      que la tour sait inscrire quand l'argent arrive, et rien d'autre. Une demande
--      d'abonnement (`plateforme.demande_regler_hors_ligne`) et un relevé de cabinet
--      (`plateforme.virement_constater`). Pour le reste, l'écran ne promet pas un
--      virement que personne ne pourrait inscrire.

create function plateforme.banque_en_vigueur()
 returns jsonb
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select case when coalesce(x.banque_rib, x.banque_iban) is null then null
              else jsonb_build_object(
                'titulaire', x.banque_titulaire, 'banque', x.banque_nom,
                'agence', x.banque_agence, 'rib', x.banque_rib, 'iban', x.banque_iban,
                'bic', x.banque_bic, 'devise', x.banque_devise) end
    from plateforme.reglages_factures x
   where x.valide_des <= (select plateforme.jour_de_la_plateforme())
   order by x.valide_des desc, x.rang desc
   limit 1
$function$;
revoke all on function plateforme.banque_en_vigueur() from public, anon;
grant execute on function plateforme.banque_en_vigueur() to authenticated;

comment on function plateforme.banque_en_vigueur() is
  'Où virer : la banque du réglage des factures en vigueur (titulaire, banque, agence, RIB, '
  'IBAN, BIC, devise), ou null sans RIB ni IBAN. Lue par l''en-tête de facture, les relevés '
  'du cabinet et la page de paiement (20261231665010).';

create function facturation.se_regle_par_virement(p_objet text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $function$
  select p_objet in ('montee_demandee', 'releve')
$function$;
revoke all on function facturation.se_regle_par_virement(text) from public, anon;
grant execute on function facturation.se_regle_par_virement(text) to authenticated;

comment on function facturation.se_regle_par_virement(text) is
  'Ce qu''un virement règle : les objets de paiement que la tour inscrit à réception '
  '(montee_demandee : plateforme.demande_regler_hors_ligne ; releve : '
  'plateforme.virement_constater). Ajouter un objet suppose sa porte (20261231665010).';

-- ---------------------------------------------------------------- l'en-tête de facture
CREATE OR REPLACE FUNCTION facturation.entete_de_facture(p_facture uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  f          record;
  e          record;
  r          plateforme.reglages_factures;
  v_exposant smallint;
  v_lettres  jsonb;
begin
  -- Qui lit la facture lit son en-tête ; les autres ne savent pas qu'elle existe.
  select x.id, x.emise_le, x.devise into f
    from facturation.factures x
   where x.id = p_facture
     and ((select app.is_platform())
          or x.payeur_personne = (select auth.uid())
          or x.licence_id in (select l.id from facturation.licences l
                               where l.titulaire = (select auth.uid()))
          or x.payeur_tenant_id in (select app.member_orgs()));
  if f.id is null then
    raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
  end if;

  -- L'émetteur est celui du jour de l'émission : c'est lui qui a émis.
  select o.name, o.legal_id, o.adresse into e
    from facturation.emetteurs em
    join identity.organizations o on o.id = em.organisation_id
   where em.valide_des <= f.emise_le
   order by em.valide_des desc limit 1;

  -- Ce qu'on imprime de lui, et où le payer : le réglage en vigueur aujourd'hui.
  select x.* into r
    from plateforme.reglages_factures x
   where x.valide_des <= (select plateforme.jour_de_la_plateforme())
   order by x.valide_des desc, x.rang desc limit 1;

  select d.exposant into v_exposant from ref.devises d where d.code = f.devise;

  select jsonb_object_agg(u.langue, u.noms) into v_lettres
    from (select de.langue,
                 jsonb_object_agg(de.unite, jsonb_build_object(
                   'singulier', de.singulier, 'pluriel', de.pluriel,
                   'duel', de.duel, 'accusatif', de.accusatif)) as noms
            from (select distinct on (x.langue, x.unite) x.*
                    from ref.devises_ecrites x
                   where x.devise = f.devise
                     and x.valid_from <= f.emise_le
                     and (x.valid_to is null or x.valid_to >= f.emise_le)
                   order by x.langue, x.unite, x.valid_from desc) de
           group by de.langue) u;

  return jsonb_build_object(
    'emetteur', case when e.name is null then null else jsonb_build_object(
      'nom', e.name,
      'matricule', e.legal_id,
      'adresse', coalesce(nullif(btrim(r.adresse), ''), e.adresse),
      'rne', r.rne,
      'site_web', r.site_web) end,
    'conditions_paiement', r.conditions_paiement,
    'banque', plateforme.banque_en_vigueur(),
    'exposant', v_exposant,
    'lettres', v_lettres);
end
$function$

;

-- ---------------------------------------------------------------- les relevés du cabinet
CREATE OR REPLACE FUNCTION public.releves_du_cabinet(p_cabinet uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not (app.is_platform() or p_cabinet in (select app.member_orgs())) then
    raise exception 'refus.reserve.expert' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'banque', plateforme.banque_en_vigueur(),
    'releves', coalesce((
      select jsonb_agg(jsonb_build_object(
               'releve_id', r.id, 'periode', r.periode, 'etabli_le', r.etabli_le,
               'abonnements', r.abonnements, 'montant_ht', r.montant_ht,
               'montant_tva', r.montant_tva, 'timbre', r.timbre, 'montant_ttc', r.montant_ttc,
               'devise', r.devise,
               'facture_id', rf.facture_id,
               'numero', (select f.numero from facturation.factures f where f.id = rf.facture_id),
               'paiement_id', case when rf.facture_id is null then
                 (select p.id from facturation.paiements_en_ligne p
                   where p.releve_id = r.id order by p.cree_le desc limit 1) end,
               'bloque_le', case when rf.facture_id is null then r.etabli_le + g.blocage_jours end,
               'suspendu_le', case when rf.facture_id is null then r.etabli_le + g.suspension_jours end,
               'lignes', (select jsonb_agg(jsonb_build_object('libelle', l.libelle,
                                                              'montant_ht', l.montant_ht)
                                           order by l.ordinal)
                            from facturation.releve_lignes l where l.releve_id = r.id))
             order by r.periode desc)
        from facturation.releves_cabinet r
        left join facturation.releve_factures rf on rf.releve_id = r.id
        left join facturation.delais_du_releve() g on true
       where r.cabinet_id = p_cabinet), '[]'::jsonb));
end
$function$

;
