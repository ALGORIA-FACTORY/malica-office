-- Une invitation ne s'accepte qu'une fois, même au double clic (ONB-18, recette v28).
--
-- Cause. Les deux portes d'acceptation lisaient l'invitation SANS la verrouiller : deux demandes qui se
-- chevauchent (double clic, deux onglets) lisaient toutes deux « en attente », et la seconde écrivait de
-- nouveau l'audit (`engagement.accepte` ou `membre.rejoint`) et, pour le mandat, la notification à la
-- société. Le mandat et l'appartenance restaient uniques (`on conflict`), mais le journal et la cloche
-- disaient deux fois ce qui n'était arrivé qu'une.
--
-- Ce que pose cette migration : la ligne de l'invitation est verrouillée (`for update`) avant que son
-- état soit jugé. La seconde demande attend la première, relit « acceptée » et reçoit le refus nommé
-- `refus.invitation.expiree`, comme un lien rejoué plus tard. Une invitation que la politique de lecture
-- ne montre plus (elle n'est plus ouverte) est jugée de même : introuvable sous verrou = expirée, jamais
-- « en attente » par défaut. Rien d'autre ne change dans les deux
-- fonctions (réécrites à partir de leur définition en vigueur, une seule substitution chacune).
-- _Gardé par_ apps/api/src/le-double-clic-d-une-invitation-n-en-accepte-qu-une.test.ts.

begin;

do $$
declare
  v_def text;
  v_neuf text;
  v_declare text := E'  v_cabinet text;\nbegin';
  v_etat text := E'  if app.statut_invitation(v.accepted_at, v.revoked_at, v.expires_at) <> ''en_attente'' then';
  v_lecture text := E'where token_hash = encode(sha256(convert_to(coalesce(p_jeton, ''''), ''UTF8'')), ''hex'');';
begin
  -- 1. La comptabilité qui accepte le mandat d'une société.
  v_def := pg_get_functiondef('public.comptabilite_invitation_accepter(text,uuid,uuid)'::regprocedure);
  if position('for update' in v_def) = 0 then
    if position(v_declare in v_def) = 0 or position(v_etat in v_def) = 0 then
      raise exception 'comptabilite_invitation_accepter n''a pas la forme attendue';
    end if;
    v_neuf := replace(v_def, v_declare,
                      E'  v_cabinet text;\n  v_accepted timestamptz;\n  v_revoked timestamptz;\nbegin');
    v_neuf := replace(v_neuf, v_etat,
      E'  -- Le verrou : une seconde demande attend la première, puis relit l''état.\n'
      || E'  select i.accepted_at, i.revoked_at into v_accepted, v_revoked\n'
      || E'    from identity.invitations i where i.id = v.id for update;\n'
      || E'  if not found then\n'
      || E'    raise exception ''refus.invitation.expiree'' using errcode = ''22023'';\n'
      || E'  end if;\n'
      || E'  if app.statut_invitation(v_accepted, v_revoked, v.expires_at) <> ''en_attente'' then');
    execute v_neuf;
  end if;

  -- 2. La personne qui rejoint un dossier par son lien.
  v_def := pg_get_functiondef('public.invitation_par_lien_accepter(text)'::regprocedure);
  if position('for update' in v_def) = 0 then
    if position(v_lecture in v_def) = 0 then
      raise exception 'invitation_par_lien_accepter n''a pas la forme attendue';
    end if;
    execute replace(v_def, v_lecture, replace(v_lecture, ';', ' for update;'));
  end if;
end
$$;

commit;
