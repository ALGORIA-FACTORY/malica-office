-- La borne de l'image que le second lecteur lit, et celle de sa relecture : dans la base, plus
-- dans le service (lot 1 de la lecture, « plomberie HD », plan validé par le dirigeant le
-- 11 décembre 2026).
--
-- CE QUI ÉTAIT. Le service OCR bornait toute image à `OCR_COTE_MAX` (1600 px sur le grand côté,
-- mesuré le 14 octobre 2026 sur une facture imprimée), pour `/lire` comme pour `/relire` : la
-- relecture d'une cellule seule, faite pour mieux voir, voyait la même image réduite. La carte
-- fiscale, dont le matricule s'imprime en petit par-dessus son libellé, n'était pas lue à
-- 1600 px et l'était à 2339 (diagnostic du 11 décembre 2026, carte fictive).
--
-- CE QUE POSE CETTE MIGRATION.
--   1. `lecture.cote_de_lecture` (1600) : la borne de `/lire`. C'est la valeur d'avant : rien ne
--      change pour une pièce d'aujourd'hui.
--   2. `lecture.cote_de_relecture` (3200) : la borne de `/relire`, choisie par le dirigeant pour
--      le déploiement. La relecture garde la géométrie de `/lire` (même borne, même calcul), puis
--      la porte en grand, fenêtre par fenêtre (`infra/ocr/redressement.py`).
--   3. `ref.grilles.cote_de_lecture` : la borne d'une grille dont le type est connu AVANT la
--      lecture ; nulle, celle du socle. La carte d'identification fiscale : 2339 (une A4 à
--      200 points par pouce, la taille des pages du scanner de l'application).
--
-- Le plafond de mémoire du service (`OCR_COTE_PLAFOND`, 4000 par défaut) n'est pas une règle de
-- lecture : il reste une garde du conteneur, et la réponse dit la borne appliquée.
--
-- REJEU (R11) : dates de validité en littéral.

begin;

insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, v.code, null, v.valeur, v.fondement, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.cote_de_lecture', 1600,
    'Convention technique de lecture (11 décembre 2026) — grand côté, en pixels, de l''image '
    'que le second lecteur lit (`/lire`) ; une grille peut porter la sienne'),
   ('lecture.cote_de_relecture', 3200,
    'Convention technique de lecture (11 décembre 2026) — grand côté, en pixels, de l''image '
    'où le second lecteur relit une cellule seule (`/relire`), dans la géométrie de la lecture')
 ) as v(code, valeur, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

alter table ref.grilles
  add column cote_de_lecture integer check (cote_de_lecture > 0);

comment on column ref.grilles.cote_de_lecture is
  'Grand côté, en pixels, de l''image lue pour cette grille quand son type est connu avant la '
  'lecture (la carte fiscale) ; nul : `lecture.cote_de_lecture` du pack.';

update ref.grilles g
   set cote_de_lecture = 2339
  from ref.jurisdiction_packs p
 where g.pack_version_id = p.id
   and p.jurisdiction = 'TN' and p.version = '2026.1'
   and g.code = 'carte_identification_fiscale';

do $$
begin
  if not exists (select 1 from ref.grilles where code = 'carte_identification_fiscale'
                                               and cote_de_lecture = 2339) then
    raise exception 'la grille de la carte fiscale est introuvable : sa borne ne se pose pas';
  end if;
end $$;

-- La vue rend la colonne À LA FIN : `create or replace view` refuse tout autre changement.
create or replace view public.ref_grilles_v with (security_invoker = true) as
  select id, pack_version_id, code, famille, nom, document_type, statut, valid_from, valid_to,
         cote_de_lecture
    from ref.grilles;

commit;
