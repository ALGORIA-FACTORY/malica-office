-- La TVA retenue à un fournisseur non établi se déduit comme celle qu'on paie.
--
-- Code de la TVA, art. 19, § 1 : le client assujetti déduit la taxe qu'il retient ; art. 9-II : celui
-- qui ne l'est qu'en partie déduit à hauteur de son prorata, et celui qui ne l'est pas ne déduit
-- rien. La base attendait la taxe entière au compte de TVA déductible, quel que soit le régime du
-- dossier. Elle suit maintenant la fiche fiscale en vigueur, comme la proposition du règlement ; la
-- part non déduite va au compte de charge du rôle TVA_NON_RECUPERABLE_CHARGE.
--
-- Une restitution demandée après un avoir dit donc ce qui sort de la TVA déductible, qui n'est plus
-- toujours tout ce qui est rendu.
--
-- Aucune donnée touchée : les écritures inscrites restent telles quelles.

begin;

drop function app.retenues_declarees(uuid);
create function app.retenues_declarees(p_ecriture uuid)
 RETURNS TABLE(code text, montant numeric, compte text, compte_de_tva text, compte_au_cout text, part_deduite numeric)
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
  ),
  -- La part de la TVA due que la société déduit : rien quand le référentiel ou son régime
  -- l'exclut, celle de son prorata quand elle n'est assujettie qu'en partie.
  deduction as (
    select e.tenant_id, e.pack_version_id,
           case when not coalesce((select bool_and(coalesce(x.tva_deductible, true)) from taux x), true)
                  or f.regime_tva = 'non_assujetti' then 0
                else coalesce(f.prorata_tva / 100, 1) end as part
      from ecriture e
      left join lateral (
        select y.regime_tva, y.prorata_tva from identity.fiches_fiscales y
         where y.tenant_id = e.tenant_id and y.valid_to is null
         order by y.valid_from desc limit 1) f on true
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
              case when d.part > 0 then 'TVA_DEDUCTIBLE' else 'TVA_NON_RECUPERABLE_CHARGE' end,
              t.pack_version_id, null) c) end,
         case when t.base = 'tva_due' and d.part > 0 and d.part < 1 then
           (select c from app.comptes_du_role(
              t.tenant_id, 'TVA_NON_RECUPERABLE_CHARGE', t.pack_version_id, null) c) end,
         case when t.base = 'tva_due' then d.part end
    from taux t cross join deduction d
$function$;

revoke all on function app.retenues_declarees(uuid) from public, anon, authenticated;

create or replace function app.un_reglement_est_ce_que_son_paiement_dit()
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
    select r.compte, r.compte_de_tva, r.compte_au_cout, r.part_deduite,
           trim_scale(case when v_p.devise = new.devise then r.montant
                           else app.arrondi_au_pair(r.montant * v_cours, v_decimales) end) as montant
      from app.retenues_declarees(new.id) r
  ), partagees as (
    -- La TVA due, partagée entre la déduction et le coût d'une société assujettie en partie.
    select r.*, case when r.compte_au_cout is null then r.montant
                     else app.arrondi_au_pair(r.montant * r.part_deduite, v_decimales) end as deduite
      from retenues r where r.compte_de_tva is not null
  ), attendues as (
    select r.compte || case when v_sens = 'facture_achat' then '|C|' else '|D|' end || r.montant::text as ligne
      from retenues r
    union all
    select x.compte || case when v_sens = 'facture_achat' then '|D|' else '|C|' end
           || trim_scale(x.montant)::text
      from partagees r
     cross join lateral (values (r.compte_de_tva, r.deduite),
                                (r.compte_au_cout, r.montant - r.deduite)) x(compte, montant)
     where x.montant <> 0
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

drop function app.tva_retenue_a_restituer(uuid, uuid);
create function app.tva_retenue_a_restituer(p_avoir uuid, p_facture uuid)
 RETURNS TABLE(paye_le date, montant numeric, devise text, a_retirer numeric, deposee_le date, limite date, annees integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with avoir as (
    select a.facture_id, a.part_rendue, v.tenant_id,
           coalesce((select sum(x.part_rendue)
                       from app.avoirs_deduits(a.facture_id) d
                      cross join lateral app.avoir_en_devise(d.avoir_id, a.facture_id) x
                      where d.avoir_id <> v.id
                        and app.ecriture_prise_en_charge_lue(d.avoir_id) is not null), 0) as deja
      from capture.pieces v
     cross join lateral app.avoir_en_devise(v.id, p_facture) a
     where v.id = app.version_courante(p_avoir) and app.piece_lisible(v.id)
  ),
  reglements as (
    select e.date_ecriture, d.exposant, a.tenant_id, a.deja, a.deja + a.part_rendue as fin,
           q.base, coalesce(q.deduite, 0) as deduite, q.credit,
           sum(q.base) over (order by e.date_ecriture desc, e.created_at desc, e.id) as jusqu_ici
      from avoir a
      join capture.paiements p on p.piece_id in (select app.versions_de_la_piece(a.facture_id))
      join socle.ecritures e on e.paiement_id = p.id and e.nature = 'reglement'
       and app.ecriture_vivante(e.id)
      join ref.devises d on d.code = e.devise
     cross join lateral (
       select (x.payload #>> '{qualification,baseReglee}')::numeric as brut, x.payload
         from audit.event_log x
        where x.object_table = 'ecritures' and x.object_id = e.id
          and x.action = 'reglement.qualifie'
        order by x.at desc limit 1) j
     -- Le montant inscrit fait foi : la ligne que la qualification désigne. Le compte ne suffit
     -- pas, il porte aussi les autres retenues.
     cross join lateral (
       select j.brut as base, sum(y.credit)::numeric as credit,
              -- L'assujetti partiel n'en a déduit que sa part : le reste est au coût.
              sum(y.credit - coalesce((r.v #>> '{tvaDue,auCout}')::numeric, 0))
                filter (where (r.v #>> '{tvaDue,deductible}')::boolean)::numeric as deduite
         from jsonb_path_query(j.payload, '$.retenue.retenues[*]') r (v)
         join socle.ecriture_lignes y
           on y.ecriture_id = e.id and y.libelle = r.v ->> 'libelle'
          and y.credit = coalesce(r.v ->> 'auJournal', r.v ->> 'montant')::numeric
        where r.v ? 'tvaDue') q
     where q.base > 0 and q.credit > 0
  ),
  repris as (
    select r.*, least(r.jusqu_ici, r.fin) - greatest(r.jusqu_ici - r.base, r.deja) as part
      from reglements r
  )
  select r.date_ecriture, app.arrondi_au_pair(r.credit * r.part / r.base, r.exposant),
         o.currency,
         app.arrondi_au_pair(r.deduite * r.part / r.base, r.exposant), t.deposee_le,
         (t.deposee_le + make_interval(years => f.valeur_num::integer))::date, f.valeur_num::integer
    from repris r
    left join lateral (
      select min(x.deposee_le) as deposee_le
        from schedule.declarations_tva x
        join schedule.echeances c on c.id = x.echeance_id
       where x.tenant_id = r.tenant_id and x.tva_retenue > 0
         and c.period = to_char(r.date_ecriture, 'YYYY-MM')) t on true
    join identity.organizations o on o.id = r.tenant_id
    left join ref.fiscal_parameters f
      on f.jurisdiction = o.jurisdiction and f.code = 'RESTITUTION_IMPOT_INDU'
     and f.valid_from <= public.jour_du_dossier(r.tenant_id)
     and (f.valid_to is null or f.valid_to > public.jour_du_dossier(r.tenant_id))
   where r.part > 0
   order by r.date_ecriture
$function$;

revoke all on function app.tva_retenue_a_restituer(uuid, uuid) from public, anon;
grant execute on function app.tva_retenue_a_restituer(uuid, uuid) to authenticated;

commit;
