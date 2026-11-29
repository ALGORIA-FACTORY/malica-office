-- L'avoir se fait à la tour, à la main, et nulle part ailleurs.
--
-- ================================================================== POURQUOI
--
-- Décisions du CEO du 28 novembre 2026 : une facture émise ne change jamais ; la correction est
-- un avoir MANUEL, accessible à toute personne admise à la Tour (la Tour est dédiée à
-- ALGORIA Factory SARL), raison obligatoire, lié à sa facture d'origine, dans sa propre série,
-- tracé au nom de la personne, jamais au-delà de ce qui est facturé moins les avoirs déjà émis,
-- un avoir par motif et par facture, AUCUN avoir automatique, double validation optionnelle
-- (paramètre, éteint par défaut).
--
-- Mesuré avant ce lot (inventaire T13/C69) : aucune fonction ne produit d'avoir ; la politique
-- d'insertion `facturation_factures_ins` laisse un opérateur de la plateforme en insérer un.
--
-- ================================================================== CE QUI SE FAIT
--
--   1. La forme : un avoir est une ligne de `facturation.factures` avec `avoir_de` (la facture
--      d'origine), `nature = 'avoir'` et des montants NÉGATIFS (HT, TVA, TTC : décision D11, même
--      mentions que la facture, montants en négatif). Il reprend le taux, la devise, le payeur,
--      le destinataire et le client de la facture d'origine. Il est figé comme elle (lot 394500).
--   2. Sa série est propre : `plateforme.reglages_avoirs` (une ligne datée, en ajout seul) porte
--      la série, la longueur du compteur, l'intitulé, la mention, le timbre, le mois
--      d'imputation de la TVA, la longueur minimale de la raison et la double validation.
--      Le compteur est celui des factures (`compteurs_factures`, transactionnel : un rollback ne
--      laisse aucun trou). Sans réglage en vigueur : `refus.facturation.serie_absente`.
--   3. UNE porte : `plateforme.avoir_emettre` (et `plateforme.avoir_valider` si la double
--      validation est ouverte). Aucun autre chemin n'écrit `avoir_de` : un déclencheur refuse
--      toute facture-avoir qui ne passe pas par la porte, et la politique d'insertion de la
--      plateforme exclut désormais les avoirs.
--   4. La trace : `facturation.avoirs_manuels` (ajout seul : qui, quand, pourquoi, quel mois de
--      TVA, quelles mentions) et `audit.event_log` (acteur nominatif, jamais un compte de
--      service : `app.is_platform()` l'exclut).
--
-- ================================================================== INCERTAIN (D11)
--
-- Rien de ce qui suit n'est un texte lu : la revue D11 n'a trouvé aucune liste de mentions
-- propre à l'avoir, ni son numéro de type TEIF, ni le sort du timbre, ni le mois d'imputation de
-- la TVA. Ce sont donc des PARAMÈTRES, avec des valeurs prudentes, à faire valider par
-- l'expert-comptable AVANT la production :
--   - série `MO-TN-AV` : INCERTAIN. Elle ne reprend volontairement PAS le code de type
--     `I11` de la facture (le code TEIF d'un avoir n'est pas connu : à lire dans la
--     spécification TTN). Un autre réglage daté la remplace sans migration de code ;
--   - intitulé « Facture d'avoir » : pratique comptable, aucun texte lu ne l'impose ;
--   - timbre `aucun` : aucune ligne de timbre sur l'avoir, aucune extourne automatique ;
--     `identique` et `reverse` existent pour le jour où l'expert tranche ;
--   - mois d'imputation de la TVA `mois_d_emission` : pratique usuelle, non sourcée en
--     Tunisie. Il est inscrit sur chaque avoir (`mois_tva`) ; la déclaration n'est jamais
--     réécrite ici et l'état de TVA ne le lit pas encore (hors périmètre de ce lot) ;
--   - longueur minimale de la raison : 10 caractères (valeur de départ, sans source) ;
--   - transmission à TTN : `non_requise`. RIEN n'est transmis à TTN ni envoyé au client.
--
-- « Un avoir par motif » : le motif est la raison, comparée sans casse ni blancs en trop. Une
-- liste de codes de motifs n'existe pas encore (D11 la souhaite) : une décision du CEO.

begin;

-- --- 1. La forme -------------------------------------------------------------------------

alter table facturation.factures drop constraint factures_nature;
alter table facturation.factures add constraint factures_nature
  check (nature = any (array['base', 'complement', 'recharge', 'avoir']));

alter table facturation.factures
  add constraint factures_avoir_a_sa_nature check ((nature = 'avoir') = (avoir_de is not null));

alter table facturation.factures drop constraint factures_anniversaire_coherent;
alter table facturation.factures add constraint factures_anniversaire_coherent
  check ((ancre is null) = (part_mensuelle_ht is null)
         and (nature in ('base', 'recharge', 'avoir') or ancre is not null)
         and (nature <> 'recharge' or ancre is null)
         and (ancre is null
              or (licence_id is not null and payeur_type = 'titulaire' and ancre <= couvre_du
                  and periode = (date_trunc('month', couvre_du::timestamptz))::date)));

-- Une facture est positive ; un avoir est négatif (HT strictement, TVA nulle ou négative). Le
-- timbre d'un avoir peut être nul, négatif (extourné) ou positif (selon le réglage).
alter table facturation.factures
  drop constraint factures_montant_ht_check,
  drop constraint factures_montant_tva_check,
  drop constraint factures_montant_ttc_check,
  drop constraint factures_timbre_check;
alter table facturation.factures
  add constraint factures_montant_ht_signe
    check ((avoir_de is null and montant_ht::numeric >= 0)
           or (avoir_de is not null and montant_ht::numeric < 0)),
  add constraint factures_montant_tva_signe
    check ((avoir_de is null and montant_tva::numeric >= 0)
           or (avoir_de is not null and montant_tva::numeric <= 0)),
  add constraint factures_montant_ttc_signe
    check (avoir_de is not null or montant_ttc::numeric >= 0),
  add constraint factures_timbre_signe
    check (avoir_de is not null or timbre::numeric >= 0);

-- Plusieurs avoirs partagent la facture d'origine, la nature et le début de couverture (un par
-- motif) : l'unicité « une facture par payeur, nature et début » ne vaut que pour les factures.
drop index facturation.factures_une_par_payeur_nature_et_debut;
create unique index factures_une_par_payeur_nature_et_debut
  on facturation.factures (licence_id, payeur_type, coalesce(payeur_tenant_id, payeur_personne),
                           nature, couvre_du)
  where avoir_de is null;

-- --- 2. Le réglage de la série d'avoirs ---------------------------------------------------

create table plateforme.reglages_avoirs (
  id                uuid primary key default gen_random_uuid(),
  serie             text not null
                    check (serie ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$' and length(serie) <= 32),
  chiffres          smallint not null check (chiffres between 4 and 9),
  intitule          text not null check (length(btrim(intitule)) > 0),
  mention           text not null check (length(btrim(mention)) > 0),
  timbre            text not null check (timbre in ('aucun', 'identique', 'reverse')),
  imputation_tva    text not null check (imputation_tva in ('mois_d_emission', 'mois_de_la_facture')),
  raison_min        smallint not null check (raison_min between 1 and 500),
  double_validation boolean not null,
  valide_des        date not null,
  motif             text not null check (length(btrim(motif)) > 0),
  decide_par        uuid,
  decide_le         timestamptz not null default now(),
  rang              bigint generated always as identity
);
create index reglages_avoirs_en_vigueur_idx on plateforme.reglages_avoirs (valide_des desc, rang desc);
alter table plateforme.reglages_avoirs enable row level security;
create policy reglages_avoirs_lire on plateforme.reglages_avoirs for select to authenticated
  using ((select app.is_platform()));
create trigger reglages_avoirs_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_avoirs
  for each row execute function app.deny_mutation();
grant select on plateforme.reglages_avoirs to authenticated;

comment on table plateforme.reglages_avoirs is
  'La série, les mentions et les règles des avoirs, datées, en ajout seul. Valeurs de départ '
  'INCERTAINES (revue D11 du 28 novembre 2026) : à faire valider par l''expert-comptable.';

insert into plateforme.reglages_avoirs
  (serie, chiffres, intitule, mention, timbre, imputation_tva, raison_min, double_validation,
   valide_des, motif)
values
  ('MO-TN-AV', 6, 'Facture d''avoir',
   'Avoir établi en rectification de la facture d''origine citée ci-dessus, pour le motif indiqué.',
   'aucun', 'mois_d_emission', 10, false, date '2026-11-28',
   'Valeurs de départ prudentes, décision du dirigeant du 28 novembre 2026 : série propre aux '
   'avoirs, aucun timbre, TVA au mois d''émission, double validation éteinte. INCERTAIN : série, '
   'mentions, timbre et mois d''imputation à faire valider par l''expert-comptable (revue D11).');

-- --- 3. La série : un compteur, deux réglages ---------------------------------------------
-- `numero_de_facture` garde sa signature et son comportement ; la partie « compteur sans trou »
-- devient `numero_de_serie`, que l'avoir appelle avec sa propre série.

create or replace function facturation.numero_de_serie(
  p_serie text, p_chiffres smallint, p_emise_le date)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_annee smallint := extract(year from p_emise_le)::smallint;
  v_n     integer;
begin
  insert into facturation.compteurs_factures (serie, annee, dernier)
  values (p_serie, v_annee, 0)
  on conflict (serie, annee) do nothing;
  -- La mise à jour verrouille la ligne : une émission concurrente attend la fin de celle-ci,
  -- puis relit le compteur validé (ou intact, si celle-ci a été annulée : aucun trou).
  update facturation.compteurs_factures k
     set dernier = k.dernier + 1
   where k.serie = p_serie and k.annee = v_annee
  returning k.dernier into v_n;

  if length(v_n::text) > p_chiffres then
    raise exception 'refus.facturation.serie_epuisee' using errcode = 'check_violation';
  end if;
  return p_serie || '-' || v_annee::text || '-' || lpad(v_n::text, p_chiffres, '0');
end
$$;
revoke all on function facturation.numero_de_serie(text, smallint, date) from public, anon, authenticated;

create or replace function facturation.numero_de_facture(p_emise_le date)
returns text
language plpgsql
set search_path = ''
as $$
declare
  r record;
begin
  select x.serie, x.chiffres into r
    from plateforme.reglages_factures x
   where x.valide_des <= current_date
   order by x.valide_des desc, x.rang desc
   limit 1;
  -- R4 : sans série en vigueur, aucune facture — jamais un préfixe de repli.
  if r.serie is null then
    raise exception 'refus.facturation.serie_absente' using errcode = 'no_data_found';
  end if;
  return facturation.numero_de_serie(r.serie, r.chiffres, p_emise_le);
end
$$;

-- --- 4. La trace et la file de validation -------------------------------------------------

create table facturation.avoirs_manuels (
  avoir_id         uuid primary key references facturation.factures(id),
  origine_id       uuid not null references facturation.factures(id),
  raison           text not null check (length(btrim(raison)) > 0),
  motif_cle        text not null check (length(motif_cle) > 0),
  emis_par         uuid not null,
  valide_par       uuid,
  emis_le          timestamptz not null default now(),
  mois_tva         date not null check (extract(day from mois_tva) = 1),
  intitule         text not null,
  mention          text not null,
  transmission_ttn text not null default 'non_requise' check (transmission_ttn = 'non_requise'),
  check (valide_par is null or valide_par <> emis_par),
  unique (origine_id, motif_cle)
);
alter table facturation.avoirs_manuels enable row level security;
create policy avoirs_manuels_lire on facturation.avoirs_manuels for select to authenticated
  using ((select app.is_platform()));
create trigger avoirs_manuels_ne_se_reecrivent_pas
  before update or delete on facturation.avoirs_manuels
  for each row execute function app.deny_mutation();
grant select on facturation.avoirs_manuels to authenticated;
comment on table facturation.avoirs_manuels is
  'Qui a émis chaque avoir, quand, pourquoi, avec quelles mentions : ajout seul. La colonne '
  'transmission_ttn ne dit que « non_requise » : RIEN n''est transmis à TTN (D11, INCERTAIN).';

create table facturation.avoirs_demandes (
  id          uuid primary key default gen_random_uuid(),
  origine_id  uuid not null references facturation.factures(id),
  raison      text not null check (length(btrim(raison)) > 0),
  motif_cle   text not null check (length(motif_cle) > 0),
  montant_ht  numeric(38, 3) not null check (montant_ht > 0),
  demandee_par uuid not null,
  demandee_le timestamptz not null default now(),
  unique (origine_id, motif_cle)
);
alter table facturation.avoirs_demandes enable row level security;
create policy avoirs_demandes_lire on facturation.avoirs_demandes for select to authenticated
  using ((select app.is_platform()));
create trigger avoirs_demandes_ne_se_reecrivent_pas
  before update or delete on facturation.avoirs_demandes
  for each row execute function app.deny_mutation();
grant select on facturation.avoirs_demandes to authenticated;

create table facturation.avoirs_demandes_validees (
  demande_id uuid primary key references facturation.avoirs_demandes(id),
  avoir_id   uuid not null unique references facturation.factures(id),
  valide_par uuid not null,
  valide_le  timestamptz not null default now()
);
alter table facturation.avoirs_demandes_validees enable row level security;
create policy avoirs_demandes_validees_lire on facturation.avoirs_demandes_validees
  for select to authenticated using ((select app.is_platform()));
create trigger avoirs_demandes_validees_ne_se_reecrivent_pas
  before update or delete on facturation.avoirs_demandes_validees
  for each row execute function app.deny_mutation();
grant select on facturation.avoirs_demandes_validees to authenticated;

-- --- 5. Aucun avoir hors de la porte -------------------------------------------------------

create or replace function facturation.un_avoir_ne_nait_que_par_la_porte()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if (new.avoir_de is not null or new.nature = 'avoir')
     and current_setting('malica.avoir_porte', true) is distinct from 'ouvert' then
    raise exception 'refus.avoir.creation_directe' using errcode = 'restrict_violation',
      detail = 'un avoir ne naît que par plateforme.avoir_emettre (aucun avoir automatique)';
  end if;
  return new;
end
$$;
revoke all on function facturation.un_avoir_ne_nait_que_par_la_porte() from public;
create trigger un_avoir_ne_nait_que_par_la_porte
  before insert on facturation.factures
  for each row execute function facturation.un_avoir_ne_nait_que_par_la_porte();

-- La politique d'insertion de la plateforme (T13/C69) n'ouvre plus les avoirs.
drop policy facturation_factures_ins on facturation.factures;
create policy facturation_factures_ins on facturation.factures for insert to authenticated
  with check ((select app.is_platform()) and avoir_de is null);

-- --- 6. Le chiffrage d'un avoir : tous les refus, rien d'écrit ---------------------------

create or replace function facturation.avoir_chiffrer(
  p_facture uuid, p_raison text, p_montant_ht numeric, p_demande uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f          facturation.factures;
  r          plateforme.reglages_avoirs;
  v_jour     date := facturation.jour_de_la_plateforme();
  v_raison   text := nullif(btrim(coalesce(p_raison, '')), '');
  v_cle      text;
  v_exp      integer;
  v_credite  numeric;
  v_tva_prec numeric;
  v_reste    numeric;
  v_ht       numeric;
  v_apres    numeric;
  v_tva      numeric;
  v_timbre   numeric := 0;
  v_timbre_pris boolean;
  v_tenant   uuid;
begin
  select x.* into f from facturation.factures x where x.id = p_facture;
  if f.id is null then
    raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
  end if;
  -- Une facture née est émise ; reste ce qui n'en est pas une : un avoir (on ne corrige pas un
  -- avoir, on émet une facture) et les anciennes valeurs de statut qui la disent annulée.
  if f.avoir_de is not null or f.statut in ('annulee', 'irrecouvrable') then
    raise exception 'refus.avoir.facture_non_emise' using errcode = 'check_violation';
  end if;

  select x.* into r from plateforme.reglages_avoirs x
   where x.valide_des <= v_jour order by x.valide_des desc, x.rang desc limit 1;
  if r.id is null then
    raise exception 'refus.facturation.serie_absente' using errcode = 'no_data_found';
  end if;

  if v_raison is null or char_length(v_raison) < r.raison_min then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.raison_trop_courte',
                                                'min', r.raison_min::text)
      using errcode = 'check_violation';
  end if;
  v_cle := lower(regexp_replace(v_raison, '\s+', ' ', 'g'));

  if exists (select 1 from facturation.avoirs_manuels m
              where m.origine_id = f.id and m.motif_cle = v_cle)
     or exists (select 1 from facturation.avoirs_demandes d
                 where d.origine_id = f.id and d.motif_cle = v_cle
                   and d.id is distinct from p_demande
                   and not exists (select 1 from facturation.avoirs_demandes_validees v
                                    where v.demande_id = d.id)) then
    raise exception 'refus.avoir.motif_deja_credite' using errcode = 'check_violation';
  end if;

  select d.exposant into v_exp from ref.devises d where d.code = f.devise;
  select coalesce(sum(-a.montant_ht::numeric), 0), coalesce(sum(-a.montant_tva::numeric), 0)
    into v_credite, v_tva_prec
    from facturation.factures a where a.avoir_de = f.id;
  v_reste := f.montant_ht::numeric - v_credite;
  v_ht := coalesce(p_montant_ht, v_reste);
  if v_ht <= 0 and v_reste > 0 or v_ht <> round(v_ht, v_exp) then
    raise exception 'refus.avoir.montant_invalide' using errcode = 'check_violation';
  end if;
  if v_ht > v_reste or v_reste <= 0 then
    raise exception '%', app.refus_avec_valeurs('refus.avoir.depasse_le_reste',
                                                'reste', v_reste::text, 'devise', f.devise)
      using errcode = 'check_violation';
  end if;

  v_apres := v_credite + v_ht;
  -- Le dernier avoir solde la TVA au centime près : la somme des avoirs vaut la facture.
  v_tva := case when v_apres = f.montant_ht::numeric
                then f.montant_tva::numeric - v_tva_prec
                else least(round(v_ht * f.taux_tva, v_exp), f.montant_tva::numeric - v_tva_prec)
           end;

  -- Le timbre : une seule fois par facture d'origine, selon le réglage (INCERTAIN, D11).
  v_timbre_pris := exists (select 1 from facturation.factures a
                            where a.avoir_de = f.id and a.timbre::numeric <> 0);
  if not v_timbre_pris then
    v_timbre := case r.timbre
                  when 'identique' then f.timbre::numeric
                  when 'reverse' then case when v_apres = f.montant_ht::numeric
                                           then -f.timbre::numeric else 0 end
                  else 0 end;
  end if;

  v_tenant := coalesce(f.payeur_tenant_id, facturation.societe_facturee(f.licence_id));
  if v_tenant is null then
    raise exception 'refus.avoir.societe_introuvable' using errcode = 'no_data_found';
  end if;

  return jsonb_build_object(
    'origine', f.id, 'numero_origine', f.numero, 'raison', v_raison, 'motif_cle', v_cle,
    'reste_avant', v_reste, 'montant_ht', v_ht, 'montant_tva', v_tva, 'timbre', v_timbre,
    'devise', f.devise, 'total', (v_credite = 0 and v_ht = f.montant_ht::numeric),
    'tenant', v_tenant, 'jour', v_jour, 'serie', r.serie, 'chiffres', r.chiffres,
    'intitule', r.intitule, 'mention', r.mention, 'double_validation', r.double_validation,
    'mois_tva', case r.imputation_tva
                  when 'mois_de_la_facture' then date_trunc('month', f.emise_le::timestamptz)::date
                  else date_trunc('month', v_jour::timestamptz)::date end);
end
$$;
revoke all on function facturation.avoir_chiffrer(uuid, text, numeric, uuid)
  from public, anon, authenticated;

-- --- 7. La naissance d'un avoir : la seule écriture ----------------------------------------

create or replace function facturation.avoir_creer(
  p_facture uuid, p_raison text, p_montant_ht numeric, p_emis_par uuid, p_valide_par uuid,
  p_demande uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  f        facturation.factures;
  c        jsonb;
  v_id     uuid;
  v_ht     numeric;
  v_tva    numeric;
  v_timbre numeric;
begin
  -- Deux avoirs de la même facture se suivent : le plafond se lit sur ce que le premier a écrit.
  perform pg_advisory_xact_lock(hashtextextended('avoir:' || p_facture::text, 0));
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht, p_demande);
  select x.* into f from facturation.factures x where x.id = p_facture;
  v_ht := (c ->> 'montant_ht')::numeric;
  v_tva := (c ->> 'montant_tva')::numeric;
  v_timbre := (c ->> 'timbre')::numeric;

  perform set_config('malica.avoir_porte', 'ouvert', true);
  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
     sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, avoir_de,
     payeur_type, payeur_tenant_id, payeur_personne, destinataire_nom, destinataire_legal_id,
     reference_abonne, nature, couvre_du, couvre_au, client_nom, client_adresse)
  values
    (f.licence_id,
     facturation.numero_de_serie((c ->> 'serie'), (c ->> 'chiffres')::smallint,
                                 (c ->> 'jour')::date),
     f.periode, (c ->> 'jour')::date, (c ->> 'jour')::date, f.offre_code, f.organisations,
     f.sieges_payants, -v_ht, f.taux_tva, -v_tva, v_timbre, -v_ht - v_tva + v_timbre, f.devise,
     f.id, f.payeur_type, f.payeur_tenant_id, f.payeur_personne, f.destinataire_nom,
     f.destinataire_legal_id, f.reference_abonne, 'avoir', f.couvre_du, f.couvre_au,
     f.client_nom, f.client_adresse)
  returning id into v_id;
  perform set_config('malica.avoir_porte', '', true);

  -- Un avoir total reprend les lignes de la facture, en négatif ; un avoir partiel dit sa part.
  if (c ->> 'total')::boolean then
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht, licence_id, tenant_id)
    select v_id, l.ordinal, l.libelle, l.quantite, -l.prix_unitaire::numeric,
           -l.montant_ht::numeric, l.licence_id, l.tenant_id
      from facturation.facture_lignes l where l.facture_id = f.id;
  else
    insert into facturation.facture_lignes
      (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht, licence_id)
    values (v_id, 1, (c ->> 'intitule') || ' — ' || (c ->> 'raison'), 1, -v_ht, -v_ht,
            f.licence_id);
  end if;

  insert into facturation.avoirs_manuels
    (avoir_id, origine_id, raison, motif_cle, emis_par, valide_par, mois_tva, intitule, mention)
  values (v_id, f.id, c ->> 'raison', c ->> 'motif_cle', p_emis_par, p_valide_par,
          (c ->> 'mois_tva')::date, c ->> 'intitule', c ->> 'mention');

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values ((c ->> 'tenant')::uuid, auth.uid(), 'avoir.emis', 'facturation', 'factures', v_id,
          jsonb_build_object('origine', f.id, 'numero_origine', f.numero,
                             'raison', c ->> 'raison', 'montant_ht', v_ht,
                             'emis_par', p_emis_par, 'valide_par', p_valide_par,
                             'mois_tva', c ->> 'mois_tva'));

  return jsonb_build_object(
    'avoir_id', v_id, 'numero', (select a.numero from facturation.factures a where a.id = v_id),
    'origine_id', f.id, 'montant_ht', -v_ht, 'montant_tva', -v_tva,
    'montant_ttc', -v_ht - v_tva + v_timbre, 'devise', f.devise, 'mois_tva', c ->> 'mois_tva',
    'en_attente', false);
end
$$;
revoke all on function facturation.avoir_creer(uuid, text, numeric, uuid, uuid, uuid)
  from public, anon, authenticated;

-- --- 8. Les portes de la tour ------------------------------------------------------------

create or replace function plateforme.avoir_emettre(
  p_facture uuid, p_raison text, p_montant_ht numeric default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  c         jsonb;
  v_demande uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  c := facturation.avoir_chiffrer(p_facture, p_raison, p_montant_ht);
  if not (c ->> 'double_validation')::boolean then
    return facturation.avoir_creer(p_facture, p_raison, p_montant_ht, auth.uid(), null);
  end if;
  -- Double validation ouverte : la demande attend une seconde personne de la tour.
  insert into facturation.avoirs_demandes (origine_id, raison, motif_cle, montant_ht, demandee_par)
  values (p_facture, c ->> 'raison', c ->> 'motif_cle', (c ->> 'montant_ht')::numeric, auth.uid())
  returning id into v_demande;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values ((c ->> 'tenant')::uuid, auth.uid(), 'avoir.demande', 'facturation',
          'avoirs_demandes', v_demande,
          jsonb_build_object('origine', p_facture, 'raison', c ->> 'raison',
                             'montant_ht', (c ->> 'montant_ht')::numeric));
  return jsonb_build_object('en_attente', true, 'demande_id', v_demande,
                            'origine_id', p_facture);
end
$$;
revoke all on function plateforme.avoir_emettre(uuid, text, numeric) from public, anon;
grant execute on function plateforme.avoir_emettre(uuid, text, numeric) to authenticated;

create or replace function plateforme.avoir_valider(p_demande uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  d facturation.avoirs_demandes;
  r jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('avoir-demande:' || p_demande::text, 0));
  select x.* into d from facturation.avoirs_demandes x where x.id = p_demande;
  if d.id is null then
    raise exception 'refus.avoir.demande_introuvable' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.avoirs_demandes_validees v where v.demande_id = d.id) then
    raise exception 'refus.avoir.demande_deja_validee' using errcode = 'check_violation';
  end if;
  if d.demandee_par = auth.uid() then
    raise exception 'refus.avoir.validation_par_un_autre' using errcode = 'check_violation';
  end if;
  -- Rechiffrée à la validation : si la facture a changé d'état depuis (un autre avoir), la
  -- demande échoue, nommément. Son propre motif ne la bloque pas.
  r := facturation.avoir_creer(d.origine_id, d.raison, d.montant_ht, d.demandee_par, auth.uid(),
                               d.id);
  insert into facturation.avoirs_demandes_validees (demande_id, avoir_id, valide_par)
  values (d.id, (r ->> 'avoir_id')::uuid, auth.uid());
  return r;
end
$$;
revoke all on function plateforme.avoir_valider(uuid) from public, anon;
grant execute on function plateforme.avoir_valider(uuid) to authenticated;

commit;
