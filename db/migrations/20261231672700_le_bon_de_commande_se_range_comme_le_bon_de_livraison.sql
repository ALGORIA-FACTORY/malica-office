-- Le bon de commande est un type de pièce, rangé comme le bon de livraison.
--
-- Décision du dirigeant (23 décembre 2026, « Oui, comme le BL ») : un bon de commande
-- n'engage aucune écriture ; il se range dans Achats ou Ventes selon le sens, avec la même
-- règle de sens que le bon de livraison. Avant, le titre « Bon de commande » était refusé
-- sans type (ref.titres_de_piece, rang 4) et sa grille `bon_commande` n'avait pas de type :
-- la pièce tombait dans « Autres », sans sens ni dossier.
--
-- Tout se recopie du bon de livraison (famille, dossiers, issue, signe, transmission) : rien
-- n'est réécrit ici que le code, le libellé et le fondement.

insert into ref.document_types (code, famille, libelle, fondement, transmissible, rang,
                                propose_a_la_capture, dossier, dossier_si_vente,
                                propose_en_correction, signe, porte_ecriture, issue,
                                journal_libre, etabli_par_malica)
select 'bon_commande', b.famille, 'Bon de commande',
       'Document commercial de l''acheteur qui engage la commande ; il ne se comptabilise pas. '
       'Décision du dirigeant, 23 décembre 2026.',
       b.transmissible, b.rang + 5, b.propose_a_la_capture, b.dossier, b.dossier_si_vente,
       b.propose_en_correction, b.signe, b.porte_ecriture, b.issue, b.journal_libre,
       b.etabli_par_malica
  from ref.document_types b
 where b.code = 'bon_livraison'
on conflict (code) do nothing;

-- Le libellé dans les trois langues de l'écran. Arabe : forme d'usage administratif tunisien,
-- à relire sur pièces réelles (aucune forme arabe n'est ajoutée aux titres reconnus).
insert into ref.labels (ns, key, locale, value) values
  ('document_type', 'bon_commande', 'fr', 'Bon de commande'),
  ('document_type', 'bon_commande', 'en', 'Purchase order'),
  ('document_type', 'bon_commande', 'ar', 'سند طلب')
on conflict (ns, key, locale) do nothing;

-- Le titre imprimé désigne désormais le type ; la grille du bon de commande porte son type.
update ref.titres_de_piece
   set document_type = 'bon_commande'
 where motif = 'bon\s+de\s+commande' and document_type is null;

update ref.grilles
   set document_type = 'bon_commande'
 where code = 'bon_commande' and document_type is null;
