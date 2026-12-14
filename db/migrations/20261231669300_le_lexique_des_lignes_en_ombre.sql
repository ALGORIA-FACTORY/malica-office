-- Les opérateurs de produit et les préfixes de taux, joués en ombre (Lot 2b du moteur,
-- 14 décembre 2026).
--
-- Un reçu imprime « 2 x 3,500 T19% » : « x » (ou « × », « * », « @ ») sépare la quantité du
-- prix, et « T » (ou « TVA ») précède le taux de la ligne. Le moteur lit aujourd'hui le « x »
-- comme une désignation et ne lit aucun taux préfixé. Remplir ces deux genres du lexique
-- changerait des décisions : ils entrent donc en mode OMBRE. Une ligne `mode = 'ombre'`
-- n'entre jamais dans le lexique actif ; elle ne sert qu'à la passe d'ombre, que
-- l'interrupteur `lecture.ombre_lexique_des_lignes` (0 ici) allume. La passe d'ombre rend
-- sa propre sortie à côté de la sortie active, qu'elle ne touche pas. Passer une ligne en
-- `actif` est une décision, prise sur la mesure de l'ombre.
--
-- Additif : une colonne à défaut `actif` (les lignes du Lot 2 restent actives), une vue
-- élargie d'une colonne, six lignes en ombre, un paramètre éteint.

begin;

alter table ref.lexique_des_lignes
  add column if not exists mode text not null default 'actif'
    check (mode in ('actif', 'ombre'));

comment on column ref.lexique_des_lignes.mode is
  'actif : le moteur l''applique ; ombre : seule la passe d''ombre l''applique '
  '(lecture.ombre_lexique_des_lignes), sans changer la décision.';

create or replace view public.ref_lexique_des_lignes_v with (security_invoker = true) as
  select id, pack_version_id, genre, forme, langue, statut, valid_from, valid_to, mode
    from ref.lexique_des_lignes;

revoke all on table public.ref_lexique_des_lignes_v from public, anon, service_role;
grant select on table public.ref_lexique_des_lignes_v to authenticated;

insert into ref.lexique_des_lignes
  (pack_version_id, genre, forme, fondement, statut, valid_from, mode)
select p.id, l.genre, l.forme, l.fondement, 'defaut_a_valider', date '2026-01-01', 'ombre'
  from ref.jurisdiction_packs p
 cross join (values
   ('operateur_produit', 'x', 'Reçus : « 2 x 3,500 », le signe entre la quantité et le prix.'),
   ('operateur_produit', '×', 'Reçus : « 2 × 3,500 », le signe entre la quantité et le prix.'),
   ('operateur_produit', '*', 'Reçus : « 2 * 3,500 », le signe entre la quantité et le prix.'),
   ('operateur_produit', '@', 'Reçus : « 2 @ 3,500 », le signe entre la quantité et le prix.'),
   ('prefixe_taux', 'T', 'Reçus : « T19% », le taux de TVA de la ligne.'),
   ('prefixe_taux', 'TVA', 'Reçus : « TVA19% », le taux de TVA de la ligne.')
 ) as l(genre, forme, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, genre, forme, valid_from) do nothing;

-- L'interrupteur de la passe d'ombre du lexique : éteint.
insert into ref.socle_params (pack_version_id, code, value_text, value_num, legal_reference, valid_from)
select p.id, 'lecture.ombre_lexique_des_lignes', null, 0::numeric,
       'Convention de lecture — 1 : les formes du lexique en mode ombre se jouent dans une passe à part, sans changer la décision ; 0 : rien',
       date '2026-01-01'
  from ref.jurisdiction_packs p
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

commit;
