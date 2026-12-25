-- Une lecture vide se relit (25 décembre 2026).
--
-- POURQUOI. Une lecture peut aboutir sans rien trouver : ni émetteur, ni date, ni total. L'écran dit
-- alors « Rien n'a pu être lu » et propose « Relire ». Mais la pièce portait une lecture, donc la
-- base refusait la suivante (`piece_deja_lue`), et la file retrouvait le travail terminé : le bouton
-- ne lançait rien, et ne le disait pas.
--
-- LA RÈGLE. « Une pièce ne se lit qu'une fois » protège une lecture qui a trouvé quelque chose. Une
-- lecture vide n'a rien à protéger : elle se relit. R7 tient : la première reste inscrite, la
-- relecture s'AJOUTE et devient la dernière. Ce que la personne a précisé n'est pas touché (une
-- précision l'emporte toujours sur la lecture). Dès que la comptabilité s'est prononcée (écriture,
-- décision, exemple qualifié) ou que la pièce est chez elle, rien ne se relit.
--
-- La relecture ne se décompte pas : `public.lecture_verdict` la dit déjà gratuite.
--
-- `public.lecture_autorisee` et `public.capture_read_persist` sont reprises de leur dernière
-- définition, avec cette seule condition de plus.

create or replace function app.lecture_sans_valeur(p_piece uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_payload jsonb;
begin
  if not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  select x.payload into v_payload
    from capture.extractions x
   where x.piece_id = p_piece
   order by x.created_at desc, x.id desc
   limit 1;
  if v_payload is null then
    return false;
  end if;

  -- Les trois valeurs que l'écran regarde pour dire « rien n'a été lu » (`alerteDeLecture`).
  if v_payload ->> 'issuer' is not null
     or v_payload ->> 'document_date' is not null
     or v_payload #>> '{totals,ttc}' is not null then
    return false;
  end if;

  -- Un type hors facture porte les siennes dans les champs de sa grille.
  if exists (
    select 1
      from capture.champs_lus l
      join ref.grille_en_tete e on e.grille_code = l.grille_code and e.champ_code = l.champ_code
     where l.piece_id = p_piece and l.valeur is not null and l.rang is null
       and l.lecture_id = (select d.lecture_id from capture.champs_lus d
                            where d.piece_id = p_piece
                            order by d.created_at desc limit 1)
  ) then
    return false;
  end if;

  -- La comptabilité a la main : une relecture ne passe pas sous ce qu'elle a décidé.
  return not exists (select 1 from socle.ecritures w where w.piece_id = p_piece)
     and not exists (select 1 from capture.conformite c where c.piece_id = p_piece)
     and not exists (select 1 from fabrique.exemples f where f.piece_id = p_piece)
     and not exists (select 1 from capture.pieces p
                      where p.id = p_piece and p.transmise_le is not null);
end
$function$;

comment on function app.lecture_sans_valeur(uuid) is
  'La dernière lecture de la pièce n''a trouvé ni émetteur, ni date, ni total, et la comptabilité ne s''est pas prononcée : la pièce peut se relire.';

revoke all on function app.lecture_sans_valeur(uuid) from public, anon;
grant execute on function app.lecture_sans_valeur(uuid) to authenticated, portier;

create or replace function public.lecture_autorisee(p_piece uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  -- Une version précédente ne se lit plus : sa lecture ne s'inscrirait nulle
  -- part (elle est gelée), et le modèle serait payé pour rien. Refus définitif.
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    return jsonb_build_object(
      'autorisee', false, 'motif', 'piece_remplacee',
      'restantes', null, 'droit', null);
  end if;

  -- Une pièce déjà lue ne reçoit pas de seconde lecture : le dire ICI, avant
  -- le modèle, et non après l'avoir payé. Avant les licences : le refus ne
  -- dépend ni du forfait ni du plafond. Sauf si cette lecture n'a rien trouvé.
  if exists (select 1 from capture.extractions where piece_id = p_piece)
     and not app.lecture_sans_valeur(p_piece) then
    return jsonb_build_object(
      'autorisee', false, 'motif', 'piece_deja_lue',
      'restantes', null, 'droit', null);
  end if;

  return public.lecture_verdict(p_piece);
end
$function$;

create or replace function public.capture_read_persist(
  p_piece uuid, p_tokens jsonb, p_contract text, p_extract jsonb, p_citations jsonb,
  p_flags jsonb default '[]'::jsonb, p_mode text default null::text,
  p_confiance jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if not exists (select 1 from capture.pieces where id = p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- R7 : une lecture est un fait. On ne la remplace pas. Une lecture vide reste inscrite elle
  -- aussi ; la relecture s'ajoute après elle.
  if exists (select 1 from capture.extractions where piece_id = p_piece)
     and not app.lecture_sans_valeur(p_piece) then
    raise exception 'R7 : cette piece a deja ete lue — rephotographiez-la pour en creer une nouvelle'
      using errcode = 'restrict_violation';
  end if;
  return capture.lecture_inscrire(p_piece, p_tokens, p_contract, p_extract, p_citations,
                                  p_flags, p_mode, p_confiance, null);
end
$function$;
