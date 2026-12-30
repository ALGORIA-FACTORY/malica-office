-- Un avoir se rembourse depuis le relevé, dans le sens où va l'argent.
--
-- Le rapprochement ne montrait que les factures : le virement qui rembourse un avoir n'avait aucun
-- vis-à-vis, ou se proposait à l'envers. Un avoir n'est à rembourser que pour ce que sa facture ne
-- devait plus : cette règle, écrite pour les avoirs en devise, se lit maintenant d'un seul endroit,
-- `app.facture_encore_due`. Le sens de l'argent reste celui de `app.sens_du_reglement`.
--
-- REJEU (R11) : `if not exists`, `create or replace` ; l'ancienne valeur se recouvre à l'identique.

begin;

-- --- 1. La famille d'un remboursement ----------------------------------------------------------------

alter table ref.natures_d_ecriture_bancaire
  add column if not exists rembourse_avoirs boolean not null default false;
comment on column ref.natures_d_ecriture_bancaire.rembourse_avoirs is
  'Vrai : la ligne rembourse un avoir, dans l''un ou l''autre sens ; les avoirs à rembourser se cochent.';
update ref.natures_d_ecriture_bancaire
   set rembourse_avoirs = true
 where code in ('remboursement_client', 'remboursement_fournisseur');

-- --- 2. Ce qu'il reste à rendre ------------------------------------------------------------------------

create or replace function app.facture_encore_due(p_avoir uuid, p_compte text, p_inscrit_le timestamptz)
returns numeric
language sql
stable security definer
set search_path to ''
as $function$
  select coalesce(
    (select greatest((s.total_mineur - s.eteint_mineur) / power(10::numeric, d.exposant)
                     - coalesce((select sum(a.origine) from app.avoirs_au_compte(m.id, p_compte) a
                                  where a.avoir_id <> app.version_courante(p_avoir)
                                    and a.rang < p_inscrit_le), 0), 0)
       from (select app.facture_de_l_avoir(p_avoir) as id) m
      cross join lateral capture.solde_de_la_piece(m.id) s
       join ref.devises d on d.code = s.devise
      where m.id is not null
        and not exists (select 1 from socle.ecritures e
                         cross join lateral app.comptes_des_autres_avoirs(e.tenant_id, e.pack_version_id) c
                         where e.piece_id in (select app.versions_de_la_piece(p_avoir))
                           and e.nature = 'piece' and app.ecriture_vivante(e.id)
                           and c.compte = p_compte)), 0)
$function$;
comment on function app.facture_encore_due(uuid, text, timestamptz) is
  'Ce que la facture d''un avoir devait encore, dans sa devise, avant cet avoir et après ceux '
  'd''avant : l''avoir le réduit d''abord, seul l''excédent est à rendre. Zéro sans facture, ou quand '
  'l''avoir est aux « autres avoirs ».';
revoke all on function app.facture_encore_due(uuid, text, timestamptz)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION app.dette_en_devise(p_piece uuid, p_au date DEFAULT NULL::date, p_sauf uuid DEFAULT NULL::uuid)
 RETURNS TABLE(piece_id uuid, tenant_id uuid, sens text, devise text, vers_devise text, decimales integer, pack_version_id uuid, inscrite_le date, compte_tiers text, total numeric, montant numeric, cours_facture numeric, cours_facture_date date, origine_ouverte numeric, valeur_ouverte numeric, avoirs numeric, valeur_avoirs numeric, reevaluee boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with piece as (
    -- Le sens de son règlement : l'avoir d'un fournisseur est une somme à recevoir.
    select c.id, c.tenant_id, app.sens_du_reglement(c.id) as sens, app.est_un_avoir(c.id) as est_avoir,
           app.devise_de_la_piece(c.id) as devise, o.currency as vers, dv.exposant as decimales,
           abs(capture.ttc_mineur(c.id)) as ttc,
           array(select app.versions_de_la_piece(c.id)) as versions
      from capture.pieces c
      join identity.organizations o on o.id = c.tenant_id
      join ref.devises dv on dv.code = o.currency
     where c.id = app.version_courante(p_piece)
       and app.cote_de_la_piece(c.id) is not null and app.piece_lisible(c.id)
  ),
  facture as (
    select p.*, p.ttc / power(10::numeric, d.exposant) as total, d.exposant as exposant
      from piece p join ref.devises d on d.code = p.devise
     where p.devise <> p.vers and p.ttc > 0
  ),
  -- Les lignes du côté du tiers, dans l'écriture vivante de la pièce. Un avoir rendu après le
  -- paiement est aux « autres avoirs » : cette ligne-là, seule, est à rendre.
  lignes as (
    select l.account_code, greatest(l.debit, l.credit)::numeric as montant, l.montant_origine,
           l.taux_de_change, l.cours_id, e.date_ecriture, e.pack_version_id, f.total, e.created_at,
           count(*) over () as n, a.autre, bool_or(a.autre) over () as une_autre,
           -- Saisie sans montant d'origine : la part de cette ligne dans le total.
           case when bool_or(a.autre) over () then sum(greatest(l.debit, l.credit)::numeric) over ()
                else greatest(l.debit, l.credit)::numeric end as ensemble, f.exposant
      from facture f
      join socle.ecritures e on e.piece_id = any (f.versions)
       and e.nature = 'piece' and app.ecriture_vivante(e.id)
      join socle.ecriture_lignes l on l.ecriture_id = e.id
       and ((f.sens = 'facture_achat' and l.credit > 0) or (f.sens = 'facture_vente' and l.debit > 0))
     cross join lateral (
       select f.est_avoir and exists (
         select 1 from app.comptes_des_autres_avoirs(f.tenant_id, e.pack_version_id) c
          where c.compte = l.account_code) as autre) a
  ),
  -- Celle qui porte le total de la facture ; à défaut (une écriture saisie sans cours), la seule.
  tiers as (
    select * from lignes
     where case when une_autre then autre
                else montant_origine = total or (montant_origine is null and n = 1) end
  ),
  tiers_unique as (
    select min(account_code) as compte, min(montant) as montant, min(taux_de_change) as taux,
           (select c.date_du_cours from parametrage.cours_de_change c
             where c.id = min(tiers.cours_id::text)::uuid) as jour,
           min(date_ecriture) as inscrite_le, min(pack_version_id::text)::uuid as pack,
           min(coalesce(montant_origine, round(total * montant / ensemble, exposant))) as origine,
           bool_or(autre) as autre,
           min(created_at) as rang
      from tiers having count(*) = 1
  ),
  -- Ce que la pièce laisse à régler : tout, sauf pour l'avoir resté au compte de sa facture. Il a
  -- d'abord réduit ce qu'elle devait encore ; seul l'excédent est à rendre.
  dette as (
    select t.compte, t.taux, t.jour, t.inscrite_le, t.pack, x.origine,
           case when x.origine = t.origine then t.montant
                else app.arrondi_au_pair(t.montant * x.origine / t.origine, f.decimales) end as montant
      from facture f
     cross join tiers_unique t
     cross join lateral (
       select case when f.est_avoir
                   then greatest(t.origine - app.facture_encore_due(f.id, t.compte, t.rang), 0)
                   else t.origine end as origine) x
     where x.origine > 0
  ),
  -- Ce que les règlements inscrits ont déjà éteint, dans les deux devises.
  regle as (
    select coalesce(sum(x.dette), 0) as valeur, coalesce(sum(app.dette_eteinte(a.id)), 0) as origine
      from facture f
      join dette t on true
      join capture.paiements a on a.piece_id = any (f.versions)
       and a.id is distinct from p_sauf and a.annule_paiement_id is null
       and (p_au is null or a.paye_le <= p_au)
      join socle.ecritures e on e.paiement_id = a.id and e.nature = 'reglement'
       and app.ecriture_vivante(e.id)
     cross join lateral (
       select sum(greatest(l.debit, l.credit)::numeric) as dette
         from socle.ecriture_lignes l
        where l.ecriture_id = e.id and l.account_code = t.compte
          and ((f.sens = 'facture_achat' and l.debit > 0)
            or (f.sens = 'facture_vente' and l.credit > 0))) x
  ),
  -- Ce que les clôtures précédentes y ont ajouté ou retiré.
  reevalue as (
    select coalesce(sum(r.valeur_apres::numeric - r.valeur_avant::numeric), 0) as valeur, count(*) > 0 as une
      from facture f
      join dette t on true
      join socle.reevaluations_de_change r on r.piece_id = any (f.versions)
       and r.compte_tiers = t.compte and app.ecriture_vivante(r.ecriture_id)
     where p_au is null or r.cloture < p_au
  ),
  -- Un avoir inscrit se déduit de ce que son écriture a réellement porté au compte du tiers ; pas
  -- encore inscrit, de sa valeur au cours de la facture. À un jour donné, s'il est inscrit à ce jour.
  avoirs as (
    select coalesce(sum(a.origine), 0) as origine, coalesce(sum(a.valeur), 0) as valeur,
           coalesce(sum(a.origine) filter (where a.valeur is null), 0) as a_inscrire
      from facture f
      join dette t on true
     cross join lateral app.avoirs_au_compte(f.id, t.compte) a
     where p_au is null or a.inscrit_le <= p_au
  )
  select f.id, f.tenant_id, f.sens, f.devise, f.vers, f.decimales, t.pack, t.inscrite_le, t.compte,
         t.origine, t.montant, coalesce(t.taux, t.montant / t.origine), t.jour,
         t.origine - regle.origine, t.montant + reevalue.valeur - regle.valeur,
         avoirs.origine,
         avoirs.valeur + app.arrondi_au_pair(
           case when reevalue.une and t.origine > regle.origine
                then (t.montant + reevalue.valeur - regle.valeur) * avoirs.a_inscrire
                     / (t.origine - regle.origine)
                else t.montant * avoirs.a_inscrire / t.origine end, f.decimales),
         reevalue.une
    from facture f cross join dette t cross join regle cross join reevalue cross join avoirs
$function$;

create or replace function app.reste_a_rendre(p_avoir uuid)
returns table(compte_tiers text, reste numeric, reste_en_devise numeric)
language sql
stable security definer
set search_path to ''
as $function$
  with avoir as (
    select p.id, s.devise, o.currency as livres, e.created_at as inscrit_le,
           abs(s.total_mineur) / power(10::numeric, d.exposant) as total,
           s.eteint_mineur / power(10::numeric, d.exposant) as rendu
      from capture.pieces p
      join identity.organizations o on o.id = p.tenant_id
     cross join lateral capture.solde_de_la_piece(p.id) s
      join ref.devises d on d.code = s.devise
      join socle.ecritures e on e.piece_id in (select app.versions_de_la_piece(p.id))
       and e.nature = 'piece' and app.ecriture_vivante(e.id)
     where p.id = app.version_courante(p_avoir) and app.est_un_avoir(p.id)
  )
  select t.compte, greatest(a.total - app.facture_encore_due(a.id, t.compte, a.inscrit_le) - a.rendu, 0),
         null::numeric
    from avoir a
   cross join lateral (
     select nullif(app.compte_du_tiers_inscrit(a.id, app.cote_de_la_piece(a.id), a.total), '') as compte) t
   where a.devise = a.livres
  union all
  select v.compte_tiers, greatest(v.valeur_ouverte, 0), greatest(v.total - a.rendu, 0)
    from avoir a cross join lateral app.dette_en_devise(a.id) v
   where a.devise <> a.livres
$function$;
comment on function app.reste_a_rendre(uuid) is
  'Ce qu''il reste à rembourser d''un avoir inscrit, dans les livres et dans sa devise, et le compte '
  'du tiers qui le porte. Vide : la pièce n''est pas un avoir, ou n''est pas inscrite.';
revoke all on function app.reste_a_rendre(uuid) from public, anon;
grant execute on function app.reste_a_rendre(uuid) to authenticated;

-- --- 3. Régler depuis une ligne --------------------------------------------------------------------------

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
  v_avoirs  boolean;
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
  -- Le remboursement d'un avoir a sa famille : celle que la comptabilité choisirait elle-même.
  select bool_and(app.est_un_avoir(e.piece_id)) into v_avoirs
    from socle.ecritures e where e.id = any (p_ecritures);
  select n.code into v_nature from ref.natures_d_ecriture_bancaire n
   where case when v_avoirs then n.rembourse_avoirs else n.regle_factures end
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

commit;
