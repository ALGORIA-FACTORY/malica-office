-- La TVA retenue en trop se demande en restitution, dans son délai.
--
-- Un fournisseur étranger est payé, sa TVA est retenue et déclarée ; son avoir arrive ensuite. La
-- base était trop forte : ce que l'État a reçu en trop se demande (CDPF, art. 28), et le même
-- montant sort de la TVA déductible s'il y était entré. Rien ne se compense : le montant et la date
-- limite se disent, avec le jour du dépôt quand la comptabilité l'a inscrit, et sans lui quand elle
-- ne l'a pas fait.

begin;

insert into ref.fiscal_parameters
  (jurisdiction, code, libelle, forme, echelle, valeur_num, valeur_brute, corpus, texte_source,
   article, citation, autorite, confiance, valid_from, note)
values
  ('TN', 'RESTITUTION_IMPOT_INDU', 'Délai pour demander la restitution d''un impôt versé en trop',
   'delai', 'années', 3, '3', 'CDPF', 'CDPF', 'art. 28 CDPF',
   'L''action en restitution des sommes perçues en trop doit intervenir dans un délai maximum de trois ans',
   'texte', 'a_confirmer', date '2026-01-01',
   'Court de la date du recouvrement pour l''impôt indûment perçu. Lu dans l''édition 2020 du code (article modifié par la loi 2009-71) ; à confirmer sur l''édition en vigueur.');

-- La part de l'avoir déjà payée reprend les derniers règlements d'abord : ce sont eux qui ont
-- dépassé le prix dû. Les autres avoirs inscrits ont déjà pris la leur.
create function app.tva_retenue_a_restituer(p_avoir uuid, p_facture uuid)
 returns table (paye_le date, montant numeric, devise text, deductible boolean, deposee_le date,
                limite date, annees integer)
 language sql
 stable security definer
 set search_path to ''
as $function$
  with avoir as (
    select a.facture_id, a.part_rendue, v.tenant_id,
           coalesce((select sum(x.part_rendue)
                       from app.avoirs_deduits(a.facture_id) d
                      cross join lateral app.avoir_en_devise(d.avoir_id, a.facture_id) x
                      where d.avoir_id <> v.id
                        and app.ecriture_prise_en_charge_lue(d.avoir_id) is not null), 0) as deja
      from capture.pieces v
     cross join lateral app.avoir_en_devise(v.id, p_facture) a
     where v.id = app.version_courante(p_avoir) and app.piece_lisible(v.id)
  ),
  reglements as (
    select e.date_ecriture, d.exposant, a.tenant_id, a.deja, a.deja + a.part_rendue as fin,
           q.base, coalesce(q.deductible, false) as deductible, q.credit,
           sum(q.base) over (order by e.date_ecriture desc, e.created_at desc, e.id) as jusqu_ici
      from avoir a
      join capture.paiements p on p.piece_id in (select app.versions_de_la_piece(a.facture_id))
      join socle.ecritures e on e.paiement_id = p.id and e.nature = 'reglement'
       and app.ecriture_vivante(e.id)
      join ref.devises d on d.code = e.devise
     cross join lateral (
       select (x.payload #>> '{qualification,baseReglee}')::numeric as brut, x.payload
         from audit.event_log x
        where x.object_table = 'ecritures' and x.object_id = e.id
          and x.action = 'reglement.qualifie'
        order by x.at desc limit 1) j
     -- Le montant inscrit fait foi : la ligne que la qualification désigne. Le compte ne suffit
     -- pas, il porte aussi les autres retenues.
     cross join lateral (
       select j.brut as base, sum(y.credit)::numeric as credit,
              bool_and((r.v #>> '{tvaDue,deductible}')::boolean) as deductible
         from jsonb_path_query(j.payload, '$.retenue.retenues[*]') r (v)
         join socle.ecriture_lignes y
           on y.ecriture_id = e.id and y.libelle = r.v ->> 'libelle'
          and y.credit = coalesce(r.v ->> 'auJournal', r.v ->> 'montant')::numeric
        where r.v ? 'tvaDue') q
     where q.base > 0 and q.credit > 0
  ),
  repris as (
    select r.*, least(r.jusqu_ici, r.fin) - greatest(r.jusqu_ici - r.base, r.deja) as part
      from reglements r
  )
  select r.date_ecriture, app.arrondi_au_pair(r.credit * r.part / r.base, r.exposant),
         o.currency, r.deductible, t.deposee_le,
         (t.deposee_le + make_interval(years => f.valeur_num::integer))::date, f.valeur_num::integer
    from repris r
    left join lateral (
      select min(x.deposee_le) as deposee_le
        from schedule.declarations_tva x
        join schedule.echeances c on c.id = x.echeance_id
       where x.tenant_id = r.tenant_id and x.tva_retenue > 0
         and c.period = to_char(r.date_ecriture, 'YYYY-MM')) t on true
    join identity.organizations o on o.id = r.tenant_id
    left join ref.fiscal_parameters f
      on f.jurisdiction = o.jurisdiction and f.code = 'RESTITUTION_IMPOT_INDU'
     and f.valid_from <= public.jour_du_dossier(r.tenant_id)
     and (f.valid_to is null or f.valid_to > public.jour_du_dossier(r.tenant_id))
   where r.part > 0
   order by r.date_ecriture
$function$;
revoke all on function app.tva_retenue_a_restituer(uuid, uuid) from public, anon;
grant execute on function app.tva_retenue_a_restituer(uuid, uuid) to authenticated;

commit;
