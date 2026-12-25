-- Deux passes d'ombre du moteur de lecture se retirent : la découpe multiple d'un jeton collé et
-- le lexique des lignes en ombre. Une passe d'ombre ne change aucune lecture, et ces deux-là sont
-- éteintes : les formes du lexique servent déjà en actif (20261231669400), et la découpe n'a jamais
-- été allumée en production. Le moteur ne porte plus leur code.

begin;

delete from ref.socle_params
 where code in ('lecture.ombre_decoupe_multiple', 'lecture.ombre_lexique_des_lignes');

-- Une forme en ombre n'a jamais servi à une lecture : sans la passe, elle n'aurait plus de lecteur,
-- et la garder sans son mode la rendrait active.
delete from ref.lexique_des_lignes where mode <> 'actif';

drop view public.ref_lexique_des_lignes_v;
alter table ref.lexique_des_lignes drop column mode;

create view public.ref_lexique_des_lignes_v with (security_invoker = true) as
  select id, pack_version_id, genre, forme, langue, statut, valid_from, valid_to
    from ref.lexique_des_lignes;
revoke all on table public.ref_lexique_des_lignes_v from public, anon, service_role;
grant select on table public.ref_lexique_des_lignes_v to authenticated;

commit;
