-- Le numéro d'une facture d'avoir et d'une note d'honoraires se lit derrière leur titre.
--
-- ================================================================== POURQUOI
--
-- 5 décembre 2026, banc sans IA (jeu des 100 factures tunisiennes) : « FACTURE D'AVOIR
-- N° 2026-0118 » et « NOTE D'HONORAIRES N° 2026-0056 » se taisaient. Le libellé lu à gauche
-- du numéro est le titre (« NOTE D'HONORAIRES », repère du type de document), pas celui du
-- numéro : seul « Facture N° » existait comme repère joint.
--
-- ================================================================== CE QUI CHANGE
--
-- Le champ `numero_facture` de la grille « facture » gagne « Facture d'avoir N° »,
-- « Avoir N° » et « Note d'honoraires N° ».
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Facture d''avoir N°', 'Avoir N°', 'Note d''honoraires N°']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id
   and g.code = 'facture'
   and c.code = 'numero_facture';

do $$
begin
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'facture' and c.code = 'numero_facture'
                    and 'Note d''honoraires N°' = any (c.reperes_fr)) then
    raise exception 'numero_facture : les repères de l''avoir et de la note manquent';
  end if;
end $$;

commit;
