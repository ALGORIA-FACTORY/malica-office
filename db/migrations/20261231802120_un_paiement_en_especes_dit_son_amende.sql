-- Un paiement en espèces dit l'amende qu'il fait courir.
--
-- Le seuil était en base ; le taux et le minimum n'étaient que dans sa note, et rien ne les lisait.
-- CDPF, art. 83 ter : « Le paiement en espèces des montants supérieurs ou égaux à 5.000 dinars au
-- titre des acquisitions des actifs, services ou produits entraîne l'application d'une amende égale
-- à 20 % des montants payés avec un minimum de 2.000 dinars. » La TVA reste déductible, et le
-- règlement n'est pas refusé : c'est un avertissement.
--
-- REJEU (R11) : aucune horloge.

begin;

insert into ref.fiscal_parameters
  (jurisdiction, code, libelle, forme, echelle, valeur_num, valeur_brute, corpus, texte_source,
   article, citation, autorite, confiance, valid_from, note)
select 'TN', v.code, v.libelle, v.forme, v.echelle, v.valeur, v.brute, 'CDPF', 'CDPF, édition 2025',
       '83 ter',
       'une amende égale à 20% des montants payés avec un minimum de 2.000 dinars',
       'texte', 'confirme', date '2023-01-01',
       'Source : lu à la source officielle. Ajouté par l''article 60 du décret-loi n° 2022-79.'
  from (values
    ('ESPECES_PAIEMENT_AMENDE_TAUX', 'Paiement en espèces : taux de l''amende', 'taux', 'ratio',
     0.20, '20'),
    ('ESPECES_PAIEMENT_AMENDE_MINIMUM', 'Paiement en espèces : amende minimale', 'montant', 'DT',
     2000, '2000')
  ) as v(code, libelle, forme, echelle, valeur, brute);

create function app.amende_pour_especes(p_tenant uuid, p_montant numeric, p_jour date)
returns table (seuil numeric, taux numeric, minimum numeric, amende numeric, reference text)
language sql
stable
security invoker
set search_path = ''
as $$
  select p.seuil, p.taux, p.minimum,
         greatest(app.arrondi_au_pair(p_montant * p.taux, d.exposant::integer), p.minimum),
         p.reference
    from identity.organizations o
    join ref.devises d on d.code = o.currency
   cross join lateral (
     select max(x.valeur_num) filter (where x.code = 'ESPECES_PAIEMENT_SEUIL_AMENDE') as seuil,
            max(x.valeur_num) filter (where x.code = 'ESPECES_PAIEMENT_AMENDE_TAUX') as taux,
            max(x.valeur_num) filter (where x.code = 'ESPECES_PAIEMENT_AMENDE_MINIMUM') as minimum,
            max(x.corpus || ', art. ' || x.article)
              filter (where x.code = 'ESPECES_PAIEMENT_AMENDE_TAUX') as reference
       from ref.fiscal_parameters x
      where x.jurisdiction = o.jurisdiction and x.confiance = 'confirme'
        and x.valid_from <= p_jour and (x.valid_to is null or x.valid_to > p_jour)) p
   where o.id = p_tenant and p_montant >= p.seuil and p.taux is not null and p.minimum is not null
$$;
comment on function app.amende_pour_especes(uuid, numeric, date) is
  'L''amende que risque l''acheteur qui paie ce montant, taxes comprises, en espèces à ce jour, dans '
  'la devise de la société. Aucune ligne : sous le seuil, rien à dire.';
revoke all on function app.amende_pour_especes(uuid, numeric, date) from public, anon;
grant execute on function app.amende_pour_especes(uuid, numeric, date) to authenticated;

commit;
