-- Décision du CEO du 30/11/2026 (audit des silences S15) : les courriels de FACTURE et de PAIEMENT passent
-- outre les préférences de la personne (canal fermé, cadence « jamais ») ; les autres courriels
-- transactionnels (avis d'échéance, relevé, impayé) et tout le reste les respectent toujours.
--
-- Le réglage `notif.reglages_transactionnels.passer_outre_preferences` était un booléen global (20261231397850) :
-- il devient PAR CATÉGORIE. Une catégorie est une ligne de `notif.categories_courriel` ; chaque code de
-- `notif.codes_transactionnels` en porte une (colonne `categorie`) : aucune fonction ne nomme un gabarit. Un
-- réglage reste un ajout daté, signé par la tour (`plateforme.transactionnel_regler(categorie, outre, motif)`) ;
-- pour chaque catégorie le dernier réglage fait foi.
-- INCERTAIN : le classement des codes `abonnement.a_payer` (demande de paiement) et `releve.*` (relevé du cabinet)
-- sous « avis de service » est un choix de lecture de la décision ; il se change en base, en ajoutant une
-- catégorie, sans toucher une fonction.

begin;

create table notif.categories_courriel (
  code    text primary key check (code ~ '^[a-z_]+$'),
  libelle text not null check (btrim(libelle) <> '')
);
alter table notif.categories_courriel enable row level security;
revoke all on notif.categories_courriel from public, anon, authenticated;
create trigger categories_courriel_ne_se_reecrivent_pas
  before update or delete on notif.categories_courriel
  for each row execute function app.deny_mutation();
comment on table notif.categories_courriel is
  'Les catégories de courriel transactionnel dont une décision datée règle le passage outre les préférences (S15).';
insert into notif.categories_courriel (code, libelle) values
  ('facture_paiement', 'Facture et paiement'),
  ('avis_de_service', 'Avis de service : échéance, relevé, impayé');

-- Les deux tables sont en ajout seul : le classement initial se pose hors déclencheurs, une fois.
set local session_replication_role = replica;

alter table notif.codes_transactionnels add column categorie text references notif.categories_courriel (code);
update notif.codes_transactionnels
   set categorie = case when code like 'facture.%' or code like 'paiement.%'
                        then 'facture_paiement' else 'avis_de_service' end;
alter table notif.codes_transactionnels alter column categorie set not null;

alter table notif.reglages_transactionnels add column categorie text references notif.categories_courriel (code);
-- Le réglage d'origine (FAUX : la préférence se respecte) valait pour tous les codes ; il reste celui des avis.
update notif.reglages_transactionnels set categorie = 'avis_de_service';
alter table notif.reglages_transactionnels alter column categorie set not null;

set local session_replication_role = origin;

insert into notif.reglages_transactionnels (categorie, passer_outre_preferences, motif)
values ('facture_paiement', true,
        'Décision du CEO du 30/11/2026 : une facture et la confirmation d''un paiement se reçoivent toujours, malgré les préférences (S15).');
create index reglages_transactionnels_par_categorie_idx
  on notif.reglages_transactionnels (categorie, decide_le desc, rang desc);

create or replace function notif.transactionnel_passe_outre(p_code text)
 returns boolean
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v boolean;
begin
  select r.passer_outre_preferences into v
    from notif.codes_transactionnels t
    join notif.reglages_transactionnels r on r.categorie = t.categorie
   where t.code = p_code
   order by r.decide_le desc, r.rang desc limit 1;
  return coalesce(v, false);   -- un code hors catégorie respecte toujours la préférence.
end
$function$;
revoke all on function notif.transactionnel_passe_outre(text) from public, anon, authenticated;

do $mig$
declare
  v_def  text := pg_get_functiondef('notif.poster(uuid,text,text,jsonb,uuid,text,interval)'::regprocedure);
  v_nouv text;
begin
  v_nouv := regexp_replace(v_def, 'notif\.transactionnel_passe_outre\(\)', 'notif.transactionnel_passe_outre(p_code)');
  if v_nouv = v_def or position('notif.transactionnel_passe_outre(p_code)' in v_nouv) = 0 then
    raise exception 'notif.poster n''a pas la forme attendue : le réglage par catégorie ne s''y branche pas';
  end if;
  execute v_nouv;
end
$mig$;

drop function notif.transactionnel_passe_outre();
drop function plateforme.transactionnel_regler(boolean, text);

create function plateforme.transactionnel_regler(p_categorie text, p_passer_outre boolean, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  v_id    uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_passer_outre is null
     or not exists (select 1 from notif.categories_courriel c where c.code = p_categorie) then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  insert into notif.reglages_transactionnels (categorie, passer_outre_preferences, motif, decide_par)
  values (p_categorie, p_passer_outre, v_motif, auth.uid()) returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (plateforme.organisation_de_la_plateforme(), auth.uid(), 'notification.transactionnel_regle',
          'notif', 'reglages_transactionnels', v_id,
          jsonb_build_object('categorie', p_categorie, 'passer_outre_preferences', p_passer_outre,
                             'motif', v_motif));
  return jsonb_build_object('reglage', v_id, 'categorie', p_categorie,
                            'passer_outre_preferences', p_passer_outre);
end
$function$;
revoke all on function plateforme.transactionnel_regler(text, boolean, text) from public, anon;
grant execute on function plateforme.transactionnel_regler(text, boolean, text) to authenticated;

-- La catégorie du courriel d'un envoi (la ligne « abandonné » de la tour porte l'envoi, pas la catégorie).
create function plateforme.transactionnel_categorie_du_courriel(p_envoi uuid)
 returns text
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  select t.categorie into v
    from notif.envois e join notif.codes_transactionnels t on t.code = e.code
   where e.id = p_envoi;
  if v is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  return v;
end
$function$;
revoke all on function plateforme.transactionnel_categorie_du_courriel(uuid) from public, anon;
grant execute on function plateforme.transactionnel_categorie_du_courriel(uuid) to authenticated;

commit;
