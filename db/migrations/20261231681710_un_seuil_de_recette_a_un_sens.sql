-- ======================================================================
--  Un seuil de la fabrique arrêté pour un cabinet garde un sens.
--
--  `parametrage.fabrique_seuils` passe devant la valeur livrée : promotion, travaux,
--  signature et validation des recettes la lisent. Elle acceptait n'importe quel nombre :
--  « −1 pièce validée » ou « −1 d'exactitude » ouvraient l'activation à une recette que
--  rien n'a mesurée, et un code mal écrit ne réglait rien sans le dire.
--
--  Le contrôle se fait à l'écriture, dans la base, qui que ce soit qui écrive :
--    - le code est livré par le référentiel ;
--    - la valeur est un nombre, jamais négatif ;
--    - une part ou un écart de parts ne dépasse pas un ;
--    - un poids peut être décimal ; tout le reste compte des unités, entières.
--  Un code que cette liste ne connaît pas est donc un compte : la règle la plus stricte.
--
--  Les lignes déjà écrites ne sont pas rejugées : elles le seront à leur prochaine écriture.
-- ======================================================================

begin;

create or replace function fabrique.un_seuil_a_un_sens()
returns trigger
language plpgsql
set search_path to ''
as $$
declare
  v_nom constant text := substring(new.code from '([^.]+)$');
  v_part constant boolean := v_nom in (
    'exactitude_champs_critiques', 'taux_abstention', 'part_minimale_du_sens',
    'recouvrement_de_ligne', 'recouvrement_de_colonne', 'distance_max', 'ecart_minimal');
begin
  if not exists (select 1 from ref.socle_params s where s.code = new.code)
     or new.value_num = 'NaN'::numeric
     or new.value_num < 0
     or (v_part and new.value_num > 1)
     or (not v_part and v_nom not like 'poids\_%' and new.value_num <> trunc(new.value_num)) then
    raise exception '%', app.refus_avec_valeurs(
        'refus.fabrique.seuil_hors_bornes', 'code', new.code, 'valeur', new.value_num::text)
      using errcode = 'check_violation';
  end if;
  return new;
end
$$;

create trigger un_seuil_a_un_sens before insert or update of code, value_num
  on parametrage.fabrique_seuils
  for each row execute function fabrique.un_seuil_a_un_sens();

commit;
