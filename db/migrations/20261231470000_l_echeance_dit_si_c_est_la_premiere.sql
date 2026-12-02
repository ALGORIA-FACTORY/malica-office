-- L'échéance dit si elle est la première : « renouveler » ne se dit pas d'un abonnement jamais payé.
--
-- Recette du 27 novembre 2026 (ONB-01, UX-06, REV-25) : une société qui venait de s'inscrire, sans
-- essai réglé à la tour, voyait dès sa création « Votre abonnement est à renouveler ». Elle n'avait
-- rien à renouveler : c'était son premier paiement. La base sait la différence — aucune facture du
-- titulaire n'est encore née —, l'écran non. `public.mon_echeance` rend donc `premiere` :
--
--   true   aucune facture du titulaire (hors recharge, hors avoir, hors annulée) sur la licence ;
--   false  une facture est née : ce qui est dû est un renouvellement, une montée ou un solde.
--
-- Même signature, mêmes droits, même clé de lecture ; une clé de plus dans le jsonb (ajout
-- compatible). Fonction reprise de sa définition EN VIGUEUR, une seule phrase ajoutée.
-- _Gardé par_ apps/api/src/facturation/l-echeance-dit-si-c-est-la-premiere.test.ts.

begin;

do $$
declare
  v_def   text := pg_get_functiondef('public.mon_echeance(uuid)'::regprocedure);
  v_cible constant text := $q$'titulaire', l.titulaire = auth.uid())$q$;
  v_ajout constant text := $q$'titulaire', l.titulaire = auth.uid(),
           'premiere', not exists (select 1 from facturation.factures f
                                    where f.licence_id = lo.licence_id
                                      and f.payeur_type = 'titulaire'
                                      and f.nature <> 'recharge'
                                      and f.avoir_de is null
                                      and f.statut <> 'annulee'))$q$;
begin
  if position(v_cible in v_def) = 0 or position($q$'premiere'$q$ in v_def) > 0 then
    raise exception 'mon_echeance n''a pas la forme attendue (ligne titulaire absente, ou premiere déjà là)';
  end if;
  execute replace(v_def, v_cible, v_ajout);
end
$$;

commit;
