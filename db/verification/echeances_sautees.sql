-- Les jours servis, facturables et jamais facturés, AVANT la dernière facture d'une licence (T06,
-- rattrapage) : LECTURE SEULE. Règle d'alerte PROPOSÉE au CEO ; rien n'est imposé ici, ni le
-- réglage `rattrapage_mois`, ni une alerte dans le robot.
--
-- Pourquoi. Avec `rattrapage_mois = 1` (le réglage livré), quand le robot a manqué plus d'une
-- échéance, seule l'échéance en cours se facture : les précédentes ne le seront jamais. Mesuré à
-- la recette : une licence Solo, trois échéances, un seul passage -> deux échéances perdues, soit
-- 2 x le prix mensuel (38 000 HT pour un prix de 19 000). Avec `rattrapage_mois = 3`, trois
-- factures et aucun trou. Le texte du réglage livré dit que facturer d'office des échéances plus
-- anciennes reste à trancher : c'est une décision, pas une régression.
--
-- La règle. Un jour est « sauté » quand : la licence n'est pas résiliée ; la période dont il
-- relève est facturable, servie, hors essai, et la PME en porte une part (`part_pme_ht > 0`) ;
-- aucune facture non avoir et non annulée du titulaire ne le couvre ; et il précède le début de la
-- dernière facture de la licence. Les jours APRÈS la dernière facture ne sont pas sautés : c'est
-- le dû en cours, que le robot ou la demande à payer traite. La règle ne dépend d'aucune date du
-- jour : tout ce qu'elle trouve est déjà passé.
--
-- Limites (INCERTAIN, à vérifier) : les parts portées par un cabinet (relevé) ne sont pas
-- couvertes ; une licence jamais facturée n'a pas de « dernière facture » : voir plutôt
-- licences_sans_tarif.sql et le dossier de la demande à payer ; le montant HT n'est pas calculé ici
-- (le nombre de jours et les bornes suffisent à décider), il se chiffre en échéances.
--
-- Chaque licence est désignée par l'empreinte SHA-256 de son identifiant (12 premiers caractères),
-- comme dans licences_sans_tarif.sql.
--
-- Alerte proposée : tout résultat non vide est une alerte à poser par un humain (la tour ou le
-- journal du robot) ; l'exécuter une fois par jour après le passage du robot.
--
--   psql -f db/verification/echeances_sautees.sql

\pset pager off

begin read only;

-- >>> regle
with derniere as (
  select f.licence_id, max(f.couvre_du) as debut
    from facturation.factures f
   where f.payeur_type = 'titulaire' and f.avoir_de is null and f.statut <> 'annulee'
   group by f.licence_id
), jours as (
  select p.licence_id, d::date as jour
    from facturation.periodes_v p
    join facturation.licences l on l.id = p.licence_id and l.statut <> 'resiliee'
    join derniere dl on dl.licence_id = p.licence_id
    cross join lateral generate_series(p.du, least(p.au_exclu, dl.debut) - 1, interval '1 day') d
   where p.facturable and not p.non_servi and not p.en_essai
     and coalesce(p.part_pme_ht, 0) > 0
), sautes as (
  select j.licence_id, j.jour
    from jours j
   where not exists (
     select 1 from facturation.factures f
      where f.licence_id = j.licence_id and f.payeur_type = 'titulaire'
        and f.avoir_de is null and f.statut <> 'annulee'
        and j.jour >= f.couvre_du and j.jour < f.couvre_au)
)
select left(encode(extensions.digest(s.licence_id::text, 'sha256'), 'hex'), 12) as licence,
       count(*)::int as jours_sautes,
       min(s.jour) as premier_jour,
       max(s.jour) as dernier_jour
  from sautes s
 group by s.licence_id
 order by min(s.jour), s.licence_id
-- <<< regle
;

rollback;
