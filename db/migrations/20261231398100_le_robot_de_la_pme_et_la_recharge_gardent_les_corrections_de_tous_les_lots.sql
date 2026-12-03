-- Les corrections des lots P3 et S1/S1a/S1b se superposent sur deux fonctions partagées (fusion).
--
-- 1. `fabrique.facturation_des_pme` : P3 (20261231396470) a rendu une violation d'EXCLUSION à l'échec
--    nommé (deux périodes ou deux factures sur un même jour sont une anomalie, jamais un « déjà fait ») ;
--    S1 (20261231397100) a ensuite réécrit la fonction avec `when unique_violation or exclusion_violation`,
--    ce qui l'a perdue. De plus, sa garde « déjà fait » écrivait `facturation.periode_effective(...) is not
--    null` alors que `periode_effective` rend un ensemble : PostgreSQL refuse (« argument of OR must not
--    return a set ») et l'erreur naissait DANS le traitement de l'erreur. Ici : seule l'unicité dit « déjà »
--    (et seulement si une demande ou une période couvre réellement le jour, sinon elle se nomme, S1) ;
--    l'exclusion tombe dans la branche des échecs, nommée par sa clé.
--    Le corps est RELU dans sa définition en vigueur (S1a y a ajouté la lecture des dossiers fermés) et
--    corrigé par remplacement de texte vérifié : un texte absent arrête la migration au lieu de l'écraser.
--
-- 2. `public.paiement_recharge_preparer` : S1a (20261231397840) nommait l'absence d'émetteur quand le
--    périmètre est OUVERT et gardait `null` quand il est fermé ; S1b (20261231397940) la refusait toujours,
--    périmètre fermé compris. Les deux se concilient : périmètre ouvert, le refus nommé est celui de
--    l'écran de recharge (`refus.recharge.paiement_indisponible`, le client le lit) ; fermé, la
--    facturation est à l'arrêt, le comportement d'avant demeure (`null`).

begin;

do $mig$
declare
  v_def  text := pg_get_functiondef('fabrique.facturation_des_pme(date)'::regprocedure);
  v_nouv text;
begin
  v_nouv := replace(v_def,
    E'when unique_violation or exclusion_violation then',
    E'when unique_violation then');
  v_nouv := replace(v_nouv,
    E'or facturation.periode_effective(r.licence_id, p_jour) is not null then',
    E'or exists (select 1 from facturation.periode_effective(r.licence_id, p_jour)) then');
  if v_nouv = v_def
     or position('when unique_violation or exclusion_violation' in v_nouv) <> 0
     or position('periode_effective(r.licence_id, p_jour) is not null' in v_nouv) <> 0
     or position('when unique_violation then' in v_nouv) = 0 then
    raise exception 'facturation_des_pme n''a pas la forme attendue : la correction de l''exclusion ne s''applique pas';
  end if;
  execute v_nouv;
end
$mig$;

do $mig$
declare
  v_def  text := pg_get_functiondef('public.paiement_recharge_preparer(uuid)'::regprocedure);
  v_nouv text;
begin
  v_nouv := replace(v_def,
    E'    raise exception ''refus.recharge.paiement_indisponible'' using errcode = ''check_violation'';\n',
    E'    if plateforme.facturation_auto_ouverte(''pme'') then\n'
    || E'      raise exception ''refus.recharge.paiement_indisponible'' using errcode = ''check_violation'';\n'
    || E'    end if;\n'
    || E'    return null;   -- périmètre fermé : la facturation est à l''arrêt.\n');
  if v_nouv = v_def or position('return null;   -- périmètre fermé' in v_nouv) = 0 then
    raise exception 'paiement_recharge_preparer n''a pas la forme attendue';
  end if;
  execute v_nouv;
end
$mig$;

commit;
