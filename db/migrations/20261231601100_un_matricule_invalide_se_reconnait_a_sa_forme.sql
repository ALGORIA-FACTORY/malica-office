-- An invalid tax ID is recognised by its shape, so its party is still found.
--
-- ================================================================== POURQUOI
--
-- Banc du 4 décembre 2026, jeu du dirigeant : 68 achats impriment le matricule du fournisseur
-- sous une forme que le pack refuse (« 1176339/K/T/000 » : ni K ni T n'est un code TVA ou une
-- catégorie). Ce sont des pièges, voulus (décision du dirigeant : le jeu éprouve le moteur).
-- Le moteur avait raison de ne pas prouver ces matricules ; mais, ne les voyant pas du tout,
-- il perdait aussi la PARTIE qui les imprime : sans matricule lu, pas de bloc du fournisseur,
-- donc pas de nom (66 des 98 noms muets du jeu).
--
-- ================================================================== CE QUI EST POSÉ
--
-- `ref.identifiant_formats.pattern_apparent` : la FORME d'un identifiant, plus large que le
-- motif qui le valide. Un texte qui a la forme sans tenir le motif est un identifiant
-- INVALIDE : il désigne sa partie (le moteur y ancre la recherche du nom), il ne se prouve
-- jamais, il se montre « à vérifier — matricule invalide », et rien ne bloque (décision du
-- 4 décembre 2026 : l'utilisateur corrige au crayon et continue).
--
-- Pour le matricule tunisien : sept chiffres, une lettre facultative, puis deux lettres et
-- trois chiffres séparés par des barres — les codes eux-mêmes ne sont pas jugés ici, c'est le
-- motif de lecture qui les juge.
--
-- REJEU (R11) : colonne nullable, aucune date écrite ; la valeur vise la ligne du pack TN.

begin;

alter table ref.identifiant_formats add column if not exists pattern_apparent text;

comment on column ref.identifiant_formats.pattern_apparent is
  'La forme d''un identifiant, plus large que son motif : un texte qui l''a sans tenir le motif '
  'est un identifiant invalide, qui désigne sa partie sans jamais se prouver.';

update ref.identifiant_formats f
   set pattern_apparent = '[0-9]{7}[A-Za-z]?/[A-Za-z]/[A-Za-z]/[0-9]{3}'
  from ref.jurisdiction_packs p
 where p.id = f.pack_version_id
   and p.jurisdiction = 'TN'
   and f.kind = 'matricule_fiscal'
   and f.pattern_apparent is null;

commit;
