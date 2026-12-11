-- La carte d'identification fiscale se lit telle que la DGI l'imprime (11 décembre 2026).
--
-- ================================================================= LE DÉFAUT
--
-- Les motifs de la carte (20261231420200, 20261231661700, 20261231665180) ont été écrits sur les
-- cartes FICTIVES du jeu d'ALGORIA (cas 150 et 151) : « Libellé / arabe : valeur », une ligne par
-- rubrique. Une vraie carte de la DGI, relevée le 11 décembre 2026 sur le pilote, s'imprime
-- autrement, et se lisait « en partie » :
--
--   - la valeur est imprimée AU-DESSUS de son libellé, sur une ligne de points (« Programmation
--     informatique (02/12/2025) », puis « Activité principal ») : le motif de l'activité prenait
--     le mot qui suit le libellé, « principal » ;
--   - la date de début se lit derrière « A compter du », que la grille ne connaissait pas ;
--   - le matricule est un TABLEAU de quatre cases (N° établissement secondaire, Code Catégorie,
--     Code TVA, Matricule Fiscal), jamais « Matricule fiscal : 1234567A/A/M/000 » ;
--   - l'adresse est coupée en deux lignes par son libellé ;
--   - la carte n'imprime ni forme juridique, ni nom commercial, ni identifiant du RNE : l'écran
--     les disait « je n'ai pas lu », comme un échec.
--
-- ================================================================= LA RÈGLE
--
--   1. `ref.grille_motifs.composition` : un champ se COMPOSE des groupes d'un même motif (le
--      matricule des quatre cases ; l'adresse des deux lignes). Il cite les jetons de chaque partie.
--   2. Les motifs de la mise en page de la DGI passent AVANT ceux des cartes fictives (le premier
--      motif qui lit un champ l'emporte) : les anciens glissent de 100 rangs, sans autre changement
--      que deux garde-fous (« ou raison sociale » n'est pas une raison sociale ; « principal » est
--      dans le libellé de l'activité, pas dans sa valeur).
--   3. Le régime de TVA se lit sur la PHRASE imprimée (`regime_tva`, ref.formes_des_valeurs), puis
--      sur la LETTRE de la case « Code TVA » (`regime_tva_du_code`) ; le régime d'imposition, s'il
--      n'est pas imprimé, sur la lettre de la case « Code Catégorie »
--      (`regime_imposition_de_la_categorie`). Une phrase et une lettre qui se contredisent : rien
--      n'est choisi, la personne tranche (`lire-carte.ts`).
--   4. `ref.grille_vue.montre_si_lu` : la ligne d'une rubrique que toutes les cartes n'impriment
--      pas ne se montre que si elle a été lue.
--   5. Les écrans qui ont une lecture à relire (carte, déclaration CNSS, PV d'AGO, relevé) perdent
--      leur onglet « Pièce » : la pièce s'ouvre par sa vignette, et se tient à gauche au bureau,
--      comme sur la facture et les écrans sobres (règle du dirigeant du 9 décembre 2026, constat
--      du 11 décembre : ces quatre écrans n'avaient pas de vignette).
--
-- Les lettres B et D du code TVA ne sont pas rangées : leur sens diffère selon les sources
-- (« par option » ou « spécifique » ; « personnalisé »), INCERTAIN — la personne choisit.

begin;

-- ---------------------------------------------------------------- 1. la composition
alter table ref.grille_motifs
  add column composition jsonb not null default '{}'::jsonb
  constraint grille_motifs_composition_check check (jsonb_typeof(composition) = 'object');

comment on column ref.grille_motifs.composition is
  'Par champ de la grille : le gabarit qui le compose de groupes nommés du même motif '
  '(« {identifiant_unique}{cle_controle}/{code_tva}/… »). Le champ composé cite les jetons de '
  'chacune de ses parties et n''existe que si toutes sont lues (20261231667200).';

-- ---------------------------------------------------------------- 2. les motifs de la DGI
-- Les deux garde-fous des motifs des cartes fictives, en place.
with motifs (ordre, avant, apres) as (
  values
   (1,
    $m$(?<![\p{L}'’])(?:Raison sociale|Nom et pr[ée]nom)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<raison_sociale>$m$,
    $m$(?<![\p{L}'’])(?:Raison sociale|Nom et pr[ée]nom)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?!ou\s+raison\s+sociale)(?<raison_sociale>$m$),
   (2,
    $m$(?<![\p{L}'’])Activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<activite>$m$,
    $m$(?<![\p{L}'’])Activit[ée](?:\s+principale?)?(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<activite>$m$)
)
update ref.grille_motifs g
   set motif = replace(g.motif, m.avant, m.apres)
  from motifs m
 where g.grille_code = 'carte_identification_fiscale'
   and g.ordre = m.ordre
   and position(m.avant in g.motif) = 1;

do $$
begin
  if (select count(*) from ref.grille_motifs
       where grille_code = 'carte_identification_fiscale'
         and ((ordre = 1 and position('(?!ou\s+raison\s+sociale)' in motif) > 0)
           or (ordre = 2 and position('(?:\s+principale?)?' in motif) > 0))) <> 2 then
    raise exception 'carte fiscale : les garde-fous des motifs 1 et 2 ne se sont pas posés';
  end if;
end;
$$;

update ref.grille_motifs
   set ordre = ordre + 100
 where grille_code = 'carte_identification_fiscale';

-- Une valeur imprimée au-dessus de son libellé ne commence jamais par un autre libellé, ni par la
-- ligne des cases du matricule.
insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, composition, fondement, statut,
   valid_from)
select jp.id, 'carte_identification_fiscale', m.ordre, m.motif, false, '{}'::jsonb,
       m.composition::jsonb, m.fondement, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs jp
 cross join (values
   -- Le matricule, ses cases de gauche à droite : établissement, catégorie, TVA, identifiant.
   (1,
    $m$(?:^|\n)[ \t]*(?<numero_etablissement>\d{3})[ \t]+(?<code_categorie>[MCPNE])[ \t]+(?<code_tva>[ABPDN])[ \t]+(?<identifiant_unique>\d{7})[ \t]*/?[ \t]*(?<cle_controle>[A-HJ-NP-TV-Z])(?![\p{L}\d])$m$,
    '{"matricule_fiscal_complet": "{identifiant_unique}{cle_controle}/{code_tva}/{code_categorie}/{numero_etablissement}"}',
    'Carte d''identification fiscale de la DGI relevée le 11 décembre 2026 : tableau « N° établissement secondaire | Code Catégorie | Code TVA | Matricule Fiscal », les valeurs sous les intitulés.'),
   -- Les mêmes cases lues de droite à gauche (le sens de l'arabe).
   (2,
    $m$(?<![\p{L}\d])(?<identifiant_unique>\d{7})[ \t]*/?[ \t]*(?<cle_controle>[A-HJ-NP-TV-Z])[ \t]+(?<code_tva>[ABPDN])[ \t]+(?<code_categorie>[MCPNE])[ \t]+(?<numero_etablissement>\d{3})(?!\d)$m$,
    '{"matricule_fiscal_complet": "{identifiant_unique}{cle_controle}/{code_tva}/{code_categorie}/{numero_etablissement}"}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : les cases du matricule lues dans l''ordre de l''arabe, de droite à gauche.'),
   -- La case du matricule illisible (imprimée par-dessus son intitulé) : les trois autres cases.
   (3,
    $m$(?:^|\n)[ \t]*(?<numero_etablissement>\d{3})[ \t]+(?<code_categorie>[MCPNE])[ \t]+(?<code_tva>[ABPDN])(?![\p{L}\d])$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : sur la carte relevée, la valeur de la case « Matricule Fiscal » chevauche son intitulé et ne se lit pas ; les trois autres cases se lisent.'),
   -- Le matricule écrit d'un seul tenant : ses cases se lisent aussi.
   (4,
    $m$(?<![\p{L}\d])(?<identifiant_unique>\d{7})[ \t]*(?<cle_controle>[A-HJ-NP-TV-Z])[ \t]*/[ \t]*(?<code_tva>[ABPDN])[ \t]*/[ \t]*(?<code_categorie>[MCPNE])[ \t]*/[ \t]*(?<numero_etablissement>\d{3})(?!\d)$m$,
    '{}',
    'Forme pleine du matricule fiscal (ref.identifiant_formats, TN) : identifiant, clé, code TVA, code catégorie, établissement.'),
   -- La raison sociale, au-dessus ou devant « Nom et prénom ».
   (5,
    $m$(?:^|\n)[ \t]*(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti|Carte))(?<raison_sociale>[^\p{Script=Arabic}\n:/]{2,120}?)[ \t]*\n?[ \t]*Nom\s+et\s+pr[ée]nom\b$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « ALGORIA FACTORY » imprimé sur la ligne de points de « Nom et prénom ou raison sociale », au-dessus du libellé.'),
   (6,
    $m$Nom\s+et\s+pr[ée]nom[ \t]+(?<raison_sociale>[^\p{Script=Arabic}\n:/]{2,120}?)[ \t]*\n[ \t]*ou\s+raison\s+sociale$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : la raison sociale lue sur la ligne de « Nom et prénom », avant « ou raison sociale ».'),
   -- L'adresse, coupée par son libellé : sa première ligne au-dessus, la fin sur la ligne du libellé.
   (7,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse_debut>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*\n[ \t]*Adresse\b[ \t]*(?<adresse_fin>[^\p{Script=Arabic}\n:]{2,80}?)[ \t]*(?=\n|$)$m$,
    '{"adresse": "{adresse_debut} {adresse_fin}"}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « 25 AVENUE … Bab El Bhar, » au-dessus de « Adresse », « Tunis, 1073 » sur la ligne du libellé.'),
   (8,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*\n?[ \t]*Adresse\b[ \t]*(?=\n|$)$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : l''adresse entière au-dessus de son libellé.'),
   -- L'activité principale, au-dessus de son libellé ; la date entre parenthèses n'en est pas.
   (9,
    $m$(?:^|\n)[ \t]*(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti))(?<activite>[^\p{Script=Arabic}\n():]{3,120}?)[ \t]*(?:\([ \t]*\d{1,2}[ \t]*/[ \t]*\d{1,2}[ \t]*/[ \t]*\d{4}[ \t]*\)[ \t]*)?\n?[ \t]*Activit[ée]\s+principale?\b$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « Programmation informatique (02/12/2025) » au-dessus de « Activité principal ».'),
   (10,
    $m$Activit[ée]\s+principale?[ \t]+(?<activite>[^\p{Script=Arabic}\n():]{3,120}?)[ \t]*(?:\([^)\n]*\)[ \t]*)?(?=\n|$)$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : l''activité lue sur la ligne de son libellé.'),
   -- Le début de l'activité, au-dessus ou derrière « A compter du ».
   (11,
    $m$(?:^|\n)[ \t]*(?<date_debut_activite>\d{1,2}[ \t]*/[ \t]*\d{1,2}[ \t]*/[ \t]*\d{4})[ \t]*\n?[ \t]*A\s*compter\s*du\b$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « 02/12/2025 » au-dessus de « A compter du », sous l''activité principale.'),
   (12,
    $m$A\s*compter\s*du[ \t]+(?<date_debut_activite>\d{1,2}[ \t]*/[ \t]*\d{1,2}[ \t]*/[ \t]*\d{4})$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : la date de début lue sur la ligne de « A compter du ».'),
   -- Le seul numéro d'établissement, sous l'intitulé du tableau, quand le lecteur perd les lettres
   -- des cases (une lettre seule dans sa case échappe souvent à l'OCR).
   (13,
    $m$tablissement\s+secondaire[^\n]*\n[ \t]*(?<numero_etablissement>\d{3})(?![\p{L}\d])$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « 000 » sous « N° établissement secondaire », les lettres M et A des cases voisines non relevées par l''OCR local.'),
   -- Le régime d'imposition, dans l'encadré sous le titre : la phrase lit un code du domaine
   -- `regime_imposition` par ses formes en base (« … régime réel » → reel), jamais le mot.
   (14,
    $m$(?:^|\n)[ \t]*(?<regime_fiscal>Soumis\s+au\s+r[ée]gime\s+[^\n]{2,40}?)[ \t]*(?=\n|$)$m$,
    '{}',
    'Carte d''identification fiscale de la DGI (11 décembre 2026) : « Soumis au régime réel » imprimé dans l''encadré, sous « Carte d''Identification Fiscale ».')
 ) as m(ordre, motif, composition, fondement)
 where jp.jurisdiction = 'TN';

-- ---------------------------------------------------------------- 3. le régime lu sur la carte
insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select jp.id, f.domaine, f.code, f.forme, f.source, date '1900-01-01'
  from ref.jurisdiction_packs jp
 cross join (values
   ('regime_tva', 'assujetti', 'Assujetti obligatoire pour toute l''activité',
    'Encadré de la carte d''identification fiscale de la DGI relevée le 11 décembre 2026.'),
   ('regime_tva', 'assujetti', 'Assujetti obligatoire',
    'Encadré de la carte d''identification fiscale de la DGI (11 décembre 2026), forme courte.'),
   ('regime_tva', 'assujetti', 'Assujetti par option',
    'Mention de l''assujettissement sur option (Code de la TVA, article 2-II) ; forme à confirmer sur une carte.'),
   ('regime_tva', 'non_assujetti', 'Non assujetti à la TVA',
    'Encadré « Non Assujetti A La TVA » d''une carte de la Direction des grandes entreprises (exemple transmis par le dirigeant le 11 décembre 2026).'),
   ('regime_tva', 'non_assujetti', 'Non assujetti',
    'Forme courte de l''encadré « Non Assujetti A La TVA » (11 décembre 2026).'),
   -- La lettre de la case « Code TVA » : A, P et N seulement (B et D : INCERTAIN, non rangées).
   ('regime_tva_du_code', 'assujetti', 'A',
    'Code TVA « A » : assujetti (barème transmis par le dirigeant le 11 décembre 2026 ; FAQ publique sur l''identifiant fiscal tunisien : « régime standard »). À valider sur une source de la DGI.'),
   ('regime_tva_du_code', 'partiel', 'P',
    'Code TVA « P » : assujetti partiel (FAQ publique sur l''identifiant fiscal tunisien). À valider sur une source de la DGI.'),
   ('regime_tva_du_code', 'non_assujetti', 'N',
    'Code TVA « N » : non assujetti (barème transmis par le dirigeant le 11 décembre 2026 ; carte DGE « Non Assujetti A La TVA » portant N).'),
   -- La lettre de la case « Code Catégorie » : M, une personne morale, relève du régime réel.
   ('regime_imposition_de_la_categorie', 'reel', 'M',
    'Code catégorie « M » : personne morale, imposée au régime réel (barème transmis par le dirigeant le 11 décembre 2026 ; le forfait du Code de l''IRPP et de l''IS ne vise que des personnes physiques). Article à citer : INCERTAIN, à valider.')
 ) as f(domaine, code, forme, source)
 where jp.jurisdiction = 'TN';

-- ---------------------------------------------------------------- 4. ce qui ne s'imprime pas partout
alter table ref.grille_vue
  add column montre_si_lu boolean not null default false;

comment on column ref.grille_vue.montre_si_lu is
  'La ligne ne se montre que si sa valeur a été lue : une rubrique que toutes les pièces de la '
  'grille n''impriment pas (la forme juridique d''une carte de la DGI) n''est pas un échec de '
  'lecture (20261231667200).';

update ref.grille_vue
   set montre_si_lu = true
 where grille_code = 'carte_identification_fiscale'
   and champ_code in ('forme_juridique', 'nom_commercial', 'identifiant_unique_rne');

-- ---------------------------------------------------------------- 5. la pièce par sa vignette
update ref.grille_ecran
   set onglets = array_remove(onglets, 'piece')
 where 'piece' = any (onglets)
   and ('lecture' = any (onglets) or 'rangees' = any (onglets));

do $$
begin
  if exists (select 1 from ref.grille_ecran
              where 'piece' = any (onglets)
                and not onglets <@ array['piece', 'suivi']) then
    raise exception 'grille_ecran : un écran à relire garde son onglet « Pièce »';
  end if;
end;
$$;

commit;
