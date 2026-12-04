-- La résiliation effective se lit aussi (re-test B-17 du 4 décembre 2026).
--
-- Constaté : après une résiliation pendant l'essai (effet le jour même), la licence est `resiliee` en base,
-- mais l'écran disait encore « il vous reste 14 jours » et ne savait pas dater la fin : `ma_resiliation`
-- ne rendait que la résiliation PROGRAMMÉE. Elle rend désormais aussi, pour une licence résiliée, la date
-- de la résiliation appliquée, avec `appliquee` : vrai pour celle-ci, faux pour une programmée.
--
-- Aucune règle neuve : le propriétaire principal seul (comme avant), `null` pour tout autre appelant. Le
-- corps de 20261231600202 (identique sur integ/qa, que 20261231600900 ne redéfinit pas) gagne un cas.
-- _Gardé par_ apps/api/src/facturation/la-resiliation-programmee-se-lit.test.ts.

create or replace function public.ma_resiliation(p_tenant uuid default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('effet_le', r.effet_le, 'appliquee', false)
       from facturation.resiliations r
      where r.licence_id = facturation.ma_licence(p_tenant)
        and facturation.titulaire_de(r.licence_id)
        and r.statut = 'programmee'),
    (select jsonb_build_object('effet_le', r.effet_le, 'appliquee', true)
       from facturation.resiliations r
       join facturation.licences l on l.id = r.licence_id and l.statut = 'resiliee'
      where r.licence_id = facturation.ma_licence(p_tenant)
        and facturation.titulaire_de(r.licence_id)
        and r.statut = 'appliquee'
      order by r.effet_le desc, r.traitee_le desc
      limit 1))
$$;

revoke all on function public.ma_resiliation(uuid) from public, anon;
grant execute on function public.ma_resiliation(uuid) to authenticated;
