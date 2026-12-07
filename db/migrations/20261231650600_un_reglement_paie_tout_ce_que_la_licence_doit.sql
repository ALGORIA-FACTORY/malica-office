-- Un règlement paie, d'un seul geste, tout ce qu'une licence a d'ouvert ; il fait naître UNE facture,
-- avec une ligne par opération et un seul timbre (décision du CEO du 6 décembre 2026, carte « À régler »).
--
-- ============================================================== NOTE DE CONCEPTION
--
-- Le besoin. La carte « À régler » de la page d'abonnement d'une PME portait un bouton par paiement
-- ouvert : une montée (ou un renouvellement dû) et des recharges se payaient une par une, chacune avec
-- sa facture et son timbre. Le CEO veut UN bouton par licence, qui paie tout, et UNE facture.
--
-- Le modèle, au plus petit. Un règlement EST un paiement en ligne (`objet = 'reglement'`) : la licence,
-- le montant, les liens du prestataire, les CGV, l'idempotence (« payé une fois », `(prestataire,
-- reference)`), la notification signée et la reprise de la tour s'appliquent sans une ligne de plus. Le
-- prestataire reçoit l'identifiant du règlement comme celui de n'importe quel paiement
-- (`developer_tracking_id`, adresses de retour et de notification), et la page `/pme/payer/<id>` le
-- paie comme les autres.
--   - `facturation.reglement_membres` nomme ses paiements (une montée demandée au plus, et des
--     recharges), tous de la même licence, tous ouverts à sa préparation. Ajout seul.
--   - `facturation.reglements_regles` lie le règlement payé à sa facture : il se produit une fois.
--   - `public.reglement_preparer(licence)` est la seule porte : le propriétaire principal seul
--     (`peut_payer`), une licence à la fois (jamais à cheval sur deux licences : une facture par
--     licence, adressée à `societe_facturee`). Un seul paiement ouvert : elle le rend tel quel, et le
--     chemin d'un paiement reste celui d'hier. Deux ou plus : elle rend le règlement ouvert de ces mêmes
--     paiements au même montant, ou en crée un. Le montant est chiffré par la base
--     (`reglement_chiffrer`), jamais lu chez le client.
--   - Montant. HT = somme des HT des paiements. Avec une période (montée, renouvellement) : le taux et
--     le timbre de son devis (le jour où la période payée commence, règle 5 et DEC-FAC-01), et la
--     déduction de solde créditeur qu'elle portait. Recharges seules : la fiscalité du jour, celle de
--     leur facture (`date_fiscale('recharge')`). TVA = arrondi(HT × taux), un timbre. Le règlement coûte
--     donc la somme des paiements moins les timbres en trop.
--   - Avant d'ouvrir une page de carte, `paiement_encore_du` refuse un règlement dont un paiement est
--     réglé ou remplacé (`refus.reglement.perime`), ou dont le montant rechiffré a changé
--     (`refus.paiement.montant_perime`) ; la base le redit avant d'inscrire le lien.
--   - Au « payé » (argent réel), `reglement_paye_produire` : chaque paiement est-il encore à régler (ni
--     payé seul, ni pris par un autre règlement, ni remplacé, ni déjà facturé) ? Sinon refus nommé. Avec
--     une période : son devis, augmenté des lignes de recharges, passe par LE chemin de la période
--     (`demande_ouvrir_sa_periode`, corps extrait de `periode_payee_ouvrir` sans rien changer) : une
--     facture, ses lignes, un timbre, la période, l'imputation de l'argent puis des soldes. Recharges
--     seules : `facture_des_recharges` (corps extrait de `facture_de_recharge`) en fait une facture de
--     recharge à plusieurs lignes. Puis `reglements_regles`, l'audit, le courriel de la facture (son
--     reçu, un seul).
--   - Les paiements d'un règlement payé se lisent « payés » (`paiements_en_ligne_v`) : ils ne se
--     repaient pas seuls (`paiement_second_refus`), et la carte ne les montre plus.
--   - Rien en silence. Un effet qui échoue se range à régulariser (`effet = 'reglement'`), à la tour,
--     repris par `plateforme.paiement_reprendre` ; l'argent reste un solde créditeur de la licence
--     d'ici là (jamais perdu, jamais demandé deux fois). Préparation et règlement s'écrivent à l'audit
--     (`paiement.reglement_prepare`, `paiement.reglement_regle`).
--   - Deux liens payés pour des règlements qui se recouvrent : le second trouve ses paiements déjà
--     réglés, refuse, et son argent devient un solde créditeur (même règle que le second lien payé
--     d'un paiement, DEC-FAC-09).
--
-- Ce qui ne change pas : un paiement seul se prépare, se paie et se facture comme avant (les corps
-- extraits sont appelés à l'identique) ; une facture émise reste figée ; aucun taux ni timbre n'est
-- écrit ici, tout se lit dans la fiscalité datée.

begin;

-- ---------------------------------------------------------------- 1. le règlement, un paiement
alter table facturation.paiements_en_ligne
  drop constraint paiements_en_ligne_objet_check,
  add constraint paiements_en_ligne_objet_check check (objet = any (array[
    'montee', 'recharge', 'annuel', 'facture', 'montee_demandee', 'releve', 'reglement'])),
  drop constraint paiements_credit_deduit_borne,
  add constraint paiements_credit_deduit_borne check (
    credit_deduit::numeric >= 0
    and (credit_deduit::numeric = 0 or objet in ('montee_demandee', 'reglement'))),
  add constraint paiements_reglement_ttc_positif check (objet <> 'reglement' or montant_ttc::numeric > 0);

create table facturation.reglement_membres (
  reglement_id uuid     not null references facturation.paiements_en_ligne (id),
  membre_id    uuid     not null references facturation.paiements_en_ligne (id),
  ordinal      smallint not null check (ordinal >= 1),
  primary key (reglement_id, membre_id),
  unique (reglement_id, ordinal),
  check (reglement_id <> membre_id)
);
create index reglement_membres_membre_idx on facturation.reglement_membres (membre_id);
alter table facturation.reglement_membres enable row level security;
create policy reglement_membres_lire on facturation.reglement_membres
  for select to authenticated
  using (reglement_id in (select p.id from facturation.paiements_en_ligne p));
revoke all on facturation.reglement_membres from public, anon, authenticated;
grant select on facturation.reglement_membres to authenticated;
create trigger reglement_membres_ne_se_reecrivent_pas
  before update or delete on facturation.reglement_membres
  for each row execute function app.deny_mutation();

create table facturation.reglements_regles (
  reglement_id uuid        primary key references facturation.paiements_en_ligne (id),
  facture_id   uuid        not null unique references facturation.factures (id),
  regle_le     timestamptz not null default now()
);
alter table facturation.reglements_regles enable row level security;
create policy reglements_regles_lire on facturation.reglements_regles
  for select to authenticated
  using (reglement_id in (select p.id from facturation.paiements_en_ligne p));
revoke all on facturation.reglements_regles from public, anon, authenticated;
grant select on facturation.reglements_regles to authenticated;
create trigger reglements_regles_ne_se_reecrivent_pas
  before update or delete on facturation.reglements_regles
  for each row execute function app.deny_mutation();

insert into facturation.effets_a_regulariser (code, porte) values
  ('reglement', 'plateforme.paiement_reprendre');

-- ---------------------------------------------------------------- 2. les paiements d'un règlement payé
create or replace view facturation.paiements_en_ligne_v with (security_invoker = true) as
 SELECT p.id AS paiement_id,
    p.licence_id,
    p.objet,
    p.libelle,
    p.montant_ht,
    p.montant_tva,
    p.montant_ttc,
    p.devise,
    p.cree_le,
        CASE
            WHEN (EXISTS ( SELECT 1
               FROM facturation.paiement_evenements e
              WHERE e.paiement_id = p.id AND e.etat = 'paye'::text)) THEN 'paye'::text
            WHEN (EXISTS ( SELECT 1
               FROM facturation.reglement_membres m
                 JOIN facturation.paiement_evenements e ON e.paiement_id = m.reglement_id AND e.etat = 'paye'::text
              WHERE m.membre_id = p.id)) THEN 'paye'::text
            WHEN p.objet = 'montee'::text AND NOT (EXISTS ( SELECT 1
               FROM facturation.forfait_historique c
              WHERE c.licence_id = p.licence_id AND c.effet_au IS NULL AND (c.id = p.forfait_id OR c.garde_forfait_id = p.forfait_id AND c.garde_jusqu_au > CURRENT_DATE))) THEN 'remplace'::text
            WHEN p.objet = 'montee_demandee'::text AND (EXISTS ( SELECT 1
               FROM facturation.montees_demandees d_1
                 JOIN facturation.montees_demandees s ON s.licence_id = d_1.licence_id AND s.cree_le > d_1.cree_le
              WHERE d_1.id = p.montee_demandee_id)) THEN 'remplace'::text
            WHEN p.objet = 'montee_demandee'::text AND (EXISTS ( SELECT 1
               FROM facturation.demandes_retirees r
              WHERE r.demande_id = p.montee_demandee_id)) THEN 'remplace'::text
            WHEN p.objet = 'releve'::text AND (EXISTS ( SELECT 1
               FROM facturation.releve_factures rf
              WHERE rf.releve_id = p.releve_id)) THEN 'remplace'::text
            WHEN p.objet = 'recharge'::text AND (EXISTS ( SELECT 1
               FROM facturation.facture_recharges fr
              WHERE fr.recharge_id = p.recharge_id)) THEN 'remplace'::text
            WHEN d.etat = 'lien_cree'::text AND d.le < (now() - make_interval(mins => (abonnement_reglage() ->> 'lien_valide_minutes'::text)::integer)) THEN 'non_abouti'::text
            ELSE COALESCE(d.etat, 'a_payer'::text)
        END AS etat,
    d.prestataire,
    d.reference,
    d.lien,
    (EXISTS ( SELECT 1
           FROM facturation.paiement_imputations i
          WHERE i.paiement_id = p.id)) AS impute,
    p.payeur_tenant_id,
    p.timbre
   FROM facturation.paiements_en_ligne p
     LEFT JOIN LATERAL ( SELECT e.etat,
            e.prestataire,
            e.reference,
            e.lien,
            e.le
           FROM facturation.paiement_evenements e
          WHERE e.paiement_id = p.id
          ORDER BY e.le DESC, e.id DESC
         LIMIT 1) d ON true;

-- ---------------------------------------------------------------- 3. le chiffre, par la base
-- Le montant d'un règlement : la somme des HT, la TVA et le timbre d'UNE facture, moins le solde
-- créditeur que la période déduisait. Aucun taux ici : celui du devis de la période, sinon celui du jour.
create function facturation.reglement_chiffrer(p_membres uuid[])
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  v_periodes integer;
  v_devises  text[];
  v_ht       numeric;
  v_libelle  text;
  v_taux     numeric;
  v_timbre   numeric;
  v_credit   numeric := 0;
  v_tva      numeric;
  pe         facturation.paiements_en_ligne;
  f          record;
begin
  select count(*) filter (where p.objet = 'montee_demandee'), array_agg(distinct p.devise),
         sum(p.montant_ht::numeric), string_agg(p.libelle, ' ; ' order by u.ord)
    into v_periodes, v_devises, v_ht, v_libelle
    from unnest(p_membres) with ordinality u(id, ord)
    join facturation.paiements_en_ligne p on p.id = u.id;
  -- Deux périodes ne s'ouvrent pas d'un seul paiement : une demande remplace l'autre.
  if v_periodes > 1 then
    raise exception 'refus.reglement.perime' using errcode = 'check_violation';
  end if;
  if coalesce(cardinality(v_devises), 0) <> 1 then
    raise exception 'refus.reglement.devises_differentes' using errcode = 'check_violation';
  end if;
  if v_periodes = 1 then
    select p.* into pe
      from unnest(p_membres) u(id)
      join facturation.paiements_en_ligne p on p.id = u.id
     where p.objet = 'montee_demandee';
    v_taux := pe.taux_tva;
    v_timbre := pe.timbre::numeric;
    v_credit := pe.credit_deduit::numeric;
  else
    select t.taux, t.timbre, t.devise into f
      from facturation.fiscalite_en_vigueur(
             facturation.date_fiscale('recharge', 'titulaire', null, null,
                                      (select facturation.jour_de_la_plateforme()))) t;
    if f.devise is distinct from v_devises[1] then
      raise exception 'refus.reglement.devises_differentes' using errcode = 'check_violation';
    end if;
    v_taux := f.taux;
    v_timbre := f.timbre;
  end if;
  v_tva := round(v_ht * v_taux, facturation.exposant_de_la_devise(v_devises[1]));
  return jsonb_build_object(
    'ht', v_ht, 'taux', v_taux, 'tva', v_tva, 'timbre', v_timbre, 'credit', v_credit,
    'ttc', v_ht + v_tva + v_timbre - v_credit, 'devise', v_devises[1], 'libelle', v_libelle);
end
$function$;
revoke all on function facturation.reglement_chiffrer(uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------- 4. les portes
-- Ce qu'une licence a d'ouvert et que la société paie elle-même : une montée demandée (ou un dû) et
-- des recharges, ni payées, ni remplacées. Le même relevé pour la carte et pour la porte.
create function facturation.paiements_a_regler(p_licence uuid)
 returns uuid[]
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select array_agg(p.id order by p.cree_le, p.id)
    from facturation.paiements_en_ligne p
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where p.licence_id = p_licence and p.payeur_tenant_id is null
     and p.objet in ('montee_demandee', 'recharge')
     and v.etat not in ('paye', 'remplace')
$function$;
revoke all on function facturation.paiements_a_regler(uuid) from public, anon, authenticated;

-- Ce que le propriétaire principal paie d'un geste pour UNE licence. Un paiement ouvert : lui, tel quel.
-- Plusieurs : le règlement ouvert des mêmes paiements au même montant, ou un nouveau.
create function public.reglement_preparer(p_licence uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_membres uuid[];
  v_chiffre jsonb;
  v_id      uuid;
begin
  if p_licence is null or not facturation.peut_payer(p_licence, null) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  -- Une préparation à la fois par licence : deux onglets ne créent pas deux règlements.
  perform pg_advisory_xact_lock(hashtextextended('facturation.reglement:' || p_licence::text, 0));

  v_membres := facturation.paiements_a_regler(p_licence);
  if v_membres is null then
    raise exception 'refus.reglement.rien_a_regler' using errcode = 'check_violation';
  end if;
  if cardinality(v_membres) = 1 then
    return jsonb_build_object('paiement_id', v_membres[1], 'groupe', false);
  end if;

  v_chiffre := facturation.reglement_chiffrer(v_membres);
  select r.id into v_id
    from facturation.paiements_en_ligne r
    join facturation.paiements_en_ligne_v v on v.paiement_id = r.id
   where r.licence_id = p_licence and r.objet = 'reglement' and v.etat <> 'paye'
     and r.montant_ttc::numeric = (v_chiffre ->> 'ttc')::numeric
     and (select array_agg(m.membre_id order by m.membre_id)
            from facturation.reglement_membres m where m.reglement_id = r.id)
         = (select array_agg(x order by x) from unnest(v_membres) x)
   order by r.cree_le desc, r.id
   limit 1;
  if v_id is null then
    insert into facturation.paiements_en_ligne
      (licence_id, objet, libelle, montant_ht, taux_tva, montant_tva, timbre, credit_deduit,
       montant_ttc, devise, cree_par)
    values
      (p_licence, 'reglement', v_chiffre ->> 'libelle', (v_chiffre ->> 'ht')::numeric,
       (v_chiffre ->> 'taux')::numeric, (v_chiffre ->> 'tva')::numeric,
       (v_chiffre ->> 'timbre')::numeric, (v_chiffre ->> 'credit')::numeric,
       (v_chiffre ->> 'ttc')::numeric, v_chiffre ->> 'devise', auth.uid())
    returning id into v_id;
    insert into facturation.reglement_membres (reglement_id, membre_id, ordinal)
    select v_id, u.id, u.ord from unnest(v_membres) with ordinality u(id, ord);
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (facturation.locataire_d_audit(null, p_licence), auth.uid(), 'paiement.reglement_prepare',
            'facturation', 'paiements_en_ligne', v_id,
            jsonb_build_object('licence_id', p_licence, 'membres', to_jsonb(v_membres),
                               'ttc', v_chiffre -> 'ttc', 'devise', v_chiffre -> 'devise'));
  end if;
  return jsonb_build_object('paiement_id', v_id, 'groupe', true);
end
$function$;
revoke all on function public.reglement_preparer(uuid) from public, anon;
grant execute on function public.reglement_preparer(uuid) to authenticated;

-- Les sociétés d'une licence, par leur nom, pour son titulaire (ou la tour) : la carte titre un
-- règlement par elles. Rien pour un autre. (Nommée `noms_des_…` : `facturation.societes_de_la_licence`,
-- 20261231650500, rend l'état de ses sociétés.)
create function facturation.noms_des_societes_de_la_licence(p_licence uuid)
 returns text[]
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select array_agg(o.name::text order by lo.rattachee_le, o.id)
    from facturation.licence_organisations lo
    join identity.organizations o on o.id = lo.tenant_id
   where lo.licence_id = p_licence and o.archived_at is null
     and (facturation.titulaire_de(p_licence) or app.is_platform())
$function$;
revoke all on function facturation.noms_des_societes_de_la_licence(uuid) from public, anon, authenticated;

-- La carte « À régler » : par licence du propriétaire principal, ses sociétés, ses paiements ouverts
-- et ce que le bouton fera payer, chiffré par la base (un seul paiement : le sien ; plusieurs : le
-- règlement, un timbre). Rien ne s'écrit ici ; l'écran n'additionne rien.
create function public.reglements_a_payer()
 returns table (licence_id uuid, societes text[], membres uuid[], montant_ttc numeric,
                timbre numeric, devise text)
 language plpgsql
 stable
 security definer
 set search_path to ''
as $function$
declare
  l record;
  p facturation.paiements_en_ligne;
  c jsonb;
begin
  for l in select x.id from facturation.licences x
            where x.titulaire = auth.uid() order by x.created_at, x.id loop
    continue when not facturation.peut_payer(l.id, null);
    membres := facturation.paiements_a_regler(l.id);
    continue when membres is null;
    if cardinality(membres) = 1 then
      select x.* into p from facturation.paiements_en_ligne x where x.id = membres[1];
      montant_ttc := p.montant_ttc::numeric;
      timbre := p.timbre::numeric;
      devise := p.devise;
    else
      c := facturation.reglement_chiffrer(membres);
      montant_ttc := (c ->> 'ttc')::numeric;
      timbre := (c ->> 'timbre')::numeric;
      devise := c ->> 'devise';
    end if;
    licence_id := l.id;
    societes := facturation.noms_des_societes_de_la_licence(l.id);
    return next;
  end loop;
end
$function$;
revoke all on function public.reglements_a_payer() from public, anon;
grant execute on function public.reglements_a_payer() to authenticated;

-- ---------------------------------------------------------------- 5. les effets, extraits sans changement
-- La période d'une demande payée : le corps qui suivait le contrôle de péremption dans
-- `periode_payee_ouvrir`, tel quel, avec le devis et le paiement en arguments.
create function facturation.demande_ouvrir_sa_periode(
  p_demande uuid, p_paiement uuid, p_devis jsonb, p_reference text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  d        facturation.montees_demandees;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour   date;
  v_ouvert uuid;
begin
  select m.* into d from facturation.montees_demandees m where m.id = p_demande;
  v_jour := greatest((select facturation.jour_de_la_plateforme()), d.le);
  perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
  -- Un seul paiement à la fois par licence : la période se vérifie sur l'état que le précédent a laissé.
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || d.licence_id::text, 0));
  if p_devis is null or not (p_devis ? 'periode') then
    raise exception 'refus.periode.devis_inconnu' using errcode = 'check_violation';
  end if;
  -- Le paiement qui met fin à un essai l'arrête au jour de la demande.
  perform facturation.essai_clore(d.licence_id, d.le, 'paiement');
  -- Une montée ouvre son offre ; une demande DUE règle ce qui est dû sans rien changer : une
  -- descente faite entre-temps reste faite.
  if d.due_depuis is null
     and d.offre_code is distinct from (select c.offre_code from facturation.forfait_courant_v c
                                         where c.licence_id = d.licence_id) then
    perform public.forfait_changer(d.offre_code, d.par_societe, d.le);
  end if;
  perform set_config('malica.paye_d_abord_le', v_jour::text, true);
  perform set_config('malica.reference_du_paiement', p_reference, true);
  perform facturation.periode_ouvrir(d.licence_id, p_devis, p_paiement, v_jour, d.demande_par);
  perform set_config('malica.paye_d_abord_le', '', true);
  perform set_config('malica.reference_du_paiement', '', true);
  select c.id into v_ouvert from facturation.forfait_courant_v c where c.licence_id = d.licence_id;
  -- Reprise d'une ouverture refusée : la ligne du refus reste (ajout seul), la période dit le vrai.
  insert into facturation.montees_ouvertes (montee_id, forfait_id) values (d.id, v_ouvert)
  on conflict (montee_id) do nothing;
  perform set_config('request.jwt.claim.sub', v_rendu, true);
end
$function$;
revoke all on function facturation.demande_ouvrir_sa_periode(uuid, uuid, jsonb, text)
  from public, anon, authenticated;

-- La facture de recharges payées par UN paiement : le corps de `facture_de_recharge`, une ligne par
-- recharge, aux montants du paiement (un timbre), réglée par lui.
create function facturation.facture_des_recharges(
  p_paiement uuid, p_recharges uuid[], p_jour date, p_reference text, p_acteur uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  p      facturation.paiements_en_ligne;
  c      record;
  v_id   uuid;
  v_enc  uuid;
begin
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  select * into c from facturation.consommation_v where licence_id = p.licence_id;

  insert into facturation.factures
    (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
     sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
     nature, couvre_du, couvre_au, inclut_la_base)
  values
    (p.licence_id, facturation.numero_de_facture(p_jour), date_trunc('month', p_jour)::date,
     p_jour, p_jour,
     (select h.offre_code from facturation.forfait_courant_v h where h.licence_id = p.licence_id),
     coalesce(c.organisations, 0), greatest(0, coalesce(c.sieges_occupes - c.sieges_inclus, 0)),
     p.montant_ht, p.taux_tva, p.montant_tva, p.timbre, p.montant_ttc, p.devise,
     'recharge', p_jour, p_jour + 1, false)
  returning id into v_id;

  insert into facturation.facture_lignes
    (facture_id, ordinal, libelle, quantite, prix_unitaire, montant_ht)
  select v_id, u.ord, facturation.libelle_de_recharge(r.lectures, r.origine, r.achetee_le),
         1, coalesce(m.montant_ht, p.montant_ht), coalesce(m.montant_ht, p.montant_ht)
    from unnest(p_recharges) with ordinality u(id, ord)
    join facturation.recharges r on r.id = u.id
    -- Le prix d'une recharge est celui de son paiement, dans un règlement comme seule.
    left join facturation.paiements_en_ligne m on m.recharge_id = r.id and m.id <> p.id;
  insert into facturation.facture_recharges (facture_id, recharge_id)
  select v_id, u.id from unnest(p_recharges) u(id);

  insert into facturation.encaissements (facture_id, montant, moyen, reference, encaisse_le)
  values (v_id, p.montant_ttc, facturation.moyen_encaissement_du_paiement(p.id), p_reference,
          p_jour)
  returning id into v_enc;
  insert into facturation.paiement_imputations (paiement_id, encaissement_id)
  values (p.id, v_enc);

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  select lo.tenant_id, p_acteur, 'facture.emise', 'facturation', 'factures', v_id,
         jsonb_build_object('nature', 'recharge', 'ttc', p.montant_ttc, 'par', 'paiement')
    from (select facturation.societe_facturee(p.licence_id) as tenant_id) lo;
  perform facturation.avertir_de_la_facture(v_id);
  return v_id;
end
$function$;
revoke all on function facturation.facture_des_recharges(uuid, uuid[], date, text, uuid)
  from public, anon, authenticated;

-- La période d'une demande payée : son corps est dans `demande_ouvrir_sa_periode`, appelé à l'identique.
CREATE OR REPLACE FUNCTION facturation.periode_payee_ouvrir(e facturation.paiement_evenements)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  d        facturation.montees_demandees;
  p        facturation.paiements_en_ligne;
  v_rendu  text := coalesce(current_setting('request.jwt.claim.sub', true), '');
  v_jour   date;
begin
  select x.* into p from facturation.paiements_en_ligne x
   where x.id = e.paiement_id and x.objet = 'montee_demandee';
  if p.id is null then
    return;
  end if;
  select m.* into d from facturation.montees_demandees m where m.id = p.montee_demandee_id;
  v_jour := greatest((select facturation.jour_de_la_plateforme()), d.le);

  -- Une demande retirée ou remplacée depuis, payée quand même : l'argent n'ouvre rien à un montant
  -- périmé. Il devient un solde créditeur (la tour le voit), et ce qui est dû se rechiffre avec lui.
  if facturation.demande_perimee(d.id) then
    insert into facturation.montees_ouvertes (montee_id, refus) values (d.id, 'demande_remplacee')
    on conflict (montee_id) do nothing;
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (d.par_societe, d.demande_par, 'paiement.trop_percu', 'facturation',
            'paiements_en_ligne', p.id,
            jsonb_build_object('motif', 'demande_remplacee', 'reference', e.reference,
                               'trop_percu', p.montant_ttc));
    perform set_config('request.jwt.claim.sub', d.demande_par::text, true);
    perform facturation.du_a_payer(d.licence_id, v_jour, d.demande_par);
    perform set_config('request.jwt.claim.sub', v_rendu, true);
    return;
  end if;

  perform facturation.demande_ouvrir_sa_periode(
    d.id, p.id, d.devis, e.prestataire || ' ' || coalesce(e.reference, p.id::text));
end
$function$;

-- La facture d'une recharge payée seule : son corps est dans `facture_des_recharges`, appelé à l'identique.
CREATE OR REPLACE FUNCTION facturation.facture_de_recharge(p_paiement uuid, p_jour date, p_reference text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p      facturation.paiements_en_ligne;
  r      facturation.recharges;
begin
  select x.* into p from facturation.paiements_en_ligne x
   where x.id = p_paiement and x.objet = 'recharge';
  select x.* into r from facturation.recharges x where x.id = p.recharge_id;
  if r.id is null then
    raise exception 'refus.introuvable.recharge' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = r.id) then
    -- Le rejeu du même paiement : sa facture existe, rien à refaire. Une AUTRE facture qui a déjà pris
    -- la recharge, et un argent qui n'a nulle part où s'imputer : c'est un refus nommé (S21), que la
    -- constatation du paiement attrape et range à régulariser. Jamais un `null` silencieux.
    if exists (select 1 from facturation.paiement_imputations i where i.paiement_id = p.id) then
      return null;
    end if;
    raise exception 'refus.recharge.deja_facturee' using errcode = 'check_violation';
  end if;
  return facturation.facture_des_recharges(p.id, array[r.id], p_jour, p_reference, r.achetee_par);
end
$function$;

-- ---------------------------------------------------------------- 6. les portes partagées, un ajout chacune
CREATE OR REPLACE FUNCTION public.paiement_encore_du(p_paiement uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p facturation.paiements_en_ligne;
begin
  select * into p from facturation.paiements_en_ligne where id = p_paiement;
  -- Un règlement ne se paie que si chacun de ses paiements est encore ouvert, au montant que la base
  -- rechiffre ce jour : un paiement réglé ou remplacé entre-temps le périme (jamais deux fois le même dû).
  if p.objet = 'reglement' then
    if exists (select 1 from facturation.reglement_membres m
                 join facturation.paiements_en_ligne_v v on v.paiement_id = m.membre_id
                where m.reglement_id = p.id and v.etat in ('paye', 'remplace')) then
      raise exception 'refus.reglement.perime' using errcode = 'check_violation';
    end if;
    if (facturation.reglement_chiffrer(array(select m.membre_id from facturation.reglement_membres m
                                              where m.reglement_id = p.id order by m.ordinal))
          ->> 'ttc')::numeric <> p.montant_ttc then
      raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
    end if;
    return true;
  end if;
  if p.objet is distinct from 'facture' then
    return true;
  end if;
  if facturation.reste_du_payable(p.facture_id) <> p.montant_ttc then
    raise exception 'refus.paiement.montant_perime' using errcode = 'check_violation';
  end if;
  return true;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.detail_du_paiement(p_paiement uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select case p.objet
    when 'montee_demandee' then
      case when d.devis is null or d.devis -> 'periode' is null then null
           else jsonb_build_object(
             'nature', case when coalesce((d.devis ->> 'annuel')::boolean, false)
                            then 'annuel' else 'abonnement' end,
             'offre', coalesce((ref.offre_a(d.devis ->> 'offre',
                                           (d.devis -> 'periode' ->> 'du')::date)).libelle,
                               d.devis ->> 'offre', d.offre_code),
             'du', (d.devis -> 'periode' ->> 'du')::date,
             'au', (d.devis -> 'periode' ->> 'au_exclu')::date - 1,
             'mois_offerts', (d.devis ->> 'mois_offerts')::integer)
      end
    when 'recharge' then
      case when r.id is null then null
           else jsonb_build_object('nature', 'recharge', 'lectures', r.lectures,
                                   'automatique', r.origine = 'automatique',
                                   'le', r.achetee_le)
      end
    when 'reglement' then
      jsonb_build_object(
        'nature', 'reglement',
        'membres', coalesce((select jsonb_agg(jsonb_build_object(
                               'paiement_id', x.id, 'objet', x.objet, 'libelle', x.libelle,
                               'montant_ht', x.montant_ht::text,
                               'detail', facturation.detail_du_paiement(x.id)) order by m.ordinal)
                               from facturation.reglement_membres m
                               join facturation.paiements_en_ligne x on x.id = m.membre_id
                              where m.reglement_id = p.id), '[]'::jsonb))
    when 'releve' then
      case when rc.id is null then null
           else jsonb_build_object('nature', 'releve', 'periode', rc.periode)
      end
  end
  from facturation.paiements_en_ligne p
  left join facturation.montees_demandees d on d.id = p.montee_demandee_id
  left join facturation.recharges r on r.id = p.recharge_id
  left join facturation.releves_cabinet rc on rc.id = p.releve_id
  where p.id = p_paiement
$function$;

CREATE OR REPLACE FUNCTION plateforme.paiement_reprendre(p_paiement uuid, p_motif text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  p        facturation.paiements_en_ligne;
  e        facturation.paiement_evenements;
  v_effets text[];
  v_effet  text;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  select x.* into p from facturation.paiements_en_ligne x where x.id = p_paiement;
  if p.id is null then
    raise exception 'refus.introuvable.paiement' using errcode = '42501';
  end if;
  -- Un seul geste à la fois par paiement : deux opérateurs ne produisent pas deux factures.
  perform pg_advisory_xact_lock(hashtextextended('reprise:' || p_paiement::text, 0));

  select array_agg(distinct v.effet order by v.effet) into v_effets
    from facturation.paiements_a_regulariser_ouverts_v v
   where v.paiement_id = p_paiement and v.effet in ('periode', 'releve', 'recharge', 'facture', 'reglement');
  if v_effets is null then
    raise exception 'refus.reprise.rien_a_reprendre' using errcode = 'check_violation';
  end if;
  -- Un effet ne se reprend que d'un argent réellement reçu : sinon il n'y a rien à produire.
  select ev.* into e
    from facturation.paiement_evenements ev
    join facturation.prestataires_paiement pp on pp.code = ev.prestataire and pp.fait_entrer_argent
   where ev.paiement_id = p_paiement and ev.etat = 'paye';
  if e.id is null then
    raise exception 'refus.reprise.pas_d_argent_recu' using errcode = 'check_violation';
  end if;

  foreach v_effet in array v_effets loop
    if v_effet = 'periode' then
      -- Le devis payé n'est plus celui de la licence : il ne rouvre rien. L'argent se rend.
      if facturation.demande_perimee(p.montee_demandee_id) then
        raise exception 'refus.periode.devis_obsolete' using errcode = 'check_violation';
      end if;
      perform facturation.periode_payee_ouvrir(e);
    elsif v_effet = 'releve' then
      perform facturation.releve_paye_produire(e);
    elsif v_effet = 'reglement' then
      perform facturation.reglement_paye_produire(e);
    elsif v_effet = 'recharge' then
      perform facturation.recharge_payee_produire(e);
    else
      perform facturation.facture_payee_produire(e);
    end if;
    perform facturation.a_regulariser_clore(p_paiement, v_effet, 'repris', v_motif);
  end loop;
  return jsonb_build_object('paiement', p_paiement, 'effet', v_effets[1], 'effets', to_jsonb(v_effets));
end
$function$;

CREATE OR REPLACE FUNCTION facturation.avertir_du_paiement()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  p          facturation.paiements_en_ligne;
  v_tenant   uuid;
  v_exposant smallint;
begin
  if new.etat <> 'paye'
     or not exists (select 1 from facturation.prestataires_paiement pp
                     where pp.code = new.prestataire and pp.fait_entrer_argent) then
    return new;
  end if;
  select * into p from facturation.paiements_en_ligne where id = new.paiement_id;
  -- La PME dont le paiement a fait naître sa facture, réglée en entier : le courriel de la
  -- facture est son reçu. Un seul courriel par paiement.
  if (p.payeur_tenant_id is null and p.objet in ('montee_demandee', 'recharge', 'reglement')
      or p.objet = 'releve')
     and p.montant_ttc <= coalesce((select sum(en.montant)
                                      from facturation.paiement_imputations i
                                      join facturation.encaissements en on en.id = i.encaissement_id
                                     where i.paiement_id = p.id), 0) then
    return new;
  end if;
  v_tenant := facturation.locataire_d_audit(p.payeur_tenant_id, p.licence_id);
  begin
    select d.exposant into v_exposant from ref.devises d where d.code = p.devise;
    perform notif.emettre(
      v_tenant,
      -- La comptabilité qui paie la facture de ses clients : son bouton mène à SA facturation.
      case when p.payeur_tenant_id is not null then 'paiement.recu.cabinet' else 'paiement.recu' end,
      jsonb_build_object(
        'paiement_id', p.id,
        'objet',       p.libelle,
        'ttc',         to_char(p.montant_ttc, 'FM999G999G990'
                         || case when coalesce(v_exposant, 0) > 0
                                 then 'D' || repeat('0', v_exposant) else '' end),
        'devise',      p.devise,
        'reference',   coalesce(new.reference, p.id::text),
        'le',          to_char(new.le, 'DD/MM/YYYY')),
      p.cree_par,
      'paiement:' || p.id::text);
  exception when others then
    -- Le reçu n'a pas pu partir : l'argent reste constaté, et l'échec est écrit (jamais un silence).
    if v_tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (v_tenant, auth.uid(), 'notification.en_echec', 'facturation', 'paiements_en_ligne', p.id,
              jsonb_build_object('code', 'paiement.recu', 'cle', facturation.cle_du_refus(sqlerrm),
                                 'etat', sqlstate));
    end if;
  end;
  return new;
end
$function$;

CREATE OR REPLACE FUNCTION facturation.avertir_de_la_facture(p_facture uuid, p_fenetre interval DEFAULT '24:00:00'::interval)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_reference text;
  f          facturation.factures;
  v_tenant   uuid;
  v_ttc      text;
  v_reglee   boolean;
  v_n        integer := 0;
begin
  select x.* into f from facturation.factures x where x.id = p_facture;
  if f.id is null or f.payeur_type not in ('titulaire', 'cabinet') then
    return 0;
  end if;
  v_ttc := facturation.montant_en_texte(f.montant_ttc, f.devise);

  -- La facture du mois d'une comptabilité : à chacun de ses experts, en application et par
  -- courriel. Une ligne par société et par offre ; on dit combien d'abonnements elle porte.
  if f.payeur_type = 'cabinet' then
    -- Née du paiement de son relevé (D8), elle est réglée : son avis est aussi le reçu.
    v_reglee := exists (select 1 from facturation.encours_v e
                         where e.facture_id = f.id and e.etat = 'payee');
    v_n := notif.emettre_aux_experts(
      f.payeur_tenant_id,
      case when v_reglee then 'facture.reglee.cabinet' else 'facture.emise.cabinet' end,
      jsonb_build_object(
        'facture_id',  f.id,
        'numero',      f.numero,
        'periode',     to_char(f.periode, 'MM/YYYY'),
        'abonnements', f.organisations::text,
        'ttc',         v_ttc,
        'devise',      f.devise,
        'echeance',    to_char(f.echeance_le, 'DD/MM/YYYY'),
        'reference',   coalesce((select string_agg(distinct e.reference, ', ' order by e.reference)
                                   from facturation.encaissements e where e.facture_id = f.id),
                                '—')),
      'facture:' || f.id::text,
      p_fenetre);
    return v_n;
  end if;

  select lo.tenant_id into v_tenant
    from (select facturation.societe_facturee(f.licence_id) as tenant_id) lo;

  -- Réglée : payée d'abord (une montée, 20261231240000 : la facture naît réglée par le paiement
  -- qui l'a fait émettre), ou déjà entièrement encaissée (un renvoi). Elle le dit, au lieu de
  -- « à régler avant ».
  v_reglee := (coalesce(current_setting('malica.paye_d_abord_le', true), '') = f.emise_le::text
               and f.couvre_du <= f.emise_le and f.couvre_au > f.emise_le)
              or exists (select 1 from facturation.encours_v e
                          where e.facture_id = f.id and e.etat = 'payee');

  -- Une facture née d'un paiement est aussi son reçu (comme Anthropic : un seul courriel) :
  -- elle dit la référence du paiement qui l'a réglée.
  v_reference := coalesce((select string_agg(distinct e.reference, ', ' order by e.reference)
                             from facturation.encaissements e where e.facture_id = f.id),
                           nullif(current_setting('malica.reference_du_paiement', true), ''),
                           '—');

  -- La facture d'une recharge (R-04) naît toujours réglée, de son paiement : son avis dit la
  -- recharge, pas un abonnement.
  if f.nature = 'recharge' then
    return notif.emettre(
      v_tenant,
      'facture.recharge.pme',
      jsonb_build_object(
        'facture_id', f.id,
        'numero',     f.numero,
        'lectures',   (select sum(r.lectures)::text from facturation.facture_recharges fr
                         join facturation.recharges r on r.id = fr.recharge_id
                        where fr.facture_id = f.id),
        'ttc',        v_ttc,
        'devise',     f.devise,
        'reference',  v_reference),
      f.payeur_personne,
      'facture:' || f.id::text,
      p_fenetre);
  end if;

  -- Les jetons de ses gabarits (app et courriel, fr/en/ar) : tous, et rien d'autre.
  return notif.emettre(
    v_tenant,
    case when v_reglee then 'facture.reglee.pme' else 'facture.emise.pme' end,
    jsonb_build_object(
      'facture_id', f.id,
      'numero',     f.numero,
      'offre',      coalesce((ref.offre_a(f.offre_code, f.couvre_du)).libelle, f.offre_code),
      'periode',    to_char(f.periode, 'MM/YYYY'),
      'du',         to_char(f.couvre_du, 'DD/MM/YYYY'),
      'au',         to_char(f.couvre_au - 1, 'DD/MM/YYYY'),
      'ttc',        v_ttc,
      'devise',     f.devise,
      'echeance',   to_char(f.echeance_le, 'DD/MM/YYYY'),
      'reference',  v_reference),
    f.payeur_personne,
    'facture:' || f.id::text,
    p_fenetre);
end
$function$;

-- ---------------------------------------------------------------- 7. le règlement payé
-- Pourquoi un paiement d'un règlement ne peut plus être réglé par lui : payé seul, pris par un autre
-- règlement payé, remplacé, ou déjà facturé. `null` s'il est encore à régler.
create function facturation.membre_deja_regle(p_membre uuid, p_reglement uuid)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select case
    when exists (select 1 from facturation.paiement_evenements e
                  where e.paiement_id = p.id and e.etat = 'paye') then 'paye'
    when exists (select 1 from facturation.reglement_membres m
                   join facturation.paiement_evenements e on e.paiement_id = m.reglement_id
                                                         and e.etat = 'paye'
                  where m.membre_id = p.id and m.reglement_id <> p_reglement) then 'autre_reglement'
    when p.objet = 'montee_demandee'
         and (facturation.demande_perimee(p.montee_demandee_id)
              or exists (select 1 from facturation.montees_ouvertes o
                          where o.montee_id = p.montee_demandee_id)) then 'remplace'
    when p.objet = 'recharge'
         and exists (select 1 from facturation.facture_recharges fr
                      where fr.recharge_id = p.recharge_id) then 'facture'
  end
  from facturation.paiements_en_ligne p
  where p.id = p_membre
$function$;
revoke all on function facturation.membre_deja_regle(uuid, uuid) from public, anon, authenticated;

create function facturation.reglement_paye_produire(e facturation.paiement_evenements)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r         facturation.paiements_en_ligne;
  d         facturation.montees_demandees;
  x         record;
  v_ref     text;
  v_jour    date;
  v_devis   jsonb;
  v_lignes  jsonb := '[]'::jsonb;
  v_rech    jsonb := '[]'::jsonb;
  v_ord     integer;
  v_facture uuid;
  v_membres jsonb;
begin
  if e.etat <> 'paye'
     or not exists (select 1 from facturation.prestataires_paiement pp
                     where pp.code = e.prestataire and pp.fait_entrer_argent) then
    return;
  end if;
  select p.* into r from facturation.paiements_en_ligne p
   where p.id = e.paiement_id and p.objet = 'reglement';
  if r.id is null then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || r.licence_id::text, 0));
  -- Le même règlement rejoué (notification, retour, reprise) : sa facture existe, rien de plus.
  if exists (select 1 from facturation.reglements_regles g where g.reglement_id = r.id) then
    return;
  end if;

  -- Chaque paiement doit être encore à régler : jamais deux factures pour un même dû. Sinon le refus
  -- est nommé, l'argent reste un solde créditeur et la tour le voit.
  for x in
    select m.membre_id, facturation.membre_deja_regle(m.membre_id, r.id) as cause
      from facturation.reglement_membres m where m.reglement_id = r.id order by m.ordinal
  loop
    if x.cause is not null then
      raise exception 'refus.reglement.perime' using errcode = 'check_violation',
        detail = format('paiement %s : %s', x.membre_id, x.cause);
    end if;
  end loop;

  v_ref := e.prestataire || ' ' || coalesce(e.reference, r.id::text);
  v_jour := greatest((select facturation.jour_de_la_plateforme()), e.le::date);
  select dm.* into d
    from facturation.reglement_membres m
    join facturation.paiements_en_ligne pm on pm.id = m.membre_id and pm.objet = 'montee_demandee'
    join facturation.montees_demandees dm on dm.id = pm.montee_demandee_id
   where m.reglement_id = r.id;

  if d.id is not null then
    -- La période et ses recharges sur UNE facture : le devis de la demande, augmenté d'une ligne par
    -- recharge, aux montants du règlement (un timbre, la TVA de la somme).
    v_devis := d.devis;
    select coalesce(max((l ->> 'ordinal')::integer), 0) into v_ord
      from jsonb_array_elements(coalesce(v_devis -> 'lignes', '[]'::jsonb)) l;
    for x in
      select rc.id, rc.lectures, rc.origine, rc.achetee_le, pm.montant_ht::numeric as ht
        from facturation.reglement_membres m
        join facturation.paiements_en_ligne pm on pm.id = m.membre_id and pm.objet = 'recharge'
        join facturation.recharges rc on rc.id = pm.recharge_id
       where m.reglement_id = r.id
       order by m.ordinal
    loop
      v_ord := v_ord + 1;
      v_lignes := v_lignes || jsonb_build_object(
        'ordinal', v_ord,
        'libelle', facturation.libelle_de_recharge(x.lectures, x.origine, x.achetee_le),
        'montant_ht', x.ht);
      v_rech := v_rech || jsonb_build_object('id', x.id);
    end loop;
    v_devis := v_devis || jsonb_build_object(
      'lignes', coalesce(v_devis -> 'lignes', '[]'::jsonb) || v_lignes,
      'recharges', coalesce(v_devis -> 'recharges', '[]'::jsonb) || v_rech,
      'ht', r.montant_ht::numeric,
      'tva', r.montant_tva::numeric,
      'ttc', r.montant_ht::numeric + r.montant_tva::numeric + r.timbre::numeric);
    perform facturation.demande_ouvrir_sa_periode(d.id, r.id, v_devis, v_ref);
    select pp.facture_id into v_facture from facturation.periodes_payees pp where pp.paiement_id = r.id;
  else
    v_facture := facturation.facture_des_recharges(
      r.id,
      array(select pm.recharge_id
              from facturation.reglement_membres m
              join facturation.paiements_en_ligne pm on pm.id = m.membre_id
             where m.reglement_id = r.id order by m.ordinal),
      v_jour, v_ref, r.cree_par);
  end if;
  if v_facture is null then
    raise exception 'refus.reglement.perime' using errcode = 'check_violation';
  end if;

  insert into facturation.reglements_regles (reglement_id, facture_id) values (r.id, v_facture);
  select jsonb_agg(m.membre_id order by m.ordinal) into v_membres
    from facturation.reglement_membres m where m.reglement_id = r.id;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (facturation.locataire_d_audit(null, r.licence_id), coalesce(auth.uid(), r.cree_par),
          'paiement.reglement_regle', 'facturation', 'paiements_en_ligne', r.id,
          jsonb_build_object('facture_id', v_facture, 'membres', v_membres,
                             'ttc', r.montant_ttc, 'reference', e.reference));
end
$function$;
revoke all on function facturation.reglement_paye_produire(facturation.paiement_evenements)
  from public, anon, authenticated;

create function facturation.un_reglement_paye_se_facture()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  begin
    perform facturation.reglement_paye_produire(new);
  exception when others then
    -- Le constat de l'argent ne se défait jamais : l'échec se nomme et se reprend à la tour.
    perform facturation.a_regulariser_inscrire(
      new.paiement_id, 'reglement', facturation.cle_du_refus(sqlerrm),
      jsonb_build_object('etat', sqlstate));
  end;
  return new;
end
$function$;
revoke all on function facturation.un_reglement_paye_se_facture() from public, anon, authenticated;

create trigger un_reglement_paye_se_facture
  after insert on facturation.paiement_evenements
  for each row execute function facturation.un_reglement_paye_se_facture();

commit;
