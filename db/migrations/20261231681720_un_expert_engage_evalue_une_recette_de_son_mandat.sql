-- ======================================================================
--  Un expert engagé évalue une recette du dossier qu'il tient ; il ne la promeut pas.
--
--  CE QUI CLOCHAIT. L'écran des lecteurs s'ouvre à l'expert d'un cabinet engagé, qui y inscrit
--  déjà recettes, versions et exemples (20261020190000). « Évaluer » y échouait pourtant
--  toujours : seul un MEMBRE du dossier écrivait `fabrique.evaluations`.
--
--  POURQUOI C'ÉTAIT FERMÉ. 20261020190000 l'écrit : « Ni evaluation, ni execution, ni derive :
--  ce sont des faits produits en tournant, pas des inscriptions. » Le risque nommé est qu'une
--  personne écrive la mesure qui l'arrange. Or `fabrique.evaluation_inscrire` acceptait les
--  mesures que l'appelant lui tendait.
--
--  POURQUOI ON L'OUVRE, ET COMMENT CE RISQUE EST TENU. L'évaluation reste un fait produit en
--  tournant : le serveur rejoue la recette sur les exemples et calcule les mesures ; personne ne
--  les transmet. La porte n'accepte donc plus que l'origine serveur, pour TOUS, membres compris ;
--  la table, elle, ne s'écrit que par la porte. Alors seulement la politique s'ouvre à l'expert
--  engagé, sur les dossiers où son rôle et son mandat se lisent sur la même ligne.
--
--  POURQUOI LA PROMOTION RESTE FERMÉE. Mettre une recette en service, la suspendre ou la retirer
--  engage la lecture des pièces du client : c'est un geste de décision, réservé au dirigeant ou à
--  l'expert MEMBRE du dossier. Rien n'est touché de `fabrique.promotions`, ni des exécutions, ni
--  des dérives.
-- ======================================================================

begin;

create policy fabrique_evaluations_ins_expert_engage on fabrique.evaluations
  for insert to authenticated
  with check (tenant_id in (select app.engaged_orgs_as_expert()));

create policy fabrique_evaluation_exemples_ins_expert_engage on fabrique.evaluation_exemples
  for insert to authenticated
  with check (tenant_id in (select app.engaged_orgs_as_expert()));

create or replace function fabrique.evaluation_inscrire(
  p_tenant uuid,
  p_version uuid,
  p_mesures jsonb,
  p_exemples_comptes integer,
  p_exemples uuid[]
) returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_id uuid;
begin
  -- Une mesure se calcule, elle ne se déclare pas : l'origine client n'inscrit rien ici.
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if not exists (select 1 from fabrique.recette_versions v
                  where v.id = p_version and v.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.recette' using errcode = '42501';
  end if;
  if exists (select 1 from unnest(coalesce(p_exemples, '{}')) e(id)
              where not exists (select 1 from fabrique.exemples x
                                 where x.id = e.id and x.tenant_id = p_tenant)) then
    raise exception 'refus.introuvable.exemple' using errcode = '42501';
  end if;
  insert into fabrique.evaluations (tenant_id, recette_version_id, mesures, exemples_comptes)
  values (p_tenant, p_version, p_mesures, p_exemples_comptes)
  returning id into v_id;
  insert into fabrique.evaluation_exemples (tenant_id, evaluation_id, exemple_id, usage)
  select p_tenant, v_id, e.id, 'evaluation'
    from unnest(coalesce(p_exemples, '{}')) with ordinality e(id, n)
   order by e.n;
  return v_id;
end
$$;

commit;
