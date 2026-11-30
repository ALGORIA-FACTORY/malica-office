-- Une notification sans destinataire se dit (lot S1b, audit des silences S16 ; règle R8 : aucun silence).
--
-- Cause. `notif.emettre` rend 0 quand personne ne peut recevoir (une société sans membre, un cabinet sans
-- expert) ; tous les appelants ignorent ce 0. L'avis d'un paiement à faire, d'un relevé bloqué, d'un
-- reçu ne part alors vers personne, et rien ne le dit : le client n'a jamais su qu'il devait payer.
--
-- Ce que pose cette migration :
--   1. `notif.avis_a_destinataire_obligatoire` : les familles d'avis dont dépend un paiement ou une
--      facture (un préfixe de code par ligne, en table : jamais en dur). Une audience vide pour un autre
--      avis (une pièce, une échéance) reste ce qu'elle était : ce n'est pas l'affaire de la tour ;
--   2. l'audience vide d'un tel avis est un blocage nommé (`facturation.blocages`, famille
--      « notification_sans_destinataire », cause `refus.notification.sans_destinataire`), idempotent,
--      levé par le robot dès qu'un avis du même sujet trouve un destinataire ;
--   3. `plateforme.blocage_clore` : la porte de la tour quand l'avis est devenu sans objet (une société
--      abandonnée) : décision nominative, motivée, une seule fois ;
--   4. le plus petit changement possible dans les deux fonctions partagées `notif.emettre` et
--      `notif.emettre_aux_experts` : la fin change (dire ou lever), et la ligne d'un canal en échec garde
--      les jetons de l'événement (`jetons`) pour que la tour puisse reposter le même courriel ; aucune
--      décision de destinataire ne bouge.
-- Le blocage « echeance_sans_fuseau » (S24) est déclaré ici avec le premier : une seule contrainte.
-- _Gardé par_ apps/api/src/facturation/une-notification-sans-destinataire-se-dit.test.ts.

begin;

-- ---------------------------------------------------------------- 1. les familles de blocage
alter table facturation.blocages drop constraint blocages_famille_check;
alter table facturation.blocages add constraint blocages_famille_check
  check (famille in ('demande_non_posee', 'passage_en_erreur', 'notification_sans_destinataire',
                     'echeance_sans_fuseau'));

-- ---------------------------------------------------------------- 2. les avis qui exigent quelqu'un
create table notif.avis_a_destinataire_obligatoire (
  prefixe text primary key check (btrim(prefixe) <> '' and right(prefixe, 1) = '.')
);
alter table notif.avis_a_destinataire_obligatoire enable row level security;
revoke all on notif.avis_a_destinataire_obligatoire from public, anon, authenticated;
comment on table notif.avis_a_destinataire_obligatoire is
  'Les préfixes de code des avis dont dépend un paiement ou une facture : sans destinataire, la tour le sait (S16).';
insert into notif.avis_a_destinataire_obligatoire (prefixe) values
  ('abonnement.'), ('paiement.'), ('facture.'), ('releve.'), ('impaye.'), ('essai.'), ('acces.');

-- L'objet d'un blocage d'audience : la société et le code, sans le sujet (un blocage par avis, pas un
-- par occurrence).
create function notif.objet_d_audience(p_tenant uuid, p_code text)
 returns uuid
 language sql
 immutable
 set search_path to ''
as $$ select md5(coalesce(p_tenant::text, '') || ':' || p_code)::uuid $$;
revoke all on function notif.objet_d_audience(uuid, text) from public, anon, authenticated;

create function notif.sans_destinataire_dire(p_tenant uuid, p_code text, p_sujet text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  if not exists (select 1 from notif.avis_a_destinataire_obligatoire a
                  where p_code like a.prefixe || '%') then
    return;
  end if;
  perform facturation.blocage_inscrire(
    'notification_sans_destinataire', notif.objet_d_audience(p_tenant, p_code), p_tenant,
    'refus.notification.sans_destinataire',
    jsonb_build_object('code', p_code, 'sujet', p_sujet));
end
$function$;
revoke all on function notif.sans_destinataire_dire(uuid, text, text) from public, anon, authenticated;

create function notif.sans_destinataire_lever(p_tenant uuid, p_code text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  perform facturation.blocage_lever(
    'notification_sans_destinataire', notif.objet_d_audience(p_tenant, p_code), 'rejoue',
    'Un destinataire existe', null);
end
$function$;
revoke all on function notif.sans_destinataire_lever(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. les deux fonctions partagées
CREATE OR REPLACE FUNCTION notif.emettre(p_tenant uuid, p_code text, p_donnees jsonb DEFAULT '{}'::jsonb, p_personne uuid DEFAULT NULL::uuid, p_sujet_cle text DEFAULT NULL::text, p_fenetre interval DEFAULT '24:00:00'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dest   uuid;
  v_envoi  uuid;
  -- Ce dont on parle, pour le doublon : la clé donnée, à défaut la pièce, à défaut
  -- l'événement lui-même (sa société et l'empreinte de ses données). Revue de #402
  -- (Codex, P2) : « la société » seule confondait deux événements distincts du même
  -- cabinet dans la fenêtre — deux clients qui acceptent une reprise le même jour —
  -- et le second courriel était abandonné comme doublon. Le même événement rejoué,
  -- lui, garde la même empreinte : le doublon se tait toujours.
  v_cle    text := coalesce(p_sujet_cle, p_donnees ->> 'piece_id',
                            coalesce(p_tenant::text, '') || ':' || md5(p_donnees::text));
  v_gab    record;
  v_texte  jsonb;
  k        text;
  v_titre  text;
  v_corps  text;
  d        record;
  v_n      integer := 0;
begin
  for v_dest in select a from notif.audience(p_tenant, p_donnees, p_personne) a loop
    v_texte := '{}'::jsonb;
    select g.titre, g.corps into v_gab
      from notif.gabarits g
      left join identity.profiles pr on pr.user_id = v_dest
     where g.code = p_code and g.canal = 'app'
       and g.locale in (coalesce(pr.locale, 'fr'), 'fr')
       and g.effective_from <= current_date
     order by (g.locale = coalesce(pr.locale, 'fr')) desc, g.effective_from desc
     limit 1;
    if v_gab.titre is not null then
      v_titre := v_gab.titre; v_corps := v_gab.corps;
      for k in select jsonb_object_keys(p_donnees) loop
        v_titre := replace(v_titre, '{{' || k || '}}', coalesce(p_donnees ->> k, ''));
        v_corps := replace(v_corps, '{{' || k || '}}', coalesce(p_donnees ->> k, ''));
      end loop;
      v_texte := jsonb_build_object('titre', v_titre, 'corps', v_corps);
    end if;

    -- Une ligne `app` appartient à une société : sans elle, rien à montrer.
    if p_tenant is not null then
      insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, decision, donnees)
      values (p_tenant, v_dest, p_code, 'app', v_cle, 'a_remettre', p_donnees || v_texte)
      returning id into v_envoi;
      insert into notif.remises (envoi_id, resultat) values (v_envoi, 'remis');
    end if;

    for d in select x.canal, x.gabarit from notif.diffusions x
              where x.code = p_code
                and x.valid_from <= current_date
                and (x.valid_to is null or x.valid_to > current_date) loop
      begin
        perform notif.poster(v_dest, d.gabarit, v_cle, p_donnees, p_tenant, d.canal, p_fenetre);
      exception when others then
        -- Un canal qui échoue ne défait pas l'opération qui notifie, mais il ne se tait plus : l'état
        -- « courriel décidé, non parti » est une donnée, lue par la tour (famille « courriel_en_echec »).
        insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, titre_rendu,
                                  corps_rendu, decision, motif_abandon, donnees)
        values (p_tenant, v_dest, p_code, d.canal, v_cle, '', '', 'abandonne', 'canal_en_echec',
                jsonb_build_object('cle', facturation.cle_du_refus(sqlerrm), 'etat', sqlstate,
                                   'jetons', p_donnees));
      end;
    end loop;
    v_n := v_n + 1;
  end loop;
  -- Personne à qui parler : un avis dont dépend un paiement ou une facture ne se perd pas en silence.
  if v_n = 0 then
    perform notif.sans_destinataire_dire(p_tenant, p_code, v_cle);
  else
    perform notif.sans_destinataire_lever(p_tenant, p_code);
  end if;
  return v_n;
end
$function$;

CREATE OR REPLACE FUNCTION notif.emettre_aux_experts(p_cabinet uuid, p_code text, p_donnees jsonb, p_sujet_cle text, p_fenetre interval)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_expert uuid;
  v_n      integer := 0;
begin
  for v_expert in
    select m.user_id from identity.memberships m
     where m.tenant_id = p_cabinet and m.role = 'expert'
     order by m.created_at
  loop
    v_n := v_n + notif.emettre(p_cabinet, p_code, p_donnees, v_expert, p_sujet_cle, p_fenetre);
  end loop;
  -- Un cabinet sans expert : la boucle n'a rien appelé, l'avis ne part vers personne, et on le dit.
  if v_n = 0 then
    perform notif.sans_destinataire_dire(p_cabinet, p_code, p_sujet_cle);
  end if;
  return v_n;
end
$function$;

-- ---------------------------------------------------------------- 4. la porte de la tour
-- Clore, par une décision, un blocage qui n'a plus d'objet. Réservé à la famille d'audience vide : les
-- autres blocages se lèvent en rejouant (leur porte propre), jamais en les déclarant clos.
create function plateforme.blocage_clore(p_famille text, p_objet uuid, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif   text := btrim(coalesce(p_motif, ''));
  v_societe uuid;
  v_n       integer;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_famille is distinct from 'notification_sans_destinataire' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('blocage:' || p_famille || ':' || p_objet, 0));
  select b.societe into v_societe from facturation.blocages_ouverts_v b
   where b.famille = p_famille and b.objet = p_objet limit 1;
  if not found then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  v_n := facturation.blocage_lever(p_famille, p_objet, 'decide', v_motif, auth.uid());
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(v_societe, plateforme.organisation_de_la_plateforme()), auth.uid(),
          'facturation.blocage_clos', 'facturation', 'blocages', p_objet,
          jsonb_build_object('famille', p_famille, 'motif', v_motif));
  return jsonb_build_object('famille', p_famille, 'objet', p_objet, 'leves', v_n);
end
$function$;
revoke all on function plateforme.blocage_clore(text, uuid, text) from public, anon;
grant execute on function plateforme.blocage_clore(text, uuid, text) to authenticated;

commit;
