-- La tour lit, contrôle, saisit et comble la fiscalité datée, à l'écran (décision du CEO, 1er décembre 2026).
--
-- Constat (relecture indépendante). `plateforme.fiscalite_publier`, `fiscalite_controler` et `fiscalite_combler`
-- (migration 20261231394200) existent et sont gardées par `app.is_platform()`, mais aucune entrée du contrat RPC ni
-- aucun code de production ne les appelait : la loi de finances du 1er janvier se saisissait en SQL à la main.
--
-- Ce que pose cette migration : QUATRE portes pour l'écran « Fiscalité » de la tour. Elles ENVELOPPENT les trois
-- fonctions existantes, qu'elles ne redéfinissent pas : la règle fiscale reste écrite une fois.
--   1. `plateforme.fiscalite_lire()`       le jour de la plateforme, la fiscalité en vigueur (lue par
--                                          `facturation.fiscalite_en_vigueur`, comme la facture la lira), l'historique
--                                          des lignes datées du pack, la prochaine échéance de la plateforme (lue par
--                                          `facturation.echeance_suivante`) et le journal des gestes ;
--   2. `plateforme.fiscalite_controle()`   `fiscalite_controler` en plages (un trou, un chevauchement), la couverture
--                                          de la prochaine échéance, et la trace du contrôle ;
--   3. `plateforme.fiscalite_saisir()`     `fiscalite_publier` + une RÉFÉRENCE LÉGALE et un MOTIF obligatoires, dits par
--                                          une clé nommée (`refus.fiscalite.reference_manquante`, `…motif_manquant`) ;
--   4. `plateforme.fiscalite_completer()`  `fiscalite_combler`, mêmes obligations.
--
-- Deux défauts relevés au passage, corrigés DANS les portes sans toucher aux fonctions partagées :
--   - les refus de `fiscalite_publier`/`fiscalite_combler` (`refus.fiscalite.retroactive`, `deja_datee`,
--     `pas_un_trou`) portent le SQLSTATE `MLM05`, que la couche de refus de l'API ne laisse pas passer jusqu'à
--     l'écran (il sortirait `refus.inattendu`) ; `refus.referentiel.ambigu` porte `P0003`, même sort. Les portes les
--     relèvent en `check_violation`, MÊME clé, MÊME détail ;
--   - la trace de `fiscalite_publier`/`fiscalite_combler` dit qui et d'après quelle source, jamais POURQUOI : les
--     portes ajoutent un événement `fiscalite.motivee` qui porte le motif (le journal est inaltérable).
--
-- Les lignes de l'historique se lisent par une VUE (`plateforme.fiscalite_lignes_v`), jamais montrée à un rôle de
-- l'application : seules les portes la lisent. Aucun taux, aucun montant, aucun code de taux n'est écrit ici : la
-- vue liste ce que le pack porte, la lecture dit ce qui est en vigueur.
--
-- Cette migration ne modifie AUCUNE facture, AUCUNE ligne fiscale, AUCUNE fonction partagée.

-- --- 1. L'historique : les lignes datées du pack, en lecture seule -------------------------------

create or replace view plateforme.fiscalite_lignes_v as
select p.jurisdiction,
       p.version                                       as pack,
       'tva'::text                                     as nature,
       r.code,
       r.label,
       r.rate::text                                    as valeur,
       r.valid_from                                    as valide_du,
       r.valid_to                                      as valide_au,
       nullif(btrim(coalesce(r.legal_reference, '')), '') as reference
  from ref.tva_rates r
  join ref.jurisdiction_packs p on p.id = r.pack_version_id
union all
select p.jurisdiction,
       p.version,
       'parametre'::text,
       s.code,
       s.code,
       coalesce(s.value_num::text, s.value_text),
       s.valid_from,
       s.valid_to,
       nullif(btrim(coalesce(s.legal_reference, '')), '')
  from ref.socle_params s
  join ref.jurisdiction_packs p on p.id = s.pack_version_id
 where s.code like 'facture.%';

revoke all on plateforme.fiscalite_lignes_v from public, anon, authenticated;

-- --- 2. La trace : un seul endroit écrit le journal des portes de l'écran --------------------------
-- Le tenant du journal est celui de l'émetteur en vigueur au jour du geste, comme les portes du lot P2.

create or replace function plateforme.fiscalite_noter(p_jour date, p_action text, p_payload jsonb)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, pack_version_id, payload)
  select em.organisation_id, auth.uid(), p_action, 'ref', 'tva_rates',
         (select k.pack_id from facturation.pack_fiscal_en_vigueur(p_jour) k), p_payload
    from facturation.emetteurs em
   where em.valide_des <= p_jour
   order by em.valide_des desc limit 1
$$;
revoke all on function plateforme.fiscalite_noter(date, text, jsonb) from public, anon, authenticated;

-- --- 3. Lire : la fiscalité en vigueur, son historique, la prochaine échéance, le journal -----------

create or replace function plateforme.fiscalite_lire()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_jour    date;
  k         record;
  e         record;
  v_vigueur jsonb;
  v_cle     text;
  v_lignes  jsonb;
  v_journal jsonb;
  v_ech     date;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();
  select * into k from facturation.pack_fiscal_en_vigueur(v_jour);

  -- Ce qui est en vigueur aujourd'hui, lu comme la facture le lira ; un trou aujourd'hui se dit, il ne casse pas l'écran.
  begin
    select * into e from facturation.fiscalite_en_vigueur(v_jour);
    v_vigueur := jsonb_build_object('taux', e.taux::text, 'timbre', e.timbre::text,
                                    'devise', e.devise, 'code_tva', e.code_tva, 'refus', null);
  exception when no_data_found or too_many_rows then
    get stacked diagnostics v_cle = message_text;
    v_vigueur := jsonb_build_object('refus', v_cle);
  end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'nature', l.nature, 'code', l.code, 'label', l.label, 'valeur', l.valeur,
           'valide_du', l.valide_du, 'valide_au', l.valide_au, 'reference', l.reference,
           'sans_source', l.reference is null, 'pack', l.pack)
         order by l.nature, l.code, l.valide_du), '[]'::jsonb)
    into v_lignes
    from plateforme.fiscalite_lignes_v l
   where l.jurisdiction = k.jurisdiction;

  -- La prochaine échéance : la plus proche des licences actives, telle que le moteur la dit.
  select min(facturation.echeance_suivante(li.id, v_jour)) into v_ech
    from facturation.licences li
   where li.statut = 'active';

  select coalesce(jsonb_agg(jsonb_build_object(
           'le', j.at, 'par', coalesce(nullif(btrim(coalesce(pr.display_name, '')), ''), j.actor::text),
           'geste', coalesce(j.payload ->> 'geste', 'controlee'), 'payload', j.payload,
           'motif', j.payload ->> 'motif', 'source', j.payload ->> 'source')
         order by j.at desc, j.id), '[]'::jsonb)
    into v_journal
    from (select ev.* from audit.event_log ev
           where ev.action in ('fiscalite.motivee', 'fiscalite.controlee')
           order by ev.at desc, ev.id desc limit 30) j
    left join identity.profiles pr on pr.user_id = j.actor;

  return jsonb_build_object(
    'jour', v_jour, 'juridiction', k.jurisdiction, 'pack', k.pack_version,
    'en_vigueur', v_vigueur, 'lignes', v_lignes,
    'prochaine_echeance', v_ech, 'journal', v_journal);
end
$$;
revoke all on function plateforme.fiscalite_lire() from public, anon;
grant execute on function plateforme.fiscalite_lire() to authenticated;

-- --- 4. Contrôler : des plages nommées, la couverture de la prochaine échéance -----------------------
-- `fiscalite_controler` dit un jour après l'autre ce qui manque (trou : `refus.referentiel.manquant`) ou se
-- chevauche (`refus.referentiel.ambigu`). Les jours consécutifs de même cause forment une plage : l'écran dit
-- « du 5 au 8 », pas quatre lignes.

create or replace function plateforme.fiscalite_controle(p_du date, p_au date)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_jour    date;
  v_plages  jsonb;
  v_ech     date;
  v_ok      boolean;
  v_refus   text;
  v_detail  text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_jour := facturation.jour_de_la_plateforme();

  select coalesce(jsonb_agg(jsonb_build_object(
           'du', y.du, 'au', y.au, 'jours', y.jours, 'refus', y.refus, 'detail', y.detail)
         order by y.du), '[]'::jsonb)
    into v_plages
    from (select min(x.jour) as du, max(x.jour) as au, count(*)::int as jours, x.refus,
                 (array_agg(x.probleme order by x.jour))[1] as detail
            from (select c.jour, c.refus, c.probleme,
                         regexp_replace(c.probleme, '[0-9]{4}-[0-9]{2}-[0-9]{2}', '', 'g') as cause,
                         c.jour - (row_number() over (
                           partition by c.refus, regexp_replace(c.probleme, '[0-9]{4}-[0-9]{2}-[0-9]{2}', '', 'g')
                           order by c.jour))::int as serie
                    from plateforme.fiscalite_controler(p_du, p_au) c) x
           group by x.refus, x.cause, x.serie) y;

  -- La couverture de la prochaine échéance de la plateforme : se lit comme la facture la lira.
  select min(facturation.echeance_suivante(li.id, v_jour)) into v_ech
    from facturation.licences li
   where li.statut = 'active';
  if v_ech is not null then
    begin
      perform 1 from facturation.fiscalite_en_vigueur(v_ech);
      v_ok := true;
    exception when no_data_found or too_many_rows then
      get stacked diagnostics v_refus = message_text, v_detail = pg_exception_detail;
      v_ok := false;
    end;
  end if;

  perform plateforme.fiscalite_noter(v_jour, 'fiscalite.controlee', jsonb_build_object(
    'du', p_du, 'au', p_au, 'plages', jsonb_array_length(v_plages),
    'echeance_couverte', v_ok));

  return jsonb_build_object(
    'du', p_du, 'au', p_au, 'plages', v_plages,
    'echeance', case when v_ech is null then null
                     else jsonb_build_object('jour', v_ech, 'ok', v_ok, 'refus', v_refus, 'detail', v_detail) end);
end
$$;
revoke all on function plateforme.fiscalite_controle(date, date) from public, anon;
grant execute on function plateforme.fiscalite_controle(date, date) to authenticated;

-- --- 5. Saisir une loi de finances : référence légale et motif obligatoires --------------------------

create or replace function plateforme.fiscalite_saisir(
  p_a_partir_du date, p_taux numeric, p_timbre numeric, p_reference text, p_motif text,
  p_code text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref    text := nullif(btrim(coalesce(p_reference, '')), '');
  v_motif  text := nullif(btrim(coalesce(p_motif, '')), '');
  v_r      jsonb;
  v_cle    text;
  v_det    text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_ref is null then
    raise exception 'refus.fiscalite.reference_manquante' using errcode = '22023';
  end if;
  if v_motif is null then
    raise exception 'refus.fiscalite.motif_manquant' using errcode = '22023';
  end if;
  begin
    v_r := plateforme.fiscalite_publier(p_a_partir_du, p_taux, p_timbre, v_ref, p_code);
  exception when sqlstate 'MLM05' or sqlstate 'P0003' then
    get stacked diagnostics v_cle = message_text, v_det = pg_exception_detail;
    raise exception '%', v_cle using errcode = 'check_violation', detail = v_det;
  end;
  perform plateforme.fiscalite_noter(p_a_partir_du, 'fiscalite.motivee',
    v_r || jsonb_build_object('geste', 'publiee', 'source', v_ref, 'motif', v_motif));
  return v_r || jsonb_build_object('motif', v_motif);
end
$$;
revoke all on function plateforme.fiscalite_saisir(date, numeric, numeric, text, text, text) from public, anon;
grant execute on function plateforme.fiscalite_saisir(date, numeric, numeric, text, text, text) to authenticated;

-- --- 6. Combler un trou passé : mêmes obligations ------------------------------------------------------

create or replace function plateforme.fiscalite_completer(
  p_du date, p_au date, p_taux numeric, p_timbre numeric, p_code text, p_reference text, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ref    text := nullif(btrim(coalesce(p_reference, '')), '');
  v_motif  text := nullif(btrim(coalesce(p_motif, '')), '');
  v_r      jsonb;
  v_cle    text;
  v_det    text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_ref is null then
    raise exception 'refus.fiscalite.reference_manquante' using errcode = '22023';
  end if;
  if v_motif is null then
    raise exception 'refus.fiscalite.motif_manquant' using errcode = '22023';
  end if;
  begin
    v_r := plateforme.fiscalite_combler(p_du, p_au, p_taux, p_timbre, p_code, v_ref);
  exception when sqlstate 'MLM05' or sqlstate 'P0003' then
    get stacked diagnostics v_cle = message_text, v_det = pg_exception_detail;
    raise exception '%', v_cle using errcode = 'check_violation', detail = v_det;
  end;
  perform plateforme.fiscalite_noter(p_du, 'fiscalite.motivee',
    v_r || jsonb_build_object('geste', 'comblee', 'source', v_ref, 'motif', v_motif));
  return v_r || jsonb_build_object('motif', v_motif);
end
$$;
revoke all on function plateforme.fiscalite_completer(date, date, numeric, numeric, text, text, text) from public, anon;
grant execute on function plateforme.fiscalite_completer(date, date, numeric, numeric, text, text, text) to authenticated;
