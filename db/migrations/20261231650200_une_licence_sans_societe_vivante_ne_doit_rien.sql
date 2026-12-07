-- Une licence sans société vivante ne doit rien, et cela se voit (décision du CEO du 6 décembre 2026).
--
-- CE QUI ÉTAIT FAUX.
--   1. Le robot horaire (`fabrique.facturation_des_pme`) passe sur toute licence non résiliée dont le
--      titulaire paie, sans regarder ses sociétés. Une licence dont TOUTES les sociétés sont archivées
--      restait facturée au prix de base : `societe_facturee` retombe sur la première société, même
--      archivée, `periode_due` et `devis_de_periode` ne comptent pas les sociétés vivantes, et le garde
--      `une_societe_archivee_ne_souscrit_rien` (20261231600640) laisse passer le robot (sans JWT).
--   2. Dans `du_a_payer`, le refus `licence_sans_societe` est levé AVANT `demandes_a_retirer` : la
--      demande déjà ouverte d'une licence vide restait « à payer » pour toujours (l'exception annule
--      tout le bloc de la licence dans le robot).
--   3. L'archivage ne détache pas la société (R7) et n'arrêtait pas la licence : rien ne le disait.
--
-- CE QUE POSE CETTE MIGRATION (une seule règle : `facturation.societe_comptee`, déjà lue par `places_v`).
--   - `facturation.licence_sans_societe_vivante(licence)` : aucune société rattachée n'est comptée.
--   - `du_a_payer` : une licence sans société vivante retire TOUTES ses demandes ouvertes (motif
--     `aucune_societe_vivante`) avant tout chiffrage, et ne lève plus. Sans aucune société rattachée,
--     le blocage `passage_en_erreur` / `refus.facturation.licence_sans_societe` est inscrit et la
--     fonction rend `{"bloque": …}` ; le robot le compte comme une erreur et ne le lève pas. Les portes
--     interactives (rejouer, reposer, reprise après désignation, facturer sur le champ) passent par
--     `du_a_payer_exige`, qui lève la même clé qu'avant.
--   - Suspension nommée : `licence_suivre_ses_societes` suspend une licence active dont la dernière
--     société vivante est archivée (motif `sans_societe_vivante`), et la reprend quand une société est
--     rétablie ou rejoint la licence. Chaque passage écrit une intervention (journal de la tour), un
--     événement d'audit, et avertit le titulaire (gabarits `licence.suspendue_sans_societe` et
--     `licence.reprise_societe_retablie`, application et courriel, fr/en/ar). Une licence suspendue pour
--     une autre raison (impayé, cabinet, demande du client) n'est jamais touchée. Les factures émises ne
--     changent pas (394500) ; la période payée reste telle quelle, sans crédit (D9·28/11).
--     Portée par deux déclencheurs, sur les portes existantes : l'archivage et le rétablissement
--     (`identity.organizations.archived_at`), le rattachement (`licence_organisations`). Le premier passe
--     AVANT `organizations_retablies_se_facturent_sur_le_champ` (ordre des noms) : la licence est reprise
--     avant d'être chiffrée.
--   - La tour : la famille `licence_sans_societe` lit aussi l'état (une licence sans société rattachée,
--     même si le robot n'est pas passé) ; la carte « Licences » nomme le titulaire et le motif de
--     suspension (`plateforme.nom_du_titulaire`).
--   - Le garde de 600640 lit la même règle, et le robot n'y échappe plus quand il crée une demande ou un
--     paiement pour une licence sans société vivante (un paiement déjà fait s'inscrit toujours).
--   - Rattrapage, une fois : les demandes encore ouvertes des licences sans société vivante sont
--     retirées. Aucune suspension ni aucun avis n'est posé par la migration : le passage suivant du robot
--     (ou le prochain archivage) le fait par le chemin normal.
--
-- REJEU (R11) : `create or replace`, `drop … if exists`, contraintes recréées ; aucune donnée de
-- référence datée du jour (gabarits et diffusions datés en littéral, `on conflict do nothing` sans
-- clé naturelle : gardé par `not exists`).
--
-- _Gardé par_ apps/api/src/facturation/une-licence-sans-societe-vivante-ne-doit-rien.test.ts.

begin;

-- 1. Les deux motifs nommés ------------------------------------------------------------------------
alter table facturation.demandes_retirees drop constraint if exists demandes_retirees_motif_check;
alter table facturation.demandes_retirees add constraint demandes_retirees_motif_check
  check (motif = any (array['plus_rien_a_payer', 'devis_perime', 'remplacee_par_une_periode',
                            'aucune_societe_vivante']));

alter table facturation.licences drop constraint if exists licences_motif_suspension_check;
alter table facturation.licences add constraint licences_motif_suspension_check
  check (motif_suspension = any (array['impaye', 'detachement_cabinet', 'demande_client',
                                       'sans_societe_vivante']));

insert into ref.labels (ns, key, locale, value) values
  ('licence_motif_suspension', 'sans_societe_vivante', 'fr', 'Plus aucune société vivante'),
  ('licence_motif_suspension', 'sans_societe_vivante', 'en', 'No active company left'),
  ('licence_motif_suspension', 'sans_societe_vivante', 'ar', 'لم تعد هناك أي شركة نشطة')
on conflict (ns, key, locale) do nothing;

-- 2. La règle, lue en un seul endroit --------------------------------------------------------------
create or replace function facturation.licence_sans_societe_vivante(p_licence uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from facturation.licence_organisations lo
                      where lo.licence_id = p_licence and facturation.societe_comptee(lo.tenant_id))
$$;
revoke all on function facturation.licence_sans_societe_vivante(uuid) from public, anon, authenticated;

-- 3. Les avis au titulaire -------------------------------------------------------------------------
insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton)
select v.* from (values
  ('licence.suspendue_sans_societe', 'app', 'fr', null::text,
   'Votre abonnement {{offre}} est suspendu',
   'Plus aucune société active n''est rattachée à cet abonnement : il est suspendu et rien ne vous sera demandé. Il reprend dès qu''une société est rétablie.',
   null::text, null::text, date '2026-12-06', 'alerte'),
  ('licence.suspendue_sans_societe', 'app', 'en', null,
   'Your {{offre}} subscription is suspended',
   'No active company is attached to this subscription any more: it is suspended and nothing will be asked of you. It resumes as soon as a company is restored.',
   null, null, date '2026-12-06', 'alerte'),
  ('licence.suspendue_sans_societe', 'app', 'ar', null,
   'تم تعليق اشتراككم {{offre}}',
   'لم تعد أي شركة نشطة مرتبطة بهذا الاشتراك: تم تعليقه ولن يُطلب منكم أي مبلغ. يستأنف فور استعادة إحدى الشركات.',
   null, null, date '2026-12-06', 'alerte'),
  ('licence.suspendue_sans_societe', 'email', 'fr', null,
   'Votre abonnement {{offre}} est suspendu',
   'Plus aucune société active n''est rattachée à cet abonnement : il est suspendu et rien ne vous sera demandé. Les factures déjà émises restent telles quelles. Il reprend dès qu''une société est rétablie.',
   null, null, date '2026-12-06', 'alerte'),
  ('licence.suspendue_sans_societe', 'email', 'en', null,
   'Your {{offre}} subscription is suspended',
   'No active company is attached to this subscription any more: it is suspended and nothing will be asked of you. Invoices already issued stay as they are. It resumes as soon as a company is restored.',
   null, null, date '2026-12-06', 'alerte'),
  ('licence.suspendue_sans_societe', 'email', 'ar', null,
   'تم تعليق اشتراككم {{offre}}',
   'لم تعد أي شركة نشطة مرتبطة بهذا الاشتراك: تم تعليقه ولن يُطلب منكم أي مبلغ. تبقى الفواتير الصادرة كما هي. يستأنف فور استعادة إحدى الشركات.',
   null, null, date '2026-12-06', 'alerte'),
  ('licence.reprise_societe_retablie', 'app', 'fr', null,
   'Votre abonnement {{offre}} reprend',
   'Une société active est de nouveau rattachée à cet abonnement : il reprend.',
   null, null, date '2026-12-06', 'succes'),
  ('licence.reprise_societe_retablie', 'app', 'en', null,
   'Your {{offre}} subscription resumes',
   'An active company is attached to this subscription again: it resumes.',
   null, null, date '2026-12-06', 'succes'),
  ('licence.reprise_societe_retablie', 'app', 'ar', null,
   'استؤنف اشتراككم {{offre}}',
   'أصبحت شركة نشطة مرتبطة بهذا الاشتراك من جديد: استؤنف.',
   null, null, date '2026-12-06', 'succes'),
  ('licence.reprise_societe_retablie', 'email', 'fr', null,
   'Votre abonnement {{offre}} reprend',
   'Une société active est de nouveau rattachée à cet abonnement : il reprend.',
   null, null, date '2026-12-06', 'succes'),
  ('licence.reprise_societe_retablie', 'email', 'en', null,
   'Your {{offre}} subscription resumes',
   'An active company is attached to this subscription again: it resumes.',
   null, null, date '2026-12-06', 'succes'),
  ('licence.reprise_societe_retablie', 'email', 'ar', null,
   'استؤنف اشتراككم {{offre}}',
   'أصبحت شركة نشطة مرتبطة بهذا الاشتراك من جديد: استؤنف.',
   null, null, date '2026-12-06', 'succes')
) as v(code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton)
where not exists (select 1 from notif.gabarits g
                   where g.code = v.code and g.canal = v.canal and g.locale = v.locale
                     and g.effective_from = v.effective_from);

insert into notif.diffusions (code, canal, gabarit, valid_from)
select v.code, 'email', v.code, date '2026-12-06'
  from (values ('licence.suspendue_sans_societe'), ('licence.reprise_societe_retablie')) as v(code)
 where not exists (select 1 from notif.diffusions d where d.code = v.code and d.canal = 'email');

-- 4. Suivre ses sociétés : suspendre, reprendre, le dire ------------------------------------------
create or replace function facturation.licence_suivre_ses_societes(p_licence uuid, p_acteur uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  l        facturation.licences;
  v_tenant uuid;
  v_acteur uuid;
  v_offre  text;
  v_cle    text;
begin
  select x.* into l from facturation.licences x where x.id = p_licence for update;
  if l.id is null or l.statut = 'resiliee'
     or not exists (select 1 from facturation.licence_organisations lo where lo.licence_id = p_licence) then
    return null;
  end if;
  v_tenant := facturation.societe_facturee(p_licence);
  v_acteur := coalesce(auth.uid(), p_acteur,
                       (select r.decide_par from plateforme.facturation_auto_en_vigueur('pme') r),
                       l.titulaire);
  v_offre := coalesce((select f.offre_code from facturation.forfait_courant_v f
                        where f.licence_id = p_licence), l.offre_code);
  v_cle := ':' || p_licence::text || ':' || to_char(clock_timestamp(), 'YYYYMMDDHH24MISSUS');

  if l.statut = 'active' and facturation.licence_sans_societe_vivante(p_licence) then
    perform facturation.demandes_a_retirer(p_licence, 'aucune_societe_vivante');
    update facturation.licences
       set statut = 'suspendue', suspendue_le = now(), motif_suspension = 'sans_societe_vivante',
           updated_at = now()
     where id = p_licence;
    insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
    values (p_licence, 'suspension',
            'Suspension automatique : la dernière société vivante de la licence est archivée',
            'sans_societe_vivante');
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, v_acteur, 'licence.suspendue_sans_societe', 'facturation', 'licences', p_licence,
            jsonb_build_object('motif', 'sans_societe_vivante', 'offre', v_offre,
                               'titulaire', l.titulaire));
    perform notif.emettre(v_tenant, 'licence.suspendue_sans_societe',
                          jsonb_build_object('offre', v_offre, 'licence_id', p_licence),
                          l.titulaire, 'licence.suspendue_sans_societe' || v_cle);
    return 'suspendue';
  end if;

  if l.statut = 'suspendue' and l.motif_suspension = 'sans_societe_vivante'
     and not facturation.licence_sans_societe_vivante(p_licence) then
    update facturation.licences
       set statut = 'active', suspendue_le = null, motif_suspension = null, updated_at = now()
     where id = p_licence;
    insert into plateforme.interventions (licence_id, acte, motif, valeur_text)
    values (p_licence, 'reprise',
            'Reprise automatique : une société vivante est de nouveau rattachée à la licence',
            'sans_societe_vivante');
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, v_acteur, 'licence.reprise_societe_retablie', 'facturation', 'licences', p_licence,
            jsonb_build_object('motif', 'sans_societe_vivante', 'offre', v_offre,
                               'titulaire', l.titulaire));
    perform notif.emettre(v_tenant, 'licence.reprise_societe_retablie',
                          jsonb_build_object('offre', v_offre, 'licence_id', p_licence),
                          l.titulaire, 'licence.reprise_societe_retablie' || v_cle);
    return 'reprise';
  end if;
  return null;
end
$$;
revoke all on function facturation.licence_suivre_ses_societes(uuid, uuid) from public, anon, authenticated;

create or replace function facturation.la_licence_suit_ses_societes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_licence uuid;
begin
  if tg_table_name = 'organizations' then
    select lo.licence_id into v_licence
      from facturation.licence_organisations lo where lo.tenant_id = new.id;
  else
    v_licence := new.licence_id;
  end if;
  if v_licence is not null then
    perform facturation.licence_suivre_ses_societes(v_licence, null);
  end if;
  return null;
end
$$;
revoke all on function facturation.la_licence_suit_ses_societes() from public, anon, authenticated;

drop trigger if exists organizations_archivees_suivent_leur_licence on identity.organizations;
create trigger organizations_archivees_suivent_leur_licence
  after update of archived_at on identity.organizations
  for each row when (old.archived_at is distinct from new.archived_at)
  execute function facturation.la_licence_suit_ses_societes();

drop trigger if exists licence_organisations_reprennent_la_licence on facturation.licence_organisations;
create trigger licence_organisations_reprennent_la_licence
  after insert on facturation.licence_organisations
  for each row execute function facturation.la_licence_suit_ses_societes();

-- 5. Les portes interactives gardent leur refus ---------------------------------------------------
create or replace function facturation.du_a_payer_exige(p_licence uuid, p_jour date, p_acteur uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res jsonb := facturation.du_a_payer(p_licence, p_jour, p_acteur);
begin
  if v_res ? 'bloque' then
    raise exception 'refus.facturation.licence_sans_societe' using errcode = 'check_violation';
  end if;
  return v_res;
end
$$;
revoke all on function facturation.du_a_payer_exige(uuid, date, uuid) from public, anon, authenticated;

-- 6. Les corps qui lisent la règle (derniers corps : 397820, 397800, 397100 et suivants ; une ligne
--    change dans chacun, le reste est repris tel quel) -------------------------------------------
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
    l.titulaire, 'a_payer:' || v_pid::text, notif.fenetre_de('rappel_annuel'));
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne', v_pid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', v_devis ->> 'cause',
                             'du', v_devis -> 'periode' ->> 'du',
                             'au', (v_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', o.due_depuis));
  return v_res;
end $function$;

CREATE OR REPLACE FUNCTION fabrique.facturation_des_pme(p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage  plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_depuis   date;
  r          record;
  v_res      jsonb;
  v_cle      text;
  v_emises   integer := 0;
  v_deja     integer := 0;
  v_rien     integer := 0;
  v_demandes integer := 0;
  v_rejouees integer := 0;
  v_factures jsonb := '[]'::jsonb;
  v_erreurs  jsonb := '[]'::jsonb;
begin
  if not coalesce(v_reglage.actif, false) then
    return jsonb_build_object('etat', 'coupee');
  end if;
  -- Un dossier fermé pour impayé se dit chaque jour, une fois par demande (audit des silences S08).
  perform facturation.dossiers_fermes_dire();
  if exists (select 1 from fabrique.facturations_du_jour x
              where x.jour = p_jour and x.decision_id = v_reglage.id) then
    -- Le jour est passé, mais une licence qu'il a laissée en erreur ne l'est pas : elle se rejoue
    -- (la cause peut avoir été réparée depuis), et se lève toute seule quand elle passe.
    for r in
      select b.objet as licence_id, b.societe
        from facturation.blocages_ouverts_v b
       where b.famille = 'passage_en_erreur' and b.detail ->> 'perimetre' = 'pme'
       order by b.depuis, b.blocage_id
    loop
      begin
        v_res := facturation.du_a_payer(r.licence_id, p_jour, v_reglage.decide_par);
        if v_res ? 'bloque' then
          -- Toujours sans société : le blocage reste ouvert (du_a_payer l'a gardé), il se compte.
          v_erreurs := v_erreurs || jsonb_build_object(
            'licence', r.licence_id, 'periode', p_jour, 'cle', v_res ->> 'bloque', 'etat', '23514');
        else
          perform facturation.blocage_lever('passage_en_erreur', r.licence_id, 'rejoue',
                                            'Rejoué par le passage du jour', null);
          v_rejouees := v_rejouees + 1;
        end if;
      exception when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        perform facturation.blocage_inscrire('passage_en_erreur', r.licence_id, r.societe, v_cle,
                                             jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
      end;
    end loop;
    return jsonb_build_object('etat', 'deja_passee', 'decision', v_reglage.id,
                              'rejouees', v_rejouees, 'erreurs', jsonb_array_length(v_erreurs),
                              'detail_erreurs', v_erreurs);
  end if;

  v_depuis := (p_jour - make_interval(months => v_reglage.rattrapage_mois))::date;
  for r in
    select distinct pv.licence_id
      from facturation.payeurs_v pv
      join facturation.licences l on l.id = pv.licence_id and l.statut <> 'resiliee'
     where pv.payeur_type = 'titulaire'
       and pv.du <= p_jour
       and (pv.au_exclu is null or pv.au_exclu > v_depuis)
     order by 1
  loop
    begin
      -- D7 (25 novembre 2026) : le passage n'émet plus de facture au titulaire. Ce qui est dû
      -- devient une demande à payer ; la facture naît au paiement.
      v_res := facturation.du_a_payer(r.licence_id, p_jour, v_reglage.decide_par);
      if v_res ? 'bloque' then
        -- Une licence sans aucune société : ses demandes sont retirées, le blocage nommé reste ouvert.
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', v_res ->> 'bloque', 'etat', '23514');
        continue;
      end if;
      if v_res is null then
        v_rien := v_rien + 1;
      elsif coalesce((v_res ->> 'deja')::boolean, false) then
        v_deja := v_deja + 1;
      elsif coalesce((v_res ->> 'par_acompte')::boolean, false) then
        v_emises := v_emises + 1;   -- réglée par un solde créditeur : la facture est née.
      else
        v_demandes := v_demandes + 1;
        v_factures := v_factures || jsonb_build_object(
          'licence', r.licence_id, 'paiement', v_res -> 'paiement' -> 'paiement_id');
      end if;
      perform facturation.blocage_lever('passage_en_erreur', r.licence_id, 'rejoue',
                                        'La licence passe', null);
      perform facturation.blocage_lever('demande_non_posee', r.licence_id, 'rejoue',
                                        'Posée par le passage du jour', null);
    exception
      when unique_violation then
        -- « Déjà fait » seulement si une demande ou une période couvre réellement le jour ; sinon un
        -- conflit d'unicité inattendu se nomme et se compte comme une erreur.
        if exists (select 1 from facturation.demande_due_ouverte(r.licence_id))
           or exists (select 1 from facturation.periode_effective(r.licence_id, p_jour)) then
          v_deja := v_deja + 1;
        else
          v_cle := 'refus.facturation.conflit_inattendu';
          perform facturation.blocage_inscrire(
            'passage_en_erreur', r.licence_id, facturation.societe_facturee(r.licence_id), v_cle,
            jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
          v_erreurs := v_erreurs || jsonb_build_object(
            'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
        end if;
      when others then
        v_cle := facturation.cle_du_refus(sqlerrm);
        perform facturation.blocage_inscrire(
          'passage_en_erreur', r.licence_id, facturation.societe_facturee(r.licence_id), v_cle,
          jsonb_build_object('perimetre', 'pme', 'jour', p_jour));
        v_erreurs := v_erreurs || jsonb_build_object(
          'licence', r.licence_id, 'periode', p_jour, 'cle', v_cle, 'etat', sqlstate);
    end;
  end loop;

  insert into fabrique.facturations_du_jour
    (perimetre, jour, decision_id, emises, deja_emises, rien_a_facturer, erreurs, demandes, detail)
  values ('pme', p_jour, v_reglage.id, v_emises, v_deja, v_rien, jsonb_array_length(v_erreurs),
          v_demandes,
          jsonb_build_object('demandes', v_factures, 'erreurs', v_erreurs, 'depuis', v_depuis));

  return jsonb_build_object(
    'etat', 'passee', 'decision', v_reglage.id,
    'emises', v_emises, 'deja_emises', v_deja, 'rien_a_facturer', v_rien,
    'demandes', v_demandes, 'a_payer', v_factures,
    'erreurs', jsonb_array_length(v_erreurs), 'detail_erreurs', v_erreurs);
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.facturation_rejouer(p_perimetre text, p_objet uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_reglage plateforme.reglages_facturation_auto;
  v_jour    date;
  v_n       integer := 0;
  r         record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_perimetre not in ('pme', 'cabinets') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from facturation.blocages_ouverts_v b
                  where b.famille = 'passage_en_erreur' and b.objet = p_objet
                    and b.detail ->> 'perimetre' = p_perimetre) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte(p_perimetre) then
    raise exception 'refus.facturation_auto.coupee' using errcode = 'check_violation';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  if p_perimetre = 'pme' then
    perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_objet::text, 0));
    perform facturation.du_a_payer_exige(p_objet, v_jour, auth.uid());
    v_n := facturation.blocage_lever('passage_en_erreur', p_objet, 'rejoue', v_motif, auth.uid());
  else
    v_reglage := plateforme.facturation_auto_en_vigueur('cabinets');
    for r in
      select (b.detail ->> 'periode')::date as periode from facturation.blocages_ouverts_v b
       where b.famille = 'passage_en_erreur' and b.objet = p_objet
         and b.detail ->> 'perimetre' = 'cabinets'
       order by 1
    loop
      perform facturation.releve_etablir(p_objet, r.periode, auth.uid());
      v_n := v_n + facturation.blocage_lever('passage_en_erreur', p_objet, 'rejoue', v_motif,
                                             auth.uid(), r.periode::text);
    end loop;
  end if;
  return jsonb_build_object('perimetre', p_perimetre, 'objet', p_objet, 'jour', v_jour, 'leves', v_n);
end
$function$;

CREATE OR REPLACE FUNCTION plateforme.demande_reposer(p_licence uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_res   jsonb;
  l       record;
  v_n     integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  if not exists (select 1 from facturation.blocages_ouverts_v b
                  where b.famille = 'demande_non_posee' and b.objet = p_licence)
     and not exists (select 1 from facturation.paiements_a_regulariser_ouverts_v v
                       join facturation.paiements_en_ligne p on p.id = v.paiement_id
                      where v.effet = 'demande_a_poser' and p.licence_id = p_licence) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  if not plateforme.facturation_auto_ouverte('pme') then
    raise exception 'refus.facturation_auto.coupee' using errcode = 'check_violation';
  end if;
  v_res := facturation.du_a_payer_exige(p_licence, facturation.jour_de_la_plateforme(), auth.uid());
  v_n := facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue', v_motif, auth.uid());
  for l in
    select distinct v.paiement_id from facturation.paiements_a_regulariser_ouverts_v v
      join facturation.paiements_en_ligne p on p.id = v.paiement_id
     where v.effet = 'demande_a_poser' and p.licence_id = p_licence
  loop
    perform facturation.a_regulariser_clore(l.paiement_id, 'demande_a_poser', 'repris', v_motif);
  end loop;
  return jsonb_build_object('licence', p_licence, 'demande', v_res);
end
$function$;

CREATE OR REPLACE FUNCTION facturation.facturer_sur_le_champ(p_licence uuid, p_jour date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_reglage plateforme.reglages_facturation_auto := plateforme.facturation_auto_en_vigueur('pme');
  v_jour    date;
  v_res     jsonb;
begin
  if p_licence is null or not coalesce(v_reglage.actif, false) then
    return null;
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  -- Une date d'effet à venir ne rend rien dû aujourd'hui : le passage du jour le posera.
  if p_jour is not null and p_jour > v_jour then
    return null;
  end if;
  -- D7 : un changement ne facture pas ; ce qu'il rend dû devient une demande à payer. Aucun
  -- attrapage ici : l'échec se lève, nommé, à qui a fait le geste.
  v_res := facturation.du_a_payer_exige(p_licence, v_jour, v_reglage.decide_par);
  perform facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue',
                                    'Posée par un changement ultérieur', null);
  return v_res;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.licence_reprendre_apres_designation(p_licence uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_res jsonb;
begin
  if plateforme.facturation_auto_ouverte('pme') then
    v_res := facturation.du_a_payer_exige(p_licence, facturation.jour_de_la_plateforme(), auth.uid());
  end if;
  perform facturation.blocage_lever('passage_en_erreur', p_licence, 'rejoue', p_motif, auth.uid());
  perform facturation.blocage_lever('demande_non_posee', p_licence, 'rejoue', p_motif, auth.uid());
  return jsonb_build_object('licence', p_licence, 'demande', v_res);
end
$function$;

-- 7. Le garde de 600640 : la même règle, et le robot n'y échappe plus -----------------------------
create or replace function facturation.une_societe_archivee_ne_souscrit_rien()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paiement facturation.paiements_en_ligne%rowtype;
  v_societe  uuid;
  v_licence  uuid;
  v_serveur  boolean := auth.uid() is null and app.api_tenant() is null;
begin
  if (select app.service()) is not null then
    return new;
  end if;
  if tg_table_name = 'montees_demandees' then
    v_societe := new.par_societe;
    v_licence := new.licence_id;
  else
    if tg_table_name = 'paiements_en_ligne' then
      v_paiement := new;
    else
      select * into v_paiement from facturation.paiements_en_ligne p where p.id = new.paiement_id;
    end if;
    v_licence := v_paiement.licence_id;
    v_societe := coalesce(v_paiement.payeur_tenant_id,
                          (select m.par_societe from facturation.montees_demandees m
                            where m.id = v_paiement.montee_demandee_id));
  end if;
  if v_serveur then
    -- Le robot (sans personne derrière l'appel) ne crée ni demande ni paiement pour une licence sans
    -- société vivante. Un paiement déjà fait (`paiement_evenements`, le retour du prestataire) s'inscrit
    -- toujours : l'argent reçu ne se refuse pas, il devient un solde que la tour voit.
    if tg_table_name in ('montees_demandees', 'paiements_en_ligne') and v_licence is not null
       and facturation.licence_sans_societe_vivante(v_licence) then
      raise exception 'refus.societe.archivee'
        using errcode = '42501', hint = 'organisation.archivee';
    end if;
    return new;
  end if;
  if (not facturation.societe_comptee(v_societe)
      or (v_licence is not null
          and exists (select 1 from facturation.licence_organisations lo
                       where lo.licence_id = v_licence)
          and facturation.licence_sans_societe_vivante(v_licence)))
     and not app.is_platform() then
    raise exception 'refus.societe.archivee'
      using errcode = '42501', hint = 'organisation.archivee';
  end if;
  return new;
end
$$;

-- 8. La tour : une licence sans société se lit aussi par son état ---------------------------------
create or replace function plateforme.a_traiter_de_la_licence_sans_societe()
returns table(famille text, objet_id uuid, societe uuid, montant numeric, devise text,
              depuis timestamp with time zone, cle_du_refus text, porte text)
language sql
stable
security definer
set search_path = ''
as $$
  select 'licence_sans_societe'::text, b.objet, b.societe, null::numeric, null::text, b.depuis, b.cle,
         plateforme.porte_de_reparation_de_licence(b.cle)
    from facturation.blocages_ouverts_v b
   where b.cle = 'refus.facturation.licence_sans_societe'
     and exists (select 1 from facturation.licences l where l.id = b.objet)
  union all
  -- Le robot n'est pas passé (périmètre coupé, licence hors de sa fenêtre) : l'état suffit à la dire.
  select 'licence_sans_societe'::text, l.id, null::uuid, null::numeric, null::text, l.created_at,
         'refus.facturation.licence_sans_societe'::text,
         plateforme.porte_de_reparation_de_licence('refus.facturation.licence_sans_societe')
    from facturation.licences l
   where l.statut <> 'resiliee'
     and not exists (select 1 from facturation.licence_organisations lo where lo.licence_id = l.id)
     and not exists (select 1 from facturation.blocages_ouverts_v b
                      where b.objet = l.id and b.cle = 'refus.facturation.licence_sans_societe')
$$;

-- La carte « Licences » de la tour nomme le titulaire : une licence sans société se rattache encore à
-- quelqu'un (sans lui, une licence vide ne s'attribue à personne). Lecture réservée à la plateforme.
create or replace function plateforme.nom_du_titulaire(p_licence uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select app.nom_au_moment(l.titulaire)
    from facturation.licences l
   where l.id = p_licence and app.is_platform()
$$;
revoke all on function plateforme.nom_du_titulaire(uuid) from public, anon;
grant execute on function plateforme.nom_du_titulaire(uuid) to authenticated;

-- 9. Rattrapage, une fois : les demandes ouvertes des licences sans société vivante se retirent ----
select facturation.demandes_a_retirer(l.id, 'aucune_societe_vivante')
  from facturation.licences l
 where l.statut <> 'resiliee' and facturation.licence_sans_societe_vivante(l.id);

commit;
