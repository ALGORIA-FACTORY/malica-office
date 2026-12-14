-- Une pièce se classe sans écriture.
--
-- Constat (13 décembre 2026, maquette validée de l'espace comptabilité) : un document qui ne
-- porte pas d'écriture (un relevé, un contrat, un courrier) restait « à traiter » dans la file
-- du cabinet. Le comptable n'avait que deux gestes : saisir une écriture qu'il ne voulait pas,
-- ou retourner au client un document qui n'avait rien de faux.
--
-- Règle : « Pas d'écriture » classe le document sous un type qui ne porte pas d'écriture, et
-- la pièce sort de la file, prise en charge (« Classée »). Une écriture reste possible après :
-- l'écriture prise en charge passe alors avant le classement.
--
-- Ce que ce fichier pose :
--   1. `capture.classements` : le classement, en ajout seul, daté et signé.
--   2. La porte `public.piece_classer_sans_ecriture` : à qui prépare le dossier ; le type doit
--      être proposé et ne pas porter d'écriture ; aucune écriture prise en charge ne vit. Elle
--      établit le type (une précision datée, confirmée) et s'inscrit au journal d'audit.
--   3. `app.suivi_de_la_piece` dit « classee » quand aucune écriture n'est prise en charge.

begin;

-- --- 1. Le classement ---------------------------------------------------------------------------

create table capture.classements (
  id             uuid primary key default gen_random_uuid(),
  -- La société de la pièce ; le cabinet qui l'a classée.
  tenant_id      uuid not null references identity.organizations (id),
  cabinet_org_id uuid not null references identity.organizations (id),
  piece_id       uuid not null references capture.pieces (id),
  document_kind  text not null references ref.document_types (code),
  classe_par     uuid not null default auth.uid(),
  par_nom        text,
  classe_le      timestamptz not null default clock_timestamp()
);

comment on table capture.classements is
  'Une pièce classée sans écriture par le cabinet, sous un type qui ne porte pas d''écriture, '
  'en ajout seul (13 décembre 2026). Écrit par public.piece_classer_sans_ecriture.';

create index classements_piece_idx on capture.classements (piece_id, classe_le desc);
create index classements_tenant_idx on capture.classements (tenant_id);
create index classements_cabinet_idx on capture.classements (cabinet_org_id);
create index classements_type_idx on capture.classements (document_kind);

create trigger classements_ajout_seulement
  before update or delete on capture.classements
  for each row execute function app.deny_mutation();

alter table capture.classements enable row level security;
alter table capture.classements force row level security;
revoke all on table capture.classements from public, anon;
grant select on table capture.classements to authenticated;
create policy classements_sel on capture.classements
  for select to authenticated
  using (app.piece_lisible(piece_id) or (select app.is_platform()));
create trigger service_hors_perimetre before insert or update or delete
  on capture.classements
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on capture.classements as restrictive
  for select to authenticated using ((select app.service()) is null);
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on capture.classements
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

-- --- 2. La porte --------------------------------------------------------------------------------

-- Comme les autres gestes du cabinet sur une pièce de la société (`piece_type_etabli_par_le_cabinet`,
-- `piece_retourner`), la porte n'est pas au portier : les politiques de la pièce et de ses
-- précisions sont celles de la société. Elle fait elle-même chacun de ses contrôles.
create or replace function public.piece_classer_sans_ecriture(p_piece uuid, p_type text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant  uuid;
  v_vis     app.vis_t;
  v_status  text;
  v_avant   text;
  v_cabinet uuid;
  v_id      uuid;
begin
  select tenant_id, vis, status, document_kind into v_tenant, v_vis, v_status, v_avant
    from capture.pieces where id = p_piece for update;
  if v_tenant is null or v_vis <> 'partage'::app.vis_t or not app.piece_lisible(p_piece) then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  if not app.prepare_le_dossier(v_tenant) then
    raise exception 'refus.classement.reserve' using errcode = '42501';
  end if;
  if exists (select 1 from capture.remplacements r where r.piece_id = p_piece) then
    raise exception 'refus.piece.remplacee' using errcode = 'check_violation';
  end if;
  if v_status not in ('capturee', 'lue', 'retournee') then
    raise exception 'refus.precision.engagee' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from ref.document_types d
                  where d.code = p_type and not d.porte_ecriture
                    and (d.propose_a_la_capture or d.propose_en_correction)) then
    raise exception '%', app.refus_avec_valeurs('refus.classement.type', 'type', coalesce(p_type, ''))
      using errcode = 'check_violation';
  end if;
  -- Une écriture prise en charge vit : le suivi le dit (validée ou forcée).
  if exists (select 1 from app.suivi_de_la_piece(p_piece) s
              where s.prise in ('validee', 'forcee')) then
    raise exception 'refus.classement.ecriture' using errcode = 'check_violation';
  end if;

  -- Le cabinet qui classe : celui dont l'appelant est membre et qui tient le dossier ; le
  -- comptable interne classe pour la société elle-même.
  select e.cabinet_org_id into v_cabinet
    from identity.engagements e
   where e.pme_org_id = v_tenant
     and app.engagement_en_vigueur(e.status, e.starts_on, e.ends_on)
     and e.cabinet_org_id in (select app.member_orgs())
   order by e.starts_on desc
   limit 1;
  v_cabinet := coalesce(v_cabinet, v_tenant);

  -- Le type, établi par le cabinet : une précision datée, comme pour le sens.
  if v_avant is distinct from p_type then
    insert into capture.precisions (tenant_id, piece_id, champ, valeur)
    values (v_tenant, p_piece, 'document_kind', p_type);
  end if;
  update capture.pieces
     set document_kind = p_type, document_kind_statut = 'confirme', updated_at = now()
   where id = p_piece;

  insert into capture.classements (tenant_id, cabinet_org_id, piece_id, document_kind, par_nom)
  values (v_tenant, v_cabinet, p_piece, p_type, app.nom_au_moment(auth.uid()))
  returning id into v_id;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, payload)
  values (v_tenant, auth.uid(), 'piece.classee', 'capture', 'classements', v_id,
          jsonb_build_object('piece', p_piece, 'type', p_type, 'avant', v_avant,
                             'cabinet', v_cabinet));
  return v_id;
end
$$;

revoke all on function public.piece_classer_sans_ecriture(uuid, text) from public, anon;
grant execute on function public.piece_classer_sans_ecriture(uuid, text) to authenticated;

-- --- 3. Le suivi dit « classée » ----------------------------------------------------------------

-- Repris à l'identique de sa dernière version, plus le classement quand aucune écriture
-- n'est prise en charge.
create or replace function app.suivi_de_la_piece(p_piece uuid)
returns table(envoyee_le timestamptz, vue_le timestamptz, vue_par text, corrigee_le timestamptz,
              prise_le timestamptz, prise text, prise_par text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
  v_vis    app.vis_t;
  v_client boolean;
  v_ecriture uuid;
  v_cabinet  uuid;
begin
  if not app.piece_lisible(p_piece) then
    return;
  end if;
  select tenant_id, vis into v_tenant, v_vis
    from capture.pieces where id = app.version_courante(p_piece);
  -- Client SEULEMENT : membre de la société sans superviser son dossier.
  v_client := v_tenant in (select app.member_orgs())
              and not app.prepare_le_dossier(v_tenant);

  if v_vis = 'partage'::app.vis_t then
    envoyee_le := app.dernier_envoi(p_piece);
  end if;

  select v.vue_le, o.name into vue_le, vue_par
    from capture.vues v
    join identity.organizations o on o.id = v.cabinet_org_id
   where v.piece_id = any(array(select app.versions_de_la_piece(p_piece)))
     -- La vue d'un propriétaire (lot 4) n'est pas celle du cabinet.
     and v.cabinet_org_id <> v.tenant_id
   order by v.vue_le desc
   limit 1;

  corrigee_le := app.corrigee_par_le_client(p_piece);

  -- La pièce est jugée lisible plus haut : pas une seconde fois.
  v_ecriture := app.ecriture_prise_en_charge_lue(p_piece);
  if v_ecriture is not null then
    select pc.tenant_id, pc.prise_le, pc.par_nom
      into v_cabinet, prise_le, prise_par
      from socle.prises_en_charge pc
     where pc.ecriture_id = v_ecriture
     order by pc.prise_le desc
     limit 1;
    select x.origine into prise from app.ecriture_prise_en_charge(v_cabinet, v_ecriture) x;
  else
    -- Sans écriture : le classement le plus récent, sur toutes les versions.
    select c.classe_le, c.par_nom, 'classee'
      into prise_le, prise_par, prise
      from capture.classements c
     where c.piece_id = any(array(select app.versions_de_la_piece(p_piece)))
     order by c.classe_le desc
     limit 1;
  end if;
  -- Le client lit « Prise en charge » ; le nom du comptable reste au cabinet.
  if v_client then
    prise_par := null;
  end if;

  return next;
end
$$;

commit;
