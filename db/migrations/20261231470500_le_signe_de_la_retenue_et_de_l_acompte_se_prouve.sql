-- Le signe imprimé de la retenue et de l'acompte se prouve (2 décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Signalé par le CEO : la preuve M04 additionne la retenue « comme si elle était imprimée en
-- négatif ». Les variantes M06 à M13 (20261231399300) ont ajouté la lecture SANS signe, mais
-- chaque équation ne dit pas le signe qu'elle exige : « net = TTC + timbre + retenue » ferme aussi
-- avec une retenue imprimée « 7,140 » que le net AJOUTE, et « net = TTC − retenue − acomptes »
-- ferme avec un acompte imprimé « -50,000 » que le net ajoute. Une somme qui tombe juste par une
-- lecture du signe que la pièce ne porte pas est une fausse preuve. Les acomptes ont le même
-- défaut que la retenue.
--
-- ================================================================== CE QUI CHANGE
--
--   Les preuves du net disent le signe imprimé de leurs champs (clés `imprimes_negatifs` /
--      `imprimes_positifs`, lues par le moteur : `Contrainte::Lin`) :
--        M04, M09  (net = TTC + retenue + acomptes)   retenue et acomptes imprimés en NÉGATIF ;
--        M07, M11  (net = TTC − retenue − acomptes)   retenue et acomptes imprimés SANS signe.
--      Un champ de l'autre signe ne ferme pas l'équation, même si la somme tombe juste : le moteur
--      prouve le net et la retenue quand l'équation ferme avec UNE seule lecture du signe, jamais
--      sinon. Zéro est de tous les signes (un champ absent ou nul ne tranche pas).
--
-- NON FAIT, volontairement : jouer les variantes de retenue quand seul un ACOMPTE est imprimé
-- (`si_annoncee` n'est annoncée que par la retenue). Le net deviendrait le total au rôle `ttc` que
-- la chaîne reçoit, et l'acompte, contrairement à la retenue (`totals.withholding`), n'a pas de
-- champ aval : HT + TVA + droits ne fermeraient plus ce « TTC ». À décider avec le modèle de
-- l'acompte (voir le rapport de la mission).

-- R4 : aucun taux ici. REJEU (R11) : aucune horloge n'écrit dans `ref`. Additif : une clé de plus
-- sur quatre preuves ; le moteur sans ces clés se comporte comme avant.

begin;

update ref.grille_preuves p
   set expression = p.expression || case
         when p.code in ('M04', 'M09')
           then '{"imprimes_negatifs": ["montant_retenue_source", "acomptes_deduits"]}'::jsonb
         else '{"imprimes_positifs": ["montant_retenue_source", "acomptes_deduits"]}'::jsonb
       end
  from ref.grilles g
 where g.id = p.grille_id and g.code = 'facture' and p.code in ('M04', 'M07', 'M09', 'M11');

do $$
declare n integer;
begin
  select count(*) into n from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
   where g.code = 'facture' and p.code in ('M04', 'M07', 'M09', 'M11')
     and (p.expression ? 'imprimes_negatifs' or p.expression ? 'imprimes_positifs');
  if n <> 4 * (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : % preuve(s) du net qui disent leur signe, 4 par grille attendues', n;
  end if;
end $$;

commit;
