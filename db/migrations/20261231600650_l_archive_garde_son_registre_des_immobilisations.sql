-- L'archive de la comptabilité garde son registre des immobilisations (re-test famille F,
-- 4 décembre 2026, F-05 reste ; même cause que F-08).
--
-- CE QUI ÉTAIT FAUX. La règle 10 du 16 octobre (archive 1.6, 20261219090000) : la comptabilité qui
-- a travaillé garde son archive, en LECTURE SEULE, sur ce qu'elle a pris en charge. Les pièces et
-- les écritures avaient leur politique d'archive ; pas le registre des immobilisations. Après la
-- fin du mandat (révocation, ou archivage par la Tour), le cabinet lisait « Aucune
-- immobilisation » alors que la dotation qu'il avait constatée comptait dans le résultat.
--
-- CE QUE POSE CETTE MIGRATION. Des politiques de LECTURE en plus, permissives, comme en 1.6 :
--   - une dotation, une dépréciation, une cession se lisent en archive quand leur écriture est
--     de l'archive (`app.ecriture_en_archive`, la borne de 1.6) ;
--   - un bien partagé se lit en archive quand une de ces lignes de son registre l'est
--     (`app.immobilisation_en_archive`).
-- Aucune politique d'écriture n'est touchée : écrire exige toujours un mandat en vigueur (R6),
-- et une société archivée ne s'écrit plus (20261231600600).
--
-- REJEU (R11) : `create or replace`, `drop policy if exists`. Aucune donnée écrite.

begin;

create or replace function app.immobilisation_en_archive(p_bien uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from immo.dotations d
                  where d.asset_id = p_bien and d.ecriture_id is not null
                    and app.ecriture_en_archive(d.ecriture_id))
      or exists (select 1 from immo.depreciations x
                  where x.asset_id = p_bien and x.ecriture_id is not null
                    and app.ecriture_en_archive(x.ecriture_id))
      or exists (select 1 from immo.cessions c
                  where c.asset_id = p_bien and c.ecriture_id is not null
                    and app.ecriture_en_archive(c.ecriture_id))
$$;
revoke all on function app.immobilisation_en_archive(uuid) from public;
grant execute on function app.immobilisation_en_archive(uuid) to authenticated;

drop policy if exists assets_sel_archive on immo.assets;
create policy assets_sel_archive on immo.assets for select to authenticated
  using (vis = 'partage'::app.vis_t
         and tenant_id in (select app.archive_orgs())
         and app.immobilisation_en_archive(id));

do $$
declare
  t text;
begin
  foreach t in array array['dotations', 'depreciations', 'cessions'] loop
    execute format('drop policy if exists %I on immo.%I', t || '_sel_archive', t);
    execute format(
      'create policy %I on immo.%I for select to authenticated
         using (tenant_id in (select app.archive_orgs())
                and ecriture_id is not null
                and app.ecriture_en_archive(ecriture_id))',
      t || '_sel_archive', t);
  end loop;
end
$$;

commit;
