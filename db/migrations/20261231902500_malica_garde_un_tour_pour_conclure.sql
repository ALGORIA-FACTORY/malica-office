-- MALICA A LE TEMPS DE LIRE, PUIS DE CONCLURE
--
-- Mesuré le 31 décembre 2026 : sur huit questions fiscales, trois réponses s'arrêtaient au milieu
-- d'une lecture. Les six tours du réglage partaient tous en recherches et en ouvertures de textes, et
-- le dernier, sans outil, arrivait avant la réponse. Les textes déjà lus se relisent en cache : deux
-- tours de plus coûtent peu, une réponse coupée coûte la question entière.
--
-- Défaut livré (R10) : la tour garde la main, et un réglage déjà plus haut n'est pas touché.
-- REJEU (R11) : date littérale, repoussée seulement si le réglage en vigueur est plus récent.

begin;

insert into plateforme.assistant_reglages
  (modele_courant, modele_difficile, longueur_difficile, mots_difficiles,
   effort_courant, effort_difficile, reflexion_courant, reflexion_difficile,
   iterations_max, sortie_max_jetons, tours_transmis, conseils_max, motif, decide_le)
select r.modele_courant, r.modele_difficile, r.longueur_difficile, r.mots_difficiles,
       r.effort_courant, r.effort_difficile, r.reflexion_courant, r.reflexion_difficile,
       8, r.sortie_max_jetons, r.tours_transmis, r.conseils_max,
       'Huit tours au lieu de six (31 décembre 2026) : trois réponses sur huit s''arrêtaient avant leur conclusion.',
       greatest(timestamptz '2026-12-31 10:00:00+00', r.decide_le + interval '1 second')
  from (select * from plateforme.assistant_reglages order by decide_le desc, id desc limit 1) r
 where r.iterations_max < 8;

commit;
