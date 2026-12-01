-- La facture impayée n'existe plus (décision du CEO du 1er décembre 2026 : I4, règle R1).
--
-- Une facture naît au paiement, réglée (R1). Les deux portes qui en émettaient une avant l'encaissement,
-- `facturation.emettre` (porte de la plateforme) et `facturation.emission_de_la_licence` (sa route impayée, la
-- seule qui l'appelait, et son aide `annuel_montees_a_facturer`), sont retirées : plus aucun chemin ne crée une facture impayée. Une facture fausse
-- se corrige par un avoir manuel (R7), jamais par une réémission.
--
-- Ce qui ne vivait que pour relancer une facture impayée s'en va avec elle :
--   * `notif.relancer_les_impayes` (l'ordonnanceur), `facturation.a_relancer_v` (ses paliers),
--     `notif.paliers_impaye` (la frise des paliers), `plateforme.relances_regler` / `relances_reglage` et la
--     table `plateforme.reglages_relances` (l'interrupteur de la tour et le plafond d'essais : il ne gardait
--     que les courriels `impaye.%`), `plateforme.relance_reprendre` (la reprise d'une relance au plafond) ;
--   * la diffusion des courriels `impaye.rappel`, `impaye.relance`, `impaye.avis_de_suspension`,
--     `impaye.suspension` et `facture.emise.pme` / `facture.emise.cabinet` (une facture émise sans être réglée) :
--     elle prend fin (`notif.diffusions.valid_to`), les gabarits et leurs versions restent intacts.
--
-- `notif.reserver_courriels` ne rend plus la frise (elle n'existait que pour les paliers) et ne remet jamais un
-- courriel `impaye.%` resté en file : un rappel d'une facture qui n'existe plus ne part pas.
-- `notif.courriels_bloques_v` ne garde que les causes d'un courriel non remis (la tour n'a plus à régler un
-- plafond ni une reprise de relance) ; `plateforme.a_traiter_s1b` en tire une famille sans porte propre.
--
-- La table `reglages_relances` n'est supprimée que vide : une décision de la tour qui y serait inscrite est une
-- trace d'audit, la migration s'arrête alors et un humain tranche.

begin;

-- ---------------------------------------------------------------- 1. plus d'émission avant le paiement
drop function facturation.emettre(uuid, date, integer);
drop function facturation.emission_de_la_licence(uuid, date, integer);
-- Son aide, que rien d'autre n'appelait : les montées d'année à porter sur la facture impayée du mois.
drop function facturation.annuel_montees_a_facturer(uuid, date);

-- ---------------------------------------------------------------- 2. fin de diffusion (gabarits intacts)
update notif.diffusions
   set valid_to = date '2026-12-01'
 where code in ('impaye.rappel', 'impaye.relance', 'impaye.avis_de_suspension', 'impaye.suspension',
                'facture.emise.pme', 'facture.emise.cabinet')
   and valid_to is null;

-- ---------------------------------------------------------------- 3. la file de courriels sans relances
do $mig$
declare
  v_def text;
  v_neuf text;
begin
  -- Un défaut de forme se dit : on ne remplace que ce qu'on a trouvé.
  v_def := pg_get_functiondef('notif.reserver_courriels(integer,interval)'::regprocedure);
  v_neuf := v_def;

  v_neuf := replace(v_neuf, E'declare\n  v_reglage jsonb;\nbegin', E'begin');
  if v_neuf = v_def then raise exception 'reserver_courriels : la déclaration de v_reglage est introuvable'; end if;

  v_def := v_neuf;
  v_neuf := regexp_replace(v_neuf,
    E'  -- Le réglage de l''exploitant est la seule source du plafond\\..*?select plateforme\\.relances_reglage\\(\\) into v_reglage;\n\n',
    '', 's');
  if v_neuf = v_def then raise exception 'reserver_courriels : la lecture du réglage est introuvable'; end if;

  v_def := v_neuf;
  v_neuf := regexp_replace(v_neuf,
    E'       -- Les relances d''impayé : seulement avec le réglage.*?and e\\.tentatives < \\(v_reglage ->> ''tentatives_max''\\)::integer\\)\\)\n',
    E'       -- Un rappel d''impayé resté en file ne part jamais : la facture impayée n''existe plus (I4, R1).\n       and e.code not like ''impaye.%''\n', 's');
  if v_neuf = v_def then raise exception 'reserver_courriels : la clause des relances est introuvable'; end if;

  v_def := v_neuf;
  v_neuf := regexp_replace(v_neuf,
    E'         -- Les relances d''impayé dessinent leur frise.*?from notif\\.paliers_impaye pa\\)\n         end,\n', '', 's');
  if v_neuf = v_def then raise exception 'reserver_courriels : la frise est introuvable'; end if;

  v_def := v_neuf;
  v_neuf := replace(v_neuf, 'donnees jsonb, frise jsonb, sujet text', 'donnees jsonb, sujet text');
  if v_neuf = v_def then raise exception 'reserver_courriels : la colonne frise du résultat est introuvable'; end if;

  -- Le type de retour change : l'ancienne signature se retire, la neuve se pose.
  drop function notif.reserver_courriels(integer, interval);
  execute v_neuf;
  if pg_get_functiondef('notif.reserver_courriels(integer,interval)'::regprocedure) ~* 'relances_reglage|paliers_impaye|frise' then
    raise exception 'reserver_courriels lit encore les relances';
  end if;
end
$mig$;

revoke all on function notif.reserver_courriels(integer, interval) from public, anon, authenticated;
grant execute on function notif.reserver_courriels(integer, interval) to malica_api;

-- ---------------------------------------------------------------- 4. la tour : ce qui bloque un courriel
drop function plateforme.relance_reprendre(uuid, text);

drop view notif.courriels_bloques_v;
create view notif.courriels_bloques_v with (security_invoker = true) as
 with seuil as (
   select (sp.value_num)::integer as minutes
     from ref.socle_params sp
    where sp.code = 'courriel.attente_alerte_minutes'
      and sp.valid_from <= current_date and (sp.valid_to is null or sp.valid_to >= current_date)
    order by sp.valid_from desc
    limit 1
 )
 select envoi_id, tenant_id, depuis, cle
   from (select e.id as envoi_id, e.tenant_id, e.cree_le as depuis,
                case
                  when s.minutes is not null and e.cree_le <= now() - make_interval(mins => s.minutes) then
                    case
                      when e.tentatives = 0 then 'refus.courriel.non_remis'
                      else coalesce((select r.erreur from notif.remises r
                                      where r.envoi_id = e.id and r.erreur like 'refus.%'
                                      order by r.tente_le desc, r.id desc limit 1),
                                    'refus.courriel.remise_en_echec')
                    end
                end as cle
           from notif.envois_v e
           left join seuil s on true
          where e.canal = 'email'
            and e.etat in ('a_remettre', 'a_reessayer')
            and e.code not like 'impaye.%'
            and not exists (select 1 from notif.envois n
                             where n.destinataire = e.destinataire and n.code = e.code
                               and n.sujet_cle = e.sujet_cle and n.canal = e.canal
                               and n.id <> e.id and n.cree_le >= e.cree_le
                               and n.decision = 'a_remettre')) b
  where cle is not null;
comment on view notif.courriels_bloques_v is
  'Les courriels décidés et non partis, avec la cause : un courriel non remis dans le seuil réglé '
  '(`courriel.attente_alerte_minutes`), ou en échec avec son dernier refus. Lu par la famille « courriel_bloque » de la tour.';

do $mig$
declare
  v_def text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('plateforme.a_traiter_s1b()'::regprocedure);
  v_neuf := replace(v_def, 'c.cle, c.porte', 'c.cle, null::text');
  if v_neuf = v_def then raise exception 'a_traiter_s1b : la porte du courriel bloqué est introuvable'; end if;
  execute v_neuf;
end
$mig$;

-- ---------------------------------------------------------------- 5. l'ordonnanceur, ses paliers, son réglage
drop function notif.relancer_les_impayes();
drop view facturation.a_relancer_v;
drop function plateforme.relances_regler(boolean, boolean, text);
drop function plateforme.relances_reglage();
drop table notif.paliers_impaye;

do $mig$
begin
  if exists (select 1 from plateforme.reglages_relances) then
    raise exception 'plateforme.reglages_relances porte des décisions de la tour : à archiver avant de la supprimer';
  end if;
end
$mig$;
drop table plateforme.reglages_relances;

commit;
