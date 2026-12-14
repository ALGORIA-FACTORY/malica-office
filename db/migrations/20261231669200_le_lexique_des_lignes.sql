-- Le lexique des lignes d'articles se lit en base (Lot 2 du moteur, 14 décembre 2026).
--
-- Le moteur lisait en dur, dans `packages/sudoku/src/lignes.rs`, ce qu'il reconnaît d'écrit
-- sur une rangée d'articles : le motif d'un pourcentage (« 19% », « (10%) »), sa marque
-- « % », les parenthèses qui entourent une remise dans une désignation, et les mots d'une
-- seule lettre qu'une désignation porte légitimement. Ce sont des conventions de lecture
-- (R3, R4) : elles se changent par une ligne de référentiel, jamais dans le code. Le
-- moteur n'a plus aucune valeur de repli : sans lexique, la preuve `lignes` n'est pas
-- évaluée.
--
-- Décision égale : la graine reprend À L'IDENTIQUE les valeurs du code d'avant. Deux genres
-- sont ouverts et laissés VIDES : `operateur_produit` (« 2 x 3,500 ») et `prefixe_taux`
-- (« T19% »). Les remplir change des décisions : c'est le Lot 2b, mesuré en mode ombre.
--
-- Les formes d'équation de ligne se déclarent aussi : la clé `formes` de la preuve `lignes`
-- nomme celles que la grille joue, parmi celles que le moteur sait jouer (`produit` :
-- q × p = m ; `produit_remise` : q × p × (1 − r) = m ; `produit_ttc` : q × p ÷ (1 + t) = m).
-- Les trois, comme avant.
--
-- Le mode ombre de la découpe multiple (Lot 3) a son interrupteur, éteint : il est lu et
-- transmis au moteur, sans aucun effet tant que le Lot 3 n'existe pas.
--
-- Additif : une table, une vue, des lignes, une clé ajoutée ; rien d'existant n'est retiré.

begin;

create table if not exists ref.lexique_des_lignes (
  id               uuid primary key default gen_random_uuid(),
  pack_version_id  uuid not null references ref.jurisdiction_packs(id) on delete cascade,
  genre            text not null check (genre in (
                     'motif_pourcentage', 'marque_pourcentage', 'annotation_ouvrante',
                     'annotation_fermante', 'mot_d_une_lettre', 'operateur_produit',
                     'prefixe_taux')),
  forme            text not null check (length(forme) > 0),
  langue           text,
  fondement        text not null check (length(btrim(fondement)) > 0),
  statut           text not null check (statut in ('defaut_a_valider', 'arrete')),
  valid_from       date not null,
  valid_to         date check (valid_to is null or valid_to >= valid_from),
  unique (pack_version_id, genre, forme, valid_from)
);

comment on table ref.lexique_des_lignes is
  'Ce que le moteur reconnaît d''écrit sur une rangée d''articles (motif et marque de '
  'pourcentage, annotations de remise, mots d''une lettre, opérateurs de produit, préfixes '
  'de taux). Défaut livré par Malica (R10), à valider.';

-- Un seul motif de pourcentage par pack à une date.
create unique index if not exists lexique_des_lignes_un_motif
  on ref.lexique_des_lignes (pack_version_id, valid_from)
  where genre = 'motif_pourcentage';

alter table ref.lexique_des_lignes enable row level security;
alter table ref.lexique_des_lignes force row level security;
revoke all on table ref.lexique_des_lignes from public, anon;
grant select on table ref.lexique_des_lignes to authenticated;
drop policy if exists ref_lexique_des_lignes_sel on ref.lexique_des_lignes;
create policy ref_lexique_des_lignes_sel on ref.lexique_des_lignes
  for select to authenticated using (true);

create or replace view public.ref_lexique_des_lignes_v with (security_invoker = true) as
  select id, pack_version_id, genre, forme, langue, statut, valid_from, valid_to
    from ref.lexique_des_lignes;

revoke all on table public.ref_lexique_des_lignes_v from public, anon, service_role;
grant select on table public.ref_lexique_des_lignes_v to authenticated;

-- La graine : les valeurs du code d'avant, à l'identique.
insert into ref.lexique_des_lignes (pack_version_id, genre, forme, fondement, statut, valid_from)
select p.id, l.genre, l.forme,
       'Convention de lecture reprise du moteur (lignes.rs, avant le 14/12/2026), à l''identique.',
       'defaut_a_valider', date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('motif_pourcentage', $m$^\(?(?:(?<e>\d+)(?:[.,](?<d>\d+))?%|%(?<e2>\d+))\)?[.,;]?$$m$),
   ('marque_pourcentage', '%'),
   ('annotation_ouvrante', '('),
   ('annotation_fermante', ')'),
   ('mot_d_une_lettre', 'a'),
   ('mot_d_une_lettre', 'à'),
   ('mot_d_une_lettre', 'y'),
   ('mot_d_une_lettre', 'x'),
   ('mot_d_une_lettre', 'l'),
   ('mot_d_une_lettre', 'd')
 ) as l(genre, forme)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, genre, forme, valid_from) do nothing;

-- Les formes d'équation de la preuve `lignes` : les trois, comme avant.
update ref.grille_preuves
   set expression = expression || '{"formes": ["produit", "produit_remise", "produit_ttc"]}'::jsonb
 where expression->>'op' = 'lignes'
   and not expression ? 'formes';

-- L'interrupteur du mode ombre de la découpe multiple : éteint.
insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_decoupe_multiple', null, 0::numeric,
       'Convention de lecture — 1 : la découpe multiple (Lot 3) se joue en ombre, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
