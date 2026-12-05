-- Le numéro d'une facture se lit aussi juste après son titre imprimé, sans libellé.
--
-- ================================================================== POURQUOI
--
-- 5 décembre 2026, banc sans IA (corpus dirigeant) : une dizaine de numéros de facture
-- imprimés se taisaient. Ils suivent le titre, sans « N° » : « FACTURE DE VENTE
-- APT/FV/2026/0612 », « FACTURE REC-260905-3312 », « NOTE D'HONORAIRES N° NH-2026-07 ».
--
-- ================================================================== CE QUI CHANGE
--
-- Les titres imprimés de la facture entrent au référentiel, domaine `titre_de_la_grille`
-- (code = code de la grille). Le moteur ne s'en sert que quand AUCUN libellé du numéro n'est
-- imprimé ; il prend le jeton qui suit le titre ou celui juste dessous, s'il a la forme d'une
-- référence. Ce domaine ne désigne pas la grille : `grille_du_titre` reste seul à le faire.
--
-- Le domaine `titre_de_piece` (le type de la pièce) n'est pas repris : il nomme aussi l'avoir,
-- le devis ou le bon de livraison, dont le numéro n'est pas celui d'une facture.
--
-- R10 : défaut livré, que l'expertise corrige. REJEU (R11) : la validité est un littéral.

begin;

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'titre_de_la_grille', 'facture', f.forme,
       'pratique : titre imprimé en tête de la pièce', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values ('Facture'), ('Facture de vente'), ('Facture d''achat'),
                    ('Note d''honoraires'), ('Invoice'), ('فاتورة')) f(forme)
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

do $$
begin
  if not exists (select 1 from ref.formes_des_valeurs
                  where domaine = 'titre_de_la_grille' and code = 'facture') then
    raise exception 'titre_de_la_grille : les titres de la facture manquent';
  end if;
end $$;

commit;
