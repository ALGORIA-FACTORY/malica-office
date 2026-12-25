-- Chaque lecture terminée est relue par les règles de sa grille.
--
-- Le moteur (`packages/socle/src/engines/regles-de-grille`) relit les champs inscrits par le sudoku et
-- rend, pour chaque règle : respectée, contredite, sans objet, ou non évaluable avec sa raison ; pour
-- chaque champ attendu : lu, illisible, manquant. Il SIGNALE : aucun statut ne change, rien ne bloque.
--
--   capture.controles_de_grille             un contrôle par ligne, en écriture seule ; ni montant ni nom,
--                                           seulement des codes de règle, de champ et de raison
--   public.capture_controle_de_grille_inscrire   la porte, réservée au serveur
--   plateforme.piece_parcours               rend aussi le dernier contrôle, à la tour seulement
--
-- Gardé par apps/api/src/regles-de-grille/chaque-lecture-est-controlee.test.ts.

begin;

create table capture.controles_de_grille (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations(id) on delete cascade,
  piece_id    uuid not null references capture.pieces(id) on delete cascade,
  lecture_id  uuid not null,
  grille_id   uuid not null references ref.grilles(id),
  jour        date not null,
  comptes     jsonb not null check (jsonb_typeof(comptes) = 'object'),
  constats    jsonb not null check (jsonb_typeof(constats) = 'array'),
  created_at  timestamptz not null default clock_timestamp()
);
create index controles_de_grille_piece_idx on capture.controles_de_grille (piece_id, created_at desc);
create index controles_de_grille_tenant_idx on capture.controles_de_grille (tenant_id, created_at desc);
create index controles_de_grille_grille_id_fk_idx on capture.controles_de_grille (grille_id);

select app.enable_tenant_rls('capture', 'controles_de_grille', false, true);
drop policy capture_controles_de_grille_sel on capture.controles_de_grille;
create policy capture_controles_de_grille_sel on capture.controles_de_grille
  for select to authenticated
  using ((tenant_id in (select app.member_orgs())
          or tenant_id in (select app.engaged_orgs())
          or app.plateforme_requise(tenant_id))
         and app.piece_lisible(piece_id));
revoke insert, update, delete on table capture.controles_de_grille from authenticated;

drop trigger capture_controles_de_grille_no_upd on capture.controles_de_grille;
create trigger capture_controles_de_grille_no_upd
  before update or delete on capture.controles_de_grille
  for each row execute function app.deny_mutation_hors_effacement_de_piece();
create trigger controles_de_grille_origine_serveur
  before insert on capture.controles_de_grille
  for each row execute function app.exiger_origine_serveur();
create trigger pas_de_geste_sur_une_version_precedente
  before insert on capture.controles_de_grille
  for each row execute function app.pas_de_geste_sur_une_version_precedente();
create trigger service_sur_sa_piece
  before insert or delete or update on capture.controles_de_grille
  for each row execute function app.service_sur_sa_piece('piece_id');
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or delete or update on capture.controles_de_grille
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
comment on table capture.controles_de_grille is
  'Ce que les règles de la grille disent d''une lecture terminée : des comptes et des codes, aucune valeur '
  'lue. Signale sans bloquer. Écriture seule (R7) ; la ligne la plus récente fait foi.';

-- Chercher les pièces liées par un numéro : les champs d'une grille dans un dossier.
create index champs_lus_tenant_grille_champ_idx
  on capture.champs_lus (tenant_id, grille_code, champ_code);

create function public.capture_controle_de_grille_inscrire(
  p_piece uuid, p_lecture uuid, p_jour date, p_comptes jsonb, p_constats jsonb)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if not app.piece_modifiable(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  insert into capture.controles_de_grille
    (tenant_id, piece_id, lecture_id, grille_id, jour, comptes, constats)
  select c.tenant_id, c.piece_id, c.lecture_id, c.grille_id, p_jour, p_comptes, p_constats
    from capture.champs_lus c
   where c.piece_id = p_piece and c.lecture_id = p_lecture and c.grille_id is not null
   limit 1
  returning id into v_id;
  if v_id is null then
    raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
  end if;
  return v_id;
end
$$;
alter function public.capture_controle_de_grille_inscrire(uuid, uuid, date, jsonb, jsonb) owner to portier;
revoke all on function public.capture_controle_de_grille_inscrire(uuid, uuid, date, jsonb, jsonb)
  from public, anon;
grant execute on function public.capture_controle_de_grille_inscrire(uuid, uuid, date, jsonb, jsonb)
  to authenticated;
grant insert on table capture.controles_de_grille to portier;

create or replace function plateforme.piece_parcours(p_reference text, p_motif text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_ref    text := lower(btrim(coalesce(p_reference, '')));
  v_nombre integer;
  v_piece  record;
  v_etapes jsonb;
  v_controle jsonb;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if length(btrim(coalesce(p_motif, ''))) = 0 then
    raise exception 'refus.motif.a_dire' using errcode = '22023';
  end if;
  -- L'identifiant entier, ou son début (huit caractères au moins).
  if v_ref !~ '^[0-9a-f][0-9a-f-]{7,35}$' then
    raise exception 'refus.saisie.mal_formee' using errcode = '22023';
  end if;
  -- L'espace privé d'une personne ne se consulte pas, même par son parcours.
  select count(*) into v_nombre
    from (select 1 from capture.pieces p
           where p.id >= rpad(v_ref, 36, substr('00000000-0000-0000-0000-000000000000', length(v_ref) + 1))::uuid
             and p.id <= rpad(v_ref, 36, substr('ffffffff-ffff-ffff-ffff-ffffffffffff', length(v_ref) + 1))::uuid
             and p.vis <> 'personnel'::app.vis_t
           limit 2) x;
  if v_nombre = 0 then
    raise exception 'refus.introuvable.piece' using errcode = 'no_data_found';
  end if;
  if v_nombre > 1 then
    raise exception 'refus.piece.reference_ambigue' using errcode = '22023';
  end if;
  select p.id, p.tenant_id, p.created_at, p.status, coalesce(p.document_kind, p.type_declare) as type,
         p.page_count, o.name as societe
    into v_piece
    from capture.pieces p
    join identity.organizations o on o.id = p.tenant_id
   where p.id >= rpad(v_ref, 36, substr('00000000-0000-0000-0000-000000000000', length(v_ref) + 1))::uuid
     and p.id <= rpad(v_ref, 36, substr('ffffffff-ffff-ffff-ffff-ffffffffffff', length(v_ref) + 1))::uuid
     and p.vis <> 'personnel'::app.vis_t;

  perform app.journaliser_la_tour('piece.parcours_consulte',
    jsonb_build_object('organisation', v_piece.tenant_id, 'piece', v_piece.id, 'motif', btrim(p_motif)));

  -- Le détail se réduit aux codes : une valeur qui porte un chiffre (montant, date, identifiant) ne sort pas.
  select coalesce(jsonb_agg(jsonb_build_object(
           'le', d.debut, 'etape', d.etape, 'issue', d.issue, 'duree_ms', d.duree_ms,
           'repetitions', d.repetitions, 'code', d.code) order by d.debut, d.evenement_id), '[]'::jsonb)
    into v_etapes
    from (select c.debut, c.evenement_id, c.etape, c.issue, c.duree_ms, c.repetitions,
                 (select c.detail ->> k.cle
                    from unnest(array['code_refus', 'incoherence', 'raison', 'motif', 'etat', 'statut'])
                         with ordinality k(cle, rang)
                   where c.detail ->> k.cle ~ '^[a-z][a-z_.]{1,79}$'
                   order by k.rang limit 1) as code
            from observabilite.diagnostic_piece(v_piece.id) c
           where c.piece_id = v_piece.id or c.piece_id is null) d;

  -- Le dernier contrôle des règles de la grille : des comptes et des codes, jamais une valeur lue. Une
  -- pièce que quelqu'un a corrigée depuis le dit : sa parole l'emporte sur ce que le moteur signalait.
  select jsonb_build_object(
           'le', c.created_at, 'grille', g.nom, 'comptes', c.comptes,
           'corrigee', exists (select 1 from capture.precisions x
                                where x.piece_id = c.piece_id and x.decided_at > c.created_at),
           'regles', coalesce((
              select jsonb_agg(jsonb_build_object('code', r.code, 'texte', r.regle) order by r.code)
                from jsonb_array_elements(c.constats) k
                join ref.grille_preuves r on r.grille_id = c.grille_id and r.code = k ->> 'code'
               where k ->> 'genre' = 'regle' and k ->> 'issue' = 'contredite'), '[]'::jsonb),
           'champs', coalesce((
              select jsonb_agg(jsonb_build_object('code', f.code, 'libelle', f.libelle,
                                                  'issue', k ->> 'issue') order by f.code)
                from jsonb_array_elements(c.constats) k
                join ref.grille_champs f on f.grille_id = c.grille_id and f.code = k ->> 'code'
               where k ->> 'genre' = 'champ' and k ->> 'issue' in ('manquant', 'illisible')), '[]'::jsonb))
    into v_controle
    from capture.controles_de_grille c
    join ref.grilles g on g.id = c.grille_id
   where c.piece_id = v_piece.id
   order by c.created_at desc limit 1;

  return jsonb_build_object(
    'piece', jsonb_build_object('id', v_piece.id, 'societe', v_piece.societe, 'type', v_piece.type,
                                'deposee_le', v_piece.created_at, 'etat', v_piece.status,
                                'pages', v_piece.page_count),
    'etapes', v_etapes,
    'controle', v_controle);
end
$$;

commit;
