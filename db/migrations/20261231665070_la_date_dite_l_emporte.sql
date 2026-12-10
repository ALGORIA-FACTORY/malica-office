-- La date dite au crayon l'emporte sur la date lue, partout dans la base.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (10 décembre 2026) : une date « À vérifier » se confirme ou se change au
-- crayon, et après l'intervention la case est validée. La date que la personne a dite (la dernière
-- précision `document_date`, R7) passe donc avant la date lue — à l'écran, dans le jugement, la
-- proposition, la projection des articles (le mois de TVA), et ici, dans la base. La lecture reste
-- intacte : la précision s'ajoute, rien ne s'efface.
--
-- Avant, une précision ne complétait qu'une date ABSENTE, et chaque fonction relisait la
-- précision à sa façon (ou pas du tout : `charge_classer` l'ignorait). Une seule lecture désormais,
-- `app.date_dite`, sur le modèle d'`app.emetteur_dit`, et les quatre fonctions qui lisaient la date
-- de la pièce la consultent d'abord :
--
--   - `app.precision_de_lecture` (le jour du référentiel pour un code de TVA) ;
--   - `public.charge_classer` (le jour du référentiel pour une famille de charge) ;
--   - `public.export_lignes_lire` (la date de la pièce à l'export) ;
--   - `public.piece_qui_accompagne` (la date de la pièce mère).
--
-- La porte `capture_precision_persist` n'a pas à changer : elle accepte déjà une date sur une pièce
-- lue, la refuse à venir ou illisible.
--
-- _Gardé par_ apps/api/src/la-date-dite-l-emporte.test.ts.

begin;

-- --- 1. La date que la personne a dite -----------------------------------------------------------

create or replace function app.date_dite(p_piece uuid)
returns date
language sql
stable
set search_path = ''
as $$
  -- La dernière précision qui est une date. La porte refuse déjà une date illisible ; le filtre
  -- garde la lecture sûre même pour une précision écrite avant cette règle.
  select q.valeur::date from capture.precisions q
   where q.piece_id = p_piece and q.champ = 'document_date'
     and q.valeur ~ '^\d{4}-\d{2}-\d{2}$'
   order by q.decided_at desc
   limit 1
$$;

revoke all on function app.date_dite(uuid) from public, anon;
grant execute on function app.date_dite(uuid) to authenticated;

comment on function app.date_dite(uuid) is
  'La date de la pièce dite par la personne (dernière précision document_date), ou null. Elle l''emporte sur la date lue (10 décembre 2026).';

-- --- 2. Les fonctions qui lisaient la date de la pièce -------------------------------------------

CREATE OR REPLACE FUNCTION app.precision_de_lecture(p_piece uuid, p_champ text, p_valeur text)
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

  -- Un montant : les décimales sont celles de la devise de la pièce — lue, à
  -- défaut celle du dossier.
  v_devise := coalesce(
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

CREATE OR REPLACE FUNCTION public.charge_classer(p_piece uuid, p_ordinal integer, p_famille text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_jour   date;
  v_id     uuid;
begin
  select p.tenant_id into v_tenant from capture.pieces p where p.id = p_piece;
  if v_tenant is null
     or v_tenant not in (select app.member_orgs())
     or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = 'insufficient_privilege';
  end if;
  if app.livres_tenus_par_le_cabinet(v_tenant) then
    raise exception 'refus.charge.classee_par_le_cabinet' using errcode = 'insufficient_privilege';
  end if;
  if p_ordinal is null or p_ordinal < 0 then
    raise exception 'refus.charge.ligne_inconnue' using errcode = 'check_violation';
  end if;

  -- La date de la pièce : celle que la personne a dite, à défaut celle de sa facture, à défaut
  -- le jour où elle est arrivée (10 décembre 2026 : la date dite l'emporte).
  select coalesce(app.date_dite(v.id),
                  case when x.payload ->> 'document_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                       then (x.payload ->> 'document_date')::date end,
                  v.recue_le)
    into v_jour
    from public.pieces_v v
    left join lateral (select z.payload from public.extractions_v z
                        where z.piece_id = v.id order by z.created_at desc limit 1) x on true
   where v.id = p_piece;

  if not exists (
       select 1 from public.ref_charge_familles_v f
        where f.pack_version_id = app.pack_de_la_piece(p_piece)
          and f.code = p_famille
          and f.valid_from <= v_jour and (f.valid_to is null or f.valid_to > v_jour)) then
    raise exception '%', app.refus_avec_valeurs('refus.charge.famille_inconnue', 'famille', p_famille)
      using errcode = 'check_violation';
  end if;

  insert into capture.familles_choisies (tenant_id, piece_id, ordinal, famille_code)
  values (v_tenant, p_piece, p_ordinal, p_famille)
  returning id into v_id;
  return v_id;
end
$function$;

CREATE OR REPLACE FUNCTION public.export_lignes_lire(p_cabinet uuid, p_client uuid, p_du date, p_au date)
 RETURNS TABLE(client_tenant_id uuid, client_nom text, client_legal_id text, ecriture_id uuid, numero bigint, journal text, journal_libelle text, date_ecriture date, ordinal smallint, compte text, compte_libelle text, piece_ref text, piece_date date, ecriture_libelle text, ligne_libelle text, debit numeric, credit numeric, tax_code text, valide_le date, devise text, pack_version_id uuid, tiers_num text, tiers_lib text, comptabilisee_le date)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mandats uuid[] := array(select app.export_mandats(p_cabinet, p_client));
begin
  return query
    select e.tenant_id,
           o.name,
           o.legal_id,
           e.id,
           dense_rank() over (partition by e.tenant_id, e.journal
                              order by e.date_ecriture, e.booked_at, e.id),
           e.journal,
           coalesce(j.libelle, e.journal),
           e.date_ecriture,
           l.ordinal,
           l.account_code,
           coalesce(
             (select pa.label from parametrage.accounts pa
               where pa.tenant_id = p_cabinet and pa.account_code = l.account_code),
             (select ra.label from ref.accounts ra
               where ra.pack_version_id = e.pack_version_id and ra.account_code = l.account_code),
             ''),
           coalesce(
             (select r.valeur
                from capture.extractions x
                cross join lateral jsonb_each_text(coalesce(x.payload -> 'references', '{}'::jsonb))
                     as r(cle, valeur)
               where x.piece_id = c.id and x.contract = 'extract.v1'
                 and length(btrim(r.valeur)) > 0
               order by x.created_at desc,
                        (r.cle ~* 'invoice|facture|numero|number') desc,
                        r.cle
               limit 1),
             ''),
           coalesce(
             -- La date dite au crayon l'emporte sur la date lue (10 décembre 2026).
             app.date_dite(c.id),
             (case when xp.payload ->> 'document_date' ~ '^\d{4}-\d{2}-\d{2}$'
                   then (xp.payload ->> 'document_date')::date end),
             p.created_at::date,
             e.date_ecriture),
           e.libelle,
           l.libelle,
           l.debit::numeric,
           l.credit::numeric,
           -- La base porte le code de sa TVA quand l'écriture n'en a qu'un : la
           -- ligne inscrite reste telle qu'elle est (R7), seul l'export le dit.
           -- Plusieurs codes : rien n'est deviné, la base reste sans code.
           coalesce(
             l.tax_code,
             case when tx.code is not null
                   and ((tx.au_debit and l.debit::numeric > 0)
                        or (tx.au_credit and l.credit::numeric > 0))
                   and not exists (
                         select 1 from ref.fiscal_charges fc
                          where fc.pack_version_id = e.pack_version_id
                            and fc.account_code = l.account_code)
                   and not exists (
                         select 1 from ref.account_mappings va
                          where va.pack_version_id = e.pack_version_id
                            and va.vat_account = l.account_code)
                  then tx.code end),
           -- ValidDate : la SUPERVISION, pas la comptabilisation (ANO-007).
           -- Une contre-passation est l'acte même du cabinet : elle est
           -- validée à son inscription. Sinon, vide tant que non validée.
           case when e.reverses_id is not null then e.booked_at::date
                when e.review_outcome = 'valide' then e.reviewed_at::date end,
           e.devise,
           e.pack_version_id,
           case when l.account_code = cp.counterparty_account then t.num end,
           case when l.account_code = cp.counterparty_account and t.num is not null
                then coalesce(nullif(t.lib, ''), t.num) end,
           -- Le jour où l'écriture est entrée au journal : c'est la colonne
           -- « comptabilisee_le » de l'export (recette du 11 novembre 2026).
           e.booked_at::date
      from socle.ecritures e
      join socle.ecriture_lignes l on l.ecriture_id = e.id
      join identity.organizations o on o.id = e.tenant_id
      -- Le code taxe de l'écriture, s'il est unique, et le côté de ses lignes.
      left join lateral (
             select min(lt.tax_code) as code,
                    bool_and(lt.debit::numeric > 0) as au_debit,
                    bool_and(lt.credit::numeric > 0) as au_credit
               from socle.ecriture_lignes lt
              where lt.tenant_id = e.tenant_id and lt.ecriture_id = e.id
                and lt.tax_code is not null
             having count(distinct lt.tax_code) = 1) tx on true
      left join ref.journals j on j.code = e.journal
      -- La pièce telle que sa version courante la dit : un règlement saisi
      -- sur une photo reprise garde son écriture sur l'ancienne (le fait).
      cross join lateral (select app.version_courante(e.piece_id) as id) c
      left join capture.pieces p on p.id = c.id
      left join lateral (
             select x.payload from capture.extractions x
              where x.piece_id = c.id and x.contract = 'extract.v1'
              order by x.created_at desc limit 1) xp on true
      left join lateral (
             select mm.counterparty_account from ref.account_mappings mm
              where mm.pack_version_id = e.pack_version_id and mm.document_kind = p.document_kind
              order by mm.counterparty_account limit 1) cp on true
      left join lateral (
             select nullif(upper(regexp_replace(
                      coalesce(xp.payload -> 'references' ->> 'matricule_fiscal', ''), '\s', '', 'g')), '') as emetteur,
                    nullif(upper(regexp_replace(
                      coalesce(xp.payload -> 'references' ->> 'matricule_fiscal_client', ''), '\s', '', 'g')), '') as client
           ) mf on true
      left join lateral (
             select case when mf.emetteur is not null and mf.emetteur = upper(o.legal_id)
                         then mf.client else mf.emetteur end as num,
                    case when mf.emetteur is not null and mf.emetteur = upper(o.legal_id)
                         then null else btrim(coalesce(app.emetteur_dit(c.id), xp.payload ->> 'issuer')) end as lib
           ) t on true
     where e.status = 'booked'
       -- Ce que la société n'a pas transmis n'est pas au cabinet (ANO-007).
       and e.vis = 'partage'::app.vis_t
       and e.tenant_id = any(v_mandats)
       and e.date_ecriture between p_du and p_au
     order by o.name, e.tenant_id, e.date_ecriture, e.booked_at, e.id, l.ordinal;
end $function$;

CREATE OR REPLACE FUNCTION public.piece_qui_accompagne(p_piece uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_piece      capture.pieces;
  v_genre      text;
  v_mere       uuid;
  v_reglements uuid[];
  v_mere_json  jsonb;
  v_regl_json  jsonb;
  v_annulation jsonb;
  v_candidats  jsonb := '[]'::jsonb;
begin
  select * into v_piece from capture.pieces where id = p_piece;
  if v_piece.id is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.piece_accompagne(p_piece) then
    return null;
  end if;

  select coalesce(array_agg(r), '{}') into v_reglements from app.reglements_prouves_par(p_piece) r;

  v_genre := case
    when v_piece.document_kind = 'recu_de_paiement' then 'recu'
    when cardinality(v_reglements) > 0 or v_piece.document_kind = 'justificatif_paiement'
      then 'justificatif'
    -- Une pièce née d'une autre, sans type et sans règlement : les reçus
    -- produits avant que le type ne soit déclaré.
    when v_piece.source_piece_id is not null then 'recu'
    else 'justificatif'
  end;

  if v_genre = 'recu' then
    select coalesce(array_agg(rp.paiement_id), '{}') into v_reglements
      from capture.recu_paiements rp where rp.piece_id = p_piece;
    v_mere := v_piece.source_piece_id;
  else
    -- Le justificatif suit son règlement : sa pièce est la mère.
    v_mere := coalesce(
      (select p.piece_id from capture.paiements p where p.id = any (v_reglements)
        order by p.created_at limit 1),
      v_piece.source_piece_id);
  end if;
  -- La mère, c'est sa photo courante : un règlement saisi sur une photo
  -- reprise mène à celle qui l'a remplacée (revue Codex de #127).
  v_mere := app.version_courante(v_mere);

  select jsonb_build_object(
           'id', m.id,
           'typeDeDocument', coalesce(m.document_kind, x.payload ->> 'document_kind'),
           'emetteur', coalesce(app.emetteur_dit(m.id), x.payload ->> 'issuer'),
           -- La date dite au crayon l'emporte sur la date lue (10 décembre 2026).
           'date', coalesce(app.date_dite(m.id)::text, x.payload ->> 'document_date'),
           'ttc', x.payload #>> '{totals,ttc}',
           'devise', x.payload ->> 'currency')
    into v_mere_json
    from capture.pieces m
    left join lateral (
      select e.payload from public.extractions_v e
       where e.piece_id = m.id and e.contract like 'extract.v1%'
       order by e.created_at desc limit 1
    ) x on true
   where m.id = v_mere;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', v.id,
           'moyenCode', v.moyen_code,
           'montantMineur', v.montant_mineur,
           'devise', v.devise,
           'payeLe', v.paye_le,
           'eteint', v.eteint) order by v.paye_le, v.created_at), '[]'::jsonb)
    into v_regl_json
    from public.paiements_v v
   where v.id = any (v_reglements);

  -- La première extinction : le règlement d'origine annulé, sa date et son motif.
  select jsonb_build_object(
           'paiementId', v.id,
           'le', a.created_at,
           'motifCode', m.code)
    into v_annulation
    from public.paiements_v v
    join capture.paiements a on a.annule_paiement_id = v.id
    join ref.paiement_motifs_annulation m on m.id = a.annulation_motif_id
   where v.id = any (v_reglements)
   order by a.created_at
   limit 1;

  if v_genre = 'justificatif' then
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', c.id,
             'moyenCode', c.moyen_code,
             'montantMineur', c.montant_mineur,
             'devise', c.devise,
             'payeLe', c.paye_le,
             'pieceId', c.piece_id,
             'tiers', c.tiers) order by c.paye_le desc, c.created_at desc), '[]'::jsonb)
      into v_candidats
      from (
        -- La facture d'un règlement candidat : sa photo courante — son tiers,
        -- son côté du cabinet, et le lien de l'écran.
        select v.id, v.moyen_code, v.montant_mineur, v.devise, v.paye_le, f.id as piece_id,
               v.created_at,
               coalesce(app.emetteur_dit(f.id), (select e.payload ->> 'issuer' from public.extractions_v e
                 where e.piece_id = f.id and e.contract like 'extract.v1%'
                 order by e.created_at desc limit 1)) as tiers
          from public.paiements_v v
          join capture.pieces f on f.id = app.version_courante(v.piece_id)
         where v.tenant_id = v_piece.tenant_id
           and not v.eteint
           and v.annule_paiement_id is null
           and v.montant_mineur is not null
           and v.moyen_code <> 'non_paye'
           and v.justificatif_piece_id is null
           and not (v.id = any (v_reglements))
           and ((f.vis = 'partage'::app.vis_t) = (v_piece.vis = 'partage'::app.vis_t))
         order by v.paye_le desc, v.created_at desc
         limit 50
      ) c;
  end if;

  return jsonb_build_object(
    'genre', v_genre,
    'vis', v_piece.vis,
    'creeLe', v_piece.created_at,
    'mere', v_mere_json,
    'reglements', v_regl_json,
    'vaut', v_annulation is null,
    'annulation', v_annulation,
    'candidats', v_candidats);
end
$function$;

commit;
