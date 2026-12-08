-- Les pièces juridiques et sociales d'un dossier de société se lisent par la grille de leur type,
-- en LECTURE SEULE (pilote du 8 décembre 2026, « Dossier juridique » du dirigeant).
--
-- CE QUI CASSAIT. Sur 17 pièces lues du dossier juridique (statuts, extrait du RNE, attestations,
-- contrats, relevé), aucun titre n'était reconnu : toutes se lisaient par la grille « facture ».
-- Presque rien n'en sortait, et ce qui sortait était faux : une date de naissance lue comme
-- date d'opération (1978-12-31), l'identifiant unique du RNE pris comme registre de commerce de
-- l'émetteur. Le relevé « Extrait de compte / Ancien solde / Nouveau solde » ne rendait aucun
-- champ : ses phrases n'étaient pas celles des motifs du relevé.
--
-- CE QUE POSE CETTE MIGRATION. Les grilles existent déjà (statuts, extrait_rne,
-- certificat_affiliation_cnss, contrat_commercial, bail_commercial, releve_bancaire) avec leurs
-- champs ; il leur manquait :
--
--   1. des TITRES (`grille_du_titre`), en français et en arabe ;
--   2. des PHRASES (`ref.grille_motifs`) prudentes : chaque valeur est lue derrière son libellé ou
--      sa tournure propre, et s'arrête au libellé suivant. L'identifiant unique (sept chiffres et
--      une lettre) ne se lit que derrière « identifiant unique » / « المعرف الوحيد » et jamais
--      quand il est suivi d'un « / » (c'est alors un matricule fiscal complet, que le format du
--      pack lit sous son propre champ). Un montant ne se lit qu'avec ses décimales imprimées
--      après une virgule : « 10.000 dinars » reste muet plutôt que valoir dix dinars ;
--   3. l'EN-TÊTE de chaque type (`ref.grille_en_tete`) : ce que la liste montre (émetteur, date).
--      Aucun total : ces pièces n'en portent pas, et rien ne se calcule ;
--   4. deux repères trop larges resserrés : « le » ne désigne plus la date d'un acte de statuts
--      (« né le 31/12/1978 » la prenait), « depuis le » ne désigne plus la nomination d'un
--      dirigeant (« immatriculée depuis le » la prenait) ;
--   5. les tournures d'une date ÉTRANGÈRE À LA PIÈCE (`date_hors_piece`) : une date de naissance
--      n'est la date d'aucune grille qui ne la demande pas (le lecteur la tait,
--      `experts.ts`, `datesHorsPiece`).
--
-- LECTURE SEULE (décision du dirigeant) : ces types enrichissent la base pour l'IA. Aucune
-- échéance n'est calculée, aucun verdict n'est rendu ; une valeur lue derrière sa phrase est
-- « conforme », jamais « prouvée ».
--
-- Défauts à valider (R10) : des titres et des tournures de PRATIQUE, que le cabinet complète sans
-- déploiement. Les intitulés officiels exacts (RNE, CNSS) restent à confirmer sur pièce.
-- REJEU (R11) : dates de validité en littéral ; aucune date du jour.

begin;

-- ============================================================ 1. LES TITRES

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', f.code, f.forme, 'pratique : titre imprimé en tête de la pièce',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('statuts', 'Statuts'),
   ('statuts', 'Statuts de la société'),
   ('statuts', 'Statuts mis à jour'),
   ('statuts', 'Statuts modifiés'),
   ('statuts', 'النظام الأساسي'),
   ('statuts', 'القانون الأساسي'),
   ('extrait_rne', 'Extrait du registre'),
   ('extrait_rne', 'Extrait de registre'),
   ('extrait_rne', 'Extrait RNE'),
   ('extrait_rne', 'Extrait du registre de commerce'),
   ('extrait_rne', 'Attestation d''immatriculation au registre national des entreprises'),
   ('extrait_rne', 'Attestation d''immatriculation au RNE'),
   ('extrait_rne', 'Certificat d''immatriculation au registre national des entreprises'),
   ('extrait_rne', 'مضمون من السجل الوطني للمؤسسات'),
   ('extrait_rne', 'مضمون من السجل'),
   ('certificat_affiliation_cnss', 'Attestation d''affiliation'),
   ('certificat_affiliation_cnss', 'Certificat d''affiliation'),
   ('certificat_affiliation_cnss', 'Attestation d''affiliation à la CNSS'),
   ('certificat_affiliation_cnss', 'شهادة انخراط'),
   ('contrat_commercial', 'Contrat de prestation de services'),
   ('contrat_commercial', 'Contrat de prestation de service'),
   ('contrat_commercial', 'Contrat de prestations'),
   ('contrat_commercial', 'Contrat de services'),
   ('contrat_commercial', 'Contrat de sous-traitance'),
   ('contrat_commercial', 'Convention de prestation de services'),
   ('contrat_commercial', 'عقد إسداء خدمات'),
   ('bail_commercial', 'Bail'),
   ('bail_commercial', 'Contrat de location'),
   ('bail_commercial', 'Contrat de bail commercial'),
   ('bail_commercial', 'عقد كراء'),
   ('bail_commercial', 'عقد تسويغ')
 ) as f (code, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

-- ============================================================ 2. LES PHRASES
--
-- Les pièces s'écrivent « Libellé : valeur » ou en phrases d'acte. Une valeur s'arrête au
-- libellé suivant de sa pièce (`fin`), à une écriture arabe, ou à la fin du texte : jamais au
-- premier deux-points venu (« 12 rue des Orangers, 1002 Tunis Activité principale : … »).

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, m.grille, m.ordre, m.motif, false, '{}'::jsonb, m.fondement, 'defaut_a_valider',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (
   with t (date, montant, rne, cnss) as (
     select
       -- une date en chiffres, ou « 15 mars 2024 »
       '\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?\s+\p{L}+\s+\d{4}',
       -- un montant imprimé avec ses décimales après une virgule, les milliers en blancs
       '\d{1,3}(?: \d{3})*,\d+',
       -- les libellés d'un extrait du RNE : la valeur s'arrête devant eux
       '(?=\s+(?:R[ée]f[ée]rence|Identifiant unique|D[ée]nomination|Forme juridique|Capital|'
       || 'Si[èe]ge social|Adresse|Activit[ée] principale|Activit[ée] secondaire|'
       || 'Date d[''’]immatriculation|D[ée]but d[''’]activit[ée]|Date de d[ée]but|Statut|'
       || 'Situation|Dirigeants?|G[ée]rant|Co-g[ée]rant|Pr[ée]sident|Directeur|Qualit[ée]|'
       || 'Fonction|Date de naissance|Nationalit[ée]|D[ée]livr[ée]e? le|Matricule fiscal|'
       || 'Nom commercial|Enseigne|Dur[ée]e|Associ[ée]s|B[ée]n[ée]ficiaires|Commissaire|'
       || 'Ancien|Registre)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)',
       -- les libellés d'une attestation de la CNSS
       '(?=\s+(?:N°|Num[ée]ro|Raison sociale|Matricule fiscal|Adresse|Activit[ée]|'
       || 'Date d[''’]affiliation|Date d[''’]effet|R[ée]gime|Bureau|Fait [àa]|Cachet)(?![\p{L}])'
       || '|\s*[\p{Script=Arabic}]|\s*$)'
   )
   select v.grille, v.ordre, replace(replace(replace(replace(v.motif,
            '{date}', t.date), '{montant}', t.montant), '{rne}', t.rne), '{cnss}', t.cnss)
            as motif,
          v.fondement
     from t
    cross join (values
      -- -------------------------------------------------- les statuts
      ('statuts', 1::smallint,
       '(?:prend|porte|a pour) la d[ée]nomination(?: sociale)?\s*:?\s*[«"]\s*(?<denomination>[^»"]{2,120}?)\s*[»"]',
       'Tournure des statuts : « La société prend la dénomination « … » ».'),
      ('statuts', 2::smallint,
       'D[ée]nomination(?: sociale)?\s*:\s*[«"]\s*(?<denomination>[^»"]{2,120}?)\s*[»"]',
       'Libellé des statuts : « Dénomination : « … » ».'),
      ('statuts', 3::smallint,
       '(?:Il est (?:form[ée]|constitu[ée])|statuts d[''’]une)[^.]{0,120}?\b(?<forme_juridique>soci[ée]t[ée] (?:unipersonnelle )?[àa] responsabilit[ée] limit[ée]e|soci[ée]t[ée] anonyme)',
       'Tournure des statuts : « Il est formé … une société à responsabilité limitée ».'),
      ('statuts', 4::smallint,
       '(?<![\p{L}])a pour objet\s*:?\s*(?<objet_social>[^.;]{3,300}?)\s*[.;]',
       'Tournure des statuts : « La société a pour objet … ».'),
      ('statuts', 5::smallint,
       'si[èe]ge social (?:est fix[ée]|est [ée]tabli)\s+(?:au|à|aux)\s+(?<siege_social>[^.;]{5,150}?)\s*[.;]',
       'Tournure des statuts : « Le siège social est fixé au … ».'),
      ('statuts', 6::smallint,
       'dur[ée]e de la soci[ée]t[ée] est fix[ée]e [àa]\s+(?<duree_annees>\d{1,3})\s+(?:ann[ée]es|ans)\b',
       'Tournure des statuts : « La durée de la société est fixée à 99 années ».'),
      ('statuts', 7::smallint,
       'capital social est fix[ée] [àa]\s+(?:la somme de\s+)?(?<capital_montant>{montant})(?!\d)',
       'Tournure des statuts : « Le capital social est fixé à la somme de … ».'),
      ('statuts', 8::smallint,
       'divis[ée] en\s+(?<nombre_titres>\d{1,3}(?: \d{3})*)\s+(?:parts sociales|parts|actions)\b',
       'Tournure des statuts : « divisé en 1 000 parts sociales ».'),
      ('statuts', 9::smallint,
       '(?:parts sociales|parts|actions) de\s+(?<valeur_nominale>{montant})\s*(?:dinars|DT|TND)?\s+chacune',
       'Tournure des statuts : « parts sociales de 10,000 dinars chacune ».'),
      ('statuts', 10::smallint,
       '(?<![\p{L}])Fait [àa]\s+(?<lieu_acte>\p{Lu}[\p{L}''’ -]{1,40}?)\s*,\s*le\s+(?<date_acte>{date})',
       'Clôture des statuts : « Fait à Tunis, le … ».'),
      -- -------------------------------------------------- l'extrait du RNE, l'attestation
      ('extrait_rne', 1::smallint,
       'R[ée]f[ée]rence\s*:\s*(?<numero_extrait>[A-Z0-9][A-Z0-9/_-]{3,40})(?![\w/])',
       'Libellé de l''extrait : « Référence : … ».'),
      ('extrait_rne', 2::smallint,
       '(?<![\p{L}])identifiant unique\s*:?\s*(?<identifiant_unique>\d{7}\s?[A-Za-z])(?![\p{L}\d/])',
       'Libellé ou tournure du RNE : « Identifiant unique : 1234567A » ; un matricule fiscal '
       'complet (suivi d''un « / ») n''est pas un identifiant unique.'),
      ('extrait_rne', 3::smallint,
       'المعرف الوحيد\s*:?\s*(?<identifiant_unique>\d{7}\s?[A-Za-z])(?![\p{L}\d/])',
       'Libellé arabe du RNE : « المعرف الوحيد ».'),
      ('extrait_rne', 4::smallint,
       'D[ée]nomination(?: sociale)?\s*:\s*(?<denomination>[^:]{2,120}?){rne}',
       'Libellé de l''extrait : « Dénomination : … ».'),
      ('extrait_rne', 5::smallint,
       'atteste que la soci[ée]t[ée]\s+(?<denomination>[^,«»:]{2,120}?)\s*,',
       'Tournure de l''attestation : « atteste que la société …, ».'),
      ('extrait_rne', 6::smallint,
       'Forme juridique\s*:\s*(?<forme_juridique>[^:]{3,80}?){rne}',
       'Libellé de l''extrait : « Forme juridique : … ».'),
      ('extrait_rne', 7::smallint,
       ',\s*(?<forme_juridique>soci[ée]t[ée] (?:unipersonnelle )?[àa] responsabilit[ée] limit[ée]e|soci[ée]t[ée] anonyme)\s*,\s*est immatricul',
       'Tournure de l''attestation : « …, société à responsabilité limitée, est immatriculée ».'),
      ('extrait_rne', 8::smallint,
       '(?<![\p{L}])Capital(?: social)?\s*:\s*(?<capital>{montant})(?!\d)',
       'Libellé de l''extrait : « Capital : 10 000,000 dinars ».'),
      ('extrait_rne', 9::smallint,
       'Si[èe]ge social\s*:\s*(?<siege>[^:]{5,150}?){rne}',
       'Libellé de l''extrait : « Siège social : … ».'),
      ('extrait_rne', 10::smallint,
       'Activit[ée] principale\s*:\s*(?<activite_principale>[^:]{3,150}?){rne}',
       'Libellé de l''extrait : « Activité principale : … ».'),
      ('extrait_rne', 11::smallint,
       'Date d[''’]immatriculation\s*:?\s*(?<date_immatriculation>{date})',
       'Libellé de l''extrait : « Date d''immatriculation : … ».'),
      ('extrait_rne', 12::smallint,
       'immatricul[ée]e?\s+sous[^.]{0,80}?depuis le\s+(?<date_immatriculation>{date})',
       'Tournure de l''attestation : « immatriculée sous l''identifiant unique … depuis le … ».'),
      ('extrait_rne', 13::smallint,
       'D[ée]livr[ée]e? le\s*:?\s*(?<date_delivrance>{date})',
       'Pied de l''extrait : « Délivré le … ».'),
      ('extrait_rne', 14::smallint,
       '(?<![\p{L}])Statut\s*:\s*(?<statut_entreprise>[\p{L} ]{3,40}?){rne}',
       'Libellé de l''extrait : « Statut : … ».'),
      ('extrait_rne', 15::smallint,
       '(?<![\p{L}])(?<dirigeant_qualite>Co-g[ée]rant|G[ée]rant|Pr[ée]sident Directeur G[ée]n[ée]ral|Directeur G[ée]n[ée]ral)\s*:\s*(?<dirigeant_nom>[^:]{3,80}?){rne}',
       'Libellé de l''extrait : « Gérant : … ».'),
      -- -------------------------------------------------- l'attestation d'affiliation CNSS
      ('certificat_affiliation_cnss', 1::smallint,
       'Raison sociale\s*:\s*(?<employeur_raison_sociale>[^:]{2,120}?){cnss}',
       'Libellé de l''attestation : « Raison sociale : … ».'),
      ('certificat_affiliation_cnss', 2::smallint,
       '(?<![\p{L}])Adresse\s*:\s*(?<employeur_adresse>[^:]{5,150}?){cnss}',
       'Libellé de l''attestation : « Adresse : … ».'),
      ('certificat_affiliation_cnss', 3::smallint,
       '(?<![\p{L}])Activit[ée]\s*:\s*(?<activite>[^:]{3,150}?){cnss}',
       'Libellé de l''attestation : « Activité : … ».'),
      ('certificat_affiliation_cnss', 4::smallint,
       '(?<![\p{L}])Fait [àa]\s+\p{Lu}[\p{L}''’ -]{1,40}?\s*,\s*le\s+(?<date_cachet>{date})',
       'Clôture de l''attestation : « Fait à …, le … ».'),
      -- -------------------------------------------------- le contrat de prestation
      ('contrat_commercial', 1::smallint,
       '(?<![\p{L}])a pour objet\s*:?\s*(?<objet>[^.;]{3,300}?)\s*[.;]',
       'Tournure du contrat : « Le présent contrat a pour objet … ».'),
      ('contrat_commercial', 2::smallint,
       'pour une dur[ée]e (?:de |d[''’])\s*(?<duree>\d{1,3}\s+(?:mois|ans?|ann[ée]es?|jours))\b',
       'Tournure du contrat : « conclu pour une durée de 12 mois ».'),
      ('contrat_commercial', 3::smallint,
       'pour une dur[ée]e[^.]{0,60}?[àa] compter du\s+(?<date_effet>{date})',
       'Tournure du contrat : « … à compter du … ».'),
      ('contrat_commercial', 4::smallint,
       '(?<![\p{L}])prix(?: forfaitaire| global| total)? (?:est )?fix[ée] [àa]\s+(?<prix_montant>{montant})(?!\d)',
       'Tournure du contrat : « Le prix forfaitaire est fixé à … ».'),
      ('contrat_commercial', 5::smallint,
       '(?<![\p{L}])Fait [àa]\s+(?<lieu_signature>\p{Lu}[\p{L}''’ -]{1,40}?)\s*,\s*le\s+(?<date_signature>{date})',
       'Clôture du contrat : « Fait à Tunis, le … ».'),
      -- -------------------------------------------------- le bail
      ('bail_commercial', 1::smallint,
       '(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])\s+(?<bailleur_identite>[^,«»]{2,80}?)\s*,[^«»]{0,80}?«\s*le Bailleur\s*»',
       'Comparution du bail : « M. …, ci-après dénommé « le Bailleur » ».'),
      ('bail_commercial', 2::smallint,
       '(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])\s+(?<preneur_identite>[^,«»]{2,80}?)\s*,[^«»]{0,80}?«\s*le (?:Preneur|Locataire)\s*»',
       'Comparution du bail : « la société …, ci-après dénommée « le Preneur » ».'),
      ('bail_commercial', 3::smallint,
       'local [àa] usage (?:de |d[''’])(?<destination>[\p{L} ''’-]{2,60}?)\s+(?:sis|situ[ée])\b',
       'Tournure du bail : « un local à usage de bureaux sis … ».'),
      ('bail_commercial', 4::smallint,
       '(?<![\p{L}])(?:sis|situ[ée]) (?:au|à|aux)\s+(?<adresse_local>[^.;]{5,150}?)\s*[.;]',
       'Tournure du bail : « sis au … ».'),
      ('bail_commercial', 5::smallint,
       'pour une dur[ée]e de\s+(?<duree>\d{1,3}\s+(?:mois|ans?|ann[ée]es?))\s+[àa] compter du\s+(?<date_effet>{date})',
       'Tournure du bail : « pour une durée de 3 ans à compter du … ».'),
      ('bail_commercial', 6::smallint,
       'loyer (?:mensuel|annuel|trimestriel)\s+(?:est )?(?:fix[ée] [àa]\s+)?(?<loyer_montant>{montant})(?!\d)',
       'Tournure du bail : « Le loyer mensuel est fixé à … ».'),
      ('bail_commercial', 7::smallint,
       '(?<![\p{L}])Fait [àa]\s+\p{Lu}[\p{L}''’ -]{1,40}?\s*,\s*le\s+(?<date_signature>{date})',
       'Clôture du bail : « Fait à Tunis, le … ».'),
      -- -------------------------------------------------- le relevé « Extrait de compte »
      ('releve_bancaire', 13::smallint,
       '(?<solde_initial_date>{date})\s+Ancien solde',
       'Mise en page « Extrait de compte » : la date de l''ancien solde le précède.'),
      ('releve_bancaire', 14::smallint,
       'Ancien solde(?:\s+(?<solde_initial_sens>cr[ée]diteur|d[ée]biteur))?\s*:?\s+(?<solde_initial>{montant})(?!\d)',
       'Mise en page « Extrait de compte » : « Ancien solde 5 000,000 ».'),
      ('releve_bancaire', 15::smallint,
       '(?<solde_final_date>{date})\s+Nouveau solde',
       'Mise en page « Extrait de compte » : la date du nouveau solde le précède.'),
      ('releve_bancaire', 16::smallint,
       'Nouveau solde(?:\s+(?<solde_final_sens>cr[ée]diteur|d[ée]biteur))?\s*:?\s+(?<solde_final>{montant})(?!\d)',
       'Mise en page « Extrait de compte » : « Nouveau solde 5 800,000 ».'),
      ('releve_bancaire', 17::smallint,
       'Titulaire\s*:\s*(?<compte_titulaire_nom>[^:]{2,120}?)(?=\s+(?:P[ée]riode|Compte|RIB|IBAN|Devise|Agence|Adresse|Date)\b|\s*$)',
       'Mise en page « Extrait de compte » : « Titulaire : … ».')
    ) as v (grille, ordre, motif, fondement)
 ) as m
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

-- ============================================================ 3. L'EN-TÊTE DE CHAQUE TYPE

insert into ref.grille_en_tete
  (pack_version_id, grille_code, role, champ_code, ordre, fondement, statut, valid_from)
select p.id, e.grille, e.role, e.champ, e.ordre,
       'Ce que la liste montre d''une pièce juridique ou sociale lue (lecture seule, aucun total).',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('statuts', 'emetteur', 'denomination', 1::smallint),
   ('statuts', 'date', 'date_acte', 1::smallint),
   ('extrait_rne', 'emetteur', 'denomination', 1::smallint),
   ('extrait_rne', 'date', 'date_delivrance', 1::smallint),
   ('extrait_rne', 'date', 'date_immatriculation', 2::smallint),
   ('certificat_affiliation_cnss', 'emetteur', 'employeur_raison_sociale', 1::smallint),
   ('certificat_affiliation_cnss', 'date', 'date_cachet', 1::smallint),
   ('certificat_affiliation_cnss', 'date', 'date_affiliation', 2::smallint),
   ('contrat_commercial', 'date', 'date_signature', 1::smallint),
   ('bail_commercial', 'emetteur', 'bailleur_identite', 1::smallint),
   ('bail_commercial', 'date', 'date_signature', 1::smallint)
 ) as e (grille, role, champ, ordre)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, grille_code, role, ordre, valid_from) do nothing;

-- ============================================================ 4. DEUX REPÈRES RESSERRÉS

update ref.grille_champs c
   set reperes_fr = array['Fait à']
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'statuts' and c.code = 'date_acte';

update ref.grille_champs c
   set reperes_fr = array['Date de nomination', 'nommé le', 'nommée le']
  from ref.grilles g
 where g.id = c.grille_id and g.code = 'extrait_rne' and c.code = 'dirigeant_date_nomination';

-- ============================================================ 5. LES DATES HORS DE LA PIÈCE

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'date_hors_piece', f.code, f.forme,
       'pratique : tournure d''une date qui n''est pas celle de la pièce', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('naissance', 'Date de naissance'),
   ('naissance', 'Date et lieu de naissance'),
   ('naissance', 'Né le'),
   ('naissance', 'Née le'),
   ('naissance', 'Né(e) le'),
   ('naissance', 'تاريخ الولادة'),
   ('naissance', 'تاريخ ومكان الولادة'),
   ('naissance', 'المولود في'),
   ('naissance', 'مولود في')
 ) as f (code, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

commit;
