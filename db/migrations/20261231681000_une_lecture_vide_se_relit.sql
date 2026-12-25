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
-- La relecture ne se décompte pas : `public.lecture_verdict` la dit déjà gratuite. Elle se borne
-- donc autrement : au plus `lecture.relectures_par_jour_max` lectures d'une même pièce en
-- vingt-quatre heures. 5 : défaut livré (R10). Atteinte, la demande est refusée avec son motif ;
-- réglage absent : pas de relecture (R4, rien ne se suppose).
--
-- REJEU (R11) : date de validité en littéral.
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

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.relectures_par_jour_max', null, 5,
       'Convention technique de lecture (25 décembre 2026) — lectures au plus d''une même pièce en '
       'vingt-quatre heures, quand la lecture n''a rien trouvé',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

do $$
begin
  if not exists (select 1 from ref.socle_params where code = 'lecture.relectures_par_jour_max') then
    raise exception 'lecture.relectures_par_jour_max : le pack tunisien est introuvable';
  end if;
end $$;

create or replace function app.relectures_du_jour_atteintes(p_piece uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  return coalesce(
    (select count(*) from capture.extractions x
      where x.piece_id = p_piece and x.created_at > now() - interval '24 hours')
    >= (select s.value_num from ref.socle_params s
         where s.pack_version_id = app.pack_de_la_piece(p_piece)
           and s.code = 'lecture.relectures_par_jour_max'
           and s.valid_from <= current_date
           and (s.valid_to is null or s.valid_to >= current_date)
         order by s.valid_from desc limit 1),
    true);
end
$function$;

comment on function app.relectures_du_jour_atteintes(uuid) is
  'La pièce a déjà reçu en vingt-quatre heures le nombre de lectures admis (lecture.relectures_par_jour_max).';

revoke all on function app.relectures_du_jour_atteintes(uuid) from public, anon;
grant execute on function app.relectures_du_jour_atteintes(uuid) to authenticated, portier;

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
  if exists (select 1 from capture.extractions where piece_id = p_piece) then
    if not app.lecture_sans_valeur(p_piece) then
      return jsonb_build_object(
        'autorisee', false, 'motif', 'piece_deja_lue',
        'restantes', null, 'droit', null);
    end if;
    -- Vide, elle se relit, mais pas sans fin : chaque lecture peut appeler un modèle payant.
    if app.relectures_du_jour_atteintes(p_piece) then
      return jsonb_build_object(
        'autorisee', false, 'motif', 'relectures_du_jour',
        'restantes', null, 'droit', null);
    end if;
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
