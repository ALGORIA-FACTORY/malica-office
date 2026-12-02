-- Le paiement en ligne dit son timbre (PAY-28, recette v28).
--
-- Cause. `facturation.paiements_en_ligne_v` rendait HT, TVA et TTC mais pas le timbre, que la table
-- `facturation.paiements_en_ligne` porte pourtant (colonne `timbre`, comprise dans `montant_ttc`) : l'écran
-- « Moyen de paiement » affichait « HT 9,000 + TVA 1,710 = Total TTC 11,710 », une somme qui ne tombe pas
-- juste, le timbre de 1,000 n'étant nulle part.
--
-- Ce que pose cette migration : la colonne `timbre` en fin de vue (les colonnes d'avant gardent leur rang,
-- les droits et `security_invoker` restent). Rien n'est recalculé : c'est la valeur que la base a figée à
-- la préparation du paiement.
-- _Gardé par_ apps/api/src/facturation/le-paiement-dit-son-timbre.test.ts.

begin;

do $$
declare
  v_def text := pg_get_viewdef('facturation.paiements_en_ligne_v'::regclass, true);
  v_fin text := E'p.payeur_tenant_id\n   FROM';
  v_neuf text;
begin
  if position('p.timbre' in v_def) > 0 then
    return;
  end if;
  if (length(v_def) - length(replace(v_def, v_fin, ''))) / length(v_fin) <> 1 then
    raise exception 'la vue paiements_en_ligne_v n''a pas la forme attendue : % ', v_def;
  end if;
  v_neuf := replace(v_def, v_fin, E'p.payeur_tenant_id,\n    p.timbre\n   FROM');
  execute 'create or replace view facturation.paiements_en_ligne_v with (security_invoker = true) as '
    || rtrim(v_neuf, E'; \n');
end
$$;

commit;
