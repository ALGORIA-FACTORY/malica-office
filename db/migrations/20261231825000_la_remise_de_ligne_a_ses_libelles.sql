-- La colonne de remise d'une facture se nomme aussi « Disc. », « Discount », « Ristourne »
-- ou « تخفيض » (28 décembre 2026).
--
-- La grille `facture` ne connaissait de la remise de ligne que « Remise », « Rem. % », « Rabais »
-- et « R. ». Une facture bilingue, ou sortie d'un logiciel de gestion en anglais, imprime
-- « Disc. » : la colonne n'était pas reconnue, « quantité × prix » ne tombait plus sur le montant,
-- et la ligne remisée restait sans remise. Les libellés sont des repères comme les autres : ils
-- disent où chercher, l'équation de la ligne seule prouve. L'expertise les retire sans migration.
--
-- « Escompte » reste dehors : c'est une réduction financière, au pied de la facture
-- (`remise_globale`), et non une remise commerciale de ligne.
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs gc
   set reperes_fr = gc.reperes_fr || (
         select coalesce(array_agg(libelle order by rang), '{}')
           from unnest(array['Disc.', 'Discount', 'Ristourne']) with ordinality as l (libelle, rang)
          where not (libelle = any (gc.reperes_fr))),
       reperes_ar = gc.reperes_ar || (
         select coalesce(array_agg(libelle order by rang), '{}')
           from unnest(array['تخفيض', 'التخفيض']) with ordinality as l (libelle, rang)
          where not (libelle = any (gc.reperes_ar)))
  from ref.grilles g
 where g.id = gc.grille_id and g.code = 'facture' and gc.code = 'remise_ligne';

commit;
