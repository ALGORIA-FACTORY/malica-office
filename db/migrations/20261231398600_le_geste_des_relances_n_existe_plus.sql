-- Le geste « régler les relances » n'existe plus (I4, la facture impayée n'existe plus).
--
-- `plateforme.relances_regler` a été supprimée avec la relance d'impayé (20261231398180) et l'API ne sert plus
-- `tour.reglerRelances`, mais le référentiel des gestes du journal (`observabilite.gestes`) le nommait encore :
-- `chaque-parcours-se-suit.test.ts` ne peut pas laisser un geste nommer une méthode qui n'existe pas.

begin;

do $$
declare
  v_supprimes int;
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'plateforme' and p.proname = 'relances_regler') then
    raise exception 'plateforme.relances_regler existe encore : le geste ne se retire pas';
  end if;
  delete from observabilite.gestes where depot = 'tour' and methode = 'reglerRelances';
  get diagnostics v_supprimes = row_count;
  if v_supprimes <> 1 then
    raise exception 'le geste tour.reglerRelances devait exister une fois, % supprimé(s)', v_supprimes;
  end if;
end
$$;

commit;
