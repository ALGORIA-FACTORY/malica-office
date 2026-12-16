-- The commercial lease reads its tenant and its premises address without overreaching (16 December 2026).
--
-- WHAT WAS WRONG. On case 156 of `outils/jeu-algoria` (a FICTITIOUS lease), the offline bench
-- read two fields wrong, both from `ref.grille_motifs` of `bail_commercial`:
--   * motif 4, `adresse_local`: the address ran to the next full stop, so it swallowed
--     « , à usage de bureaux » (« sis au 14, rue …, Tunis, à usage de bureaux. »);
--   * motif 2, `preneur_identite`: the motif anchors on « M. », and on « ALGORIA FACTORY SARL,
--     représentée par son gérant M. Nadhem Ourvani, … ci-après « le Preneur » » it read the
--     manager's name as the tenant.
--
-- WHAT THIS MIGRATION SETS.
--   * Motif 4 also stops on a comma followed by « à usage »: the use of the premises is not part
--     of their address (motif 3 reads it, as `destination`).
--   * Motif 2 no longer starts on a person introduced by « représenté(e) par [son|sa]
--     [gérant|président|directeur général|mandataire] »: the representative is not the tenant.
--     Such a lease now leaves `preneur_identite` silent (never a wrong value) until a motif reads
--     the company at the head of the clause.
-- The rest of each motif is unchanged, so the blank-run guards of 20261231667720 still hold.
--
-- Update of a delivered default, guarded by the exact previous text: a base where the motif was
-- changed is not touched. Status stays `defaut_a_valider`. REPLAY (R11): no clock.

begin;

with motifs (grille_code, ordre, avant, apres) as (
  values
   ('bail_commercial', 2,
    $m$(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s)))(?<preneur_identite>[^,«»]{2}(?:[^,«»]{0,78}?(?<!\s))??)\s*,[^«»]{0,80}?«\s*le (?:Preneur|Locataire)\s*»$m$,
    $m$(?<!repr[ée]sent[ée]e?\s+par\s+(?:(?:son|sa)\s+)?(?:(?:co-?)?g[ée]rante?\s+|pr[ée]sidente?\s+|directeur\s+g[ée]n[ée]ral\s+|directrice\s+g[ée]n[ée]rale\s+|mandataire\s+)?)(?:M\.|Mme|Mlle|Monsieur|Madame|la soci[ée]t[ée])(?:\s+(?!\s)|\s+(?=\s{1}(?!\s))|\s+(?=\s{2}(?!\s))|\s+(?=\s{3}(?!\s))|\s+(?=\s{4}(?!\s)))(?<preneur_identite>[^,«»]{2}(?:[^,«»]{0,78}?(?<!\s))??)\s*,[^«»]{0,80}?«\s*le (?:Preneur|Locataire)\s*»$m$),
   ('bail_commercial', 4,
    $m$(?<![\p{L}])(?:sis|situ[ée]) (?:au|à|aux)\s+(?<adresse_local>[^.;]{5,150}?)\s*[.;]$m$,
    $m$(?<![\p{L}])(?:sis|situ[ée]) (?:au|à|aux)\s+(?<adresse_local>[^.;]{5,150}?)\s*(?:[.;]|,(?=\s*[àa]\s+usage(?![\p{L}])))$m$)
)
update ref.grille_motifs g
   set motif = m.apres
  from motifs m
 where g.grille_code = m.grille_code
   and g.ordre = m.ordre
   and g.motif = m.avant;

commit;
