-- Une sauvegarde en retard se voit de l'extérieur.
--
-- ============================================================== POURQUOI
--
-- Audit du 9 décembre 2026 (INF-03) : aucune alerte ne disait qu'une
-- sauvegarde manquait. `SAUVEGARDE_SIGNAL_URL` suppose un service de
-- surveillance qui reçoit un signal ; le dirigeant a choisi de surveiller le
-- pilote depuis Google Cloud Monitoring, qui interroge une adresse et ne reçoit
-- rien. Il faut donc une adresse qui DISE si la dernière sauvegarde réussie est
-- assez récente.
--
-- ============================================================== CE QUI EST FAIT
--
-- 1. `observabilite.sauvegardes` : une ligne par sauvegarde réussie, écrite par
--    `infra/sauvegarde/sauvegarder.sh` APRÈS le dump, sa signature, la rotation
--    et le contrôle du disque — jamais avant. Les lignes plus vieilles que la
--    rétention d'`observabilite.reglages` partent à chaque inscription.
-- 2. `observabilite.reglages_sauvegarde` : l'âge au-delà duquel la dernière
--    sauvegarde est en retard. La dernière décision vaut, comme la rétention.
-- 3. `observabilite.sauvegarde_a_l_heure()` : vrai ou faux, rien d'autre — ni
--    date, ni fichier. C'est tout ce que `/sante/sauvegarde` révèle.
--
-- ================================================================== LES DROITS
--
-- Ceux du schéma : le greffier possède, l'exploitation lit, aucun client ne
-- touche. `sauvegarde_faite()` n'est exécutable par personne d'autre que le
-- superutilisateur, celui du conteneur de sauvegarde. Seule
-- `sauvegarde_a_l_heure()` est ouverte à `malica_api`.
--
-- REJEU (R11) : dates littérales, aucune lecture de l'horloge à l'insertion.

begin;

create table observabilite.sauvegardes (
  id       uuid primary key default gen_random_uuid(),
  faite_le timestamptz not null default now()
);
create index sauvegardes_faite_le_idx on observabilite.sauvegardes (faite_le desc);

/* L'âge au-delà duquel la dernière sauvegarde réussie est en retard. */
create table observabilite.reglages_sauvegarde (
  id          uuid primary key default gen_random_uuid(),
  age_max     interval not null check (age_max between interval '1 hour' and interval '7 days'),
  motif       text not null check (length(btrim(motif)) > 0),
  decide_par  text not null default current_user,
  decide_le   timestamptz not null default now()
);

insert into observabilite.reglages_sauvegarde (age_max, motif, decide_par, decide_le) values
  (interval '7 hours',
   'Le conteneur sauvegarde toutes les 6 heures, nuit comprise (SAUVEGARDE_CRON par défaut) : '
   'une heure de marge pour un dump long. À changer avec la cadence.',
   'migration', timestamptz '2026-12-10 00:00:00+00');

alter table observabilite.sauvegardes owner to greffier;
alter table observabilite.reglages_sauvegarde owner to greffier;

do $$
declare
  t text;
begin
  foreach t in array array['sauvegardes', 'reglages_sauvegarde'] loop
    execute format('alter table observabilite.%I enable row level security', t);
    execute format('alter table observabilite.%I force row level security', t);
    execute format('revoke all on table observabilite.%I from public, anon, authenticated, malica_api', t);
    execute format('create policy %I on observabilite.%I for all to greffier using (true) with check (true)',
                   t || '_greffier', t);
    execute format('create policy %I on observabilite.%I for select to malica_exploitation using (true)',
                   t || '_exploitation', t);
    execute format('grant select on table observabilite.%I to malica_exploitation', t);
  end loop;
end
$$;

/* La règle en vigueur : la dernière décision. */
create function observabilite.reglage_sauvegarde_en_vigueur()
returns observabilite.reglages_sauvegarde
language sql
stable
set search_path = ''
as $$
  select r.* from observabilite.reglages_sauvegarde r order by r.decide_le desc, r.id desc limit 1
$$;

/*
 * Une sauvegarde a réussi : on l'inscrit, et on oublie celles que la rétention
 * des traces ne garde plus. Appelée par le conteneur de sauvegarde seul.
 */
create function observabilite.sauvegarde_faite()
returns void
language sql
set search_path = ''
as $$
  insert into observabilite.sauvegardes default values;
  delete from observabilite.sauvegardes s
   where s.faite_le < now() - make_interval(days => (observabilite.reglage_en_vigueur()).retention_jours);
$$;

/*
 * La dernière sauvegarde réussie est-elle assez récente ? Faux s'il n'y en a
 * aucune : une base jamais sauvegardée est en retard.
 */
create function observabilite.sauvegarde_a_l_heure()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(max(s.faite_le) > now() - (observabilite.reglage_sauvegarde_en_vigueur()).age_max, false)
    from observabilite.sauvegardes s
$$;

do $$
declare
  f text;
begin
  foreach f in array array[
    'observabilite.reglage_sauvegarde_en_vigueur()',
    'observabilite.sauvegarde_faite()',
    'observabilite.sauvegarde_a_l_heure()'] loop
    execute format('alter function %s owner to greffier', f);
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end
$$;

grant execute on function observabilite.sauvegarde_a_l_heure() to malica_api, malica_exploitation;
grant execute on function observabilite.reglage_sauvegarde_en_vigueur() to malica_exploitation;

commit;
