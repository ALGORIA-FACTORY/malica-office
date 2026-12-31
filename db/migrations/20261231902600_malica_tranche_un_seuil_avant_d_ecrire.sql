-- MALICA TRANCHE UN SEUIL AVANT D'ÉCRIRE, ET MONTRE L'OPÉRATION COMME À LA MAIN
--
-- Mesuré le 31 décembre 2026, sur cent quarante questions : deux réponses fausses, toutes deux sur un
-- seuil. L'une annonçait le montant puis l'annulait, la durée étant exactement égale au seuil ; l'autre
-- tenait « deux mois » pour plus de soixante jours. Et une vingtaine de réponses montraient les fonctions
-- du calculateur au lieu de l'opération.
--
-- La version en vigueur n'est pas réécrite (R7) : seules ces phrases changent, dans une version prise sur
-- celle qui s'applique. Une consigne que la tour a déjà changée garde ses mots.
-- REJEU (R11) : une phrase déjà remplacée ne se retrouve pas, rien ne s'ajoute.

begin;

with en_vigueur as (
  select texte, decide_le from plateforme.assistant_consignes
   where partie = 'garde_fous'
   order by decide_le desc, id desc limit 1
), corrigee as (
  select replace(replace(replace(texte,
    $a$puis tu montres l'opération et son résultat.$a$,
    $b$puis tu montres l'opération comme on l'écrit à la main, avec son résultat : « 2 % × 30 000 = 600, moins que le minimum de 1 000 ». Tu n'écris jamais si(…), min(…) ni max(…), et tu ne parles pas du calcul que tu as lancé.$b$),
    $a$« plus de », « supérieur à » et « au-delà de » ne le comprennent pas.$a$,
    $b$« plus de », « supérieur à », « dépasse » et « au-delà de » ne le comprennent pas : une valeur égale à ce seuil ne le dépasse pas.$b$),
    $a$et ta première phrase donne ce résultat.$a$,
    $b$avant d'écrire, et ta première phrase donne ce résultat, jamais un montant que la suite annule. Une durée dite en mois ne donne pas un nombre de jours : si le seuil est en jours et que, selon les dates, elle tombe d'un côté ou de l'autre, les dates sont un fait qui manque.$b$) as texte,
    texte as avant, decide_le
    from en_vigueur
)
insert into plateforme.assistant_consignes (partie, texte, motif, decide_le)
select 'garde_fous', texte,
       'Un seuil se tranche avant la première phrase, une durée en mois ne vaut pas un nombre de jours, l''opération se montre comme à la main (31 décembre 2026).',
       greatest(timestamptz '2026-12-31 13:00:00+00', decide_le + interval '1 second')
  from corrigee
 where texte <> avant;

commit;
