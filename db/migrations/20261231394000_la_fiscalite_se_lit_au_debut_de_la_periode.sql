-- La TVA et le droit de timbre sont ceux du JOUR OÙ LA PÉRIODE PAYÉE COMMENCE, lus en un seul
-- point (`facturation.date_fiscale`), datés en base, jamais en dur (lot P2, décision du CEO du
-- 28 novembre 2026).
--
-- ============================================================ LA RÈGLE (à valider par l'expert-comptable)
-- Tout ce qui est juridique reste INCERTAIN : l'expert-comptable valide avant la production
-- (spec de la règle simple, D7). Cette migration applique la décision du CEO ; si l'expert tranche
-- autrement, UNE fonction change : `facturation.date_fiscale`.
--
--   1. La loi de finances entre en vigueur le 1er janvier de chaque année, s'il y a un changement.
--      Quand rien n'est voté, rien ne se saisit et rien ne change.
--   2. Le fait générateur est le premier de {facture, service} : un abonnement payé d'avance est
--      taxé au taux du JOUR DU PAIEMENT, qui est le début de la période payée. Un annuel payé le
--      15 octobre est ENTIÈREMENT au taux du 15 octobre ; une période commençant le 31/12 payée le
--      02/01 reste au taux de décembre ; une période commençant le 01/01 prend le nouveau taux.
--   3. Exception du cabinet : facturé après coup pour le mois de service, il est taxé au taux du
--      MOIS DE SERVICE (le premier jour du mois couvert), même établi en janvier.
--   4. Une recharge n'a pas de période : elle est taxée au jour de sa facture.
--   5. Un avoir reprend la date fiscale de la facture qu'il corrige.
--   6. Une facture émise ne change jamais (le gel complet et l'avoir manuel sont du lot P5).
--   7. Un taux, un timbre, le code du taux normal ou un pack introuvable FAIT ÉCHOUER la lecture,
--      bruyamment, avec la ligne manquante nommée (`refus.referentiel.manquant`). Deux lignes qui
--      se chevauchent le même jour la font échouer aussi (`refus.referentiel.ambigu`). Aucun
--      taux de repli, jamais.
--   8. La base refuse d'émettre une facture dont le taux, le timbre ou la TVA n'est pas celui de
--      sa date fiscale (`refus.facturation.fiscalite_perimee`, sqlstate MLM05).
--
-- ============================================================ CE QUE CETTE MIGRATION CHANGE
--   * Le code du taux normal (`TVA19`) n'est plus écrit dans une fonction : c'est un paramètre
--     DATÉ du pack (`ref.socle_params`, code facture.code_tva_standard). Une loi qui change le
--     taux normal peut le renommer sans toucher au code.
--   * `facturation.pack_fiscal_en_vigueur` : l'émetteur et le pack d'un jour, UNE seule fois.
--   * `facturation.fiscalite_en_vigueur(jour)` : même signature, SANS jour par défaut (on ne lit
--     pas la fiscalité « d'aujourd'hui » par habitude) ; échec nommé pour chaque ligne absente
--     ou ambiguë.
--   * `facturation.date_fiscale` : l'unique endroit où la règle ci-dessus s'écrit. Deux formes :
--     celle d'une facture née, et celle d'un devis qui n'a pas encore de facture (le cœur la
--     branchera sur ses devis ; elle ne lit rien, elle est pure).
--   * `facturation.exposant_de_la_devise` : l'exposant d'arrondi se lit dans `ref.devises`.
--   * Le déclencheur `une_facture_nait_a_la_fiscalite_de_sa_periode`.
--
-- Pour mémoire : le cœur (facturation_du_titulaire, emission_du_titulaire, du_a_payer,
-- forfait_demander, …) lit encore la fiscalité au jour de son émission ; tant qu'il ne passe pas
-- par `date_fiscale`, un paiement tardif à cheval sur un changement de loi est REFUSÉ, nommé,
-- par le déclencheur ci-dessous — jamais émis au mauvais taux.
--
-- Cette migration ne modifie AUCUNE facture existante.

-- --- 1. Le code du taux normal : un paramètre daté du pack ---------------------------------

insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from)
select p.id, 'facture.code_tva_standard', 'TVA19', 'Code TVA, art. 7 - taux normal', date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

-- --- 2. L'exposant d'arrondi d'une devise ------------------------------------------------------

create or replace function facturation.exposant_de_la_devise(p_devise text)
returns smallint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exposant smallint;
begin
  select d.exposant into v_exposant from ref.devises d where d.code = p_devise;
  if v_exposant is null then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.devise_inconnue', 'devise', coalesce(p_devise, ''))
      using errcode = 'no_data_found';
  end if;
  return v_exposant;
end
$$;
revoke all on function facturation.exposant_de_la_devise(text) from public, anon, authenticated;

-- --- 3. Le pack fiscal d'un jour --------------------------------------------------------------

create or replace function facturation.pack_fiscal_en_vigueur(p_le date)
returns table (jurisdiction text, devise text, pack_id uuid, pack_version text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_emetteur record;
  v_pack     record;
begin
  select o.currency, o.jurisdiction into v_emetteur
    from facturation.emetteurs e
    join identity.organizations o on o.id = e.organisation_id
   where e.valide_des <= p_le
   order by e.valide_des desc limit 1;
  if not found then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = format('aucun emetteur designe au %s (facturation.emetteurs)', p_le);
  end if;

  select p.id, p.version into v_pack
    from ref.jurisdiction_packs p
   where p.jurisdiction = v_emetteur.jurisdiction
     and p.effective_from <= p_le
     and (p.effective_to is null or p.effective_to >= p_le)
   order by p.effective_from desc limit 1;
  if not found then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found',
      detail = format('aucun pack de la juridiction %s en vigueur au %s (ref.jurisdiction_packs)',
                      v_emetteur.jurisdiction, p_le);
  end if;

  jurisdiction := v_emetteur.jurisdiction;
  devise := v_emetteur.currency;
  pack_id := v_pack.id;
  pack_version := v_pack.version;
  return next;
end
$$;
revoke all on function facturation.pack_fiscal_en_vigueur(date) from public, anon, authenticated;

-- --- 4. La fiscalité d'un jour ----------------------------------------------------------------
-- Le jour ne se défaut pas : l'appelant dit lequel (`date_fiscale`). Une signature sans défaut
-- ne se « remplace » pas : on retire l'ancienne (aucune fonction de la base ne l'appelle sans jour).

drop function if exists facturation.fiscalite_en_vigueur(date);

create or replace function facturation.fiscalite_en_vigueur(p_le date)
returns table (taux numeric, timbre numeric, devise text, code_tva text)
language plpgsql
stable
security definer
set search_path = ''
as $$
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
  code_tva := v_code;
  return next;
end
$$;
revoke all on function facturation.fiscalite_en_vigueur(date) from public, anon, authenticated;

-- --- 5. La date fiscale : l'UNIQUE endroit où la règle s'écrit -----------------------------------
-- Forme pure, pour un devis qui n'a pas encore de facture (le cœur l'appellera avec les dates de
-- sa période) : `p_couvre_du` = premier jour de la période payée ; `p_periode` = premier jour du
-- mois de service ; `p_emise_le` = jour du document.

create or replace function facturation.date_fiscale(
  p_nature text, p_payeur_type text, p_couvre_du date, p_periode date, p_emise_le date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case
    -- Une recharge n'a pas de période servie : elle est taxée au jour de sa facture.
    when p_nature = 'recharge' then p_emise_le
    -- Le cabinet est facturé après coup, pour son mois de service : taux du mois de service.
    when p_payeur_type = 'cabinet' then coalesce(p_periode, p_couvre_du)
    -- Un abonnement payé d'avance : le jour du paiement est le début de la période payée.
    else coalesce(p_couvre_du, p_periode)
  end
$$;
revoke all on function facturation.date_fiscale(text, text, date, date, date) from public, anon, authenticated;

-- Forme d'une facture née. Un avoir reprend la date fiscale de la facture qu'il corrige.
create or replace function facturation.date_fiscale(f facturation.factures)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o facturation.factures;
begin
  if f.avoir_de is not null then
    select * into o from facturation.factures x where x.id = f.avoir_de;
    if not found then
      raise exception 'refus.introuvable.facture' using errcode = 'no_data_found';
    end if;
    return facturation.date_fiscale(o);
  end if;
  return facturation.date_fiscale(f.nature, f.payeur_type, f.couvre_du, f.periode, f.emise_le);
end
$$;
revoke all on function facturation.date_fiscale(facturation.factures) from public, anon, authenticated;

-- --- 6. Une facture ne naît qu'à la fiscalité de sa date fiscale ----------------------------------
-- Toutes les portes d'émission (titulaire, relevé du cabinet, recharge, année) passent par cet
-- INSERT. Un avoir n'est pas jugé ici (sa forme fiscale est du lot P5, décision D11).
-- Sqlstate MLM05 : distinct de MLM04, que le devis figé de la montée traite comme « devis périmé ».

create or replace function facturation.une_facture_nait_a_la_fiscalite_de_sa_periode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  f      record;
  v_jour date;
begin
  if new.avoir_de is not null then
    return new;
  end if;
  v_jour := facturation.date_fiscale(new);
  select * into f from facturation.fiscalite_en_vigueur(v_jour);
  if new.taux_tva is distinct from f.taux or new.timbre is distinct from f.timbre then
    raise exception 'refus.facturation.fiscalite_perimee' using errcode = 'MLM05',
      detail = format('facture dont la date fiscale est le %s, au taux %s et timbre %s ; en vigueur ce jour : taux %s, timbre %s',
                      v_jour, new.taux_tva, new.timbre, f.taux, f.timbre);
  end if;
  if new.montant_tva is distinct from round(new.montant_ht * new.taux_tva,
                                            facturation.exposant_de_la_devise(new.devise)) then
    raise exception 'refus.facturation.fiscalite_perimee' using errcode = 'MLM05',
      detail = format('TVA %s differente de HT %s x taux %s', new.montant_tva, new.montant_ht, new.taux_tva);
  end if;
  return new;
end
$$;
revoke all on function facturation.une_facture_nait_a_la_fiscalite_de_sa_periode() from public, anon, authenticated;

drop trigger if exists une_facture_nait_a_la_fiscalite_de_sa_periode on facturation.factures;
create trigger une_facture_nait_a_la_fiscalite_de_sa_periode
  before insert on facturation.factures
  for each row execute function facturation.une_facture_nait_a_la_fiscalite_de_sa_periode();
