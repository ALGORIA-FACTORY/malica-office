-- Une licence que la facturation ne peut pas servir se dit, avec sa porte (lot S1a, audit des silences
-- S10 ; règle R8 : aucun silence, chaque état bloqué a sa porte). Le cas « sans tarif » est celui de la
-- migration 20261231397500 (la tour n'a pas de geste sur un tarif : c'est une décision commerciale, voir
-- plus bas).
--
-- Cause. (1) Une licence dont la société a disparu n'avait aucune demande ; l'échec du passage portait la
-- clé générique d'une violation de contrainte, et sa seule porte « rejouer » ne répare rien. (2) Un
-- titulaire dont le profil a disparu (ou sans nom) ne peut être nommé sur aucune facture : l'échec se
-- répétait chaque jour, sans autre porte que « rejouer ». (Le titulaire NUL est impossible : la colonne
-- est obligatoire, prouvé par l'épreuve.)
--
-- Ce que pose cette migration :
--   1. `du_a_payer` nomme l'échec d'une licence sans société : `refus.facturation.licence_sans_societe` ;
--   2. la tour liste ces deux états (familles `licence_sans_societe`, `licence_sans_titulaire`), qu'une
--      passe du robot ait eu lieu ou non ;
--   3. `plateforme.licence_rattacher` désigne la société (règle de légitimité du rattachement :
--      le titulaire dirige la société) ; `plateforme.licence_designer_titulaire` désigne un nouveau
--      titulaire parmi les dirigeants d'une société de la licence, par la même trace qu'une
--      transmission (table `transmissions`, audit) ; chacune repose la demande et lève le blocage du
--      passage.
-- Paramètre à confirmer par la tour : le TARIF d'une licence antérieure à la grille est une décision
-- commerciale, jamais inventée par le code ; la porte existante est la publication d'une grille datée
-- plus tôt (`plateforme.grille_publier`, date d'effet à décider par le CEO).
--
-- Fonction partagée touchée, au plus petit changement : `facturation.du_a_payer` (le bloc de refus après
-- la lecture de la société) ; `plateforme.a_traiter_suite` (deux unions de plus).

begin;

-- ---------------------------------------------------------------- 1. l'échec se nomme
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
begin
  if not plateforme.facturation_auto_ouverte('pme') then
    return null;
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence and x.statut <> 'resiliee';
  if l.id is null or l.titulaire is null then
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
  perform notif.emettre(v_tenant, 'abonnement.a_payer',
    jsonb_build_object('paiement_id', v_pid,
                       'ttc', facturation.montant_en_texte(v_ttc - v_credit, v_devis ->> 'devise'),
                       'devise', v_devis ->> 'devise',
                       'offre', coalesce((ref.offre_a(v_devis ->> 'offre', p_jour)).libelle,
                                         v_devis ->> 'offre'),
                       'echeance_longue', to_char(o.ferme_le - 1, 'DD/MM/YYYY')),
    l.titulaire, 'a_payer:' || v_pid::text, interval '400 days');
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne', v_pid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', v_devis ->> 'cause',
                             'du', v_devis -> 'periode' ->> 'du',
                             'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', o.due_depuis));
  return v_res;
end $function$;

-- ---------------------------------------------------------------- 2. les portes
-- Rattacher la licence orpheline à une société : la règle de légitimité du rattachement s'applique.
create or replace function plateforme.licence_rattacher(p_licence uuid, p_societe uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  l       facturation.licences;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence and x.statut <> 'resiliee';
  if l.id is null then
    raise exception 'refus.facturation.licence_introuvable' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  if exists (select 1 from facturation.licence_organisations lo where lo.licence_id = p_licence) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Le déclencheur du rattachement refuse une société que le titulaire ne dirige pas.
  insert into facturation.licence_organisations (licence_id, tenant_id) values (p_licence, p_societe);
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_societe, auth.uid(), 'licence.societe_designee', 'facturation', 'licences', p_licence,
          jsonb_build_object('motif', v_motif));
  return facturation.licence_reprendre_apres_designation(p_licence, v_motif);
end
$function$;
revoke all on function plateforme.licence_rattacher(uuid, uuid, text) from public, anon;
grant execute on function plateforme.licence_rattacher(uuid, uuid, text) to authenticated;

-- Ce que les deux portes font une fois la licence réparée : la demande se repose, le blocage se lève.
create or replace function facturation.licence_reprendre_apres_designation(p_licence uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_res jsonb;
begin
  if plateforme.facturation_auto_ouverte('pme') then
    v_res := facturation.du_a_payer(p_licence, facturation.jour_de_la_plateforme(), auth.uid());
  end if;
  perform facturation.blocage_lever('passage_en_erreur', p_licence, 'rejoue', p_motif, auth.uid());
  perform facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue', p_motif, auth.uid());
  return jsonb_build_object('licence', p_licence, 'demande', v_res);
end
$function$;
revoke all on function facturation.licence_reprendre_apres_designation(uuid, text)
  from public, anon, authenticated;

-- Désigner un nouveau titulaire quand l'actuel ne peut être nommé sur aucune facture.
create or replace function plateforme.licence_designer_titulaire(p_licence uuid, p_nouveau uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  l         facturation.licences;
  v_tenant  uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_nouveau is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence and x.statut <> 'resiliee';
  if l.id is null then
    raise exception 'refus.facturation.licence_introuvable' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  -- Ce n'est pas un geste général de transmission : il ne répare qu'un titulaire sans nom.
  if exists (select 1 from identity.profiles pr
              where pr.user_id = l.titulaire and length(btrim(coalesce(pr.display_name, ''))) > 0) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Le nouveau titulaire dirige une société de la licence et peut être nommé sur une facture.
  if not exists (select 1 from facturation.licence_organisations lo
                   join identity.memberships m on m.tenant_id = lo.tenant_id
                  where lo.licence_id = p_licence and m.user_id = p_nouveau and m.role = 'dirigeant')
     or not exists (select 1 from identity.profiles pr
                     where pr.user_id = p_nouveau
                       and length(btrim(coalesce(pr.display_name, ''))) > 0) then
    raise exception 'refus.licence.a_un_proprietaire' using errcode = '22023';
  end if;
  perform set_config('facturation.transmission', p_licence::text, true);
  update facturation.licences set titulaire = p_nouveau where id = p_licence;
  perform set_config('facturation.transmission', '', true);
  insert into facturation.transmissions (licence_id, de, a) values (p_licence, l.titulaire, p_nouveau);
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'licence.titulaire_designe', 'facturation', 'licences', p_licence,
            jsonb_build_object('de', l.titulaire, 'a', p_nouveau, 'motif', v_motif));
  end if;
  return facturation.licence_reprendre_apres_designation(p_licence, v_motif);
end
$function$;
revoke all on function plateforme.licence_designer_titulaire(uuid, uuid, text) from public, anon;
grant execute on function plateforme.licence_designer_titulaire(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------- 3. la tour
create or replace function plateforme.a_traiter_de_la_licence_sans_societe()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'licence_sans_societe'::text, l.id, null::uuid, null::numeric, null::text,
         l.created_at, 'refus.facturation.licence_sans_societe'::text,
         'plateforme.licence_rattacher'::text
    from facturation.licences l
   where l.statut <> 'resiliee'
     and not exists (select 1 from facturation.licence_organisations lo where lo.licence_id = l.id)
$function$;
revoke all on function plateforme.a_traiter_de_la_licence_sans_societe() from public, anon, authenticated;

create or replace function plateforme.a_traiter_de_la_licence_sans_titulaire()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'licence_sans_titulaire'::text, l.id, facturation.societe_facturee(l.id), null::numeric,
         null::text, l.created_at, 'refus.facturation.destinataire_sans_nom'::text,
         'plateforme.licence_designer_titulaire'::text
    from facturation.licences l
   where l.statut <> 'resiliee'
     and not exists (select 1 from identity.profiles pr
                      where pr.user_id = l.titulaire
                        and length(btrim(coalesce(pr.display_name, ''))) > 0)
$function$;
revoke all on function plateforme.a_traiter_de_la_licence_sans_titulaire() from public, anon, authenticated;

create or replace function plateforme.a_traiter_suite()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
$function$;

commit;
