-- Une place ou une société en plus attend son paiement ; le dossier payé reste ouvert.
--
-- Une place ajoutée au-delà de ce que la licence a payé devenait une dette : passé le délai, tout le
-- dossier fermait, y compris la période déjà réglée. Désormais :
--   * la place (ou la société) s'enregistre et attend, en pause : les dernières entrées, dans l'ordre
--     d'ajout, jamais le titulaire, jamais une place payée. Le mécanisme est celui des places données
--     par un package (`pause_de`), avec un motif de plus ;
--   * sa demande de paiement n'est pas une dette (`due_depuis` vide) : elle ne ferme rien ;
--   * une seule demande par licence et par capacité demandée ; aucun passage de nuit ne la rechiffre ;
--   * le renouvellement ne compte que les places ouvertes ; retirer la place retire la demande ;
--   * trois avis au plus : au titulaire à l'ajout, un rappel avant le terme, à la personne qui attend.
-- Un dossier fermé se dit une fois par dette, même quand la demande est rechiffrée chaque jour.

begin;

-- ---------------------------------------------------------------- 1. ce que la licence a payé
create function facturation.capacite_payee(p_licence uuid)
 returns table(places integer, societes integer)
 language plpgsql
 stable security definer rows 1
 set search_path to ''
as $function$
declare
  v_jour date := facturation.jour_de_la_plateforme_ou_null();
  e      facturation.periodes_effectives_v;
  h      facturation.forfait_courant_v;
  oh     ref.offres;
  oe     ref.offres;
  px     record;
begin
  -- Rien ne rend une ligne : aucune limite. En essai, toutes les places servent : la conversion les compte.
  if v_jour is null or facturation.essai_ouvert(p_licence) then
    return;
  end if;
  select x.* into h from facturation.forfait_courant_v x where x.licence_id = p_licence;
  if h.licence_id is null then
    return;
  end if;
  oh := ref.offre_a(h.offre_code, h.offre_depuis);
  select x.* into e from facturation.periodes_effectives_v x
   where x.licence_id = p_licence order by x.fin_effective desc, x.du desc limit 1;
  if e.id is null then
    -- Jamais payée par le titulaire : sa première période comptera toutes les places. Seule une
    -- comptabilité qui paie déjà l'offre entière laisse les places en plus à payer.
    select * into px from facturation.prix_du_cycle(p_licence, h.offre_code, v_jour, 0, 1);
    if px.part_cabinet_ht < px.offre_ht then
      return;
    end if;
    places := oh.sieges_inclus;
    societes := oh.organisations_incluses;
    return next;
    return;
  end if;
  -- Des jours offerts sans période payée : aucune place ne se paie avant leur fin.
  if v_jour >= e.fin_effective
     and exists (select 1 from facturation.periodes_offertes_v g
                  where g.licence_id = p_licence and g.du <= v_jour and g.fin > v_jour) then
    return;
  end if;
  oe := ref.offre_a(e.offre_code, e.du);
  -- La période reprise de l'existant porte les seules places en plus ; les autres, toutes les places.
  places := greatest(oh.sieges_inclus, oe.sieges_inclus,
                     e.places + case when e.cause = 'existant' then oe.sieges_inclus else 0 end);
  societes := greatest(oh.organisations_incluses, oe.organisations_incluses, e.societes);
  return next;
end
$function$;
revoke all on function facturation.capacite_payee(uuid) from public, anon, authenticated;
comment on function facturation.capacite_payee(uuid) is
  'Les places et les sociétés que la licence a payées (ou que son offre comprend). Aucune ligne : aucune limite.';

-- La même lecture pour une session : le titulaire de la licence, ou la plateforme.
create function facturation.ma_capacite_payee(p_licence uuid)
 returns table(places integer, societes integer)
 language sql
 stable security definer rows 1
 set search_path to ''
as $function$
  select c.places, c.societes
    from facturation.licences l
   cross join lateral facturation.capacite_payee(l.id) c
   where l.id = p_licence
     and (l.titulaire = auth.uid() or app.is_platform())
$function$;
revoke all on function facturation.ma_capacite_payee(uuid) from public, anon;
grant execute on function facturation.ma_capacite_payee(uuid) to authenticated;
comment on function facturation.ma_capacite_payee(uuid) is
  'La capacité payée, pour qui lit la licence : son titulaire ou la plateforme (facturation_licences_sel).';

-- Ce que la licence a payé se lit une fois, puis se compare aux entrées dans l'ordre d'ajout. Sous les
-- droits de l'appelant, comme les vues qui la lisent.
create function facturation.en_attente_de_paiement(p_licence uuid)
 returns table(tenant_id uuid, user_id uuid, membership_id uuid)
 language plpgsql
 stable rows 1
 set search_path to ''
as $function$
declare
  v_societes uuid[];
  v_places   integer;
  v_attente  uuid[];
  c          record;
begin
  -- Les sociétés et les personnes données par un package ont leur propre règle.
  select array_agg(lo.tenant_id order by lo.rattachee_le, lo.tenant_id) into v_societes
    from facturation.licence_organisations lo
   where lo.licence_id = p_licence and facturation.societe_comptee(lo.tenant_id)
     and not exists (select 1 from facturation.societes_offertes so where so.tenant_id = lo.tenant_id);
  select count(*) into v_places
    from facturation.licence_organisations lo
    join facturation.licences l on l.id = lo.licence_id
    join identity.memberships m on m.tenant_id = lo.tenant_id
   where lo.licence_id = p_licence and m.role in ('dirigeant', 'collaborateur', 'assistant')
     and m.user_id <> l.titulaire;
  -- Toute offre comprend au moins une société (`ref.offres`) : sans personne en plus, rien n'attend.
  if v_places = 0 and coalesce(cardinality(v_societes), 0) <= 1 then
    return;
  end if;
  -- Une session lit sous les politiques, donc par sa porte gardée ; le serveur lit la capacité elle-même.
  if row_security_active('facturation.licences') then
    select x.places, x.societes into c from facturation.ma_capacite_payee(p_licence) x;
  else
    select x.places, x.societes into c from facturation.capacite_payee(p_licence) x;
  end if;
  if c.places is null then
    return;
  end if;
  v_attente := coalesce(v_societes[c.societes + 1:], '{}');
  return query
  select s.id, null::uuid, null::uuid from unnest(v_attente) s(id)
  union all
  select x.tenant_id, x.user_id, x.membership_id
    from (select m.user_id,
                 (array_agg(m.tenant_id order by m.created_at, m.id))[1] as tenant_id,
                 (array_agg(m.id order by m.created_at, m.id))[1] as membership_id,
                 row_number() over (order by min(m.created_at), m.user_id) as rang
            from facturation.licence_organisations lo
            join facturation.licences l on l.id = lo.licence_id
            join identity.memberships m on m.tenant_id = lo.tenant_id
           where lo.licence_id = p_licence
             and facturation.societe_comptee(lo.tenant_id)
             and m.role in ('dirigeant', 'collaborateur', 'assistant')
             and m.user_id <> l.titulaire
             and not exists (select 1 from facturation.places_donnees_v pd
                              where pd.licence_id = p_licence and pd.user_id = m.user_id)
             -- Une société donnée en pause, ou en attente de paiement, ne prend la place de personne.
             and not exists (select 1 from facturation.societes_donnees_v sd
                              where sd.licence_id = p_licence and sd.tenant_id = lo.tenant_id and not sd.active)
             and lo.tenant_id <> all (v_attente)
           group by m.user_id) x
   where x.rang > c.places;
end
$function$;
revoke all on function facturation.en_attente_de_paiement(uuid) from public, anon;
grant execute on function facturation.en_attente_de_paiement(uuid) to authenticated;
comment on function facturation.en_attente_de_paiement(uuid) is
  'Ce qui attend son paiement sur une licence : une société (user_id vide) ou une personne.';

create view facturation.societes_en_attente_v with (security_invoker = true) as
 select l.id as licence_id, x.tenant_id
   from facturation.licences l
   cross join lateral facturation.en_attente_de_paiement(l.id) x
  where x.user_id is null;
grant select on facturation.societes_en_attente_v to authenticated;
comment on view facturation.societes_en_attente_v is
  'Les sociétés rattachées au-delà de ce qui est payé : les dernières arrivées, en pause jusqu''au paiement.';

create view facturation.places_en_attente_v with (security_invoker = true) as
 select l.id as licence_id, x.user_id, x.tenant_id, x.membership_id
   from facturation.licences l
   cross join lateral facturation.en_attente_de_paiement(l.id) x
  where x.user_id is not null;
grant select on facturation.places_en_attente_v to authenticated;
comment on view facturation.places_en_attente_v is
  'Les personnes entrées au-delà des places payées : les dernières, en pause jusqu''au paiement.';

-- `*_payees` : ce qui est ouvert et se paie au renouvellement ; `*_en_attente` : ce qui se propose en plus.
create or replace view facturation.places_v with (security_invoker = true) as
 SELECT l.id AS licence_id,
    s.organisations,
    p.sieges_occupes,
    s.organisations_payees,
    p.sieges_a_payer - p.sieges_en_attente AS sieges_payes,
    p.sieges_en_attente,
    s.organisations_en_attente
   FROM facturation.licences l
     CROSS JOIN LATERAL ( SELECT COALESCE(array_agg(x.tenant_id) FILTER (WHERE x.user_id IS NULL), '{}'::uuid[]) AS societes,
            COALESCE(array_agg(x.user_id) FILTER (WHERE x.user_id IS NOT NULL), '{}'::uuid[]) AS personnes
           FROM facturation.en_attente_de_paiement(l.id) x) att
     CROSS JOIN LATERAL ( SELECT count(DISTINCT lo.tenant_id) FILTER (WHERE COALESCE(sd.active, true))::integer AS organisations,
            count(DISTINCT lo.tenant_id) FILTER (WHERE sd.tenant_id IS NULL AND lo.tenant_id <> ALL (att.societes))::integer AS organisations_payees,
            count(DISTINCT lo.tenant_id) FILTER (WHERE lo.tenant_id = ANY (att.societes))::integer AS organisations_en_attente
           FROM facturation.licence_organisations lo
             LEFT JOIN facturation.societes_donnees_v sd ON sd.licence_id = lo.licence_id AND sd.tenant_id = lo.tenant_id
          WHERE lo.licence_id = l.id AND facturation.societe_comptee(lo.tenant_id)) s
     CROSS JOIN LATERAL ( SELECT count(*) FILTER (WHERE u.active)::integer AS sieges_occupes,
            count(*) FILTER (WHERE NOT u.donnee)::integer AS sieges_a_payer,
            -- Présente dans la seule société en attente : elle s'ouvrira avec elle.
            count(*) FILTER (WHERE NOT u.donnee AND (u.user_id = ANY (att.personnes) OR u.societe_en_attente))::integer AS sieges_en_attente
           FROM ( SELECT m.user_id,
                    bool_or(COALESCE(pd.active, true)) AS active,
                    bool_or(pd.user_id IS NOT NULL) AS donnee,
                    bool_and(lo.tenant_id = ANY (att.societes)) AS societe_en_attente
                   FROM facturation.licence_organisations lo
                     JOIN identity.memberships m ON m.tenant_id = lo.tenant_id
                     LEFT JOIN facturation.societes_donnees_v sd ON sd.licence_id = lo.licence_id AND sd.tenant_id = lo.tenant_id
                     LEFT JOIN facturation.places_donnees_v pd ON pd.licence_id = lo.licence_id AND pd.user_id = m.user_id
                  WHERE lo.licence_id = l.id AND facturation.societe_comptee(lo.tenant_id) AND COALESCE(sd.active, true) AND (m.role = ANY (ARRAY['dirigeant'::text, 'collaborateur'::text, 'assistant'::text])) AND m.user_id <> l.titulaire
                  GROUP BY m.user_id) u) p;

create or replace function facturation.pause_de(p_tenant uuid, p_personne uuid)
 returns text
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- `societe` : la société entière ; `place` : cette personne seulement ; `*_a_payer` : ajoutée au-delà
  -- de ce qui est payé, elle s'ouvre au paiement ; vide : rien n'est en pause.
  select case
    when exists (select 1 from facturation.societes_offertes so
                   join facturation.licence_organisations lo on lo.tenant_id = so.tenant_id
                   join facturation.societes_donnees_v v
                     on v.licence_id = lo.licence_id and v.tenant_id = so.tenant_id
                  where so.tenant_id = p_tenant and not v.active) then 'societe'
    when exists (select 1 from facturation.licence_organisations lo
                   join facturation.societes_en_attente_v v
                     on v.licence_id = lo.licence_id and v.tenant_id = lo.tenant_id
                  where lo.tenant_id = p_tenant) then 'societe_a_payer'
    when exists (select 1 from identity.memberships m
                   join facturation.places_offertes po on po.membership_id = m.id
                   join facturation.places_donnees_v v
                     on v.licence_id = po.licence_id and v.user_id = m.user_id
                  where m.tenant_id = p_tenant and m.user_id = p_personne and not v.active) then 'place'
    when exists (select 1 from facturation.licence_organisations lo
                   join facturation.places_en_attente_v v
                     on v.licence_id = lo.licence_id and v.user_id = p_personne
                  where lo.tenant_id = p_tenant) then 'place_a_payer'
  end
$function$;

-- ---------------------------------------------------------------- 2. ce qui se propose, à part du dû
create function facturation.capacite_a_proposer(p_licence uuid, p_jour date)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Une place ou une société payante de plus relance la période comme une montée (une seule règle pour
  -- la capacité). Jamais tant qu'une résiliation est programmée (la montée la contredirait, D12).
  select jsonb_build_object('cause', 'montee', 'le', p_jour, 'capacite', true,
                            'offre', coalesce(c.offre_code, h.offre_code))
    from facturation.licences l
    join facturation.places_v p on p.licence_id = l.id
    join facturation.forfait_courant_v h on h.licence_id = l.id
    left join lateral facturation.periode_effective(l.id, p_jour) c on true
   where l.id = p_licence and l.titulaire is not null and l.statut <> 'resiliee'
     and p.sieges_en_attente + p.organisations_en_attente > 0
     and facturation.licence_servie_le(l.id, p_jour)
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = l.id and r.statut = 'programmee')
$function$;
revoke all on function facturation.capacite_a_proposer(uuid, date) from public, anon, authenticated;

-- Ce que la licence doit, chiffré et demandé : une seule écriture pour une dette et pour une proposition.
create function facturation.demande_poser(p_licence uuid, p_devis jsonb, p_due_depuis date, p_jour date, p_acteur uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_tenant uuid := facturation.societe_facturee(p_licence);
  v_ttc    numeric := (p_devis ->> 'ttc')::numeric;
  v_credit numeric;
  v_res    jsonb;
begin
  -- Une licence dont la société a disparu ne se facture à personne : l'échec est nommé, la tour liste la
  -- licence et sa porte désigne la société (S10), plutôt qu'une violation de contrainte sans nom.
  if v_tenant is null then
    raise exception 'refus.facturation.licence_sans_societe' using errcode = 'check_violation';
  end if;
  -- Le solde créditeur (argent déjà reçu, pas encore imputé) ne se redemande jamais : il couvre tout,
  -- la période s'ouvre tout de suite, réglée par lui ; il en couvre une part, on ne demande que le reste.
  v_credit := facturation.solde_crediteur(p_licence);
  if v_credit >= v_ttc then
    perform facturation.demandes_a_retirer(p_licence, 'plus_rien_a_payer', null, true);
    v_res := facturation.periode_ouvrir(p_licence, p_devis, null, p_jour, p_acteur);
    return jsonb_build_object('par_acompte', true, 'periode', v_res);
  end if;
  v_res := facturation.montee_demandee_ouvrir(
    p_licence, v_tenant, p_devis,
    facturation.libelle_d_abonnement(p_devis ->> 'offre', (p_devis -> 'periode' ->> 'du')::date,
                                     (p_devis -> 'periode' ->> 'au_exclu')::date - 1),
    (select l.titulaire from facturation.licences l where l.id = p_licence), p_due_depuis, v_credit);
  if coalesce((v_res ->> 'deja')::boolean, false) then
    return v_res;
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, 'abonnement.a_payer', 'facturation', 'paiements_en_ligne',
          (v_res -> 'paiement' ->> 'paiement_id')::uuid,
          jsonb_build_object('ttc', v_ttc, 'credit_deduit', v_credit, 'cause', p_devis ->> 'cause',
                             'du', p_devis -> 'periode' ->> 'du',
                             'au', (p_devis -> 'periode' ->> 'au_exclu')::date - 1,
                             'due_depuis', p_due_depuis));
  return v_res;
end
$function$;
revoke all on function facturation.demande_poser(uuid, jsonb, date, date, uuid) from public, anon, authenticated;

-- La demande de paiement encore ouverte d'une licence, qu'elle soit due ou proposée.
create function facturation.demande_ouverte(p_licence uuid)
 returns table(demande_id uuid, paiement_id uuid, devis jsonb, due_depuis date, cree_le timestamptz,
               montant_ttc numeric, devise text, etat text)
 language sql
 stable security definer rows 1
 set search_path to ''
as $function$
  select d.id, p.id, d.devis, d.due_depuis, d.cree_le, p.montant_ttc::numeric, p.devise, v.etat
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and v.etat not in ('paye', 'remplace')
     and not exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id)
   order by d.cree_le desc limit 1
$function$;
revoke all on function facturation.demande_ouverte(uuid) from public, anon, authenticated;

create function facturation.capacite_proposer(p_licence uuid, p_jour date, p_acteur uuid, p_rechiffrer boolean default false)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_due    jsonb := facturation.capacite_a_proposer(p_licence, p_jour);
  v_devis  jsonb;
  o        record;
  c        record;
  v_res    jsonb;
  v_tenant uuid;
  v_pid    uuid;
  v_cle    text;
  a        record;
  l        facturation.licences;
begin
  select * into o from facturation.demande_ouverte(p_licence);
  if v_due is not null then
    v_devis := facturation.devis_de_periode(p_licence, 'montee', p_jour, v_due - 'cause' - 'le');
  end if;
  if v_devis is null or v_devis ? 'rien' then
    -- La place est partie ou payée : sa demande disparaît avec elle.
    if o.devis ? 'capacite' then
      insert into facturation.demandes_retirees (demande_id, motif) values (o.demande_id, 'plus_rien_a_payer')
      on conflict (demande_id) do nothing;
    end if;
    return null;
  end if;
  select x.* into l from facturation.licences x where x.id = p_licence;
  -- Qui attend, le dernier arrivé d'abord : une société, sinon une personne.
  select x.genre, x.nom, x.depuis into a
    from (select 'societe' as genre, org.name as nom, lo.rattachee_le as depuis
            from facturation.societes_en_attente_v s
            join facturation.licence_organisations lo on lo.tenant_id = s.tenant_id
            join identity.organizations org on org.id = s.tenant_id
           where s.licence_id = p_licence
          union all
          select 'place', coalesce(nullif(btrim(pr.display_name), ''), u.email::text), m.created_at
            from facturation.places_en_attente_v s
            join identity.memberships m on m.id = s.membership_id
            join auth.users u on u.id = s.user_id
            left join identity.profiles pr on pr.user_id = s.user_id
           where s.licence_id = p_licence) x
   order by x.depuis desc, x.genre desc limit 1;
  if o.demande_id is not null then
    if o.devis ? 'capacite' then
      -- La même capacité, sur la même période : une seule demande, que la nuit ne rechiffre pas.
      if not p_rechiffrer
         and o.devis -> 'places' = v_devis -> 'places' and o.devis -> 'societes' = v_devis -> 'societes'
         and o.devis -> 'offre' = v_devis -> 'offre'
         and o.devis -> 'remplace_id' is not distinct from v_devis -> 'remplace_id' then
        return jsonb_build_object('change', false, 'deja', true, 'paiement',
          (select to_jsonb(v) from facturation.paiements_en_ligne_v v where v.paiement_id = o.paiement_id));
      end if;
    elsif o.cree_le >= a.depuis then
      -- L'offre que le titulaire vient de choisir passe d'abord ; la place se proposera ensuite.
      return null;
    end if;
  end if;
  v_res := facturation.demande_poser(p_licence, v_devis, null, p_jour, p_acteur);
  if v_res ? 'par_acompte' then
    return v_res;
  end if;
  v_tenant := facturation.societe_facturee(p_licence);
  v_pid := (v_res -> 'paiement' ->> 'paiement_id')::uuid;
  v_cle := facturation.cle_de_la_capacite(p_licence, v_devis);
  select * into c from facturation.capacite_payee(p_licence);
  -- Le titulaire, une fois par capacité demandée : un montant qui bouge ne se redit pas.
  if not notif.deja_dit('abonnement.' || a.genre || '_en_attente', v_cle || ':demande') then
    perform notif.emettre(v_tenant, 'abonnement.' || a.genre || '_en_attente',
      jsonb_build_object('paiement_id', v_pid, 'nom', a.nom,
                         'nombre', case a.genre when 'societe' then c.societes else c.places end,
                         'ttc', facturation.montant_en_texte((v_res -> 'paiement' ->> 'montant_ttc')::numeric,
                                                             v_devis ->> 'devise'),
                         'devise', v_devis ->> 'devise'),
      l.titulaire, v_cle || ':demande', notif.fenetre_de('rappel_annuel'));
  end if;
  -- La personne qui attend, une fois, dans l'application seulement.
  for a in
    select s.user_id, s.tenant_id, 'place:' || s.membership_id::text as cle
      from facturation.places_en_attente_v s where s.licence_id = p_licence
  loop
    if not notif.deja_dit('place.en_attente', a.cle) then
      perform notif.emettre(a.tenant_id, 'place.en_attente', '{}'::jsonb, a.user_id, a.cle,
                            notif.fenetre_de('rappel_annuel'));
    end if;
  end loop;
  return v_res;
end
$function$;
revoke all on function facturation.capacite_proposer(uuid, date, uuid, boolean) from public, anon, authenticated;

create function facturation.cle_de_la_capacite(p_licence uuid, p_devis jsonb)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select 'capacite:' || p_licence::text || ':' || (p_devis ->> 'places') || '-' || (p_devis ->> 'societes')
$function$;
revoke all on function facturation.cle_de_la_capacite(uuid, jsonb) from public, anon, authenticated;

create function notif.deja_dit(p_code text, p_sujet_cle text)
 returns boolean
 language sql
 stable security definer
 set search_path to ''
as $function$
  select exists (select 1 from notif.envois x where x.code = p_code and x.sujet_cle = p_sujet_cle)
$function$;
revoke all on function notif.deja_dit(text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. les corps en vigueur, corrigés
-- Chaque corps est relu tel qu'il est, puis corrigé par un remplacement vérifié : un texte absent arrête tout.
create or replace function pg_temp.corriger(p_fonction regprocedure, variadic p_textes text[])
 returns void
 language plpgsql
as $f$
declare
  v_def text := pg_get_functiondef(p_fonction);
  i     integer;
begin
  for i in 1 .. array_length(p_textes, 1) by 2 loop
    if position(p_textes[i] in v_def) = 0 then
      raise exception '% n''a pas la forme attendue : %', p_fonction, left(p_textes[i], 60);
    end if;
    v_def := replace(v_def, p_textes[i], p_textes[i + 1]);
  end loop;
  execute v_def;
end $f$;

do $mig$
declare
  v_def text;
  i     integer;
  j     integer;
begin
  -- `periode_due` ne dit plus que ce qui est DÛ : la capacité en plus se propose à part.
  v_def := pg_get_functiondef('facturation.periode_due(uuid,date)'::regprocedure);
  i := position('  -- Une place ou une société payante de plus relance la période comme une montée' in v_def);
  j := position('  if e.id is null then
    select min(h.effet_du) into v_origine' in v_def);
  if i = 0 or j <= i then
    raise exception 'periode_due n''a pas la forme attendue';
  end if;
  v_def := left(v_def, i - 1) || substr(v_def, j);
  v_def := replace(v_def, '  pv      record;
  o       record;
', '');
  execute v_def;

  -- `du_a_payer` : la dette d'abord ; sans dette, la capacité en plus.
  v_def := pg_get_functiondef('facturation.du_a_payer(uuid,date,uuid)'::regprocedure);
  i := position('  v_tenant := facturation.societe_facturee(p_licence);
  -- Une licence dont la société a disparu' in v_def);
  j := position('  select * into o from facturation.demande_due_ouverte(p_licence);
  if o.demande_id is not null' in v_def);
  if i = 0 or j <= i then
    raise exception 'du_a_payer n''a pas la forme attendue';
  end if;
  v_def := left(v_def, i - 1) || '  v_ttc := (v_devis ->> ''ttc'')::numeric;
  v_credit := facturation.solde_crediteur(p_licence);
' || substr(v_def, j);
  i := position('  v_res := facturation.montee_demandee_ouvrir(' in v_def);
  j := position('  v_pid := (v_res -> ''paiement''' in v_def);
  if i = 0 or j <= i then
    raise exception 'du_a_payer n''a pas la forme attendue (demande)';
  end if;
  v_def := left(v_def, i - 1) || '  v_res := facturation.demande_poser(
    p_licence, v_devis, coalesce(o.due_depuis, facturation.dette_remplacee(p_licence), p_jour), p_jour, p_acteur);
  if v_res ? ''par_acompte'' or coalesce((v_res ->> ''deja'')::boolean, false) then
    return v_res;
  end if;
  v_tenant := facturation.societe_facturee(p_licence);
' || substr(v_def, j);
  i := position('  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (v_tenant, p_acteur, ''abonnement.a_payer''' in v_def);
  if i = 0 then
    raise exception 'du_a_payer n''a pas la forme attendue (audit)';
  end if;
  v_def := left(v_def, i - 1) || '  return v_res;
end $function$';
  v_def := replace(v_def, '    perform facturation.demandes_a_retirer(p_licence, ''plus_rien_a_payer'', null, true);
    return null;
  end if;', '    perform facturation.demandes_a_retirer(p_licence, ''plus_rien_a_payer'', null, true);
    -- Une place ou une société en plus se propose à part : ce n''est pas une dette.
    return facturation.capacite_proposer(p_licence, p_jour, p_acteur);
  end if;');
  if position('capacite_proposer' in v_def) = 0 then
    raise exception 'du_a_payer n''a pas la forme attendue (rien)';
  end if;
  execute v_def;
end
$mig$;

-- Le devis : les places ouvertes, plus celles que l'offre visée comprend ; la demande de capacité compte
-- aussi ce qui attend ; une recharge retirée ne revient pas sur la facture suivante.
select pg_temp.corriger('facturation.devis_de_periode(uuid,text,date,jsonb)',
$a$  select pv.organisations_payees, pv.sieges_payes into v_soc, v_places
    from facturation.places_v pv where pv.licence_id = p_licence;
$a$,
$b$  -- Ce que le devis compte : les places et les sociétés ouvertes, et celles qui attendent quand l'offre
  -- visée les comprend, ou quand le devis est celui de la capacité en plus. Un devis repris (`places`,
  -- `societes`) garde celles qu'il annonçait.
  select coalesce((p_cible ->> 'societes')::integer,
                  case when p_cible ? 'capacite' then pv.organisations_payees + pv.organisations_en_attente
                       else least(pv.organisations_payees + pv.organisations_en_attente,
                                  greatest(pv.organisations_payees, oc.organisations_incluses)) end),
         coalesce((p_cible ->> 'places')::integer,
                  case when p_cible ? 'capacite' then pv.sieges_payes + pv.sieges_en_attente
                       else least(pv.sieges_payes + pv.sieges_en_attente,
                                  greatest(pv.sieges_payes, oc.sieges_inclus)) end)
    into v_soc, v_places
    from facturation.places_v pv
    left join lateral ref.offre_a(v_offre, p_le) oc on true
   where pv.licence_id = p_licence;
$b$,
$a$       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
$a$,
$b$       and not exists (select 1 from facturation.paiements_en_ligne pr where pr.recharge_id = x.id)
       and not exists (select 1 from facturation.recharges_retirees rt where rt.recharge_id = x.id)
$b$,
$a$    'lignes', v_lignes);
end$a$,
$b$    'lignes', v_lignes)
    || case when p_cible ? 'capacite' then jsonb_build_object('capacite', true) else '{}'::jsonb end;
end$b$);

-- Une place en attente occupe l'offre : elle se compte pour un plafond et pour une descente.
select pg_temp.corriger('facturation.empechement_de_forfait(uuid,text,date)',
  'co.sieges_payes as sieges_occupes, co.organisations_payees as organisations',
  'co.sieges_payes + co.sieges_en_attente as sieges_occupes, co.organisations_payees + co.organisations_en_attente as organisations');
select pg_temp.corriger('facturation.descente_possible(uuid,text)',
  'co.sieges_payes as sieges_occupes, co.organisations_payees as organisations',
  'co.sieges_payes + co.sieges_en_attente as sieges_occupes, co.organisations_payees + co.organisations_en_attente as organisations');
select pg_temp.corriger('facturation.place_offerte_inscrire()',
  '(p.sieges_payes > d.sieges_inclus_propres', '(p.sieges_payes + p.sieges_en_attente > d.sieges_inclus_propres');
select pg_temp.corriger('facturation.societe_offerte_inscrire()',
  'and p.organisations_payees > d.organisations_incluses_propres',
  'and p.organisations_payees + p.organisations_en_attente > d.organisations_incluses_propres');

-- Un départ aussi se suit : la demande de la place partie disparaît sans attendre la nuit.
select pg_temp.corriger('facturation.un_changement_se_facture_sur_le_champ()',
$a$  if tg_table_name = 'forfait_historique' then$a$,
$b$  if tg_op = 'DELETE' then
    v_licence := case tg_table_name
                   when 'licence_organisations' then (to_jsonb(old) ->> 'licence_id')::uuid
                   else facturation.licence_de((to_jsonb(old) ->> 'tenant_id')::uuid) end;
    -- Une licence qui n'a plus de société, ou qui n'attendait rien, n'a rien à suivre.
    if not exists (select 1 from facturation.demande_ouverte(v_licence) d where d.devis ? 'capacite') then
      return null;
    end if;
  elsif tg_table_name = 'forfait_historique' then$b$);
create constraint trigger memberships_partis_se_suivent
  after delete on identity.memberships deferrable initially deferred
  for each row execute function facturation.un_changement_se_facture_sur_le_champ();
create constraint trigger licence_organisations_parties_se_suivent
  after delete on facturation.licence_organisations deferrable initially deferred
  for each row execute function facturation.un_changement_se_facture_sur_le_champ();

-- ---------------------------------------------------------------- 4. les avis
insert into notif.preavis (code, jours, valid_from) values ('abonnement.place_rappel', 7, '2026-12-01');

select pg_temp.corriger('notif.prevenir_les_abonnements()',
-- Une dette rechiffrée chaque jour change de paiement, pas de date : son avis se pose une fois.
$a$null::uuid as paiement_id,$a$, $b$null::uuid as paiement_id, null::date as due_depuis,$b$,
$a$d.ferme_le, d.paiement_id, d.montant_ttc,$a$, $b$d.ferme_le, d.paiement_id, d.due_depuis, d.montant_ttc,$b$,
$a$'du:' || r.paiement_id::text end$a$, $b$'du:' || r.licence_id::text || ':' || r.due_depuis::text end$b$,
$a$  -- La comptabilité et son relevé impayé (D11)$a$,
$b$  -- Une place qui attend encore à l'approche du terme payé : un seul rappel par capacité demandée.
  for r in
    select l.id as licence_id, l.titulaire, facturation.societe_facturee(l.id) as tenant,
           d.paiement_id, d.montant_ttc, d.devise, e.fin_effective as terme,
           facturation.cle_de_la_capacite(l.id, d.devis) || ':rappel' as cle
      from facturation.licences l
      cross join lateral facturation.periode_effective(l.id, (select plateforme.jour_de_la_plateforme())) e
      cross join lateral facturation.demande_ouverte(l.id) d
     where l.statut <> 'resiliee' and d.devis ? 'capacite'
  loop
    continue when r.terme - notif.preavis_exige('abonnement.place_rappel') > (select plateforme.jour_de_la_plateforme())
              or notif.deja_dit('abonnement.place_rappel', r.cle);
    perform notif.emettre(r.tenant, 'abonnement.place_rappel',
      jsonb_build_object('fin', to_char(r.terme - 1, 'DD/MM/YYYY'),
                         'paiement_id', r.paiement_id,
                         'ttc', facturation.montant_en_texte(r.montant_ttc, r.devise),
                         'devise', r.devise),
      r.titulaire, r.cle, notif.fenetre_de('rappel_annuel'));
    v_n := v_n + 1;
  end loop;
  -- La comptabilité et son relevé impayé (D11)$b$);
create function notif.preavis_exige(p_code text)
 returns integer
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_jours integer := notif.preavis_en_vigueur(p_code, (select plateforme.jour_de_la_plateforme()));
begin
  -- Un nombre de jours absent est un échec nommé, jamais une valeur de repli.
  if v_jours is null then
    raise exception 'refus.referentiel.manquant' using errcode = 'no_data_found';
  end if;
  return v_jours;
end
$function$;
revoke all on function notif.preavis_exige(text) from public, anon, authenticated;

-- Un dossier fermé se dit une fois par dette.
select pg_temp.corriger('facturation.dossiers_fermes_dire()',
$a$d.demande_id, d.montant_ttc$a$, $b$d.demande_id, d.due_depuis, d.montant_ttc$b$,
$a$where a.object_id = r.demande_id and a.action = 'abonnement.dossier_ferme'$a$,
$b$where a.action = 'abonnement.dossier_ferme'
                             and a.object_id in (select m.id from facturation.montees_demandees m
                                                  where m.licence_id = r.licence_id
                                                    and m.due_depuis = r.due_depuis)$b$);

insert into notif.codes_transactionnels (code, categorie) values
  ('abonnement.place_en_attente', 'avis_de_service'),
  ('abonnement.societe_en_attente', 'avis_de_service'),
  ('abonnement.place_rappel', 'avis_de_service');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('abonnement.place_en_attente', 'email', 'abonnement.place_en_attente', '2026-12-01'),
  ('abonnement.societe_en_attente', 'email', 'abonnement.societe_en_attente', '2026-12-01'),
  ('abonnement.place_rappel', 'email', 'abonnement.place_rappel', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('abonnement.place_en_attente', 'app', 'fr', null, 'Une place attend son paiement',
   'Places payées : {{nombre}}. {{nom}} attend une place en plus : {{ttc}} {{devise}} TTC aujourd''hui. Votre dossier reste ouvert.',
   'Payer', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_en_attente', 'app', 'en', null, 'A seat is waiting for payment',
   'Paid seats: {{nombre}}. {{nom}} is waiting for one more seat: {{ttc}} {{devise}} incl. tax today. Your file stays open.',
   'Pay', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_en_attente', 'app', 'ar', null, 'مقعد في انتظار الدفع',
   'المقاعد المدفوعة: {{nombre}}. {{nom}} في انتظار مقعد إضافي: {{ttc}} {{devise}} باعتبار الأداءات اليوم. ملفكم يبقى مفتوحًا.',
   'الدفع', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_en_attente', 'email', 'fr', 'Malica Office — une place attend son paiement', 'Une place attend son paiement',
   'Places payées : {{nombre}}. {{nom}} attend une place en plus : {{ttc}} {{devise}} TTC aujourd''hui. Le montant est recalculé quand vous ouvrez la page de paiement. Votre dossier reste ouvert.',
   'Ouvrir la place', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_en_attente', 'email', 'en', 'Malica Office — a seat is waiting for payment', 'A seat is waiting for payment',
   'Paid seats: {{nombre}}. {{nom}} is waiting for one more seat: {{ttc}} {{devise}} incl. tax today. The amount is worked out again when you open the payment page. Your file stays open.',
   'Open the seat', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_en_attente', 'email', 'ar', 'Malica Office — مقعد في انتظار الدفع', 'مقعد في انتظار الدفع',
   'المقاعد المدفوعة: {{nombre}}. {{nom}} في انتظار مقعد إضافي: {{ttc}} {{devise}} باعتبار الأداءات اليوم. يُعاد حساب المبلغ عند فتح صفحة الدفع. ملفكم يبقى مفتوحًا.',
   'فتح المقعد', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'app', 'fr', null, 'Une société attend son paiement',
   'Sociétés payées : {{nombre}}. {{nom}} s''ouvrira au paiement : {{ttc}} {{devise}} TTC aujourd''hui. Vos autres sociétés restent ouvertes.',
   'Payer', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'app', 'en', null, 'A company is waiting for payment',
   'Paid companies: {{nombre}}. {{nom}} opens once paid: {{ttc}} {{devise}} incl. tax today. Your other companies stay open.',
   'Pay', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'app', 'ar', null, 'شركة في انتظار الدفع',
   'الشركات المدفوعة: {{nombre}}. تُفتح {{nom}} عند الدفع: {{ttc}} {{devise}} باعتبار الأداءات اليوم. شركاتكم الأخرى تبقى مفتوحة.',
   'الدفع', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'email', 'fr', 'Malica Office — une société attend son paiement', 'Une société attend son paiement',
   'Sociétés payées : {{nombre}}. {{nom}} s''ouvrira au paiement : {{ttc}} {{devise}} TTC aujourd''hui. Le montant est recalculé quand vous ouvrez la page de paiement. Vos autres sociétés restent ouvertes.',
   'Ouvrir la société', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'email', 'en', 'Malica Office — a company is waiting for payment', 'A company is waiting for payment',
   'Paid companies: {{nombre}}. {{nom}} opens once paid: {{ttc}} {{devise}} incl. tax today. The amount is worked out again when you open the payment page. Your other companies stay open.',
   'Open the company', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.societe_en_attente', 'email', 'ar', 'Malica Office — شركة في انتظار الدفع', 'شركة في انتظار الدفع',
   'الشركات المدفوعة: {{nombre}}. تُفتح {{nom}} عند الدفع: {{ttc}} {{devise}} باعتبار الأداءات اليوم. يُعاد حساب المبلغ عند فتح صفحة الدفع. شركاتكم الأخرى تبقى مفتوحة.',
   'فتح الشركة', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'app', 'fr', null, 'Un ajout attend toujours son paiement',
   'Votre période se termine le {{fin}}. Ce que vous avez ajouté reste en pause : {{ttc}} {{devise}} TTC pour l''ouvrir. Votre dossier reste ouvert.',
   'Payer', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'app', 'en', null, 'An addition is still waiting for payment',
   'Your period ends on {{fin}}. What you added stays paused: {{ttc}} {{devise}} incl. tax to open it. Your file stays open.',
   'Pay', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'app', 'ar', null, 'إضافة لا تزال في انتظار الدفع',
   'تنتهي فترتكم في {{fin}}. ما أضفتموه يبقى متوقفًا: {{ttc}} {{devise}} باعتبار الأداءات لفتحه. ملفكم يبقى مفتوحًا.',
   'الدفع', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'email', 'fr', 'Malica Office — un ajout attend toujours son paiement', 'Un ajout attend toujours son paiement',
   'Votre période se termine le {{fin_longue}}. La place ou la société que vous avez ajoutée reste en pause : {{ttc}} {{devise}} TTC pour l''ouvrir. Le montant est recalculé quand vous ouvrez la page de paiement. Votre dossier reste ouvert.',
   'Payer en ligne', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'email', 'en', 'Malica Office — an addition is still waiting for payment', 'An addition is still waiting for payment',
   'Your period ends on {{fin_longue}}. The seat or company you added stays paused: {{ttc}} {{devise}} incl. tax to open it. The amount is worked out again when you open the payment page. Your file stays open.',
   'Pay online', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('abonnement.place_rappel', 'email', 'ar', 'Malica Office — إضافة لا تزال في انتظار الدفع', 'إضافة لا تزال في انتظار الدفع',
   'تنتهي فترتكم في {{fin_longue}}. المقعد أو الشركة التي أضفتموها تبقى متوقفة: {{ttc}} {{devise}} باعتبار الأداءات لفتحها. يُعاد حساب المبلغ عند فتح صفحة الدفع. ملفكم يبقى مفتوحًا.',
   'الدفع عبر الإنترنت', '/pme/payer/{{paiement_id}}', '2026-12-01', 'en_cours'),
  ('place.en_attente', 'app', 'fr', null, 'Votre place n''est pas encore ouverte',
   'Le propriétaire du dossier doit la régler.', null, null, '2026-12-01', 'neutre'),
  ('place.en_attente', 'app', 'en', null, 'Your seat is not open yet',
   'The owner of the file has to pay for it.', null, null, '2026-12-01', 'neutre'),
  ('place.en_attente', 'app', 'ar', null, 'مقعدكم لم يُفتح بعد',
   'على صاحب الملف دفع ثمنه.', null, null, '2026-12-01', 'neutre');

-- ---------------------------------------------------------------- 5. les demandes d'hier
-- Une place en plus demandée comme une dette ne ferme plus aucun dossier : sa demande se retire ici, et
-- le passage du jour la propose à nouveau, sans dette. Rien n'est facturé pour les jours passés.
insert into facturation.demandes_retirees (demande_id, motif)
select d.id, 'plus_rien_a_payer'
  from facturation.montees_demandees d
  join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
 where d.due_depuis is not null and d.devis ->> 'cause' = 'montee'
   and not exists (select 1 from facturation.montees_ouvertes o where o.montee_id = d.id)
   and not exists (select 1 from facturation.demandes_retirees r where r.demande_id = d.id)
   and not exists (select 1 from facturation.paiement_evenements e where e.paiement_id = p.id and e.etat = 'paye');

commit;
