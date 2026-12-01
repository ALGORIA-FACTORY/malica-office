-- Un avoir se reconnaît où que sa marque soit imprimée (1er décembre 2026, OCR-23).
--
-- ================================================================= LE DÉFAUT
--
-- Audit d'état du 1er décembre 2026 : des avoirs de la recette du 27 novembre étaient lus comme
-- des achats aux montants positifs, et leur écriture partait inversée. Le contrôle de nature ne
-- cherchait le titre (`ref.titres_de_piece`) que dans la bande du haut de la première page : un
-- avoir dont la marque est imprimée plus bas, ou dont le haut n'a pas été relevé, se jugeait
-- « facture ». C'est le pire résultat : une écriture proposée, et inversée.
--
-- ================================================================ CE QUI CHANGE
--
-- `portee` dit où le motif se cherche : `titre` (la bande du haut, comme avant) ou `page` (toute
-- la première page). Seules les marques SANS ÉQUIVOQUE passent en portée `page` : « facture
-- d'avoir », « avoir n° », « note de crédit », « credit note », « إشعار دائن ». Le mot « avoir »
-- seul reste en portée `titre` : il se rencontre dans une phrase (« le paiement doit avoir lieu »).
--
-- Un avoir ainsi reconnu suit la même route qu'un avoir titré : lié à sa facture d'origine et
-- proposé en réserve par contre-passation quand le réglage de la comptabilité le veut, sinon à
-- saisir par la comptabilité — jamais un achat.
--
-- INCERTAIN : ces marques sont les termes usuels, relevés sans pièce réelle. Les variantes des
-- éditeurs tunisiens et sénégalais (« facture de retour », « فاتورة تعديلية »…) restent à relever
-- sur des pièces réelles et à confirmer par un expert-comptable avant d'être ajoutées. Une marque
-- qui se rencontrerait dans une facture ordinaire la met à saisir par la comptabilité : l'erreur
-- est visible et se corrige, jamais silencieuse.
--
-- REJEU (R11) : `add column if not exists`, `on conflict do nothing` ; aucune date.

begin;

alter table ref.titres_de_piece
  add column if not exists portee text not null default 'titre'
    check (portee in ('titre', 'page'));

comment on column ref.titres_de_piece.portee is
  '« titre » : le motif se cherche dans la bande du haut de la première page ; '
  '« page » : sur toute la première page (marques sans équivoque seulement).';

update ref.titres_de_piece set portee = 'page' where motif = 'إشعار\s+دائن';

insert into ref.titres_de_piece (motif, document_type, statut, refus, rang, portee) values
  ('facture\s+d[''’]\s*avoir', 'avoir', 'anomalie',
   'Avoir : à saisir par la comptabilité (marque « {titre} » imprimée sur la pièce).', 7, 'page'),
  ('\bavoir\s+(n\s*[°º]|no\b|num)', 'avoir', 'anomalie',
   'Avoir : à saisir par la comptabilité (marque « {titre} » imprimée sur la pièce).', 8, 'page'),
  ('\bnote\s+de\s+cr[ée]dit\b', 'avoir', 'anomalie',
   'Avoir : à saisir par la comptabilité (marque « {titre} » imprimée sur la pièce).', 9, 'page'),
  ('\bcredit\s+note\b', 'avoir', 'anomalie',
   'Avoir : à saisir par la comptabilité (marque « {titre} » imprimée sur la pièce).', 10, 'page')
on conflict (motif) do nothing;

commit;
