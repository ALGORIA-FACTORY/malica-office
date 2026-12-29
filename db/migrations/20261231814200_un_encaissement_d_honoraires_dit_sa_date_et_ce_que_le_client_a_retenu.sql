-- Un encaissement d'honoraires dit sa vraie date, et ce que le client a retenu.
--
-- La date se tient entre l'émission de la note et le jour de la plateforme. Le client qui retient
-- l'impôt verse moins que le total : la part retenue s'inscrit à part de l'argent reçu, au taux que
-- le référentiel porte au jour du PAIEMENT (`ref.retenues_d_un_reglement`), sur une assiette que la
-- base propose, TTC hors droit de timbre (CIRPPIS, art. 52 ; note commune 3/2015). La note est
-- soldée quand l'argent et les retenues font son total. Le certificat peut venir plus tard.
--
-- Une note réglée puis annulée doit son argent au client : la somme rendue s'inscrit elle aussi.
--
-- Tout est en ajout seul (R7), derrière l'interrupteur des notes.

begin;

create table collab.retenues_honoraires (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references identity.organizations(id) on delete cascade,
  facture_id      uuid not null references collab.factures_honoraires(id) on delete restrict,
  encaissement_id uuid not null references collab.encaissements_honoraires(id) on delete restrict,
  code_parametre  text not null,
  famille         text not null check (famille in ('ir', 'tva')),
  taux            numeric(9,6) not null check (taux > 0 and taux <= 1),
  assiette        numeric(18,3) not null check (assiette > 0 and assiette <> 'NaN'),
  montant         numeric(18,3) not null check (montant > 0 and montant <> 'NaN'),
  created_by      uuid not null default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (encaissement_id, famille)
);
create index retenues_honoraires_tenant_idx on collab.retenues_honoraires (tenant_id, facture_id);
create index retenues_honoraires_facture_fk_idx on collab.retenues_honoraires (facture_id);
comment on table collab.retenues_honoraires is
  'Ce que le client d''une comptabilité a retenu en réglant une note d''honoraires : impôt ou TVA, au '
  'taux du référentiel le jour du paiement. Jamais de l''argent reçu.';

create table collab.certificats_honoraires (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references identity.organizations(id) on delete cascade,
  facture_id      uuid not null references collab.factures_honoraires(id) on delete restrict,
  encaissement_id uuid not null unique references collab.encaissements_honoraires(id) on delete restrict,
  reference       text not null check (length(btrim(reference)) > 0),
  delivre_le      date not null,
  created_by      uuid not null default auth.uid(),
  created_at      timestamptz not null default now()
);
create index certificats_honoraires_tenant_idx on collab.certificats_honoraires (tenant_id, facture_id);
create index certificats_honoraires_facture_fk_idx on collab.certificats_honoraires (facture_id);
comment on table collab.certificats_honoraires is
  'Le certificat de retenue remis par le client pour un encaissement d''honoraires, à l''encaissement '
  'ou plus tard. Tant qu''il manque, la note soldée dit « certificat à recevoir ».';

create table collab.remboursements_honoraires (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references identity.organizations(id) on delete cascade,
  facture_id  uuid not null references collab.factures_honoraires(id) on delete restrict,
  montant     numeric(18,3) not null check (montant > 0 and montant <> 'NaN'),
  rendu_le    date not null,
  moyen       text not null check (moyen in ('virement', 'cheque', 'especes', 'carte', 'autre')),
  reference   text,
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now()
);
create index remboursements_honoraires_tenant_idx on collab.remboursements_honoraires (tenant_id, facture_id);
create index remboursements_honoraires_facture_fk_idx on collab.remboursements_honoraires (facture_id);
comment on table collab.remboursements_honoraires is
  'L''argent rendu au client d''une note d''honoraires réglée puis annulée par un avoir.';

do $$
declare
  t text;
begin
  foreach t in array array['retenues_honoraires', 'certificats_honoraires', 'remboursements_honoraires'] loop
    perform app.enable_tenant_rls('collab', t, false, true);
    execute format('revoke insert, update, delete on collab.%I from authenticated', t);
    -- Comme un encaissement : elle se lit quand sa note se lit.
    execute format(
      'alter policy %I on collab.%I using (((tenant_id in (select app.member_orgs() as member_orgs))'
      ' and facture_id in (select f.id from collab.factures_honoraires f))'
      ' or (tenant_id in (select app.engaged_orgs() as engaged_orgs))'
      ' or (select app.is_platform() as is_platform))', 'collab_' || t || '_sel', t);
    execute format(
      'create policy service_hors_perimetre on collab.%I as restrictive for select to authenticated'
      ' using ((select app.service()) is null)', t);
    execute format(
      'create trigger service_hors_perimetre before insert or update or delete on collab.%I'
      ' for each statement execute function app.service_hors_perimetre()', t);
    execute format(
      'create trigger une_societe_archivee_ne_s_ecrit_plus before insert or update or delete on collab.%I'
      ' for each row execute function app.une_societe_archivee_ne_s_ecrit_plus()', t);
  end loop;
end $$;

create view public.retenues_honoraires_v with (security_invoker = true) as
select id, tenant_id, facture_id, encaissement_id, code_parametre, famille, taux, assiette, montant, created_at
  from collab.retenues_honoraires;
create view public.certificats_honoraires_v with (security_invoker = true) as
select id, tenant_id, facture_id, encaissement_id, reference, delivre_le, created_at
  from collab.certificats_honoraires;
create view public.remboursements_honoraires_v with (security_invoker = true) as
select id, tenant_id, facture_id, montant, rendu_le, moyen, reference, created_at
  from collab.remboursements_honoraires;
revoke all on public.retenues_honoraires_v, public.certificats_honoraires_v, public.remboursements_honoraires_v
  from public, anon, authenticated;
grant select on public.retenues_honoraires_v, public.certificats_honoraires_v, public.remboursements_honoraires_v
  to authenticated;

-- Le client peut avoir tout retenu : zéro reçu, une retenue. La porte exige l'un ou l'autre.
alter table collab.encaissements_honoraires drop constraint encaissements_honoraires_montant_check;
alter table collab.encaissements_honoraires
  add constraint encaissements_honoraires_montant_check check (montant >= 0 and montant <> 'NaN');

-- --- Ce que ce client peut retenir sur cette note, au jour du paiement ------------------------
-- Un particulier et un client non établi ne retiennent rien, ni une personne physique au régime
-- forfaitaire. La TVA ne se retient que par un organisme public, à partir du seuil du référentiel.
create function app.honoraires_retenues_possibles(p_facture uuid, p_le date)
returns table (code text, taux numeric, famille text, assiette numeric, par_defaut boolean)
language sql
stable
security definer
set search_path to ''
as $$
  select r.code, r.taux, r.famille,
         case r.famille when 'tva' then f.total_tva else f.total_ttc - f.droits_fixes end,
         r.code = 'RAS_HONORAIRES_REEL'
    from collab.factures_honoraires f
    join identity.organizations c on c.id = f.tenant_id
    cross join lateral ref.retenues_d_un_reglement(c.jurisdiction, p_le) r
   where f.id = p_facture
     and app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id)
     and f.total_ttc > 0
     and r.code in ('RAS_HONORAIRES_REEL', 'RAS_HONORAIRES_COMMISSIONS_COURTAGES_LOYERS', 'rs_tva_publique')
     and coalesce(f.client_statut, 'professionnel') in ('professionnel', 'public')
     and (r.famille <> 'tva'
          or (f.client_statut = 'public' and f.total_tva > 0 and f.total_ttc >= coalesce(r.seuil, 0)))
     and not exists (
       select 1 from identity.fiches_fiscales g
        where g.tenant_id = f.client_tenant_id
          and g.regime_imposition = 'forfaitaire' and g.forme_juridique = 'physique'
          and g.valid_from <= p_le and (g.valid_to is null or g.valid_to > p_le))
   order by r.famille, r.code = 'RAS_HONORAIRES_REEL' desc, r.rang
$$;
revoke all on function app.honoraires_retenues_possibles(uuid, date) from public, anon, authenticated;

-- Les retenues d'un règlement, calculées. Sans assiette dite, la base propose la part réglée :
-- montant réglé × assiette de la note ÷ total de la note.
create function app.honoraires_retenues_calculees(p_facture uuid, p_le date, p_regle numeric, p_retenues jsonb)
returns table (code text, famille text, taux numeric, assiette numeric, montant numeric)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  x        record;
  o        record;
  v_ttc    numeric(18,3);
  v_reste  numeric(18,3);
  v_vues   text[] := '{}';
begin
  select f.total_ttc into v_ttc from collab.factures_honoraires f where f.id = p_facture;
  for x in
    select e.value ->> 'code' as code, nullif(btrim(e.value ->> 'assiette'), '')::numeric as assiette
      from jsonb_array_elements(coalesce(p_retenues, '[]'::jsonb)) with ordinality as e
     order by e.ordinality
  loop
    select * into o from app.honoraires_retenues_possibles(p_facture, p_le) p where p.code = x.code;
    if o.code is null or o.famille = any (v_vues) then
      raise exception 'refus.honoraires.retenue_inconnue' using errcode = '22023';
    end if;
    v_vues := v_vues || o.famille;
    select o.assiette - coalesce(sum(r.assiette), 0) into v_reste
      from collab.retenues_honoraires r where r.facture_id = p_facture and r.famille = o.famille;
    code := o.code;
    famille := o.famille;
    taux := o.taux;
    assiette := round(coalesce(x.assiette, least(p_regle * o.assiette / v_ttc, v_reste)), 3);
    if assiette is null or assiette = 'NaN' or assiette <= 0 or assiette > v_reste then
      raise exception '%', app.refus_avec_valeurs('refus.honoraires.assiette', 'reste', v_reste::text)
        using errcode = '22023';
    end if;
    montant := round(assiette * o.taux, 3);
    if montant > 0 then
      return next;
    end if;
  end loop;
end;
$$;
revoke all on function app.honoraires_retenues_calculees(uuid, date, numeric, jsonb) from public, anon, authenticated;

create function app.honoraires_reste(p_facture uuid)
returns numeric
language sql
stable
set search_path to ''
as $$
  select f.total_ttc
         - coalesce((select sum(e.montant) from collab.encaissements_honoraires e where e.facture_id = f.id), 0)
         - coalesce((select sum(r.montant) from collab.retenues_honoraires r where r.facture_id = f.id), 0)
    from collab.factures_honoraires f where f.id = p_facture
$$;
revoke all on function app.honoraires_reste(uuid) from public, anon;
grant execute on function app.honoraires_reste(uuid) to authenticated;

-- Le règlement avant de l'inscrire : ce que le client peut retenir, et l'argent qui reste à recevoir.
create function public.honoraires_reglement_calculer(
  p_facture uuid, p_date date, p_regle numeric, p_retenues jsonb, p_locale text)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  f          record;
  v_reste    numeric(18,3);
  v_regle    numeric(18,3);
  v_retenues jsonb;
  v_somme    numeric(18,3);
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_facture;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if p_date is null then
    raise exception 'refus.honoraires.date_requise' using errcode = '22023';
  end if;
  v_reste := app.honoraires_reste(p_facture);
  v_regle := coalesce(p_regle, v_reste);
  if v_regle = 'NaN' or v_regle <= 0 then
    raise exception 'refus.honoraires.montant_positif' using errcode = '22023';
  end if;
  if v_regle > v_reste then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.trop_percu', 'montant', v_regle::text, 'reste', v_reste::text)
      using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'famille', c.famille, 'taux', c.taux::text,
                                               'assiette', c.assiette::text, 'montant', c.montant::text)), '[]'),
         coalesce(sum(c.montant), 0)
    into v_retenues, v_somme
    from app.honoraires_retenues_calculees(p_facture, p_date, v_regle, p_retenues) c;
  if v_somme > v_regle then
    raise exception 'refus.honoraires.retenue_trop_forte' using errcode = '22023';
  end if;
  return jsonb_build_object(
    'regle', v_regle::text,
    'argent', (v_regle - v_somme)::text,
    'retenues', v_retenues,
    'possibles', (select coalesce(jsonb_agg(jsonb_build_object(
                     'code', p.code, 'famille', p.famille, 'taux', p.taux::text, 'parDefaut', p.par_defaut,
                     'libelle', coalesce(l.value, p.code))), '[]')
                    from app.honoraires_retenues_possibles(p_facture, p_date) p
                    left join ref.labels l on l.ns = 'retenue_au_reglement' and l.key = p.code and l.locale = p_locale));
end;
$$;
revoke all on function public.honoraires_reglement_calculer(uuid, date, numeric, jsonb, text) from public, anon;
grant execute on function public.honoraires_reglement_calculer(uuid, date, numeric, jsonb, text) to authenticated;

-- --- L'encaissement : sa date, l'argent, les retenues, le certificat s'il est là ---------------
-- L'ancienne forme à cinq arguments disparaît : les nouveaux ont une valeur d'office.
drop function public.honoraires_encaisser(uuid, numeric, date, text, text);
create function public.honoraires_encaisser(
  p_facture uuid, p_montant numeric, p_date date, p_moyen text, p_reference text,
  p_retenues jsonb default '[]'::jsonb, p_certificat_reference text default null, p_certificat_date date default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  f         record;
  v_id      uuid;
  v_jour    date := (select facturation.jour_de_la_plateforme());
  v_reste   numeric(18,3);
  v_retenu  numeric(18,3);
  v_somme   numeric(18,3);
  v_soldee  boolean;
begin
  perform app.notes_d_honoraires_requises();
  -- La note est verrouillée jusqu'à la fin de la transaction : un second
  -- encaissement concurrent attend, puis relit la somme déjà encaissée (E-01).
  select * into f from collab.factures_honoraires where id = p_facture for update;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if f.statut <> 'emise' then
    raise exception 'refus.honoraires.encaissable' using errcode = '22023';
  end if;
  if f.total_ttc <= 0 then
    raise exception 'refus.honoraires.avoir_non_encaissable' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'refus.honoraires.date_requise' using errcode = '22023';
  end if;
  if p_date < f.emise_le or p_date > v_jour then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.date_encaissement', 'du', to_char(f.emise_le, 'DD/MM/YYYY'),
                                         'au', to_char(v_jour, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;

  -- L'assiette voyage avec chaque retenue ; sans elle, aucune part réglée ne la propose ici.
  select coalesce(sum(c.montant), 0) into v_retenu
    from app.honoraires_retenues_calculees(p_facture, p_date, null, p_retenues) c;
  p_montant := round(p_montant, 3);
  if p_montant is null or p_montant < 0 or (p_montant = 0 and v_retenu = 0) then
    raise exception 'refus.honoraires.montant_positif' using errcode = '22023';
  end if;
  v_reste := app.honoraires_reste(p_facture);
  if p_montant + v_retenu > v_reste then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.trop_percu', 'montant', (p_montant + v_retenu)::text, 'reste', (v_reste)::text)
      using errcode = '22023';
  end if;
  v_soldee := p_montant + v_retenu >= v_reste;

  insert into collab.encaissements_honoraires (tenant_id, facture_id, montant, encaisse_le, moyen, reference)
  values (f.tenant_id, p_facture, p_montant, p_date, p_moyen, nullif(btrim(p_reference), ''))
  returning id into v_id;
  insert into collab.retenues_honoraires
    (tenant_id, facture_id, encaissement_id, code_parametre, famille, taux, assiette, montant)
  select f.tenant_id, p_facture, v_id, c.code, c.famille, c.taux, c.assiette, c.montant
    from app.honoraires_retenues_calculees(p_facture, p_date, null, p_retenues) c;
  if v_retenu > 0 and (nullif(btrim(p_certificat_reference), '') is not null or p_certificat_date is not null) then
    perform public.honoraires_certificat_recevoir(v_id, p_certificat_reference, p_certificat_date);
  end if;

  if v_soldee then
    perform set_config('malica.honoraires_transition', p_facture::text, true);
    update collab.factures_honoraires set statut = 'payee', payee_le = p_date where id = p_facture;
    perform set_config('malica.honoraires_transition', '', true);
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.encaissement', 'collab', 'encaissements_honoraires', v_id,
          jsonb_build_object('facture', p_facture, 'numero', f.numero, 'montant', p_montant::text,
                             'retenu', v_retenu::text, 'date', p_date, 'moyen', p_moyen, 'soldee', v_soldee));
  select sum(e.montant) into v_somme from collab.encaissements_honoraires e where e.facture_id = p_facture;
  -- Le montant voyage en texte : un nombre JSON deviendrait un flottant.
  return jsonb_build_object('id', v_id, 'encaisse', v_somme::text, 'soldee', v_soldee);
end;
$$;
revoke all on function public.honoraires_encaisser(uuid, numeric, date, text, text, jsonb, text, date) from public, anon;
grant execute on function public.honoraires_encaisser(uuid, numeric, date, text, text, jsonb, text, date) to authenticated;

create function public.honoraires_certificat_recevoir(p_encaissement uuid, p_reference text, p_date date)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  f    record;
  v_id uuid;
begin
  perform app.notes_d_honoraires_requises();
  select n.id, n.tenant_id, n.client_tenant_id, n.numero, e.encaisse_le into f
    from collab.encaissements_honoraires e
    join collab.factures_honoraires n on n.id = e.facture_id
   where e.id = p_encaissement
     for update of n;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  if not exists (select 1 from collab.retenues_honoraires r where r.encaissement_id = p_encaissement)
     or exists (select 1 from collab.certificats_honoraires c where c.encaissement_id = p_encaissement) then
    raise exception 'refus.honoraires.certificat_sans_objet' using errcode = '22023';
  end if;
  if nullif(btrim(p_reference), '') is null or p_date is null
     or p_date > (select facturation.jour_de_la_plateforme()) then
    raise exception 'refus.honoraires.certificat_incomplet' using errcode = '22023';
  end if;
  insert into collab.certificats_honoraires (tenant_id, facture_id, encaissement_id, reference, delivre_le)
  values (f.tenant_id, f.id, p_encaissement, btrim(p_reference), p_date)
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.certificat_recu', 'collab', 'certificats_honoraires', v_id,
          jsonb_build_object('facture', f.id, 'numero', f.numero, 'encaissement', p_encaissement));
  return jsonb_build_object('id', v_id);
end;
$$;
revoke all on function public.honoraires_certificat_recevoir(uuid, text, date) from public, anon;
grant execute on function public.honoraires_certificat_recevoir(uuid, text, date) to authenticated;

-- --- L'argent d'une note annulée se rend, et cela s'inscrit ------------------------------------
create function app.honoraires_a_rendre(p_facture uuid)
returns numeric
language sql
stable
set search_path to ''
as $$
  select case when f.statut <> 'annulee' then 0 else
           coalesce((select sum(e.montant) from collab.encaissements_honoraires e where e.facture_id = f.id), 0)
           - coalesce((select sum(r.montant) from collab.remboursements_honoraires r where r.facture_id = f.id), 0)
         end
    from collab.factures_honoraires f where f.id = p_facture
$$;
revoke all on function app.honoraires_a_rendre(uuid) from public, anon;
grant execute on function app.honoraires_a_rendre(uuid) to authenticated;

create function public.honoraires_rendre(p_facture uuid, p_montant numeric, p_date date, p_moyen text, p_reference text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare
  f         record;
  v_id      uuid;
  v_jour    date := (select facturation.jour_de_la_plateforme());
  v_rendre  numeric(18,3);
begin
  perform app.notes_d_honoraires_requises();
  select * into f from collab.factures_honoraires where id = p_facture for update;
  if f.id is null or not app.honoraires_au_perimetre(f.tenant_id, f.client_tenant_id) then
    raise exception 'refus.introuvable.facture' using errcode = 'P0002';
  end if;
  v_rendre := app.honoraires_a_rendre(p_facture);
  p_montant := round(p_montant, 3);
  if p_montant is null or p_montant = 'NaN' or p_montant <= 0 then
    raise exception 'refus.honoraires.montant_positif' using errcode = '22023';
  end if;
  if p_montant > v_rendre then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.trop_rendu', 'montant', p_montant::text, 'reste', v_rendre::text)
      using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'refus.honoraires.date_requise' using errcode = '22023';
  end if;
  if p_date < f.annulee_le or p_date > v_jour then
    raise exception '%', app.refus_avec_valeurs('refus.honoraires.date_encaissement', 'du', to_char(f.annulee_le, 'DD/MM/YYYY'),
                                         'au', to_char(v_jour, 'DD/MM/YYYY'))
      using errcode = '22023';
  end if;
  insert into collab.remboursements_honoraires (tenant_id, facture_id, montant, rendu_le, moyen, reference)
  values (f.tenant_id, p_facture, p_montant, p_date, p_moyen, nullif(btrim(p_reference), ''))
  returning id into v_id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (f.tenant_id, auth.uid(), 'honoraires.remboursement', 'collab', 'remboursements_honoraires', v_id,
          jsonb_build_object('facture', p_facture, 'numero', f.numero, 'montant', p_montant::text,
                             'date', p_date, 'moyen', p_moyen));
  return jsonb_build_object('id', v_id, 'aRendre', (v_rendre - p_montant)::text);
end;
$$;
revoke all on function public.honoraires_rendre(uuid, numeric, date, text, text) from public, anon;
grant execute on function public.honoraires_rendre(uuid, numeric, date, text, text) to authenticated;

commit;
