-- Le timbre d'un avoir ne s'extourne jamais seul (décision du dirigeant, 13 décembre 2026).
--
-- ================================================================= LA RÈGLE
--
-- Code des droits d'enregistrement et de timbre, art. 117 et 119 : le droit de timbre est en
-- principe exigible à l'émission de la facture. Un avoir ne l'extourne donc jamais par défaut,
-- même lié à une facture d'origine qui en porte un. Le timbre se reconnaît par la base : le droit
-- PAR PIÈCE (`ref.fiscal_charges.basis = 'per_document'`), jamais par son code.
--
-- Un avoir qui imprime un timbre se propose SANS l'extourner, avec la réserve « timbre à
-- qualifier », un avertissement qui ne bloque pas « Valider » ; le cabinet le qualifie d'un bouton,
-- un fait daté à son nom :
--   - `commercial` : avoir commercial, le timbre n'est pas remboursé (pas d'extourne) ;
--   - `remboursement` : le fournisseur rembourse le timbre initial, justifié par l'avoir et
--     compris dans le net crédité (le droit au crédit) ;
--   - `extourne_technique` : véritable contre-passation technique, timbre compris (l'extourne,
--     quel que soit le réglage `avoirs.ecriture`) ;
--   - `nouveau_timbre` : un timbre nouveau, à la charge de l'acheteur (décision du dirigeant,
--     13 décembre 2026, 14 h 37) : le droit au débit de son compte (6654 à l'achat), le tiers
--     réduit d'autant ; le timbre de la facture d'origine reste.
--
-- LA CONCORDANCE (même décision) : le signe du timbre que la qualification suppose
-- (`signe_du_timbre` : +1 compris dans le net crédité, 0 hors du net, -1 retranché du net) doit
-- être celui du net que l'avoir imprime. Sinon, ou si le sens est ambigu, la proposition porte la
-- réserve « timbre discordant » : un avertissement, jamais un blocage (décision du dirigeant,
-- 15 h 15). Aucun montant n'est ajusté.
--
-- Les qualifications sont une donnée (`ref.qualifications_du_timbre_d_avoir`) : ce qu'elles
-- font à l'écriture s'y lit, jamais dans le code.
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- --- 1. Les qualifications ------------------------------------------------------------------------

create table ref.qualifications_du_timbre_d_avoir (
  code             text primary key check (code ~ '^[a-z_]+$'),
  ordre            smallint not null unique,
  -- Le timbre dans le net que l'avoir imprime, et donc dans l'écriture : +1 crédité (repris),
  -- 0 hors de l'écriture, -1 retranché du net (un nouveau timbre, au débit de son compte).
  signe_du_timbre  smallint not null check (signe_du_timbre in (-1, 0, 1)),
  -- L'écriture est l'extourne de la facture, quel que soit `avoirs.ecriture`.
  impose_l_extourne boolean not null,
  legal_reference  text not null check (length(btrim(legal_reference)) > 0),
  check (not impose_l_extourne or signe_du_timbre = 1)
);

comment on table ref.qualifications_du_timbre_d_avoir is
  'Ce que le cabinet dit du timbre imprimé sur un avoir, et ce que cela fait à son écriture '
  '(décision du dirigeant, 13 décembre 2026).';

alter table ref.qualifications_du_timbre_d_avoir enable row level security;
alter table ref.qualifications_du_timbre_d_avoir force row level security;
revoke all on table ref.qualifications_du_timbre_d_avoir from public, anon;
grant select on table ref.qualifications_du_timbre_d_avoir to authenticated;
create policy ref_qualifications_du_timbre_d_avoir_sel on ref.qualifications_du_timbre_d_avoir
  for select to authenticated using (true);

insert into ref.qualifications_du_timbre_d_avoir
  (code, ordre, signe_du_timbre, impose_l_extourne, legal_reference)
values
  ('commercial', 1, 0, false,
   'CDET art. 117 et 119 : le timbre est exigible à l''émission de la facture ; un avoir '
   'commercial ne le rembourse pas. Décision du dirigeant du 13/12/2026.'),
  ('remboursement', 2, 1, false,
   'Remboursement du timbre initial, justifié par l''avoir et compris dans le net crédité. '
   'Décision du dirigeant du 13/12/2026.'),
  ('extourne_technique', 3, 1, true,
   'Véritable contre-passation technique de l''écriture de la facture. Décision du dirigeant '
   'du 13/12/2026.'),
  ('nouveau_timbre', 4, -1, false,
   'CDET art. 117 et 119 : nouveau timbre exigible sur l''avoir, à la charge de l''acheteur, '
   'retranché du net crédité ; le timbre de la facture d''origine reste. Décision du dirigeant '
   'du 13/12/2026.');

-- Les mots des choix, dans les trois langues de l'écran.
insert into ref.labels (ns, key, locale, value) values
  ('qualification_timbre_avoir', 'commercial', 'fr', 'Avoir commercial : timbre non remboursé'),
  ('qualification_timbre_avoir', 'commercial', 'en', 'Commercial credit note: stamp duty not refunded'),
  ('qualification_timbre_avoir', 'commercial', 'ar', 'إشعار دائن تجاري: لا يُسترجع الطابع'),
  ('qualification_timbre_avoir', 'remboursement', 'fr', 'Le fournisseur rembourse le timbre'),
  ('qualification_timbre_avoir', 'remboursement', 'en', 'The supplier refunds the stamp duty'),
  ('qualification_timbre_avoir', 'remboursement', 'ar', 'المزوّد يسترجع معلوم الطابع'),
  ('qualification_timbre_avoir', 'extourne_technique', 'fr', 'Extourne technique, timbre compris'),
  ('qualification_timbre_avoir', 'extourne_technique', 'en', 'Technical reversal, stamp duty included'),
  ('qualification_timbre_avoir', 'extourne_technique', 'ar', 'قيد عكسي تقني، بما فيه الطابع'),
  ('qualification_timbre_avoir', 'nouveau_timbre', 'fr', 'Nouveau timbre à la charge de l''acheteur'),
  ('qualification_timbre_avoir', 'nouveau_timbre', 'en', 'New stamp duty charged to the buyer'),
  ('qualification_timbre_avoir', 'nouveau_timbre', 'ar', 'طابع جديد على حساب المشتري');

-- --- 2. La qualification d'un avoir : un fait ------------------------------------------------------

create table capture.timbres_d_avoir_qualifies (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references identity.organizations (id),
  -- L'avoir (sa version courante au moment de la qualification).
  piece_id      uuid not null references capture.pieces (id) on delete cascade,
  qualification text not null references ref.qualifications_du_timbre_d_avoir (code),
  -- Le cabinet qui supervise le dossier et a qualifié.
  cabinet_id    uuid not null references identity.organizations (id),
  decide_par    uuid not null default auth.uid(),
  decide_le     timestamptz not null default clock_timestamp()
);

comment on table capture.timbres_d_avoir_qualifies is
  'La qualification du timbre imprimé sur un avoir, en ajout seul : la plus récente fait foi '
  '(13 décembre 2026). Écrit par public.timbre_d_avoir_qualifier.';

create index timbres_d_avoir_qualifies_piece_idx
  on capture.timbres_d_avoir_qualifies (piece_id, decide_le desc);
create index timbres_d_avoir_qualifies_tenant_id_fk_idx
  on capture.timbres_d_avoir_qualifies (tenant_id);
create index timbres_d_avoir_qualifies_cabinet_id_fk_idx
  on capture.timbres_d_avoir_qualifies (cabinet_id);
create index timbres_d_avoir_qualifies_qualification_fk_idx
  on capture.timbres_d_avoir_qualifies (qualification);

-- Ajout seul : une qualification ne se réécrit pas ; elle ne part qu'avec sa pièce, quand sa
-- suppression est validée (`capture_piece_supprimer`).
create or replace function app.timbre_d_avoir_ajout_seulement()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' and app.effacement_en_cours(old.piece_id) then
    return old;
  end if;
  raise exception 'refus.timbre.qualification_immuable' using errcode = '42501';
end
$$;

create trigger timbres_d_avoir_qualifies_ajout_seulement
  before update or delete on capture.timbres_d_avoir_qualifies
  for each row execute function app.timbre_d_avoir_ajout_seulement();

alter table capture.timbres_d_avoir_qualifies enable row level security;
alter table capture.timbres_d_avoir_qualifies force row level security;
revoke all on table capture.timbres_d_avoir_qualifies from public, anon;
grant select on table capture.timbres_d_avoir_qualifies to authenticated;
create policy timbres_d_avoir_qualifies_sel on capture.timbres_d_avoir_qualifies
  for select to authenticated
  using ((tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()))
         and app.piece_lisible(piece_id));
-- Aucun compte de service (le relecteur de nuit, un modèle) ne la lit ni ne l'écrit : la
-- qualification est un geste humain. Sans elle, l'avoir reste « timbre à qualifier ».
create trigger service_hors_perimetre before insert or update or delete
  on capture.timbres_d_avoir_qualifies
  for each statement execute function app.service_hors_perimetre();
create policy service_hors_perimetre on capture.timbres_d_avoir_qualifies as restrictive
  for select to authenticated using ((select app.service()) is null);
-- Une société archivée se lit, elle ne s'écrit plus (F-03) : le garde commun.
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on capture.timbres_d_avoir_qualifies
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();
-- La porte s'exécute sous le portier : la politique d'insertion est la règle de droits
-- elle-même, signée de l'appelant.
create policy timbres_d_avoir_qualifies_ins on capture.timbres_d_avoir_qualifies
  for insert to authenticated
  with check (decide_par = (select auth.uid())
              and app.peut_arreter_le_parametrage(cabinet_id, 'dossier', tenant_id));
grant insert on capture.timbres_d_avoir_qualifies to portier;
grant select on ref.qualifications_du_timbre_d_avoir to portier;

-- --- 3. La porte -----------------------------------------------------------------------------------

create or replace function public.timbre_d_avoir_qualifier(p_avoir uuid, p_qualification text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_avoir   uuid := app.version_courante(p_avoir);
  v_dossier uuid;
  v_cabinet uuid;
  v_id      uuid;
begin
  if p_qualification is null
     or not exists (select 1 from ref.qualifications_du_timbre_d_avoir q
                     where q.code = p_qualification) then
    raise exception 'refus.timbre.saisie' using errcode = '22023';
  end if;
  select p.tenant_id into v_dossier
    from capture.pieces p
   where p.id = v_avoir and app.piece_lisible(p.id);
  if v_dossier is null then
    raise exception 'refus.timbre.droits' using errcode = '42501';
  end if;
  v_cabinet := app.cabinet_du_parametrage(v_dossier);
  if v_cabinet is null
     or not app.peut_arreter_le_parametrage(v_cabinet, 'dossier', v_dossier) then
    raise exception 'refus.timbre.droits' using errcode = '42501';
  end if;
  insert into capture.timbres_d_avoir_qualifies (tenant_id, piece_id, qualification, cabinet_id)
  values (v_dossier, v_avoir, p_qualification, v_cabinet)
  returning id into v_id;
  -- La piste d'audit garde la décision et sa justification (la qualification et sa référence).
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id,
                               payload)
  select v_dossier, auth.uid(), 'avoir.timbre_qualifie', 'capture', 'timbres_d_avoir_qualifies',
         v_id, jsonb_build_object('avoir', v_avoir, 'qualification', q.code,
                                  'justification', q.legal_reference)
    from ref.qualifications_du_timbre_d_avoir q
   where q.code = p_qualification;
  return v_id;
end
$$;

alter function public.timbre_d_avoir_qualifier(uuid, text) owner to portier;
revoke all on function public.timbre_d_avoir_qualifier(uuid, text) from public, anon;
grant execute on function public.timbre_d_avoir_qualifier(uuid, text) to authenticated;

-- --- 4. La qualification en vigueur ----------------------------------------------------------------

-- La plus récente, posée sur la pièce ou sur l'une de ses versions ; nulle sinon.
create or replace function app.timbre_d_avoir_qualifie(p_piece uuid)
returns text
language sql
stable
security invoker
set search_path = ''
as $$
  select q.qualification from capture.timbres_d_avoir_qualifies q
   where q.piece_id in (select app.versions_de_la_piece(p_piece))
   order by q.decide_le desc
   limit 1
$$;

commit;
