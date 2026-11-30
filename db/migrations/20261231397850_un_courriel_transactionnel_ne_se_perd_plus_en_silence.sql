-- Les courriels transactionnels ne se perdent plus en silence (lot S1a, audit des silences S15 ; règle R8).
--
-- Cause. `notif.poster` abandonne un courriel quand la personne a fermé le courriel (`canal_absent`) ou choisi la
-- cadence `jamais` (`cadence`). La ligne existe (ce n'est donc pas un silence muet) mais rien ne la compte, rien
-- ne la liste, et la facture, le reçu, le « dossier fermé » ne parviennent pas au client sans que personne le sache.
--
-- DÉCISION À CONFIRMER PAR LE CEO (INCERTAIN, juridique) : un courriel de facture ou de reçu doit-il passer outre la
-- préférence « jamais » ? Le code d'origine garantit « `jamais` veut dire jamais, y compris une échéance fiscale ».
-- Cette migration NE tranche PAS : le paramètre `notif.reglages_transactionnels.passer_outre_preferences` est posé à
-- FAUX (le comportement d'avant : la préférence se respecte) ; le CEO le bascule par la porte
-- `plateforme.transactionnel_regler(vrai, motif)`, signée et datée, sans nouvelle migration.
--
-- Ce que pose cette migration, quelle que soit la décision :
--   1. `notif.codes_transactionnels` : les codes de courriel qui portent une pièce due au client (en base) ;
--   2. `notif.poster` : si le réglage passe outre, ces courriels ne s'arrêtent ni au canal fermé ni à la cadence ;
--   3. un abandon d'un courriel transactionnel se compte (`notif.abandons_par_motif_v`) et se liste dans la tour
--      (famille `courriel_transactionnel_abandonne`) avec sa porte `plateforme.courriel_transmettre` (une transmission
--      signée, motivée, auditée : le courriel part une fois malgré la préférence) ;
--   4. `plateforme.transactionnel_regler` : le réglage (ajout seul, motif, signature).
--
-- Fonctions partagées touchées, au plus petit changement : `notif.poster` (une variable, deux gardes),
-- `plateforme.a_traiter_suite` (une union de plus).

begin;

create table notif.codes_transactionnels (
  code text primary key
);
alter table notif.codes_transactionnels enable row level security;
revoke all on notif.codes_transactionnels from public, anon, authenticated;
create trigger codes_transactionnels_ne_se_reecrivent_pas
  before update or delete on notif.codes_transactionnels
  for each row execute function app.deny_mutation();
comment on table notif.codes_transactionnels is
  'Les codes de courriel qui portent une pièce due au client (facture, reçu, dossier fermé) : seuls concernés par le réglage transactionnel (S15).';
insert into notif.codes_transactionnels (code) values
  ('abonnement.a_payer'),
  ('abonnement.ferme'),
  ('abonnement.fermeture_proche'),
  ('abonnement.descente_refusee'),
  ('facture.emise'),
  ('facture.emise.cabinet'),
  ('facture.emise.pme'),
  ('facture.recharge.pme'),
  ('facture.reglee.cabinet'),
  ('facture.reglee.pme'),
  ('paiement.recu'),
  ('paiement.recu.cabinet'),
  ('releve.cabinet'),
  ('releve.bloque'),
  ('releve.suspendu'),
  ('releve.suspension_proche'),
  ('impaye.avis_de_suspension'),
  ('impaye.rappel'),
  ('impaye.relance'),
  ('impaye.suspension');

create table notif.reglages_transactionnels (
  id                       uuid primary key default gen_random_uuid(),
  passer_outre_preferences boolean not null,
  motif                    text not null check (btrim(motif) <> ''),
  decide_par               uuid,
  decide_le                timestamptz not null default now(),
  rang                     bigint generated always as identity
);
alter table notif.reglages_transactionnels enable row level security;
revoke all on notif.reglages_transactionnels from public, anon, authenticated;
create trigger reglages_transactionnels_ne_se_reecrivent_pas
  before update or delete on notif.reglages_transactionnels
  for each row execute function app.deny_mutation();
comment on table notif.reglages_transactionnels is
  'Un courriel transactionnel passe-t-il outre les préférences de la personne ? Décision du CEO, en ajout seul (S15) ; le dernier réglage fait foi.';
insert into notif.reglages_transactionnels (passer_outre_preferences, motif)
values (false, 'État initial : la préférence de la personne se respecte, jusqu''à la décision du CEO (audit des silences S15).');

create function notif.transactionnel_passe_outre()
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
    from notif.reglages_transactionnels r order by r.decide_le desc, r.rang desc limit 1;
  if v is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  return v;
end
$function$;
revoke all on function notif.transactionnel_passe_outre() from public, anon, authenticated;

CREATE OR REPLACE FUNCTION notif.poster(p_destinataire uuid, p_code text, p_sujet_cle text, p_jetons jsonb DEFAULT '{}'::jsonb, p_tenant uuid DEFAULT NULL::uuid, p_canal text DEFAULT 'push'::text, p_fenetre interval DEFAULT '24:00:00'::interval)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  g          record;
  pref       record;
  v_locale   text;
  v_titre    text;
  v_jetons   jsonb;
  v_corps    text;
  v_abandon  text := null;
  v_heure    time;
  v_id       uuid;
  k          text;
  v_passe_outre boolean;
begin
  -- ─ verrou 1 : le droit. Un destinataire sans membership sur le tenant
  --   concerné n'a plus rien à recevoir de ce tenant.
  if p_tenant is not null and p_destinataire not in (select notif.candidats(p_tenant)) then
    v_abandon := 'droit_perdu';
  end if;

  select * into pref from notif.preferences where user_id = p_destinataire;
  if pref.user_id is null then
    insert into notif.preferences (user_id) values (p_destinataire)
      on conflict do nothing;
    select * into pref from notif.preferences where user_id = p_destinataire;
  end if;

  -- ─ un courriel transactionnel (facture, reçu, dossier fermé) : si la tour a décidé qu'il passe outre
  --   les préférences (`notif.reglages_transactionnels`, ou une transmission signée), ni le canal fermé ni la
  --   cadence `jamais` ne l'arrêtent. Sinon la préférence se respecte, et l'abandon se dit (audit des
  --   silences S15) : compté par motif, listé par la tour avec sa porte.
  v_passe_outre := p_canal = 'email'
    and exists (select 1 from notif.codes_transactionnels t where t.code = p_code)
    and (notif.transactionnel_passe_outre()
         or coalesce(current_setting('notif.passer_outre', true), '') = 'on');

  -- ─ le canal ouvert. Une personne qui a fermé le courriel ou le push ne
  --   les reçoit pas ; l'application, elle, ne se ferme pas.
  if v_abandon is null and not v_passe_outre
     and ((p_canal = 'email' and not pref.email_actif)
          or (p_canal = 'push' and not pref.push_actif)) then
    v_abandon := 'canal_absent';
  end if;

  -- ─ verrou 2 : la cadence. `jamais` veut dire jamais, y compris pour une
  --   échéance fiscale — c'est son choix, et le produit le respecte.
  if v_abandon is null and not v_passe_outre and pref.cadence = 'jamais' and p_canal <> 'app' then
    v_abandon := 'cadence';
  end if;

  -- ─ verrou 3 : le silence. Le calcul se fait dans le fuseau de la personne.
  --   La fenêtre traverse minuit, d'où le `or` plutôt qu'un `between`.
  if v_abandon is null and p_canal = 'push' then
    v_heure := (now() at time zone pref.fuseau)::time;
    if (pref.silence_de < pref.silence_a
        and v_heure >= pref.silence_de and v_heure < pref.silence_a)
       or (pref.silence_de > pref.silence_a
        and (v_heure >= pref.silence_de or v_heure < pref.silence_a))
    then
      v_abandon := 'silence';
    end if;
  end if;

  -- ─ verrou 4 : le doublon. La promesse « une fois, et je me tais ».
  -- Deux façons de s'être déjà exprimé, et il faut les deux :
  --
  --   REMIS        la personne l'a reçu ;
  --   À REMETTRE   c'est décidé, le travailleur ne l'a pas encore poussé.
  --
  -- Oublier le second a une conséquence mesurée : un ordonnanceur qui tourne
  -- toutes les heures repose la même relance vingt-quatre fois avant que le
  -- travailleur n'en ait poussé une seule, et le client reçoit vingt-quatre
  -- courriels d'un coup. C'est exactement la boucle que « une fois, et je me
  -- tais » existe pour empêcher.
  --
  -- Un envoi ABANDONNÉ, lui, ne compte pas : retenu par le silence de 23 h,
  -- la même chose doit pouvoir repartir à 8 h.
  if v_abandon is null and exists (
       select 1 from notif.envois_v e
        where e.destinataire = p_destinataire
          and e.code = p_code
          and e.canal = p_canal              -- la ligne de l'application n'est pas le courriel
          and e.sujet_cle = p_sujet_cle
          and e.decision = 'a_remettre'      -- décidé : remis, ou en attente
          and e.etat <> 'refuse'             -- refusé pour de bon : on peut redire
          and e.cree_le > now() - p_fenetre)
  then
    v_abandon := 'doublon';
  end if;

  -- Le canal doit exister. Un push sans appareil enregistré n'échoue pas :
  -- il s'abandonne, proprement, et la ligne le dit.
  if v_abandon is null and p_canal = 'push' and not exists (
       select 1 from collab.push_devices d
        where d.user_id = p_destinataire and d.revoked_at is null)
  then
    v_abandon := 'canal_absent';
  end if;

  -- Le gabarit, dans la langue de la personne, repli sur le français.
  select coalesce(pr.locale, 'fr') into v_locale
    from identity.profiles pr where pr.user_id = p_destinataire;
  v_locale := coalesce(v_locale, 'fr');

  select * into g from notif.gabarits
   where code = p_code and canal = p_canal
     and locale in (v_locale, 'fr')
     and effective_from <= current_date
   order by (locale = v_locale) desc, effective_from desc
   limit 1;

  if g.id is null then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.gabarit_absent', 'code', (p_code)::text, 'canal', (p_canal)::text)
      using errcode = 'no_data_found';
  end if;

  -- La substitution : {{jeton}} → valeur. Un jeton absent reste visible dans
  -- le texte rendu plutôt que de disparaître — on veut le voir en recette,
  -- pas découvrir une phrase amputée chez un client.
  -- Les jetons dits pour un lecteur : dates en toutes lettres, offres par leur
  -- nom et leurs droits, société par son nom (`notif.jetons_lisibles`).
  v_jetons := notif.jetons_lisibles(p_jetons, p_tenant, g.locale);

  v_titre := g.titre; v_corps := g.corps;
  for k in select jsonb_object_keys(v_jetons) loop
    v_titre := replace(v_titre, '{{' || k || '}}', coalesce(v_jetons ->> k, ''));
    v_corps := replace(v_corps, '{{' || k || '}}', coalesce(v_jetons ->> k, ''));
  end loop;

  insert into notif.envois
    (tenant_id, destinataire, code, canal, gabarit_id, sujet_cle,
     titre_rendu, corps_rendu, decision, motif_abandon, donnees)
  values
    (p_tenant, p_destinataire, p_code, p_canal, g.id, p_sujet_cle,
     v_titre, v_corps,
     case when v_abandon is null then 'a_remettre' else 'abandonne' end,
     v_abandon,
     -- Ce que l'événement a porté : le courriel en dessine ses données (montant,
     -- frise, échéance) et son objet.
     v_jetons)
  returning id into v_id;

  return jsonb_build_object('envoi_id', v_id, 'poste', v_abandon is null,
                            'motif', v_abandon, 'canal', p_canal);
end
$function$;

create view notif.abandons_par_motif_v with (security_invoker = true) as
  select e.code, e.canal, e.motif_abandon, count(*) as n, max(e.cree_le) as dernier,
         exists (select 1 from notif.codes_transactionnels t where t.code = e.code) as transactionnel
    from notif.envois e
   where e.decision = 'abandonne'
   group by e.code, e.canal, e.motif_abandon;
revoke all on notif.abandons_par_motif_v from public, anon, authenticated;
comment on view notif.abandons_par_motif_v is
  'Les courriels et notifications abandonnés, comptés par code, canal et motif (S15).';

create function plateforme.transactionnel_regler(p_passer_outre boolean, p_motif text)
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
  if v_motif = '' or p_passer_outre is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  insert into notif.reglages_transactionnels (passer_outre_preferences, motif, decide_par)
  values (p_passer_outre, v_motif, auth.uid()) returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (plateforme.organisation_de_la_plateforme(), auth.uid(), 'notification.transactionnel_regle',
          'notif', 'reglages_transactionnels', v_id,
          jsonb_build_object('passer_outre_preferences', p_passer_outre, 'motif', v_motif));
  return jsonb_build_object('reglage', v_id, 'passer_outre_preferences', p_passer_outre);
end
$function$;
revoke all on function plateforme.transactionnel_regler(boolean, text) from public, anon;
grant execute on function plateforme.transactionnel_regler(boolean, text) to authenticated;

create function plateforme.courriel_transmettre(p_envoi uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif text := btrim(coalesce(p_motif, ''));
  e       notif.envois;
  v_res   jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into e from notif.envois x where x.id = p_envoi;
  if e.id is null or e.canal <> 'email' or e.decision <> 'abandonne'
     or not exists (select 1 from notif.codes_transactionnels t where t.code = e.code) then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  perform set_config('notif.passer_outre', 'on', true);
  v_res := notif.poster(e.destinataire, e.code, e.sujet_cle, coalesce(e.donnees, '{}'::jsonb),
                        e.tenant_id, 'email');
  perform set_config('notif.passer_outre', 'off', true);
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(e.tenant_id, plateforme.organisation_de_la_plateforme()), auth.uid(),
          'notification.transmise_malgre_preference', 'notif', 'envois', p_envoi,
          jsonb_build_object('code', e.code, 'motif', v_motif, 'motif_abandon', e.motif_abandon,
                             'nouvel_envoi', v_res ->> 'envoi_id'));
  return v_res;
end
$function$;
revoke all on function plateforme.courriel_transmettre(uuid, text) from public, anon;
grant execute on function plateforme.courriel_transmettre(uuid, text) to authenticated;

create function plateforme.a_traiter_du_courriel_transactionnel()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select 'courriel_transactionnel_abandonne'::text, e.id, e.tenant_id, null::numeric, null::text, e.cree_le,
         case e.motif_abandon when 'canal_absent' then 'refus.notification.canal_absent'
                               else 'refus.notification.cadence' end,
         'plateforme.courriel_transmettre'::text
    from notif.envois e
    join notif.codes_transactionnels t on t.code = e.code
   where e.canal = 'email' and e.decision = 'abandonne'
     and e.motif_abandon in ('canal_absent', 'cadence')
     and not exists (select 1 from notif.envois n
                      where n.destinataire = e.destinataire and n.code = e.code
                        and n.sujet_cle = e.sujet_cle and n.canal = 'email'
                        and n.decision = 'a_remettre' and n.cree_le >= e.cree_le)
$function$;
revoke all on function plateforme.a_traiter_du_courriel_transactionnel() from public, anon, authenticated;

create or replace function plateforme.a_traiter_suite()
 returns table (famille text, objet_id uuid, societe uuid, montant numeric, devise text,
                depuis timestamptz, cle_du_refus text, porte text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select * from plateforme.a_traiter_du_dossier_ferme()
  union all
  select * from plateforme.a_traiter_du_releve_partiel()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_societe()
  union all
  select * from plateforme.a_traiter_de_la_licence_sans_titulaire()
  union all
  select * from plateforme.a_traiter_de_l_echeance_hors_fenetre()
  union all
  select * from plateforme.a_traiter_du_perimetre_coupe()
  union all
  select * from plateforme.a_traiter_du_courriel_transactionnel()
$function$;

commit;
