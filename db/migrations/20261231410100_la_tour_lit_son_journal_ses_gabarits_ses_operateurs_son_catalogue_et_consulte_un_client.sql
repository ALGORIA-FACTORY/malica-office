-- Cinq écrans de la tour qui manquaient (TOU-10 à TOU-14, recette du 27 novembre 2026) : cinq lectures,
-- une seule porte d'écriture — la consultation d'un client par le support, qui se journalise.
--
-- Aucune table nouvelle, aucune donnée semée (R11) : la tour LIT ce que la base porte déjà.
--
--   plateforme.journal_lire(avant, limite, prefixe)
--       Le journal d'audit de la tour. Les gestes de la plateforme vivaient dans trois journaux — les gestes
--       sous l'organisation de l'émetteur (`audit.event_log`), les actes sans tenant
--       (`audit.journal_plateforme`) et les gestes sur une licence (`plateforme.interventions`) — que
--       personne ne lisait ensemble. Les trois, du plus récent, en ajout seul : cette fonction ne modifie rien.
--
--   plateforme.gabarits_lire()
--       Les textes des courriels en vigueur (`notif.libelles_courriel`), par clé et par langue, avec le nombre
--       de versions : une modification est une nouvelle version datée, l'ancienne reste.
--
--   plateforme.operateurs_lire()
--       Qui est opérateur de la plateforme, depuis quand, par qui, et qui a l'accès total. Il n'existe pas de
--       rôle intermédiaire dans le modèle : un opérateur l'est pour toute la tour.
--
--   plateforme.catalogue_lire(juridiction, confiance, recherche, limite, decalage)
--       Les références réglementaires (`ref.fiscal_parameters`, `ref.tva_rates`, `ref.jurisdiction_packs`) :
--       valeur, source, date d'effet, confiance — « a_confirmer » et « non_trouve » restent dits tels quels.
--
--   plateforme.support_consulter(organisation, motif)
--       Voir un client sans le devenir : l'identité de la société, son offre, ses effectifs et sa
--       bibliothèque EN NOMBRES — jamais un papier, un nom de membre ni un montant de pièce. Le motif est
--       obligatoire, et la consultation s'inscrit dans `audit.journal_plateforme` (immuable).
--
-- Toutes refusent à qui n'est pas opérateur (42501). Gardé par
-- apps/api/src/la-tour-lit-ses-journaux-ses-gabarits-ses-operateurs-et-son-catalogue.test.ts.

begin;

-- ---------------------------------------------------------------------------------------- journal
create function plateforme.journal_lire(
  p_avant timestamptz default null,
  p_limite integer default 50,
  p_prefixe text default null)
returns table (le timestamptz, source text, action text, par_email text, par_nom text,
               objet text, motif text, detail jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  v_org := plateforme.organisation_de_la_plateforme();
  return query
    select j.le, j.source, j.action, j.par_email, j.par_nom, j.objet, j.motif, j.detail
      from (
        select e.at as le, 'tour'::text as source, e.action, u.email::text as par_email,
               pr.display_name::text as par_nom, (e.object_schema || '.' || e.object_table) as objet,
               nullif(e.payload ->> 'motif', '') as motif, e.payload as detail
          from audit.event_log e
          left join auth.users u on u.id = e.actor
          left join identity.profiles pr on pr.user_id = e.actor
         where v_org is not null and e.tenant_id = v_org
        union all
        select i.created_at, 'licence'::text, 'licence.' || i.acte, u.email::text,
               pr.display_name::text, 'licence ' || i.licence_id::text, i.motif,
               jsonb_strip_nulls(jsonb_build_object('avant', i.avant, 'valeur', i.valeur,
                                                    'valeur_text', i.valeur_text,
                                                    'effet_du', i.effet_du, 'effet_au', i.effet_au))
          from plateforme.interventions i
          left join auth.users u on u.id = i.operateur
          left join identity.profiles pr on pr.user_id = i.operateur
        union all
        select p.horodatage, 'plateforme'::text, p.acte, null::text, p.utilisateur_poste, null::text,
               nullif(p.detail ->> 'motif', ''), p.detail
          from audit.journal_plateforme p
      ) j
     where (p_avant is null or j.le < p_avant)
       and (p_prefixe is null or p_prefixe = '' or starts_with(j.action, p_prefixe))
     order by j.le desc, j.action
     limit greatest(1, least(coalesce(p_limite, 50), 200));
end
$$;
comment on function plateforme.journal_lire(timestamptz, integer, text) is
  'Le journal d''audit de la tour : gestes de la plateforme, gestes sur une licence, actes sans tenant. '
  'Lecture seule, du plus récent ; opérateur seul.';
revoke all on function plateforme.journal_lire(timestamptz, integer, text) from public, anon;
grant execute on function plateforme.journal_lire(timestamptz, integer, text) to authenticated;

-- ---------------------------------------------------------------------------------------- gabarits
create function plateforme.gabarits_lire()
returns table (cle text, locale text, texte text, depuis date, versions integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_jour date := plateforme.jour_de_la_plateforme();
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select l.cle, l.locale, l.texte, l.effective_from,
           (select count(*)::integer from notif.libelles_courriel x
             where x.cle = l.cle and x.locale = l.locale)
      from notif.libelles_courriel l
     where l.effective_from = (select max(y.effective_from) from notif.libelles_courriel y
                                where y.cle = l.cle and y.locale = l.locale
                                  and y.effective_from <= v_jour)
     order by l.cle, l.locale;
end
$$;
comment on function plateforme.gabarits_lire() is
  'Les textes de courriel en vigueur, par clé et par langue, avec le nombre de versions. Opérateur seul.';
revoke all on function plateforme.gabarits_lire() from public, anon;
grant execute on function plateforme.gabarits_lire() to authenticated;

-- ---------------------------------------------------------------------------------------- opérateurs
create function plateforme.operateurs_lire()
returns table (user_id uuid, email text, nom text, depuis timestamptz, par_email text, note text,
               acces_total boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    select po.user_id, u.email::text, pr.display_name::text, po.granted_at, g.email::text, po.note,
           coalesce((select a.actif from plateforme.acces_total a
                      where a.user_id = po.user_id order by a.rang desc limit 1), false)
      from app.platform_operators po
      join auth.users u on u.id = po.user_id
      left join auth.users g on g.id = po.granted_by
      left join identity.profiles pr on pr.user_id = po.user_id
     order by po.granted_at, u.email;
end
$$;
comment on function plateforme.operateurs_lire() is
  'Les opérateurs de la plateforme : depuis quand, par qui, et qui a l''accès total. Opérateur seul.';
revoke all on function plateforme.operateurs_lire() from public, anon;
grant execute on function plateforme.operateurs_lire() to authenticated;

-- ---------------------------------------------------------------------------------------- catalogue
create function plateforme.catalogue_lire(
  p_juridiction text default null,
  p_confiance text default null,
  p_recherche text default null,
  p_limite integer default 100,
  p_decalage integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_jour date := plateforme.jour_de_la_plateforme();
  v_motif text;
  v_resultat jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_confiance is not null and p_confiance not in ('confirme', 'a_confirmer', 'non_trouve') then
    raise exception 'refus.catalogue.confiance_inconnue' using errcode = '22023';
  end if;
  v_motif := nullif(btrim(coalesce(p_recherche, '')), '');

  with toutes as (
    -- Les paramètres fiscaux : la valeur, son texte source, son article, sa confiance.
    select 'parametre'::text as domaine, f.jurisdiction as juridiction, f.code, f.libelle,
           f.valeur_brute as valeur, f.corpus || coalesce(' — ' || f.article, '') as source,
           f.autorite, f.confiance, f.valid_from as depuis, f.valid_to as jusqu_au, f.note
      from ref.fiscal_parameters f
    union all
    -- Les taux de TVA du pack : la valeur est un taux, la source est la référence légale.
    select 'tva', p.jurisdiction, t.code, t.label, trim_scale(t.rate * 100)::text || ' %',
           coalesce(t.legal_reference, ''), 'texte',
           case when t.legal_reference is null then 'a_confirmer' else 'confirme' end,
           t.valid_from, t.valid_to, null
      from ref.tva_rates t
      join ref.jurisdiction_packs p on p.id = t.pack_version_id
  ), filtrees as (
    select t.*, (t.depuis <= v_jour and (t.jusqu_au is null or t.jusqu_au > v_jour)) as en_vigueur
      from toutes t
     where (p_juridiction is null or t.juridiction = p_juridiction)
       and (p_confiance is null or t.confiance = p_confiance)
       and (v_motif is null or t.code ilike '%' || v_motif || '%' or t.libelle ilike '%' || v_motif || '%')
  )
  select jsonb_build_object(
           'jour', v_jour,
           'total', (select count(*) from filtrees),
           'par_confiance', coalesce((select jsonb_object_agg(c.confiance, c.n)
                                        from (select confiance, count(*) as n from filtrees
                                               group by confiance) c), '{}'::jsonb),
           'packs', coalesce((select jsonb_agg(jsonb_build_object(
                        'juridiction', k.jurisdiction, 'version', k.version, 'depuis', k.effective_from,
                        'jusqu_au', k.effective_to, 'source', k.source, 'devise', k.currency,
                        'ratifie', k.validated_by is not null, 'ratifie_le', k.validated_at)
                      order by k.jurisdiction, k.effective_from)
                      from ref.jurisdiction_packs k
                     where p_juridiction is null or k.jurisdiction = p_juridiction), '[]'::jsonb),
           'lignes', coalesce((select jsonb_agg(to_jsonb(l) order by l.juridiction, l.domaine, l.code, l.depuis)
                                 from (select * from filtrees
                                        order by juridiction, domaine, code, depuis
                                        limit greatest(1, least(coalesce(p_limite, 100), 500))
                                       offset greatest(0, coalesce(p_decalage, 0))) l), '[]'::jsonb))
    into v_resultat;
  return v_resultat;
end
$$;
comment on function plateforme.catalogue_lire(text, text, text, integer, integer) is
  'Le catalogue des références réglementaires : valeur, source, date d''effet, confiance. '
  '« a_confirmer » et « non_trouve » se disent tels quels. Opérateur seul.';
revoke all on function plateforme.catalogue_lire(text, text, text, integer, integer) from public, anon;
grant execute on function plateforme.catalogue_lire(text, text, text, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------------------- support
create function plateforme.support_consulter(p_organisation uuid, p_motif text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_org record;
  v_resultat jsonb;
  v_operateur text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if p_motif is null or length(btrim(p_motif)) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  select o.id, o.name, o.kind, o.legal_id, o.jurisdiction, o.currency, (o.archived_at is not null) as archivee
    into v_org
    from identity.organizations o
   where o.id = p_organisation;
  if not found then
    raise exception 'refus.introuvable.organisation' using errcode = 'no_data_found';
  end if;

  select coalesce(u.email::text, auth.uid()::text) into v_operateur from auth.users u where u.id = auth.uid();
  -- Lue d'abord, journalisée ensuite : une consultation qui ne laisserait pas de trace n'est pas permise.
  insert into audit.journal_plateforme (acte, utilisateur_poste, detail)
  values ('support.consulte', coalesce(v_operateur, 'inconnu'),
          jsonb_build_object('organisation', p_organisation, 'motif', btrim(p_motif),
                             'operateur', auth.uid()));

  select jsonb_build_object(
           'organisation', jsonb_build_object('id', v_org.id, 'nom', v_org.name, 'kind', v_org.kind,
                                              'matricule', v_org.legal_id, 'juridiction', v_org.jurisdiction,
                                              'devise', v_org.currency, 'archivee', v_org.archivee),
           'licence', (select jsonb_build_object('offre_code', l.offre_code, 'statut', l.statut)
                         from facturation.licence_organisations lo
                         join plateforme.licences_v l on l.licence_id = lo.licence_id
                        where lo.tenant_id = p_organisation limit 1),
           'membres', coalesce((select jsonb_object_agg(m.role, m.n)
                                  from (select role, count(*) as n from identity.memberships
                                         where tenant_id = p_organisation group by role) m), '{}'::jsonb),
           -- Sans pièce, la société n'a pas de ligne dans le décompte : zéro, pas « inconnu ».
           'bibliotheque', jsonb_build_object(
             'documents', coalesce((select b.documents from plateforme.bibliotheques_compter() b
                                     where b.tenant_id = p_organisation), 0),
             'transmis_mois', coalesce((select b.transmis_mois_courant from plateforme.bibliotheques_compter() b
                                         where b.tenant_id = p_organisation), 0),
             'dernier_depot_le', (select b.dernier_depot_le from plateforme.bibliotheques_compter() b
                                   where b.tenant_id = p_organisation)))
    into v_resultat;
  return v_resultat;
end
$$;
comment on function plateforme.support_consulter(uuid, text) is
  'Voir un client sans le devenir : identité, offre, effectifs et bibliothèque en nombres, jamais un papier. '
  'Motif obligatoire ; la consultation s''inscrit dans audit.journal_plateforme.';
revoke all on function plateforme.support_consulter(uuid, text) from public, anon;
grant execute on function plateforme.support_consulter(uuid, text) to authenticated;

commit;
