-- La tour publie, contrôle et comble la fiscalité datée (lot P2).
--
-- Où : la tour. Droit : un opérateur de la plateforme (`app.is_platform()`). Les tables
-- `ref.tva_rates` et `ref.socle_params` ne s'écrivent pas à la main : on passe par ces portes.
--
-- ============================================================ MODE D'EMPLOI POUR L'ÉQUIPE
--   * RIEN n'est voté au 1er janvier : rien à faire, rien ne change.
--   * Une loi de finances change la TVA et/ou le timbre : un opérateur appelle, AVANT la date,
--       select plateforme.fiscalite_publier(date '2028-01-01', <taux ou null>, <timbre ou null>,
--                                           '<article de la loi de finances, JORT, date>');
--     (taux = fraction, 0.19 pour 19 % ; timbre en dinars ; null = inchangé ; un cinquième argument
--     optionnel renomme le code du taux normal). La date est FUTURE : une loi ne s'applique jamais
--     à rebours (refus.fiscalite.retroactive), pas plus qu'à une période déjà facturée. Elle ferme
--     la ligne en cours la veille et ouvre la suivante ; elle refuse une source vide, une valeur
--     hors bornes, une ligne déjà datée ce jour-là ou après. Trace nominative dans le journal.
--   * Ensuite, contrôler la plage autour de la date :
--       select * from plateforme.fiscalite_controler(date '2027-12-15', date '2028-02-15');
--     zéro ligne = aucun jour sans taux ni timbre, aucune ligne qui se chevauche. Une ligne = un
--     jour à corriger AVANT qu'un devis n'y soit chiffré.
--   * Un jour PASSÉ sans taux ou sans timbre (un devis échoue, nommé, sur `refus.referentiel.manquant`)
--     se COMBLE, sans jamais modifier une ligne existante :
--       select plateforme.fiscalite_combler(date '2027-01-01', date '2027-01-31', <taux>, <timbre>,
--                                           null, '<source datée>');
--     La porte refuse tout jour déjà couvert par une ligne (ce n'est pas un trou), tout jour où une
--     facture est déjà émise, et vérifie, avant de rendre la main, que chaque jour du trou se lit.
--   * Si la loi exige un NOUVEAU pack de juridiction, il porte à lui seul TOUTES ses lignes (taux,
--     code du taux normal, timbre) dès sa date d'effet : sinon la lecture échoue, nommée, ce jour-là.
--   * Rien de tout cela ne touche une facture déjà émise.
--
-- Cette migration ne modifie AUCUNE facture existante.

-- --- 1. Saisir une loi de finances -------------------------------------------------------------

create or replace function plateforme.fiscalite_publier(
  p_a_partir_du date, p_taux numeric, p_timbre numeric, p_reference text, p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k       record;
  e       record;
  v_jour  date := (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
  v_ref   text := nullif(btrim(coalesce(p_reference, '')), '');
  v_code  text := nullif(btrim(coalesce(p_code, '')), '');
  v_label text;
  v_posee jsonb := '{}'::jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_a_partir_du is null or (p_taux is null and p_timbre is null) or v_ref is null
     or (p_taux is not null and (p_taux < 0 or p_taux > 1))
     or (p_timbre is not null and p_timbre < 0)
     or (p_code is not null and (v_code is null or p_taux is null)) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- Une loi ne s'applique jamais à rebours : ni un jour passé, ni une période déjà facturée.
  if p_a_partir_du <= v_jour
     or exists (select 1 from facturation.factures f
                 where facturation.date_fiscale(f) >= p_a_partir_du) then
    raise exception 'refus.fiscalite.retroactive' using errcode = 'MLM05',
      detail = 'une loi de finances ne se saisit que pour une date future, jamais a rebours';
  end if;

  select * into k from facturation.pack_fiscal_en_vigueur(p_a_partir_du);
  -- La fiscalité de la veille est lue comme la facture la lira : elle doit exister.
  select * into e from facturation.fiscalite_en_vigueur(p_a_partir_du - 1);
  v_code := coalesce(v_code, e.code_tva);

  if p_taux is not null then
    if exists (select 1 from ref.tva_rates r
                where r.pack_version_id = k.pack_id and r.code in (e.code_tva, v_code)
                  and r.valid_from >= p_a_partir_du) then
      raise exception 'refus.fiscalite.deja_datee' using errcode = 'MLM05',
        detail = 'une ligne de TVA est deja datee a cette date ou apres';
    end if;
    select r.label into v_label from ref.tva_rates r
     where r.pack_version_id = k.pack_id and r.code = e.code_tva
       and r.valid_from <= p_a_partir_du - 1
       and (r.valid_to is null or r.valid_to >= p_a_partir_du - 1);
    update ref.tva_rates r set valid_to = p_a_partir_du - 1
     where r.pack_version_id = k.pack_id and r.code in (e.code_tva, v_code)
       and (r.valid_to is null or r.valid_to >= p_a_partir_du);
    insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
    values (k.pack_id, v_code, v_label, p_taux, p_a_partir_du, v_ref);
    if v_code <> e.code_tva then
      update ref.socle_params s set valid_to = p_a_partir_du - 1
       where s.pack_version_id = k.pack_id and s.code = 'facture.code_tva_standard'
         and (s.valid_to is null or s.valid_to >= p_a_partir_du);
      insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from)
      values (k.pack_id, 'facture.code_tva_standard', v_code, v_ref, p_a_partir_du);
    end if;
    v_posee := v_posee || jsonb_build_object('taux', p_taux, 'code', v_code);
  end if;
  if p_timbre is not null then
    if exists (select 1 from ref.socle_params s
                where s.pack_version_id = k.pack_id and s.code = 'facture.droit_de_timbre'
                  and s.valid_from >= p_a_partir_du) then
      raise exception 'refus.fiscalite.deja_datee' using errcode = 'MLM05',
        detail = 'une ligne de timbre est deja datee a cette date ou apres';
    end if;
    update ref.socle_params s set valid_to = p_a_partir_du - 1
     where s.pack_version_id = k.pack_id and s.code = 'facture.droit_de_timbre'
       and (s.valid_to is null or s.valid_to >= p_a_partir_du);
    insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
    values (k.pack_id, 'facture.droit_de_timbre', p_timbre, v_ref, p_a_partir_du);
    v_posee := v_posee || jsonb_build_object('timbre', p_timbre);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, pack_version_id, payload)
  select em.organisation_id, auth.uid(), 'fiscalite.publiee', 'ref', 'tva_rates', k.pack_id,
         v_posee || jsonb_build_object('a_partir_du', p_a_partir_du, 'source', v_ref)
    from facturation.emetteurs em
   where em.valide_des <= p_a_partir_du
   order by em.valide_des desc limit 1;

  return v_posee || jsonb_build_object('a_partir_du', p_a_partir_du, 'pack', k.pack_version);
end
$$;
revoke all on function plateforme.fiscalite_publier(date, numeric, numeric, text, text) from public, anon;
grant execute on function plateforme.fiscalite_publier(date, numeric, numeric, text, text) to authenticated;

-- --- 2. Contrôler une plage de jours --------------------------------------------------------------
-- Chaque jour est lu par la fonction même que le devis et la facture liront : ce qui manque ou se
-- chevauche y échoue, nommé. Le contrôle n'invente donc aucune règle de plus.

create or replace function plateforme.fiscalite_controler(p_du date, p_au date)
returns table (jour date, refus text, probleme text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  j     date;
  v_cle text;
  v_det text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_du is null or p_au is null or p_au < p_du or p_au - p_du > 800 then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  for j in select g::date from generate_series(p_du, p_au, interval '1 day') g loop
    begin
      perform 1 from facturation.fiscalite_en_vigueur(j);
    exception when no_data_found or too_many_rows then
      get stacked diagnostics v_cle = message_text, v_det = pg_exception_detail;
      jour := j; refus := v_cle; probleme := v_det;
      return next;
    end;
  end loop;
end
$$;
revoke all on function plateforme.fiscalite_controler(date, date) from public, anon;
grant execute on function plateforme.fiscalite_controler(date, date) to authenticated;

-- --- 3. Combler un trou passé ---------------------------------------------------------------------
-- Un taux, un timbre ou un code de taux MANQUANT sur des jours passés bloque un devis, nommé. On le
-- comble pour ces jours-là, et seulement eux : jamais une ligne existante modifiée, jamais un jour
-- où une facture est déjà émise. Tout ou rien : si un jour du trou ne se lit pas encore à la fin,
-- rien n'est écrit.

create or replace function plateforme.fiscalite_combler(
  p_du date, p_au date, p_taux numeric, p_timbre numeric, p_code text, p_reference text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  k       record;
  v_jour  date := (now() at time zone plateforme.fuseau_de_la_plateforme())::date;
  v_ref   text := nullif(btrim(coalesce(p_reference, '')), '');
  v_code  text := nullif(btrim(coalesce(p_code, '')), '');
  v_posee jsonb := '{}'::jsonb;
  j       date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_du is null or p_au is null or p_au < p_du or p_au - p_du > 800 or v_ref is null
     or (p_taux is null and p_timbre is null and v_code is null)
     or (p_taux is not null and (p_taux < 0 or p_taux > 1))
     or (p_timbre is not null and p_timbre < 0)
     or (p_code is not null and v_code is null) then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  -- On ne comble que le passé : l'avenir se saisit (`fiscalite_publier`) ; et jamais un jour déjà
  -- facturé, dont la fiscalité est celle que la facture porte.
  if p_au > v_jour
     or exists (select 1 from facturation.factures f
                 where facturation.date_fiscale(f) between p_du and p_au) then
    raise exception 'refus.fiscalite.retroactive' using errcode = 'MLM05',
      detail = 'un trou ne se comble que sur des jours passes ou aucune facture n''est emise';
  end if;
  select * into k from facturation.pack_fiscal_en_vigueur(p_du);

  if v_code is not null then
    if exists (select 1 from ref.socle_params s
                where s.pack_version_id = k.pack_id and s.code = 'facture.code_tva_standard'
                  and s.valid_from <= p_au and (s.valid_to is null or s.valid_to >= p_du)) then
      raise exception 'refus.fiscalite.pas_un_trou' using errcode = 'MLM05',
        detail = 'une ligne facture.code_tva_standard couvre deja une partie de ces jours';
    end if;
    insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from, valid_to)
    values (k.pack_id, 'facture.code_tva_standard', v_code, v_ref, p_du, p_au);
    v_posee := v_posee || jsonb_build_object('code', v_code);
  end if;
  if p_taux is not null then
    select coalesce(v_code, (select s.value_text from ref.socle_params s
                              where s.pack_version_id = k.pack_id
                                and s.code = 'facture.code_tva_standard'
                                and s.valid_from <= p_du
                                and (s.valid_to is null or s.valid_to >= p_du))) into v_code;
    if v_code is null then
      raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
        detail = 'le code du taux normal est absent : dites-le (cinquieme argument)';
    end if;
    if exists (select 1 from ref.tva_rates r
                where r.pack_version_id = k.pack_id and r.code = v_code
                  and r.valid_from <= p_au and (r.valid_to is null or r.valid_to >= p_du)) then
      raise exception 'refus.fiscalite.pas_un_trou' using errcode = 'MLM05',
        detail = format('une ligne %s couvre deja une partie de ces jours', v_code);
    end if;
    insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, valid_to, legal_reference)
    values (k.pack_id, v_code, v_code, p_taux, p_du, p_au, v_ref);
    v_posee := v_posee || jsonb_build_object('taux', p_taux);
  end if;
  if p_timbre is not null then
    if exists (select 1 from ref.socle_params s
                where s.pack_version_id = k.pack_id and s.code = 'facture.droit_de_timbre'
                  and s.valid_from <= p_au and (s.valid_to is null or s.valid_to >= p_du)) then
      raise exception 'refus.fiscalite.pas_un_trou' using errcode = 'MLM05',
        detail = 'une ligne facture.droit_de_timbre couvre deja une partie de ces jours';
    end if;
    insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from, valid_to)
    values (k.pack_id, 'facture.droit_de_timbre', p_timbre, v_ref, p_du, p_au);
    v_posee := v_posee || jsonb_build_object('timbre', p_timbre);
  end if;

  -- Tout ou rien : chaque jour du trou doit se lire, sinon le geste échoue, nommé, et rien ne reste.
  for j in select g::date from generate_series(p_du, p_au, interval '1 day') g loop
    perform 1 from facturation.fiscalite_en_vigueur(j);
  end loop;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, pack_version_id, payload)
  select em.organisation_id, auth.uid(), 'fiscalite.comblee', 'ref', 'tva_rates', k.pack_id,
         v_posee || jsonb_build_object('du', p_du, 'au', p_au, 'source', v_ref)
    from facturation.emetteurs em
   where em.valide_des <= p_du
   order by em.valide_des desc limit 1;

  return v_posee || jsonb_build_object('du', p_du, 'au', p_au, 'pack', k.pack_version);
end
$$;
revoke all on function plateforme.fiscalite_combler(date, date, numeric, numeric, text, text) from public, anon;
grant execute on function plateforme.fiscalite_combler(date, date, numeric, numeric, text, text) to authenticated;
