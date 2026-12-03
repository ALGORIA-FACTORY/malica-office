-- Un canal de notification qui échoue se dit (lot S1, audit des silences S13, R8).
--
-- Cause. `notif.emettre` attrapait l'échec d'un canal (gabarit ou locale absent) et n'en laissait qu'un
-- `raise warning` au journal du serveur : le courriel d'une facture, d'un « à payer », d'un reçu n'était
-- jamais créé, et rien ne le disait.
--
-- Correction : l'échec écrit une ligne `notif.envois` abandonnée, motif `canal_en_echec`, avec la clé du
-- refus (`facturation.cle_du_refus`). La tour la liste (`a_traiter`, famille « courriel_en_echec »,
-- 20261231397700) tant qu'aucun envoi ultérieur du même sujet, au même destinataire et par le même
-- canal n'est parti. Le même changement, le plus petit possible, est fait dans la fonction partagée
-- `notif.emettre` : seul le bloc d'exception change.
-- _Gardé par_ apps/api/src/facturation/un-canal-en-echec-se-dit.test.ts.

begin;

alter table notif.envois drop constraint envois_motif_abandon_check;
alter table notif.envois add constraint envois_motif_abandon_check
  check (motif_abandon = any (array['cadence','silence','doublon','droit_perdu','canal_absent','canal_en_echec']));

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
                jsonb_build_object('cle', facturation.cle_du_refus(sqlerrm), 'etat', sqlstate));
      end;
    end loop;
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$function$;

commit;
