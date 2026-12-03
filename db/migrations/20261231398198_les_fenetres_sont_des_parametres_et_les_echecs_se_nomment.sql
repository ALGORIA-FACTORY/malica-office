-- I5 et mineurs.
--
-- 1. Les fenêtres de dédoublonnage des notifications (400 jours pour un rappel annuel, 24 heures pour une
--    reprise) étaient écrites dans huit corps de fonctions. Elles deviennent un paramètre daté,
--    `plateforme.fenetres_de_notification`, lu par `notif.fenetre_de(nature)` au jour de la plateforme.
--    Les valeurs reprises sont celles en vigueur (400 j = 9600 h ; 24 h) : aucun comportement ne change.
-- 2. `descentes_dues_appliquer` rangeait `sqlerrm` brut dans `motif_fin` d'une descente refusée : un texte de
--    base (noms de tables, valeurs) lu par la tour. Elle y range la clé nommée du refus (`cle_du_refus`).
-- 3. `annonce_de_prix_reprendre` ne comptait que les échecs : chaque destinataire en échec est maintenant
--    audité (clé du refus) et rendu dans `detail_erreurs`, pour que la reprise dise qui reste à reprendre.
-- 4. Gardes avant DECLARE : onze portes calculaient le jour de la plateforme (strict) dans leur DECLARE, donc
--    AVANT leur garde d'accès : un appelant sans droit y lisait « référentiel manquant » au lieu de son refus
--    nommé, et un émetteur absent se disait à qui n'avait pas à le savoir. Le jour se lit après la garde.
-- Chaque corps est relu dans sa définition en vigueur et corrigé par remplacement vérifié.

begin;

-- 1. Le paramètre daté.
create table plateforme.fenetres_de_notification (
  nature     text     not null check (nature ~ '^[a-z_]+$'),
  valide_des date     not null,
  heures     integer  not null check (heures between 1 and 87600),
  motif      text     not null check (btrim(motif) <> ''),
  primary key (nature, valide_des)
);
alter table plateforme.fenetres_de_notification enable row level security;
revoke all on plateforme.fenetres_de_notification from public, anon, authenticated;
comment on table plateforme.fenetres_de_notification is
  'Durée pendant laquelle une notification de même clé ne se réémet pas, par nature (daté). Lu par notif.fenetre_de.';

insert into plateforme.fenetres_de_notification (nature, valide_des, heures, motif) values
  ('rappel_annuel',       date '2026-01-01', 9600, 'Reprise de la fenêtre en vigueur : 400 jours (une année et sa marge).'),
  ('reprise_quotidienne', date '2026-01-01',   24, 'Reprise de la fenêtre en vigueur : 24 heures.');

create function notif.fenetre_de(p_nature text)
returns interval
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_heures integer;
begin
  select f.heures into v_heures
    from plateforme.fenetres_de_notification f
   where f.nature = p_nature and f.valide_des <= (select plateforme.jour_de_la_plateforme())
   order by f.valide_des desc limit 1;
  if v_heures is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  return make_interval(hours => v_heures);
end $$;
revoke all on function notif.fenetre_de(text) from public, anon, authenticated;

do $mig$
declare
  v_def    text;
  v_neuf   text;
  v_fn     text;
  v_decl   text;
  v_rest   text;
  v_affect text;
  v_m      text[];
begin
  -- 1. Les fenêtres.
  foreach v_fn in array array[
    'facturation.du_a_payer(uuid,date,uuid)',
    'notif.prevenir_les_abonnements()',
    'facturation.releve_etablir(uuid,date,uuid)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_neuf := replace(v_def, 'interval ''400 days''', 'notif.fenetre_de(''rappel_annuel'')');
    if v_neuf = v_def then raise exception '% : la fenêtre de 400 jours est introuvable', v_fn; end if;
    execute v_neuf;
  end loop;
  foreach v_fn in array array[
    'facturation.descentes_dues_appliquer(uuid,date)',
    'plateforme.notification_reposter(uuid,text)',
    'plateforme.annonce_de_prix_reprendre(uuid)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_neuf := replace(replace(v_def, 'interval ''24 hours''', 'notif.fenetre_de(''reprise_quotidienne'')'),
                      'interval ''1 day''', 'notif.fenetre_de(''reprise_quotidienne'')');
    if v_neuf = v_def then raise exception '% : la fenêtre est introuvable', v_fn; end if;
    execute v_neuf;
  end loop;
  v_def := pg_get_functiondef('plateforme.facture_renvoyer(uuid,text)'::regprocedure);
  v_neuf := replace(v_def, 'v_fenetre interval := interval ''24 hours'';',
                    'v_fenetre interval := notif.fenetre_de(''reprise_quotidienne'');');
  if v_neuf = v_def then raise exception 'facture_renvoyer : la fenêtre de 24 heures est introuvable'; end if;
  execute v_neuf;

  -- 2. Le refus d'une descente se range par sa clé.
  v_def := pg_get_functiondef('facturation.descentes_dues_appliquer(uuid,date)'::regprocedure);
  v_neuf := replace(v_def, 'motif_fin = sqlerrm where id = r.id;', 'motif_fin = facturation.cle_du_refus(sqlerrm) where id = r.id;');
  if v_neuf = v_def then raise exception 'descentes_dues_appliquer : sqlerrm brut introuvable'; end if;
  execute v_neuf;

  -- 3. La reprise d'une annonce de prix nomme ses échecs.
  v_def := pg_get_functiondef('plateforme.annonce_de_prix_reprendre(uuid)'::regprocedure);
  v_neuf := replace(v_def, E'  v_erreur integer := 0;\n', E'  v_erreur integer := 0;\n  v_echecs jsonb := ''[]''::jsonb;\n');
  v_neuf := replace(v_neuf, E'      v_erreur := v_erreur + 1;\n',
E'      v_erreur := v_erreur + 1;
      v_cle_echec := facturation.cle_du_refus(sqlerrm);
      v_echecs := v_echecs || jsonb_build_object(''personne'', d.personne, ''cle'', v_cle_echec);
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (d.tenant_id, auth.uid(), ''annonce_de_prix.echec'', ''plateforme'', ''annonces_de_prix'',
              a.grille_id, jsonb_build_object(''personne'', d.personne, ''cle'', v_cle_echec));
');
  v_neuf := replace(v_neuf, E'  v_echecs jsonb', E'  v_cle_echec text;\n  v_echecs jsonb');
  v_neuf := replace(v_neuf, '''erreurs'', v_erreur,', '''erreurs'', v_erreur, ''detail_erreurs'', v_echecs,');
  if v_neuf = v_def or v_neuf not like '%detail_erreurs%' or v_neuf not like '%annonce_de_prix.echec%' then
    raise exception 'annonce_de_prix_reprendre : les échecs ne se nomment pas';
  end if;
  execute v_neuf;

  -- 4. Les gardes avant le DECLARE : le jour se lit après la garde.
  foreach v_fn in array array[
    'plateforme.grille_trous(date,jsonb,jsonb)',
    'acces_proposer(uuid,uuid,text)',
    'acces_repondre(uuid,boolean)',
    'acces_changer_offre(uuid,text)',
    'acces_descente_repondre(uuid,boolean)',
    'acces_arreter(uuid)',
    'abonnement_resilier(uuid)',
    'abonnement_reactiver(uuid)',
    'plateforme.annonce_de_prix_reprendre(uuid)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    v_m := regexp_match(v_def, '\n  (v_jour)\s+date := (facturation\.jour_de_la_plateforme\(\));\n');
    if v_m is null then raise exception '% : l''initialiseur du jour est introuvable', v_fn; end if;
    v_neuf := regexp_replace(v_def, '\n  v_jour\s+date := facturation\.jour_de_la_plateforme\(\);\n', E'\n  v_jour   date;\n');
    v_affect := E'  v_jour := facturation.jour_de_la_plateforme();\n';
    if v_fn like 'plateforme.grille_trous%' then
      v_neuf := regexp_replace(v_neuf, '\n  v_preavis smallint := notif\.preavis_en_vigueur\(''grille\.changement'', v_jour\);\n', E'\n  v_preavis smallint;\n');
      v_affect := v_affect || E'  v_preavis := notif.preavis_en_vigueur(''grille.changement'', v_jour);\n';
    end if;
    -- Après la garde d'accès : le premier « raise exception 'refus.reserve.… ; end if; » du corps.
    v_decl := split_part(v_neuf, E'\nbegin\n', 1);
    v_rest := substr(v_neuf, length(v_decl) + length(E'\nbegin\n') + 1);
    v_rest := regexp_replace(v_rest, '(raise exception ''refus\.reserve\.[^;]*;\s*end if;\n)', '\1' || replace(v_affect, '\', '\\'));
    v_neuf := v_decl || E'\nbegin\n' || v_rest;
    if v_neuf not like '%' || trim(both E' \n' from v_affect) || '%' then
      raise exception '% : l''affectation du jour n''a pas été posée', v_fn;
    end if;
    execute v_neuf;
  end loop;
end
$mig$;

commit;
