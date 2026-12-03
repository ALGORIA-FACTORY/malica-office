-- Aucune offre ne s'ouvre ni ne se quitte sans passer par la porte qui fait payer (CEO, 28 novembre
-- 2026 : « le titulaire paie au début ; impossible de trop percevoir, de moins percevoir »).
--
-- Cause. `public.forfait_changer` était exécutable par tout client connecté. Mesuré à la recette
-- (lot C, point 1) :
--   - descente par cette porte : effet immédiat alors que la période de l'offre quittée est
--     payée ; le client paie l'offre haute sur des jours servis à l'offre basse (+24,167 HT au
--     premier jour d'une échéance de 30 jours, Team → Basic ; +24,194 sur 31 jours) ;
--   - montée par cette porte : l'offre s'ouvre sans paiement préalable (Solo → Premium) ; le
--     complément (38,667 HT) n'est demandé qu'au passage du robot du lendemain, et le jour même
--     n'est facturé à personne.
-- Aucun écran ni route de l'API ne l'appelle : `apps/api/src/depots/facturation.ts`
-- (`changerForfait`) passe par `public.forfait_demander`, qui programme la descente à la fin de la
-- période payée et ne fait ouvrir une montée qu'au paiement. Les seuls appelants sont internes
-- (`forfait_demander`, `facturation.descentes_dues_appliquer`, `facturation.montee_demandee_ouvrir`
-- et le paiement qui ouvre la montée) et les épreuves.
--
-- Correctif. La porte est fermée aux clients : plus d'exécution pour `authenticated`, `anon` ni
-- `public`. L'acte reste ce qu'il est pour les chemins internes, qui s'exécutent sous le
-- propriétaire des fonctions (le rôle qui joue les migrations) : on lui garde l'exécution
-- explicitement, pour qu'elle ne dépende pas de son statut de superutilisateur.

begin;

revoke all on function public.forfait_changer(text, uuid, date) from public, anon, authenticated;

do $$
begin
  execute format('grant execute on function public.forfait_changer(text, uuid, date) to %I',
                 current_user);
end
$$;

comment on function public.forfait_changer(text, uuid, date) is
  'Acte INTERNE : fermer la période courante à J, en ouvrir une à J. Fermé aux clients '
  '(20261231390000) : une montée ne s''ouvre qu''au paiement et une descente attend la fin de la '
  'période payée, ce que fait `forfait_demander`. Appelé par le paiement qui ouvre la montée, par '
  'la descente échue et par `forfait_demander` seulement.';

commit;
