-- ======================================================================
--  Une lecture qui échoue se relance, mais pas sans fin.
--
--  `lecture.relectures_par_jour_max` bornait les lectures terminées mais vides,
--  en comptant `capture.extractions`. Un échec n'y laisse pas de ligne : une
--  pièce qui échoue pouvait donc se relancer sans limite, et chaque essai peut
--  appeler un modèle payant.
--
--  Même réglage, même motif, une seule règle : on compte les lectures inscrites
--  ET les travaux de lecture finis en échec, sur vingt-quatre heures. Un travail
--  REFUSÉ ne compte pas : le refus tombe avant tout appel de modèle. Un travail
--  compte une fois, quel que soit le nombre de ses tentatives, que
--  `fabrique.seuil.travail.tentatives_max` borne déjà.
--
--  Sans aucune lecture ni aucun échec, rien n'est atteint : une première lecture
--  ne se refuse jamais ici, même si le réglage manque.
-- ======================================================================

begin;

create or replace function app.relectures_du_jour_atteintes(p_piece uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_faites bigint;
begin
  if not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;

  select (select count(*) from capture.extractions x
           where x.piece_id = p_piece and x.created_at > now() - interval '24 hours')
       + (select count(*)
            from fabrique.etat_des_travaux_v e
            join fabrique.travaux t on t.id = e.travail_id
           where t.piece_id = p_piece and t.nature = 'lecture_piece'
             and e.etat in ('epuise', 'en_erreur')
             and t.demande_le > now() - interval '24 hours')
    into v_faites;
  if v_faites = 0 then
    return false;
  end if;

  return coalesce(
    v_faites >= (select s.value_num from ref.socle_params s
                  where s.pack_version_id = app.pack_de_la_piece(p_piece)
                    and s.code = 'lecture.relectures_par_jour_max'
                    and s.valid_from <= current_date
                    and (s.valid_to is null or s.valid_to >= current_date)
                  order by s.valid_from desc limit 1),
    true);
end
$function$;

comment on function app.relectures_du_jour_atteintes(uuid) is
  'La pièce a déjà reçu en vingt-quatre heures le nombre de lectures admis, échecs compris (lecture.relectures_par_jour_max).';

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

  -- Vide ou ratée, elle se relit, mais pas sans fin : chaque lecture peut appeler un modèle payant.
  if app.relectures_du_jour_atteintes(p_piece) then
    return jsonb_build_object(
      'autorisee', false, 'motif', 'relectures_du_jour',
      'restantes', null, 'droit', null);
  end if;

  return public.lecture_verdict(p_piece);
end
$function$;

commit;
