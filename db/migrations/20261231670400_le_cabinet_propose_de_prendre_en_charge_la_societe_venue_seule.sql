-- La comptabilité peut proposer de prendre en charge l'abonnement d'une société venue seule
-- (décision du dirigeant, 13 décembre 2026, confirmée le 15).
--
-- La règle du 23 novembre (20261231250000) refusait toute attribution à la comptabilité d'une
-- société inscrite seule : « son abonnement est le sien ». Le dirigeant l'assouplit : la comptabilité
-- qui détient le mandat accepté peut PROPOSER de payer ; la société accepte ou refuse
-- (`acces_repondre`, inchangé) ; rien ne se paie sans son accord, et ce qu'elle a réglé d'avance court
-- jusqu'à son terme (même circuit que la comptabilité qui l'a invitée et que le repreneur).
--
-- Une seule définition change : `facturation.refus_d_attribution`, lue par les portes qui attribuent
-- ou font monter (`acces_proposer`, `acces_changer_offre`), par la page Clients et par la tour.
-- L'origine reste descriptive (`inscrite_seule` : la société est venue seule) ; elle ne refuse plus.
-- Les autres gardes restent : mandat accepté et en vigueur, relevé impayé, une seule comptabilité par
-- licence, grille, CGV.
--
-- REJEU (R11) : aucune donnée écrite ; fonction reprise de son corps EN VIGUEUR (20261231600400),
-- seule la branche `inscrite_seule` change.
-- _Gardé par_ apps/api/src/facturation/la-comptabilite-qui-n-a-pas-invite-n-attribue-rien.test.ts.

begin;

CREATE OR REPLACE FUNCTION facturation.refus_d_attribution(p_cabinet uuid, p_pme uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- La comptabilité qui a amené la société, l'a reprise ou tient le mandat de la société venue
  -- seule : rien n'est refusé ici, chaque porte vérifie son mandat et la société accepte.
  select case
           when facturation.comptabilite_a_invite(p_cabinet, p_pme) then null
           else case facturation.origine_pour_la_comptabilite(p_cabinet, p_pme)
                  when 'reprise' then null
                  when 'inscrite_seule' then null
                  when 'sans_mandat_accepte' then 'refus.abonnement.sans_mandat_accepte'
                  else 'refus.mandat.hors_cabinet'
                end
         end
$function$;
comment on function facturation.refus_d_attribution(uuid, uuid) is
  'Le refus (clé refus.*) qui empêche la comptabilité d''attribuer un abonnement à la société ou de le '
  'faire monter, ou null si elle le peut : elle l''a invitée, l''a reprise, ou tient le mandat accepté '
  'd''une société venue seule (décisions des 23 novembre, 3 et 13 décembre 2026). La société accepte '
  'toujours la proposition. Ne dit rien du mandat : chaque porte le vérifie.';

commit;
