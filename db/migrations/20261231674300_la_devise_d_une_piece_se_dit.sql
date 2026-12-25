-- ======================================================================
--  La devise d'une pièce se dit, et ne se prend plus en silence (25 décembre 2026).
--
--  Une pièce dont aucune devise n'était lue prenait celle du dossier sans le dire : une facture
--  en euros sans marque à côté de ses montants partait au journal à sa valeur faciale, en
--  dinars. Et une devise mal lue ne se corrigeait nulle part.
--
--  1. `currency` est un champ de lecture : la personne dit la devise par la même porte que tout
--     autre champ, datée et à son nom (R7). La valeur est une devise du référentiel (R4), et les
--     décimales des montants corrigés suivent la devise dite.
--  2. « EURO » et « EUROS » sont des marques imprimées de la devise.
--  3. Les mentions dont le montant n'est pas celui de la pièce (« au capital de 10 000 DT ») se
--     lisent en table : leur devise ne dit rien de celle de la facture.
-- ======================================================================

begin;

insert into ref.devises_marques (marque, devise) values
  ('EURO',  'EUR'),
  ('EUROS', 'EUR')
on conflict (marque) do nothing;

create table ref.mentions_hors_devise (
  forme text primary key check (length(btrim(forme)) > 0)
);

comment on table ref.mentions_hors_devise is
  'Les repères imprimés d''une ligne dont le montant n''est pas celui de la pièce (le capital '
  'social de l''émetteur) : la devise qui s''y lit ne dit pas la devise de la pièce.';

insert into ref.mentions_hors_devise (forme) values
  ('CAPITAL'),
  ('رأس المال'),
  ('رأس مال'),
  ('رأسمال'),
  ('رأسمالها');

alter table ref.mentions_hors_devise enable row level security;
alter table ref.mentions_hors_devise force row level security;
revoke all on table ref.mentions_hors_devise from public, anon;
grant select on table ref.mentions_hors_devise to authenticated;
create policy ref_mentions_hors_devise_sel on ref.mentions_hors_devise
  for select to authenticated using (true);

create or replace function app.est_un_champ_de_lecture(p_champ text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_champ ~ ('^(currency'
                    || '|totals\.(base_ht|vat|ttc|withholding|tax_code)'
                    || '|other_charges\[[0-9]{1,3}\]\.amount'
                    || '|lines\[[0-9]{1,3}\]\.(base_ht|vat_amount)'
                    || '|articles\[[0-9]{1,3}\]\.(designation|quantity|unit_price_ht|total_ht|tax_code))$')
$$;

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
           -- La devise dite par une personne l'emporte sur la devise lue.
           'devise', coalesce(app.precision_dite(m.id, 'currency'), x.payload ->> 'currency'))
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
