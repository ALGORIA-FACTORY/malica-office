-- L'avoir en devise d'une facture : ce qu'elle doit encore s'annule à son cours, le reste se rend.
--
-- Un avoir qui annule tout ou partie d'une facture encore due efface une dette et son coût ensemble :
-- il s'inscrit au cours de la facture, et le compte du tiers se solde. Un avoir reçu après le
-- paiement est une opération nouvelle, au cours de son jour : il va aux « autres avoirs » du tiers
-- jusqu'à son remboursement ou son imputation. Un avoir plus grand que le reste dû se partage.
--
-- Les règlements et les clôtures lisent ensuite ce que l'écriture de l'avoir a réellement porté au
-- compte du tiers, au lieu de le supposer.

begin;

-- --- 1. Les comptes ---------------------------------------------------------------------------------

insert into ref.account_roles (code, libelle, famille, classes_admises, resolution, auxiliaire, note)
values
  ('FOURNISSEUR_AUTRES_AVOIRS', 'Fournisseurs d''exploitation - autres avoirs', 'tiers', '{4}',
   'fixe', 'fournisseur', 'L''avoir reçu après le paiement de sa facture, jusqu''à son remboursement.'),
  ('FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS', 'Fournisseurs d''immobilisations - autres avoirs',
   'tiers', '{4}', 'fixe', 'fournisseur',
   'L''avoir d''une immobilisation, reçu après le paiement de sa facture.'),
  ('CLIENT_AUTRES_AVOIRS', 'Clients - autres avoirs', 'tiers', '{4}', 'fixe', 'client',
   'L''avoir accordé après l''encaissement de sa facture, jusqu''à son remboursement.')
on conflict (code) do nothing;

insert into ref.role_bindings (pack_version_id, role_code, account_code, justification)
select a.pack_version_id, v.role, a.account_code, v.justification
  from ref.accounts a
  join (values
    ('FOURNISSEUR_AUTRES_AVOIRS', '40971', 'NC 01, 4097 « Fournisseurs - autres avoirs ».'),
    ('FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS', '40974', 'NC 01, 4097 « Fournisseurs - autres avoirs ».'),
    ('CLIENT_AUTRES_AVOIRS', '4197', 'NC 01, 4197 « Clients - autres avoirs ».')
  ) v(role, code, justification) on v.code = a.account_code
on conflict (pack_version_id, role_code) do nothing;

-- Les comptes des autres avoirs d'un dossier, et le côté de chacun.
create or replace function app.comptes_des_autres_avoirs(p_tenant uuid, p_pack uuid)
 returns table(role_code text, compte text)
 language sql
 stable
 set search_path to ''
as $function$
  select r.code, c.compte
    from unnest(array['FOURNISSEUR_AUTRES_AVOIRS', 'FOURNISSEUR_IMMOBILISATIONS_AUTRES_AVOIRS',
                      'CLIENT_AUTRES_AVOIRS']) as r(code)
   cross join lateral app.comptes_du_role(p_tenant, r.code, p_pack, null) as c(compte)
   where c.compte is not null
$function$;
revoke all on function app.comptes_des_autres_avoirs(uuid, uuid) from public, anon;
grant execute on function app.comptes_des_autres_avoirs(uuid, uuid) to authenticated;

-- --- 2. L'avoir et sa facture -----------------------------------------------------------------------

-- La facture d'un avoir : celle que la comptabilité a désignée en dernier, à défaut la première à
-- laquelle il est resté rattaché. Nulle sans lien.
create or replace function app.facture_de_l_avoir(p_avoir uuid)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select coalesce(
    (select app.version_courante(r.facture_piece_id) from capture.avoirs_rattaches r
      where r.piece_id in (select app.versions_de_la_piece(p_avoir))
      order by r.decide_le desc, r.id desc limit 1),
    (select x.autre
       from (select app.version_courante(case when r.piece_id = b.id then r.piece_liee_id
                                              else r.piece_id end) as autre,
                    r.created_at, r.rang
               from capture.rattachements r
               join lateral (select v as id from app.versions_de_la_piece(p_avoir) v) b
                 on b.id in (r.piece_id, r.piece_liee_id)
              where r.fait = 'rattache') x
       join capture.pieces o on o.id = x.autre and o.archivee_le is null
        and o.document_kind in ('facture_achat', 'facture_vente')
      where not app.est_un_avoir(x.autre)
        and (select d.fait from capture.dernier_fait_de_la_paire(p_avoir, x.autre) d) = 'rattache'
      order by x.created_at, x.rang limit 1))
   where app.piece_lisible(p_avoir)
$function$;
revoke all on function app.facture_de_l_avoir(uuid) from public, anon;
grant execute on function app.facture_de_l_avoir(uuid) to authenticated;

CREATE OR REPLACE FUNCTION app.avoirs_deduits(p_piece uuid)
 RETURNS TABLE(avoir_id uuid, montant_mineur bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with facture as (
    select f.id, f.document_kind, app.devise_de_la_piece(f.id) as devise
      from capture.pieces f
     where f.id = app.version_courante(p_piece) and app.piece_lisible(f.id)
       and not app.est_un_avoir(f.id)
  ),
  versions as (select v as id from app.versions_de_la_piece(p_piece) v),
  -- Les deux façons de lier : la comptabilité désigne la facture d'un avoir, ou une personne
  -- rattache les deux documents.
  candidats as (
    select app.version_courante(r.piece_id) as id
      from capture.avoirs_rattaches r where r.facture_piece_id in (select id from versions)
    union
    select app.version_courante(r.piece_liee_id)
      from capture.rattachements r where r.piece_id in (select id from versions)
    union
    select app.version_courante(r.piece_id)
      from capture.rattachements r where r.piece_liee_id in (select id from versions)
  ),
  avoirs as (
    select a.id, f.id as facture_id, f.devise
      from candidats c
      join capture.pieces a on a.id = c.id and a.archivee_le is null
      join facture f on f.id <> a.id
     where app.est_un_avoir(a.id)
       and app.devise_de_la_piece(a.id) = f.devise
       -- Un avoir de vente ne se déduit pas d'un achat ; un côté encore inconnu ne l'empêche pas.
       and coalesce(app.cote_de_la_piece(a.id), f.document_kind)
           = f.document_kind
  )
  select v.id, v.montant
    from (
      select a.id,
             -- Ce que l'avoir vaut encore : ce qui en a été remboursé ne se déduit plus.
             abs(capture.ttc_mineur(a.id))
               - coalesce((select sum(r.eteint_mineur)
                             from app.reglements_vivants(array(select app.versions_de_la_piece(a.id))) r
                            where r.devise = a.devise), 0)::bigint as montant
        from avoirs a
       -- Un avoir ne se déduit que d'UNE facture.
       where a.facture_id = app.facture_de_l_avoir(a.id)
    ) v
   where v.montant > 0
$function$;

-- Ce que chaque avoir d'une facture a porté au compte du tiers : dans la devise de la facture et dans
-- les livres. `valeur` nulle : pas encore inscrit. Une part rendue après le paiement n'y est pas.
create or replace function app.avoirs_au_compte(p_facture uuid, p_compte text)
 returns table(avoir_id uuid, origine numeric, valeur numeric, inscrit_le date, rang timestamptz)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select a.avoir_id, x.origine,
         case when e.id is null then null
              when l.valeur is null then 0
              when x.origine = l.origine then l.valeur
              else app.arrondi_au_pair(l.valeur * x.origine / l.origine, dl.exposant) end,
         e.date_ecriture, e.created_at
    from (select app.version_courante(p_facture) as id) f
   cross join lateral app.avoirs_deduits(f.id) a
    join ref.devises d on d.code = app.devise_de_la_piece(f.id)
   cross join lateral (select a.montant_mineur / power(10::numeric, d.exposant) as du) n
    left join lateral (
      select e.id, e.date_ecriture, e.created_at, e.devise, e.tenant_id, e.pack_version_id
        from socle.ecritures e
       where e.piece_id in (select app.versions_de_la_piece(a.avoir_id)) and e.nature = 'piece'
         and app.ecriture_vivante(e.id)
       limit 1) e on true
    left join ref.devises dl on dl.code = e.devise
    left join lateral (
      select sum(greatest(l.debit, l.credit)::numeric) as valeur,
             -- Saisi sans son montant d'origine, l'avoir a porté tout ce qu'il vaut.
             coalesce(sum(l.montant_origine),
                      case when count(*) = 0 then 0
                           -- Partagé à la main avec les autres avoirs : au prorata de ses lignes.
                           else round(n.du * sum(greatest(l.debit, l.credit)::numeric)
                                      / (sum(greatest(l.debit, l.credit)::numeric) + r.valeur),
                                      d.exposant) end) as origine
        from socle.ecriture_lignes l
       cross join lateral (
         select coalesce(sum(greatest(y.debit, y.credit)::numeric), 0) as valeur
           from socle.ecriture_lignes y
          where y.ecriture_id = e.id
            and y.account_code in (select c.compte from app.comptes_des_autres_avoirs(e.tenant_id, e.pack_version_id) c)) r
       where l.ecriture_id = e.id and l.account_code = p_compte
         and case when app.cote_de_la_piece(f.id) = 'facture_achat' then l.debit > 0
                  else l.credit > 0 end
       group by r.valeur) l on e.id is not null
   cross join lateral (select case when e.id is null then n.du else least(n.du, coalesce(l.origine, 0)) end as origine) x
   where app.piece_lisible(p_facture)
$function$;
revoke all on function app.avoirs_au_compte(uuid, text) from public, anon;
grant execute on function app.avoirs_au_compte(uuid, text) to authenticated;

-- Les cours que porte l'écriture de la facture d'un avoir : le sien les reprend.
create or replace function app.cours_de_la_facture_de_l_avoir(p_avoir uuid)
 returns setof uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select distinct l.cours_id
    from socle.ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id and l.cours_id is not null
   where app.est_un_avoir(p_avoir)
     and e.piece_id in (select app.versions_de_la_piece(app.facture_de_l_avoir(p_avoir)))
     and e.nature = 'piece' and app.ecriture_vivante(e.id)
$function$;
-- Seule la proposition d'écriture la demande : une session ne l'appelle pas d'elle-même.
revoke all on function app.cours_de_la_facture_de_l_avoir(uuid) from public, anon, authenticated;
grant execute on function app.cours_de_la_facture_de_l_avoir(uuid) to portier;

-- --- 3. La dette en devise, avoirs compris ----------------------------------------------------------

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
      left join lateral (
        select greatest((s.total_mineur - s.eteint_mineur) / power(10::numeric, f.exposant)
                        - coalesce((select sum(a.origine)
                                      from app.avoirs_au_compte(m.id, t.compte) a
                                     where a.avoir_id <> f.id and a.rang < t.rang), 0), 0) as due
          from (select app.facture_de_l_avoir(f.id) as id) m
         cross join lateral capture.solde_de_la_piece(m.id) s
         where f.est_avoir and not t.autre and m.id is not null) r on true
     cross join lateral (
       select case when f.est_avoir then greatest(t.origine - coalesce(r.due, 0), 0)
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

CREATE OR REPLACE FUNCTION app.reglement_converti(p_paiement uuid, p_retenu numeric DEFAULT 0)
 RETURNS TABLE(compte_tiers text, dette_totale numeric, montant_origine numeric, dette numeric, tresorerie numeric, cours_facture numeric, cours_facture_date date, exercice_clos_depuis boolean, reevaluee boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select d.compte_tiers, d.montant, d.total,
         -- Le règlement qui solde la facture éteint ce qui reste de la dette, au dernier chiffre.
         -- Un avoir ne rend pas plus que ce qu'il reste à rendre.
         case when p.eteint > d.origine_ouverte and app.est_un_avoir(p.piece_id) then null
              when p.eteint = d.origine_ouverte then d.valeur_ouverte
              when d.avoirs > 0 and p.eteint = d.origine_ouverte - d.avoirs
                then d.valeur_ouverte - d.valeur_avoirs
              when d.reevaluee and d.origine_ouverte > 0
                then app.arrondi_au_pair(d.valeur_ouverte * p.eteint / d.origine_ouverte, d.decimales)
              else app.arrondi_au_pair(d.montant * p.eteint / d.total, d.decimales) end,
         (select app.arrondi_au_pair(p.paye * c.taux_unitaire, d.decimales)
            from app.cours_du_reglement(p.id) c where c.cours_id is not null),
         d.cours_facture, d.cours_facture_date,
         exists (
           select 1
             from identity.fiches_fiscales f
            cross join lateral generate_series(extract(year from d.inscrite_le)::integer,
                                               extract(year from p.paye_le)::integer) as an
            -- Sans clôture saisie, la fonction refuse : elle ne s'appelle donc que si la fiche la dit.
            cross join lateral (select case when f.cloture_exercice is not null
                                            then app.cloture_de_l_exercice(p.tenant_id, an) end as jour) c
            where f.tenant_id = p.tenant_id and f.valid_to is null
              and c.jour >= d.inscrite_le and c.jour < p.paye_le
              and not exists (
                select 1 from socle.reevaluations_de_change r
                 where r.piece_id in (select app.versions_de_la_piece(d.piece_id))
                   and r.cloture >= c.jour and app.ecriture_vivante(r.ecriture_id))),
         d.reevaluee
    from (select x.*, x.montant_mineur / power(10::numeric, dp.exposant) as paye,
                 x.montant_mineur / power(10::numeric, dp.exposant) + coalesce(p_retenu, 0) as eteint
            from capture.paiements x join ref.devises dp on dp.code = x.devise
           where x.id = p_paiement) p
   cross join lateral app.dette_en_devise(p.piece_id, null, p.id) d
   where p.devise = d.devise
$function$;

-- Ce que l'avoir en devise d'une facture annule de ce qu'elle doit encore (`part_due`, au cours de la
-- facture), et ce qu'il laisse à rendre (`part_rendue`, au cours de son jour). Inscrit, son écriture
-- le dit ; avant, les faits du jour : le total, les règlements, les autres avoirs inscrits.
create or replace function app.avoir_en_devise(p_avoir uuid, p_facture uuid default null)
 returns table(facture_id uuid, devise text, vers_devise text, compte_tiers text, total numeric,
               valeur numeric, cours_facture numeric, cours_facture_id uuid, cours_facture_date date,
               total_avoir numeric, reste numeric, valeur_du_reste numeric, part_due numeric,
               part_rendue numeric, reevaluee boolean, tva_retenue boolean)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select f.id, d.devise, d.vers_devise, d.compte_tiers, d.total, d.montant, d.cours_facture,
         (select min(c::text)::uuid from (
            select distinct l.cours_id as c
              from socle.ecritures e join socle.ecriture_lignes l on l.ecriture_id = e.id
             where e.piece_id in (select app.versions_de_la_piece(f.id)) and e.nature = 'piece'
               and app.ecriture_vivante(e.id) and l.cours_id is not null) k having count(*) = 1),
         d.cours_facture_date, a.total, r.reste, r.valeur, p.due, a.total - p.due, d.reevaluee,
         exists (select 1
                   from capture.paiements x
                   join socle.ecritures e on e.paiement_id = x.id and e.nature = 'reglement'
                    and app.ecriture_vivante(e.id)
                  cross join lateral app.retenues_declarees(e.id) t
                  where x.piece_id in (select app.versions_de_la_piece(f.id))
                    and t.compte_de_tva is not null)
    from (select app.version_courante(p_avoir) as id,
                 abs(capture.ttc_mineur(app.version_courante(p_avoir))) as mineur) v
    join (select 1) un on app.est_un_avoir(v.id)
   cross join lateral (
     select app.version_courante(coalesce(p_facture, app.facture_de_l_avoir(v.id))) as id) f
   cross join lateral app.dette_en_devise(f.id) d
    join ref.devises dv on dv.code = d.devise
   cross join lateral (select v.mineur / power(10::numeric, dv.exposant) as total) a
    left join lateral (
      select x.origine, x.valeur, x.rang from app.avoirs_au_compte(f.id, d.compte_tiers) x
       where x.avoir_id = v.id) sien on true
   cross join lateral (
     select coalesce(sum(x.origine), 0) as origine, coalesce(sum(x.valeur), 0) as valeur
       from app.avoirs_au_compte(f.id, d.compte_tiers) x
      where x.avoir_id <> v.id and x.valeur is not null) autres
   cross join lateral capture.solde_de_la_piece(f.id) s
   cross join lateral (
     select greatest(least(d.origine_ouverte,
                           (s.total_mineur - s.eteint_mineur) / power(10::numeric, dv.exposant))
                     - autres.origine, 0) as reste,
            d.origine_ouverte - autres.origine as ouverte,
            d.valeur_ouverte - autres.valeur as valeur_ouverte) o
   cross join lateral (
     select o.reste,
            case when o.reste = o.ouverte then o.valeur_ouverte
                 when d.reevaluee and o.ouverte > 0
                   then app.arrondi_au_pair(o.valeur_ouverte * o.reste / o.ouverte, d.decimales)
                 else app.arrondi_au_pair(d.montant * o.reste / d.total, d.decimales) end as valeur) r
   cross join lateral (
     select case when sien.valeur is not null then sien.origine
                 else least(a.total, r.reste) end as due) p
   where app.devise_de_la_piece(v.id) = d.devise and a.total > 0
$function$;
revoke all on function app.avoir_en_devise(uuid, uuid) from public, anon;
grant execute on function app.avoir_en_devise(uuid, uuid) to authenticated;

-- Le cours de la pièce elle-même dans son écriture. Un avoir en porte un autre, celui de sa facture :
-- ce n'est pas le sien.
create or replace function app.cours_de_l_ecriture_de_la_piece(p_piece uuid)
 returns uuid
 language sql
 stable security definer
 set search_path to ''
as $function$
  select l.cours_id
    from socle.ecritures e
    join socle.ecriture_lignes l on l.ecriture_id = e.id
   where e.piece_id = p_piece
     and e.nature = 'piece' and e.status = 'booked' and e.reverses_id is null
     and not exists (select 1 from socle.ecritures r
                      where r.reverses_id = e.id and r.status = 'booked')
     and l.cours_id is not null
     and l.cours_id not in (select c from app.cours_de_la_facture_de_l_avoir(p_piece) c)
     and app.piece_lisible(p_piece)
   limit 1
$function$;

-- --- 4. L'écriture proposée porte le cours de sa pièce, ou celui de la facture qu'elle annule -------

CREATE OR REPLACE FUNCTION public.socle_ecriture_propose(p_piece uuid, p_journal text, p_date date, p_libelle text, p_pack_version uuid, p_lignes jsonb, p_devise text, p_paiement uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;
  v_entity uuid;
  v_vis    app.vis_t;
  v_nature text := case when p_paiement is null then 'piece' else 'reglement' end;
  v_ecr    uuid;
  v_inscrite uuid;
  v_l      jsonb;
  v_i      smallint := 0;
  v_devise_du_dossier text;
  v_controles jsonb;
  v_cours_juge uuid;
  v_cours_admis uuid[];
begin
  -- Le verrou de la pièce sérialise deux clics, deux onglets, deux personnes.
  -- Une photo reprise se lit à sa version courante : c'est elle qu'on
  -- verrouille, et elle qui dit le dossier, l'établissement et le côté.
  select tenant_id, entity_id, vis into v_tenant, v_entity, v_vis
    from capture.pieces where id = app.version_courante(p_piece) for update;
  if v_tenant is null then
    raise exception 'refus.introuvable.piece' using errcode = '42501';
  end if;
  -- Les livres d'un dossier sont dans SA devise : une pièce en devise se
  -- convertit avant (la proposition le fait, au cours de la règle de change).
  select o.currency into v_devise_du_dossier from identity.organizations o where o.id = v_tenant;
  if p_devise is distinct from v_devise_du_dossier then
    raise exception 'refus.ecriture.devise_du_dossier' using errcode = '22023';
  end if;
  -- Une ligne convertie porte LE cours de la pièce, jamais un autre (revue de
  -- #148 : la porte recopiait le cours, le taux et l'origine qu'on lui
  -- donnait). Ce cours est celui que le DERNIER jugement de la pièce a lu,
  -- jugement encore à jour ; la devise d'origine est celle du cours, le taux
  -- celui du cours pour une unité.
  if exists (select 1 from jsonb_array_elements(p_lignes) l
              where nullif(l ->> 'cours_id', '') is not null
                 or nullif(l ->> 'devise_origine', '') is not null) then
    if p_paiement is not null then
      -- Un règlement en devise porte LE cours du jour où il a été payé.
      select c.cours_id into v_cours_juge from app.cours_du_reglement(p_paiement) c;
      v_cours_admis := array_remove(array[v_cours_juge], null);
    else
    -- Le jugement que la proposition a lu : celui de cette pièce.
    select a.controles into v_controles
      from capture.analyses a
     where a.piece_id = p_piece
     order by a.created_at desc
     limit 1;
    select (k -> 'preuves' -> 'cours' ->> 'id')::uuid into v_cours_juge
      from jsonb_array_elements(case when jsonb_typeof(v_controles) = 'array' then v_controles
                                     else '[]'::jsonb end) k
     where k ->> 'code' = 'cours_de_change' and k ->> 'statut' = 'reserve'
     limit 1;
    -- Un avoir annule sa facture au cours où elle est inscrite : ce cours-là est le sien aussi.
    v_cours_admis := array(select c from app.cours_de_la_facture_de_l_avoir(p_piece) c);
    if app.cours_du_jugement_a_jour(v_tenant, v_controles) then
      v_cours_admis := array_remove(v_cours_admis || v_cours_juge, null);
    end if;
    end if;
    if cardinality(v_cours_admis) = 0 then
      raise exception 'refus.ecriture.cours_perime' using errcode = '22023';
    end if;
    if exists (
      select 1
        from jsonb_array_elements(p_lignes) l
       where (nullif(l ->> 'cours_id', '') is not null
              or nullif(l ->> 'devise_origine', '') is not null)
         and ((nullif(l ->> 'cours_id', '')::uuid = any (v_cours_admis)) is not true
          or (l ->> 'montant_origine') is null
          or not app.cours_de_la_ligne_conforme((l ->> 'cours_id')::uuid,
                                                l ->> 'devise_origine',
                                                v_devise_du_dossier,
                                                (l ->> 'taux_de_change')::numeric))) then
      raise exception 'refus.ecriture.cours_de_la_ligne' using errcode = '22023';
    end if;
  end if;
  if p_paiement is not null
     and not exists (select 1 from capture.paiements
                      where id = p_paiement and piece_id = p_piece) then
    raise exception 'refus.ecriture.reglement_d_une_autre_piece' using errcode = '22023';
  end if;

  -- Un règlement inscrit l'est une fois : redemander rend la même écriture —
  -- le règlement est lisible de la PME qui le demande.
  select e.id into v_inscrite
    from socle.ecritures e
   where e.piece_id = p_piece and e.nature = v_nature
     and e.paiement_id is not distinct from p_paiement
     and app.ecriture_vivante(e.id)
   limit 1;
  if v_inscrite is not null and v_nature = 'reglement' then
    return v_inscrite;
  end if;
  -- Une pièce déjà inscrite se réimpute, elle ne se propose pas : la base le
  -- dit, même quand l'écriture est celle du cabinet, que la PME ne lit pas.
  if v_inscrite is not null
     or app.piece_a_une_ecriture_vivante(p_piece, v_nature, p_paiement) then
    raise exception 'refus.ecriture.reimputer'
      using errcode = 'check_violation', hint = 'piece.deja_inscrite';
  end if;

  -- La proposition ouverte qu'on remplace, quel qu'en soit l'auteur.
  if v_nature = 'piece' then
    perform app.piece_oublie_ses_propositions(p_piece);
  else
    delete from socle.ecritures
     where piece_id = p_piece and status = 'proposee' and reverses_id is null
       and nature = v_nature and paiement_id is not distinct from p_paiement;
  end if;

  insert into socle.ecritures (tenant_id, entity_id, piece_id, vis, journal,
                               date_ecriture, devise, libelle, pack_version_id,
                               nature, paiement_id)
  values (v_tenant, v_entity, p_piece, v_vis, p_journal, p_date, p_devise,
          p_libelle, p_pack_version, v_nature, p_paiement)
  returning id into v_ecr;

  for v_l in select * from jsonb_array_elements(p_lignes)
  loop
    v_i := v_i + 1;
    insert into socle.ecriture_lignes (tenant_id, ecriture_id, ordinal, account_code,
                                       libelle, debit, credit, tax_code,
                                       devise_origine, montant_origine, taux_de_change, cours_id)
    values (v_tenant, v_ecr, v_i, v_l->>'account_code', v_l->>'libelle',
            coalesce((v_l->>'debit')::numeric, 0),
            coalesce((v_l->>'credit')::numeric, 0),
            nullif(v_l->>'tax_code',''),
            nullif(v_l->>'devise_origine', ''),
            (v_l->>'montant_origine')::numeric,
            (v_l->>'taux_de_change')::numeric,
            (v_l->>'cours_id')::uuid);
  end loop;

  -- Seule l'écriture de la facture fait avancer la pièce.
  if v_nature = 'piece' then
    update capture.pieces
       set status = case when status in ('capturee','lue','retournee') then 'proposee' else status end,
           updated_at = now()
     where id = p_piece;
  end if;

  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table,
                              object_id, payload)
  values (v_tenant, auth.uid(), 'ecriture.proposed', 'socle', 'ecritures', v_ecr,
          jsonb_build_object('piece_id', p_piece, 'pack_version_id', p_pack_version,
                             'nature', v_nature, 'paiement_id', p_paiement,
                             'lignes', jsonb_array_length(p_lignes)));

  return v_ecr;
end $function$;

commit;
