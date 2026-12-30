-- Une recharge de lectures se paie seule ou avec le reste, et se retire tant qu'elle n'est pas payée.
--
-- 1. `facturation.recharges_v` ne lisait que le paiement propre de la recharge. Payée dans un règlement
--    (un seul geste pour tout ce que la licence doit), elle restait « à payer » et ses lectures fermées.
--    Elle est désormais payée aussi quand un règlement qui la porte est réglé (`reglements_regles`).
-- 2. Une recharge réservée et jamais payée se retire : une ligne s'ajoute, rien ne s'efface. Son paiement
--    se lit alors « remplacé » partout (à régler, page de paiement, règlement) ; un argent arrivé après
--    le retrait n'ouvre rien et reste un solde créditeur.

begin;

create table facturation.recharges_retirees (
  recharge_id uuid primary key references facturation.recharges(id),
  retiree_par uuid not null,
  retiree_le  timestamptz not null default now()
);
comment on table facturation.recharges_retirees is
  'Les recharges réservées, jamais payées, que le propriétaire principal a retirées. Ajout seul.';
alter table facturation.recharges_retirees enable row level security;
alter table facturation.recharges_retirees force row level security;
revoke all on facturation.recharges_retirees from public, anon, authenticated;
grant select on facturation.recharges_retirees to authenticated;
create policy recharges_retirees_lire on facturation.recharges_retirees for select to authenticated
  using (recharge_id in (select r.id from facturation.recharges r));
create trigger recharges_retirees_ne_se_reecrivent_pas
  before delete or update on facturation.recharges_retirees
  for each row execute function app.deny_mutation();

create or replace view facturation.recharges_v with (security_invoker = true) as
 SELECT r.id AS recharge_id,
    r.licence_id,
    r.recharge_code,
    r.lectures,
    r.prix_ht,
    r.achetee_le,
    NULLIF(r.expire_le, 'infinity'::date) AS expire_le,
    r.origine,
    (r.lectures - COALESCE(u.n, 0::bigint))::integer AS restantes,
    NOT ech.expiree AND COALESCE(o.recharges_permises, false) AND pay.payee AS utilisable,
    NOT ech.expiree AND NOT COALESCE(o.recharges_permises, false) AS gelee,
    ech.expiree,
    pay.payee,
    rt.recharge_id IS NOT NULL AS retiree
   FROM facturation.recharges r
     LEFT JOIN facturation.recharges_retirees rt ON rt.recharge_id = r.id
     LEFT JOIN LATERAL ( SELECT count(*) AS n
           FROM facturation.lectures l
          WHERE l.recharge_id = r.id) u ON true
     LEFT JOIN LATERAL ( SELECT r.expire_le < CURRENT_DATE AND (ref.recharge_a(r.recharge_code, CURRENT_DATE)).validite_mois IS NOT NULL AS expiree) ech ON true
     -- Payée : par son propre paiement, par un règlement qui la porte, ou (sans paiement en ligne) par
     -- une facture payée.
     LEFT JOIN LATERAL ( SELECT rt.recharge_id IS NULL AND (r.prix_ht::numeric <= 0::numeric OR (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                     JOIN facturation.paiement_evenements e ON e.paiement_id = p.id AND e.etat = 'paye'::text
                     JOIN facturation.prestataires_paiement pp ON pp.code = e.prestataire AND pp.fait_entrer_argent
                  WHERE p.recharge_id = r.id)) OR (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                     JOIN facturation.reglement_membres m ON m.membre_id = p.id
                     JOIN facturation.reglements_regles g ON g.reglement_id = m.reglement_id
                  WHERE p.recharge_id = r.id)) OR NOT (EXISTS ( SELECT 1
                   FROM facturation.paiements_en_ligne p
                  WHERE p.recharge_id = r.id)) AND (EXISTS ( SELECT 1
                   FROM facturation.facture_recharges fr
                     JOIN facturation.encours_v ev ON ev.facture_id = fr.facture_id
                  WHERE fr.recharge_id = r.id AND ev.etat = 'payee'::text))) AS payee) pay ON true
     LEFT JOIN facturation.forfait_courant_v h ON h.licence_id = r.licence_id
     LEFT JOIN LATERAL ref.offre_a(h.offre_code, h.offre_depuis) o(id, code, libelle, prix_mensuel_ht, lectures_par_organisation, sieges_inclus, sieges_max, prix_siege_sup, lectures_par_siege_sup, organisations_incluses, organisations_max, prix_organisation_sup, effective_from, created_at, rang, recharges_permises, places_comptable_incluses) ON true;

-- Le corps en vigueur est relu, puis corrigé par un remplacement vérifié : un texte absent arrête tout.
do $mig$
declare
  v_def  text;
  v_nouv text;
begin
  -- Le paiement d'une recharge retirée ne se paie plus.
  v_def := pg_get_viewdef('facturation.paiements_en_ligne_v'::regclass, true);
  v_nouv := replace(v_def,
    $t$FROM facturation.facture_recharges fr
              WHERE fr.recharge_id = p.recharge_id)) THEN 'remplace'::text$t$,
    $t$FROM facturation.facture_recharges fr
              WHERE fr.recharge_id = p.recharge_id
            UNION ALL
             SELECT 1
               FROM facturation.recharges_retirees rt
              WHERE rt.recharge_id = p.recharge_id)) THEN 'remplace'::text$t$);
  if v_nouv = v_def then
    raise exception 'paiements_en_ligne_v n''a pas la forme attendue';
  end if;
  execute 'create or replace view facturation.paiements_en_ligne_v with (security_invoker = true) as ' || v_nouv;

  v_def := pg_get_functiondef('facturation.membre_deja_regle(uuid,uuid)'::regprocedure);
  v_nouv := replace(v_def, $t$ then 'facture'
  end$t$, $t$ then 'facture'
    when p.objet = 'recharge'
         and exists (select 1 from facturation.recharges_retirees rt
                      where rt.recharge_id = p.recharge_id) then 'retiree'
  end$t$);
  if v_nouv = v_def then
    raise exception 'membre_deja_regle n''a pas la forme attendue';
  end if;
  execute v_nouv;

  v_def := pg_get_functiondef('facturation.facture_de_recharge(uuid,date,text)'::regprocedure);
  v_nouv := replace(v_def, $t$  return facturation.facture_des_recharges($t$,
    $t$  -- Payée après son retrait : elle ne se facture pas ; l'argent reste un solde créditeur.
  if exists (select 1 from facturation.recharges_retirees rt where rt.recharge_id = r.id) then
    raise exception 'refus.recharge.retiree' using errcode = 'check_violation';
  end if;
  return facturation.facture_des_recharges($t$);
  if v_nouv = v_def then
    raise exception 'facture_de_recharge n''a pas la forme attendue';
  end if;
  execute v_nouv;
end
$mig$;

create function public.recharge_retirer(p_recharge uuid)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r facturation.recharges;
begin
  select x.* into r from facturation.recharges x where x.id = p_recharge;
  if r.id is null or not facturation.titulaire_de(r.licence_id) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || r.licence_id::text, 0));
  -- Payée, offerte ou déjà sur une facture : elle ne se retire plus.
  if exists (select 1 from facturation.facture_recharges fr where fr.recharge_id = r.id)
     or (select v.payee from facturation.recharges_v v where v.recharge_id = r.id) then
    raise exception 'refus.recharge.deja_payee' using errcode = 'check_violation';
  end if;
  insert into facturation.recharges_retirees (recharge_id, retiree_par) values (r.id, auth.uid())
  on conflict (recharge_id) do nothing;
  if found then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (facturation.societe_facturee(r.licence_id), auth.uid(), 'recharge.retiree', 'facturation',
            'recharges', r.id, jsonb_build_object('lectures', r.lectures, 'prix_ht', r.prix_ht));
  end if;
end
$function$;
revoke all on function public.recharge_retirer(uuid) from public, anon;
grant execute on function public.recharge_retirer(uuid) to authenticated;
comment on function public.recharge_retirer(uuid) is
  'Le propriétaire principal retire une recharge réservée et jamais payée. Rien ne s''efface.';

commit;
