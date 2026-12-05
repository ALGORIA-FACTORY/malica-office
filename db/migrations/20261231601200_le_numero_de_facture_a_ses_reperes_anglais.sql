-- Le numéro de facture a ses repères anglais et le « # » des factures étrangères.
--
-- ================================================================== POURQUOI
--
-- 5 décembre 2026, banc sans IA (corpus dirigeant) : des numéros imprimés et lus se
-- taisaient. Les factures d'un fournisseur étranger impriment « Invoice #INV-2026-0716-88413 »
-- ou « Invoice No. BP20260712-07 » ; une facture française, « Facture #F-2026-07-3391 ». Aucun
-- de ces repères n'existait.
--
-- ================================================================== CE QUI CHANGE
--
-- Le champ `numero_facture` de la grille « facture » gagne « Facture # », « Invoice # »,
-- « Invoice N° » et « Invoice No ». Les règles d'ancrage restent celles du moteur : une
-- valeur collée à son libellé se dit et se vérifie, sauf quand elle a la forme d'une
-- référence derrière un libellé fermé.
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans
-- `ref`.

begin;

update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(array['Facture #', 'Invoice #', 'Invoice N°', 'Invoice No']) r
                              where not (r = any (coalesce(c.reperes_fr, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id
   and g.code = 'facture'
   and c.code = 'numero_facture';

do $$
begin
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'facture' and c.code = 'numero_facture'
                    and 'Invoice #' = any (c.reperes_fr)) then
    raise exception 'numero_facture : les repères anglais manquent';
  end if;
end $$;

commit;
