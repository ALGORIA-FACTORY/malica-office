-- Le lien d'une demande remplacée ne s'ouvre plus : la base le refuse (recette de facturation
-- du 28 novembre 2026, T07).
--
-- Cause. `paiement_inscrire` n'avait aucun garde-fou contre l'ouverture d'une page de paiement
-- pour une demande déjà remplacée par une autre : seule l'API refusait de créer ce lien
-- (`refus.paiement.remplace`, `depots/facturation.ts`). Un paiement hors de l'API, ou une
-- course entre deux écrans, payait un montant que plus rien ne justifie.
--
-- Correctif. Inscrire un lien pour un paiement dont l'état est « remplacé » (`paiements_en_ligne_v` :
-- une montée remplacée, une demande suivie d'une autre, un relevé ou une recharge déjà
-- facturés) lève la même clé que l'API. Un lien ouvert AVANT le remplacement garde sa page
-- chez le prestataire, et l'argent qui en vient ne se refuse pas : il règle son devis figé
-- s'il est encore juste, sinon il devient un solde créditeur (20261231392500).

begin;

CREATE OR REPLACE FUNCTION public.paiement_inscrire(p_paiement uuid, p_etat text, p_prestataire text, p_reference text DEFAULT NULL::text, p_lien text DEFAULT NULL::text, p_detail jsonb DEFAULT '{}'::jsonb, p_moyen text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_licence uuid;
  v_payeur  uuid;
  v_presta  facturation.prestataires_paiement;
  v_attendu numeric;
begin
  select p.licence_id, p.payeur_tenant_id into v_licence, v_payeur
    from facturation.paiements_en_ligne p where p.id = p_paiement;
  if not found or not facturation.peut_payer(v_licence, v_payeur) then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  select * into v_presta from facturation.prestataires_paiement where code = p_prestataire;
  if not found or not v_presta.ouvre_le_paiement then
    raise exception 'refus.paiement.prestataire_inconnu' using errcode = 'check_violation';
  end if;
  -- Un prestataire qui ne fait entrer aucun argent n'est admis que si l'API l'a
  -- déclaré pour la transaction, ce qu'elle ne fait que si la tour l'a ouvert.
  if not v_presta.fait_entrer_argent
     and coalesce(current_setting('malica.paiement_simulateur', true), '') <> 'oui' then
    raise exception 'refus.paiement.simulateur_ferme' using errcode = '42501';
  end if;
  -- Le lien se crée pour un moyen choisi, actif, que ce prestataire accepte, et
  -- vers sa propre page.
  if p_etat = 'lien_cree' then
    -- Une demande remplacée par une autre ne se paie plus : l'API le refuse déjà à la création
    -- du lien, la base le dit aussi (recette du 28 novembre 2026, T07). Un lien déjà ouvert
    -- garde sa page chez le prestataire ; l'argent qui en vient ne se refuse pas.
    if exists (select 1 from facturation.paiements_en_ligne_v v
                where v.paiement_id = p_paiement and v.etat = 'remplace') then
      raise exception 'refus.paiement.remplace' using errcode = 'check_violation';
    end if;
    -- Pas de page de paiement sans les CGV acceptées pour CE paiement (CGV, art. 2 :
    -- « le client les accepte en cochant la case prévue avant de payer »).
    if not exists (select 1 from facturation.acceptations_cgv a where a.paiement_id = p_paiement) then
      raise exception 'refus.cgv.non_acceptees' using errcode = 'check_violation';
    end if;
    if not facturation.moyen_admis(p_moyen, p_prestataire) then
      raise exception 'refus.paiement.moyen_indisponible' using errcode = 'check_violation';
    end if;
    if p_reference is null or p_lien is null then
      raise exception 'refus.saisie.mal_formee' using errcode = '22023';
    end if;
    if v_presta.fait_entrer_argent and not exists (
         select 1 from facturation.hotes_par_prestataire h
          where h.prestataire = p_prestataire and h.usage = 'page'
            and h.hote = facturation.hote_de(p_lien)) then
      raise exception 'refus.paiement.hote_non_autorise' using errcode = 'check_violation';
    end if;
  end if;
  -- « Payé » ou « refusé » se constate sur une référence que CE prestataire a
  -- rendue pour CE paiement — quel que soit le prestataire en vigueur aujourd'hui :
  -- un changement de réglage ne rend pas orphelin un lien déjà payé. Un simulateur
  -- ouvert après coup ne solde donc pas un lien parti chez un prestataire réel.
  if p_etat in ('paye', 'refuse') and not exists (
       select 1 from facturation.paiement_evenements e
        where e.paiement_id = p_paiement and e.etat = 'lien_cree'
          and e.prestataire = p_prestataire
          and e.reference is not distinct from p_reference) then
    raise exception 'refus.paiement.prestataire_du_lien' using errcode = 'check_violation';
  end if;
  if p_etat = 'paye' and exists (select 1 from facturation.paiement_evenements e
                                  where e.paiement_id = p_paiement and e.etat = 'paye') then
    -- Déjà constaté : on ne le compte pas deux fois, on le rend. Mais un SECOND lien payé
    -- (une autre référence, de l'argent réel) a débité le client deux fois : il se trace en
    -- trop-perçu à rembourser, jamais en silence (revue du 25 novembre 2026, 8.3).
    if v_presta.fait_entrer_argent
       and not exists (select 1 from facturation.paiement_evenements e
                        where e.paiement_id = p_paiement and e.etat = 'paye'
                          and e.reference is not distinct from p_reference)
       and not exists (select 1 from audit.event_log a
                        where a.action = 'paiement.trop_percu' and a.object_id = p_paiement
                          and a.payload ->> 'reference' is not distinct from p_reference) then
      -- L'argent est là : il devient un solde créditeur du payeur (appliqué à sa facture
      -- suivante, ou remboursé), au montant que le prestataire dit avoir encaissé.
      if coalesce(p_detail ->> 'unites_encaissees', '') ~ '^[0-9]+$' then
        insert into facturation.paiements_en_double
          (paiement_id, licence_id, payeur_tenant_id, prestataire, reference, montant, devise)
        select p.id, case when p.payeur_tenant_id is null then p.licence_id end,
               p.payeur_tenant_id, p_prestataire, p_reference,
               (p_detail ->> 'unites_encaissees')::numeric / power(10::numeric, d.exposant),
               p.devise
          from facturation.paiements_en_ligne p
          join ref.devises d on d.code = p.devise
         where p.id = p_paiement
        on conflict (prestataire, reference) do nothing;
      end if;
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                   object_id, payload)
      select coalesce(v_payeur, lo.tenant_id), auth.uid(), 'paiement.trop_percu', 'facturation',
             'paiements_en_ligne', p_paiement,
             jsonb_build_object('motif', 'double_paiement', 'prestataire', p_prestataire,
                                'reference', p_reference,
                                'unites_encaissees', p_detail ->> 'unites_encaissees')
        from (select 1) un
        left join lateral (
          select facturation.societe_facturee(v_licence) as tenant_id) lo on true
       where coalesce(v_payeur, lo.tenant_id) is not null;
    end if;
    return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = p_paiement);
  end if;
  -- Un argent réel se constate au montant du paiement, en unités de sa devise
  -- (le millime du dinar), tel que le prestataire dit l'avoir encaissé.
  if p_etat = 'paye' and v_presta.fait_entrer_argent then
    select p.montant_ttc * power(10::numeric, d.exposant) into v_attendu
      from facturation.paiements_en_ligne p
      join ref.devises d on d.code = p.devise
     where p.id = p_paiement;
    if coalesce(p_detail ->> 'unites_encaissees', '') !~ '^[0-9]+$'
       or (p_detail ->> 'unites_encaissees')::numeric <> v_attendu then
      raise exception 'refus.paiement.montant_different' using errcode = 'check_violation';
    end if;
  end if;

  insert into facturation.paiement_evenements
    (paiement_id, etat, prestataire, reference, lien, detail, moyen)
  values (p_paiement, p_etat, p_prestataire, p_reference, p_lien, coalesce(p_detail, '{}'::jsonb),
          case when p_etat = 'lien_cree' then p_moyen end);

  if p_etat = 'paye' then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    select coalesce(v_payeur, lo.tenant_id), auth.uid(), 'paiement.recu', 'facturation',
           'paiements_en_ligne', p_paiement,
           jsonb_build_object('prestataire', p_prestataire, 'reference', p_reference)
      from (select 1) un
      left join lateral (
        select facturation.societe_facturee(v_licence) as tenant_id) lo on true
     where coalesce(v_payeur, lo.tenant_id) is not null;
  end if;

  return (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = p_paiement);
end
$function$;

commit;
