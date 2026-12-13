-- Sixteen reading motifs no longer slow down on a long blank run (12 December 2026).
--
-- WHAT WAS SLOW. Sixteen motifs of `ref.grille_motifs` (20261231420500, 20261231661200,
-- 20261231661800, 20261231665180, 20261231667200) put a run of blanks before or after a lazy
-- value that may itself hold blanks : the engine tried every split of the run, in polynomial
-- time. A text with a long blank run (a PDF text layer aligned with spaces, an OCR line of
-- blanks) held the reading for seconds. Measured on the old forms, after their label :
-- carte_identification_fiscale 5 and 9, 800 blanks : 12.8 s and 12.5 s ; declaration_cnss_
-- trimestrielle 1, 512 blanks : 4.4 s ; 3, 800 blanks : 11.7 s ; pv_ago 15 and recu_quittance 3,
-- 3 000 blanks : 4.0 s and 4.4 s ; carte_identification_fiscale 102, 103, 108 : over 50 ms from
-- 130 signs ; bail_commercial 1 and 2, certificat_affiliation_cnss 2 and 3, extrait_rne 4 and 14,
-- releve_bancaire 17 : over 50 ms from 500 to 1 500 blanks.
--
-- WHAT THIS MIGRATION SETS : the same motifs, rewritten so that each split is tried once.
--   * Before the value, the blank run is taken whole, then whole but for 1, 2 … blanks, in that
--     order, up to the value's minimal length ; then, at once, the last place where a value of
--     minimal length still leaves a blank before the run ends. These are exactly the splits the
--     old motif could still use (for a value that admits no blank but the space, the last place
--     where enough spaces follow).
--   * The value stops on a non-blank, unless it is at its minimal length : a longer value ending
--     on a blank was never the first one to fit, since one blank shorter it fitted too.
--   * After the value, a blank run is taken whole.
-- They read exactly what the old motifs read : same match, same groups, on 500 000 to 1 500 000
-- random texts per motif built from blanks, line breaks, colons, slashes, commas, guillemets,
-- Arabic and the motif's own labels (0 difference). The hostile texts of
-- `aucun-motif-ne-s-emballe.test.ts`, up to 3 000 signs, now take under 50 ms each.
--
-- Update of a delivered default, guarded by the exact previous text : a base where the motif was
-- changed is not touched. REPLAY (R11) : no clock.

begin;

with motifs (grille_code, ordre, avant, apres) as (
  values
   ('bail_commercial', 1,
    $m$(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])\s+(?<bailleur_identite>[^,«»]{2,80}?)\s*,[^«»]{0,80}?«\s*le Bailleur\s*»$m$,
    $m$(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s)))(?<bailleur_identite>[^,«»]{2}(?:[^,«»]{0,78}?(?<!\s))??)\s*,[^«»]{0,80}?«\s*le Bailleur\s*»$m$),
   ('bail_commercial', 2,
    $m$(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])\s+(?<preneur_identite>[^,«»]{2,80}?)\s*,[^«»]{0,80}?«\s*le (?:Preneur|Locataire)\s*»$m$,
    $m$(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s)))(?<preneur_identite>[^,«»]{2}(?:[^,«»]{0,78}?(?<!\s))??)\s*,[^«»]{0,80}?«\s*le (?:Preneur|Locataire)\s*»$m$),
   ('carte_identification_fiscale', 5,
    $m$(?:^|\n)[ \t]*(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti|Carte))(?<raison_sociale>[^\p{Script=Arabic}\n:/]{2,120}?)[ \t]*\n?[ \t]*Nom\s+et\s+pr[ée]nom\b$m$,
    $m$(?:^|\n)(?:[ \t]*(?![ \t])|[ \t]*(?=[ \t]{1}(?![ \t]))|[ \t]*(?=[ \t]{2}(?![ \t])))(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti|Carte))(?<raison_sociale>[^\p{Script=Arabic}\n:/]{2,120}?)[ \t]*(?![ \t])\n?[ \t]*(?![ \t])Nom\s+et\s+pr[ée]nom\b$m$),
   ('carte_identification_fiscale', 9,
    $m$(?:^|\n)[ \t]*(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti))(?<activite>[^\p{Script=Arabic}\n():]{3,120}?)[ \t]*(?:\([ \t]*\d{1,2}[ \t]*/[ \t]*\d{1,2}[ \t]*/[ \t]*\d{4}[ \t]*\)[ \t]*)?\n?[ \t]*Activit[ée]\s+principale?\b$m$,
    $m$(?:^|\n)(?:[ \t]*(?![ \t])|[ \t]*(?=[ \t]{1}(?![ \t]))|[ \t]*(?=[ \t]{2}(?![ \t]))|[ \t]*(?=[ \t]{3}(?![ \t])))(?![ \t]*(?:\d{3}[ \t]+\p{L}[ \t]|Nom\s+et|ou\s+raison|Adresse|Activit|A\s*compter|Description|Matricule|Code|N°|Soumis|Assujetti))(?<activite>[^\p{Script=Arabic}\n():]{3,120}?)[ \t]*(?![ \t])(?:\([ \t]*\d{1,2}[ \t]*/[ \t]*\d{1,2}[ \t]*/[ \t]*\d{4}[ \t]*\)[ \t]*(?![ \t]))?\n?[ \t]*(?![ \t])Activit[ée]\s+principale?\b$m$),
   ('carte_identification_fiscale', 102,
    $m$(?<![\p{L}'’])Activit[ée](?:\s+principale?)?(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<activite>[^\p{Script=Arabic}:]+?)(?:\s+(?=Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Forme juridique|Nom commercial|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])Activit[ée](?:\s+principale?)?(?:\s*/\s*[\p{Script=Arabic}\s]+?)?(?:\s*:)?(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|(?=(\s+(?=\s{1}\s)))\1)(?!/)(?<activite>[^\p{Script=Arabic}:](?:[^\p{Script=Arabic}:]*?(?<!\s))??)(?:\s+(?=Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Forme juridique|Nom commercial|[\p{Script=Arabic}])|\s*$)$m$),
   ('carte_identification_fiscale', 103,
    $m$(?<![\p{L}'’])Adresse(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<adresse>[^\p{Script=Arabic}:]+?)(?:\s+(?=R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Activit[ée]|Forme juridique|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])Adresse(?:\s*/\s*[\p{Script=Arabic}\s]+?)?(?:\s*:)?(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|(?=(\s+(?=\s{1}\s)))\1)(?!/)(?<adresse>[^\p{Script=Arabic}:](?:[^\p{Script=Arabic}:]*?(?<!\s))??)(?:\s+(?=R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Activit[ée]|Forme juridique|[\p{Script=Arabic}])|\s*$)$m$),
   ('carte_identification_fiscale', 108,
    $m$(?<![\p{L}'’])(?:Nom commercial|Enseigne)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<nom_commercial>[^\p{Script=Arabic}:]{2,120}?)(?:\s+(?=Raison sociale|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$,
    $m$(?<![\p{L}'’])(?:Nom commercial|Enseigne)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?(?:\s*:)?(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|(?=(\s+(?=\s{2}\s)))\1)(?!/)(?<nom_commercial>[^\p{Script=Arabic}:]{2}(?:[^\p{Script=Arabic}:]{0,118}?(?<!\s))??)(?:\s+(?=Raison sociale|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$),
   ('certificat_affiliation_cnss', 2,
    $m$(?<![\p{L}])Adresse\s*:\s*(?<employeur_adresse>[^:]{5,150}?)(?=\s+(?:N°|Num[ée]ro|Raison sociale|Matricule fiscal|Adresse|Activit[ée]|Date d['’]affiliation|Date d['’]effet|R[ée]gime|Bureau|Fait [àa]|Cachet)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$,
    $m$(?<![\p{L}])Adresse\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|\s*(?=\s{3}(?!\s))|\s*(?=\s{4}(?!\s))|\s*(?=\s{5}(?!\s))|(?=(\s*(?=\s{5}\s)))\1)(?<employeur_adresse>[^:]{5}(?:[^:]{0,145}?(?<!\s))??)(?=\s+(?:N°|Num[ée]ro|Raison sociale|Matricule fiscal|Adresse|Activit[ée]|Date d['’]affiliation|Date d['’]effet|R[ée]gime|Bureau|Fait [àa]|Cachet)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$),
   ('certificat_affiliation_cnss', 3,
    $m$(?<![\p{L}])Activit[ée]\s*:\s*(?<activite>[^:]{3,150}?)(?=\s+(?:N°|Num[ée]ro|Raison sociale|Matricule fiscal|Adresse|Activit[ée]|Date d['’]affiliation|Date d['’]effet|R[ée]gime|Bureau|Fait [àa]|Cachet)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$,
    $m$(?<![\p{L}])Activit[ée]\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|\s*(?=\s{3}(?!\s))|(?=(\s*(?=\s{3}\s)))\1)(?<activite>[^:]{3}(?:[^:]{0,147}?(?<!\s))??)(?=\s+(?:N°|Num[ée]ro|Raison sociale|Matricule fiscal|Adresse|Activit[ée]|Date d['’]affiliation|Date d['’]effet|R[ée]gime|Bureau|Fait [àa]|Cachet)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$),
   ('declaration_cnss_trimestrielle', 1,
    $m$(?<![\p{L}])Employeur\s*:?\s+(?<employeur_raison_sociale>[^:]{2,120}?)(?=\s+N°\s*(?:employeur|d['’]affiliation)(?![\p{L}]))$m$,
    $m$(?<![\p{L}])Employeur(?:\s*:)?(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s)))(?<employeur_raison_sociale>[^:]{2}(?:[^:]{0,118}?(?<!\s))??)(?=\s+N°\s*(?:employeur|d['’]affiliation)(?![\p{L}]))$m$),
   ('declaration_cnss_trimestrielle', 3,
    $m$(?<![\p{L}])Adresse\s*:?\s+(?<employeur_adresse>[^:]{5,150}?)(?=\s+(?:Code d['’]exploitation|N°|Matricule|R[ée]gime|Activit[ée]|T[ée]l)(?![\p{L}]))$m$,
    $m$(?<![\p{L}])Adresse(?:\s*:)?(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s))|\s+(?=\s{5}(?!\s))|\s+(?=\s{6}(?!\s)))(?<employeur_adresse>[^:]{5,150}?)(?=\s+(?:Code d['’]exploitation|N°|Matricule|R[ée]gime|Activit[ée]|T[ée]l)(?![\p{L}]))$m$),
   ('extrait_rne', 4,
    $m$D[ée]nomination(?: sociale)?\s*:\s*(?<denomination>[^:]{2,120}?)(?=\s+(?:R[ée]f[ée]rence|Identifiant unique|D[ée]nomination|Forme juridique|Capital|Si[èe]ge social|Adresse|Activit[ée] principale|Activit[ée] secondaire|Date d['’]immatriculation|D[ée]but d['’]activit[ée]|Date de d[ée]but|Statut|Situation|Dirigeants?|G[ée]rant|Co-g[ée]rant|Pr[ée]sident|Directeur|Qualit[ée]|Fonction|Date de naissance|Nationalit[ée]|D[ée]livr[ée]e? le|Matricule fiscal|Nom commercial|Enseigne|Dur[ée]e|Associ[ée]s|B[ée]n[ée]ficiaires|Commissaire|Ancien|Registre)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$,
    $m$D[ée]nomination(?: sociale)?\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|(?=(\s*(?=\s{2}\s)))\1)(?<denomination>[^:]{2}(?:[^:]{0,118}?(?<!\s))??)(?=\s+(?:R[ée]f[ée]rence|Identifiant unique|D[ée]nomination|Forme juridique|Capital|Si[èe]ge social|Adresse|Activit[ée] principale|Activit[ée] secondaire|Date d['’]immatriculation|D[ée]but d['’]activit[ée]|Date de d[ée]but|Statut|Situation|Dirigeants?|G[ée]rant|Co-g[ée]rant|Pr[ée]sident|Directeur|Qualit[ée]|Fonction|Date de naissance|Nationalit[ée]|D[ée]livr[ée]e? le|Matricule fiscal|Nom commercial|Enseigne|Dur[ée]e|Associ[ée]s|B[ée]n[ée]ficiaires|Commissaire|Ancien|Registre)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$),
   ('extrait_rne', 14,
    $m$(?<![\p{L}])Statut\s*:\s*(?<statut_entreprise>[\p{L} ]{3,40}?)(?=\s+(?:R[ée]f[ée]rence|Identifiant unique|D[ée]nomination|Forme juridique|Capital|Si[èe]ge social|Adresse|Activit[ée] principale|Activit[ée] secondaire|Date d['’]immatriculation|D[ée]but d['’]activit[ée]|Date de d[ée]but|Statut|Situation|Dirigeants?|G[ée]rant|Co-g[ée]rant|Pr[ée]sident|Directeur|Qualit[ée]|Fonction|Date de naissance|Nationalit[ée]|D[ée]livr[ée]e? le|Matricule fiscal|Nom commercial|Enseigne|Dur[ée]e|Associ[ée]s|B[ée]n[ée]ficiaires|Commissaire|Ancien|Registre)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$,
    $m$(?<![\p{L}])Statut\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|\s*(?=\s{3}(?!\s))|(?=(\s*(?= {3}\s)))\1)(?<statut_entreprise>[\p{L} ]{3}(?:[\p{L} ]{0,37}?(?<!\s))??)(?=\s+(?:R[ée]f[ée]rence|Identifiant unique|D[ée]nomination|Forme juridique|Capital|Si[èe]ge social|Adresse|Activit[ée] principale|Activit[ée] secondaire|Date d['’]immatriculation|D[ée]but d['’]activit[ée]|Date de d[ée]but|Statut|Situation|Dirigeants?|G[ée]rant|Co-g[ée]rant|Pr[ée]sident|Directeur|Qualit[ée]|Fonction|Date de naissance|Nationalit[ée]|D[ée]livr[ée]e? le|Matricule fiscal|Nom commercial|Enseigne|Dur[ée]e|Associ[ée]s|B[ée]n[ée]ficiaires|Commissaire|Ancien|Registre)(?![\p{L}])|\s*[\p{Script=Arabic}]|\s*$)$m$),
   ('pv_ago', 15,
    $m$(?:M\.|Mme|Mlle)\s+(?<secretaire>[\p{L}'’ -]+?)\s+est d[ée]sign[ée]e? secr[ée]taire$m$,
    $m$(?:M\.|Mme|Mlle)(?:\s+(?!\s)|\s+(?=\s(?!\s))|(?=(\s+(?= \s+(?!\s))))\1)(?<secretaire>[\p{L}'’ -](?:[\p{L}'’ -]*?(?<!\s))??)\s+est d[ée]sign[ée]e? secr[ée]taire$m$),
   ('recu_quittance', 3,
    $m$Objet\s*:\s*(?<objet_paiement>.+?)\s+Facture r[ée]gl[ée]e$m$,
    $m$Objet\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|\s*(?=\s{3}(?!\s)))(?<objet_paiement>.(?:.*?(?<!\s))??)\s+Facture r[ée]gl[ée]e$m$),
   ('releve_bancaire', 17,
    $m$Titulaire\s*:\s*(?<compte_titulaire_nom>[^:]{2,120}?)(?=\s+(?:P[ée]riode|Compte|RIB|IBAN|Devise|Agence|Adresse|Date)\b|\s*$)$m$,
    $m$Titulaire\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|(?=(\s*(?=\s{2}\s)))\1)(?<compte_titulaire_nom>[^:]{2}(?:[^:]{0,118}?(?<!\s))??)(?=\s+(?:P[ée]riode|Compte|RIB|IBAN|Devise|Agence|Adresse|Date)\b|\s*$)$m$)
)
update ref.grille_motifs g
   set motif = m.apres
  from motifs m
 where g.grille_code = m.grille_code
   and g.ordre = m.ordre
   and g.motif = m.avant;

commit;
