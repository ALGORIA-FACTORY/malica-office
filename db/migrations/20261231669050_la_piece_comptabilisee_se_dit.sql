-- Une pièce est « comptabilisée » quand l'écriture qui la porte a été acceptée au dernier
-- import confirmé de son lot (13 décembre 2026, lot 6 de la refonte, attendu du lot 7).
--
-- La bibliothèque le montre, et le tampon d'une copie imprimée le dit : COMPTABILISÉE, ou
-- « Non comptabilisée ». La règle tient dans une vue, lue par l'API pour les deux écrans.

begin;

create view public.pieces_comptabilisees_v with (security_invoker = true) as
select distinct app.version_courante(e.piece_id) as piece_id, x.tenant_id as cabinet_id
  from public.ecritures_exportees_v x
  join socle.ecritures e on e.id = x.ecriture_id
 where x.accepte and e.piece_id is not null;

comment on view public.pieces_comptabilisees_v is
  'Les pièces (dans leur version courante) dont l''écriture a été acceptée au dernier import '
  'confirmé de son lot, par cabinet. Lue par la bibliothèque et le tampon d''impression.';

revoke all on public.pieces_comptabilisees_v from public, anon;
grant select on public.pieces_comptabilisees_v to authenticated;

insert into ref.mentions_d_impression (code) values
  ('tampon_comptabilisee'), ('tampon_non_comptabilisee');

insert into ref.labels (ns, key, locale, value) values
  ('mention_d_impression', 'tampon_comptabilisee', 'fr', 'COMPTABILISÉE'),
  ('mention_d_impression', 'tampon_comptabilisee', 'en', 'BOOKED'),
  ('mention_d_impression', 'tampon_comptabilisee', 'ar', 'مُرحَّلة محاسبيًا'),
  ('mention_d_impression', 'tampon_non_comptabilisee', 'fr', 'Non comptabilisée'),
  ('mention_d_impression', 'tampon_non_comptabilisee', 'en', 'Not booked'),
  ('mention_d_impression', 'tampon_non_comptabilisee', 'ar', 'غير مُرحَّلة محاسبيًا');

commit;
