-- I2, I3, I5 : le jour de la plateforme dans tout ce qui date un fait de facturation, une échéance, la fiscalité,
-- les honoraires ou un relevé ; l'échéance de paiement d'une facture devient un paramètre daté.
--
-- 1. `current_date` (jour du fuseau de la SESSION) remplacé dans 40 fonctions. Une session en Etc/GMT+12 ou
--    Etc/GMT-14 voyait un autre jour que la plateforme : un virement daté du lendemain, une recharge du mois
--    voisin, une échéance « en retard » une journée trop tôt.
--    * lecteur STRICT `facturation.jour_de_la_plateforme()` là où une facture naît (virements, notes d'honoraires
--      et avoirs) : sans émetteur il n'y a ni jour ni facture, le refus est nommé ;
--    * lecteur TOLÉRANT `plateforme.jour_de_la_plateforme()` partout ailleurs : lectures et gestes qui doivent
--      aussi marcher avant la désignation d'un émetteur (création d'une société, calendrier, état d'une
--      échéance), sans fait de facturation (le catalogue de `les-portes-publiques-lisent-le-jour-sans-repli`
--      les liste).
--    La lecture est écrite `(select ...)` : le jour se calcule UNE fois par requête, pas par ligne (sinon un
--    prédicat de sécurité par ligne rappellerait la fonction à chaque ligne).
-- 2. `prix_ttc` : ni le jour de la session en paramètre par défaut, ni l'arrondi au millime écrit en dur : la
--    devise dit son exposant (`exposant_de_la_devise`, qui refuse une devise inconnue).
-- 3. L'expression `(now() at time zone plateforme.fuseau_de_la_plateforme())::date`, recopiée dans six fonctions,
--    n'existe plus qu'à un endroit : `facturation.jour_de_la_plateforme()`.
-- 4. Le repli de `plateforme.jour_de_la_plateforme()` sur le jour de la session est un choix, et il se dit (le
--    commentaire de la fonction) : lecture seule, jamais un fait de facturation.
-- 5. I3 : l'échéance de paiement d'une facture d'abonnement (15 jours, écrite dans `periode_ouvrir`) est la
--    colonne `jours_echeance` du réglage daté des factures, lue au jour de la facture. Les lignes existantes
--    gardent 15 (l'usage en vigueur) ; une décision neuve la reprend de la précédente, ou la dit.
--    INCERTAIN : la valeur légale du délai de paiement (30 jours selon l'usage tunisien ?) est à confirmer
--    par le juridique ; le paramètre est daté pour pouvoir la changer sans migration.
-- Chaque corps est relu dans sa définition en vigueur et corrigé par remplacement vérifié : une fonction où
-- rien ne change fait échouer la migration.

begin;

-- 5. Le paramètre daté.
alter table plateforme.reglages_factures
  add column jours_echeance smallint not null default 15
    constraint reglages_factures_jours_echeance_borne check (jours_echeance between 0 and 365);
alter table plateforme.reglages_factures alter column jours_echeance drop default;
comment on column plateforme.reglages_factures.jours_echeance is
  'Jours entre l''émission d''une facture d''abonnement et son échéance de paiement (daté, lu au jour de la facture).';

create function facturation.jours_d_echeance(p_jour date)
returns smallint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_jours smallint;
begin
  select x.jours_echeance into v_jours
    from plateforme.reglages_factures x
   where x.valide_des <= p_jour
   order by x.valide_des desc, x.rang desc limit 1;
  if v_jours is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  return v_jours;
end $$;
revoke all on function facturation.jours_d_echeance(date) from public, anon, authenticated;

do $mig$
declare
  v_fn   text;
  v_def  text;
  v_neuf text;
  v_strict text[] := array[
    'honoraires_facture_emettre(uuid)',
    'honoraires_avoir(uuid)',
    'plateforme.virement_encaisser(uuid,numeric,date,text)',
    'plateforme.virement_constater(uuid,numeric,date,text,text)'
  ];
  v_tolerant text[] := array[
    'facturation.licence_a_un_retard(uuid)',
    'facturation.recharge_automatique_possible(uuid)',
    'facturation.recharge_inscrire(uuid,text,text,uuid)',
    'facturation.recharge_automatique_inoperante(uuid)',
    'facturation.descente_possible(uuid,text)',
    'facturation.dirigeant_arrive(uuid)',
    'facturation.dossiers_fermes_dire()',
    'facturation.entete_de_facture(uuid)',
    'facturation.numero_de_facture(date)',
    'facturation.une_prise_en_charge_clot_l_essai()',
    'create_organization(text,text,app.validation_mode_t,text,text,text,boolean)',
    'recharge_acheter(text,uuid)',
    'recharge_automatique_regler(boolean,text,numeric,uuid)',
    'mandat_revoquer(uuid,text)',
    'mon_echeance(uuid)',
    'mon_essai(uuid)',
    'mon_report(uuid)',
    'licence_organisations_de(uuid)',
    'offres_du_cabinet()',
    'releves_du_cabinet(uuid)',
    'lecture_consommer(uuid)',
    'honoraires_mandat_clore(uuid)',
    'honoraires_mandat_definir(uuid,uuid,text,text,integer,numeric,numeric,integer,text[])',
    'honoraires_prochaine_facturation(text,integer,date,date)',
    'honoraires_synthese_lire(uuid,text)',
    'paiement_inscrire(uuid,text,uuid,bigint,text,date,uuid,text)',
    'app.licence_active(uuid)',
    'plateforme.a_traiter_du_dossier_ferme()',
    'plateforme.a_traiter_du_perimetre_coupe()',
    'plateforme.accorder_lectures(uuid,integer,text,date,date)',
    'plateforme.cgv_en_vigueur(date)',
    'plateforme.cgv_regler(date,text,date,text)',
    'plateforme.demande_prolonger(uuid,date,text)',
    'plateforme.demande_regler_hors_ligne(uuid,numeric,date,text,text)',
    'plateforme.emetteur_designer(uuid,date,text)',
    'plateforme.factures_regler(jsonb,date,text)',
    'plateforme.organisation_de_la_plateforme()',
    'plateforme_organisation_archiver(uuid,text)',
    'notif.echeances_qui_approchent()',
    'notif.prevenir_les_abonnements()',
    'notif.propositions_traiter()',
    'echeance_marquer(uuid,boolean)'
  ];
begin
  foreach v_fn in array v_strict || v_tolerant loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_neuf := regexp_replace(
      v_def, '\mcurrent_date\M',
      case when v_fn = any (v_strict) then '(select facturation.jour_de_la_plateforme())'
           else '(select plateforme.jour_de_la_plateforme())' end,
      'gi');
    if v_neuf = v_def then
      raise exception '% : aucune lecture de current_date à remplacer', v_fn;
    end if;
    execute v_neuf;
  end loop;

  -- 3. Une seule expression du jour de la plateforme.
  foreach v_fn in array array[
    'plateforme.solde_rembourser(uuid,uuid,text,text)',
    'plateforme.fiscalite_publier(date,numeric,numeric,text,text)',
    'plateforme.fiscalite_combler(date,date,numeric,numeric,text,text)',
    'facturation.periode_payee_ouvrir(facturation.paiement_evenements)',
    'facturation.releve_paye_produire(facturation.paiement_evenements)',
    'facturation.recharge_payee_produire(facturation.paiement_evenements)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_neuf := regexp_replace(
      v_def, '\(now\(\) at time zone plateforme\.fuseau_de_la_plateforme\(\)\)::date',
      '(select facturation.jour_de_la_plateforme())', 'g');
    if v_neuf = v_def then
      raise exception '% : l''expression du jour de la plateforme est introuvable', v_fn;
    end if;
    execute v_neuf;
  end loop;

  -- 2. prix_ttc : le jour de la plateforme, l'exposant de la devise.
  v_def := pg_get_functiondef('public.prix_ttc(numeric,date)'::regprocedure);
  v_neuf := replace(v_def, 'p_le date DEFAULT CURRENT_DATE', 'p_le date DEFAULT NULL::date');
  if v_neuf = v_def then raise exception 'prix_ttc : le paramètre par défaut est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, 'select * into f from facturation.fiscalite_en_vigueur(p_le);',
                    'select * into f from facturation.fiscalite_en_vigueur(coalesce(p_le, (select plateforme.jour_de_la_plateforme())));');
  if v_neuf = v_def then raise exception 'prix_ttc : la lecture de la fiscalité est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, 'v_tva := round(p_ht * f.taux, 3);',
                    'v_exp := facturation.exposant_de_la_devise(f.devise);
  v_tva := round(p_ht * f.taux, v_exp);');
  v_neuf := replace(v_neuf, '''ht'', round(p_ht, 3)', '''ht'', round(p_ht, v_exp)');
  v_neuf := replace(v_neuf, '''ttc'', round(p_ht, 3) + v_tva', '''ttc'', round(p_ht, v_exp) + v_tva');
  v_neuf := replace(v_neuf, '  v_tva numeric;', '  v_tva numeric;
  v_exp smallint;');
  if v_neuf like '%round(p_ht, 3)%' or v_neuf not like '%v_exp smallint%' then
    raise exception 'prix_ttc : l''arrondi en dur est resté';
  end if;
  execute v_neuf;

  -- 4. Le repli tolérant se dit.
  comment on function plateforme.jour_de_la_plateforme() is
    'Jour de la plateforme, TOLÉRANT : sans émetteur en vigueur il n''y a pas de fuseau et il rend le jour de la session. Pour les lectures seules ; un fait de facturation lit facturation.jour_de_la_plateforme() (strict). Le catalogue de les-portes-publiques-lisent-le-jour-sans-repli.test.ts liste ses lecteurs.';

  -- 5. periode_ouvrir lit l'échéance au réglage daté.
  v_def := pg_get_functiondef('facturation.periode_ouvrir(uuid,jsonb,uuid,date,uuid)'::regprocedure);
  v_neuf := replace(v_def, 'p_jour, p_jour + 15,', 'p_jour, p_jour + facturation.jours_d_echeance(p_jour),');
  if v_neuf = v_def then raise exception 'periode_ouvrir : l''échéance de 15 jours est introuvable'; end if;
  execute v_neuf;

  -- 5. factures_regler : la décision porte l'échéance, sinon elle reprend celle en vigueur.
  v_def := pg_get_functiondef('plateforme.factures_regler(jsonb,date,text)'::regprocedure);
  v_neuf := replace(v_def, E'  v_id       uuid;\nbegin', E'  v_id       uuid;\n  v_echeance smallint;\nbegin');
  if v_neuf = v_def then raise exception 'factures_regler : la déclaration est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, E'  insert into plateforme.reglages_factures\n',
E'  -- L''échéance de paiement : dite par la décision (0 à 365 jours), sinon reprise de celle en vigueur à sa date.
  if p_reglage ? ''jours_echeance'' then
    if coalesce(p_reglage ->> ''jours_echeance'', '''') !~ ''^\\d{1,3}$''
       or (p_reglage ->> ''jours_echeance'')::integer > 365 then
      raise exception ''refus.facturation.echeance_invalide'' using errcode = ''check_violation'';
    end if;
    v_echeance := (p_reglage ->> ''jours_echeance'')::smallint;
  else
    select x.jours_echeance into v_echeance from plateforme.reglages_factures x
     where x.valide_des <= p_valide_des order by x.valide_des desc, x.rang desc limit 1;
    if v_echeance is null then
      raise exception ''refus.facturation.echeance_a_dire'' using errcode = ''check_violation'';
    end if;
  end if;

  insert into plateforme.reglages_factures
');
  if v_neuf = v_def then raise exception 'factures_regler : l''insertion est introuvable'; end if;
  v_def := v_neuf;
  v_neuf := replace(v_def, 'banque_devise, valide_des, motif, decide_par)', 'banque_devise, jours_echeance, valide_des, motif, decide_par)');
  v_neuf := replace(v_neuf, 'v_devise, p_valide_des, p_motif, auth.uid())', 'v_devise, v_echeance, p_valide_des, p_motif, auth.uid())');
  if v_neuf = v_def or v_neuf not like '%v_devise, v_echeance, p_valide_des%' then
    raise exception 'factures_regler : les colonnes sont introuvables';
  end if;
  execute v_neuf;
end
$mig$;

commit;
