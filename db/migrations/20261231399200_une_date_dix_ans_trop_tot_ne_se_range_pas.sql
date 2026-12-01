-- ======================================================================
--  Une date aberrante ne se range pas (1er décembre 2026, OCR-42).
--
--  Recette du 27 novembre 2026 : une vente arabe lue « 19/06/2016 » pour
--  « 19/02/2026 » (le mois et l'année mal lus) était rangée en « Juin 2016 »,
--  avec une écriture proposée à cette date : le jugement ne posait qu'une
--  réserve (`piece.ecart_date_jours`, 60 jours), faite pour le dirigeant qui
--  rattrape quelques mois de factures.
--
--  `piece.ecart_date_max_jours` est le seuil AU-DELÀ duquel l'écart entre la date
--  imprimée et la réception n'est plus un rattrapage : la date se demande, aucune
--  écriture ne se propose. En dessous (et au-dessus de `ecart_date_jours`), la
--  réserve reste ce qu'elle était.
--
--  366 jours : un an et un jour, soit au-delà de l'exercice civil en cours et du
--  précédent rattrapé. C'est un DÉFAUT livré au sens de R10 — visible, daté, que
--  l'expert change sans déploiement. INCERTAIN : la durée n'est pas ratifiée par
--  l'expert-comptable ; elle ne tire pas son chiffre d'un texte, mais d'un ordre de
--  grandeur (dix ans d'écart sur la pièce du constat, soixante jours pour la réserve).
--
--  R11 : la date est un littéral ; ce n'est pas une règle du code.
-- ======================================================================

begin;

insert into ref.socle_params (pack_version_id, code, value_num, valid_from)
select p.id, 'piece.ecart_date_max_jours', 366, p.effective_from
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
   and not exists (
     select 1 from ref.socle_params s
      where s.pack_version_id = p.id and s.code = 'piece.ecart_date_max_jours'
   );

commit;
