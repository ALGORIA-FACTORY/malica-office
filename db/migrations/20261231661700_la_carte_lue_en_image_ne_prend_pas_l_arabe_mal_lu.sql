-- La carte lue en IMAGE ne prend plus l'arabe mal lu pour une valeur (pilote du 8 décembre 2026).
--
-- CE QUI CASSAIT. Les motifs de la carte (`20261231660800`) attendent le libellé bilingue
-- « Matricule fiscal / المعرف الجبائي » : la barre, puis de l'ÉCRITURE ARABE. C'est ce que rend la
-- couche de texte d'un PDF. En image, le lecteur latin du service OCR (le second modèle, arabe,
-- est coupé par défaut : `OCR_MODELE_RECONNAISSANCE_ARABE` vide dans infra/compose.yml) rend
-- l'arabe en lettres latines au hasard : « Matricule fiscal /J1 Jal 1958330V/A/M/000 »,
-- « Adresse / jlgiel 14, rue des Cyprès… ». Reproduit sur la carte fictive 150 (relevé PP-OCRv5
-- en local, chaîne de production par le banc sans IA) :
--   - le matricule et la date de début d'activité ne se lisaient plus (le motif exige l'arabe) ;
--   - l'adresse, la raison sociale et l'activité se lisaient AVEC le libellé mal lu
--     (« / jlgiel 14, rue… ») : une valeur fausse affirmée — au pilote, « / igial ».
--
-- CE QUE POSE CETTE MIGRATION (mise à jour des motifs 1 à 5 de la carte, `defaut_a_valider`) :
--   - le matricule (4) et la date de début d'activité (5) ont un FORMAT strict : entre leur
--     libellé et la valeur, la partie après la barre est sautée quelle qu'elle soit (40 signes au
--     plus, sans franchir un autre libellé de la carte). Une date absente ne s'emprunte pas à la
--     ligne « Délivrée le » ;
--   - la raison sociale, l'activité et l'adresse (1, 2, 3) n'ont pas de format : rien ne sépare
--     un arabe mal lu du début de la valeur. Une valeur qui commence par la barre du libellé
--     n'est donc plus prise : le champ reste vide et le dit, plutôt que faux.
-- Avec la couche de texte (PDF) ou un arabe bien lu, les cinq motifs lisent exactement comme avant
-- (`la-carte-fiscale-se-lit-sans-modele.test.ts`).
--
-- Mise à jour d'une valeur de lecture livrée par défaut, gardée par le texte exact d'avant : une
-- base où le cabinet a changé un motif n'est pas touchée. REJEU (R11) : aucune horloge.

begin;

with motifs (ordre, avant, apres) as (
  values
   (1,
    $m$(?<![\p{L}'’])(?:Raison sociale|Nom et pr[ée]nom)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<raison_sociale>[^\p{Script=Arabic}:]+?)(?:\s+(?=Nom commercial|Enseigne|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])(?:Raison sociale|Nom et pr[ée]nom)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<raison_sociale>[^\p{Script=Arabic}:]+?)(?:\s+(?=Nom commercial|Enseigne|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$),
   (2,
    $m$(?<![\p{L}'’])Activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<activite>[^\p{Script=Arabic}:]+?)(?:\s+(?=Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Forme juridique|Nom commercial|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])Activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<activite>[^\p{Script=Arabic}:]+?)(?:\s+(?=Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Forme juridique|Nom commercial|[\p{Script=Arabic}])|\s*$)$m$),
   (3,
    $m$(?<![\p{L}'’])Adresse(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<adresse>[^\p{Script=Arabic}:]+?)(?:\s+(?=R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Activit[ée]|Forme juridique|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])Adresse(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<adresse>[^\p{Script=Arabic}:]+?)(?:\s+(?=R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Activit[ée]|Forme juridique|[\p{Script=Arabic}])|\s*$)$m$),
   (4,
    $m$(?<![\p{L}'’])Matricule fiscal(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<matricule_fiscal_complet>\d{7}\s*[A-Za-z]?\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*\d{3})$m$,
    $m$(?<![\p{L}'’])Matricule fiscal(?:\s*/(?:(?!Raison sociale|Nom commercial|Nom et pr[ée]nom|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule)[^:]){0,40}?)?\s*:?\s+(?<matricule_fiscal_complet>\d{7}\s*[A-Za-z]?\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*\d{3})$m$),
   (5,
    $m$(?<![\p{L}'’])D[ée]but d['’]activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<date_debut_activite>\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?\s+\p{L}+\s+\d{4})$m$,
    $m$(?<![\p{L}'’])D[ée]but d['’]activit[ée](?:\s*/(?:(?!Raison sociale|Nom commercial|Nom et pr[ée]nom|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule)[^:]){0,40}?)?\s*:?\s+(?<date_debut_activite>\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?\s+\p{L}+\s+\d{4})$m$)
)
update ref.grille_motifs g
   set motif = m.apres
  from motifs m
 where g.grille_code = 'carte_identification_fiscale'
   and g.ordre = m.ordre
   and g.motif = m.avant;

do $$
begin
  if exists (select 1 from ref.grille_motifs
              where grille_code = 'carte_identification_fiscale' and ordre = 4
                and position($m$Matricule fiscal(?:\s*/\s*[\p{Script=Arabic}\s]+?)?$m$ in motif) > 0) then
    raise exception 'carte fiscale : le motif du matricule exige encore l''écriture arabe';
  end if;
end;
$$;

commit;
