-- Une pièce que le contrôle automatique n'a pas vue ne passe au journal que contrôlée par la
-- comptabilité (28 décembre 2026).
--
-- Le moteur de lecture peut tomber sur une facture qu'un modèle a désignée : la lecture reste
-- utilisable, et porte le drapeau `moteur.non_execute`, écrit avec elle. Son écriture se propose
-- et s'affiche ; elle ne s'inscrit qu'après « J'ai contrôlé cette pièce », dit par qui supervise le
-- dossier, sur cette pièce seule. Ici, à l'inscription elle-même : quelle que soit la porte, un
-- traitement automatique ou un lot ne la contourne pas. Les autres contrôles restent les mêmes.
--
-- Le geste est un fait consigné (`public.fait_consigner`, `audit.event_log`) : qui, quand, sur
-- quelle pièce. Il vaut pour la lecture qu'il a contrôlée ; une lecture suivante, non contrôlée
-- elle aussi, redemande le geste. Une relecture que le moteur a contrôlée le lève.
--
-- La tour apprend la panne par le journal des pannes (`audit.journal_client`, `tour.pannes`), dans
-- la transaction de la lecture. La relecture de nuit n'y écrit pas (`service_hors_perimetre`), et
-- n'inscrit jamais une lecture que le moteur n'a pas contrôlée : son travail finit en erreur, que
-- la tour compte déjà. La pièce y est nommée par son identifiant, avec le nom de l'erreur ; aucune valeur lue n'y va.
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

insert into ref.faits_consignables (action, object_schema, object_table, garde, sort_order) values
  ('piece.controlee', 'capture', 'pieces', 'superviseur', 40)
on conflict (action) do nothing;

/* La dernière lecture de la pièce attend-elle le contrôle d'une personne ? Interne : sans garde. */
create or replace function app.lecture_a_controler(p_piece uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select coalesce((
    select x.flags @> '[{"code": "moteur.non_execute"}]'::jsonb
           -- le moteur a depuis inscrit ce qu'il lit de la pièce (un type choisi au crayon)
           and not exists (select 1 from capture.champs_lus l
                            where l.piece_id = x.piece_id and l.created_at > x.created_at)
           and not exists (select 1 from audit.event_log e
                            where e.object_id = x.piece_id and e.action = 'piece.controlee'
                              and e.at >= x.created_at)
      from capture.extractions x
     where x.piece_id = app.version_courante(p_piece)
     order by x.created_at desc, x.id desc
     limit 1), false)
$$;
revoke all on function app.lecture_a_controler(uuid) from public;

/* La même question, posée par une personne sur une pièce qu'elle lit. */
create or replace function app.piece_non_controlee(p_piece uuid)
returns boolean
language sql
stable security definer
set search_path to ''
as $$
  select app.piece_lisible(p_piece) and app.lecture_a_controler(p_piece)
$$;
revoke all on function app.piece_non_controlee(uuid) from public;
grant execute on function app.piece_non_controlee(uuid) to authenticated, portier;

create or replace function app.une_piece_non_controlee_ne_s_inscrit_pas()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.nature = 'piece' and new.reverses_id is null and new.piece_id is not null
     and new.status = 'booked' and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and app.lecture_a_controler(new.piece_id) then
    raise exception 'refus.ecriture.piece_non_controlee' using errcode = 'check_violation';
  end if;
  return new;
end
$$;
revoke all on function app.une_piece_non_controlee_ne_s_inscrit_pas() from public;

drop trigger if exists une_piece_non_controlee_ne_s_inscrit_pas on socle.ecritures;
create trigger une_piece_non_controlee_ne_s_inscrit_pas
  before insert or update of status on socle.ecritures
  for each row execute function app.une_piece_non_controlee_ne_s_inscrit_pas();

create or replace function app.une_lecture_non_controlee_se_dit_a_la_tour()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  insert into audit.journal_client (tenant_id, acteur, ou, message, plateforme)
  select new.tenant_id, coalesce(auth.uid(), p.created_by), 'lecture/moteur',
         format('Le moteur de lecture est tombé deux fois (%s) : pièce %s à contrôler par une personne.',
                coalesce(f.drapeau ->> 'detail', 'erreur inconnue'), new.piece_id), 'serveur'
    from capture.pieces p
    cross join lateral (select e.drapeau from jsonb_array_elements(new.flags) e(drapeau)
                         where e.drapeau ->> 'code' = 'moteur.non_execute' limit 1) f
   where p.id = new.piece_id;
  return null;
end
$$;
revoke all on function app.une_lecture_non_controlee_se_dit_a_la_tour() from public;

drop trigger if exists une_lecture_non_controlee_se_dit_a_la_tour on capture.extractions;
create trigger une_lecture_non_controlee_se_dit_a_la_tour
  after insert on capture.extractions
  for each row when (new.flags @> '[{"code": "moteur.non_execute"}]'::jsonb)
  execute function app.une_lecture_non_controlee_se_dit_a_la_tour();

commit;
