-- Un geste ne s'annonce pas par courriel à qui vient de le faire, et plusieurs pièces envoyées ensemble font
-- un seul courriel.
--
-- 1. `notif.emettre` n'écrit plus de courriel à l'auteur du geste. Sa ligne reste au centre de notifications.
--    Un avis adressé nommément, un reçu ou une facture partent toujours.
-- 2. `public.pieces_envoyer_en_lot` envoie plusieurs pièces par la même porte qu'une seule, puis écrit UN
--    courriel par destinataire : le genre au pluriel s'il y en a plusieurs, l'ordinaire s'il n'y en a qu'une.
--    Le centre garde une ligne par pièce.
-- 3. Le courriel dit la société, et le numéro de la pièce s'il a été lu.

begin;

create table notif.codes_groupes (
  code        text primary key,
  code_groupe text not null unique,
  check (code <> code_groupe)
);
comment on table notif.codes_groupes is
  'Le genre qui dit, en un seul courriel, plusieurs événements d''un même geste. Un genre absent d''ici part à '
  'chaque événement.';
alter table notif.codes_groupes enable row level security;
alter table notif.codes_groupes force row level security;
revoke all on notif.codes_groupes from public, anon, authenticated;

insert into notif.codes_groupes (code, code_groupe) values
  ('piece.partagee', 'piece.partagees'),
  ('piece.recue_du_siege', 'piece.recues_du_siege');

insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('piece.partagees', 'email', 'piece.partagees', '2026-12-01'),
  ('piece.recues_du_siege', 'email', 'piece.recues_du_siege', '2026-12-01');

insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('piece.partagee', 'email', 'fr', null, '{{societe}} a envoyé une pièce à sa comptabilité', 'La pièce est prête à être traitée dans Malica.', 'Ouvrir dans Malica', '/cabinet/notifications', '2026-12-29', 'en_cours'),
  ('piece.partagee', 'email', 'en', null, '{{societe}} sent a document to its accountant', 'The document is ready to process in Malica.', 'Open in Malica', '/cabinet/notifications', '2026-12-29', 'en_cours'),
  ('piece.partagee', 'email', 'ar', null, 'وثيقة جديدة من {{societe}} إلى محاسبتها', 'الوثيقة جاهزة للمعالجة في Malica.', 'فتح في Malica', '/cabinet/notifications', '2026-12-29', 'en_cours'),
  ('piece.partagees', 'email', 'fr', null, '{{societe}} a envoyé {{pieces}} pièces à sa comptabilité', 'Les pièces sont prêtes à être traitées dans Malica.', 'Ouvrir dans Malica', '/cabinet/notifications', '2026-12-01', 'en_cours'),
  ('piece.partagees', 'email', 'en', null, '{{societe}} sent {{pieces}} documents to its accountant', 'The documents are ready to process in Malica.', 'Open in Malica', '/cabinet/notifications', '2026-12-01', 'en_cours'),
  ('piece.partagees', 'email', 'ar', null, 'وثائق جديدة من {{societe}} إلى محاسبتها', 'عدد الوثائق: {{pieces}}. وهي جاهزة للمعالجة في Malica.', 'فتح في Malica', '/cabinet/notifications', '2026-12-01', 'en_cours'),
  ('piece.recues_du_siege', 'email', 'fr', null, 'Le siège vous a envoyé {{pieces}} pièces', 'Elles sont disponibles dans Malica.', 'Ouvrir dans Malica', '/pme/notifications', '2026-12-01', 'en_cours'),
  ('piece.recues_du_siege', 'email', 'en', null, 'Head office sent you {{pieces}} documents', 'They are available in Malica.', 'Open in Malica', '/pme/notifications', '2026-12-01', 'en_cours'),
  ('piece.recues_du_siege', 'email', 'ar', null, 'وصلت وثائق من المقر', 'عدد الوثائق: {{pieces}}. وهي متاحة في Malica.', 'فتح في Malica', '/pme/notifications', '2026-12-01', 'en_cours');

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('donnee.piece', 'fr', 'Pièce', '2026-12-01'),
  ('donnee.piece', 'en', 'Document', '2026-12-01'),
  ('donnee.piece', 'ar', 'الوثيقة', '2026-12-01'),
  ('valeur.piece', 'fr', '{{piece_numero}}', '2026-12-01'),
  ('valeur.piece', 'en', '{{piece_numero}}', '2026-12-01'),
  ('valeur.piece', 'ar', '{{piece_numero}}', '2026-12-01');

-- Sans numéro lu, la ligne ne s'affiche pas.
insert into notif.cartes_courriel (code, rang, genre, libelle_cle, valeur_cle) values
  ('piece.partagee', 1, 'ligne', 'donnee.piece', 'valeur.piece'),
  ('piece.recue_du_siege', 1, 'ligne', 'donnee.piece', 'valeur.piece'),
  ('piece.renvoyee', 1, 'ligne', 'donnee.piece', 'valeur.piece'),
  ('piece.retournee', 1, 'ligne', 'donnee.piece', 'valeur.piece');

CREATE OR REPLACE FUNCTION notif.jetons_lisibles(p_jetons jsonb, p_tenant uuid, p_locale text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v   jsonb := coalesce(p_jetons, '{}'::jsonb);
  k   text;
  o   ref.offres;
  v_devise text;
  n   record;
begin
  -- Une date JJ/MM/AAAA se dit aussi en toutes lettres : `{{cle_longue}}` (« 9 janvier »).
  for k in select jsonb_object_keys(coalesce(p_jetons, '{}'::jsonb)) loop
    if (p_jetons ->> k) ~ '^\d{2}/\d{2}/\d{4}$' then
      v := v || jsonb_build_object(
        k || '_longue', notif.date_longue(to_date(p_jetons ->> k, 'DD/MM/YYYY'), p_locale));
    end if;
  end loop;

  -- Une offre se dit par son nom ; son code reste à côté (`offre_code`).
  foreach k in array array['offre', 'avant', 'offre_couverte'] loop
    if v ? k then
      o := ref.offre_a(v ->> k, current_date);
      if o.code is not null then
        v := v || jsonb_build_object(k, o.libelle, k || '_code', o.code);
        if k = 'offre' then
          v := v || jsonb_build_object(
            'offre_lectures', o.lectures_par_organisation,
            'offre_places', o.sieges_inclus,
            'offre_societes', o.organisations_incluses,
            'offre_prix', to_char(o.prix_mensuel_ht, 'FM999G999G990D000'));
        end if;
      end if;
    end if;
  end loop;

  -- La devise de facturation en vigueur, s'il y en a une (R4) ; sinon le jeton manque.
  if v ? 'offre' and not v ? 'offre_devise' then
    begin
      select f.devise into v_devise from facturation.fiscalite_en_vigueur(current_date) f;
    exception when others then
      v_devise := null;
    end;
    if v_devise is not null then
      v := v || jsonb_build_object('offre_devise', v_devise);
    end if;
  end if;

  -- La société de l'événement, par son nom.
  if p_tenant is not null and not v ? 'societe' then
    v := v || jsonb_build_object('societe',
           (select o2.name from identity.organizations o2 where o2.id = p_tenant));
  end if;

  -- La pièce de l'événement, par le numéro que son lecteur connaît ; sans numéro lu, le jeton manque.
  if not v ? 'piece_numero' and app.uuid_ou_null(v ->> 'piece_id') is not null then
    v := v || jsonb_build_object('piece_numero', app.numero_de_la_piece(app.uuid_ou_null(v ->> 'piece_id')));
  end if;

  -- Un nombre et son nom, accordés (arabe) : `{{jours_compte}}`, `{{en_attente_compte}}`…
  for n in
    select distinct on (c.jeton) c.jeton, c.singulier, c.duel, c.pluriel, c.accusatif
      from notif.noms_comptes c
     where c.locale = p_locale and c.effective_from <= current_date
     order by c.jeton, c.effective_from desc
  loop
    if (v ->> n.jeton) ~ '^\d+$' then
      v := v || jsonb_build_object(
        n.jeton || '_compte',
        notif.nom_compte((v ->> n.jeton)::bigint, n.singulier, n.duel, n.pluriel, n.accusatif));
    end if;
  end loop;
  return jsonb_strip_nulls(v);
end
$function$;

-- Un genre, une personne : chaque canal en vigueur. Repris de `notif.emettre`, pour que la porte du lot
-- s'en serve aussi.
create function notif.diffuser(p_dest uuid, p_tenant uuid, p_code text, p_cle text, p_donnees jsonb,
                               p_fenetre interval default '24:00:00'::interval)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
declare
  d record;
begin
  for d in select x.canal, x.gabarit from notif.diffusions x
            where x.code = p_code
              and x.valid_from <= current_date
              and (x.valid_to is null or x.valid_to > current_date) loop
    begin
      perform notif.poster(p_dest, d.gabarit, p_cle, p_donnees, p_tenant, d.canal, p_fenetre);
    exception when others then
      -- Un canal qui échoue ne défait pas l'opération qui notifie, mais il ne se tait plus : l'état
      -- « courriel décidé, non parti » est une donnée, lue par la tour (famille « courriel_en_echec »).
      insert into notif.envois (tenant_id, destinataire, code, canal, sujet_cle, titre_rendu,
                                corps_rendu, decision, motif_abandon, donnees)
      values (p_tenant, p_dest, p_code, d.canal, p_cle, '', '', 'abandonne', 'canal_en_echec',
              jsonb_build_object('cle', facturation.cle_du_refus(sqlerrm), 'etat', sqlstate,
                                 'jetons', p_donnees));
    end;
  end loop;
end
$function$;
revoke all on function notif.diffuser(uuid, uuid, text, text, jsonb, interval) from public, anon, authenticated;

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
  v_n      integer := 0;
  -- Qui fait le geste n'a pas à l'apprendre par courriel : la ligne de son centre suffit. Un reçu ou une
  -- facture (`notif.codes_transactionnels`) lui est dû quand même, comme ce qui lui est adressé nommément.
  v_auteur uuid := case when p_personne is null
                         and not exists (select 1 from notif.codes_transactionnels t where t.code = p_code)
                        then (select auth.uid()) end;
  -- Plusieurs pièces envoyées d'un geste : un seul courriel, que la porte du lot écrit à la fin.
  v_lot    text := (select nullif(current_setting('notif.lot', true), '')
                      from notif.codes_groupes c where c.code = p_code);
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
      values (p_tenant, v_dest, p_code, 'app', v_cle, 'a_remettre', p_donnees || v_texte
                || case when v_lot is null then '{}'::jsonb else jsonb_build_object('lot', v_lot) end)
      returning id into v_envoi;
      insert into notif.remises (envoi_id, resultat) values (v_envoi, 'remis');
    end if;

    if v_lot is null and v_dest is distinct from v_auteur then
      perform notif.diffuser(v_dest, p_tenant, p_code, v_cle, p_donnees, p_fenetre);
    end if;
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

create function public.pieces_envoyer_en_lot(p_pieces uuid[])
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_lot   text := gen_random_uuid()::text;
  v_piece uuid;
  v_n     integer := 0;
  r       record;
begin
  perform set_config('notif.lot', v_lot, true);
  foreach v_piece in array coalesce(p_pieces, '{}'::uuid[]) loop
    -- La porte à l'unité lit la pièce avec les droits de qui l'appelle : ici, on les vérifie d'abord.
    if not coalesce(app.piece_lisible(v_piece), false) then
      raise exception 'refus.introuvable.piece' using errcode = '42501';
    end if;
    if not coalesce((public.piece_envoyer_en_lot(v_piece) ->> 'deja')::boolean, false) then
      v_n := v_n + 1;
    end if;
  end loop;
  perform set_config('notif.lot', '', true);

  -- Le centre dit qui a été prévenu, et de quoi : chacun reçoit un courriel par genre et par société.
  for r in
    select e.destinataire, e.tenant_id, e.code, c.code_groupe, count(*) as pieces,
           (array_agg(e.sujet_cle))[1] as cle, (array_agg(e.donnees - 'lot' - 'titre' - 'corps'))[1] as donnees
      from notif.envois e
      join notif.codes_groupes c on c.code = e.code
     where e.canal = 'app' and e.cree_le = now() and e.donnees ->> 'lot' = v_lot
       and e.destinataire is distinct from (select auth.uid())
     group by e.destinataire, e.tenant_id, e.code, c.code_groupe
  loop
    if r.pieces = 1 then
      perform notif.diffuser(r.destinataire, r.tenant_id, r.code, r.cle, r.donnees);
    else
      perform notif.diffuser(r.destinataire, r.tenant_id, r.code_groupe, 'lot:' || v_lot,
                             jsonb_build_object('pieces', r.pieces));
    end if;
  end loop;
  return v_n;
end
$function$;
revoke all on function public.pieces_envoyer_en_lot(uuid[]) from public, anon;
grant execute on function public.pieces_envoyer_en_lot(uuid[]) to authenticated;

commit;
