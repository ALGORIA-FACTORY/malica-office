-- Every printed title designates the grid of its type, beyond the first five.
--
-- Constat (banc moteur du 3 décembre 2026) : seuls le relevé, les trois procès-verbaux et la
-- quittance étaient désignés par leur titre (migration 20261231420100). Les 23 autres types du
-- corpus passaient par la grille « facture » : un bulletin de paie, une note de frais, une
-- déclaration se lisaient avec les champs d'une facture et ne prouvaient rien.
--
-- Même mécanique, même garde : le titre est une ligne de la PREMIÈRE page qui COMMENCE par la
-- forme ; zéro ou deux grilles désignées ne désignent RIEN (la pièce se lit comme avant). Le banc
-- mesure la classification par le titre ; une grille désignée à tort compte comme une faute.
--
-- Choix des formes (pratique : titre imprimé en tête de la pièce) :
--   - des titres de plusieurs mots seulement. Un mot seul (« Chèque », « Reçu », « Statuts »,
--     « Bilan ») commence aussi des lignes du corps d'une facture (« Chèque n° … ») : non semés ;
--   - « Certificat de retenue » seul commence une phrase du pied d'une facture (« Certificat de
--     retenue à établir au nom du cabinet… », dirigeant 100/B-02, désignée à tort au banc du
--     4 décembre 2026) : la forme porte « d'impôt », comme le titre du certificat ;
--   - la famille de la facture (avoir, bon de livraison, devis, ticket, bon de commande) reste
--     lue par la grille « facture » et son domaine `titre_de_piece` : son comportement ne change
--     pas ici ;
--   - titres arabes : INCERTAIN, non semés (à relever sur pièces réelles par un relecteur arabe).
--
-- Additif : aucune table, aucune colonne ; que des formes, lues par `ref_valeurs_des_domaines_v`.

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, 'pratique : titre imprimé en tête de la pièce', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('bulletin_paie', 'Bulletin de paie'),
   ('bulletin_paie', 'Fiche de paie'),
   ('bulletin_paie', 'Bulletin de salaire'),
   ('note_frais', 'Note de frais'),
   ('virement', 'Ordre de virement'),
   ('virement', 'Avis de virement'),
   ('avis_debit', 'Avis de débit'),
   ('avis_credit', 'Avis de crédit'),
   ('declaration_mensuelle', 'Déclaration mensuelle'),
   ('declaration_cnss_trimestrielle', 'Déclaration trimestrielle des salaires'),
   ('declaration_annuelle_is_irpp', 'Déclaration annuelle de l''impôt sur les sociétés'),
   ('acompte_provisionnel', 'Déclaration de l''acompte provisionnel'),
   ('carte_identification_fiscale', 'Carte d''identification fiscale'),
   ('carte_identification_fiscale', 'Attestation d''immatriculation fiscale'),
   ('certificat_retenue_source', 'Certificat de retenue d''impôt'),
   ('extrait_rne', 'Extrait du registre national des entreprises'),
   ('decision_gerant', 'Décision du gérant'),
   ('attestation_travail', 'Attestation de travail'),
   ('attestation_travail', 'Certificat de travail'),
   ('contrat_cdi', 'Contrat de travail à durée indéterminée'),
   ('bail_commercial', 'Contrat de bail'),
   ('bail_commercial', 'Bail commercial'),
   ('avis_echeance_assurance', 'Avis d''échéance')
 ) as f(code, forme)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;
