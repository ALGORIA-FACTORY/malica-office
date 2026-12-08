-- La carte d'identification fiscale se lit comme une facture : par le moteur, sans modèle.
--
-- ================================================================== POURQUOI
--
-- 7 décembre 2026, décision du dirigeant : la carte se lit de façon déterministe, sans IA
-- obligatoire. Elle passait par un désignateur payant (DeepSeek) dont la clé absente rendait
-- une « erreur interne ». La grille `carte_identification_fiscale` existe depuis
-- `20261105110000`, mais le moteur n'y lisait presque rien :
--
--   - la date de début d'activité n'avait aucun repère : une date sans libellé n'est à aucun
--     champ, elle se taisait ;
--   - le régime (`regime_fiscal`, une liste) n'avait pas de domaine : le moteur ne disait que
--     l'étiquette vue (« une liste sans domaine ne se lit pas ») ;
--   - la raison sociale, l'adresse et l'activité (famille `tiers`) ne se lisent qu'à l'anneau 2,
--     par une preuve de parties qu'une carte n'a pas : sans motif de lecture, rien ;
--   - P01 (le format du matricule) restait « à traduire ».
--
-- ================================================================== CE QUI CHANGE
--
--   1. Repères de la date de début d'activité : « Date de début d'activité » (la rédaction de
--      l'attestation d'immatriculation du jeu d'ALGORIA, cas 151) et « Début d'activité »
--      (le repère que la grille `extrait_rne` porte déjà pour le même concept) ; en arabe,
--      « بداية النشاط », le libellé du produit pour ce champ (`fiche.champ.debut`). INCERTAIN :
--      aucune carte réelle n'a été relue ; défaut livré (R10), que l'expertise corrige.
--   2. Repère « Régime d'imposition » du régime de la carte : l'intitulé de l'axe des régimes
--      (`ref.regimes_fiscaux`, axe `imposition`) et de la fiche.
--   3. Le concept `regime_fiscal` lit dans le domaine `regime_imposition` : les codes du
--      référentiel (`reel`, `forfaitaire`), chacun avec ses formes imprimées
--      (`ref.formes_des_valeurs`) — le code tel qu'il s'imprime (« Réel » ; le moteur lit sans
--      casse ni accent), le libellé du référentiel et ceux de la fiche en arabe
--      (`fiche.regime.imposition.*`). Le moteur ne rend plus qu'un CODE du domaine, jamais le
--      mot de la carte. Aucun code nouveau : rien à libeller (R12).
--      INCERTAIN : « Forfait d'assiette », « حقيقي » seul, et toute autre graphie d'une carte
--      réelle ne sont pas posés — aucune source dans le dépôt ; le cabinet les ajoute en base.
--   4. P01 se traduit en preuve `format` sur le matricule complet, au format du pack
--      (`ref.identifiant_formats`). La lettre de contrôle elle-même est jugée par la règle du
--      pack (`lettreDeControle`), hors du moteur.
--   5. Les motifs de lecture (`ref.grille_motifs`) : la raison sociale, l'activité, l'adresse,
--      le matricule et la date de début d'activité derrière leur libellé de carte bilingue, ou
--      dans la phrase et les cases de l'attestation d'immatriculation. Les rédactions sont celles des pièces FICTIVES du jeu d'ALGORIA
--      (cas 150 et 151) : une autre mise en page n'est pas lue, le champ reste vide.
--
-- Additif : aucune ligne n'est retirée. REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

-- 1 et 2. Les repères.
with ajouts (champ, fr, ar) as (
  values
    ('date_debut_activite', array['Date de début d''activité', 'Début d''activité'], array['بداية النشاط']),
    ('regime_fiscal',       array['Régime d''imposition'],                           array[]::text[])
)
update ref.grille_champs c
   set reperes_fr = coalesce(c.reperes_fr, '{}')
                    || array(select r from unnest(a.fr) r
                              where not (r = any (coalesce(c.reperes_fr, '{}')))),
       reperes_ar = coalesce(c.reperes_ar, '{}')
                    || array(select r from unnest(a.ar) r
                              where not (r = any (coalesce(c.reperes_ar, '{}'))))
  from ajouts a, ref.grilles g
 where g.id = c.grille_id
   and g.code = 'carte_identification_fiscale'
   and c.code = a.champ;

-- 3. Le domaine du régime : les formes imprimées de chaque code du référentiel.
update ref.concepts set domaine = 'regime_imposition'
 where code = 'regime_fiscal' and domaine is distinct from 'regime_imposition';

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'regime_imposition', f.code, f.forme, f.source, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('reel',        'Réel',               'le code du référentiel (ref.regimes_fiscaux), tel qu''il s''imprime'),
   ('reel',        'Régime réel',        'libellé du référentiel (ref.regimes_fiscaux) et de la fiche (fiche.regime.imposition.reel)'),
   ('reel',        'النظام الحقيقي',      'libellé arabe de la fiche (fiche.regime.imposition.reel)'),
   ('forfaitaire', 'Forfaitaire',        'le code du référentiel (ref.regimes_fiscaux), tel qu''il s''imprime'),
   ('forfaitaire', 'Régime forfaitaire', 'libellé du référentiel (ref.regimes_fiscaux) et de la fiche (fiche.regime.imposition.forfaitaire)'),
   ('forfaitaire', 'النظام التقديري',     'libellé arabe de la fiche (fiche.regime.imposition.forfaitaire)')
 ) as f(code, forme, source)
 where p.jurisdiction = 'TN'
   and exists (select 1 from ref.regimes_fiscaux r
                where r.jurisdiction = p.jurisdiction and r.axe = 'imposition' and r.code = f.code)
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

-- 4. P01 : le format du matricule.
update ref.grille_preuves p
   set expression = '{"op": "format", "champ": "matricule_fiscal_complet", "format": "matricule_fiscal"}'::jsonb,
       statut = 'defaut_a_valider'
  from ref.grilles g
 where g.id = p.grille_id
   and g.code = 'carte_identification_fiscale'
   and p.code = 'P01'
   and p.statut = 'a_traduire';

-- 5. Les motifs de lecture.
--
-- Le texte lu est celui du plan de jetons, dans l'ordre de la page, un blanc entre deux jetons
-- (`lecture-par-motifs.ts`). Une valeur s'arrête au libellé suivant de la carte, à un mot arabe
-- (le libellé bilingue de la ligne d'après) ou à la fin du texte.
insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, 'carte_identification_fiscale', m.ordre, m.motif, false, '{}'::jsonb,
       'Rédaction des pièces fictives du jeu d''ALGORIA (carte 150, attestation 151) ; une autre mise en page n''est pas lue.',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- La carte : « Raison sociale / الاسم الاجتماعي ALGORIA FACTORY SARL Nom commercial … ». Le
   -- libellé bilingue précède la valeur, son arabe juste à gauche : le moteur, lui, ne prend pas
   -- un libellé arabe à gauche sans deux-points (sens de lecture), d'où les motifs du matricule
   -- et de la date aussi.
   (1, $m$(?<![\p{L}'’])(?:Raison sociale|Nom et pr[ée]nom)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<raison_sociale>[^\p{Script=Arabic}:]+?)(?:\s+(?=Nom commercial|Enseigne|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$),
   (2, $m$(?<![\p{L}'’])Activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<activite>[^\p{Script=Arabic}:]+?)(?:\s+(?=Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Forme juridique|Nom commercial|[\p{Script=Arabic}])|\s*$)$m$),
   (3, $m$(?<![\p{L}'’])Adresse(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<adresse>[^\p{Script=Arabic}:]+?)(?:\s+(?=R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Activit[ée]|Forme juridique|[\p{Script=Arabic}])|\s*$)$m$),
   (4, $m$(?<![\p{L}'’])Matricule fiscal(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<matricule_fiscal_complet>\d{7}\s*[A-Za-z]?\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*[A-Za-z]\s*[/.\s-]\s*\d{3})$m$),
   (5, $m$(?<![\p{L}'’])D[ée]but d['’]activit[ée](?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?<date_debut_activite>\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?\s+\p{L}+\s+\d{4})$m$),
   -- L'attestation : « … atteste que la société ALGORIA FACTORY SARL , société à
   -- responsabilité limitée , sise 14, rue …, Tunis , exerçant l'activité de « … » , est … »,
   -- puis le matricule en cinq cases sous leurs en-têtes.
   (6, $m$atteste que (?:la soci[ée]t[ée]|l['’]entreprise|M\.|Mme)\s+(?<raison_sociale>[^,«»]+?)\s*,\s*(?:[^,]+?\s*,\s*)?sise\s+(?<adresse>.+?)\s*,\s*exer[çc]ant l['’]activit[ée] de\s*«\s*(?<activite>[^»]+?)\s*»$m$),
   (7, $m$Identifiant\s+Cl[ée]\s+Code TVA\s+Cat[ée]gorie\s+[ÉE]tablissement\s+(?<matricule_fiscal_complet>\d{7}\s+[A-Za-z]\s+[A-Za-z]\s+[A-Za-z]\s+\d{3})(?!\S)$m$)
 ) as m(ordre, motif)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

do $$
begin
  if not exists (select 1 from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
                  where g.code = 'carte_identification_fiscale' and c.code = 'date_debut_activite'
                    and 'Début d''activité' = any (c.reperes_fr)) then
    raise exception 'carte fiscale : la date de début d''activité n''a pas ses repères';
  end if;
  if not exists (select 1 from public.ref_valeurs_des_domaines_v
                  where domaine = 'regime_imposition' and code = 'reel') then
    raise exception 'carte fiscale : le domaine du régime d''imposition est vide';
  end if;
  if exists (select 1 from ref.grille_preuves p join ref.grilles g on g.id = p.grille_id
              where g.code = 'carte_identification_fiscale' and p.code = 'P01'
                and p.statut = 'a_traduire') then
    raise exception 'carte fiscale : P01 n''est pas traduite';
  end if;
end $$;

commit;
