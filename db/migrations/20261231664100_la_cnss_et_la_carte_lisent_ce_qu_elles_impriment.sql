-- La déclaration CNSS trimestrielle et la carte d'identification fiscale lisent ce qu'elles
-- impriment (écrans par type de document, 9 décembre 2026).
--
-- CE QUI MANQUAIT. Lue par sa couche de texte, la CNSS (cas 144 du jeu d'ALGORIA, et le fichier
-- pilote `144.pdf`, la même pièce) ne rendait que le n° employeur et le matricule fiscal : la
-- grille `declaration_cnss_trimestrielle` n'avait aucun motif de lecture. La masse salariale
-- (47 037,000), le nombre de salariés (5), le régime, la date de dépôt (12/10/2026) sont pourtant
-- imprimés, chacun derrière son libellé. La carte (cas 150) imprime sa forme juridique (« SARL ») et
-- son nom commercial, que l'écran disait « je n'ai pas lu ».
--
-- CE QUE POSE CETTE MIGRATION (motifs `defaut_a_valider`, `lecture-par-motifs.ts`) :
--   - CNSS : un motif par libellé imprimé, la valeur à FORMAT strict (un montant à virgule, un
--     nombre entier, une date, un taux suivi de « % »), ou bornée par le libellé suivant (la raison
--     sociale, l'adresse) ; les rangées des salariés (n° d'ordre, matricule CNSS « 8 chiffres -
--     2 chiffres », nom, trois mois, trimestre), dont la somme par rangée se vérifie par les
--     preuves de la grille. Le régime ne se lit que sous une forme qui a son code
--     (« Salariés non agricoles » -> RSNA, le régime des paramètres CNSS du pack) : un autre
--     libellé reste vide, jamais recopié. La nature de la déclaration n'est pas imprimée sur le
--     cas 144 : elle reste vide. Le trimestre et l'année (champs « période ») ne se lisent pas par
--     un motif : ils restent au moteur.
--   - Carte : la forme juridique et le nom commercial, sur le modèle des motifs 1 à 3 de la carte
--     (`20261231661700`) : le libellé bilingue, puis une valeur qui ne commence pas par la barre
--     du libellé et s'arrête au libellé suivant ou à l'arabe.
-- Une valeur lue derrière sa phrase est « conforme », jamais « prouvée », et une phrase qui
-- contredit le moteur rend le champ signalé (`lecture-typee.ts`).
--
-- Mises en page de référence : les pièces FICTIVES du jeu d'ALGORIA (cas 144, 150). INCERTAIN — la
-- mise en page d'une déclaration CNSS réelle n'a pas été relue : une autre rédaction n'est pas lue,
-- elle reste vide. REJEU (R11) : aucune horloge.

begin;

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, m.grille, m.ordre,
       replace(replace(m.motif, '{montant}', '\d{1,3}(?: \d{3})*,\d+'),
               '{date}', '\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}'),
       m.repete, m.traductions::jsonb, m.fondement, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- ------------------------------------------------- la déclaration CNSS trimestrielle
   ('declaration_cnss_trimestrielle', 1::smallint,
    $m$(?<![\p{L}])Employeur\s*:?\s+(?<employeur_raison_sociale>[^:]{2,120}?)(?=\s+N°\s*(?:employeur|d['’]affiliation)(?![\p{L}]))$m$,
    false, '{}',
    'Libellé de la déclaration : « Employeur … N° employeur ».'),
   ('declaration_cnss_trimestrielle', 2::smallint,
    $m$(?<![\p{L}])R[ée]gime\s*:?\s+(?<regime>Salari[ée]s non agricoles)(?![\p{L}])$m$,
    false, '{"regime": {"salaries non agricoles": "RSNA"}}',
    'Libellé de la déclaration : « Régime Salariés non agricoles » ; le code RSNA est celui des paramètres CNSS du pack.'),
   ('declaration_cnss_trimestrielle', 3::smallint,
    $m$(?<![\p{L}])Adresse\s*:?\s+(?<employeur_adresse>[^:]{5,150}?)(?=\s+(?:Code d['’]exploitation|N°|Matricule|R[ée]gime|Activit[ée]|T[ée]l)(?![\p{L}]))$m$,
    false, '{}',
    'Libellé de la déclaration : « Adresse … Code d''exploitation ».'),
   ('declaration_cnss_trimestrielle', 4::smallint,
    $m$(?<![\p{L}])Code d['’]exploitation\s*:?\s*(?<code_exploitation>\d{1,4})(?![\d,./-])$m$,
    false, '{}',
    'Libellé de la déclaration : « Code d''exploitation 01 ».'),
   ('declaration_cnss_trimestrielle', 5::smallint,
    $m$(?<![\p{L}])Nombre de salari[ée]s\s*:?\s*(?<nombre_salaries>\d{1,5})(?![\d,.]|\s\d)$m$,
    false, '{}',
    'Libellé de la déclaration : « Nombre de salariés 5 ».'),
   ('declaration_cnss_trimestrielle', 6::smallint,
    $m$(?<![\p{L}])Masse salariale(?: d[ée]clar[ée]e)?\s*:?\s*(?<masse_salariale_declaree>{montant})(?![\d,])$m$,
    false, '{}',
    'Libellé de la déclaration : « Masse salariale déclarée 47 037,000 ».'),
   ('declaration_cnss_trimestrielle', 7::smallint,
    $m$(?<![\p{L}])Taux global\s*:?\s*(?<taux_global>\d{1,2}(?:,\d{1,3})?)\s*%$m$,
    false, '{}',
    'Libellé de la déclaration : « Taux global 25,75 % ».'),
   ('declaration_cnss_trimestrielle', 8::smallint,
    $m$(?<![\p{L}])Cotisations dues(?:\s*\([^)]{0,20}\))?\s*:?\s*(?<montant_cotisations>{montant})(?![\d,])$m$,
    false, '{}',
    'Libellé de la déclaration : « Cotisations dues (B × C) 12 112,028 ».'),
   ('declaration_cnss_trimestrielle', 9::smallint,
    $m$(?<![\p{L}])(?:Total|Net) [àa] payer\s*:?\s*(?<montant_total_a_payer>{montant})(?![\d,])$m$,
    false, '{}',
    'Libellé de la déclaration : « Total à payer 12 112,028 ».'),
   ('declaration_cnss_trimestrielle', 10::smallint,
    $m$(?<![\p{L}])(?:D[ée]pos[ée]e? le|Date de d[ée]p[ôo]t)\s*:?\s*(?<date_depot>{date})$m$,
    false, '{}',
    'Libellé de la déclaration : « Déposée le 12/10/2026 ».'),
   ('declaration_cnss_trimestrielle', 11::smallint,
    $m$(?<![\d\p{L}])(?<ligne_ordre>\d{1,3})\s+(?<ligne_matricule_cnss>\d{8}-\d{2})\s+(?<ligne_nom_prenom>\p{Lu}[\p{L}'’ -]{1,60}?)\s+(?<ligne_salaire_mois1>{montant})\s+(?<ligne_salaire_mois2>{montant})\s+(?<ligne_salaire_mois3>{montant})\s+(?<ligne_salaire_trimestre>{montant})(?![\d,])$m$,
    true, '{}',
    'Rangée de la déclaration : « 1 99000003-11 Mehdi Varnasse 4 200,000 4 200,000 4 200,000 12 600,000 ».'),
   -- ------------------------------------------------- la carte d'identification fiscale
   ('carte_identification_fiscale', 8::smallint,
    $m$(?<![\p{L}'’])(?:Nom commercial|Enseigne)(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<nom_commercial>[^\p{Script=Arabic}:]{2,120}?)(?:\s+(?=Raison sociale|Forme juridique|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$,
    false, '{}',
    'Libellé de la carte fictive 150 : « Nom commercial / الاسم التجاري ALGORIA FACTORY ».'),
   ('carte_identification_fiscale', 9::smallint,
    $m$(?<![\p{L}'’])Forme juridique(?:\s*/\s*[\p{Script=Arabic}\s]+?)?\s*:?\s+(?!/)(?<forme_juridique>[^\p{Script=Arabic}:]{2,60}?)(?:\s+(?=Raison sociale|Nom commercial|Enseigne|Activit[ée]|Adresse|R[ée]gime|D[ée]but d|D[ée]livr[ée]e|Matricule|[\p{Script=Arabic}])|\s*$)$m$,
    false, '{}',
    'Libellé de la carte fictive 150 : « Forme juridique / الشكل القانوني SARL ».')
 ) as m(grille, ordre, motif, repete, traductions, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

do $$
begin
  if (select count(*) from ref.grille_motifs
       where grille_code = 'declaration_cnss_trimestrielle') < 11 then
    raise exception 'CNSS trimestrielle : les motifs de lecture ne sont pas posés';
  end if;
  if exists (select 1 from ref.grille_motifs
              where grille_code in ('declaration_cnss_trimestrielle', 'carte_identification_fiscale')
                and (position('{montant}' in motif) > 0 or position('{date}' in motif) > 0)) then
    raise exception 'motifs de lecture : un gabarit n''a pas été remplacé';
  end if;
end;
$$;

commit;
