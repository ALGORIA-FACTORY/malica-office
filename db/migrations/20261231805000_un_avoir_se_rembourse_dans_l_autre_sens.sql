-- Un avoir se rembourse dans l'autre sens que sa facture se paie.
--
-- Un avoir garde le côté de la facture qu'il corrige (achat ou vente), mais son règlement va à
-- l'envers : le fournisseur nous rend l'argent, ou nous le rendons au client. Le côté dit le tiers,
-- ses comptes et ses retenues ; le sens du règlement dit où va l'argent. Les deux se demandent ici,
-- une fois, et la proposition comme son contrôle les lisent.

begin;

-- Le côté d'une pièce : son type quand il le dit ; pour un type qui ne le dit pas (un avoir), le
-- côté dit par une personne, sinon lu, sinon déclaré à l'import. Null pour toute autre pièce.
create or replace function app.cote_de_la_piece(p_piece uuid)
 returns text
 language sql
 stable
 set search_path to ''
as $function$
  select case
           when p.document_kind in ('facture_achat', 'facture_vente') then p.document_kind
           when t.signe < 0 then coalesce(
             app.cote_dit(p.id),
             (select nullif(e.payload ->> 'document_kind', p.document_kind)
                from capture.extractions e
               where e.piece_id = p.id
                 and e.payload ->> 'document_kind' in ('facture_achat', 'facture_vente')
               order by e.created_at desc limit 1),
             p.cote_declare)
         end
    from capture.pieces p
    left join ref.document_types t on t.code = p.document_kind
   where p.id = app.version_courante(p_piece)
$function$;
revoke all on function app.cote_de_la_piece(uuid) from public, anon;
grant execute on function app.cote_de_la_piece(uuid) to authenticated;

-- Le sens de son règlement : celui d'un achat (l'argent sort) ou d'une vente (il entre).
create or replace function app.sens_du_reglement(p_piece uuid)
 returns text
 language sql
 stable
 set search_path to ''
as $function$
  select case
           when not app.est_un_avoir(p_piece) then c.cote
           when c.cote = 'facture_achat' then 'facture_vente'
           when c.cote = 'facture_vente' then 'facture_achat'
         end
    from (select app.cote_de_la_piece(p_piece) as cote) c
$function$;
revoke all on function app.sens_du_reglement(uuid) from public, anon;
grant execute on function app.sens_du_reglement(uuid) to authenticated;

-- >>
-- Les comptes du tiers dans l'écriture d'une pièce, du côté où sa dette s'inscrit : celui du sens de
-- son règlement. L'avoir d'un fournisseur se lit donc au débit, et ses lignes de charge jamais.
create or replace function app.comptes_du_tiers_de_la_piece(p_piece uuid, p_sens text)
 returns table(account_code text, montant numeric)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select l.account_code,
         case when s.sens = 'facture_vente' then l.debit else l.credit end
    from (select case when app.est_un_avoir(p_piece) then app.sens_du_reglement(p_piece)
                      else p_sens end as sens) s
    join socle.ecritures e
      on e.piece_id in (select app.versions_de_la_piece(p_piece))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
    join socle.ecriture_lignes l on l.ecriture_id = e.id
   where (s.sens = 'facture_achat' and l.credit > 0 and l.debit = 0)
      or (s.sens = 'facture_vente' and l.debit > 0 and l.credit = 0)
$function$;

-- Le compte d'un tiers dans l'écriture d'une pièce : la ligne qui porte le montant. Un avoir sans
-- le timbre de sa facture n'a pas de ligne à son total : son seul compte de tiers le dit.
create or replace function app.compte_du_tiers_inscrit(p_piece uuid, p_sens text, p_montant numeric)
 returns text
 language sql
 stable security definer
 set search_path to ''
as $function$
  select case
    when not app.piece_lisible(p_piece)
      or not exists (select 1 from socle.ecritures e
                      where e.piece_id in (select app.versions_de_la_piece(p_piece))
                        and e.nature = 'piece' and app.ecriture_vivante(e.id))
      then null
    else coalesce(
      (select min(t.account_code) from app.comptes_du_tiers_de_la_piece(p_piece, p_sens) t
        where t.montant = p_montant
       having count(distinct t.account_code) = 1),
      (select min(t.account_code) from app.comptes_du_tiers_de_la_piece(p_piece, p_sens) t
        where app.est_un_avoir(p_piece)
       having count(distinct t.account_code) = 1),
      '')
  end
$function$;

-- Les retenues d'un règlement suivent le côté de la pièce : celles d'un achat, avoir compris.
CREATE OR REPLACE FUNCTION app.retenues_declarees(p_ecriture uuid)
 RETURNS TABLE(code text, montant numeric, compte text, compte_de_tva text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with ecriture as (
    select e.tenant_id, p.pack_version_id, p.paye_le, d.exposant, o.jurisdiction,
           app.cote_de_la_piece(c.id) as sens,
           (select a.payload -> 'qualification' from audit.event_log a
             where a.object_id = e.id and a.action = 'reglement.qualifie'
             order by a.at desc limit 1) as q
      from socle.ecritures e
      join capture.paiements p on p.id = e.paiement_id
      join ref.devises d on d.code = p.devise
      join identity.organizations o on o.id = e.tenant_id
      join capture.pieces c on c.id = app.version_courante(e.piece_id)
     where e.id = p_ecriture
  ),
  declares as (
    select e.*, x.code, nullif(e.q ->> 'baseReglee', '')::numeric as brut,
           nullif(e.q ->> 'assietteIR', '')::numeric as assiette_ir,
           nullif(e.q ->> 'tvaReglee', '')::numeric as tva,
           nullif(e.q ->> 'tauxConvention', '')::numeric as convention,
           e.q ->> 'codeTva' as code_tva
      from ecriture e
     cross join lateral jsonb_array_elements_text(
       case when jsonb_typeof(e.q -> 'codes') = 'array' then e.q -> 'codes' else '[]'::jsonb end) x(code)
  ),
  taux as (
    select d.*, r.famille, r.base, r.tva_deductible,
           case when d.convention is null or not r.conventionnable then r.taux
                when d.convention > 0 and d.convention < r.taux then d.convention end as taux,
           case r.base when 'ttc' then coalesce(d.assiette_ir, d.brut)
                       when 'tva' then d.tva
                       -- La TVA due se calcule : la part réglée, à un taux du référentiel.
                       else (select d.tva from ref.tva_rates t
                              where t.pack_version_id = d.pack_version_id and t.code = d.code_tva
                                and t.valid_from <= d.paye_le
                                and (t.valid_to is null or t.valid_to >= d.paye_le)
                                and app.arrondi_au_pair(d.brut * t.rate, d.exposant) = d.tva) end as assiette
      from declares d
      left join ref.retenues_d_un_reglement(d.jurisdiction, d.paye_le) r
        on r.code = d.code
       and r.sens in ('tous', case when d.sens = 'facture_achat' then 'achat' else 'vente' end)
  )
  select t.code, app.arrondi_au_pair(t.assiette * t.taux, t.exposant),
         (select c from app.comptes_du_role(
            t.tenant_id,
            case when t.base = 'tva_due' then 'TVA_RETENUE_OPEREE'
                 when t.famille = 'tva' then 'TVA_RETENUE_SUBIE'
                 when t.sens = 'facture_achat' then 'RETENUE_SOURCE_OPEREE'
                 else 'RETENUE_SOURCE_SUBIE' end,
            t.pack_version_id, null) c),
         case when t.base = 'tva_due' then
           (select c from app.comptes_du_role(
              t.tenant_id,
              case when (select bool_and(coalesce(x.tva_deductible, true)) from taux x)
                   then 'TVA_DEDUCTIBLE' else 'TVA_NON_RECUPERABLE_CHARGE' end,
              t.pack_version_id, null) c) end
    from taux t
$function$;

-- Le contrôle d'un règlement inscrit : le tiers du côté de la pièce, l'argent dans le sens du
-- règlement.
CREATE OR REPLACE FUNCTION app.un_reglement_est_ce_que_son_paiement_dit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_p          capture.paiements%rowtype;
  v_m          ref.payment_means%rowtype;
  -- Le côté de la pièce (le tiers, ses retenues) et le sens de l'argent : un avoir les oppose.
  v_cote       text;
  v_sens       text;
  v_exposant   integer;
  v_paye       numeric;
  v_q          jsonb;
  v_codes      integer;
  v_tresorerie text[];
  v_tiers      text[];
  v_attendues  text[];
  v_autres     text[];
  v_retenues   numeric;
  v_retenues_au_journal numeric;
  v_tva_due    numeric;
  v_declarees  boolean;
  v_change     record;
  v_cours      numeric := 1;
  v_decimales  integer;
  v_argent     numeric;
  v_dette      numeric;
  v_ecart      numeric := 0;
  v_ligne_tres uuid;
  v_ligne_tiers uuid;
begin
  -- Une proposition remplacée dans la même transaction n'a plus rien à dire.
  if new.nature <> 'reglement' or new.reverses_id is not null
     or not exists (select 1 from socle.ecritures e where e.id = new.id) then
    return null;
  end if;

  select * into v_p from capture.paiements where id = new.paiement_id;
  v_cote := app.cote_de_la_piece(new.piece_id);
  v_sens := app.sens_du_reglement(new.piece_id);
  select * into v_m from ref.payment_means m
   where m.pack_version_id = v_p.pack_version_id and m.code = v_p.moyen_code
     and m.valid_from <= v_p.paye_le and (m.valid_to is null or m.valid_to >= v_p.paye_le);
  select d.exposant into v_exposant from ref.devises d where d.code = v_p.devise;
  select d.exposant into v_decimales from ref.devises d where d.code = new.devise;

  if v_p.id is null or v_m.id is null or v_p.montant_mineur is null or v_exposant is null
     or v_sens is null or v_cote is null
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
  -- Passé depuis une ligne de relevé : le compte de cette banque.
  v_tresorerie := case
    when v_p.compte_bancaire_id is not null
      then array(select c.account_code from banque.comptes c where c.id = v_p.compte_bancaire_id)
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
                     from app.comptes_du_tiers_de_la_piece(new.piece_id, v_cote) t);
  if cardinality(v_tiers) = 0 then
    v_tiers := array(select distinct m.counterparty_account from ref.account_mappings m
                      where m.pack_version_id = v_p.pack_version_id and m.document_kind = v_cote);
  end if;

  -- Les retenues : celles que le paiement déclare, et rien d'autre.
  select a.payload -> 'qualification' into v_q
    from audit.event_log a
   where a.object_id = new.id and a.action = 'reglement.qualifie'
   order by a.at desc limit 1;
  v_codes := case when jsonb_typeof(v_q -> 'codes') = 'array'
                  then jsonb_array_length(v_q -> 'codes') else 0 end;
  select coalesce(sum(r.montant) filter (where r.compte_de_tva is null), 0),
         coalesce(sum(r.montant) filter (where r.compte_de_tva is not null), 0),
         count(*) = v_codes and coalesce(bool_and(r.compte is not null and r.montant > 0), true)
    into v_retenues, v_tva_due, v_declarees
    from app.retenues_declarees(new.id) r;
  if v_declarees is not true then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- Un règlement en devise : la dette à sa valeur au journal, l'argent et la retenue au cours du
  -- jour payé, l'écart au compte de perte ou de gain de change.
  if v_p.devise = new.devise then
    v_argent := v_paye;
    v_dette := v_paye + v_retenues;
    v_retenues_au_journal := v_retenues;
  else
    select c.compte_tiers, c.dette, c.tresorerie into v_change
      from app.reglement_converti(v_p.id, v_retenues) c;
    select c.taux_unitaire into v_cours from app.cours_du_reglement(v_p.id) c;
    if v_change.dette is null or v_change.dette <= 0 or v_change.tresorerie is null
       or v_cours is null then
      raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
    end if;
    v_tiers := array[v_change.compte_tiers];
    v_argent := v_change.tresorerie;
    v_dette := v_change.dette;
    select coalesce(sum(app.arrondi_au_pair(r.montant * v_cours, v_decimales)), 0)
      into v_retenues_au_journal
      from app.retenues_declarees(new.id) r where r.compte_de_tva is null;
    -- Positif : une perte (on a payé plus, ou encaissé moins, que la dette inscrite).
    v_ecart := (v_argent + v_retenues_au_journal - v_dette)
               * case when v_sens = 'facture_achat' then 1 else -1 end;
  end if;

  -- La trésorerie et le tiers : une ligne chacun.
  select min(l.id::text)::uuid into v_ligne_tres
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tresorerie)
     and ((v_sens = 'facture_achat' and l.credit = v_argent and l.debit = 0)
       or (v_sens = 'facture_vente' and l.debit = v_argent and l.credit = 0))
  having count(*) = 1;
  select min(l.id::text)::uuid into v_ligne_tiers
    from socle.ecriture_lignes l
   where l.ecriture_id = new.id and l.account_code = any (v_tiers)
     and ((v_sens = 'facture_achat' and l.debit = v_dette and l.credit = 0)
       or (v_sens = 'facture_vente' and l.credit = v_dette and l.debit = 0))
  having count(*) = 1;
  if v_ligne_tres is null or v_ligne_tiers is null then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- Les autres lignes : les retenues déclarées, la TVA due des deux côtés, l'écart de change.
  with retenues as (
    select r.compte, r.compte_de_tva,
           trim_scale(case when v_p.devise = new.devise then r.montant
                           else app.arrondi_au_pair(r.montant * v_cours, v_decimales) end)::text as montant
      from app.retenues_declarees(new.id) r
  ), attendues as (
    select r.compte || case when v_sens = 'facture_achat' then '|C|' else '|D|' end || r.montant as ligne
      from retenues r
    union all
    select r.compte_de_tva || case when v_sens = 'facture_achat' then '|D|' else '|C|' end
           || r.montant from retenues r where r.compte_de_tva is not null
    union all
    select coalesce((select c from app.comptes_du_role(
                       new.tenant_id, case when v_ecart > 0 then 'PERTE_CHANGE' else 'GAIN_CHANGE' end,
                       v_p.pack_version_id, null) c), '')
           || case when v_ecart > 0 then '|D|' else '|C|' end || trim_scale(abs(v_ecart))::text
     where v_ecart <> 0
  )
  select array(select a.ligne from attendues a order by 1) into v_attendues;
  v_autres := array(
    select l.account_code || case when l.debit > 0 then '|D|' else '|C|' end
           || trim_scale(greatest(l.debit, l.credit)::numeric)::text
      from socle.ecriture_lignes l
     where l.ecriture_id = new.id and l.id not in (v_ligne_tres, v_ligne_tiers)
     order by 1);
  if v_autres is distinct from v_attendues then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;

  -- L'assiette déclarée tient dans la part brute éteinte, TVA due comprise ; la part brute, dans la
  -- facture. Sans code, la base d'un règlement ne porte rien.
  if (v_codes > 0 or v_p.devise = new.devise) and exists (
       select 1
         from (values (nullif(v_q ->> 'baseReglee', '')::numeric),
                      (nullif(v_q ->> 'assietteIR', '')::numeric),
                      (nullif(v_q ->> 'tvaReglee', '')::numeric)) d(assiette)
        where d.assiette is not null
          and (d.assiette < 0 or d.assiette > v_paye + v_retenues + v_tva_due)) then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  if v_p.devise = new.devise and v_dette > coalesce(
       (select sum(t.montant) from app.comptes_du_tiers_de_la_piece(new.piece_id, v_cote) t
         where t.account_code = any (v_tiers)), v_dette) then
    raise exception 'refus.ecriture.reglement_hors_paiement' using errcode = 'check_violation';
  end if;
  return null;
end
$function$;

-- Un avoir se rattache à une facture de son côté, même quand son type ne le dit pas.
CREATE OR REPLACE FUNCTION public.avoir_rattacher(p_avoir uuid, p_facture uuid, p_origine text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_avoir   uuid := app.version_courante(p_avoir);
  v_facture uuid := app.version_courante(p_facture);
  v_dossier uuid;
  v_cabinet uuid;
  v_sens    text;
  v_id      uuid;
begin
  if p_origine is null or p_origine not in ('numero', 'cabinet') then
    raise exception 'refus.avoir.saisie' using errcode = '22023';
  end if;
  select p.tenant_id, app.cote_de_la_piece(p.id) into v_dossier, v_sens
    from capture.pieces p
   where p.id = v_avoir and app.piece_lisible(p.id);
  if v_dossier is null then
    raise exception 'refus.avoir.droits' using errcode = '42501';
  end if;
  v_cabinet := app.cabinet_du_parametrage(v_dossier);
  if v_cabinet is null
     or not app.peut_arreter_le_parametrage(v_cabinet, 'dossier', v_dossier) then
    raise exception 'refus.avoir.droits' using errcode = '42501';
  end if;
  -- La facture : une autre pièce du même dossier, du même sens.
  if v_facture is null or v_facture = v_avoir
     or not exists (select 1 from capture.pieces f
                     where f.id = v_facture and f.tenant_id = v_dossier
                       and app.cote_de_la_piece(f.id) is not distinct from v_sens
                       and not app.est_un_avoir(f.id)
                       and app.piece_lisible(f.id)) then
    raise exception 'refus.avoir.facture' using errcode = '22023';
  end if;
  insert into capture.avoirs_rattaches (tenant_id, piece_id, facture_piece_id, origine, cabinet_id)
  values (v_dossier, v_avoir, v_facture, p_origine, v_cabinet)
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  values (v_dossier, auth.uid(), 'avoir.rattache', 'capture', 'avoirs_rattaches', v_id,
          jsonb_build_object('avoir', v_avoir, 'facture', v_facture, 'origine', p_origine));
  return v_id;
end
$function$;

commit;
