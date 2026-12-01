-- paiement_montee_preparer cherchait l'émetteur en vigueur au `current_date` de la SESSION. Le jour d'une
-- facture est celui de la plateforme (son fuseau, lu au référentiel de l'émetteur) : entre minuit UTC et minuit
-- de Tunis, les deux jours diffèrent et la montée se refusait « emetteur_absent » ou passait à tort. Le contrôle
-- lit maintenant `facturation.emetteur_en_vigueur()`, la même lecture que les autres portes publiques (20261231398110).
-- Le corps est relu dans sa définition en vigueur et corrigé par remplacement de texte vérifié.

begin;

do $$
declare
  v_def text := pg_get_functiondef('public.paiement_montee_preparer(uuid)'::regprocedure);
  v_ancien constant text := 'not exists (select 1 from facturation.emetteurs e where e.valide_des <= current_date)';
  v_nouveau constant text := 'not facturation.emetteur_en_vigueur()';
begin
  if position(v_ancien in v_def) = 0 then
    raise exception 'paiement_montee_preparer n''a pas la forme attendue : le contrôle de l''émetteur est introuvable';
  end if;
  execute replace(v_def, v_ancien, v_nouveau);
  if position('current_date' in pg_get_functiondef('public.paiement_montee_preparer(uuid)'::regprocedure)) > 0 then
    raise exception 'paiement_montee_preparer lit encore current_date';
  end if;
end
$$;

commit;
