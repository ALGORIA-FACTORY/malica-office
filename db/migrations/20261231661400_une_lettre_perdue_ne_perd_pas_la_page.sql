-- Une lettre perdue ne perd plus toute la couche de texte d'un PDF (audit OCR du 8 décembre
-- 2026, E-16).
--
-- CE QUI CASSAIT. Une seule lettre arabe sans correspondance Unicode (« الجمهورية التونسية » en
-- tête d'une déclaration française) rejetait la couche de texte de TOUTE la pièce : 20 PDF sur 54
-- du jeu d'ALGORIA partaient à l'OCR, dont la déclaration CNSS 144 (27 mots perdus sur 187, tout
-- le reste exact), et les déclarations 142, 146, 148.
--
-- CE QUE POSE CETTE MIGRATION. Deux réglages de lecture (`ref.socle_params`), lus avec les règles
-- de lecture du pack (`lireLesReglesDeLecture`) et appliqués par `laCoucheSeCroit` (vision.ts) :
--   - `lecture.part_perdue_admise` (0,35) : une page garde sa couche quand au plus 35 % de ses
--     mots sont perdus. Mesuré sur le jeu d'ALGORIA : les déclarations à en-tête arabe perdent
--     14 à 31 % de leurs mots ; les factures arabes et bilingues imprimées par Chromium, 42 à
--     71 % — elles restent lues en image, comme avant ;
--   - `lecture.hauteur_perdue_admise` (1,2) : aucun mot perdu n'est plus grand que 1,2 fois la
--     hauteur médiane des mots de la page. Un mot perdu plus grand peut être le titre, et un titre
--     perdu ne dit pas « facture » ou « avoir » (31 octobre 2026, cas 047) : la page se relit en
--     image.
-- Les mots perdus restent au plan tels quels : ils ne portent ni montant ni date, et le contrôle
-- de nature (`controles.ts`) les voit encore.
--
-- REJEU (R11) : dates de validité en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, s.code, null, s.valeur, s.reference, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.part_perdue_admise', 0.35::numeric,
    'Convention de lecture — part au plus des mots d''une page de PDF sans correspondance Unicode '
    'pour que sa couche de texte se croie encore'),
   ('lecture.hauteur_perdue_admise', 1.2::numeric,
    'Convention de lecture — hauteur au plus d''un mot perdu, en hauteurs médianes de la page : '
    'au-delà, il peut être le titre, et la page se relit en image')
 ) as s (code, valeur, reference)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
