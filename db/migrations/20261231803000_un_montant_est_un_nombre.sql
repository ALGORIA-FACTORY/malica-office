-- Un montant est un nombre, et un coût d'achat n'est pas négatif.
--
-- Pour PostgreSQL, « NaN » est un `numeric` plus grand que tous les autres et égal à lui-même : il
-- passe `>= 0`, et une écriture qui le porte au débit et au crédit est équilibrée. La règle se pose
-- donc sur le type des montants (`app.money_t`), une fois pour toutes les colonnes qui l'emploient,
-- et sur les colonnes `numeric` nues qui entrent dans un calcul.
--
-- DONNÉES EXISTANTES : `not valid` partout. La règle vaut pour toute ligne écrite désormais ; rien
-- n'est relu ni corrigé d'office. Une ligne ancienne qui la viole se montre d'abord au cabinet, puis
-- chaque contrainte se valide (`alter domain … validate constraint`, `alter table … validate …`).
begin;

alter domain app.money_t add constraint money_t_est_un_nombre
  check (value <> 'NaN'::numeric) not valid;

alter table socle.ecriture_lignes add constraint ecriture_lignes_origine_est_un_nombre
  check (montant_origine <> 'NaN'::numeric and taux_de_change <> 'NaN'::numeric) not valid;

alter table immo.assets add constraint assets_coefficient_est_un_nombre
  check (coefficient <> 'NaN'::numeric) not valid;

alter table stocks.mouvements add constraint mouvements_quantite_est_un_nombre
  check (quantite <> 'NaN'::numeric) not valid;
alter table stocks.mouvements add constraint mouvements_cout_unitaire_positif
  check (cout_unitaire::numeric >= 0) not valid;

-- Les portes refusent avant la contrainte, avec la phrase que l'écran sait dire.
create function app.exiger_des_nombres(variadic p_valeurs numeric[])
returns void
language plpgsql
immutable
set search_path to ''
as $$
begin
  if 'NaN'::numeric = any (p_valeurs) then
    raise exception 'refus.ecriture.montant' using errcode = '22023';
  end if;
end
$$;
comment on function app.exiger_des_nombres(numeric[]) is
  'Refuse une saisie dont un montant, une quantité ou un taux n''est pas un nombre. Un montant absent passe : la porte dit elle-même ce qu''elle exige.';
revoke all on function app.exiger_des_nombres(numeric[]) from public;
grant execute on function app.exiger_des_nombres(numeric[]) to portier;

commit;
