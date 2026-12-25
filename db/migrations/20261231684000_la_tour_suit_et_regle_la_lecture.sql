-- La tour suit la lecture et règle ce que la base portait sans porte (lot 3 du plan « 100 % câblé »).
--
-- Décision du dirigeant du 25 décembre 2026 : ces écrans vivent UNIQUEMENT dans la tour. Jusqu'ici, les
-- seuils de promotion, le plafond propre d'une organisation et la fermeture d'un établissement n'acceptaient
-- que l'organisation elle-même ; l'opérateur les lisait, au mieux. Aucune table nouvelle, aucune valeur
-- semée : des fonctions sur ce que la base porte déjà.
--
--   plateforme.piece_parcours(reference, motif)       le chemin d'une pièce, sans aucun montant, journalisé
--   plateforme.seuils_lire / seuil_regler             plus exigeant que le général, jamais moins
--   plateforme.depense_ia_du_mois                     par modèle, sur le mois civil
--   plateforme.plafonds_propres_lire / plafond_propre_regler / plafond_propre_retirer
--   plateforme.assistant_qualite                      des comptes : ni question, ni réponse
--   plateforme.requisitions_lire / requisition_deposer / requisition_signer
--   plateforme.etablissements_lire / etablissement_fermer (remplace public.etablissement_archiver, sans écran)
--
-- Toutes refusent à qui n'est pas opérateur (42501). Gardé par
-- apps/api/src/la-tour-suit-et-regle-la-lecture.test.ts.

begin;

-- ------------------------------------------------------------------------------------------ journal
create function app.journaliser_la_tour(p_acte text, p_detail jsonb)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_operateur text;
begin
  select u.email::text into v_operateur from auth.users u where u.id = auth.uid();
  insert into audit.journal_plateforme (acte, utilisateur_poste, detail)
  values (p_acte, coalesce(v_operateur, auth.uid()::text, 'inconnu'),
          p_detail || jsonb_build_object('operateur', auth.uid()));
end
$$;
revoke all on function app.journaliser_la_tour(text, jsonb) from public, anon, authenticated;
comment on function app.journaliser_la_tour(text, jsonb) is
  'Inscrit un geste de la tour au journal de la plateforme. Appelée par les portes de la tour, jamais par un compte.';

-- ------------------------------------------------------------------------------ le parcours d'une pièce
create function plateforme.piece_parcours(p_reference text, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_ref    text := lower(btrim(coalesce(p_reference, '')));
  v_nombre integer;
  v_piece  record;
  v_etapes jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  -- L'identifiant entier, ou son début (huit caractères au moins).
  if v_ref !~ '^[0-9a-f][0-9a-f-]{7,35}$' then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  -- L'espace privé d'une personne ne se consulte pas, même par son parcours.
  select count(*) into v_nombre
    from (select 1 from capture.pieces p
           where p.id >= rpad(v_ref, 36, substr('00000000-0000-0000-0000-000000000000', length(v_ref) + 1))::uuid
             and p.id <= rpad(v_ref, 36, substr('ffffffff-ffff-ffff-ffff-ffffffffffff', length(v_ref) + 1))::uuid
             and p.vis <> 'personnel'::app.vis_t
           limit 2) x;
  if v_nombre = 0 then
    raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
  end if;
  if v_nombre > 1 then
    raise exception 'refus.piece.reference_ambigue' using errcode = '22023';
  end if;
  select p.id, p.tenant_id, p.created_at, p.status, coalesce(p.document_kind, p.type_declare) as type,
         p.page_count, o.name as societe
    into v_piece
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
   where p.id >= rpad(v_ref, 36, substr('00000000-0000-0000-0000-000000000000', length(v_ref) + 1))::uuid
     and p.id <= rpad(v_ref, 36, substr('ffffffff-ffff-ffff-ffff-ffffffffffff', length(v_ref) + 1))::uuid
     and p.vis <> 'personnel'::app.vis_t;

  perform app.journaliser_la_tour('piece.parcours_consulte',
    jsonb_build_object('organisation', v_piece.tenant_id, 'piece', v_piece.id, 'motif', btrim(p_motif)));

  -- Le détail se réduit aux codes : une valeur qui porte un chiffre (montant, date, identifiant) ne sort pas.
  select coalesce(jsonb_agg(jsonb_build_object(
           'le', d.debut, 'etape', d.etape, 'issue', d.issue, 'duree_ms', d.duree_ms,
           'repetitions', d.repetitions, 'code', d.code) order by d.debut, d.evenement_id), '[]'::jsonb)
    into v_etapes
    from (select c.debut, c.evenement_id, c.etape, c.issue, c.duree_ms, c.repetitions,
                 (select c.detail ->> k.cle
                    from unnest(array['code_refus', 'incoherence', 'raison', 'motif', 'etat', 'statut'])
                         with ordinality k(cle, rang)
                   where c.detail ->> k.cle ~ '^[a-z][a-z_.]{1,79}$'
                   order by k.rang limit 1) as code
            from observabilite.diagnostic_piece(v_piece.id) c
           where c.piece_id = v_piece.id or c.piece_id is null) d;

  return jsonb_build_object(
    'piece', jsonb_build_object('id', v_piece.id, 'societe', v_piece.societe, 'type', v_piece.type,
                                'deposee_le', v_piece.created_at, 'etat', v_piece.status,
                                'pages', v_piece.page_count),
    'etapes', v_etapes);
end
$$;
revoke all on function plateforme.piece_parcours(text, text) from public, anon;
grant execute on function plateforme.piece_parcours(text, text) to authenticated;
comment on function plateforme.piece_parcours(text, text) is
  'Les étapes de lecture d''une pièce, pour l''opérateur : ni montant, ni image, ni pièce personnelle. Motif obligatoire, consultation journalisée.';

-- ------------------------------------------------------------------------------ les seuils de promotion
create function plateforme.seuils_lire(p_organisation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'code', s.code, 'mesure', s.mesure, 'sens', s.sens,
             'general', g.exigence,
             'propre', case when s.arrete_par_le_cabinet then s.exigence end,
             -- Un maximum à zéro ne peut pas devenir plus exigeant.
             'modifiable', not (s.sens = 'max' and g.exigence = 0),
             'motif', f.motif, 'arrete_le', f.arrete_le) order by s.sens desc, s.mesure), '[]'::jsonb)
      from fabrique.seuils_exiges(p_organisation) s
      join fabrique.seuils_exiges(null) g on g.code = s.code
      left join parametrage.fabrique_seuils f on f.tenant_id = p_organisation and f.code = s.code);
end
$$;
revoke all on function plateforme.seuils_lire(uuid) from public, anon;
grant execute on function plateforme.seuils_lire(uuid) to authenticated;
comment on function plateforme.seuils_lire(uuid) is
  'Ce qu''une recette de lecture doit atteindre avant de lire seule : le seuil général, et celui de l''organisation.';

create function plateforme.seuil_regler(p_organisation uuid, p_code text, p_valeur numeric, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_general record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  if not exists (select 1 from identity.organizations o where o.id = p_organisation) then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;
  select g.sens, g.exigence into v_general from fabrique.seuils_exiges(null) g where g.code = p_code;
  if not found then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  if p_valeur is not null and (p_valeur < 0 or (p_valeur > 1 and v_general.sens = 'min')
      or (v_general.sens = 'min' and p_valeur < v_general.exigence)
      or (v_general.sens = 'max' and p_valeur > v_general.exigence)) then
    raise exception 'refus.seuil.moins_exigeant' using errcode = '22023';
  end if;
  if p_valeur is null or p_valeur = v_general.exigence then
    -- Sans seuil propre, l'organisation suit le seuil général.
    delete from parametrage.fabrique_seuils where tenant_id = p_organisation and code = p_code;
  else
    insert into parametrage.fabrique_seuils (tenant_id, code, value_num, motif, arrete_par)
    values (p_organisation, p_code, p_valeur, btrim(p_motif), auth.uid())
    on conflict (tenant_id, code) do update
      set value_num = excluded.value_num, motif = excluded.motif,
          arrete_par = excluded.arrete_par, arrete_le = now();
  end if;
  perform app.journaliser_la_tour('seuil.regle',
    jsonb_build_object('organisation', p_organisation, 'code', p_code, 'valeur', p_valeur,
                       'motif', btrim(p_motif)));
  return plateforme.seuils_lire(p_organisation);
end
$$;
revoke all on function plateforme.seuil_regler(uuid, text, numeric, text) from public, anon;
grant execute on function plateforme.seuil_regler(uuid, text, numeric, text) to authenticated;
comment on function plateforme.seuil_regler(uuid, text, numeric, text) is
  'Pose (ou retire, sans valeur) le seuil propre d''une organisation : plus exigeant que le général, jamais moins. Motif obligatoire, journalisé.';

-- ------------------------------------------------------------------------------ la dépense et les plafonds
create function plateforme.depense_ia_du_mois()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    with modeles as (
      -- Un appel de l'assistant journalise jusqu'à trois lignes ; seule la première porte la latence.
      select r.model,
             count(*) filter (where r.latency_ms > 0 or r.status = 'error') as appels,
             count(*) filter (where r.status = 'error') as echecs,
             round(avg(r.latency_ms) filter (where r.latency_ms > 0))::integer as latence_ms,
             sum(r.cost) as cout
        from public.agent_runs_v r
       where r.created_at >= date_trunc('month', now())
       group by r.model
    ), plafonds as (
      select sum((m ->> 'plafond')::numeric) as total,
             bool_and(m ->> 'periode' = 'mois') as mensuels
        from jsonb_array_elements(app.chaine_de_designation()) m
    )
    select jsonb_build_object(
      'total', coalesce((select sum(m.cout) from modeles m), 0),
      -- Un plafond par jour ne s'additionne pas à un plafond par mois : le total n'est alors pas dit.
      'plafond', (select p.total from plafonds p where p.mensuels),
      'modeles', coalesce((select jsonb_agg(jsonb_build_object(
                    'modele', m.model, 'appels', m.appels, 'echecs', m.echecs,
                    'latence_ms', m.latence_ms, 'cout', m.cout) order by m.cout desc, m.appels desc, m.model)
                    from modeles m), '[]'::jsonb)));
end
$$;
revoke all on function plateforme.depense_ia_du_mois() from public, anon;
grant execute on function plateforme.depense_ia_du_mois() to authenticated;
comment on function plateforme.depense_ia_du_mois() is
  'La dépense des modèles sur le mois civil, toutes organisations : appels, échecs, temps moyen et coût en USD par modèle.';

create function plateforme.plafonds_propres_lire()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'organisation_id', b.tenant_id, 'nom', o.name,
             'plafond', b.monthly_cost_cap, 'depuis', b.updated_at) order by o.name, o.id), '[]'::jsonb)
      from agents.budgets b
      join identity.organizations o on o.id = b.tenant_id
     where b.monthly_cost_cap > 0);
end
$$;
revoke all on function plateforme.plafonds_propres_lire() from public, anon;
grant execute on function plateforme.plafonds_propres_lire() to authenticated;
comment on function plateforme.plafonds_propres_lire() is
  'Les organisations qui ont un plafond de dépense propre, plus bas que le plafond général.';

create function plateforme.plafond_propre_regler(p_organisation uuid, p_plafond numeric, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_general numeric;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  if not exists (select 1 from identity.organizations o where o.id = p_organisation) then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;
  select r.plafond_usd_par_org_mois into v_general
    from plateforme.reglages_ia r order by r.decide_le desc, r.id desc limit 1;
  -- Zéro voudrait dire « pas de plafond propre » (app.plafond_ia_de) : le retrait a sa propre porte.
  if p_plafond is null or p_plafond <= 0 or p_plafond >= coalesce(v_general, 0) then
    raise exception 'refus.plafond.propre_a_baisser' using errcode = '22023';
  end if;
  insert into agents.budgets (tenant_id, monthly_cost_cap) values (p_organisation, p_plafond)
  on conflict (tenant_id) do update set monthly_cost_cap = excluded.monthly_cost_cap;
  perform app.journaliser_la_tour('plafond.propre_regle',
    jsonb_build_object('organisation', p_organisation, 'plafond', p_plafond, 'motif', btrim(p_motif)));
  return plateforme.plafonds_propres_lire();
end
$$;
revoke all on function plateforme.plafond_propre_regler(uuid, numeric, text) from public, anon;
grant execute on function plateforme.plafond_propre_regler(uuid, numeric, text) to authenticated;
comment on function plateforme.plafond_propre_regler(uuid, numeric, text) is
  'Baisse le plafond de dépense des modèles pour une organisation, jamais au-dessus du général. Motif obligatoire, journalisé.';

create function plateforme.plafond_propre_retirer(p_organisation uuid, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  delete from agents.budgets where tenant_id = p_organisation;
  if not found then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;
  perform app.journaliser_la_tour('plafond.propre_retire',
    jsonb_build_object('organisation', p_organisation, 'motif', btrim(p_motif)));
  return plateforme.plafonds_propres_lire();
end
$$;
revoke all on function plateforme.plafond_propre_retirer(uuid, text) from public, anon;
grant execute on function plateforme.plafond_propre_retirer(uuid, text) to authenticated;
comment on function plateforme.plafond_propre_retirer(uuid, text) is
  'Retire le plafond propre d''une organisation : elle suit de nouveau le plafond général. Motif obligatoire, journalisé.';

-- ------------------------------------------------------------------------------ la qualité de l'assistant
create function plateforme.assistant_qualite()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'justes', (select count(*) from agents.reponse_verdicts v
                where v.verdict = 'juste' and v.created_at >= now() - interval '30 days'),
    'fausses', (select count(*) from agents.reponse_verdicts v
                 where v.verdict = 'faux' and v.created_at >= now() - interval '30 days'),
    'controles', (select coalesce(jsonb_object_agg(x.suite, x.n), '{}'::jsonb)
                    from (select c.suite, count(*) as n from agents.reponse_controles c
                           where c.created_at >= now() - interval '30 days'
                           group by c.suite) x));
end
$$;
revoke all on function plateforme.assistant_qualite() from public, anon;
grant execute on function plateforme.assistant_qualite() to authenticated;
comment on function plateforme.assistant_qualite() is
  'Trente jours de réponses jugées et de contrôles automatiques, en nombres seulement : ni question, ni réponse, ni société.';

-- ------------------------------------------------------------------------------------- les réquisitions
create function plateforme.requisitions_lire()
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', r.id, 'societe', o.name, 'autorite', r.autorite, 'reference', r.reference,
             'portee', r.portee, 'motif', r.motif, 'ouverte_le', r.ouverte_le, 'close_le', r.close_le,
             'depose_par', coalesce(d.email::text, r.depose_par::text),
             'depose_par_moi', r.depose_par = auth.uid(),
             'approuve_par', coalesce(a.email::text, r.approuve_par::text), 'approuve_le', r.approuve_le,
             'expiree', now() > r.close_le,
             'servie_le', (select max(e.at) from audit.event_log e
                            where e.object_table = 'requisitions' and e.object_id = r.id
                              and e.action = 'requisition.servie'))
             order by r.ouverte_le desc, r.id), '[]'::jsonb)
      from plateforme.requisitions r
      join identity.organizations o on o.id = r.tenant_id
      left join auth.users d on d.id = r.depose_par
      left join auth.users a on a.id = r.approuve_par);
end
$$;
revoke all on function plateforme.requisitions_lire() from public, anon;
grant execute on function plateforme.requisitions_lire() to authenticated;
comment on function plateforme.requisitions_lire() is
  'Les réquisitions, de la plus récente : qui demande, sur quoi, jusqu''à quand, les deux signatures, et la remise.';

create function plateforme.requisition_deposer(
  p_organisation uuid, p_autorite text, p_reference text, p_portee text, p_motif text, p_close_le date)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  if not exists (select 1 from identity.organizations o where o.id = p_organisation) then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;
  if p_close_le is null or p_close_le < current_date then
    raise exception 'refus.requisition.echeance_passee' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reference, ''))) = 0 then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  -- L'échéance vaut jusqu'à la fin du jour dit.
  insert into plateforme.requisitions (tenant_id, autorite, reference, portee, motif, close_le, depose_par)
  values (p_organisation, p_autorite, btrim(p_reference), p_portee, btrim(p_motif),
          (p_close_le + 1)::timestamptz - interval '1 second', auth.uid())
  returning id into v_id;
  perform app.journaliser_la_tour('requisition.deposee',
    jsonb_build_object('organisation', p_organisation, 'requisition', v_id, 'autorite', p_autorite,
                       'motif', btrim(p_motif)));
  return plateforme.requisitions_lire();
end
$$;
revoke all on function plateforme.requisition_deposer(uuid, text, text, text, text, date) from public, anon;
grant execute on function plateforme.requisition_deposer(uuid, text, text, text, text, date) to authenticated;
comment on function plateforme.requisition_deposer(uuid, text, text, text, text, date) is
  'Dépose une réquisition : la première signature. Elle ne se sert qu''après celle d''un second opérateur.';

create function plateforme.requisition_signer(p_requisition uuid)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  r record;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  select * into r from plateforme.requisitions where id = p_requisition for update;
  if r.id is null then
    raise exception 'refus.introuvable.requisition' using errcode = 'no_data_found';
  end if;
  if r.depose_par = auth.uid() then
    raise exception 'refus.requisition.meme_signataire' using errcode = '42501';
  end if;
  if r.approuve_par is not null then
    raise exception 'refus.requisition.deja_signee' using errcode = 'check_violation';
  end if;
  if now() > r.close_le then
    raise exception '%', app.refus_avec_valeurs('refus.requisition.expiree', 'date', (r.close_le)::date::text)
      using errcode = 'check_violation';
  end if;
  update plateforme.requisitions set approuve_par = auth.uid(), approuve_le = now() where id = p_requisition;
  perform app.journaliser_la_tour('requisition.signee',
    jsonb_build_object('organisation', r.tenant_id, 'requisition', p_requisition));
  return plateforme.requisitions_lire();
end
$$;
revoke all on function plateforme.requisition_signer(uuid) from public, anon;
grant execute on function plateforme.requisition_signer(uuid) to authenticated;
comment on function plateforme.requisition_signer(uuid) is
  'La seconde signature d''une réquisition, par un autre opérateur que celui qui l''a déposée.';

-- ----------------------------------------------------------------------------------- les établissements
create function plateforme.etablissements_lire(p_organisation uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
             'id', e.id, 'nom', e.name, 'principal', e.is_default, 'ferme_le', e.archived_at,
             'motif', e.archived_reason,
             'pieces_en_cours', (select count(*) from capture.pieces p
                                  where p.entity_id = e.id
                                    and p.status in ('capturee', 'lue', 'proposee')))
             order by e.archived_at nulls first, e.is_default desc, e.name, e.id), '[]'::jsonb)
      from identity.entities e where e.tenant_id = p_organisation);
end
$$;
revoke all on function plateforme.etablissements_lire(uuid) from public, anon;
grant execute on function plateforme.etablissements_lire(uuid) to authenticated;
comment on function plateforme.etablissements_lire(uuid) is
  'Les établissements d''une société : ouverts d''abord, avec le nombre de pièces encore en cours.';

-- La porte du dirigeant (public.etablissement_archiver) n'a jamais eu d'écran : la fermeture se fait depuis la
-- tour (décision du 25 décembre 2026). Les mêmes règles, une seule porte.
drop function if exists public.etablissement_archiver(uuid, text);
-- Elle seule modifiait un établissement au nom du portier.
revoke update on identity.entities from portier;

create function plateforme.etablissement_fermer(p_entity uuid, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_tenant   uuid;
  v_defaut   boolean;
  v_ferme    boolean;
  v_en_cours integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  select tenant_id, is_default, archived_at is not null into v_tenant, v_defaut, v_ferme
    from identity.entities where id = p_entity;
  if v_tenant is null then
    raise exception 'refus.introuvable.etablissement' using errcode = 'no_data_found';
  end if;
  -- Un établissement déjà fermé garde sa date et son motif.
  if v_ferme then
    return jsonb_build_object('archive', true, 'pieces', 0);
  end if;

  -- Le dernier établissement actif ne se ferme pas : une société sans
  -- établissement n'a plus où ranger la pièce suivante.
  if not exists (select 1 from identity.entities
                  where tenant_id = v_tenant and id <> p_entity and archived_at is null) then
    raise exception 'refus.etablissement.dernier' using errcode = 'check_violation';
  end if;

  select count(*) into v_en_cours
    from capture.pieces
   where entity_id = p_entity
     and status in ('capturee', 'lue', 'proposee');
  if v_en_cours > 0 then
    return jsonb_build_object('archive', false, 'motif', 'pieces_en_cours', 'pieces', v_en_cours);
  end if;

  update identity.entities
     set archived_at = now(), archived_reason = btrim(p_motif), updated_at = now()
   where id = p_entity;

  -- L'établissement par défaut qui ferme passe le relais : sans ça, la
  -- capture suivante n'a plus de destination et `pme.tsx` prend « le premier »,
  -- c'est-à-dire n'importe lequel.
  if v_defaut then
    update identity.entities
       set is_default = true, updated_at = now()
     where id = (select id from identity.entities
                  where tenant_id = v_tenant and archived_at is null
                  order by created_at limit 1);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, auth.uid(), 'etablissement.archive', 'identity', 'entities', p_entity,
          jsonb_build_object('motif', btrim(p_motif), 'etait_defaut', v_defaut));

  return jsonb_build_object('archive', true, 'pieces', 0);
end
$$;
revoke all on function plateforme.etablissement_fermer(uuid, text) from public, anon;
grant execute on function plateforme.etablissement_fermer(uuid, text) to authenticated;
comment on function plateforme.etablissement_fermer(uuid, text) is
  'Ferme un établissement depuis la tour, motif à l''appui : jamais le dernier, jamais avec des pièces en cours. Inscrit au journal de la société.';

commit;
