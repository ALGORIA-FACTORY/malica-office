-- L'origine d'un abonnement se dit une seule fois (AFF-34, recette du 27 novembre 2026).
--
-- La tour montrait « CABINET MAP · Basic » pour une société inscrite seule, quand la fiche du cabinet
-- disait « elle s'est inscrite seule : son abonnement est le sien » (20261231250000). Deux écrans, deux
-- lectures : la tour lisait le mandat, la fiche l'invitation et l'accès pris en charge.
--
-- Une seule source, ici, qui reprend ce que la fiche lit déjà (`facturation.comptabilite_a_invite`,
-- `facturation.acces`) :
--
--   direct          aucune comptabilité sous mandat ni accès de cabinet ;
--   inscrite_seule  une comptabilité tient les livres mais n'a pas invité la société, et ne prend rien
--                   en charge : l'abonnement est celui de la société ;
--   invitee         la comptabilité a invité la société ; aucun abonnement attribué pour l'instant ;
--   attribue        un abonnement pris en charge par la comptabilité (accès du canal cabinet, non terminé).
--
-- Elle ne ment à personne : pour qui n'est pas opérateur, elle rend `null` (elle ne lève pas — la lecture
-- des sociétés tient devant tout rôle, la base filtre déjà les lignes). Aucune donnée écrite (R11).
-- Gardé par apps/api/src/facturation/la-tour-et-la-fiche-disent-la-meme-origine-d-abonnement.test.ts.

begin;

create function plateforme.origine_d_abonnement(p_pme uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
           when not app.is_platform() then null
           when exists (select 1 from facturation.acces a
                         where a.tenant_id = p_pme and a.canal = 'cabinet' and a.statut <> 'termine')
             then 'attribue'
           when c.cabinet is null then 'direct'
           when facturation.comptabilite_a_invite(c.cabinet, p_pme) then 'invitee'
           else 'inscrite_seule'
         end
    from (select (select m.cabinet_org_id from identity.engagements m
                   where m.pme_org_id = p_pme and m.status = 'actif'
                   order by m.cabinet_org_id limit 1) as cabinet) c
$$;

comment on function plateforme.origine_d_abonnement(uuid) is
  'Qui est à l''origine de l''abonnement d''une société : direct, inscrite_seule, invitee ou attribue. '
  'La même lecture que la fiche du cabinet. Vide pour qui n''est pas opérateur.';
revoke all on function plateforme.origine_d_abonnement(uuid) from public, anon;
grant execute on function plateforme.origine_d_abonnement(uuid) to authenticated;

commit;
