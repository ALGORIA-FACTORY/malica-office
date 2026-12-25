-- The header of a bank statement reads line by line (24 December 2026).
--
-- WHAT WAS WRONG, on a real statement (kept local, never in the repository) :
--   * the holder phrase (`releve_bancaire` 17) let its value run past the end of the line : on a
--     footer « TITULAIRE : <name> », then « BANQUE AGENCE N° DE COMPTE CLÉ RIB » on the line
--     below, the holder read « <name> BANQUE », and the screen warned that the statement was not
--     in the company's name ;
--   * « DU 01/09/2026 au 30/09/2026 » : « Du » is a short label, which the engine anchors only
--     after the comma of a place ; the period start was never read ;
--   * « Devise : TND » and « N° de compte : 100 101 … » had no phrase : the currency was not read,
--     the account number only as its first group of digits (signalled, so not shown).
--
-- WHAT THIS MIGRATION SETS :
--   * motif 17 : the holder stays on its line (no line break in the value ; the value also stops
--     at the end of its line). Guarded by the exact previous text : a base where it was changed is
--     not touched ;
--   * motif 18 : « [Période] du <date> au <date> » gives the period start and end, both or none ;
--   * motif 19 : « Devise : XXX » gives the account currency, an ISO 4217 code of three letters ;
--   * motif 20 : « N° de compte : <digits and blanks> » on one line gives the account number ;
--   * the solver's line map (P12, rule `un_seul_sens`) names the cell `code` : the operation code
--     printed before the operation date, under no header (« 71 11/09/2026 CION/VIRT INTERNET »),
--     goes to `ligne_code_operation` ; it read as the label, and the label as its complement ;
--   * the printed title « Bank Statement » (a real statement in English, 24 December 2026)
--     designates the statement grid ; it was « type not recognised ».
-- The phrases complete what the engine did not read, and never replace a proven value
-- (`lireLaPieceTypee`). Defaults to validate. REPLAY (R11) : no clock.

begin;

update ref.grille_motifs
   set motif = $m$Titulaire\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|(?=(\s*(?=\s{2}\s)))\1)(?<compte_titulaire_nom>[^:\n]{2}(?:[^:\n]{0,118}?(?<!\s))??)(?=\s+(?:P[ée]riode|Compte|RIB|IBAN|Devise|Agence|Adresse|Date)\b|[^\S\n]*(?:\n|$))$m$
 where grille_code = 'releve_bancaire'
   and ordre = 17
   and motif = $m$Titulaire\s*:(?:\s*(?!\s)|\s*(?=\s{1}(?!\s))|\s*(?=\s{2}(?!\s))|(?=(\s*(?=\s{2}\s)))\1)(?<compte_titulaire_nom>[^:]{2}(?:[^:]{0,118}?(?<!\s))??)(?=\s+(?:P[ée]riode|Compte|RIB|IBAN|Devise|Agence|Adresse|Date)\b|\s*$)$m$;

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, 'releve_bancaire', m.ordre, m.motif, false, '{}'::jsonb, m.fondement,
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (
   values
    (18::smallint,
     $m$\bDu[^\S\n]*:?[^\S\n]*(?<periode_debut>\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?[^\S\n]+\p{L}+[^\S\n]+\d{4})[^\S\n]+(?:au|à)[^\S\n]*:?[^\S\n]*(?<periode_fin>\d{1,2}\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{4}|\d{1,2}(?:er)?[^\S\n]+\p{L}+[^\S\n]+\d{4})$m$,
     'La période d''un relevé imprimée « du … au … » : ses deux dates, sur une ligne (relevé réel du 24 décembre 2026).'),
    (19::smallint,
     $m$\bDevise[^\S\n]*:[^\S\n]*(?<compte_devise>[A-Z]{3})\b$m$,
     'La devise du compte imprimée « Devise : » suivie de son code ISO 4217 (relevé réel du 24 décembre 2026).'),
    (20::smallint,
     $m$\bN°[^\S\n]*de[^\S\n]+compte[^\S\n]*:[^\S\n]*(?<compte_numero>\d(?:[\d ]{0,28}\d)?)(?![\d])$m$,
     'Le numéro de compte imprimé « N° de compte : », ses groupes de chiffres sur une ligne (relevé réel du 24 décembre 2026).')
 ) as m (ordre, motif, fondement)
 where exists (select 1 from ref.grille_motifs g
                where g.pack_version_id = p.id and g.grille_code = 'releve_bancaire')
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

insert into ref.formes_des_valeurs (pack_version_id, domaine, code, forme, source, valid_from)
select p.id, 'grille_du_titre', 'releve_bancaire', 'Bank Statement',
       'pratique : titre imprimé en tête de la pièce (relevé réel en anglais, 24 décembre 2026)',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, domaine, code, forme, valid_from) do nothing;

update ref.grille_preuves p
   set expression = jsonb_set(p.expression, '{lignes,code}', '"ligne_code_operation"')
  from ref.grilles g
 where g.id = p.grille_id
   and g.code = 'releve_bancaire'
   and p.expression->>'regle' = 'un_seul_sens'
   and not (p.expression->'lignes' ? 'code')
   and exists (select 1 from ref.grille_champs c
                where c.grille_id = g.id and c.code = 'ligne_code_operation');

commit;
