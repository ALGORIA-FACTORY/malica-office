-- Une ligne de relevé porte une date plausible.
--
-- L'année mal tapée (2206 pour 2026) rangeait la ligne dans un mois que personne n'ouvre. La porte
-- d'import lit ses bornes là où toutes les dates saisies les lisent, `ref.bornes_de_saisie`, par
-- `app.date_saisie_bornee` : le refus nomme la date et la borne.
--
-- REJEU (R11) : `create or replace`.

begin;

CREATE OR REPLACE FUNCTION public.banque_lignes_importer(p_tenant uuid, p_compte uuid, p_lot uuid, p_dates date[], p_libelles text[], p_montants numeric[], p_references text[], p_cles text[])
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_n integer;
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
  perform app.date_saisie_bornee(p_tenant, 'releve.operation', d.at)
     from unnest(p_dates) as d(at);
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
