-- L'export dit la pièce que l'écriture porte, son tiers et son numéro.
--
-- Constats du 28 décembre 2026, sur les fichiers sortis :
--   * une pièce lue en partie perdait sa date et son tiers (seule la lecture complète était lue) ;
--   * la référence empruntait le numéro de la facture d'origine, ou un matricule ;
--   * un client sortait sous son matricule, et la société elle-même quand son matricule s'imprime
--     sans barres ;
--   * une facture en devise ne disait ni sa devise ni son montant d'origine ;
--   * le numéro d'une écriture était son rang dans la période demandée.
--
-- `public.export_lignes_lire` change de type de retour : elle est supprimée puis recréée, avec le
-- même propriétaire et les mêmes droits. Un lot sorti avant garde sa trace : il se retélécharge
-- avec les numéros définitifs, et l'écran le dit (`numeros_definitifs`).

begin;

drop function public.export_lignes_lire(uuid, uuid, date, date);

create function public.export_lignes_lire(p_cabinet uuid, p_client uuid, p_du date, p_au date)
 RETURNS TABLE(client_tenant_id uuid, client_nom text, client_legal_id text, ecriture_id uuid, numero text, journal text, journal_libelle text, date_ecriture date, ordinal smallint, compte text, compte_libelle text, piece_ref text, piece_date date, ecriture_libelle text, ligne_libelle text, debit numeric, credit numeric, tax_code text, valide_le date, devise text, pack_version_id uuid, tiers_num text, tiers_lib text, comptabilisee_le date, devise_origine text, montant_origine numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_mandats uuid[] := array(select app.export_mandats(p_cabinet, p_client));
begin
  return query
    select e.tenant_id,
           o.name,
           o.legal_id,
           e.id,
           app.numero_complet_d_ecriture(e.journal, e.exercice, e.numero),
           e.journal,
           coalesce(j.libelle, e.journal),
           e.date_ecriture,
           l.ordinal,
           l.account_code,
           coalesce(
             (select pa.label from parametrage.accounts pa
               where pa.tenant_id = p_cabinet and pa.account_code = l.account_code),
             (select ra.label from ref.accounts ra
               where ra.pack_version_id = e.pack_version_id and ra.account_code = l.account_code),
             ''),
           coalesce(app.numero_de_la_piece(c.id), ''),
           coalesce(
             -- La date dite au crayon l'emporte sur la date lue (10 décembre 2026).
             app.date_dite(c.id),
             (case when xp.payload ->> 'document_date' ~ '^\d{4}-\d{2}-\d{2}$'
                   then (xp.payload ->> 'document_date')::date end),
             p.created_at::date,
             e.date_ecriture),
           e.libelle,
           l.libelle,
           l.debit::numeric,
           l.credit::numeric,
           -- La base porte le code de sa TVA quand l'écriture n'en a qu'un : la
           -- ligne inscrite reste telle qu'elle est (R7), seul l'export le dit.
           -- Plusieurs codes : rien n'est deviné, la base reste sans code.
           coalesce(
             l.tax_code,
             case when tx.code is not null
                   and ((tx.au_debit and l.debit::numeric > 0)
                        or (tx.au_credit and l.credit::numeric > 0))
                   and not exists (
                         select 1 from ref.fiscal_charges fc
                          where fc.pack_version_id = e.pack_version_id
                            and fc.account_code = l.account_code)
                   and not exists (
                         select 1 from ref.account_mappings va
                          where va.pack_version_id = e.pack_version_id
                            and va.vat_account = l.account_code)
                  then tx.code end),
           -- La date de validation : la revue, pas la simple inscription.
           -- Une contre-passation est l'acte même du cabinet : elle est
           -- validée à son inscription. Sinon, vide tant que non validée.
           case when e.reverses_id is not null then e.booked_at::date
                when e.review_outcome = 'valide' then e.reviewed_at::date end,
           e.devise,
           e.pack_version_id,
           t.num,
           -- Le nom, et rien d'autre : inconnu, il reste vide.
           case when t.num is not null then t.lib end,
           -- Le jour où l'écriture est entrée au journal : c'est la colonne
           -- « comptabilisee_le » de l'export (recette du 11 novembre 2026).
           e.booked_at::date,
           l.devise_origine,
           round(l.montant_origine, d.exposant)
      from socle.ecritures e
      join socle.ecriture_lignes l on l.ecriture_id = e.id
      join identity.organizations o on o.id = e.tenant_id
      -- Le code taxe de l'écriture, s'il est unique, et le côté de ses lignes.
      left join lateral (
             select min(lt.tax_code) as code,
                    bool_and(lt.debit::numeric > 0) as au_debit,
                    bool_and(lt.credit::numeric > 0) as au_credit
               from socle.ecriture_lignes lt
              where lt.tenant_id = e.tenant_id and lt.ecriture_id = e.id
                and lt.tax_code is not null
             having count(distinct lt.tax_code) = 1) tx on true
      left join ref.journals j on j.code = e.journal
      left join ref.devises d on d.code = l.devise_origine
      -- La pièce telle que sa version courante la dit : un règlement saisi
      -- sur une photo reprise garde son écriture sur l'ancienne (le fait).
      cross join lateral (select app.version_courante(e.piece_id) as id) c
      left join capture.pieces p on p.id = c.id
      left join lateral (
             select x.payload from capture.extractions x
              where x.piece_id = c.id and x.contract in ('extract.v1', 'extract.v1.partiel')
              order by x.created_at desc limit 1) xp on true
      left join lateral (
             select mm.counterparty_account from ref.account_mappings mm
              where mm.pack_version_id = e.pack_version_id and mm.document_kind = p.document_kind
              order by mm.counterparty_account limit 1) cp on true
      -- Les matricules de la pièce, et ceux qu'on compare : lettres et chiffres seuls, la barre
      -- et l'espace dépendent de l'imprimé.
      cross join lateral (
             select nullif(upper(regexp_replace(
                      coalesce(xp.payload -> 'references' ->> 'matricule_fiscal', ''), '\s', '', 'g')), '') as emetteur,
                    nullif(upper(regexp_replace(
                      coalesce(xp.payload -> 'references' ->> 'matricule_fiscal_client', ''), '\s', '', 'g')), '') as client,
                    upper(regexp_replace(o.legal_id, '[^[:alnum:]]', '', 'g')) as societe
           ) mf
      -- Le côté du tiers : le client d'une vente, l'émetteur d'un achat ; un autre type se lit à
      -- son émetteur, sauf quand c'est la société.
      cross join lateral (
             select p.document_kind = 'facture_vente'
                    or coalesce(regexp_replace(mf.emetteur, '[^[:alnum:]]', '', 'g') = mf.societe, false)
                    as au_client
           ) cote
      -- Le tiers, sur la seule ligne de contrepartie. La société n'est jamais son propre tiers.
      left join lateral (
             select n.num,
                    coalesce(
                      nullif(btrim(case when cote.au_client
                        then coalesce(app.client_dit(c.id),
                                      (select cl.valeur from capture.champs_lus cl
                                        where cl.id = app.champ_client_lu(c.id)))
                        else coalesce(app.emetteur_dit(c.id), xp.payload ->> 'issuer') end), ''),
                      (select a.raison_sociale from tiers.auxiliaires a
                        where a.tenant_id = e.tenant_id
                          and a.nature = case when cote.au_client then 'client' else 'fournisseur' end
                          and upper(regexp_replace(a.identifiant_fiscal, '[^[:alnum:]]', '', 'g'))
                              = regexp_replace(n.num, '[^[:alnum:]]', '', 'g')
                        order by a.actif desc, a.cree_le desc, a.id limit 1)) as lib
               from (select case when cote.au_client then mf.client else mf.emetteur end as num) n
              where regexp_replace(n.num, '[^[:alnum:]]', '', 'g') is distinct from mf.societe
           ) t on l.account_code = cp.counterparty_account
     where e.status = 'booked'
       -- Ce que la société n'a pas transmis n'est pas au cabinet (ANO-007).
       and e.vis = 'partage'::app.vis_t
       and e.tenant_id = any(v_mandats)
       and e.date_ecriture between p_du and p_au
     order by o.name, e.tenant_id, e.exercice, e.journal, e.numero, l.ordinal;
end $function$;


revoke all on function public.export_lignes_lire(uuid, uuid, date, date) from public, anon;
grant execute on function public.export_lignes_lire(uuid, uuid, date, date) to authenticated;

-- Les lots sortis avant ce jour portent le rang de la période ; les suivants, le numéro définitif.
alter table collab.lots_d_ecritures add column numeros_definitifs boolean not null default false;
alter table collab.lots_d_ecritures alter column numeros_definitifs set default true;
comment on column collab.lots_d_ecritures.numeros_definitifs is
  'Faux : le fichier remis portait le rang de chaque écriture dans sa période, avant les numéros '
  'définitifs. Il ne se refait pas à l''identique.';

create or replace view public.lots_d_ecritures_v with (security_invoker = true) as
 SELECT l.id,
    l.tenant_id,
    l.client_tenant_id,
    l.numero,
    l.export_id,
    x.format,
    l.format_d_import_id,
    l.definition,
    x.du,
    x.au,
    x.ecritures,
    cardinality(x.ecritures) AS nombre,
    x.lignes,
    x.taille_octets,
    x.empreinte,
    x.nom_de_fichier,
    l.par_nom,
    l.cree_le,
    i.acceptees,
    i.rejetees,
    i.constate_le,
        CASE
            WHEN i.lot_id IS NULL THEN 'exportee'::text
            WHEN i.rejetees = 0 THEN 'confirmee'::text
            WHEN i.acceptees = 0 THEN 'rejetee'::text
            ELSE 'partielle'::text
        END AS statut,
    l.referentiel_id,
    l.traductions,
    r.logiciel,
    r.version AS version_du_plan,
    l.numeros_definitifs
   FROM collab.lots_d_ecritures l
     JOIN collab.exports x ON x.id = l.export_id
     LEFT JOIN collab.referentiels_importes r ON r.id = l.referentiel_id
     LEFT JOIN LATERAL ( SELECT i_1.lot_id,
            count(*) FILTER (WHERE i_1.accepte)::integer AS acceptees,
            count(*) FILTER (WHERE NOT i_1.accepte)::integer AS rejetees,
            max(i_1.constate_le) AS constate_le
           FROM collab.imports_de_lots i_1
          WHERE i_1.lot_id = l.id
          GROUP BY i_1.lot_id) i ON true;

-- Ce que l'écran d'export doit dire d'une période, sans aucun contenu : les écritures que la
-- société garde (la suite des numéros peut donc sauter), celles qui portent une date à venir,
-- inscrites avant que la base ne les refuse, et si l'exercice suit une clôture saisie.
create function public.export_constats_lire(p_cabinet uuid, p_client uuid, p_du date, p_au date)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_mandats uuid[] := array(select app.export_mandats(p_cabinet, p_client));
begin
  return (
    with dossiers as materialized (
      select m.id, public.jour_du_dossier(m.id) as jour,
             exists (select 1 from identity.fiches_fiscales f
                      where f.tenant_id = m.id and f.valid_to is null
                        and f.cloture_exercice is not null) as cloture
        from unnest(v_mandats) m(id)
    ), a_venir as (
      -- Une date à venir déjà défaite par sa contre-passation n'attend plus rien.
      select e.date_ecriture
        from dossiers d
        join socle.ecritures e on e.tenant_id = d.id and e.status = 'booked'
                              and e.vis = 'partage'::app.vis_t and e.date_ecriture > d.jour
       where app.ecriture_vivante(e.id)
    )
    select jsonb_build_object(
             'nonTransmises', (select count(*) from socle.ecritures e
                                where e.tenant_id = any(v_mandats) and e.status = 'booked'
                                  and e.vis <> 'partage'::app.vis_t
                                  and e.date_ecriture between p_du and p_au),
             'aVenir', (select count(*) from a_venir),
             'derniereDate', (select max(v.date_ecriture) from a_venir v),
             'clotureSaisie', (select coalesce(bool_and(d.cloture), true) from dossiers d)));
end
$$;
comment on function public.export_constats_lire(uuid, uuid, date, date) is
  'Ce qu''un export doit dire de sa période : écritures non transmises et dates à venir (des '
  'nombres, jamais un contenu), et si la clôture de l''exercice est saisie.';
revoke all on function public.export_constats_lire(uuid, uuid, date, date) from public, anon;
grant execute on function public.export_constats_lire(uuid, uuid, date, date) to authenticated;

commit;
