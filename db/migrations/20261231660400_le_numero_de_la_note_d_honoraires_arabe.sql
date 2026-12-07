-- Le numéro d'une note d'honoraires arabe se lit derrière « مذكرة أتعاب عدد ».
--
-- ================================================================== POURQUOI
--
-- 6 décembre 2026, banc sans IA (jeu des 100 factures tunisiennes) : « مذكرة أتعاب عدد
-- F2600318 » se taisait. Le champ `numero_facture` n'avait en arabe que les repères de la
-- facture (« فاتورة عدد », « رقم الفاتورة », …), comme il n'avait en français que « Facture N° »
-- avant 20261231601400.
--
-- ================================================================== CE QUI CHANGE
--
-- Le champ `numero_facture` de la grille « facture » gagne « مذكرة أتعاب عدد » et sa fin
-- « أتعاب عدد », que le moteur lit quand le premier mot du titre est mal reconnu (« مذكة »).
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

update ref.grille_champs c
   set reperes_ar = coalesce(c.reperes_ar, '{}')
                    || array(select r from unnest(array['مذكرة أتعاب عدد', 'أتعاب عدد']) r
                              where not (r = any (coalesce(c.reperes_ar, '{}'))))
  from ref.grilles g
 where g.id = c.grille_id
   and g.code = 'facture'
   and c.code = 'numero_facture';

do $$
begin
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'facture' and c.code = 'numero_facture'
                    and 'أتعاب عدد' = any (c.reperes_ar)) then
    raise exception 'numero_facture : les repères arabes de la note d''honoraires manquent';
  end if;
end $$;

commit;
