-- ======================================================================
--  Une pièce ne reçoit qu'UNE première lecture, même si deux serveurs la lisent.
--
--  La porte vérifiait « pas encore lue » puis inscrivait, sans verrou : deux
--  lectures menées en même temps (la file d'un côté, la fiche de l'autre, sur
--  deux instances) passaient toutes deux le contrôle et laissaient deux
--  extractions. Le verrou de transaction, par pièce, les met l'une après
--  l'autre : la seconde voit la première et est refusée (R7).
--  Une lecture VIDE se relit toujours (`app.lecture_sans_valeur`, migration
--  681000) : la porte est reprise de cette définition, le verrou en plus.
-- ======================================================================

begin;

create or replace function public.capture_read_persist(
  p_piece uuid, p_tokens jsonb, p_contract text, p_extract jsonb, p_citations jsonb,
  p_flags jsonb default '[]'::jsonb, p_mode text default null::text,
  p_confiance jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
begin
  if not exists (select 1 from capture.pieces where id = p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_piece::text || ':premiere_lecture', 0));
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

commit;
