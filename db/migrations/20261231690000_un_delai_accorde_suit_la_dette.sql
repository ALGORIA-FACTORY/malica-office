-- Un délai accordé par la tour suit la dette, pas la demande (26 décembre 2026).
--
-- Cause. `plateforme.demande_prolonger` inscrit le délai sur UNE demande. Or, passé le délai de
-- la tour, `facturation.periode_due` chiffre une réactivation datée du jour : le devis change
-- chaque jour, et le passage du jour remplace la demande (`facturation.du_a_payer`). La demande
-- neuve garde `due_depuis`, mais pas la prolongation : le dossier se refermait au passage
-- suivant, bien avant le terme accordé, et la transmission était refusée
-- (`refus.licence.transmission`).
--
-- Le même oubli avait deux autres effets : choisir une autre offre pendant le délai retirait la
-- demande et le délai avec elle ; et chaque remplacement renvoyait l'avis « à payer » (cloche et
-- courriel), une fois par jour, pour la même somme.
--
-- Ce que pose cette migration.
-- 1. `facturation.demande_due_ouverte` : un délai accordé vaut pour la licence tant qu'aucune
--    facture d'abonnement n'est née depuis. Un paiement le consomme : la dette suivante n'en
--    hérite pas. Les délais déjà accordés, et encore à courir, reprennent effet.
-- 2. `facturation.du_a_payer` : la demande qui en remplace une autre au même montant ne renvoie
--    pas l'avis. Un montant différent, ou une dette neuve, s'annonce comme avant.
--
-- REJEU (R11) : les deux fonctions sont remplacées.

begin;

create or replace function facturation.demande_due_ouverte(p_licence uuid)
 returns table(demande_id uuid, due_depuis date, ferme_le date, paiement_id uuid, montant_ttc numeric, devise text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select d.id, d.due_depuis,
         -- Le délai de la tour, ou le terme d'une prolongation accordée à la licence si elle va plus
         -- loin et que rien n'a été réglé depuis : ni une demande remplacée ni un changement d'offre
         -- ne reprennent un délai accordé.
         greatest(d.due_depuis + (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer,
                  (select max(x.jusqu_au) + 1
                     from facturation.delais_prolonges x
                     join facturation.montees_demandees m on m.id = x.demande_id
                    where m.licence_id = d.licence_id
                      and not exists (select 1 from facturation.factures r
                                       where r.licence_id = d.licence_id and r.payeur_type = 'titulaire'
                                         and r.nature <> 'recharge' and r.avoir_de is null
                                         and r.statut <> 'annulee' and r.created_at > x.accorde_le))),
         p.id, p.montant_ttc, p.devise
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.due_depuis is not null
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
     -- Une facture née après la demande (un solde qui a tout réglé, un ancien lien payé) a
     -- réglé ce qui était dû : la demande n'est plus due. Le passage suivant redemande le
     -- reste, s'il y en a.
     and not exists (select 1 from facturation.factures f
                      where f.licence_id = p_licence and f.payeur_type = 'titulaire'
                        and f.nature <> 'recharge' and f.avoir_de is null
                        and f.statut <> 'annulee' and f.created_at > d.cree_le)
   order by d.cree_le desc
   limit 1
$function$;

create or replace function facturation.du_a_payer(p_licence uuid, p_jour date, p_acteur uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  l        facturation.licences;
  v_due    jsonb;
  v_devis  jsonb;
  v_tenant uuid;
  o        record;
  v_res    jsonb;
  v_pid    uuid;
  v_credit numeric;
  v_ttc    numeric;
  v_deja_dit boolean;
begin
  if not plateforme.facturation_auto_ouverte('pme') then
    return null;
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence and x.statut <> 'resiliee';
  if l.id is null or l.titulaire is null then
    return null;
  end if;
  -- Aucune société vivante (la règle de `societe_comptee`, lue par `licence_sans_societe_vivante`) :
  -- la licence ne doit rien. Ses demandes encore ouvertes se retirent AVANT tout chiffrage, et l'état se
  -- nomme sans lever : une exception annulerait le retrait dans le bloc du robot.
  if facturation.licence_sans_societe_vivante(p_licence) then
    perform facturation.demandes_a_retirer(p_licence, 'aucune_societe_vivante');
    if not exists (select 1 from facturation.licence_organisations lo where lo.licence_id = p_licence) then
      -- Aucune société rattachée : une réparation de la tour (famille `licence_sans_societe`).
      perform facturation.blocage_inscrire(
        'passage_en_erreur', p_licence, null, 'refus.facturation.licence_sans_societe',
        jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
      return jsonb_build_object('bloque', 'refus.facturation.licence_sans_societe');
    end if;
    -- Toutes archivées : la licence est suspendue, et cela se dit (décision du CEO du 6 décembre 2026).
    perform facturation.licence_suivre_ses_societes(p_licence, p_acteur);
    return null;
  end if;
  -- Une descente échue s'applique au jour même, avant le chiffrage (son refus se dit, T6).
  perform facturation.descentes_dues_appliquer(p_licence, p_jour);

  v_due := facturation.periode_due(p_licence, p_jour);
  if v_due is not null then
    v_devis := facturation.devis_de_periode(
      p_licence, v_due ->> 'cause', (v_due ->> 'le')::date,
      jsonb_strip_nulls(jsonb_build_object('ancre', v_due ->> 'ancre', 'offre', v_due ->> 'offre')));
  end if;
  if v_devis is null or v_devis ? 'rien' then
    -- Plus rien à payer : une demande restée ouverte est obsolète, elle se retire (T08).
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    return null;
  end if;

  v_tenant := facturation.societe_facturee(p_licence);
  -- Une licence dont la société a disparu ne se facture à personne : l'échec est nommé, la tour liste la
  -- licence et sa porte désigne la société (S10), plutôt qu'une violation de contrainte sans nom.
  if v_tenant is null then
    raise exception 'refus.facturation.licence_sans_societe' using errcode = 'check_violation';
  end if;
  v_ttc := (v_devis ->> 'ttc')::numeric;
  -- Le solde créditeur (argent déjà reçu, pas encore imputé) ne se redemande jamais : il couvre tout,
  -- la période s'ouvre tout de suite, réglée par lui ; il en couvre une part, on ne demande que le reste.
  v_credit := facturation.solde_crediteur(p_licence);
  if v_credit >= v_ttc then
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    v_res := facturation.periode_ouvrir(p_licence, v_devis, null, p_jour, p_acteur);
    return jsonb_build_object('par_acompte', true, 'periode', v_res);
  end if;

  select * into o from facturation.demande_due_ouverte(p_licence);
  if o.demande_id is not null and o.montant_ttc = v_ttc - v_credit
     and (select d.devis from facturation.montees_demandees d where d.id = o.demande_id) = v_devis then
    return jsonb_build_object('change', false, 'deja', true, 'paiement',
      (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = o.paiement_id));
  end if;

  -- La demande remplacée disait déjà cette somme : l'avis ne se répète pas.
  v_deja_dit := o.demande_id is not null and o.montant_ttc = v_ttc - v_credit;
  v_res := facturation.montee_demandee_ouvrir(
    p_licence, v_tenant, v_devis,
    facturation.libelle_d_abonnement(v_devis ->> 'offre', (v_devis -> 'periode' ->> 'du')::date,
                                     (v_devis -> 'periode' ->> 'au_exclu')::date - 1),
    l.titulaire, coalesce(o.due_depuis, p_jour), v_credit);
  if coalesce((v_res ->> 'deja')::boolean, false) then
    return v_res;
  end if;
  v_pid := (v_res -> 'paiement' ->> 'paiement_id')::uuid;
  select * into o from facturation.demande_due_ouverte(p_licence);
  if not v_deja_dit then
    perform notif.emettre(v_tenant, 'abonnement.a_payer',
      jsonb_build_object('paiement_id', v_pid,
                         'ttc', facturation.montant_en_texte(v_ttc - v_credit, v_devis ->> 'devise'),
                         'devise', v_devis ->> 'devise',
                         'offre', coalesce((ref.offre_a(v_devis ->> 'offre', p_jour)).libelle,
                                           v_devis ->> 'offre'),
                         'echeance_longue', to_char(o.ferme_le - 1, 'DD/MM/YYYY')),
      l.titulaire, 'a_payer:' || v_pid::text, notif.fenetre_de('rappel_annuel'));
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne', v_pid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', v_devis ->> 'cause',
                             'du', v_devis -> 'periode' ->> 'du',
                             'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', o.due_depuis));
  return v_res;
end $function$;

commit;
