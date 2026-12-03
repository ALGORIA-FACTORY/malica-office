-- La page Clients de la comptabilité lit l'accès EN COURS avant celui qui attend (défaut d'ordre, trouvé par
-- la page Clients unique : « une descente attend l'accord du dirigeant »).
--
-- `public.clients_du_cabinet_etat` choisissait, pour une société, un accès non terminé par `limit 1` SANS
-- `order by`. Quand une descente acceptée attend sa frontière, deux accès coexistent : l'accès `actif` (la
-- part que la comptabilité paie encore) et l'accès `accepte` (celui qui le remplacera). L'écran montrait l'un
-- ou l'autre selon l'ordre physique des lignes : « Premium » ou « Team » pour la même société, d'une base
-- à l'autre. L'accès en cours se lit d'abord (R3 : la descente prend effet à la frontière, jamais avant), puis
-- l'épisode le plus récent. Corps relu dans sa définition en vigueur, corrigé par remplacement vérifié.

begin;

do $mig$
declare
  v_def  text;
  v_neuf text;
begin
  v_def := pg_get_functiondef('public.clients_du_cabinet_etat(uuid)'::regprocedure);
  v_neuf := replace(v_def,
    E'       where x.tenant_id = o.id and x.cabinet_tenant_id = p_cabinet and x.statut <> ''termine''\n       limit 1',
    E'       where x.tenant_id = o.id and x.cabinet_tenant_id = p_cabinet and x.statut <> ''termine''\n       order by (x.statut = ''actif'') desc, x.episode desc\n       limit 1');
  if v_neuf = v_def then
    raise exception 'clients_du_cabinet_etat : la sélection de l''accès est introuvable';
  end if;
  execute v_neuf;
end
$mig$;

commit;
