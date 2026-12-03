-- Une notification de paiement rejetée se compte et s'alerte (audit des silences S25, lot S1b, règle R8).
--
-- Le récepteur de Flouci répond 503 (clé absente), 401 (signature invalide ou horodatage hors de la
-- fenêtre de 300 s) ou 400 (corps illisible) sans rien écrire en base : une clé tournée par erreur côté
-- Flouci ou une horloge dérivée rejette TOUS les paiements sans que personne ne le sache.
--   1. `facturation.notifications_rejetees` : un compteur par raison et par heure (borné : trois raisons
--      par heure, jamais une ligne par appel, jamais le corps ni la signature) ;
--   2. `facturation.notification_rejet_noter(raison)` : le seul chemin d'écriture, appelé par l'API ;
--   3. deux paramètres datés (`paiement.rejets_notification_seuil`, `..._fenetre_minutes`) ;
--   4. `facturation.notifications_rejetees_v` : les raisons au-delà du seuil dans la fenêtre, lues par
--      la tour (famille « notification_paiement_rejetee », 397970). Pas de porte : la clé et l'horloge
--      se corrigent chez l'exploitant, hors de Malica.
-- Les valeurs sont des politiques d'exploitation ALGORIA, à confirmer par le dirigeant.
-- _Gardé par_ apps/api/src/facturation/des-notifications-rejetees-se-comptent.test.ts.

begin;

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, x.code, x.valeur,
       'Politique d''exploitation ALGORIA (valeur à confirmer par le dirigeant)', date '2026-11-30'
  from ref.jurisdiction_packs p
 cross join (values ('paiement.rejets_notification_seuil', 5),
                    ('paiement.rejets_notification_fenetre_minutes', 60)) as x(code, valeur)
 where p.jurisdiction = 'TN'
   and p.effective_from <= date '2026-11-30'
   and (p.effective_to is null or p.effective_to >= date '2026-11-30')
on conflict do nothing;

create table facturation.notifications_rejetees (
  raison  text not null check (raison in ('cle_absente', 'signature_invalide', 'corps_illisible')),
  heure   timestamptz not null,
  nombre  integer not null check (nombre > 0),
  primary key (raison, heure)
);
alter table facturation.notifications_rejetees enable row level security;
revoke all on facturation.notifications_rejetees from public, anon, authenticated;
grant select, insert, update on facturation.notifications_rejetees to malica_api;

create function facturation.notification_rejet_noter(p_raison text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if p_raison is null or p_raison not in ('cle_absente', 'signature_invalide', 'corps_illisible') then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  insert into facturation.notifications_rejetees (raison, heure, nombre)
  values (p_raison, date_trunc('hour', clock_timestamp()), 1)
  on conflict (raison, heure) do update
     set nombre = facturation.notifications_rejetees.nombre + 1;
end
$function$;
revoke all on function facturation.notification_rejet_noter(text) from public, anon, authenticated;
grant execute on function facturation.notification_rejet_noter(text) to malica_api;

create view facturation.notifications_rejetees_v with (security_invoker = true) as
  with seuil as (
    select sp.value_num::integer as n
      from ref.socle_params sp
     where sp.code = 'paiement.rejets_notification_seuil'
       and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
     order by sp.valid_from desc limit 1),
  fenetre as (
    select sp.value_num::integer as minutes
      from ref.socle_params sp
     where sp.code = 'paiement.rejets_notification_fenetre_minutes'
       and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
     order by sp.valid_from desc limit 1)
  select r.raison,
         md5('notification_paiement_rejetee:' || r.raison)::uuid as objet_id,
         sum(r.nombre)::integer as nombre,
         min(r.heure) as depuis,
         'refus.paiement.notifications_rejetees'::text as cle
    from facturation.notifications_rejetees r, seuil s, fenetre f
   -- L'heure est tronquée : on prend aussi l'heure qui a commencé avant la fenêtre.
   where r.heure >= date_trunc('hour', clock_timestamp() - f.minutes * interval '1 minute')
   group by r.raison, s.n
  having sum(r.nombre) >= s.n;
revoke all on facturation.notifications_rejetees_v from public, anon, authenticated;

commit;
