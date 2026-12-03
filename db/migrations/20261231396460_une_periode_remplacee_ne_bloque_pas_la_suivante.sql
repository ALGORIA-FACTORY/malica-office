-- Une période remplacée ne bloque pas la période qui suit celle qui l'a remplacée (C33, s.transmission).
--
-- L'exclusion `periodes_payees_aucun_jour_deux_fois` juge la fenêtre IMPRIMÉE de toute période qui n'en
-- remplace aucune, remplacée ou non. Or une période qui en remplace une autre peut finir AVANT la fin
-- imprimée de la remplacée (une reprise de titulaire ancre au jour de la reprise : 30 jours, là où la
-- période remplacée, ancrée le 31, en comptait 31). Le renouvellement suivant, né à la fin effective,
-- recouvrait alors un jour de la fenêtre imprimée de la période remplacée : l'exclusion le refusait et
-- le robot prenait ce refus pour « déjà fait » (aucune période, un mois sans couverture).
--
-- La couverture se juge sur les fenêtres EFFECTIVES, et c'est le rôle du déclencheur
-- `une_periode_ne_chevauche_aucune_autre` (il ignore la période remplacée) ; il tourne sous le verrou
-- par licence de `periode_ouvrir`. L'exclusion, plus stricte que la règle, disparaît.

alter table facturation.periodes_payees drop constraint if exists periodes_payees_aucun_jour_deux_fois;

-- Même défaut sur les factures : `factures_un_jour_de_base_une_fois` jugeait la fenêtre imprimée de la
-- facture de base d'une période remplacée (le renouvellement payé le jour de la reprise) contre celle du
-- renouvellement suivant. Pour le titulaire, la couverture est celle des périodes payées (déclencheur
-- ci-dessus, fenêtres effectives) ; l'exclusion garde son rôle pour les autres payeurs.
alter table facturation.factures drop constraint factures_un_jour_de_base_une_fois;
alter table facturation.factures add constraint factures_un_jour_de_base_une_fois
  exclude using gist (
    licence_id with =,
    payeur_type with =,
    coalesce(payeur_tenant_id, case when payeur_type = 'titulaire' then licence_id else payeur_personne end) with =,
    daterange(couvre_du, couvre_au, '[)') with &&)
  where (licence_id is not null and nature = 'base' and avoir_de is null and statut <> 'annulee'
         and payeur_type <> 'titulaire');
