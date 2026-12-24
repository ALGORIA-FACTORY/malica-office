-- Seules les pièces qui se règlent demandent « Déjà payée ? » à la fin de la lecture.
--
-- 24 décembre 2026, le dirigeant : un relevé bancaire lu recevait la question « Déjà payée ? ».
-- Un relevé, un reçu, une déclaration, un bon de livraison ou un document juridique n'ont pas de
-- règlement à inscrire depuis la capture. Maquette validée le 24 décembre 2026 ; la liste retenue
-- (factures, avoirs, tickets, notes de frais) est la recommandation faite au dirigeant, qui peut
-- la changer ici sans toucher au code.
--
-- Une colonne, pas une règle tirée d'`issue` ou de `porte_ecriture` : un ticket et une note de
-- frais se règlent sans porter d'écriture proposée, une déclaration se paie à l'État par un autre
-- chemin.

alter table ref.document_types
  add column if not exists se_regle_a_la_capture boolean not null default false;

comment on column ref.document_types.se_regle_a_la_capture is
  'La fin de la lecture demande « Déjà payée ? » pour une pièce de ce type.';

update ref.document_types
   set se_regle_a_la_capture = true
 where code in ('facture_achat', 'facture_vente', 'avoir', 'ticket_caisse', 'note_frais');
