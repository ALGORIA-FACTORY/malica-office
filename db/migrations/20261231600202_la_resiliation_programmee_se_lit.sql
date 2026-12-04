-- La résiliation programmée se lit (recette B-04 du 3 décembre 2026).
--
-- Constaté : la résiliation existait en base (`abonnement_resilier`, `abonnement_resiliation_annuler`,
-- CGV art. 8) mais aucun écran ne l'offrait. Réglages › Abonnement l'offre désormais ; pour dire la date
-- d'une résiliation déjà programmée et offrir de l'annuler, l'écran la lit ici.
--
-- Aucune règle neuve : le propriétaire principal seul (comme les deux portes qui écrivent), `null` pour
-- tout autre appelant ou sans résiliation programmée. Sur le modèle de `ma_descente`.
-- _Gardé par_ apps/api/src/facturation/la-resiliation-programmee-se-lit.test.ts.

create or replace function public.ma_resiliation(p_tenant uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('effet_le', r.effet_le)
    from facturation.resiliations r
   where r.licence_id = facturation.ma_licence(p_tenant)
     and facturation.titulaire_de(r.licence_id)
     and r.statut = 'programmee'
$$;

revoke all on function public.ma_resiliation(uuid) from public, anon;
grant execute on function public.ma_resiliation(uuid) to authenticated;
