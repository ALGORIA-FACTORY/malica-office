-- Une ligne de relevé ne se rapproche que d'une écriture de sa banque.
--
-- La porte du lettrage ne croit plus l'écart qu'on lui dit : l'écriture vit, porte une ligne sur le
-- compte de cette banque, l'argent va dans le même sens, et l'écart se calcule ici. Un écart dans la
-- tolérance du pack s'explique ; au-delà, il se refuse. Le livre d'une banque en devise se lit dans
-- sa devise, et une ligne en devise s'inscrit au cours de son jour, jamais un pour un.
--
-- REJEU (R11) : `drop … if exists`, `create or replace`.

begin;

-- --- 1. Le livre d'une banque ----------------------------------------------------------------------

drop function if exists public.banque_book_lignes(uuid, text, date, date);
CREATE OR REPLACE FUNCTION public.banque_book_lignes(p_tenant uuid, p_prefix text, p_from date, p_to date, p_a_lettrer boolean DEFAULT false)
 RETURNS TABLE(ecriture_id uuid, piece_id uuid, date_ecriture date, journal text, libelle text, montant numeric, reference text, lettree boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select e.id, e.piece_id, e.date_ecriture, e.journal, e.libelle,
         sum(a.montant) as montant,
         app.numero_de_la_piece(app.version_courante(e.piece_id)) as reference,
         exists (select 1 from banque.lettrage_etat t
                  where t.ecriture_id = e.id and t.active) as lettree
    from socle.ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id
    -- Dans la devise du compte : un compte en devise montre le montant d'origine de ses lignes. Ce
    -- qui n'en a pas (un écart de change) n'est pas un mouvement de la banque.
   cross join lateral (
     select case when l.devise_origine in (select c.devise from banque.comptes c
                                            where c.tenant_id = p_tenant and c.account_code = p_prefix)
                 then l.montant_origine * sign(l.debit - l.credit)
                 when not exists (select 1 from banque.comptes c
                                   where c.tenant_id = p_tenant and c.account_code = p_prefix
                                     and c.devise <> e.devise)
                 then (l.debit - l.credit)::numeric end as montant) a
   where e.tenant_id = p_tenant
     and app.ecriture_vivante(e.id)
     and a.montant is not null
     and (p_from is null or e.date_ecriture >= p_from)
     and (p_to is null or e.date_ecriture <= p_to)
     and not (p_a_lettrer and exists (select 1 from banque.lettrage_etat t
                                       where t.ecriture_id = e.id and t.active))
     and l.account_code like p_prefix || '%'
     -- Une autre banque du dossier, au numéro plus long, garde ses écritures pour elle.
     and not exists (select 1 from banque.comptes c
                      where c.tenant_id = p_tenant and c.account_code <> p_prefix
                        and c.account_code like p_prefix || '%'
                        and l.account_code like c.account_code || '%')
   group by e.id, e.piece_id, e.date_ecriture, e.journal, e.libelle
   order by e.date_ecriture, e.id
$function$;
comment on function public.banque_book_lignes(uuid, text, date, date, boolean) is
  'Les écritures vivantes d''un compte de banque, dans la devise du compte. Bornes nulles : toutes. '
  'p_a_lettrer : celles qui n''ont pas encore leur ligne de relevé.';
revoke all on function public.banque_book_lignes(uuid, text, date, date, boolean) from public, anon;
grant execute on function public.banque_book_lignes(uuid, text, date, date, boolean)
  to authenticated, portier;

create or replace function app.ecriture_face_a_la_ligne(p_ligne uuid, p_ecriture uuid)
returns table(montant numeric, ecart numeric, jours integer)
language sql
stable security definer
set search_path to ''
as $function$
  select b.montant, l.montant - b.montant, l.at - b.date_ecriture
    from banque.releve_lignes l
    join banque.comptes c on c.id = l.compte_id
    join socle.ecritures e on e.id = p_ecriture and e.tenant_id = l.tenant_id
   cross join lateral public.banque_book_lignes(l.tenant_id, c.account_code,
                                                e.date_ecriture, e.date_ecriture) b
   where l.id = p_ligne and b.ecriture_id = e.id
$function$;
comment on function app.ecriture_face_a_la_ligne(uuid, uuid) is
  'Ce qu''une écriture porte sur la banque d''une ligne de relevé, et ce qui les sépare. Vide : '
  'l''écriture n''est pas vivante, ou n''a rien sur cette banque.';
alter function app.ecriture_face_a_la_ligne(uuid, uuid) owner to portier;
revoke all on function app.ecriture_face_a_la_ligne(uuid, uuid) from public, anon, authenticated;

-- --- 2. Le lettrage --------------------------------------------------------------------------------

drop function if exists public.banque_lettrer(uuid, uuid, smallint, numeric, smallint, boolean, uuid);
drop function if exists app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid);
CREATE OR REPLACE FUNCTION app.lettrage_consigner(p_tenant uuid, p_ligne uuid, p_ecriture uuid, p_score smallint, p_ecart_montant numeric, p_ecart_jours smallint, p_reference_exacte boolean, p_pack_version uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_seq integer;
  v_id uuid;
begin
  if not exists (select 1 from socle.ecritures e
                  where e.id = p_ecriture and e.tenant_id = p_tenant)
     or not app.ecriture_vivante(p_ecriture) then
    raise exception 'refus.banque.ecriture_non_lettrable'
      using errcode = 'check_violation';
  end if;
  if exists (select 1 from banque.lettrage_etat t
              where t.tenant_id = p_tenant and t.ecriture_id = p_ecriture and t.active) then
    raise exception 'refus.banque.ecriture_deja_lettree' using errcode = 'unique_violation';
  end if;

  select coalesce(max(seq), 0) + 1 into v_seq
    from banque.lettrages where ligne_id = p_ligne and ecriture_id = p_ecriture;

  insert into banque.lettrages (tenant_id, ligne_id, ecriture_id, action, seq, score,
                                ecart_montant, ecart_jours, reference_exacte,
                                pack_version_id, note, decided_by)
  values (p_tenant, p_ligne, p_ecriture, 'lettre', v_seq, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version, p_note, auth.uid())
  returning id into v_id;

  insert into banque.lettrage_etat (ligne_id, tenant_id, ecriture_id, active, score,
                                    ecart_montant, ecart_jours, reference_exacte,
                                    pack_version_id)
  values (p_ligne, p_tenant, p_ecriture, true, coalesce(p_score, 0),
          coalesce(p_ecart_montant, 0), coalesce(p_ecart_jours, 0),
          coalesce(p_reference_exacte, false), p_pack_version)
  on conflict (ligne_id, ecriture_id) do update
    set active = true,
        score = excluded.score,
        ecart_montant = excluded.ecart_montant,
        ecart_jours = excluded.ecart_jours,
        reference_exacte = excluded.reference_exacte,
        pack_version_id = excluded.pack_version_id,
        updated_at = now();

  update banque.releve_lignes
     set status = 'rapprochee', updated_at = now()
   where id = p_ligne;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (p_tenant, auth.uid(), 'banque.lettre', 'banque', 'lettrages', v_id,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'ecriture_id', p_ecriture,
                             'score', p_score, 'ecart_montant', p_ecart_montant,
                             'ecart_jours', p_ecart_jours, 'note', p_note, 'seq', v_seq));

  return jsonb_build_object('lettrage_id', v_id, 'seq', v_seq);
end $function$;
alter function app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid, text)
  owner to portier;
revoke all on function
  app.lettrage_consigner(uuid, uuid, uuid, smallint, numeric, smallint, boolean, uuid, text)
  from public, anon, authenticated;

create or replace function app.tolerance_de_rapprochement(p_pack uuid, p_jour date)
returns numeric
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(
    (select s.value_num from ref.socle_params s
      where s.pack_version_id = p_pack and s.code = 'rapprochement.tolerance_montant'
        and s.valid_from <= p_jour and (s.valid_to is null or s.valid_to >= p_jour)
      order by s.valid_from desc limit 1), 0)
$function$;
comment on function app.tolerance_de_rapprochement(uuid, date) is
  'L''écart de montant qu''un rapprochement admet ce jour-là, expliqué. Sans réglage : aucun.';
revoke all on function app.tolerance_de_rapprochement(uuid, date) from public, anon, authenticated;
grant execute on function app.tolerance_de_rapprochement(uuid, date) to portier;

create or replace function public.banque_lettrer(p_ligne uuid, p_ecriture uuid, p_score smallint,
  p_reference_exacte boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_tenant   uuid := app.ligne_a_lettrer(p_ligne);
  v_note     text := nullif(btrim(p_note), '');
  v_ligne    record;
  v_ecriture record;
begin
  select l.montant, l.at, app.pack_du_dossier(v_tenant, l.at) as pack into v_ligne
    from banque.releve_lignes l where l.id = p_ligne;
  if v_ligne.pack is null then
    raise exception 'refus.referentiel.pack_absent' using errcode = 'no_data_found';
  end if;
  if not app.ecriture_vivante(p_ecriture) then
    raise exception 'refus.banque.ecriture_non_lettrable' using errcode = 'check_violation';
  end if;
  select * into v_ecriture from app.ecriture_face_a_la_ligne(p_ligne, p_ecriture);
  if v_ecriture.montant is null then
    raise exception 'refus.banque.ecriture_autre_compte' using errcode = 'check_violation';
  end if;
  if sign(v_ecriture.montant) <> sign(v_ligne.montant) then
    raise exception 'refus.banque.ecriture_autre_sens' using errcode = 'check_violation';
  end if;
  if v_ecriture.ecart <> 0 then
    if abs(v_ecriture.ecart) > app.tolerance_de_rapprochement(v_ligne.pack, v_ligne.at) then
      raise exception 'refus.banque.ecart_trop_grand' using errcode = 'check_violation';
    end if;
    if v_note is null then
      raise exception 'refus.banque.ecart_sans_explication' using errcode = 'check_violation';
    end if;
  end if;
  return app.lettrage_consigner(v_tenant, p_ligne, p_ecriture, p_score, v_ecriture.ecart,
                                v_ecriture.jours::smallint, p_reference_exacte, v_ligne.pack, v_note);
end
$function$;
comment on function public.banque_lettrer(uuid, uuid, smallint, boolean, text) is
  'Rapproche une ligne de relevé d''une écriture de sa banque. L''écart et les jours se calculent '
  'ici ; un écart demande une explication.';
alter function public.banque_lettrer(uuid, uuid, smallint, boolean, text) owner to portier;
revoke all on function public.banque_lettrer(uuid, uuid, smallint, boolean, text) from public, anon;
grant execute on function public.banque_lettrer(uuid, uuid, smallint, boolean, text) to authenticated;

CREATE OR REPLACE FUNCTION public.banque_reglements_lettrer(p_ligne uuid, p_ecritures uuid[], p_pack_version uuid, p_operation text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid := app.ligne_a_lettrer(p_ligne);
  v_montant numeric;
  v_at      date;
  v_ecr     record;
  v_nature  text;
  v_remplace uuid;
begin
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  select l.montant, l.at into v_montant, v_at from banque.releve_lignes l where l.id = p_ligne;
  -- L'argent : les règlements font exactement la ligne, sur le compte de cette banque.
  if v_montant is distinct from (
       select sum(f.montant)
         from socle.ecritures e
        cross join lateral app.ecriture_face_a_la_ligne(p_ligne, e.id) f
        where e.id = any (p_ecritures) and e.nature = 'reglement') then
    raise exception 'refus.banque.factures_montant' using errcode = 'check_violation';
  end if;
  select n.code into v_nature from ref.natures_d_ecriture_bancaire n
   where n.regle_factures
     and coalesce(n.sens, case when v_montant < 0 then 'debit' else 'credit' end)
         = case when v_montant < 0 then 'debit' else 'credit' end
   order by n.rang limit 1;
  if v_nature is null
     or (p_operation is not null
         and not exists (select 1 from ref.operations_bancaires o where o.code = p_operation)) then
    raise exception 'refus.banque.ecriture_nature' using errcode = 'check_violation';
  end if;
  -- Ce que la ligne avait déjà inscrit, et qu'elle ne tient plus, se défait.
  perform app.ecritures_de_la_ligne_defaire(p_ligne);
  select e.ecriture_id into v_remplace from banque.ecritures_de_ligne e
   where e.ligne_id = p_ligne order by e.created_at desc, e.ecriture_id limit 1;
  for v_ecr in
    select e.id, (v_at - e.date_ecriture)::smallint as jours from socle.ecritures e
     where e.id = any (p_ecritures) order by e.id
  loop
    perform app.lettrage_consigner(v_tenant, p_ligne, v_ecr.id, 100::smallint, 0, v_ecr.jours, true,
                                   p_pack_version, null);
    -- La trace d'un règlement est celle de toute écriture de la ligne : c'est d'elle que part
    -- « Corriger ».
    insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code,
                                           operation_code, remplace_ecriture_id)
    values (v_ecr.id, v_tenant, p_ligne, v_nature, p_operation, v_remplace);
  end loop;
end
$function$;

-- --- 3. Une ligne en devise s'inscrit au cours de son jour -------------------------------------------

CREATE OR REPLACE FUNCTION public.banque_ecriture_inscrire(p_ligne uuid, p_nature text, p_lignes jsonb, p_pack_version uuid, p_operation text DEFAULT NULL::text, p_porteuse uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant  uuid;
  v_entity  uuid;
  v_vis     app.vis_t;
  v_devise  text;
  v_compte  text;
  v_at      date;
  v_label   text;
  v_montant numeric;
  v_status  text;
  v_journal text;
  v_ecr     uuid;
  v_l       jsonb;
  v_i       smallint := 0;
  v_sens    text;
  v_remplace uuid;
  -- Un compte en devise : la monnaie des livres, le cours du jour de la ligne.
  v_livres  text;
  v_cours   uuid;
  v_taux    numeric;
  v_exposant integer;
  v_face    numeric := 0;
  v_origine numeric;
  v_ici     numeric;
begin
  select l.tenant_id, c.entity_id, c.vis, c.devise, c.account_code, l.at, l.label, l.montant,
         l.status
    into v_tenant, v_entity, v_vis, v_devise, v_compte, v_at, v_label, v_montant, v_status
    from banque.releve_lignes l
    join banque.comptes c on c.id = l.compte_id
   where l.id = p_ligne
     for update of l;
  if v_tenant is null then
    raise exception 'refus.introuvable.ligne_de_releve' using errcode = '42501';
  end if;
  -- Les livres d'un dossier confié sont tenus par la comptabilité : la société n'y inscrit rien.
  if not app.tient_les_livres(v_tenant) then
    raise exception 'refus.banque.ecriture_reservee' using errcode = '42501';
  end if;
  if v_status <> 'ouverte'
     or exists (select 1 from banque.lettrage_etat t where t.ligne_id = p_ligne and t.active) then
    raise exception 'refus.banque.ligne_deja_lettree' using errcode = 'unique_violation';
  end if;
  -- Ce que la ligne avait déjà inscrit, et qu'elle ne tient plus, se défait d'abord : l'argent n'est
  -- sorti, ou entré, qu'une fois.
  perform app.ecritures_de_la_ligne_defaire(p_ligne);
  v_sens := case when v_montant < 0 then 'debit' else 'credit' end;

  select coalesce(t.journal_code, n.journal_code) into v_journal
    from ref.natures_d_ecriture_bancaire n
    left join ref.entry_templates t on t.code = n.template_code
   where n.code = p_nature and coalesce(n.sens, v_sens) = v_sens;
  if v_journal is null
     or (p_operation is not null
         and not exists (select 1 from ref.operations_bancaires o
                          where o.code = p_operation and coalesce(o.sens, v_sens) = v_sens)) then
    raise exception 'refus.banque.ecriture_nature' using errcode = 'check_violation';
  end if;

  -- L'argent : une seule ligne sur le compte de la banque, au montant de la ligne du relevé, au
  -- crédit quand l'argent sort, au débit quand il entre. Les autres lignes vont où le comptable
  -- les met, chacune d'un seul côté.
  if jsonb_typeof(p_lignes) <> 'array'
     or (select count(*) from jsonb_array_elements(p_lignes) x
          where x ->> 'account_code' = v_compte) <> 1
     or not exists (select 1 from jsonb_array_elements(p_lignes) x
                     where x ->> 'account_code' = v_compte
                       and (x ->> 'debit')::numeric = greatest(v_montant, 0)
                       and (x ->> 'credit')::numeric = greatest(-v_montant, 0)) then
    raise exception 'refus.banque.ecriture_lignes' using errcode = 'check_violation';
  end if;

  -- Un compte en devise s'inscrit dans la monnaie des livres, au cours que la règle du dossier
  -- désigne pour ce jour. Sans cours, rien ne s'inscrit : un euro n'est pas un dinar.
  select o.currency, d.exposant into v_livres, v_exposant
    from identity.organizations o join ref.devises d on d.code = o.currency where o.id = v_tenant;
  if v_devise <> v_livres then
    select a.id, a.taux / a.unite into v_cours, v_taux
      from (select max(r.valeur) filter (where r.code = 'change.source') as source,
                   max(r.valeur) filter (where r.code = 'change.recul_jours')::integer as recul
              from app.regle_de_change(v_tenant, p_pack_version, v_at) r) g
     cross join lateral app.cours_applicable(v_tenant, v_devise, v_livres, v_at, g.source, g.recul) a;
    if v_cours is null then
      raise exception '%', app.refus_avec_valeurs('refus.banque.cours_a_saisir',
                             'devise', v_devise, 'date', v_at::text)
        using errcode = 'check_violation';
    end if;
  end if;

  -- Une correction : la dernière écriture de cette ligne est contre-passée. La nouvelle prend la
  -- date que prend une contre-passation, celle du jour quand la TVA du mois est déclarée.
  select e.ecriture_id into v_remplace
    from banque.ecritures_de_ligne e
   where e.ligne_id = p_ligne
   order by e.created_at desc, e.ecriture_id limit 1;
  if v_remplace is not null and not app.ecriture_vivante(v_remplace) then
    v_at := app.date_de_contre_passation(v_tenant, v_at);
  else
    v_remplace := null;
  end if;

  insert into socle.ecritures (tenant_id, entity_id, vis, journal, date_ecriture,
                               devise, libelle, pack_version_id, status)
  values (v_tenant, v_entity, v_vis, v_journal, v_at, v_livres, v_label, p_pack_version,
          'proposee')
  returning id into v_ecr;

  -- La ligne de la banque en dernier : elle porte la somme des autres, au millime de l'arrondi.
  for v_l in select x from jsonb_array_elements(p_lignes) with ordinality as t(x, n)
              order by (v_cours is not null and x ->> 'account_code' = v_compte), n loop
    v_i := v_i + 1;
    v_origine := (v_l ->> 'debit')::numeric - (v_l ->> 'credit')::numeric;
    v_ici := case when v_cours is null then v_origine
                  when v_l ->> 'account_code' = v_compte then - v_face
                  else app.arrondi_au_pair(v_origine * v_taux, v_exposant) end;
    v_face := v_face + v_ici;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code, libelle,
                                       debit, credit, tax_code,
                                       devise_origine, montant_origine, taux_de_change, cours_id)
    values (v_tenant, v_ecr, v_i, v_l ->> 'account_code',
            coalesce(nullif(btrim(v_l ->> 'libelle'), ''), v_label),
            greatest(v_ici, 0), greatest(-v_ici, 0), nullif(v_l ->> 'tax_code', ''),
            case when v_cours is not null then v_devise end,
            case when v_cours is not null then abs(v_origine) end, v_taux, v_cours);
  end loop;

  update socle.ecritures
     set status = 'booked', booked_by = auth.uid(), booked_at = now(), updated_at = now()
   where id = v_ecr;

  perform public.banque_lettrer(p_ligne, v_ecr, 100::smallint, false);

  insert into banque.ecritures_de_ligne (ecriture_id, tenant_id, ligne_id, nature_code,
                                         operation_code, porteuse_ligne_id, remplace_ecriture_id)
  values (v_ecr, v_tenant, p_ligne, p_nature, p_operation, p_porteuse, v_remplace);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                               object_id, pack_version_id, payload)
  values (v_tenant, auth.uid(), 'banque.ecriture_inscrite', 'socle', 'ecritures', v_ecr,
          p_pack_version,
          jsonb_build_object('ligne_id', p_ligne, 'nature', p_nature,
                             'operation', p_operation, 'remplace', v_remplace));

  return jsonb_build_object('ecriture_id', v_ecr);
end
$function$;

commit;
