-- Les motifs de lecture d'une grille : ce que le moteur arithmétique ne lit pas, un texte l'écrit.
--
-- Le moteur Sudoku prouve des montants qui se ferment. Un procès-verbal, un en-tête de relevé ou
-- une quittance n'ont pas de montants à fermer : ils s'écrivent en phrases (« Sont présents 2
-- associés », « Période du 01/01/2026 au 31/01/2026 »). Chaque phrase est un MOTIF (expression
-- régulière, groupes NOMMÉS par code de champ) : le lecteur déterministe (`lecture-par-motifs.ts`)
-- l'applique au texte du plan de jetons, cite les jetons de chaque groupe (R2), et normalise la
-- valeur selon le TYPE du champ de la grille (date, montant, nombre…). Un groupe qui ne se
-- normalise pas est REFUSÉ, jamais deviné. Les motifs sont des paramètres métier (R3, R4) : le
-- cabinet en ajoute pour une autre mise en page sans déploiement.
--
-- Une parcelle répétée (une résolution, un mouvement) est un motif `repete` : un rang par
-- occurrence. `traductions` met les mots en valeurs (« PREMIÈRE » -> 1), par champ.
--
-- Défaut livré par Malica (R10), à valider : les formulations sont celles des pièces du jeu
-- mensuel 2026 (pièces FICTIVES) ; une autre rédaction n'est pas lue, elle reste vide.
-- Additif : une table, des lignes ; rien d'existant n'est modifié.

begin;

create table if not exists ref.grille_motifs (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  grille_code      text not null,
  ordre            smallint not null check (ordre > 0),
  motif            text not null check (length(btrim(motif)) > 0),
  repete           boolean not null default false,
  traductions      jsonb not null default '{}'::jsonb check (jsonb_typeof(traductions) = 'object'),
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, grille_code, ordre, valid_from)
);

comment on table ref.grille_motifs is
  'Motifs de lecture d''une grille (expression régulière, groupes nommés = codes de champs), '
  'appliqués au texte du plan de jetons. Défaut livré par Malica (R10), à valider.';

alter table ref.grille_motifs enable row level security;
alter table ref.grille_motifs force row level security;
revoke all on table ref.grille_motifs from public, anon;
grant select on table ref.grille_motifs to authenticated;
drop policy if exists ref_grille_motifs_sel on ref.grille_motifs;
create policy ref_grille_motifs_sel on ref.grille_motifs
  for select to authenticated using (true);

-- Un champ de plus : la date de clôture de l'exercice (le PV imprime « exercice clos le … »).
-- Le début de l'exercice n'est pas imprimé : il ne se déduit pas (un exercice n'est pas toujours
-- l'année civile), donc `exercice_concerne` reste vide.
insert into ref.concepts (pack_version_id, code, libelle, expert, porte_sur_une_partie, statut, valid_from)
select p.id, 'date_cloture_exercice', 'Date de clôture de l''exercice', k.expert, false, 'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
  join ref.concepts k on k.pack_version_id = p.id and k.code = 'date_assemblee'
 where p.jurisdiction = 'TN'
   and not exists (select 1 from ref.concepts c where c.pack_version_id = p.id and c.code = 'date_cloture_exercice');

insert into ref.grille_champs (grille_id, parcelle, code, libelle, type, obligatoire, condition,
                               reperes_fr, reperes_ar, format_code, groupe, fondement,
                               source_fondement, statut, concept_id, role, repetee)
select g.id, 'Identification de la société et de la séance', 'date_cloture_exercice',
       'Date de clôture de l''exercice', 'date', 'selon_cas', null,
       array['exercice clos le']::text[], '{}'::text[], null, null,
       'pratique (le PV d''approbation des comptes nomme l''exercice par sa clôture)', 'pratique',
       'defaut_a_valider', k.id, null, false
  from ref.grilles g
  join ref.concepts k on k.pack_version_id = g.pack_version_id and k.code = 'date_cloture_exercice'
 where g.code = 'pv_ago'
   and not exists (select 1 from ref.grille_champs x where x.grille_id = g.id and x.code = 'date_cloture_exercice');

insert into ref.grille_motifs
  (pack_version_id, grille_code, ordre, motif, repete, traductions, fondement, statut, valid_from)
select p.id, m.grille, m.ordre, m.motif, m.repete, m.traductions::jsonb,
       'Phrase imprimée des pièces du jeu mensuel 2026 (fictives) ; une autre rédaction n''est pas lue.',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   -- Procès-verbal d'assemblée générale ordinaire
   ('pv_ago', 1, $m$^(?<denomination>.+?)\s+Soci[ée]t[ée] (?:à responsabilit[ée] limit[ée]e|anonyme|par actions simplifi[ée]e)$m$, false, '{}'),
   ('pv_ago', 2, $m$PROC[ÈE]S[- ]VERBAL DE L['’](?<type_assemblee>ASSEMBL[ÉE]E G[ÉE]N[ÉE]RALE (?:ORDINAIRE|EXTRAORDINAIRE))$m$, false, '{}'),
   ('pv_ago', 3, $m$L['’]an\s+[\p{L}\s-]+?,\s*le\s+(?<date_assemblee>\d{1,2}(?:er)?\s+\p{L}+\s+\d{4})\s*,$m$, false, '{}'),
   ('pv_ago', 4, $m$au si[èe]ge social,\s*(?<lieu_assemblee>.+?),\s*sur convocation$m$, false, '{}'),
   ('pv_ago', 5, $m$sur convocation d[ue]\s+(?<auteur_convocation>g[ée]rant|conseil d['’]administration|pr[ée]sident)$m$, false, '{}'),
   ('pv_ago', 6, $m$adress[ée]e? [àa] chaque associ[ée]\s+par\s+(?<mode_convocation>lettre recommand[ée]e)$m$, false, '{}'),
   ('pv_ago', 7, $m$accus[ée] de r[ée]ception\s+le\s+(?<date_convocation>\d{1,2}/\d{1,2}/\d{4})$m$, false, '{}'),
   ('pv_ago', 8, $m$sur\s+(?<numero_convocation>(?:premi[èe]re|deuxi[èe]me|seconde) convocation)$m$, false, '{}'),
   ('pv_ago', 9, $m$Sont pr[ée]sents?\s+(?<nb_associes_presents>\d+)\s+associ[ée]s?$m$, false, '{}'),
   ('pv_ago', 10, $m$(?:est|sont) repr[ée]sent[ée]s?\s+(?<nb_associes_representes>\d+)\s+associ[ée]s?$m$, false, '{}'),
   ('pv_ago', 11, $m$d[ée]tiennent ensemble\s+(?<titres_presents_representes>\d[\d ]*?)\s+(?:parts sociales|actions)\s+sur les\s+(?<total_titres_droit_vote>\d[\d ]*?)\s+(?:parts|actions)$m$, false, '{}'),
   ('pv_ago', 12, $m$soit\s+(?<quorum_taux>\d+(?:,\d+)?)\s*%\s+du capital$m$, false, '{}'),
   ('pv_ago', 13, $m$(?<constat_validite>peut valablement d[ée]lib[ée]rer)$m$, false, '{}'),
   ('pv_ago', 14, $m$pr[ée]sid[ée]e par\s+(?:M\.|Mme|Mlle)\s+(?<president_seance>[\p{L}'’ -]+?),$m$, false, '{}'),
   ('pv_ago', 15, $m$(?:M\.|Mme|Mlle)\s+(?<secretaire>[\p{L}'’ -]+?)\s+est d[ée]sign[ée]e? secr[ée]taire$m$, false, '{}'),
   ('pv_ago', 16, $m$exercice clos le\s+(?<date_cloture_exercice>\d{1,2}(?:er)?\s+\p{L}+\s+\d{4})$m$, false, '{}'),
   ('pv_ago', 17, $m$un total du bilan de\s+(?<total_bilan>\d[\d ]*,\d+)\s*DT$m$, false, '{}'),
   ('pv_ago', 18, $m$des capitaux propres de\s+(?<capitaux_propres>\d[\d ]*,\d+)\s*DT$m$, false, '{}'),
   ('pv_ago', 19, $m$un b[ée]n[ée]fice net de\s+(?<resultat_exercice>\d[\d ]*,\d+)\s*DT$m$, false, '{}'),
   ('pv_ago', 20, $m$Report [àa] nouveau ant[ée]rieur\s+(?<report_a_nouveau_anterieur>\d[\d ]*,\d+)$m$, false, '{}'),
   ('pv_ago', 21, $m$R[ée]sultat [àa] affecter\s+(?<resultat_a_affecter>\d[\d ]*,\d+)$m$, false, '{}'),
   ('pv_ago', 22, $m$R[ée]serve l[ée]gale(?: \([^)]*\))?\s+(?<dotation_reserve_legale>\d[\d ]*,\d+)$m$, false, '{}'),
   ('pv_ago', 23, $m$Dividendes,\s*soit\s+(?<dividende_par_titre>\d[\d ]*,\d+)\s*DT par (?:part|action)\s+(?<dividendes_total>\d[\d ]*,\d+)$m$, false, '{}'),
   ('pv_ago', 24, $m$Report [àa] nouveau\s+(?<report_a_nouveau_nouveau>\d[\d ]*,\d+)$m$, false, '{}'),
   ('pv_ago', 25, $m$(?:M\.|Mme|Mlle)\s+(?<nomination_personne>[\p{L}'’ -]+?),\s*(?<nomination_fonction>g[ée]rant|administrateur|commissaire aux comptes),\s*(?<nomination_type>renouvellement|nomination|r[ée]vocation)\s+de mandat$m$, false, '{}'),
   ('pv_ago', 26, $m$(?<acceptation_fonction>d[ée]clare accepter)$m$, false, '{}'),
   ('pv_ago', 27, $m$(?<comptes_approuves>approuve les [ée]tats financiers)$m$, false, '{}'),
   ('pv_ago', 28, $m$(?<quitus>L['’]assembl[ée]e g[ée]n[ée]rale donne au g[ée]rant quitus entier et sans r[ée]serve[^.]*\.)$m$, false, '{}'),
   ('pv_ago', 29, $m$(?<pouvoirs_formalites>Tous pouvoirs sont donn[ée]s au porteur[^.]*\.)$m$, false, '{}'),
   -- Les résolutions : un rang par résolution (numéro, objet, résultat, voix).
   ('pv_ago', 30, $m$(?<resolution_numero>PREMI[ÈE]RE|DEUXI[ÈE]ME|TROISI[ÈE]ME|QUATRI[ÈE]ME|CINQUI[ÈE]ME|SIXI[ÈE]ME|SEPTI[ÈE]ME|HUITI[ÈE]ME|NEUVI[ÈE]ME|DIXI[ÈE]ME)\s+R[ÉE]SOLUTION\s*[—–-]\s*(?<resolution_objet>.+?)\s+(?:L['’]assembl[ée]e|Il |Ils )(?:.*?)Mise aux voix, cette r[ée]solution est\s+(?<resultat>adopt[ée]e|rejet[ée]e)(?: [àa] l['’]unanimit[ée])?\s*:\s*pour\s+(?<votes_pour>\d[\d ]*?)\s+(?:parts|actions|voix)?,?\s*contre\s+(?<votes_contre>\d[\d ]*?)\s*(?:parts|actions|voix)?,?\s*abstentions?\s+(?<abstentions>\d+)$m$, true,
    '{"resolution_numero":{"premiere":"1","premiere ":"1","deuxieme":"2","troisieme":"3","quatrieme":"4","cinquieme":"5","sixieme":"6","septieme":"7","huitieme":"8","neuvieme":"9","dixieme":"10"},"resultat":{"adoptee":"adoptée","rejetee":"rejetée"}}'),
   -- Relevé de compte : l'en-tête et les soldes
   ('releve_bancaire', 1, $m$RELEV[ÉE] DE COMPTE N°\s*(?<releve_numero>\S+)$m$, false, '{}'),
   ('releve_bancaire', 2, $m$P[ée]riode du\s*(?<periode_debut>\d{1,2}/\d{1,2}/\d{4})\s*au\s*(?<periode_fin>\d{1,2}/\d{1,2}/\d{4})$m$, false, '{}'),
   ('releve_bancaire', 3, $m$Compte\s*:\s*(?<compte_numero>\d+)$m$, false, '{}'),
   ('releve_bancaire', 4, $m$Devise\s*:\s*(?<compte_devise>[A-Z]{3})$m$, false, '{}'),
   ('releve_bancaire', 5, $m$SOLDE AU\s*(?<solde_initial_date>\d{1,2}/\d{1,2}/\d{4})\s*\((?<solde_initial_sens>[CD])\)$m$, false, '{}'),
   ('releve_bancaire', 6, $m$Total des cr[ée]dits\s+\d[\d .]*,\d+\s+Solde au\s*(?<solde_final_date>\d{1,2}/\d{1,2}/\d{4})\s*\((?<solde_final_sens>[CD])\)$m$, false, '{}'),
   ('releve_bancaire', 7, $m$Nombre d['’]op[ée]rations\s*:\s*(?<nombre_operations>\d+)$m$, false, '{}'),
   -- Quittance
   ('recu_quittance', 1, $m$(?<intitule>QUITTANCE)\s+N°$m$, false, '{}'),
   ('recu_quittance', 2, $m$QUITTANCE\s+N°\s*(?<numero_recu>[A-Z0-9][A-Z0-9/_-]*)$m$, false, '{}'),
   ('recu_quittance', 3, $m$Objet\s*:\s*(?<objet_paiement>.+?)\s+Facture r[ée]gl[ée]e$m$, false, '{}')
 ) as m(grille, ordre, motif, repete, traductions)
 where p.jurisdiction = 'TN'
on conflict (pack_version_id, grille_code, ordre, valid_from) do nothing;

commit;
