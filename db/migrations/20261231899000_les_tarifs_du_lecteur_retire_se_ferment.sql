-- Les tarifs du lecteur retiré se ferment.
--
-- Le dirigeant, les 26 et 28 décembre 2026 : Google remplace Qwen, pour lire une page que notre
-- lecteur n'a pas prouvée (`20261231699000`) et pour encoder le corpus et les questions
-- (`20261231780000`). Le code qui appelait Qwen est retiré avec cette version ; ses deux tarifs
-- restaient en vigueur, et un appel à un modèle que plus rien n'appelle se serait encore journalisé
-- à un prix que personne ne suit.
--
-- Un tarif ne s'efface pas : les dépenses passées et les empreintes d'alors le citent. Il se ferme,
-- à la date de la décision d'en retirer le code.
--
-- REJEU (R11) : la date est écrite, et un tarif déjà fermé n'est pas touché.

begin;

update agents.model_pricing
   set effective_to = date '2026-12-30'
 where provider = 'alibaba'
   and model in ('qwen-vl-ocr-2025-11-20', 'qwen3.7-text-embedding')
   and effective_to is null;

comment on table plateforme.reglages_lecteur_google is
  'Le lecteur Google : en marche ou arrêté, et combien de pages par mois. La dernière décision '
  'vaut ; rien ne se réécrit. En marche, il relit ce que notre lecteur n''a pas prouvé ; arrêté, '
  'ou sa limite atteinte, notre lecteur lit seul.';

commit;
