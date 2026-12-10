-- Une pièce porte une note courte, écrite par la personne (décision du dirigeant, 9 décembre 2026).
--
-- ================================================================== CE QU'ELLE EST
--
-- Quelques mots facultatifs, posés AVANT le geste du circuit (transmettre, classer, garder en
-- privé) : « payé en espèces », « à rapprocher du devis de mars ». Après le geste, l'écran la
-- montre en lecture seule au-dessus de la carte du résultat.
--
--   - La note suit la pièce : elle se lit exactement comme la pièce se lit (`app.piece_lisible`).
--     Privée : son auteur seul ; dans la société : la société ; transmise : le comptable aussi.
--   - Elle se FIGE dès que la pièce est transmise (`vis = 'partage'`) : le comptable lit ce que la
--     personne a écrit en l'envoyant, et rien ne change sous ses yeux.
--   - Elle n'est donnée à AUCUN modèle : aucune lecture, aucun outil de l'assistant, aucun
--     relecteur de nuit ne la lit (le compte de service est hors périmètre, comme pour les
--     rangements privés, `20261203090000`).
--   - Sa longueur maximale est un réglage de la plateforme (`plateforme.reglages_note_de_piece`),
--     daté, jamais réécrit : la dernière décision vaut. Aucune longueur n'est écrite dans le code.
--     Aucun écran de la Tour ne la règle encore : une nouvelle décision s'ajoute par une migration
--     (une ligne datée, motivée) — pas de porte sans appelant (`aucune porte morte`).
--
-- Une porte (`public.piece_note_ecrire`, rôle `portier`, security definer) écrit, efface et
-- journalise (`audit.event_log`, `piece.note_ecrite` / `piece.note_effacee`) ; aucun client
-- n'écrit la table. Additif : aucune table existante ne change.
--
-- REJEU (R11) : la valeur de départ est datée en littéral.
--
-- _Gardé par_ apps/api/src/une-piece-porte-sa-note.test.ts.

begin;

-- --- 1. Le réglage : la longueur maximale, à la Tour ------------------------------------------

create table plateforme.reglages_note_de_piece (
  id           uuid primary key default gen_random_uuid(),
  longueur_max integer not null check (longueur_max between 1 and 2000),
  motif        text not null check (length(btrim(motif)) > 0),
  decide_par   uuid references auth.users (id),
  decide_le    timestamptz not null default now()
);

comment on table plateforme.reglages_note_de_piece is
  'La longueur maximale (en caractères) de la note qu''une personne pose sur une pièce. La dernière '
  'décision de la Tour vaut ; une décision ne se réécrit pas.';

alter table plateforme.reglages_note_de_piece enable row level security;
alter table plateforme.reglages_note_de_piece force row level security;
revoke all on table plateforme.reglages_note_de_piece from public, anon;
grant select on table plateforme.reglages_note_de_piece to authenticated;
create policy reglages_note_de_piece_lire on plateforme.reglages_note_de_piece
  for select to authenticated using ((select app.is_platform()));
create trigger reglages_note_de_piece_ne_se_reecrivent_pas
  before update or delete on plateforme.reglages_note_de_piece
  for each row execute function app.deny_mutation();

insert into plateforme.reglages_note_de_piece (longueur_max, motif, decide_par, decide_le)
values (280,
        'Valeur de départ du 9 décembre 2026 : une note courte, de la taille d''un message. '
        'À revoir après les premiers usages observés.',
        null, timestamptz '2026-12-09 00:00:00+00');

/* La longueur en vigueur : la contrainte de la porte, l'API et l'écran lisent la même. */
create function app.note_de_piece_longueur_max()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select r.longueur_max
    from plateforme.reglages_note_de_piece r
   order by r.decide_le desc, r.id desc
   limit 1
$$;

revoke all on function app.note_de_piece_longueur_max() from public, anon;
grant execute on function app.note_de_piece_longueur_max() to authenticated;

-- --- 2. La note ---------------------------------------------------------------------------------

create table capture.notes_de_piece (
  piece_id   uuid primary key references capture.pieces (id) on delete cascade,
  tenant_id  uuid not null references identity.organizations (id) on delete cascade,
  texte      text not null check (char_length(btrim(texte)) > 0),
  ecrite_par uuid not null default auth.uid() references auth.users (id),
  ecrite_le  timestamptz not null default now()
);
create index notes_de_piece_tenant_idx on capture.notes_de_piece (tenant_id, piece_id);

comment on table capture.notes_de_piece is
  'La note courte qu''une personne pose sur une pièce. Lue comme la pièce (`app.piece_lisible`), '
  'figée dès que la pièce est transmise, jamais donnée à un modèle. Écrite par '
  '`public.piece_note_ecrire` seule.';

alter table capture.notes_de_piece enable row level security;
alter table capture.notes_de_piece force row level security;
revoke all on table capture.notes_de_piece from public, anon, authenticated;
grant select on table capture.notes_de_piece to authenticated;
grant insert, update, delete on table capture.notes_de_piece to portier;

-- Cadrée sur le dossier (la société, ou le cabinet engagé), puis exactement comme la pièce se lit.
create policy notes_de_piece_sel on capture.notes_de_piece
  for select to authenticated
  using ((tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()))
         and app.piece_lisible(piece_id));
create policy notes_de_piece_ins on capture.notes_de_piece
  for insert to authenticated
  with check (tenant_id in (select app.member_orgs()) and ecrite_par = (select auth.uid()));
create policy notes_de_piece_upd on capture.notes_de_piece
  for update to authenticated
  using (tenant_id in (select app.member_orgs()))
  with check (tenant_id in (select app.member_orgs()) and ecrite_par = (select auth.uid()));
create policy notes_de_piece_del on capture.notes_de_piece
  for delete to authenticated using (tenant_id in (select app.member_orgs()));

-- Aucun compte de service (le relecteur de nuit, un modèle) ne la lit ni ne l'écrit.
create trigger service_hors_perimetre before insert or update or delete on capture.notes_de_piece
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on capture.notes_de_piece as restrictive for select
  to authenticated using ((select app.service()) is null);

/*
 * La note se change-t-elle encore ? Une pièce que l'appelant lit, d'une société dont il est
 * membre, qui n'est ni transmise (`partage`), ni archivée, ni remplacée par une nouvelle photo.
 * L'écran et la porte lisent la même règle.
 */
create function app.note_de_piece_modifiable(p_piece uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from capture.pieces p
     where p.id = p_piece
       and p.vis in ('personnel'::app.vis_t, 'entite'::app.vis_t)
       and p.archivee_le is null
       and app.version_courante(p.id) = p.id
       and p.tenant_id in (select app.member_orgs())
       and app.piece_lisible(p.id))
$$;

revoke all on function app.note_de_piece_modifiable(uuid) from public, anon;
grant execute on function app.note_de_piece_modifiable(uuid) to authenticated;

-- --- 3. La porte --------------------------------------------------------------------------------

create function public.piece_note_ecrire(p_piece uuid, p_texte text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_texte  text := nullif(btrim(coalesce(p_texte, '')), '');
  v_tenant uuid;
  v_vis    app.vis_t;
  v_avant  boolean;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  select p.tenant_id, p.vis into v_tenant, v_vis
    from capture.pieces p
   where p.id = p_piece and app.piece_lisible(p.id) and p.tenant_id in (select app.member_orgs());
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.note_de_piece_modifiable(p_piece) then
    raise exception 'refus.note.figee' using errcode = '22023';
  end if;
  if v_texte is not null and char_length(v_texte) > app.note_de_piece_longueur_max() then
    raise exception 'refus.note.trop_longue' using errcode = '22023';
  end if;

  v_avant := exists (select 1 from capture.notes_de_piece n where n.piece_id = p_piece);
  if v_texte is null then
    -- Une note vidée s'efface : il n'y a plus rien à lire.
    delete from capture.notes_de_piece where piece_id = p_piece;
    if v_avant then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                                   object_id, payload)
      values (v_tenant, auth.uid(), 'piece.note_effacee', 'capture', 'pieces', p_piece,
              jsonb_build_object('vis', v_vis));
    end if;
    return jsonb_build_object('pieceId', p_piece, 'texte', null, 'ecriteLe', null);
  end if;

  insert into capture.notes_de_piece (piece_id, tenant_id, texte, ecrite_par)
  values (p_piece, v_tenant, v_texte, auth.uid())
  on conflict (piece_id) do update
     set texte = excluded.texte, ecrite_par = excluded.ecrite_par, ecrite_le = now();
  -- Le texte n'entre pas au journal : il suit la pièce, et le journal ne la suit pas.
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.note_ecrite', 'capture', 'pieces', p_piece,
          jsonb_build_object('vis', v_vis, 'longueur', char_length(v_texte),
                             'remplace', v_avant));
  return (select jsonb_build_object('pieceId', n.piece_id, 'texte', n.texte,
                                    'ecriteLe', n.ecrite_le)
            from capture.notes_de_piece n where n.piece_id = p_piece);
end
$$;

comment on function public.piece_note_ecrire(uuid, text) is
  'Écrit, remplace ou (vide) efface la note d''une pièce, tant qu''elle n''est pas transmise. '
  'Bornée par le réglage de la Tour, journalisée sans son texte.';

alter function public.piece_note_ecrire(uuid, text) owner to portier;
revoke all on function public.piece_note_ecrire(uuid, text) from public, anon;
grant execute on function public.piece_note_ecrire(uuid, text) to authenticated;

commit;
