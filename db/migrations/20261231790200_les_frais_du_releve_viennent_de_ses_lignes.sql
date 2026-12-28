-- Les frais d'un relevé se lisent dans ses lignes.
--
-- Constat du 28 décembre 2026 : l'onglet « Frais » de la société disait « je n'ai pas lu » sur tous
-- les relevés. Ses cinq champs sont des rubriques imprimées à part (la commission de plus fort
-- découvert, le récapitulatif annuel), que la plupart des banques n'impriment pas, alors que les
-- commissions, leur TVA et les intérêts sont là, ligne par ligne.
--
--   1. Un rôle de la vue peut être la SOMME des lignes de certaines grandeurs, celles de
--      `ref.libelles_de_frais_bancaires` : le référentiel qui classe déjà les lignes pour la
--      comptabilité, un seul pour les deux écrans.
--   2. Quatre rôles : commissions, TVA, intérêts, et leur total.
--   3. Les cinq rubriques imprimées ne se montrent que lues.
--
-- REJEU (R11) : `if not exists`, `on conflict do nothing`.

begin;

alter table ref.grille_vue add column if not exists grandeurs text[]
  check (grandeurs is null or (section = 'resume' and cardinality(grandeurs) > 0));
comment on column ref.grille_vue.grandeurs is
  'Le rôle est la somme des sorties dont le libellé répond à une de ces grandeurs '
  '(ref.libelles_de_frais_bancaires.grandeur) ; nul : la valeur du champ. Sans aucune ligne, rien '
  'ne se montre.';

insert into ref.grille_vue (pack_version_id, grille_code, section, groupe, role, champ_code, ordre,
                            fondement, statut, valid_from, grandeurs)
select v.pack_version_id, v.grille_code, 'resume', v.groupe, r.role, d.champ_code, r.ordre,
       'La somme des lignes du relevé que le référentiel des frais reconnaît (28 décembre 2026).',
       'defaut_a_valider', v.valid_from, r.grandeurs
  from ref.grille_vue v
  join ref.grille_vue d on d.pack_version_id = v.pack_version_id and d.grille_code = v.grille_code
                       and d.section = 'rangee' and d.role = 'debit' and d.valid_to is null
 cross join (values ('lignes_commissions', 31, array['commission']),
                    ('lignes_tva',         32, array['tva']),
                    ('lignes_interets',    33, array['agios']),
                    ('lignes_total',       34, array['commission', 'tva', 'agios']))
       as r (role, ordre, grandeurs)
 where v.grille_code = 'releve_bancaire' and v.section = 'resume' and v.role = 'commissions'
   and v.valid_to is null
on conflict do nothing;

update ref.grille_vue
   set montre_si_lu = true
 where grille_code = 'releve_bancaire' and section = 'resume' and groupe = 'frais'
   and grandeurs is null and not montre_si_lu;

commit;
