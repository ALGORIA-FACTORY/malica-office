-- Le droit de timbre se lit au pas de sa devise.
--
-- `ref.socle_params` range ses valeurs à six décimales : le timbre sortait en « 1.000000 », et chaque
-- total qui l'ajoute (la facture corrigée d'un avoir, le timbre à déclarer) s'affichait avec six
-- décimales. La fonction de référence le rend désormais à l'exposant de la devise, pour tous ses lecteurs.

begin;

create or replace function facturation.fiscalite_en_vigueur(p_le date)
 RETURNS TABLE(taux numeric, timbre numeric, devise text, code_tva text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  k      record;
  v_code text;
  v_n    integer;
begin
  if p_le is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = 'la date fiscale est absente : la fiscalite ne se lit pas sans jour';
  end if;
  select * into k from facturation.pack_fiscal_en_vigueur(p_le);

  -- Le code du taux normal : un paramètre daté du pack, jamais une constante.
  select count(*), min(sp.value_text) into v_n, v_code
    from ref.socle_params sp
   where sp.pack_version_id = k.pack_id and sp.code = 'facture.code_tva_standard'
     and sp.valid_from <= p_le and (sp.valid_to is null or sp.valid_to >= p_le);
  if v_n = 0 or v_code is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = format('aucune ligne facture.code_tva_standard au %s dans le pack %s %s (ref.socle_params)',
                      p_le, k.jurisdiction, k.pack_version);
  elsif v_n > 1 then
    raise exception 'refus.referentiel.ambigu' using errcode = 'too_many_rows',
      detail = format('%s lignes facture.code_tva_standard se chevauchent au %s dans le pack %s %s',
                      v_n, p_le, k.jurisdiction, k.pack_version);
  end if;

  select count(*), min(r.rate) into v_n, taux
    from ref.tva_rates r
   where r.pack_version_id = k.pack_id and r.code = v_code
     and r.valid_from <= p_le and (r.valid_to is null or r.valid_to >= p_le);
  if v_n = 0 then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = format('aucune ligne %s au %s dans le pack %s %s (ref.tva_rates)',
                      v_code, p_le, k.jurisdiction, k.pack_version);
  elsif v_n > 1 then
    raise exception 'refus.referentiel.ambigu' using errcode = 'too_many_rows',
      detail = format('%s lignes %s se chevauchent au %s dans le pack %s %s (ref.tva_rates)',
                      v_n, v_code, p_le, k.jurisdiction, k.pack_version);
  end if;

  select count(*), min(coalesce(sp.value_num, sp.value_text::numeric)) into v_n, timbre
    from ref.socle_params sp
   where sp.pack_version_id = k.pack_id and sp.code = 'facture.droit_de_timbre'
     and sp.valid_from <= p_le and (sp.valid_to is null or sp.valid_to >= p_le);
  if v_n = 0 or timbre is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = format('aucune ligne facture.droit_de_timbre au %s dans le pack %s %s (ref.socle_params)',
                      p_le, k.jurisdiction, k.pack_version);
  elsif v_n > 1 then
    raise exception 'refus.referentiel.ambigu' using errcode = 'too_many_rows',
      detail = format('%s lignes facture.droit_de_timbre se chevauchent au %s dans le pack %s %s (ref.socle_params)',
                      v_n, p_le, k.jurisdiction, k.pack_version);
  end if;

  devise := k.devise;
  -- Au pas de la devise : le référentiel garde six décimales, une facture en dinars en porte trois.
  timbre := round(timbre, facturation.exposant_de_la_devise(devise));
  code_tva := v_code;
  return next;
end
$function$;

commit;
