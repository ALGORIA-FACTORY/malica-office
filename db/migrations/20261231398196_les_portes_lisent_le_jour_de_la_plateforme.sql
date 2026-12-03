-- Les derniers endroits de la facturation et du calendrier fiscal qui lisaient `current_date`, le jour du
-- fuseau de la SESSION, lisent le jour de la plateforme (son fuseau, lu au référentiel de l'émetteur).
--
-- Une session dont le TimeZone n'est pas celui de la plateforme (un navigateur à Samoa ou à Kiritimati, une
-- connexion d'administration en UTC) voyait un autre jour : un relevé daté de demain ou d'hier, un pack
-- d'honoraires lu à la veille de son entrée en vigueur, une échéance « en retard » une journée trop tôt. Le
-- jour de la plateforme est le seul jour du moteur (D14, D15).
--
-- `plateforme.emetteur_en_vigueur()` (la fiche de l'émetteur, pour la tour) datait aussi du jour de la session.
-- Le relevé lit `facturation.jour_de_la_plateforme()` (strict : sans émetteur il lève
-- `refus.referentiel.manquant`, un relevé ne naît pas sans jour de plateforme). Les cinq autres lisent
-- `plateforme.jour_de_la_plateforme()` (tolérant : sans émetteur désigné, il n'y a pas de fuseau de plateforme
-- et il rend le jour de la session) et non le lecteur strict :
--   * `facturation_prerequis_manquants` doit NOMMER l'émetteur absent, pas lever à sa place ;
--   * `montee_devis` et `echeances_deriver` se lisent sans émetteur (un devis, un calendrier d'une société
--     qui n'est pas encore facturée), et tout le reste de leur lecture est datée.
-- Chaque corps est relu dans sa définition en vigueur et corrigé par remplacement vérifié : une fonction où
-- rien ne change fait échouer la migration.

begin;

do $mig$
declare
  v_fn   text;
  v_def  text;
  v_neuf text;
begin
  foreach v_fn in array array[
    'facturation.releve_etablir(uuid,date,uuid)',
    'plateforme.facturation_prerequis_manquants()',
    'plateforme.emetteur_en_vigueur()',
    'public.echeances_deriver(uuid,date)',
    'public.montee_devis(text,uuid,date)',
    'app.honoraires_taux_du_pack(uuid,text)',
    'app.honoraires_totaux(uuid)'
  ] loop
    v_def := pg_get_functiondef(v_fn::regprocedure);
    -- Un relevé est un fait de facturation : il ne naît pas sans émetteur, donc sans jour de plateforme (lecteur
    -- strict). Les autres lectures se font sans fait de facturation (lecteur tolérant).
    v_neuf := regexp_replace(
      v_def, '\mcurrent_date\M',
      case when v_fn like 'facturation.releve_etablir%' then 'facturation.jour_de_la_plateforme()'
           else 'plateforme.jour_de_la_plateforme()' end,
      'gi');
    if v_neuf = v_def then
      raise exception '% : aucune lecture de current_date à remplacer', v_fn;
    end if;
    execute v_neuf;
  end loop;

  -- `facturation_prerequis_manquants` nomme ce qui manque ; il ne doit pas avaler n'importe quelle erreur sous
  -- ce nom. Seuls les deux échecs du référentiel (rien en vigueur, plusieurs en vigueur) sont des prérequis
  -- manquants ; tout autre échec remonte tel quel.
  v_def := pg_get_functiondef('plateforme.facturation_prerequis_manquants()'::regprocedure);
  v_neuf := replace(v_def, 'exception when others then', 'exception when no_data_found or too_many_rows then');
  if v_neuf = v_def then
    raise exception 'facturation_prerequis_manquants : aucun « when others » à resserrer';
  end if;
  -- « Aucun émetteur en vigueur » est la question de `emetteur_en_vigueur()` : sans émetteur il n'y a pas de jour
  -- de plateforme, et le lecteur tolérant rendrait le jour de la session, qui ferait croire un émetteur désigné
  -- demain déjà en vigueur.
  v_def := v_neuf;
  v_neuf := replace(v_def,
    'if not exists (select 1 from facturation.emetteurs e where e.valide_des <= plateforme.jour_de_la_plateforme()) then',
    'if not facturation.emetteur_en_vigueur() then');
  if v_neuf = v_def then
    raise exception 'facturation_prerequis_manquants : la lecture de l''émetteur est introuvable';
  end if;
  execute v_neuf;

  -- Le repli de `montee_devis` : « un émetteur désigné ? le jour de la plateforme, sinon celui de la session »
  -- devient la lecture tolérante, qui dit déjà la même chose en un seul endroit.
  v_def := pg_get_functiondef('public.montee_devis(text,uuid,date)'::regprocedure);
  v_neuf := regexp_replace(
    v_def,
    'case when exists \(select 1 from facturation\.emetteurs em where em\.valide_des <= plateforme\.jour_de_la_plateforme\(\)\)\s+then \(now\(\) at time zone plateforme\.fuseau_de_la_plateforme\(\)\)::date\s+else plateforme\.jour_de_la_plateforme\(\) end',
    'plateforme.jour_de_la_plateforme()');
  if v_neuf = v_def then
    raise exception 'montee_devis : le repli sans émetteur est introuvable';
  end if;
  execute v_neuf;
end
$mig$;

commit;
