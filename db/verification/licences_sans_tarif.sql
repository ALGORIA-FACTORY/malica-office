-- Les licences que la grille ne sait pas chiffrer (T18) : LECTURE SEULE, pour le CEO.
--
-- Une licence dont la période due (ou, si elle n'a jamais payé, l'offre en cours) commence avant la
-- première ligne de grille n'a pas de tarif : le robot ne lui facture rien et ne lui demande rien
-- (voir les migrations 20261231392000_une_licence_sans_tarif_ne_se_tait_plus.sql et
-- 20261231397500_une_licence_n_est_sans_tarif_qu_au_debut_de_sa_periode.sql). Ce script chiffre l'enjeu pour que
-- le CEO tranche ; il n'écrit rien (transaction en lecture seule, annulée à la fin) et ne montre
-- aucun identifiant réel : chaque licence est désignée par l'empreinte SHA-256 de son
-- identifiant (12 premiers caractères) ; la correspondance se fait en base, par qui a le droit
-- de lire `facturation.licences`.
--
-- Colonnes :
--   licence          empreinte de l'identifiant de la licence
--   source           licence = jamais payée, l'offre en cours est datée d'avant la grille ;
--                    periode = une période est due et aucun prix n'existe à son premier jour
--                    (R9 ; une ligne d'historique que plus rien ne court n'est jamais regardée)
--   offre_code       l'offre
--   offre_depuis     la date de l'offre (d'avant la première grille)
--   statut           active / suspendue
--   depuis_le        le premier jour que la grille couvre pour cette licence (le plus tardif de
--                    sa date d'offre et de la première grille)
--   mois_ecoules     mois entiers écoulés depuis `depuis_le`, au jour de la plateforme
--   factures         nombre de factures de la licence (0 attendu : c'est le défaut)
--   prix_premiere_grille_ht, prix_derniere_grille_ht
--                    prix mensuel HT de l'offre à la première et à la dernière ligne de grille :
--                    les deux tarifs possibles, la décision étant celle du CEO (INCERTAIN :
--                    lequel s'applique à un client plus ancien que la grille)
--   enjeu_min_ht, enjeu_max_ht
--                    mois_ecoules x ces prix : un ordre de grandeur, pas un montant à facturer
--
-- Aucune date ni aucun prix n'est écrit ici : tout vient de `ref.offres` et des licences.
--
--   psql -f db/verification/licences_sans_tarif.sql

\pset pager off

begin read only;

with grille as (
  select min(effective_from) as premiere, max(effective_from) as derniere from ref.offres
), jour as (
  select facturation.jour_de_la_plateforme() as j
)
select left(encode(extensions.digest(s.licence_id::text, 'sha256'), 'hex'), 12) as licence,
       s.source,
       s.offre_code,
       s.offre_depuis,
       l.statut,
       greatest(s.offre_depuis, g.premiere) as depuis_le,
       greatest(0, (extract(year from age(j.j, greatest(s.offre_depuis, g.premiere))) * 12
                    + extract(month from age(j.j, greatest(s.offre_depuis, g.premiere))))::int)
         as mois_ecoules,
       (select count(*) from facturation.factures f where f.licence_id = s.licence_id) as factures,
       p1.prix_mensuel_ht as prix_premiere_grille_ht,
       p2.prix_mensuel_ht as prix_derniere_grille_ht,
       greatest(0, (extract(year from age(j.j, greatest(s.offre_depuis, g.premiere))) * 12
                    + extract(month from age(j.j, greatest(s.offre_depuis, g.premiere))))::int)
         * p1.prix_mensuel_ht as enjeu_min_ht,
       greatest(0, (extract(year from age(j.j, greatest(s.offre_depuis, g.premiere))) * 12
                    + extract(month from age(j.j, greatest(s.offre_depuis, g.premiere))))::int)
         * p2.prix_mensuel_ht as enjeu_max_ht
  from facturation.licences_sans_tarif() s
  join facturation.licences l on l.id = s.licence_id
  cross join grille g
  cross join jour j
  left join ref.offres p1 on p1.code = s.offre_code and p1.effective_from = g.premiere
  left join ref.offres p2 on p2.code = s.offre_code and p2.effective_from = g.derniere
 order by s.offre_depuis, licence, s.source;

rollback;
