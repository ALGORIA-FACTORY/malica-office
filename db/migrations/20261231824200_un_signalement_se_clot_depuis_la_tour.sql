-- Un signalement ou une panne hors dossier se clôt depuis la tour.
--
-- Cause. « Tout est réglé » ne vaut que pour les pannes consignées dans un dossier
-- (`audit.journal_client_reglements`). Les traces de `app.signalements` (panne d'écran, plantage,
-- signalement d'une personne) n'avaient aucune marque : une fois traitées, elles restaient dans la liste.
--
-- La règle. L'opérateur pose une marque datée et signée sur la trace qu'il a traitée. Rien ne s'efface
-- (R7) : la tour ne montre plus que les traces sans marque. Clore deux fois rend la première date.
--
-- REJEU (R11) : `if not exists`, `create or replace`, `drop … if exists`.

begin;

create table if not exists app.signalements_reglements (
  id             uuid primary key default gen_random_uuid(),
  signalement_id uuid not null references app.signalements (id),
  acteur         uuid not null default auth.uid() references auth.users (id),
  at             timestamptz not null default clock_timestamp(),
  constraint signalements_reglements_une_marque unique (signalement_id)
);
create index if not exists signalements_reglements_acteur_idx on app.signalements_reglements (acteur);

comment on table app.signalements_reglements is
  'Les signalements et pannes hors dossier que l''opérateur a clos, en ajout seul. Rien n''est effacé de '
  'app.signalements : la tour ne montre plus ceux qui portent une marque. Écrit par '
  'plateforme.signalement_clore.';

drop trigger if exists signalements_reglements_no_upd on app.signalements_reglements;
create trigger signalements_reglements_no_upd
  before update or delete on app.signalements_reglements
  for each row execute function app.deny_mutation();

alter table app.signalements_reglements enable row level security;
alter table app.signalements_reglements force row level security;
revoke all on table app.signalements_reglements from public, anon, authenticated, service_role;
grant select on table app.signalements_reglements to authenticated;

drop policy if exists signalements_reglements_sel on app.signalements_reglements;
create policy signalements_reglements_sel on app.signalements_reglements
  for select to authenticated using ((select app.is_platform()));

create or replace function plateforme.signalement_clore(p_signalement uuid)
 returns timestamptz
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_at timestamptz;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if not exists (select 1 from app.signalements s where s.id = p_signalement) then
    raise exception 'refus.introuvable' using errcode = 'no_data_found';
  end if;
  insert into app.signalements_reglements (signalement_id) values (p_signalement)
  on conflict (signalement_id) do nothing;
  select r.at into v_at from app.signalements_reglements r where r.signalement_id = p_signalement;
  return v_at;
end
$function$;

revoke all on function plateforme.signalement_clore(uuid) from public, anon;
grant execute on function plateforme.signalement_clore(uuid) to authenticated;
comment on function plateforme.signalement_clore(uuid) is
  'Clôt un signalement ou une panne hors dossier : une marque datée, signée de l''opérateur. N''efface '
  'rien ; clore deux fois rend la première date.';

commit;
