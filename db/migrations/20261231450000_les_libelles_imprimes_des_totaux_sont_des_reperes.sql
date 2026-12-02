-- Les libellés imprimés des totaux sont des repères de la grille facture (1er décembre 2026).
--
-- ================================================================== POURQUOI
--
-- Pièce du dirigeant, rejouée le 1er décembre avec un OCR de remplacement et sans modèle : la
-- facture imprime son total « Total en Hors Taxes (HT) » ; le moteur répond « le total HT ne porte
-- pas son libellé » (décision du 2 novembre : zéro fausse preuve, le libellé du total HT est décisif,
-- voir 20261117110100) et ne lit rien. Ce libellé n'était pas dans les repères du champ `total_ht` de
-- la grille `facture` (« Total HT », « Net HT », « Montant HT », « Total H.T »). Avec « Total HT » à
-- la place, tout se lit juste.
--
-- ================================================================== CE QUI CHANGE
--
-- Des repères de plus, additifs, sur la grille `facture` uniquement (le moteur compare sans accents, sans
-- casse, sans espaces, par « contient » : un repère plus court couvre ses prolongements) :
--
--   total_ht     fr  « Total en Hors Taxe », « Total Hors Taxe »     (imprimé : pièce du dirigeant ; « Taxes »
--                                                                     se lit par « contient »)
--   total_ht     ar  « المبلغ دون أداءات », « المجموع دون أداءات »    (imprimé : pièces 50/24 et 50/42 du banc,
--                                                                     sans « اعتبار » ; les repères d'origine
--                                                                     portent « دون اعتبار الأداءات »)
--
--   montant_retenue_source  ar  « الخصم من المورد »                  (imprimé : les PDF arabes du jeu mensuel,
--                                                                     « الخصم من المورد % 1,5 » puis le net ; le champ
--                                                                     voisin `retenue_source_mention` le porte déjà ;
--                                                                     côté français, les deux champs portent
--                                                                     « Retenue à la source »)
--
-- Mesuré par ablation sur une pièce arabe synthétique (mise en page des PDF du jeu) : sans ce repère la
-- retenue et le net ne se lisent pas ; les autres libellés arabes de ces PDF — le net « الصافي للدفع »,
-- le TTC « المجموع (د.ت) », le timbre « الطابع الجبائي » — n'ont PAS besoin d'être ajoutés (la pièce se lit
-- sans eux : TTC, net et timbre se ferment par l'arithmétique, ou le repère existant les couvre).
-- Les ajouter aurait élargi les repères sans rien lire de plus.
--
-- Ce qui n'est PAS ajouté, et pourquoi :
--   - « Hors Taxe » seul : il se lirait dans « Prix Unitaire Hors Taxe » (en-tête de colonne) ;
--   - « Total prestations HT » (50/21 du banc) : le HT des seules prestations, les débours en sont
--     exclus ; décision de fond (composition du total), pas un libellé ;
--   - un repère pour « Total HT avant remise » : il contient déjà « Total HT » (repère d'origine) ; le moteur
--     le départage de « Net HT » par l'arithmétique (la remise se déduit). Rien n'est changé là, un test le tient.
--
-- R10 : défauts livrés (`defaut_a_valider`), que l'expertise corrige comme les autres repères.
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs c
   set reperes_fr = c.reperes_fr || (
         select coalesce(array_agg(r order by ord), '{}'::text[])
           from unnest(array['Total en Hors Taxe', 'Total Hors Taxe']::text[]) with ordinality as v(r, ord)
          where r <> all (c.reperes_fr)),
       reperes_ar = c.reperes_ar || (
         select coalesce(array_agg(r order by ord), '{}'::text[])
           from unnest(array['المبلغ دون أداءات', 'المجموع دون أداءات']::text[]) with ordinality as v(r, ord)
          where r <> all (c.reperes_ar))
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'total_ht';

update ref.grille_champs c
   set reperes_ar = c.reperes_ar || array['الخصم من المورد']::text[]
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'facture' and c.code = 'montant_retenue_source'
   and not ('الخصم من المورد' = any (c.reperes_ar));

do $$
declare n integer;
begin
  select count(*) into n from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
   where g.code = 'facture' and c.code = 'total_ht'
     and c.reperes_fr @> array['Total en Hors Taxe', 'Total Hors Taxe']::text[]
     and c.reperes_ar @> array['المبلغ دون أداءات', 'المجموع دون أداءات']::text[];
  if n <> (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : % champ(s) total_ht avec les libellés « Hors Taxe », 1 par grille attendu', n;
  end if;
  select count(*) into n from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
   where g.code = 'facture' and c.code = 'montant_retenue_source' and 'الخصم من المورد' = any (c.reperes_ar);
  if n <> (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : % champ(s) montant_retenue_source avec « الخصم من المورد », 1 par grille attendu', n;
  end if;
end $$;

commit;
