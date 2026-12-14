-- Les rangées candidates, en mode ombre (Lot 4 du moteur de lecture, 14 décembre 2026).
--
-- Un reçu imprime un article sur deux lignes : la désignation et son montant, puis
-- « quantité x prix » dessous (ou le montant entre les deux). Aucune des deux rangées ne
-- ferme seule q × p = m, et la ligne est perdue. Allumé, le moteur rejoue la pièce où une
-- rangée sans ligne se rattache à sa voisine immédiate quand leur réunion en a une, et
-- seulement d'un côté (unicité) ; les trois cellules restent trois jetons distincts. Cette
-- sortie est rendue à part (`ombre.rangees_candidates`) : la décision active ne change pas.
--
-- Éteint par défaut : la passe rejoue la pièce entière, ce qui double le temps des pièces
-- dont une rangée se rattache. Les bancs l'allument sur leur base.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_rangees_candidates', null, 0::numeric,
       'Convention de lecture — 1 : les rangées candidates (Lot 4) se jouent en ombre, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
