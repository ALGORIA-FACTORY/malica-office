-- La TFP et le FOPROLOS se déclarent au 20 en télédéclaration (27 décembre 2026).
--
-- Constat : une personne morale qui déclare en ligne avait sa TVA, ses retenues, sa TCL et son
-- timbre au 20, mais sa TFP et son FOPROLOS au 28. C'est pourtant un seul formulaire.
--
-- Texte : article 69 de la loi de finances pour 2024 (loi n° 2023-13 du 11 décembre 2023),
-- paragraphe 7 (TFP, loi 88-145, art. 30) et paragraphe 8 (FOPROLOS, loi 77-54, art. 3).
-- Pratique : communiqué du ministère des Finances du 8 janvier 2024, qui nomme les deux taxes
-- (jibaya.tn, « Avancement de l'échéance de dépôt de la déclaration mensuelle… »).
--
-- Ce que ce fichier pose :
--   1. `TFP_PM_EDI` et `FOPROLOS_PM_EDI` (20) ; `TFP_PM` et `FOPROLOS_PM` (28) deviennent le dépôt
--      papier. Ce qu'une comptabilité avait écarté le reste.
--   2. Le nom court des impôts de la déclaration mensuelle, pour la fenêtre de dépôt.
--   3. `public.echeances_deriver` : une échéance que la fiche ne retient plus sort du calendrier,
--      et un impôt déjà déclaré ne se redemande pas sous l'autre code.

begin;

-- --- 1. Les obligations ---------------------------------------------------------------------------

update ref.fiscal_obligations set mode_depot = 'papier'
 where jurisdiction = 'TN' and code in ('TFP_PM', 'FOPROLOS_PM');

insert into ref.fiscal_obligations
  (jurisdiction, code, libelle, periodicite, echeance_jour, echeance_regle, forme_juridique,
   mode_depot, regime, texte_source, article, valid_from, document_type, grille_code)
select o.jurisdiction, o.code || '_EDI', o.libelle, o.periodicite, 20,
       n.regle, o.forme_juridique, 'electronique', o.regime, n.texte, o.article, date '2026-01-01',
       o.document_type, o.grille_code
  from ref.fiscal_obligations o
  join (values
    ('TFP_PM', '20 premiers jours du mois suivant celui du paiement des salaires',
     'Loi n. 88-145 du 31/12/1988 (tiret ajoute par art. 69 LF 2024)'),
    ('FOPROLOS_PM', '20 premiers jours du mois suivant celui du paiement des salaires',
     'Loi n. 77-54 du 3 aout 1977 (tiret ajoute par art. 69 LF 2024)')
  ) n(code, regle, texte) on n.code = o.code
 where o.jurisdiction = 'TN';

insert into ref.labels (ns, key, locale, value)
select l.ns, l.key || '_EDI', l.locale, l.value
  from ref.labels l
 where l.ns = 'fiscal_obligation' and l.key in ('TFP_PM', 'FOPROLOS_PM')
on conflict (ns, key, locale) do nothing;

insert into collab.obligations_cabinet
  (tenant_id, obligation_code, exercice, secteur, active, rappel_jours, updated_by, updated_at)
select c.tenant_id, c.obligation_code || '_EDI', c.exercice, c.secteur, c.active, c.rappel_jours,
       c.updated_by, c.updated_at
  from collab.obligations_cabinet c
 where c.obligation_code in ('TFP_PM', 'FOPROLOS_PM')
on conflict do nothing;

-- --- 2. Les noms courts ----------------------------------------------------------------------------

insert into ref.labels (ns, key, locale, value)
select distinct 'fiscal_obligation_court', o.code, n.locale, n.valeur
  from ref.fiscal_obligations o
  join (values
    ('TVA', 'fr', 'TVA'), ('TVA', 'en', 'VAT'), ('TVA', 'ar', 'الأداء على القيمة المضافة'),
    ('RS', 'fr', 'Retenues'), ('RS', 'en', 'Withholding tax'), ('RS', 'ar', 'الخصم من المورد'),
    ('TCL', 'fr', 'TCL'), ('TCL', 'en', 'TCL'), ('TCL', 'ar', 'المعلوم على المؤسسات'),
    ('TIMBRE', 'fr', 'Timbre'), ('TIMBRE', 'en', 'Stamp duty'), ('TIMBRE', 'ar', 'الطابع الجبائي'),
    ('TFP', 'fr', 'TFP'), ('TFP', 'en', 'TFP'), ('TFP', 'ar', 'التكوين المهني'),
    ('FOPROLOS', 'fr', 'FOPROLOS'), ('FOPROLOS', 'en', 'FOPROLOS'), ('FOPROLOS', 'ar', 'الفوبرولوس')
  ) n(famille, locale, valeur) on n.famille = split_part(o.code, '_', 1)
 where o.document_type is not null
on conflict (ns, key, locale) do nothing;

-- --- 3. Le calendrier ------------------------------------------------------------------------------

create or replace function app.echeance_a_un_depot(p_echeance uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from collab.documents_deposes d where d.echeance_id = p_echeance)
      or exists (select 1 from collab.depots_autres_echeances a where a.echeance_id = p_echeance)
$$;
revoke all on function app.echeance_a_un_depot(uuid) from public, anon;

CREATE OR REPLACE FUNCTION public.echeances_deriver(p_tenant uuid, p_jusqua date DEFAULT ((plateforme.jour_de_la_plateforme() + '4 mons'::interval))::date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $$
declare
  v_juridiction text;
  v_fiche       record;
  v_pack        uuid;
  v_cabinet     uuid;
  v_depuis      date := date_trunc('month', plateforme.jour_de_la_plateforme())::date;
  v_n           int  := 0;
  v_ob          record;
  v_mois        date;
  v_periode     text;
  v_legale      date;
  v_echeance    date;
  v_origine     text;
  v_motif       text;
  v_source      text;
  v_rep         record;
  v_codes       text[] := '{}';
begin
  if not (p_tenant in (select app.member_orgs())
          or p_tenant in (select app.engaged_orgs())
          or app.is_platform()) then
    raise exception 'refus.introuvable.dossier' using errcode = '42501';
  end if;

  select jurisdiction into v_juridiction from identity.organizations where id = p_tenant;

  select forme_juridique, mode_depot, regime_imposition, secteur, regime_tva
    into v_fiche
    from identity.fiches_fiscales
   where tenant_id = p_tenant and valid_to is null
   order by valid_from desc
   limit 1;
  if not found then
    return jsonb_build_object('generees', 0, 'raison', 'fiche.absente');
  end if;
  if v_fiche.forme_juridique is null or v_fiche.mode_depot is null then
    return jsonb_build_object('generees', 0, 'raison', 'fiche.incomplete');
  end if;

  select id into v_pack
    from ref.jurisdiction_packs
   where jurisdiction = v_juridiction
     and effective_from <= plateforme.jour_de_la_plateforme()
     and (effective_to is null or effective_to > plateforme.jour_de_la_plateforme())
   order by effective_from desc
   limit 1;
  if v_pack is null then
    return jsonb_build_object('generees', 0, 'raison', 'pack.absent');
  end if;

  -- Le cabinet qui tient ce dossier, s'il y en a un.
  select cabinet_org_id into v_cabinet
    from identity.engagements
   where pme_org_id = p_tenant and status = 'actif'
     and starts_on <= plateforme.jour_de_la_plateforme() and (ends_on is null or ends_on >= plateforme.jour_de_la_plateforme())
   order by starts_on desc
   limit 1;

  for v_ob in
    with applicables as (
      select o.code, o.libelle, o.periodicite, o.echeance_jour, null::integer as echeance_mois,
             split_part(o.code, '_', 1) as famille,
             (case when o.forme_juridique is not null then 2 else 0 end
              + case when o.mode_depot is not null then 1 else 0 end
              + case when o.regime is not null then 4 else 0 end) as precision
        from ref.fiscal_obligations o
       where o.jurisdiction = v_juridiction
         and o.periodicite in ('mensuelle', 'trimestrielle')
         and o.echeance_jour is not null
         and o.valid_from <= p_jusqua
         and (o.valid_to is null or o.valid_to > v_depuis)
         and (o.forme_juridique is null or o.forme_juridique = v_fiche.forme_juridique)
         and (o.mode_depot is null or o.mode_depot = v_fiche.mode_depot)
         and (o.regime is null or o.regime = v_fiche.regime_imposition)
         -- Une obligation de TVA ne vise pas un dossier non assujetti (ANO-LIVE-007).
         and (not o.exige_assujettissement_tva or coalesce(v_fiche.regime_tva, '') <> 'non_assujetti')
    ),
    retenues as (
      select a.code, a.libelle, a.periodicite, a.echeance_jour, a.echeance_mois
        from applicables a
       where a.precision = (select max(b.precision) from applicables b where b.famille = a.famille)
      union all
      select 'CAB:' || p.id::text, p.libelle, p.periodicite, p.echeance_jour, p.echeance_mois
        from collab.obligations_propres p
       where v_cabinet is not null and p.tenant_id = v_cabinet and p.active
         and (p.secteur = '*' or p.secteur = v_fiche.secteur)
    )
    select * from retenues
  loop
    v_codes := v_codes || v_ob.code;
    v_mois := v_depuis;
    while v_mois <= p_jusqua loop
      v_legale := null;
      if v_ob.periodicite = 'mensuelle' then
        v_periode := to_char(v_mois - interval '1 month', 'YYYY-MM');
        v_legale  := v_mois + (v_ob.echeance_jour - 1);
      elsif v_ob.periodicite = 'trimestrielle' and extract(month from v_mois)::int % 3 = 1 then
        v_periode := to_char(v_mois - interval '1 month', 'YYYY')
                     || '-T' || extract(quarter from v_mois - interval '1 month')::text;
        v_legale  := v_mois + (v_ob.echeance_jour - 1);
      elsif v_ob.periodicite = 'annuelle' and extract(month from v_mois)::int = v_ob.echeance_mois then
        v_periode := to_char(v_mois, 'YYYY');
        v_legale  := v_mois + (v_ob.echeance_jour - 1);
      end if;

      -- La fenêtre se juge sur la date LÉGALE : un report qui pousse
      -- l'échéance au-delà de l'horizon doit quand même mettre la ligne à jour.
      if v_legale is not null and v_legale between v_depuis and p_jusqua
         -- Le cabinet a-t-il écarté cette obligation pour cet exercice et ce secteur ?
         and not exists (
           select 1 from collab.obligations_cabinet r
            where r.tenant_id = v_cabinet and r.obligation_code = v_ob.code
              and r.exercice = extract(year from v_legale)::int
              and (r.secteur = '*' or r.secteur = v_fiche.secteur)
              and r.active = false)
         -- Le même impôt déjà fait pour cette période sous l'autre forme ou l'autre mode de dépôt
         -- (la fiche a changé depuis) : il ne se redemande pas.
         and not exists (
           select 1 from schedule.echeances f
             join ref.fiscal_obligations o on o.jurisdiction = v_juridiction and o.code = f.kind
            where f.tenant_id = p_tenant and f.period = v_periode and f.status = 'fait'
              and split_part(f.kind, '_', 1) = split_part(v_ob.code, '_', 1)
              and (o.mode_depot <> v_fiche.mode_depot
                   or o.forme_juridique <> v_fiche.forme_juridique))
      then
        -- La date retenue : report du cabinet, sinon d'ALGORIA, sinon le
        -- premier jour ouvrable à partir de la date légale.
        v_echeance := null;
        v_motif := null;
        v_source := null;
        select r.nouvelle_date, r.motif, r.source into v_rep
          from collab.reports_echeance_cabinet r
         where v_cabinet is not null and r.tenant_id = v_cabinet
           and r.obligation_code = v_ob.code and r.periode = v_periode and r.retire_le is null;
        if found then
          v_echeance := v_rep.nouvelle_date;
          v_origine  := 'report_cabinet';
          v_motif    := v_rep.motif;
          v_source   := v_rep.source;
        else
          select r.nouvelle_date, r.motif, r.source into v_rep
            from ref.reports_echeance r
           where r.jurisdiction = v_juridiction
             and r.obligation_code = v_ob.code and r.periode = v_periode and r.retire_le is null;
          if found then
            v_echeance := v_rep.nouvelle_date;
            v_origine  := 'report_algoria';
            v_motif    := v_rep.motif;
            v_source   := v_rep.source;
          else
            v_echeance := app.jour_ouvrable(v_juridiction, v_legale);
            v_origine  := case when v_echeance = v_legale then 'loi' else 'jour_ouvrable' end;
          end if;
        end if;

        insert into schedule.echeances
          (tenant_id, kind, label, period, due_date, pack_version_id,
           date_legale, date_origine, report_motif, report_source)
        values (p_tenant, v_ob.code, v_ob.libelle, v_periode, v_echeance, v_pack,
                v_legale, v_origine, v_motif, v_source)
        on conflict (tenant_id, kind, period) do update
          set due_date        = excluded.due_date,
              label           = excluded.label,
              pack_version_id = excluded.pack_version_id,
              date_legale     = excluded.date_legale,
              date_origine    = excluded.date_origine,
              report_motif    = excluded.report_motif,
              report_source   = excluded.report_source
          where schedule.echeances.status <> 'fait';
        v_n := v_n + 1;
      end if;
      v_mois := (v_mois + interval '1 month')::date;
    end loop;
  end loop;

  -- Ce que la fiche ne retient plus (le dépôt passe du papier à l'électronique) sort du
  -- calendrier, sauf ce qui est fait ou porte un dépôt.
  delete from schedule.echeances s
   where s.tenant_id = p_tenant and s.status <> 'fait' and s.kind <> all (v_codes)
     and coalesce(s.date_legale, s.due_date) >= v_depuis
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = v_juridiction and o.code = s.kind
                    and o.periodicite in ('mensuelle', 'trimestrielle'))
     and not app.echeance_a_un_depot(s.id);

  -- Une obligation de TVA d'un dossier devenu (ou déclaré) non assujetti sort
  -- du calendrier, sauf ce qui est fait (ANO-LIVE-007).
  if coalesce(v_fiche.regime_tva, '') = 'non_assujetti' then
    delete from schedule.echeances s
     where s.tenant_id = p_tenant and s.status <> 'fait'
       and exists (select 1 from ref.fiscal_obligations o
                    where o.jurisdiction = v_juridiction and o.code = s.kind
                      and o.exige_assujettissement_tva)
       and not app.echeance_a_un_depot(s.id);
  end if;

  -- Ce que le cabinet a écarté depuis sort du calendrier, sauf ce qui est fait.
  delete from schedule.echeances s
   where s.tenant_id = p_tenant and s.status <> 'fait'
     and coalesce(s.date_legale, s.due_date) >= v_depuis
     and exists (
       select 1 from collab.obligations_cabinet r
        where r.tenant_id = v_cabinet and r.obligation_code = s.kind
          and r.exercice = extract(year from coalesce(s.date_legale, s.due_date))::int
          and (r.secteur = '*' or r.secteur = v_fiche.secteur)
          and r.active = false)
     and not app.echeance_a_un_depot(s.id);

  update schedule.echeances set status = 'en_retard'
   where tenant_id = p_tenant and status = 'a_venir' and due_date < plateforme.jour_de_la_plateforme();
  update schedule.echeances set status = 'a_venir'
   where tenant_id = p_tenant and status = 'en_retard' and due_date >= plateforme.jour_de_la_plateforme();

  return jsonb_build_object('generees', v_n, 'raison', null);
end
$$;

commit;
