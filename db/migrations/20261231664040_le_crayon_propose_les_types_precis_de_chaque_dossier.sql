-- Le crayon propose les types précis de chaque dossier ; la pièce que personne n'a typée se range
-- dans le dossier qui reçoit l'inconnu.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (9 décembre 2026, 21 h 14 à 21 h 16) :
--   - Malica lit ; si elle reconnaît le type (par son titre imprimé), l'écran l'affiche et le
--     crayon permet de le changer. Sinon, l'écran affiche le dossier choisi à la capture, et le
--     crayon permet de le changer. Jamais « non reconnu », jamais « non lu ».
--   - « Je ne sais pas » reste à la capture : la pièce que Malica n'a pas reconnue se range dans
--     « Autres », sous le titre « Autre ».
--
-- Jusqu'ici, en correction, seuls Achats et Ventes ouvraient un second niveau, et sa liste était
-- écrite dans le code (`SOUS_TYPES`). Un PV d'AGE sans titre reconnu ne pouvait donc jamais être
-- dit « PV d'AGE » par la personne.
--
-- ================================================================== CE QUI CHANGE
--
--   1. `ref.document_types.propose_en_correction` s'étend aux types précis des autres dossiers :
--      la porte de la correction (`capture_precision_persist`) les accepte déjà par cette colonne,
--      sans autre changement. Le second niveau du crayon se lit désormais ici, pour chaque
--      dossier : ses types proposés à la capture ou en correction.
--   2. `ref.dossiers.recoit_l_inconnu` : le dossier où se range une pièce sans type (« Je ne
--      sais pas », rien de reconnu). Un seul, garanti par un index unique partiel.
--
-- Défauts livrés par Malica (R10), à valider. REJEU (R11) : aucune horloge.

begin;

update ref.document_types
   set propose_en_correction = true
 where code in ('pv_ago', 'pv_age', 'statuts', 'extrait_rne', 'contrat', 'bail',
                'declaration_tva', 'declaration_impot', 'declaration_cnss',
                'acompte_provisionnel', 'bulletin_paie', 'carte_identification_fiscale',
                'recu_de_paiement', 'justificatif_paiement');

comment on column ref.document_types.propose_en_correction is
  'Se choisit en corrigeant le type d''une pièce, au second niveau du crayon sous son dossier '
  '(planche 3, étendue à tous les dossiers le 9 décembre 2026), en plus des types proposés à la '
  'photo.';

alter table ref.dossiers
  add column if not exists recoit_l_inconnu boolean not null default false;

comment on column ref.dossiers.recoit_l_inconnu is
  'Le dossier où se range une pièce sans type (« Je ne sais pas » à la capture, et rien de '
  'reconnu à la lecture) ; son type par défaut nomme l''écran de la pièce. Un seul.';

update ref.dossiers set recoit_l_inconnu = true where code = 'autres';

create unique index if not exists dossiers_un_seul_recoit_l_inconnu
  on ref.dossiers (recoit_l_inconnu) where recoit_l_inconnu;

do $$
begin
  if (select count(*) from ref.dossiers where recoit_l_inconnu) <> 1 then
    raise exception 'dossiers : exactement un dossier reçoit la pièce sans type';
  end if;
end $$;

commit;
