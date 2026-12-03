-- L'échéance affichée lit le jour de la plateforme, pas le jour de la session (I2, D14).
--
-- 20261231399400 (l'échéance en chaîne décimale) a réécrit `public.mon_echeance` à partir d'une définition
-- antérieure à 20261231398197 : elle relisait `current_date`. Le jour qui ferme une demande et les jours
-- restants se lisent comme partout dans la facturation, au jour de la plateforme (lecteur tolérant : la page
-- doit s'afficher même avant la désignation d'un émetteur). Même signature, mêmes droits.

begin;

do $$
declare
  v_def text := pg_get_functiondef('public.mon_echeance(uuid)'::regprocedure);
  v_neuf text;
  v_avant int := (length(v_def) - length(replace(v_def, 'current_date', ''))) / length('current_date');
begin
  if v_avant <> 2 then
    raise exception 'mon_echeance devait lire current_date deux fois, % trouvée(s)', v_avant;
  end if;
  v_neuf := replace(v_def, 'current_date', 'plateforme.jour_de_la_plateforme()');
  execute v_neuf;
end
$$;

commit;
