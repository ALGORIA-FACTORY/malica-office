-- L'activité relie la carte fiscale, la discussion et les règles de droit.
--
--   carte fiscale (identity.fiches_fiscales) ─┐
--                                             ├─ identity.activites_du_dossier ── ref.activites (NAT)
--   discussion (agents.conversation_messages) ┘                                      │
--                       legal.criteres_d_activite ── legal.regles_d_activite ── legal.textes_de_regle
--
-- Rien d'existant ne change : ni la carte, ni la fiche, ni la conversation ne gagnent une colonne.
--
-- Une ligne dit : tels mots, lus à tel endroit, désignent telle classe. Elle ORIENTE la recherche et
-- n'ouvre aucun droit : les règles demandent toujours les faits qui leur manquent. Les mots ne viennent
-- pas du modèle : ceux de la carte sont pris dans la fiche, ceux de la discussion doivent se trouver
-- dans un message que la personne a écrit, et la ligne pointe ce message.
--
-- Une règle nomme ses articles par leur clé naturelle (corpus, numéro), celle de `legal.articles`. Ce
-- n'est PAS une clé étrangère, à dessein : le corpus se charge à part, après les migrations, et son
-- chargeur vide `legal.articles` en cascade ; une clé étrangère viderait les règles avec lui.
--
-- REJEU (R11) : les liens des règles sont des données de référence, reprises par leur clé.

begin;

create table identity.activites_du_dossier (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references identity.organizations (id) on delete cascade,
  jurisdiction  text not null,
  nomenclature  text not null,
  activite_code text not null,
  origine       text not null check (origine in ('carte', 'discussion')),
  mots          text not null check (length(btrim(mots)) between 2 and 200),
  fiche_id      uuid references identity.fiches_fiscales (id) on delete set null,
  message_id    uuid references agents.conversation_messages (id) on delete set null,
  valid_from    date not null,
  valid_to      date,
  created_by    uuid not null default auth.uid() references auth.users (id),
  created_at    timestamptz not null default now(),
  constraint activites_du_dossier_activite_fk foreign key (jurisdiction, nomenclature, activite_code)
    references ref.activites (jurisdiction, nomenclature, code),
  constraint activites_du_dossier_periode check (valid_to is null or valid_to >= valid_from),
  constraint activites_du_dossier_une_origine check (
    (origine = 'carte' and message_id is null) or (origine = 'discussion' and fiche_id is null)),
  constraint activites_du_dossier_sans_doublon exclude using gist
    (tenant_id with =, activite_code with =, origine with =, daterange(valid_from, valid_to, '[)') with &&)
);
create index activites_du_dossier_tenant_idx on identity.activites_du_dossier (tenant_id, valid_from desc);
create index activites_du_dossier_activite_idx
  on identity.activites_du_dossier (jurisdiction, nomenclature, activite_code);
create index activites_du_dossier_fiche_idx on identity.activites_du_dossier (fiche_id);
create index activites_du_dossier_message_idx on identity.activites_du_dossier (message_id);
create index activites_du_dossier_created_by_idx on identity.activites_du_dossier (created_by);
comment on table identity.activites_du_dossier is
  'Les classes de la nomenclature que désignent les mots de la carte fiscale ou de la discussion. '
  'Elles orientent, elles n''ouvrent aucun droit. Une période se clôt, elle ne se réécrit pas (R7).';

create function identity.activite_seule_cloture()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Une fiche ou un message effacé vide le lien ; les mots et le code restent.
  if (old.valid_to is not null and new.valid_to is distinct from old.valid_to)
     or to_jsonb(new) - array['valid_to', 'fiche_id', 'message_id']
        is distinct from to_jsonb(old) - array['valid_to', 'fiche_id', 'message_id']
     or (new.fiche_id is not null and new.fiche_id is distinct from old.fiche_id)
     or (new.message_id is not null and new.message_id is distinct from old.message_id) then
    raise exception 'refus.activite.ne_se_reecrit_pas' using errcode = 'restrict_violation';
  end if;
  return new;
end $$;
create trigger activites_du_dossier_seule_cloture before update on identity.activites_du_dossier
  for each row execute function identity.activite_seule_cloture();
create trigger service_hors_perimetre before insert or update or delete on identity.activites_du_dossier
  for each statement execute function app.service_hors_perimetre();
create trigger une_societe_archivee_ne_s_ecrit_plus
  before insert or update or delete on identity.activites_du_dossier
  for each row execute function app.une_societe_archivee_ne_s_ecrit_plus();

alter table identity.activites_du_dossier enable row level security;
alter table identity.activites_du_dossier force row level security;
revoke all on table identity.activites_du_dossier from public, anon;
grant select on table identity.activites_du_dossier to authenticated;
grant insert, update on table identity.activites_du_dossier to portier;
create policy activites_du_dossier_sel on identity.activites_du_dossier for select to authenticated
  using (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy activites_du_dossier_ins on identity.activites_du_dossier for insert to authenticated
  with check (created_by = (select auth.uid())
              and (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs())));
create policy activites_du_dossier_upd on identity.activites_du_dossier for update to authenticated
  using (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()))
  with check (tenant_id in (select app.member_orgs()) or tenant_id in (select app.engaged_orgs()));
create policy service_hors_perimetre on identity.activites_du_dossier as restrictive
  for select to authenticated using ((select app.service()) is null);

-- Relie des mots à une classe. Rend vrai si une ligne est écrite. Des mots introuvables ne sont pas une
-- erreur de la personne : rien ne s'écrit, et la réponse qu'elle a reçue ne change pas.
create function public.activite_du_dossier_relever(
  p_tenant uuid, p_code text, p_origine text, p_mots text, p_conversation uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_jurisdiction text;
  v_nomenclature text;
  v_mots         text := btrim(p_mots);
  v_fiche        identity.fiches_fiscales%rowtype;
  v_message      uuid;
  v_depuis       date := current_date;
  v_ecrites      integer;
begin
  select a.jurisdiction, a.nomenclature into v_jurisdiction, v_nomenclature
    from identity.organizations o
    join ref.nomenclatures_d_activite n
      on n.jurisdiction = o.jurisdiction and n.valid_from <= current_date
     and (n.valid_to is null or n.valid_to > current_date)
    join ref.activites a
      on a.jurisdiction = n.jurisdiction and a.nomenclature = n.code
     and a.code = p_code and a.niveau = 'classe'
   where o.id = p_tenant;
  if not found then
    raise exception 'refus.activite.classe_attendue' using errcode = '22023';
  end if;

  if p_origine = 'carte' then
    select f.* into v_fiche from identity.fiches_fiscales f
     where f.tenant_id = p_tenant and f.valid_from <= current_date
       and (f.valid_to is null or f.valid_to > current_date)
     order by f.valid_from desc limit 1;
    v_mots := left(btrim(v_fiche.secteur), 200);
    if coalesce(length(v_mots), 0) < 2 then return false; end if;
    v_depuis := v_fiche.valid_from;
    -- Une fiche nouvelle remplace ce qui se lisait sur la précédente.
    update identity.activites_du_dossier a
       set valid_to = greatest(a.valid_from, v_depuis)
     where a.tenant_id = p_tenant and a.origine = 'carte' and a.valid_to is null
       and a.fiche_id is distinct from v_fiche.id;
  elsif p_origine = 'discussion' then
    if coalesce(length(v_mots), 0) not between 2 and 200 then return false; end if;
    select m.id into v_message
      from agents.conversation_messages m
      join agents.conversations c on c.id = m.conversation_id
     where m.conversation_id = p_conversation and c.created_by = auth.uid() and m.role = 'user'
       and position(lower(v_mots) in lower(m.contenu)) > 0
     order by m.created_at desc, m.id desc limit 1;
    if v_message is null then return false; end if;
  else
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;

  insert into identity.activites_du_dossier
         (tenant_id, jurisdiction, nomenclature, activite_code, origine, mots, fiche_id, message_id, valid_from)
  select p_tenant, v_jurisdiction, v_nomenclature, p_code, p_origine, v_mots, v_fiche.id, v_message, v_depuis
   where not exists (select 1 from identity.activites_du_dossier a
                      where a.tenant_id = p_tenant and a.activite_code = p_code
                        and a.origine = p_origine and a.valid_to is null);
  get diagnostics v_ecrites = row_count;
  return v_ecrites > 0;
end
$$;
alter function public.activite_du_dossier_relever(uuid, text, text, text, uuid) owner to portier;
revoke all on function public.activite_du_dossier_relever(uuid, text, text, text, uuid) from public, anon;
grant execute on function public.activite_du_dossier_relever(uuid, text, text, text, uuid) to authenticated;

create table legal.textes_de_regle (
  jurisdiction text not null,
  regle        text not null,
  corpus       text not null check (length(btrim(corpus)) > 0),
  numero       text not null check (length(btrim(numero)) > 0),
  primary key (jurisdiction, regle, corpus, numero),
  constraint textes_de_regle_regle_fk foreign key (jurisdiction, regle)
    references legal.regles_d_activite (jurisdiction, code)
);
create index textes_de_regle_article_idx on legal.textes_de_regle (jurisdiction, corpus, numero);
comment on table legal.textes_de_regle is
  'Les articles du corpus qui portent une règle, par leur clé naturelle (corpus, numéro).';
alter table legal.textes_de_regle enable row level security;
alter table legal.textes_de_regle force row level security;
revoke all on table legal.textes_de_regle from public, anon;
grant select on table legal.textes_de_regle to authenticated;
create policy legal_textes_de_regle_sel on legal.textes_de_regle for select to authenticated using (true);

insert into legal.textes_de_regle (jurisdiction, regle, corpus, numero)
select 'TN', v.regle, v.corpus, v.numero
  from (values
    ('FORFAIT_POSSIBLE', 'CIRPPIS', '44 bis'),
    ('IS_DEDUCTION_AGRICOLE', 'CIRPPIS', '65'),
    ('IS_EXONERATION_LF2024', 'LF-2024', '33'),
    ('IS_EXONERATION_LF2027', 'LF-2027', '23'),
    ('IS_TAUX_10_ACTIVITE', 'CIRPPIS', '49'),
    ('IS_TAUX_10_REGIONAL', 'CIRPPIS', '49'),
    ('IS_TAUX_10_SOUTIEN', 'CIRPPIS', '49'),
    ('IS_TAUX_10_SOUTIEN', 'CIRPPIS', '70'),
    ('IS_TAUX_10_STATUT', 'CIRPPIS', '49'),
    ('IRPP_DEDUCTION_SOUTIEN', 'CIRPPIS', '70'),
    ('IS_DEDUCTION_DEGRESSIVE', 'CIRPPIS', '71'),
    ('TCL_SUR_IMPOT', 'CFL', '37'),
    ('TCL_SUR_IMPOT', 'CFL', '38'),
    ('TCL_PRIX_HOMOLOGUES', 'CFL', '38'),
    ('FODEC_FABRICANT', 'RECUEIL', '78-2019 art. 36'),
    ('FODEC_FABRICANT', 'RECUEIL', '78-2019 art. 37'),
    ('FODEC_REVENTE', 'RECUEIL', '78-2019 art. 36'),
    ('FODEC_REVENTE', 'RECUEIL', '78-2019 art. 37'),
    ('FODEC_FABRICANT', 'NC-2012', '13'),
    ('DC_FABRICANT', 'LF-2018', '45'),
    ('DC_FABRICANT', 'LF-2019', '69'),
    ('DC_FABRICANT', 'LF-2021', '20'),
    ('DC_FABRICANT', 'LF-2021', '22'),
    ('DC_FABRICANT', 'LF-2027', '25'),
    ('DC_PIERRE_AVANT_LF_DE_2027', 'LF-2018', '45'),
    ('DC_PIERRE_AVANT_LF_DE_2027', 'LF-2027', '67'),
    ('DC_PIERRE_LOCALE_RETIREE', 'LF-2027', '67'),
    ('IS_REGIONAL_PREMIER_GROUPE', 'CIRPPIS', '63'),
    ('IS_REGIONAL_PREMIER_GROUPE', 'NC-2017', '19'),
    ('IS_REGIONAL_DEUXIEME_GROUPE', 'CIRPPIS', '63'),
    ('IS_REGIONAL_DEUXIEME_GROUPE', 'NC-2017', '19'),
    ('FOPROLOS_EXO_EXPORT', 'RECUEIL', '1126-2016 art. 1'),
    ('FOPROLOS_EXO_REGIONAL', 'RECUEIL', '1126-2016 art. 1'),
    ('FOPROLOS_GENERAL', 'RECUEIL', '1126-2016 art. 1'),
    ('IS_TAUX_35', 'CIRPPIS', '49'),
    ('IS_TAUX_40', 'CIRPPIS', '49'),
    ('IS_TAUX_GENERAL', 'CIRPPIS', '49'),
    ('TCL_EXPORT', 'CFL', '38'),
    ('TCL_GENERAL', 'CFL', '36'),
    ('TCL_GENERAL', 'CFL', '38'),
    ('TFP_EXO_EXPORT', 'LOI-2017-8', '8'),
    ('TFP_EXO_REGIONAL', 'LOI-2017-8', '8'),
    ('TFP_GENERAL', 'LF-1989', '30'),
    ('TFP_REDUIT', 'LF-1989', '30'),
    ('FOPROLOS_EXO_EXPORT', 'LOI-2017-8', '7'),
    ('FOPROLOS_EXO_REGIONAL', 'LOI-2017-8', '7'),
    ('FOPROLOS_GENERAL', 'LF-1989', '35'),
    ('TVA_SERVICE_EN_TUNISIE', 'CTVA', '3'),
    ('TVA_SERVICE_HORS_TUNISIE', 'CTVA', '3'),
    ('TVA_SERVICE_HORS_TUNISIE', 'CTVA', '11'),
    ('TVA_SUSPENSION_EXPORT', 'CTVA', '11'),
    ('TVA_SUSPENSION_EXPORT', 'LF-2022', '52'),
    ('TVA_SUSPENSION_EXPORT', 'NC-2022', '16')
  ) as v (regle, corpus, numero)
on conflict do nothing;

commit;
