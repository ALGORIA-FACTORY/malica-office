-- Un délai accordé par la tour suit la dette, pas la demande (26 décembre 2026).
--
-- Cause. `plateforme.demande_prolonger` inscrit le délai sur UNE demande. Or, passé le délai de
-- la tour, `facturation.periode_due` chiffre une réactivation datée du jour : le devis change
-- chaque jour, et le passage du jour remplace la demande (`facturation.du_a_payer`). La demande
-- neuve garde `due_depuis`, mais pas la prolongation : le dossier se refermait au passage
-- suivant, bien avant le terme accordé, et la transmission était refusée
-- (`refus.licence.transmission`).
--
-- Ce que pose cette migration. `facturation.demande_due_ouverte` lit les prolongations de la
-- même dette : même licence, même `due_depuis`. Une dette suivante n'en hérite pas. Rien d'autre
-- ne change dans la fonction. Les délais déjà accordés, et encore à courir, reprennent effet.
--
-- REJEU (R11) : la fonction est remplacée.

begin;

create or replace function facturation.demande_due_ouverte(p_licence uuid)
 returns table(demande_id uuid, due_depuis date, ferme_le date, paiement_id uuid, montant_ttc numeric, devise text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select d.id, d.due_depuis,
         -- Le délai de la tour, ou le terme d'une prolongation accordée à cette dette si elle va plus
         -- loin : la demande qui en remplace une autre garde le délai de ce qui est dû.
         greatest(d.due_depuis + (public.abonnement_reglage() ->> 'renouvellement_delai_jours')::integer,
                  (select max(x.jusqu_au) + 1
                     from facturation.delais_prolonges x
                     join facturation.montees_demandees m on m.id = x.demande_id
                    where m.licence_id = d.licence_id and m.due_depuis = d.due_depuis)),
         p.id, p.montant_ttc, p.devise
    from facturation.montees_demandees d
    join facturation.paiements_en_ligne p on p.montee_demandee_id = d.id
    join facturation.paiements_en_ligne_v v on v.paiement_id = p.id
   where d.licence_id = p_licence and d.due_depuis is not null
     and v.etat in ('a_payer', 'lien_cree', 'non_abouti', 'refuse')
     -- Une facture née après la demande (un solde qui a tout réglé, un ancien lien payé) a
     -- réglé ce qui était dû : la demande n'est plus due. Le passage suivant redemande le
     -- reste, s'il y en a.
     and not exists (select 1 from facturation.factures f
                      where f.licence_id = p_licence and f.payeur_type = 'titulaire'
                        and f.nature <> 'recharge' and f.avoir_de is null
                        and f.statut <> 'annulee' and f.created_at > d.cree_le)
   order by d.cree_le desc
   limit 1
$function$;

commit;
