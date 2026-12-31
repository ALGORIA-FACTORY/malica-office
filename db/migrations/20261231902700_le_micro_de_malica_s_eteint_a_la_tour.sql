-- Le micro de Malica s'éteint à la tour (décision du dirigeant, 31 décembre 2026).
--
-- POURQUOI. Le micro s'affichait dans la discussion alors que ni le serveur du site ni l'application
-- Android ne l'autorisent : le toucher ne menait qu'à un refus.
--
-- CE QUI CHANGE. L'interrupteur des fonctions du produit (20261213090000) en tient une seconde,
-- `micro_malica`, livrée ÉTEINTE. L'écran la lit et ne montre le micro que si elle est allumée.
-- Écrire sa question et écouter une réponse ne changent pas.
--
-- REJEU (R11) : la décision initiale est datée d'un littéral, et ne s'ajoute qu'une fois.

begin;

alter table plateforme.reglages_fonctions
  drop constraint reglages_fonctions_fonction,
  add constraint reglages_fonctions_fonction check (fonction in ('notes_honoraires', 'micro_malica'));

insert into plateforme.reglages_fonctions (fonction, actif, motif, decide_par, decide_le)
select 'micro_malica', false,
       'Décision du dirigeant, 31 décembre 2026 : le micro reste éteint jusqu''à ce qu''il soit '
       'autorisé par le serveur du site et par l''application Android.',
       null, timestamptz '2026-12-31 16:22:00+00'
 where not exists (select 1 from plateforme.reglages_fonctions r where r.fonction = 'micro_malica');

commit;
