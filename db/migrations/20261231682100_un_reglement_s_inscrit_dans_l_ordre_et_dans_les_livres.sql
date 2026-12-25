-- ======================================================================
--  Un règlement s'inscrit dans l'ordre, et dans la devise des livres (25 décembre 2026).
--
--  Maquette « Règlements » approuvée par Wissem Barouni le 25 décembre 2026.
--
--  1. Un règlement corrigé : tant que l'ancien vit au journal, le nouveau ne s'y inscrit pas. La
--     facture y serait réglée deux fois entre les deux gestes de l'expert.
--  2. Un règlement en devise s'inscrit dans la devise du dossier : la dette au cours de sa
--     facture, la trésorerie au cours du jour du règlement, l'écart en perte ou en gain de change
--     (rôles PERTE_CHANGE et GAIN_CHANGE du référentiel). Le cours est celui de la règle de change
--     du dossier (`app.regle_de_change`), au jour payé ; sans lui, rien ne se propose.
--  3. Payer le total d'une facture qui imprime une retenue s'enregistre, et la comptabilité du
--     dossier en est avertie (`paiement.retenue_a_verifier`).
--
--  Rien d'inscrit n'est modifié. R4 : comptes, cours et décimales viennent du référentiel.
-- ======================================================================

begin;

-- --- 1. L'ancien règlement s'annule au journal avant que le nouveau s'y inscrive -------------------

create or replace function app.reglement_bookable_sur_paiement_actif()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
 if new.nature = 'reglement' and new.reverses_id is null and new.status = 'booked' then
   perform 1 from capture.pieces where id = new.piece_id for update;
   if not exists (select 1 from capture.paiements p where p.id = new.paiement_id
                    and p.piece_id = new.piece_id and p.annule_paiement_id is null)
      or exists (select 1 from capture.paiements a where a.annule_paiement_id = new.paiement_id) then
     raise exception 'refus.ecriture.reglement_annule' using errcode = '22023';
   end if;
   -- Un règlement annulé dont l'écriture vit encore : sa contre-passation attend l'inscription.
   if exists (select 1 from socle.ecritures e
               where e.piece_id in (select app.versions_de_la_piece(new.piece_id))
                 and e.nature = 'reglement' and e.id <> new.id
                 and app.ecriture_vivante(e.id)
                 and exists (select 1 from capture.paiements a
                              where a.annule_paiement_id = e.paiement_id)) then
     raise exception 'refus.ecriture.annulation_d_abord' using errcode = '22023';
   end if;
 end if;
 return new;
end $function$;

-- --- 2. Un règlement en devise s'inscrit dans la devise du dossier ---------------------------------

-- Le cours d'un règlement : celui que son écriture vivante porte ; tant qu'il n'est pas inscrit,
-- celui que la règle de change du dossier désigne au jour payé.
create or replace function app.cours_du_reglement(p_paiement uuid)
returns table (
  devise text, vers_devise text, jour date, source text,
  cours_id uuid, date_du_cours date, taux numeric, unite integer, taux_unitaire numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.devise, o.currency, p.paye_le, coalesce(inscrit.source, g.source),
         c.id, c.date_du_cours, c.taux, c.unite, c.taux / c.unite
    from capture.paiements p
    join identity.organizations o on o.id = p.tenant_id
   cross join lateral (
     select max(r.valeur) filter (where r.code = 'change.source') as source,
            max(r.valeur) filter (where r.code = 'change.recul_jours')::integer as recul
       from app.regle_de_change(p.tenant_id, p.pack_version_id, p.paye_le) r) g
    -- Un cours saisi ensuite pour le même jour ne change pas un règlement déjà inscrit.
    left join lateral (
      select x.id, x.date_du_cours, x.taux, x.unite, x.source
        from socle.ecritures e
        join socle.ecriture_lignes l on l.ecriture_id = e.id and l.cours_id is not null
        join parametrage.cours_de_change x on x.id = l.cours_id
       where e.paiement_id = p.id and e.nature = 'reglement' and app.ecriture_vivante(e.id)
       limit 1) inscrit on true
    left join lateral (
      select inscrit.id, inscrit.date_du_cours, inscrit.taux, inscrit.unite
       where inscrit.id is not null
      union all
      select a.id, a.date_du_cours, a.taux, a.unite
        from app.cours_applicable(p.tenant_id, p.devise, o.currency, p.paye_le, g.source, g.recul) a
       where inscrit.id is null) c on true
   where p.id = p_paiement and p.paye_le is not null and p.devise <> o.currency
     and app.piece_lisible(p.piece_id)
$$;

comment on function app.cours_du_reglement(uuid) is
  'Le cours qui convertit un règlement en devise : la source et le recul de la règle de change du '
  'dossier, au jour payé ; une fois inscrit, le cours de son écriture. Aucune ligne si le règlement est dans la devise du dossier.';

revoke all on function app.cours_du_reglement(uuid) from public, anon;
grant execute on function app.cours_du_reglement(uuid) to authenticated;

-- Les trois montants d'un règlement en devise, dans la devise du dossier. La proposition les
-- compose et la base les contrôle : le même calcul, à un seul endroit.
create or replace function app.reglement_converti(p_paiement uuid)
returns table (
  compte_tiers text,
  -- La dette de la facture inscrite, et son montant d'origine.
  dette_totale numeric, montant_origine numeric,
  -- La part de dette que ce règlement éteint, au cours de la facture.
  dette numeric,
  -- L'argent sorti ou entré, au cours du règlement ; nul sans cours.
  tresorerie numeric,
  cours_facture numeric, cours_facture_date date,
  -- Un exercice s'est clos entre la facture et le règlement : sa réévaluation n'est pas connue ici.
  exercice_clos_depuis boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with reglement as (
    select p.id, p.piece_id, p.tenant_id, p.paye_le, c.document_kind as sens, dv.exposant as decimales,
           p.montant_mineur / power(10::numeric, dp.exposant) as paye,
           capture.ttc_mineur(c.id) / power(10::numeric, dp.exposant) as total
      from capture.paiements p
      join capture.pieces c on c.id = app.version_courante(p.piece_id)
      join identity.organizations o on o.id = p.tenant_id
      join ref.devises dp on dp.code = p.devise
      join ref.devises dv on dv.code = o.currency
     where p.id = p_paiement and p.devise <> o.currency
       and p.devise = app.devise_de_la_piece(c.id) and app.piece_lisible(c.id)
  ),
  -- Les lignes du côté du tiers, dans l'écriture vivante de la facture.
  lignes as (
    select l.account_code, greatest(l.debit, l.credit)::numeric as montant, l.montant_origine,
           l.taux_de_change, l.cours_id, e.date_ecriture, r.total, count(*) over () as n
      from reglement r
      join socle.ecritures e on e.piece_id in (select app.versions_de_la_piece(r.piece_id))
       and e.nature = 'piece' and app.ecriture_vivante(e.id)
      join socle.ecriture_lignes l on l.ecriture_id = e.id
       and ((r.sens = 'facture_achat' and l.credit > 0) or (r.sens = 'facture_vente' and l.debit > 0))
  ),
  -- Celle qui porte le total de la facture ; à défaut (une écriture saisie sans cours), la seule.
  tiers as (
    select * from lignes where montant_origine = total or (montant_origine is null and n = 1)
  ),
  tiers_unique as (
    select min(account_code) as compte, min(montant) as montant, min(taux_de_change) as taux,
           (select c.date_du_cours from parametrage.cours_de_change c
             where c.id = min(tiers.cours_id::text)::uuid) as jour,
           min(date_ecriture) as inscrite_le
      from tiers having count(*) = 1
  ),
  -- Ce que les autres règlements inscrits ont déjà éteint, dans les deux devises.
  avant as (
    select coalesce(sum(x.dette), 0) as dette,
           coalesce(sum(a.montant_mineur / power(10::numeric, d.exposant)), 0) as origine
      from reglement r
      join capture.paiements a on a.piece_id in (select app.versions_de_la_piece(r.piece_id))
       and a.id <> r.id and a.annule_paiement_id is null
      join ref.devises d on d.code = a.devise
      join socle.ecritures e on e.paiement_id = a.id and e.nature = 'reglement'
       and app.ecriture_vivante(e.id)
      join tiers_unique t on true
     cross join lateral (
       select sum(greatest(l.debit, l.credit)::numeric) as dette
         from socle.ecriture_lignes l
        where l.ecriture_id = e.id and l.account_code = t.compte
          and ((r.sens = 'facture_achat' and l.debit > 0)
            or (r.sens = 'facture_vente' and l.credit > 0))) x
  )
  select t.compte, t.montant, r.total,
         -- Le règlement qui solde la facture éteint ce qui reste de la dette, au dernier chiffre.
         case when avant.origine + r.paye = r.total then t.montant - avant.dette
              else app.arrondi_au_pair(t.montant * r.paye / r.total, r.decimales) end,
         (select app.arrondi_au_pair(r.paye * c.taux_unitaire, r.decimales)
            from app.cours_du_reglement(r.id) c where c.cours_id is not null),
         coalesce(t.taux, t.montant / r.total), t.jour,
         exists (
           select 1
             from identity.fiches_fiscales f
            cross join lateral generate_series(extract(year from t.inscrite_le)::integer,
                                               extract(year from r.paye_le)::integer) as an
            where f.tenant_id = r.tenant_id and f.valid_to is null and f.cloture_exercice is not null
              and app.cloture_de_l_exercice(r.tenant_id, an) >= t.inscrite_le
              and app.cloture_de_l_exercice(r.tenant_id, an) < r.paye_le)
    from reglement r cross join tiers_unique t cross join avant
   where r.total > 0
$$;

comment on function app.reglement_converti(uuid) is
  'Un règlement en devise dans les livres du dossier : la dette éteinte au cours de la facture, la '
  'trésorerie au cours du règlement. Aucune ligne tant que la facture n''est pas inscrite.';

revoke all on function app.reglement_converti(uuid) from public, anon;
grant execute on function app.reglement_converti(uuid) to authenticated;

-- La porte des écritures accepte le cours du règlement sur la ligne d'un règlement ; celle de la
-- facture garde le sien. Le reste du corps est inchangé.
CREATE OR REPLACE FUNCTION public.socle_ecriture_propose(p_piece uuid, p_journal text, p_date date, p_libelle text, p_pack_version uuid, p_lignes jsonb, p_devise text, p_paiement uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis    app.vis_t;
  v_nature text := case when p_paiement is null then 'piece' else 'reglement' end;
  v_ecr    uuid;
  v_inscrite uuid;
  v_l      jsonb;
  v_i      smallint := 0;
  v_devise_du_dossier text;
  v_controles jsonb;
  v_cours_juge uuid;
begin
  -- Le verrou de la pièce sérialise deux clics, deux onglets, deux personnes.
  -- Une photo reprise se lit à sa version courante : c'est elle qu'on
  -- verrouille, et elle qui dit le dossier, l'établissement et le côté.
  select tenant_id, entity_id, vis into v_tenant, v_entity, v_vis
    from capture.pieces where id = app.version_courante(p_piece) for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Les livres d'un dossier sont dans SA devise : une pièce en devise se
  -- convertit avant (la proposition le fait, au cours de la règle de change).
  select o.currency into v_devise_du_dossier from identity.organizations o where o.id = v_tenant;
  if p_devise is distinct from v_devise_du_dossier then
    raise exception 'refus.ecriture.devise_du_dossier' using errcode = '22023';
  end if;
  -- Une ligne convertie porte LE cours de la pièce, jamais un autre (revue de
  -- #148 : la porte recopiait le cours, le taux et l'origine qu'on lui
  -- donnait). Ce cours est celui que le DERNIER jugement de la pièce a lu,
  -- jugement encore à jour ; la devise d'origine est celle du cours, le taux
  -- celui du cours pour une unité.
  if exists (select 1 from jsonb_array_elements(p_lignes) l
              where nullif(l ->> 'cours_id', '') is not null
                 or nullif(l ->> 'devise_origine', '') is not null) then
    if p_paiement is not null then
      -- Un règlement en devise porte LE cours du jour où il a été payé.
      select c.cours_id into v_cours_juge from app.cours_du_reglement(p_paiement) c;
      if v_cours_juge is null then
        raise exception 'refus.ecriture.cours_perime' using errcode = '22023';
      end if;
    else
    -- Le jugement que la proposition a lu : celui de cette pièce.
    select a.controles into v_controles
      from capture.analyses a
     where a.piece_id = p_piece
     order by a.created_at desc
     limit 1;
    select (k -> 'preuves' -> 'cours' ->> 'id')::uuid into v_cours_juge
      from jsonb_array_elements(case when jsonb_typeof(v_controles) = 'array' then v_controles
                                     else '[]'::jsonb end) k
     where k ->> 'code' = 'cours_de_change' and k ->> 'statut' = 'reserve'
     limit 1;
    if v_cours_juge is null or not app.cours_du_jugement_a_jour(v_tenant, v_controles) then
      raise exception 'refus.ecriture.cours_perime' using errcode = '22023';
    end if;
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_lignes) l
       where (nullif(l ->> 'cours_id', '') is not null
              or nullif(l ->> 'devise_origine', '') is not null)
         and (nullif(l ->> 'cours_id', '')::uuid is distinct from v_cours_juge
          or (l ->> 'montant_origine') is null
          or not app.cours_de_la_ligne_conforme(v_cours_juge, l ->> 'devise_origine',
                                                v_devise_du_dossier,
                                                (l ->> 'taux_de_change')::numeric))) then
      raise exception 'refus.ecriture.cours_de_la_ligne' using errcode = '22023';
    end if;
  end if;
  if p_paiement is not null
     and not exists (select 1 from capture.paiements
                      where id = p_paiement and piece_id = p_piece) then
    raise exception 'refus.ecriture.reglement_d_une_autre_piece' using errcode = '22023';
  end if;

  -- Un règlement inscrit l'est une fois : redemander rend la même écriture —
  -- le règlement est lisible de la PME qui le demande.
  select e.id into v_inscrite
    from socle.ecritures e
   where e.piece_id = p_piece and e.nature = v_nature
     and e.paiement_id is not distinct from p_paiement
     and app.ecriture_vivante(e.id)
   limit 1;
  if v_inscrite is not null and v_nature = 'reglement' then
    return v_inscrite;
  end if;
  -- Une pièce déjà inscrite se réimpute, elle ne se propose pas : la base le
  -- dit, même quand l'écriture est celle du cabinet, que la PME ne lit pas.
  if v_inscrite is not null
     or app.piece_a_une_ecriture_vivante(p_piece, v_nature, p_paiement) then
    raise exception 'refus.ecriture.reimputer'
      using errcode = 'check_violation', hint = 'piece.deja_inscrite';
  end if;

  -- La proposition ouverte qu'on remplace, quel qu'en soit l'auteur.
  if v_nature = 'piece' then
    perform app.piece_oublie_ses_propositions(p_piece);
  else
    delete from socle.ecritures
     where piece_id = p_piece and status = 'proposee' and reverses_id is null
       and nature = v_nature and paiement_id is not distinct from p_paiement;
  end if;

  insert into socle.ecritures (tenant_id, entity_id, piece_id, vis, journal,
                               date_ecriture, devise, libelle, pack_version_id,
                               nature, paiement_id)
  values (v_tenant, v_entity, p_piece, v_vis, p_journal, p_date, p_devise,
          p_libelle, p_pack_version, v_nature, p_paiement)
  returning id into v_ecr;

  for v_l in select * from jsonb_array_elements(p_lignes)
  loop
    v_i := v_i + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit, tax_code,
                                       devise_origine, montant_origine, taux_de_change, cours_id)
    values (v_tenant, v_ecr, v_i, v_l->>'account_code', v_l->>'libelle',
            coalesce((v_l->>'debit')::numeric, 0),
            coalesce((v_l->>'credit')::numeric, 0),
            nullif(v_l->>'tax_code',''),
            nullif(v_l->>'devise_origine', ''),
            (v_l->>'montant_origine')::numeric,
            (v_l->>'taux_de_change')::numeric,
            (v_l->>'cours_id')::uuid);
  end loop;

  -- Seule l'écriture de la facture fait avancer la pièce.
  if v_nature = 'piece' then
    update capture.pieces
       set status = case when status in ('capturee','lue','retournee') then 'proposee' else status end,
           updated_at = now()
     where id = p_piece;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                              object_id, payload)
  values (v_tenant, auth.uid(), 'ecriture.proposed', 'socle', 'ecritures', v_ecr,
          jsonb_build_object('piece_id', p_piece, 'pack_version_id', p_pack_version,
                             'nature', v_nature, 'paiement_id', p_paiement,
                             'lignes', jsonb_array_length(p_lignes)));

  return v_ecr;
end $function$;

-- Le contrôle d'un règlement inscrit : la branche en devise s'ajoute, le reste est inchangé.
CREATE OR REPLACE FUNCTION app.un_reglement_est_ce_que_son_paiement_dit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_p          capture.paiements%rowtype;
  v_m          ref.payment_means%rowtype;
  v_sens       text;
  v_exposant   integer;
  v_paye       numeric;
  v_q          jsonb;
  v_codes      text[];
  v_tresorerie text[];
  v_tiers      text[];
  v_attendues  text[];
  v_retenues   numeric;
  v_ligne_tres uuid;
  v_ligne_tiers uuid;
  v_montant_tiers numeric;
  v_autres     text[];
  v_declarees  boolean;
  v_change     record;
  v_ecart      numeric;
begin
  -- Une proposition remplacée dans la même transaction n'a plus rien à dire.
  if new.nature <> 'reglement' or new.reverses_id is not null
     or not exists (select 1 from socle.ecritures e where e.id = new.id) then
    return null;
  end if;

  select * into v_p from capture.paiements where id = new.paiement_id;
  select p.document_kind into v_sens
    from capture.pieces p where p.id = app.version_courante(new.piece_id);
  select * into v_m from ref.payment_means m
   where m.pack_version_id = v_p.pack_version_id and m.code = v_p.moyen_code
     and m.valid_from <= v_p.paye_le and (m.valid_to is null or m.valid_to >= v_p.paye_le);
  select d.exposant into v_exposant from ref.devises d where d.code = v_p.devise;

  if v_p.id is null or v_m.id is null or v_p.montant_mineur is null or v_exposant is null
     or v_sens not in ('facture_achat', 'facture_vente')
     -- Un règlement en devise s'inscrit dans celle du dossier, et dans aucune autre.
     or (v_p.devise is distinct from new.devise
         and new.devise is distinct from (select o.currency from identity.organizations o
                                           where o.id = new.tenant_id))
     or new.journal is distinct from v_m.journal_code
     or new.date_ecriture is distinct from v_p.paye_le then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  v_paye := v_p.montant_mineur / power(10::numeric, v_exposant);

  -- La trésorerie : le compte du moyen, par son rôle quand le moyen en nomme un.
  v_tresorerie := case
    when (case when v_sens = 'facture_vente' then v_m.role_vente else v_m.role_achat end) is null
      then array[case when v_sens = 'facture_vente' then v_m.tresorerie_account_vente
                      else v_m.tresorerie_account end]
    else array(select app.comptes_du_role(
                 new.tenant_id,
                 case when v_sens = 'facture_vente' then v_m.role_vente else v_m.role_achat end,
                 v_p.pack_version_id,
                 case when v_sens = 'facture_vente' then v_m.tresorerie_account_vente
                      else v_m.tresorerie_account end))
  end;
  -- Le tiers : celui de l'écriture vivante de la pièce ; sans elle, celui du pack.
  v_tiers := array(select distinct t.account_code
                     from app.comptes_du_tiers_de_la_piece(new.piece_id, v_sens) t);
  if cardinality(v_tiers) = 0 then
    v_tiers := array(select distinct m.counterparty_account from ref.account_mappings m
                      where m.pack_version_id = v_p.pack_version_id and m.document_kind = v_sens);
  end if;

  -- Un règlement en devise : la dette au cours de la facture, la trésorerie au cours du jour payé,
  -- l'écart au compte de perte ou de gain de change ; ces lignes-là, et aucune autre.
  if v_p.devise <> new.devise then
    select c.compte_tiers, c.dette, c.tresorerie into v_change from app.reglement_converti(v_p.id) c;
    if v_change.dette is null or v_change.dette <= 0 or v_change.tresorerie is null then
      raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
    end if;
    -- Positif : une perte (on a payé plus, ou encaissé moins, que la dette inscrite).
    v_ecart := case when v_sens = 'facture_achat' then v_change.tresorerie - v_change.dette
                    else v_change.dette - v_change.tresorerie end;
    if (select count(*) from socle.ecriture_lignes l where l.ecriture_id = new.id)
         <> 2 + (v_ecart <> 0)::integer
       or not exists (select 1 from socle.ecriture_lignes l
                       where l.ecriture_id = new.id and l.account_code = any (v_tresorerie)
                         and case when v_sens = 'facture_achat' then l.credit else l.debit end
                             = v_change.tresorerie)
       or not exists (select 1 from socle.ecriture_lignes l
                       where l.ecriture_id = new.id and l.account_code = v_change.compte_tiers
                         and case when v_sens = 'facture_achat' then l.debit else l.credit end
                             = v_change.dette)
       or (v_ecart <> 0 and not exists (
             select 1 from socle.ecriture_lignes l
              where l.ecriture_id = new.id
                and l.account_code in (select app.comptes_du_role(
                      new.tenant_id, case when v_ecart > 0 then 'PERTE_CHANGE' else 'GAIN_CHANGE' end,
                      v_p.pack_version_id, null))
                and case when v_ecart > 0 then l.debit else l.credit end = abs(v_ecart))) then
      raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
    end if;
    return null;
  end if;

  -- La trésorerie et le tiers : une ligne chacun.
  select min(l.id::text)::uuid into v_ligne_tres
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tresorerie)
     and ((v_sens = 'facture_achat' and l.credit = v_paye and l.debit = 0)
       or (v_sens = 'facture_vente' and l.debit = v_paye and l.credit = 0))
  having count(*) = 1;
  select min(l.id::text)::uuid, min(case when v_sens = 'facture_achat' then l.debit else l.credit end)
    into v_ligne_tiers, v_montant_tiers
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tiers)
     and ((v_sens = 'facture_achat' and l.debit > 0 and l.credit = 0)
       or (v_sens = 'facture_vente' and l.credit > 0 and l.debit = 0))
  having count(*) = 1;
  if v_ligne_tres is null or v_ligne_tiers is null then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- Les retenues : celles que le paiement déclare, et rien d'autre.
  select a.payload -> 'qualification' into v_q
    from audit.event_log a
   where a.object_id = new.id and a.action = 'reglement.qualifie'
   order by a.at desc limit 1;
  v_codes := case when jsonb_typeof(v_q -> 'codes') = 'array'
                  then array(select jsonb_array_elements_text(v_q -> 'codes'))
                  else '{}'::text[] end;
  with taux as (
    select r.code, r.taux, r.famille,
           case when r.base = 'tva' then nullif(v_q ->> 'tvaReglee', '')::numeric
                else coalesce(nullif(v_q ->> 'assietteIR', '')::numeric,
                              nullif(v_q ->> 'baseReglee', '')::numeric) end as assiette
      from ref.retenues_au_reglement(
             (select o.jurisdiction from identity.organizations o where o.id = new.tenant_id),
             v_p.paye_le) r
     where r.code = any (v_codes)
       and r.sens in ('tous', case when v_sens = 'facture_achat' then 'achat' else 'vente' end)
  ), attendues as (
    select (select c from app.comptes_du_role(
              new.tenant_id,
              case when t.famille = 'tva' then 'TVA_RETENUE_SUBIE'
                   when v_sens = 'facture_achat' then 'RETENUE_SOURCE_OPEREE'
                   else 'RETENUE_SOURCE_SUBIE' end,
              v_p.pack_version_id, null) c) as compte,
           app.arrondi_au_pair(t.assiette * t.taux, v_exposant) as montant
      from taux t
  )
  select array(select a.compte || '|' || trim_scale(a.montant)::text from attendues a
                order by 1),
         coalesce((select sum(a.montant) from attendues a), 0),
         (select count(*) from attendues) = cardinality(v_codes)
            and not exists (select 1 from attendues a where a.compte is null or a.montant is null
                                                       or a.montant <= 0)
    into v_attendues, v_retenues, v_declarees
    from (select 1) x;
  if v_declarees is not true then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  v_autres := array(
    select l.account_code || '|' ||
           trim_scale(case when v_sens = 'facture_achat' then l.credit else l.debit end)::text
      from socle.ecriture_lignes l
     where l.ecriture_id = new.id and l.id not in (v_ligne_tres, v_ligne_tiers)
       and ((v_sens = 'facture_achat' and l.credit > 0 and l.debit = 0)
         or (v_sens = 'facture_vente' and l.debit > 0 and l.credit = 0))
     order by 1);
  if v_autres is distinct from v_attendues
     or (select count(*) from socle.ecriture_lignes l where l.ecriture_id = new.id)
        <> 2 + cardinality(v_attendues)
     or v_montant_tiers <> v_paye + v_retenues then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  -- L'assiette déclarée tient dans la part brute éteinte ; la part brute, dans la facture.
  if exists (select 1
               from (values (nullif(v_q ->> 'baseReglee', '')::numeric),
                            (nullif(v_q ->> 'assietteIR', '')::numeric),
                            (nullif(v_q ->> 'tvaReglee', '')::numeric)) d(assiette)
              where d.assiette is not null
                and (d.assiette < 0 or d.assiette > v_montant_tiers))
     or v_montant_tiers > coalesce(
          (select sum(t.montant) from app.comptes_du_tiers_de_la_piece(new.piece_id, v_sens) t
            where t.account_code = any (v_tiers)),
          v_montant_tiers) then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  return null;
end
$function$;

-- --- 3. Une retenue imprimée et non gardée se dit à la comptabilité --------------------------------

create or replace function capture.une_retenue_non_gardee_se_dit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_cabinet uuid;
begin
  if new.annule_paiement_id is not null or new.moyen_code = 'non_paye'
     or not exists (select 1 from capture.pieces p
                     where p.id = new.piece_id and p.vis = 'partage'::app.vis_t)
     or not coalesce((select s.retenue_a_verifier
                        from capture.solde_de_la_piece(new.piece_id) s), false) then
    return null;
  end if;
  -- La comptabilité seule : la société vient de faire le geste, son écran le lui dit.
  for v_cabinet in
    select a from notif.audience(new.tenant_id, jsonb_build_object('piece_id', new.piece_id)) a
     where not exists (select 1 from identity.memberships m
                        where m.tenant_id = new.tenant_id and m.user_id = a)
  loop
    perform notif.emettre(new.tenant_id, 'paiement.retenue_a_verifier',
                          jsonb_build_object('piece_id', new.piece_id, 'paiement_id', new.id),
                          v_cabinet);
  end loop;
  return null;
end
$function$;

revoke all on function capture.une_retenue_non_gardee_se_dit() from public, anon, authenticated;

drop trigger if exists une_retenue_non_gardee_se_dit on capture.paiements;
create trigger une_retenue_non_gardee_se_dit
  after insert on capture.paiements
  for each row execute function capture.une_retenue_non_gardee_se_dit();

commit;
