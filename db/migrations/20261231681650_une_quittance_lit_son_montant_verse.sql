-- A payment receipt reads the amount it says was paid (25 December 2026).
--
-- WHAT WAS WRONG : the grid `recu_quittance` read an amount only through an arithmetic proof
-- (rent + charges, settled invoice less withholding, a receipt with totals). A receipt that
-- prints one amount, « Montant versé : 1 190,000 DT », and the same amount in words, closes no
-- sum : neither was read. Its proof P02, « amount in figures = amount in words », was written in
-- the grid but never translated into an expression.
--
-- WHAT THIS MIGRATION SETS :
--   * motif 4 : « Montant | Somme versé(e), reçu(e), payé(e), réglé(e), encaissé(e) » followed by
--     the amount ; motif 5 : « la somme de » followed by the amount. The amount must be printed
--     with its decimals behind a comma, or behind a point when a blank separates its thousands :
--     « 1.190 » may be one dinar or a thousand, and stays unread ;
--   * P02 translated, as a variant of its own (`montant_seul`) : the amount in words equals the
--     amount received. The variants that close a sum keep deciding by their figures alone ;
--   * the labels that announce the amount in words on a receipt.
-- A value read behind its phrase is « conforme », never « prouvé » : only P02 proves it
-- (`lireLaPieceTypee`). Defaults to validate. REPLAY (R11) : no clock.

begin;

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, 'recu_quittance', m.ordre, m.motif, false, '{}'::jsonb, m.fondement,
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (
   values
    (4::smallint,
     $m$(?<![\p{L}])(?:Montant|Somme)\s(?:net(?:te)?\s)?(?:vers[ée]e?|re[çc]ue?|pay[ée]e?|r[ée]gl[ée]e?|encaiss[ée]e?)(?:\s\(?(?:TND|DT)\)?)?\s?:?\s?(?<montant_recu>\d{1,3}(?:[ \u00a0\u202f]\d{3})+[,.]\d{3}|\d+,\d{3})(?![\d.,]*\d)$m$,
     'Le montant d''une quittance imprimé derrière « Montant versé », « Montant reçu », « Somme payée » (pièces fictives du 25 décembre 2026).'),
    (5::smallint,
     $m$(?<![\p{L}])la\ssomme\sde\s?:?\s?(?<montant_recu>\d{1,3}(?:[ \u00a0\u202f]\d{3})+[,.]\d{3}|\d+,\d{3})(?![\d.,]*\d)$m$,
     'Le montant d''un reçu écrit en phrase : « Reçu de … la somme de 845,300 DT » (pièces fictives du 25 décembre 2026).')
 ) as m (ordre, motif, fondement)
 where exists (select 1 from ref.grille_motifs g
                where g.pack_version_id = p.id and g.grille_code = 'recu_quittance')
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

update ref.grille_preuves p
   set expression = '{"op": "lettres", "champ": "montant_en_lettres", "egal_a": ["montant_recu"]}'::jsonb,
       statut = 'defaut_a_valider',
       variante = 'montant_seul'
  from ref.grilles g
 where g.id = p.grille_id
   and g.code = 'recu_quittance'
   and p.code = 'P02'
   and p.statut = 'a_traduire';

update ref.grille_champs c
   set reperes_fr = c.reperes_fr
       || array['Montant en lettres', 'Montant en toutes lettres', 'En toutes lettres',
                'En lettres', 'La somme de']
  from ref.grilles g
 where g.id = c.grille_id
   and g.code = 'recu_quittance'
   and c.code = 'montant_en_lettres'
   and not (c.reperes_fr && array['Montant en lettres']);

commit;
