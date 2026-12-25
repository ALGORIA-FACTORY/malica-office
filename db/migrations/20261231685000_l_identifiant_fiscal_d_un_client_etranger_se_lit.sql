-- L'identifiant fiscal d'un client étranger se lit, se dit au crayon, et ne devient jamais un
-- matricule tunisien.
--
-- Pilote, 23 décembre 2026 : une facture export imprime l'identifiant de son client français
-- (« Matricule Fiscal non tunisien : FR… »). Le référentiel ne connaissait que la forme du
-- matricule tunisien (`ref.identifiant_formats`) : le moteur ne lisait que le matricule du
-- dossier, et la pièce sortait « seul le matricule du dossier est lu », sens et client muets.
--
-- 1. `ref.identifiants_fiscaux_etrangers` : la forme de l'identifiant de TVA de chaque État de
--    l'Union et de l'Irlande du Nord, préfixe compris, écrit sans espaces. Source : DGDDI,
--    « Structure des identifiants TVA (VIES) », février 2021, qui reprend la FAQ VIES de la
--    Commission européenne, comparée le 25 décembre 2026 à la page de Vero (administration
--    fiscale finlandaise) mise à jour le 17 janvier 2025 : l'Irlande et les Pays-Bas suivent
--    Vero. La page VIES elle-même n'a pas été lue (INCERTAIN). Chaque ligne garde sa source. Une forme reconnue n'est PAS un identifiant vérifié : aucune
--    consultation de VIES ici. Une table à part et non `ref.identifiant_formats` : celle-ci
--    décrit les identifiants d'UNE juridiction, une ligne par genre et par pack ; un pays
--    étranger n'a pas de pack.
-- 2. Le concept `identifiant_fiscal_etranger`, et le champ `identifiant_fiscal_client` des
--    grilles facture et avoir, au format `identifiant_fiscal_etranger` : le moteur reçoit, sous
--    ce code, la réunion des formes en vigueur (`apps/api/src/malica/lecture/sudoku.ts`).
-- 3. La preuve E01 de ces grilles nomme ce champ (`client_etranger`) : quand aucun matricule
--    tunisien n'est lu hors celui du dossier, l'identifiant étranger désigne le client d'une
--    vente. Un matricule tunisien lu reste prioritaire.
-- 4. `app.pays_de_l_identifiant_fiscal` : le pays d'un identifiant, par sa forme ;
--    `app.identifiant_fiscal_dans_le_texte` : l'identifiant et son pays dans un texte lu.
-- 5. Le crayon : `references.identifiant_fiscal_client` est un champ de lecture. La saisie
--    s'écrit « PAYS:IDENTIFIANT » ; un identifiant dont la forme est reconnue se passe du pays.
--    Un pays sans forme connue garde l'identifiant tel qu'il est écrit. Un matricule tunisien
--    n'entre jamais par cette porte.
--
-- Additif et idempotent.

begin;

-- --- 1. Les formes, par pays ---------------------------------------------------------------

create table if not exists ref.identifiants_fiscaux_etrangers (
  id          uuid primary key default gen_random_uuid(),
  pays        text not null check (pays ~ '^[A-Z]{2}$'),
  libelle     text not null,
  /** Expression POSIX et Rust, préfixe compris, sur l'identifiant en majuscules sans blancs. */
  pattern     text not null,
  /** La forme, en notation (9 chiffre, L lettre, X lettre ou chiffre) : jamais un vrai numéro. */
  forme       text not null,
  source      text not null,
  valid_from  date not null,
  valid_to    date,
  unique (pays, pattern, valid_from),
  check (valid_to is null or valid_to >= valid_from)
);

comment on table ref.identifiants_fiscaux_etrangers is
  'La forme de l''identifiant fiscal d''un pays étranger, datée. Reconnaître la forme ne '
  'vérifie pas l''identifiant (aucune consultation VIES).';

alter table ref.identifiants_fiscaux_etrangers enable row level security;
drop policy if exists identifiants_fiscaux_etrangers_sel on ref.identifiants_fiscaux_etrangers;
create policy identifiants_fiscaux_etrangers_sel on ref.identifiants_fiscaux_etrangers
  for select to authenticated using (true);
revoke all on table ref.identifiants_fiscaux_etrangers from public, anon;
grant select on table ref.identifiants_fiscaux_etrangers to authenticated;

insert into ref.identifiants_fiscaux_etrangers (pays, libelle, pattern, forme, source, valid_from)
select v.pays, v.libelle, v.pattern, v.forme,
       case when v.pays in ('IE', 'NL')
            then 'Vero (administration fiscale finlandaise), « VAT numbers issued by different EU '
                 || 'countries », page mise à jour le 17 janvier 2025 ; la fiche DGDDI de février 2021 '
                 || 'donnait une forme plus large'
            else 'DGDDI, Structure des identifiants TVA (VIES), février 2021 — FAQ VIES de la '
                 || 'Commission européenne ; concordant avec Vero (administration fiscale '
                 || 'finlandaise), page mise à jour le 17 janvier 2025'
       end,
       date '2021-02-01'
  from (values
    ('AT', 'UID-Nummer', 'ATU[0-9]{8}', 'ATU99999999'),
    ('BE', 'Numéro de TVA', 'BE[01][0-9]{9}', 'BE0999999999'),
    ('BG', 'ДДС номер', 'BG[0-9]{9,10}', 'BG999999999'),
    ('CY', 'Αριθμός ΦΠΑ', 'CY[0-9]{8}[A-Z]', 'CY99999999L'),
    ('CZ', 'DIČ', 'CZ[0-9]{8,10}', 'CZ99999999'),
    ('DE', 'USt-IdNr.', 'DE[0-9]{9}', 'DE999999999'),
    ('DK', 'CVR / SE-nummer', 'DK[0-9]{8}', 'DK99999999'),
    ('EE', 'KMKR', 'EE[0-9]{9}', 'EE999999999'),
    ('GR', 'ΑΦΜ', 'EL[0-9]{9}', 'EL999999999'),
    ('ES', 'NIF-IVA', 'ES([A-Z][0-9]{7}[0-9A-Z]|[0-9]{8}[A-Z])', 'ESX9999999X'),
    ('FI', 'ALV-numero', 'FI[0-9]{8}', 'FI99999999'),
    ('FR', 'TVA intracommunautaire', 'FR[0-9A-Z]{2}[0-9]{9}', 'FRXX999999999'),
    ('HR', 'PDV ID', 'HR[0-9]{11}', 'HR99999999999'),
    ('HU', 'Közösségi adószám', 'HU[0-9]{8}', 'HU99999999'),
    ('IE', 'VAT number', 'IE([0-9]{7}[A-Z]{1,2}|[0-9][0-9A-Z+*][0-9]{5}[A-Z])', 'IE9999999LL'),
    ('IT', 'Partita IVA', 'IT[0-9]{11}', 'IT99999999999'),
    ('LT', 'PVM kodas', 'LT([0-9]{12}|[0-9]{9})', 'LT999999999'),
    ('LU', 'Numéro de TVA', 'LU[0-9]{8}', 'LU99999999'),
    ('LV', 'PVN numurs', 'LV[0-9]{11}', 'LV99999999999'),
    ('MT', 'VAT number', 'MT[0-9]{8}', 'MT99999999'),
    ('NL', 'Btw-identificatienummer', 'NL[0-9]{9}B[0-9]{2}', 'NL999999999B99'),
    ('PL', 'NIP', 'PL[0-9]{10}', 'PL9999999999'),
    ('PT', 'NIF', 'PT[0-9]{9}', 'PT999999999'),
    ('RO', 'Cod de TVA', 'RO[0-9]{2,10}', 'RO9999999999'),
    ('SE', 'Momsregistreringsnummer', 'SE[0-9]{12}', 'SE999999999999'),
    ('SI', 'ID za DDV', 'SI[0-9]{8}', 'SI99999999'),
    ('SK', 'IČ DPH', 'SK[0-9]{10}', 'SK9999999999'),
    ('XI', 'VAT number (Northern Ireland)', 'XI([0-9]{12}|[0-9]{9}|GD[0-9]{3}|HA[0-9]{3})', 'XI999999999')
  ) as v(pays, libelle, pattern, forme)
on conflict (pays, pattern, valid_from) do nothing;

-- --- 2. Le concept et le champ -------------------------------------------------------------

insert into ref.concepts (pack_version_id, code, libelle, expert, porte_sur_une_partie, statut,
                          valid_from)
select p.id, 'identifiant_fiscal_etranger', 'Identifiant fiscal étranger (non tunisien)',
       'identifiant', true, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
   and not exists (select 1 from ref.concepts c
                    where c.pack_version_id = p.id and c.code = 'identifiant_fiscal_etranger');

insert into ref.grille_champs (grille_id, parcelle, code, libelle, type, obligatoire, condition,
                               reperes_fr, reperes_ar, format_code, groupe, fondement,
                               source_fondement, statut, concept_id, role, repetee)
select g.id, f.parcelle, 'identifiant_fiscal_client', 'Identifiant fiscal du client (étranger)',
       'identifiant', 'non', null,
       array['Matricule fiscal non tunisien', 'Identifiant fiscal non tunisien',
             'N° TVA intracommunautaire', 'TVA intracommunautaire', 'TVA intracom',
             'N° TVA intracom', 'VAT', 'VAT No', 'VAT number', 'VAT ID', 'USt-IdNr',
             'Partita IVA', 'P.IVA', 'BTW', 'Tax ID']::text[],
       '{}'::text[], 'identifiant_fiscal_etranger', null,
       'pratique (facture export du pilote, 23 décembre 2026)', 'pratique', 'defaut_a_valider',
       k.id, 'client', false
  from ref.grilles g
  join ref.grille_champs f on f.grille_id = g.id and f.code = 'matricule_fiscal_client'
  join ref.concepts k on k.pack_version_id = g.pack_version_id
                     and k.code = 'identifiant_fiscal_etranger'
 where g.code in ('facture', 'avoir') and g.valid_to is null
   and not exists (select 1 from ref.grille_champs x
                    where x.grille_id = g.id and x.code = 'identifiant_fiscal_client');

-- --- 3. La preuve des parties nomme le champ -----------------------------------------------

update ref.grille_preuves p
   set expression = p.expression || '{"client_etranger": "identifiant_fiscal_client"}'::jsonb
  from ref.grilles g
 where g.id = p.grille_id and g.code in ('facture', 'avoir') and g.valid_to is null
   and p.expression ->> 'op' = 'parties'
   and not p.expression ? 'client_etranger';

-- --- 4. Le pays d'un identifiant, par sa forme ---------------------------------------------

-- Une seule forme qui convient : son pays. Aucune, ou plusieurs : rien (le pays se dit).
create or replace function app.pays_de_l_identifiant_fiscal(p_valeur text, p_jour date)
returns text
language sql
stable
set search_path to ''
as $$
  select case when count(distinct f.pays) = 1 then min(f.pays) end
    from ref.identifiants_fiscaux_etrangers f
   where upper(regexp_replace(coalesce(p_valeur, ''), '[\s.\-]', '', 'g')) ~ ('^(' || f.pattern || ')$')
     and f.valid_from <= p_jour and (f.valid_to is null or f.valid_to >= p_jour)
$$;

revoke all on function app.pays_de_l_identifiant_fiscal(text, date) from public, anon;
grant execute on function app.pays_de_l_identifiant_fiscal(text, date) to authenticated;

-- L'identifiant d'une forme connue DANS un texte lu (« VAT:FR… », « N° TVA FR … ») : la lecture
-- cite le jeton entier, libellé compris ; seul l'identifiant se rend. Un seul identifiant, ou rien.
create or replace function app.identifiant_fiscal_dans_le_texte(p_texte text, p_jour date)
returns table (pays text, valeur text)
language sql
stable
set search_path to ''
as $$
  with lus as (
    select distinct f.pays,
           -- Les blancs, points et tirets ne tombent que devant un chiffre : « TVA FR 00 123 » garde
           -- son libellé à part et rejoint l'identifiant.
           (regexp_match(regexp_replace(upper(coalesce(p_texte, '')),
                                        '(?<=[0-9A-Z])[\s.\-]+(?=[0-9])', '', 'g'),
                         '(?:^|[^A-Z0-9])(' || f.pattern || ')(?![A-Z0-9])'))[1] as valeur
      from ref.identifiants_fiscaux_etrangers f
     where f.valid_from <= p_jour and (f.valid_to is null or f.valid_to >= p_jour)
  )
  select l.pays, l.valeur from lus l
   where l.valeur is not null
     and (select count(*) from lus where lus.valeur is not null) = 1
$$;

revoke all on function app.identifiant_fiscal_dans_le_texte(text, date) from public, anon;
grant execute on function app.identifiant_fiscal_dans_le_texte(text, date) to authenticated;

-- La saisie au crayon, bornée : « PAYS:IDENTIFIANT », ou l'identifiant seul quand sa forme dit
-- son pays. Jamais un matricule tunisien, jamais le pays du dossier. Un pays sans forme connue,
-- ou une forme non reconnue pour le pays dit, garde l'identifiant tel qu'il est écrit : la forme
-- ne bloque pas (elle n'aurait rien vérifié).
create or replace function app.identifiant_fiscal_etranger_saisi(p_piece uuid, p_valeur text)
returns text
language plpgsql
stable
set search_path to ''
as $$
declare
  v_texte text := btrim(regexp_replace(coalesce(p_valeur, ''), '\s+', ' ', 'g'));
  v_pays text;
  v_ident text;
  v_dossier text;
  v_compact text;
begin
  if v_texte ~ '^[A-Za-z]{2}\s*:' then
    v_pays := upper(left(v_texte, 2));
    v_ident := btrim(substr(v_texte, strpos(v_texte, ':') + 1));
  else
    v_ident := v_texte;
  end if;
  if v_ident = '' then
    raise exception 'refus.precision.identifiant_vide' using errcode = 'check_violation';
  end if;
  if length(v_ident) > 40 then
    raise exception '%', app.refus_avec_valeurs('refus.precision.identifiant_trop_long', 'max', '40')
      using errcode = 'check_violation';
  end if;
  select o.jurisdiction into v_dossier
    from capture.pieces p join identity.organizations o on o.id = p.tenant_id
   where p.id = p_piece;
  v_compact := upper(regexp_replace(v_ident, '[\s.\-]', '', 'g'));
  -- Un identifiant de la juridiction du dossier n'est pas étranger : il se dit au matricule.
  if v_pays = v_dossier
     or exists (select 1 from ref.identifiant_formats f
                  join ref.jurisdiction_packs j on j.id = f.pack_version_id
                 where j.jurisdiction = v_dossier and f.kind = 'matricule_fiscal'
                   and (v_compact ~ ('^(' || f.pattern || ')$')
                        or v_compact ~ ('^(' || coalesce(f.pattern_lu, f.pattern) || ')$'))) then
    raise exception 'refus.precision.identifiant_du_dossier' using errcode = 'check_violation';
  end if;
  v_pays := coalesce(v_pays, app.pays_de_l_identifiant_fiscal(v_ident, current_date));
  if v_pays is null then
    raise exception 'refus.precision.identifiant_pays_requis' using errcode = 'check_violation';
  end if;
  return v_pays || ':' || v_ident;
end
$$;

revoke all on function app.identifiant_fiscal_etranger_saisi(uuid, text) from public, anon;
grant execute on function app.identifiant_fiscal_etranger_saisi(uuid, text) to authenticated;

-- --- 5. Le crayon : un champ de lecture de plus ----------------------------------------------

create or replace function app.est_un_champ_de_lecture(p_champ text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $function$
  select p_champ ~ ('^(currency'
                    || '|references\.identifiant_fiscal_client'
                    || '|totals\.(base_ht|vat|ttc|withholding|tax_code)'
                    || '|other_charges\[[0-9]{1,3}\]\.amount'
                    || '|lines\[[0-9]{1,3}\]\.(base_ht|vat_amount)'
                    || '|articles\[[0-9]{1,3}\]\.(designation|quantity|unit_price_ht|total_ht|tax_code))$')
$function$;

-- La précision d'un champ de lecture : la même, avec la porte de l'identifiant étranger.
create or replace function app.precision_de_lecture(p_piece uuid, p_champ text, p_valeur text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_payload jsonb;
  v_devise  text;
  v_dec     smallint;
  v_texte   text := btrim(coalesce(p_valeur, ''));
  v_chemin  text[] := app.chemin_de_lecture(p_champ);
  v_jour    date;
  v_pack    uuid;
begin
  select x.payload into v_payload
    from capture.extractions x
   where x.piece_id = p_piece
   order by x.created_at desc limit 1;
  if v_payload is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  -- Une ligne qui n'existe pas dans la lecture ne se précise pas.
  if array_length(v_chemin, 1) = 3
     and (jsonb_typeof(v_payload -> v_chemin[1]) is distinct from 'array'
          or v_chemin[2]::int >= jsonb_array_length(v_payload -> v_chemin[1])) then
    raise exception 'refus.precision.ligne_inconnue' using errcode = 'check_violation';
  end if;

  -- L'identifiant fiscal d'un client étranger (20261231685000) : sa porte propre.
  if p_champ = 'references.identifiant_fiscal_client' then
    return app.identifiant_fiscal_etranger_saisi(p_piece, p_valeur);
  end if;

  -- Un libellé : tel que la personne le lit sur sa pièce, les blancs resserrés.
  if v_chemin[array_length(v_chemin, 1)] = 'designation' then
    v_texte := btrim(regexp_replace(v_texte, '\s+', ' ', 'g'));
    if v_texte = '' then
      raise exception 'refus.precision.libelle_vide' using errcode = 'check_violation';
    end if;
    if length(v_texte) > 200 then
      raise exception '%', app.refus_avec_valeurs('refus.precision.libelle_trop_long', 'max', '200')
        using errcode = 'check_violation';
    end if;
    return v_texte;
  end if;

  -- Une quantité : des chiffres et un point, au plus six décimales (borne technique).
  if v_chemin[array_length(v_chemin, 1)] = 'quantity' then
    if v_texte !~ '^[0-9]{1,12}(\.[0-9]{1,6})?$' then
      raise exception 'refus.precision.quantite_illisible' using errcode = 'check_violation';
    end if;
    return trim_scale(v_texte::numeric)::text;
  end if;

  -- Un code de TVA : un code du référentiel, à la date de la pièce — celle que
  -- la personne a dite, à défaut celle qui est lue, à défaut la réception
  -- (10 décembre 2026 : la date dite l'emporte).
  if v_chemin[array_length(v_chemin, 1)] = 'tax_code' then
    v_jour := coalesce(
      app.date_dite(p_piece),
      case when v_payload ->> 'document_date' ~ '^\d{4}-\d{2}-\d{2}$'
           then (v_payload ->> 'document_date')::date end,
      (select v.recue_le::date from public.pieces_v v where v.id = p_piece));
    select j.id into v_pack
      from capture.pieces p
      join identity.organizations o on o.id = p.tenant_id
      join ref.jurisdiction_packs j on j.jurisdiction = o.jurisdiction
     where p.id = p_piece and j.effective_from <= v_jour
     order by j.effective_from desc limit 1;
    if not exists (select 1 from ref.tva_rates t
                    where t.pack_version_id = v_pack and t.code = v_texte
                      and t.valid_from <= v_jour
                      and (t.valid_to is null or t.valid_to >= v_jour)) then
      raise exception '%', app.refus_avec_valeurs('refus.precision.code_tva_inconnu', 'code', left(v_texte, 40))
        using errcode = 'check_violation';
    end if;
    return v_texte;
  end if;

  -- La devise de la pièce : une devise que le référentiel connaît.
  if p_champ = 'currency' then
    v_texte := upper(v_texte);
    if not exists (select 1 from ref.devises d where d.code = v_texte) then
      raise exception '%', app.refus_avec_valeurs('refus.precision.devise_inconnue', 'devise', left(v_texte, 40))
        using errcode = 'check_violation';
    end if;
    return v_texte;
  end if;

  -- Un montant : les décimales sont celles de la devise de la pièce — celle que
  -- la personne a dite, à défaut celle qui est lue, à défaut celle du dossier.
  v_devise := coalesce(
    app.precision_dite(p_piece, 'currency'),
    nullif(upper(v_payload ->> 'currency'), ''),
    (select o.currency from capture.pieces p
       join identity.organizations o on o.id = p.tenant_id
      where p.id = p_piece));
  select d.exposant into v_dec from ref.devises d where d.code = v_devise;
  if v_dec is null then
    raise exception '%', app.refus_avec_valeurs('refus.precision.devise_inconnue', 'devise', coalesce(v_devise, ''))
      using errcode = 'check_violation';
  end if;

  -- Un montant s'écrit en chiffres et un point décimal : l'écran a déjà lu la
  -- saisie de la personne (« 2 850,000 » devient « 2850.000 »). Borne technique.
  if v_texte !~ '^[0-9]{1,15}(\.[0-9]+)?$' then
    raise exception 'refus.precision.montant_illisible' using errcode = 'check_violation';
  end if;
  -- Un montant ne s'arrondit pas en silence.
  if substr(split_part(v_texte, '.', 2), v_dec + 1) ~ '[1-9]' then
    raise exception '%', app.refus_avec_valeurs('refus.precision.montant_trop_precis', 'max', v_dec::text)
      using errcode = 'check_violation';
  end if;
  return round(v_texte::numeric, v_dec)::text;
end
$function$;

commit;
