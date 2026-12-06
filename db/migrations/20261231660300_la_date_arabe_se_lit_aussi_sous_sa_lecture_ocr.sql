-- La date d'une facture arabe se lit aussi derrière « التارخ », la lecture que l'OCR fait
-- de « التاريخ ».
--
-- ================================================================== POURQUOI
--
-- 6 décembre 2026, banc sans IA (jeu des 100 factures tunisiennes) : sur 27 pièces dont la
-- date manquait, 21 imprimaient « التاريخ » et l'OCR arabe (PP-OCRv5) l'a lu « التارخ » —
-- sans le yā' que la ligature « يخ » cache — sur chacune d'elles, imprimées ou manuscrites.
-- La date, juste à côté, n'avait plus de libellé.
--
-- ================================================================== CE QUI CHANGE
--
-- Les champs `date_emission` et `date_operation` de la grille « facture » gagnent « التارخ »,
-- comme ils portent « التاريخ ». Le mot n'a pas d'autre sens : il ne nomme rien d'autre.
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs c
   set reperes_ar = coalesce(c.reperes_ar, '{}') || array['التارخ']
  from ref.grilles g
 where g.id = c.grille_id
   and g.code = 'facture'
   and c.code in ('date_emission', 'date_operation')
   and not ('التارخ' = any (coalesce(c.reperes_ar, '{}')));

do $$
begin
  if (select count(*) from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
       where g.code = 'facture' and c.code in ('date_emission', 'date_operation')
         and 'التارخ' = any (c.reperes_ar))
     <> 2 * (select count(*) from ref.grilles where code = 'facture') then
    raise exception 'grille facture : la lecture OCR du libellé de la date manque';
  end if;
end $$;

commit;
