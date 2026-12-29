-- Une ligne de relevé porte une date plausible.
--
-- L'année mal tapée (2206 pour 2026) rangeait la ligne dans un mois que personne n'ouvre. La porte
-- d'import refuse une date trop loin dans le passé ou dans l'avenir, et la nomme ; les deux bornes
-- sont des réglages du pack.
--
-- REJEU (R11) : `on conflict do nothing`, `create or replace`.

begin;

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, v.code, v.valeur, v.note, date '2026-01-01'
  from ref.jurisdiction_packs p
  cross join (values
    ('banque.releve.recul_max_jours', 3653,
     'Réglage du produit, sans portée comptable : au-delà de dix ans, la date d''une ligne de relevé '
     'est une faute de frappe.'),
    ('banque.releve.avance_max_jours', 31,
     'Réglage du produit, sans portée comptable : une date de valeur peut suivre le relevé ; '
     'au-delà d''un mois, c''est une faute de frappe.')
  ) as v (code, valeur, note)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

CREATE OR REPLACE FUNCTION public.banque_lignes_importer(p_tenant uuid, p_compte uuid, p_lot uuid, p_dates date[], p_libelles text[], p_montants numeric[], p_references text[], p_cles text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n integer;
  v_hors date;
begin
  if not exists (select 1 from public.banque_comptes_v c where c.id = p_compte and c.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.compte_bancaire' using errcode = '42501';
  end if;
  if p_lot is null
     or coalesce(cardinality(p_dates), 0) <> coalesce(cardinality(p_libelles), 0)
     or coalesce(cardinality(p_dates), 0) <> coalesce(cardinality(p_montants), 0)
     or coalesce(cardinality(p_dates), 0) <> coalesce(cardinality(p_references), 0)
     or coalesce(cardinality(p_dates), 0) <> coalesce(cardinality(p_cles), 0) then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  select d.at into v_hors
    from unnest(p_dates) as d(at)
    join lateral (
      select max(s.value_num) filter (where s.code = 'banque.releve.recul_max_jours')::integer as recul,
             max(s.value_num) filter (where s.code = 'banque.releve.avance_max_jours')::integer as avance
        from ref.socle_params s
       where s.pack_version_id = app.pack_du_dossier(p_tenant, current_date)
         and s.valid_from <= current_date and (s.valid_to is null or s.valid_to >= current_date)) b on true
   where not isfinite(d.at) or d.at < current_date - b.recul or d.at > current_date + b.avance
   order by d.at limit 1;
  if v_hors is not null then
    raise exception '%', app.refus_avec_valeurs('refus.banque.ligne_date', 'date', v_hors::text)
      using errcode = '22023';
  end if;
  insert into banque.releve_lignes (tenant_id, compte_id, at, label, montant, reference,
                                    import_batch, idempotency_key, created_by)
  select p_tenant, p_compte, u.at, u.label, u.montant, u.reference, p_lot, u.cle, auth.uid()
    from unnest(p_dates, p_libelles, p_montants, p_references, p_cles)
         as u(at, label, montant, reference, cle)
  on conflict (tenant_id, idempotency_key) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end
$function$;

commit;
