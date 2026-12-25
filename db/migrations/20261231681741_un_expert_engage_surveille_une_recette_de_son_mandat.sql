-- ======================================================================
--  Un expert engagé surveille une recette du dossier qu'il tient ; il ne la suspend pas.
--
--  CE QUI CLOCHAIT. « Surveiller » s'offre à l'expert engagé comme « Évaluer ». Tant que rien ne
--  dérivait, le geste aboutissait ; dès qu'une dérive était constatée, son inscription était
--  refusée (seul un MEMBRE écrivait `fabrique.derives`) et le constat se perdait.
--
--  MÊME TRAITEMENT QUE L'ÉVALUATION (20261231681720). La dérive est un fait que le serveur calcule
--  depuis les exécutions ; la porte acceptait pourtant la nature et la mesure tendues par
--  l'appelant. Elle n'accepte plus que l'origine serveur, pour TOUS, membres compris. Alors
--  seulement la politique s'ouvre à l'expert engagé.
--
--  CE QUI RESTE FERMÉ. Suspendre est une décision de cycle : `fabrique.promotions` ne bouge pas.
--  Le serveur ne tente la suspension que pour qui a le droit de décider ; sinon la dérive reste
--  inscrite et le dirigeant, ou l'expert membre, tranche.
-- ======================================================================

begin;

create policy fabrique_derives_ins_expert_engage on fabrique.derives
  for insert to authenticated
  with check (tenant_id in (select app.engaged_orgs_as_expert()));

create or replace function fabrique.derive_inscrire(
  p_tenant uuid,
  p_version uuid,
  p_nature fabrique.derive_t,
  p_mesure jsonb
) returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  -- Une dérive se calcule, elle ne se déclare pas : l'origine client n'inscrit rien ici.
  if coalesce(current_setting('malica.origine', true), '') <> 'serveur' then
    raise exception 'refus.reserve.serveur' using errcode = '42501';
  end if;
  if not exists (select 1 from fabrique.recette_versions v
                  where v.id = p_version and v.tenant_id = p_tenant) then
    raise exception 'refus.introuvable.recette' using errcode = '42501';
  end if;
  insert into fabrique.derives (tenant_id, recette_version_id, nature, mesure)
  values (p_tenant, p_version, p_nature, p_mesure);
end
$$;

commit;
