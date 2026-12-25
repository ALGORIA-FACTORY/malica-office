-- La forme juridique qu'une pièce écrit en toutes lettres rend le code du référentiel.
--
-- ==================================================================== POURQUOI
--
-- Les motifs des statuts, de l'extrait du registre et de la carte fiscale rendaient le texte de la
-- page tel que le lecteur optique l'a vu : « societé à responsabilité limitée ». Le même champ
-- valait donc tantôt « SARL », tantôt ce libellé, avec ses accents perdus, et deux pièces d'une
-- même société ne se rapprochaient pas.
--
-- ===================================================================== CE QUI EST POSÉ
--
--   Chaque motif actif qui lit `forme_juridique` traduit le libellé de chaque forme de
--   `ref.formes_juridiques` (écrit comme `comparable()` le compare : minuscules, sans accents)
--   en son code. Rien n'est écrit en dur : les libellés viennent de la table. Une forme qu'elle
--   ne connaît pas reste le texte imprimé.

begin;

update ref.grille_motifs m
   set traductions = m.traductions || jsonb_build_object(
         'forme_juridique',
         (select jsonb_object_agg(
                   translate(lower(f.libelle), 'àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc'), f.code)
            from ref.formes_juridiques f
           where f.pack_version_id = m.pack_version_id
             and f.valid_to is null))
 where m.motif like '%(?<forme_juridique>%'
   and m.valid_to is null
   and exists (select 1 from ref.formes_juridiques f
                where f.pack_version_id = m.pack_version_id and f.valid_to is null);

do $$
begin
  if exists (select 1 from ref.grille_motifs m
              where m.motif like '%(?<forme_juridique>%' and m.valid_to is null
                and m.traductions #>> '{forme_juridique,societe a responsabilite limitee}'
                    is distinct from 'SARL') then
    raise exception 'forme juridique : un motif ne traduit pas la société à responsabilité limitée';
  end if;
end $$;

commit;
