-- Les règles posées sur les montants valent aussi pour ce qui était déjà écrit (30 décembre 2026).
--
-- 20261231803000 et 20261231804100 les ont posées sans relire l'existant. Chacune se valide ici si
-- aucune ligne ne la viole. Sinon elle reste comme elle est, elle vaut toujours pour toute ligne
-- nouvelle, et la migration nomme la contrainte : une donnée ancienne se corrige par la
-- comptabilité, jamais d'office, et ne bloque pas une mise en service.
--
-- REJEU (R11) : valider deux fois ne change rien.

begin;

do $$
declare
  v record;
begin
  for v in
    select * from (values
      ('alter domain app.money_t validate constraint money_t_est_un_nombre'),
      ('alter table socle.ecriture_lignes validate constraint ecriture_lignes_origine_est_un_nombre'),
      ('alter table immo.assets validate constraint assets_coefficient_est_un_nombre'),
      ('alter table stocks.mouvements validate constraint mouvements_quantite_est_un_nombre'),
      ('alter table stocks.mouvements validate constraint mouvements_cout_unitaire_positif'),
      ('alter table identity.fiches_fiscales validate constraint fiches_cloture_existe')
    ) x(geste)
  loop
    begin
      execute v.geste;
    exception when check_violation then
      raise warning 'une ligne ancienne ne respecte pas la règle, à corriger : % (%)', v.geste, sqlerrm;
    end;
  end loop;
end
$$;

commit;
