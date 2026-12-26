-- Demander une autre offre ne remet pas le délai de paiement à zéro (26 décembre 2026).
--
-- Cause. `facturation.montee_demandee_ouvrir` retire la demande due quand le client demande une autre
-- offre (une seule demande ouverte par licence). Le dossier fermé pour impayé rouvrait donc aussitôt,
-- sans paiement ; et le passage suivant reposait la dette avec un délai neuf. Demander une offre sans
-- la payer, encore et encore, suffisait à ne jamais payer.
--
-- Ce que pose cette migration.
-- 1. `facturation.dette_remplacee` : le jour depuis lequel court une dette dont la demande a été
--    remplacée par une autre, et que rien n'a réglée depuis. Une demande retirée par la tour, ou
--    devenue sans objet (offerte, prise en charge), n'en est pas une : le délai repart entier.
-- 2. `facturation.du_a_payer` repose la dette avec ce jour-là ; `app.licence_active` garde le dossier
--    fermé entre-temps. Le client ouvre en payant l'une ou l'autre offre.
-- 3. `facturation.dette_ferme_le` : un seul calcul du jour de fermeture, délai accordé compris.
--
-- REJEU (R11) : les fonctions sont remplacées.

begin;

create or replace function facturation.dette_ferme_le(p_licence uuid, p_due_depuis date)
 returns date
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  -- Le délai de la tour, ou le terme d'une prolongation accordée à la licence si elle va plus loin et
  -- que rien n'a été réglé depuis : ni une demande remplacée ni un changement d'offre ne reprennent
  -- un délai accordé.
  select greatest(p_due_depuis + (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer,
                  (select max(x.jusqu_au) + 1
                     from facturation.delais_prolonges x
                     join facturation.montees_demandees m on m.id = x.demande_id
                    where m.licence_id = p_licence
                      and not exists (select 1 from facturation.factures r
                                       where r.licence_id = p_licence and r.payeur_type = 'titulaire'
                                         and r.nature <> 'recharge' and r.avoir_de is null
                                         and r.statut <> 'annulee' and r.created_at > x.accorde_le)))
$function$;
revoke all on function facturation.dette_ferme_le(uuid, date) from public, anon, authenticated;

create or replace function facturation.dette_remplacee(p_licence uuid)
 returns date
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select min(d.due_depuis)
    from facturation.montees_demandees d
    join facturation.demandes_retirees r on r.demande_id = d.id and r.motif = 'devis_perime'
   where d.licence_id = p_licence and d.due_depuis is not null
     and not exists (select 1 from facturation.factures f
                      where f.licence_id = p_licence and f.payeur_type = 'titulaire'
                        and f.nature <> 'recharge' and f.avoir_de is null
                        and f.statut <> 'annulee' and f.created_at > d.cree_le)
     and not exists (select 1 from facturation.montees_demandees d2
                       join facturation.demandes_retirees r2 on r2.demande_id = d2.id
                      where d2.licence_id = p_licence and d2.due_depuis is not null
                        and r2.motif <> 'devis_perime' and r2.retiree_le >= r.retiree_le)
$function$;
revoke all on function facturation.dette_remplacee(uuid) from public, anon, authenticated;

create or replace function facturation.ferme_par_une_dette_remplacee(p_licence uuid)
 returns boolean
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_jour  date := (select plateforme.jour_de_la_plateforme());
  v_dette date := facturation.dette_remplacee(p_licence);
begin
  -- Presque toujours : aucune dette remplacée, et rien d'autre à lire.
  if v_dette is null or facturation.dette_ferme_le(p_licence, v_dette) > v_jour then
    return false;
  end if;
  return not exists (select 1 from facturation.demande_due_ouverte(p_licence))
         and facturation.periode_due(p_licence, v_jour) is not null;
end
$function$;
revoke all on function facturation.ferme_par_une_dette_remplacee(uuid) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION facturation.demande_due_ouverte(p_licence uuid)
 RETURNS TABLE(demande_id uuid, due_depuis date, ferme_le date, paiement_id uuid, montant_ttc numeric, devise text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.id, d.due_depuis,
         facturation.dette_ferme_le(p_licence, d.due_depuis),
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

CREATE OR REPLACE FUNCTION facturation.du_a_payer(p_licence uuid, p_jour date, p_acteur uuid)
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
    l.titulaire, coalesce(o.due_depuis, facturation.dette_remplacee(p_licence), p_jour), v_credit);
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

CREATE OR REPLACE FUNCTION app.licence_active(p_tenant uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    -- Seuls ceux qui voient le dossier apprennent s'il est suspendu : un
    -- membre de la société, un membre d'un cabinet qui la tient sous mandat
    -- actif, un opérateur de la plateforme. Les autres sont refusés, quel que
    -- soit l'état — la réponse ne dit donc rien d'un dossier étranger (R6).
    -- Sans personne derrière l'appel (une tâche du serveur, une migration),
    -- il n'y a rien à cacher à qui que ce soit.
    when not (auth.uid() is null and app.api_tenant() is null
              or app.is_platform()
              or p_tenant in (select app.member_orgs())
              or exists (select 1 from identity.engagements e
                          where e.pme_org_id = p_tenant and e.status = 'actif'
                            and e.cabinet_org_id in (select app.member_orgs())))
      then app.refuser_lecture_de_licence()
    else coalesce(
      (select c.statut from facturation.licence_organisations lo
         join facturation.consommation_v c on c.licence_id = lo.licence_id
        where lo.tenant_id = p_tenant),
      case when facturation.societe_sans_licence(p_tenant) then 'sans_licence' else 'active' end)
      = 'active'
      -- Un essai terminé sans paiement ferme le dossier (25 novembre 2026) : seul le
      -- paiement le rouvre.
      and not exists (select 1 from facturation.licence_organisations lo
                        join facturation.essais e on e.licence_id = lo.licence_id
                       where lo.tenant_id = p_tenant and e.converti_le is null
                         and e.fin <= (select plateforme.jour_de_la_plateforme()))
      -- Ce qui est dû et pas payé dans le délai réglé en tour ferme le dossier (D12) ; le
      -- paiement le rouvre.
      and not exists (select 1 from facturation.licence_organisations lo
                        cross join lateral facturation.demande_due_ouverte(lo.licence_id) d
                       where lo.tenant_id = p_tenant
                         and d.ferme_le <= (select plateforme.jour_de_la_plateforme()))
      -- Demander une autre offre retire la demande due : la dette, elle, reste, et son délai aussi.
      and not exists (select 1 from facturation.licence_organisations lo
                       where lo.tenant_id = p_tenant
                         and facturation.ferme_par_une_dette_remplacee(lo.licence_id))
      -- La comptabilité qui paie cet abonnement n'a pas réglé son relevé dans le délai de la
      -- tour (D11) : l'abonnement est suspendu ; son paiement le rouvre.
      and not exists (select 1 from facturation.releves_cabinet r
                        cross join lateral facturation.retard_du_releve(r.cabinet_id) x
                        join facturation.payeurs_v pv
                          on pv.payeur_type = 'cabinet' and pv.payeur_tenant_id = r.cabinet_id
                         and pv.du <= (select plateforme.jour_de_la_plateforme())
                         and (pv.au_exclu is null or pv.au_exclu > (select plateforme.jour_de_la_plateforme()))
                        join facturation.licence_organisations lo on lo.licence_id = pv.licence_id
                       where lo.tenant_id = p_tenant and x.releve_id = r.id
                         and x.suspendu_le <= (select plateforme.jour_de_la_plateforme()))
  end;
$function$;

commit;
