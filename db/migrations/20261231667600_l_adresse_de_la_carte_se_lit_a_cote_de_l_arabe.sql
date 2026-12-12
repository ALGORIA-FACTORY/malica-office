-- The address of a DGI fiscal card is read when the Arabic label shares its line (pilot, 12 December
-- 2026).
--
-- WHAT BROKE. On the pilot, a real card read by PaddleOCR (Latin and Arabic models) gives the
-- first line of the address, then a line holding « Adresse », the Arabic label « العنوان » and
-- the end of the address (its town and postcode), in that order. Motifs 7 and 8
-- (20261231667200) only allowed the end of the address right after « Adresse », and the end of
-- the line right after the value : the address was never read (« je n'ai pas lu »). The fictive
-- card of the test had no Arabic label, so the gap did not show.
--
-- WHAT THIS MIGRATION SETS (motifs 7 and 8 of the card, still `defaut_a_valider`) : between
-- « Adresse » and the value, Arabic words are skipped ; the value stops before Arabic ; a line of
-- the address may end with an Arabic label. The skipped Arabic run is one optional group whose first
-- character is Arabic and whose rest is Arabic or blank : no nested quantifier, so a line that
-- does not match fails in linear time (40 glued Arabic letters : 95 s with a nested `(…+…*)*`,
-- under a millisecond with this form). Without Arabic on those lines, both motifs read exactly
-- as before (`la-carte-de-la-dgi-se-lit-telle-qu-elle-s-imprime.test.ts`).
--
-- Update of a delivered default, guarded by the exact previous text : a base where the motif was
-- changed is not touched. REPLAY (R11) : no clock.

begin;

with motifs (ordre, avant, apres) as (
  values
   (7,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse_debut>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*\n[ \t]*Adresse\b[ \t]*(?<adresse_fin>[^\p{Script=Arabic}\n:]{2,80}?)[ \t]*(?=\n|$)$m$,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse_debut>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*(?:\p{Script=Arabic}[^\n]*)?\n[ \t]*Adresse\b[ \t]*(?:\p{Script=Arabic}[\p{Script=Arabic} \t]*)?(?<adresse_fin>[^\p{Script=Arabic}\n:]{2,80}?)[ \t]*(?=\n|$|\p{Script=Arabic})$m$),
   (8,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*\n?[ \t]*Adresse\b[ \t]*(?=\n|$)$m$,
    $m$ou\s+raison\s+sociale[^\n]*\n[ \t]*(?<adresse>[^\p{Script=Arabic}\n:]{3,160}?)[ \t]*(?:\p{Script=Arabic}[^\n]*)?\n?[ \t]*Adresse\b[ \t]*(?:\p{Script=Arabic}[\p{Script=Arabic} \t]*)?(?=\n|$)$m$)
)
update ref.grille_motifs g
   set motif = m.apres
  from motifs m
 where g.grille_code = 'carte_identification_fiscale'
   and g.ordre = m.ordre
   and g.motif = m.avant;

commit;
