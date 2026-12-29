-- Les réponses sur la TVA et la clôture d'une société vont à qui lit son dossier.
--
-- Des fonctions `security definer` rendent un fait d'une société ou d'une pièce : le mois où sa
-- TVA est prise, le jour où un mois est déclaré, sa dernière clôture. Les politiques de lecture
-- ne les couvrent pas : elles vérifient donc elles-mêmes qui demande, ou ne s'appellent que
-- d'une autre fonction de la base.
--
--   * `app.dossier_ouvert` : la personne lit-elle ce dossier ? Une seule règle, celle que
--     `app.chaine_ouverte` portait déjà pour les pièces reprises ; elle s'appuie désormais dessus.
--     Le mandat de CE dossier se lit d'abord : dresser la liste de tous les mandats d'un cabinet
--     de cent cinquante clients coûtait 3 à 5 ms par appel, contre 0,2 à 0,4 ms ainsi.
--   * `app.piece_ouverte` : la personne lit-elle cette pièce, vivante (`app.piece_lisible`) ou
--     dans l'archive de son mandat terminé (`app.borne_d_archive`) ? La comptabilité qui supervise
--     le dossier d'une pièce partagée a sa réponse sans relire tous ses mandats.
--   * Un dossier ou une pièce qu'on ne lit pas rend la même réponse qu'un identifiant inconnu.
--
-- _Vérifié par_ apps/api/src/une-fonction-repond-a-qui-lit-le-dossier.test.ts.

begin;

create function app.dossier_ouvert(p_dossier uuid)
returns boolean
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  -- Hors d'une session de personne (une tâche du serveur, une migration), la base se lit elle-même.
  if current_setting('role', true) is distinct from 'authenticated' then
    return true;
  end if;
  if p_dossier is null then
    return false;
  end if;
  if p_dossier in (select app.member_orgs()) then
    return true;
  end if;
  -- Un raccourci d'`app.engaged_orgs`, jamais plus large : sous une clé d'API, le périmètre est
  -- celui de la clé, et la liste seule le dit.
  if app.api_tenant() is null and app.supervise_le_dossier(p_dossier) then
    return true;
  end if;
  return p_dossier in (select app.engaged_orgs()) or app.is_platform();
end
$$;
revoke all on function app.dossier_ouvert(uuid) from public, anon, authenticated;
comment on function app.dossier_ouvert(uuid) is
  'La personne de la session lit-elle ce dossier ? Membre, comptabilité engagée, ou plateforme. Pour les fonctions security definer, que les politiques ne couvrent pas.';

create or replace function app.chaine_ouverte(p_tenant uuid, p_auteur uuid)
returns boolean
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  return coalesce(p_auteur = auth.uid(), false) or app.dossier_ouvert(p_tenant);
end
$$;

create function app.piece_ouverte(p_piece uuid)
returns boolean
language plpgsql
stable security definer
set search_path to ''
as $$
begin
  if current_setting('role', true) is distinct from 'authenticated' then
    return true;
  end if;
  if app.api_tenant() is null
     and exists (select 1 from capture.pieces p
                  where p.id = app.version_courante(p_piece)
                    and p.vis = 'partage'::app.vis_t and p.archivee_le is null
                    and app.supervise_le_dossier(p.tenant_id)) then
    return true;
  end if;
  return app.piece_lisible(p_piece) or app.borne_d_archive(p_piece) is not null;
end
$$;
revoke all on function app.piece_ouverte(uuid) from public, anon, authenticated;
comment on function app.piece_ouverte(uuid) is
  'La personne de la session lit-elle cette pièce, vivante ou dans l''archive de son mandat terminé ? Les deux politiques de lecture de capture.pieces, pour les fonctions security definer.';

-- Le mois où la comptabilité a pris la TVA d'une pièce.
CREATE OR REPLACE FUNCTION app.tva_mois_pris(p_piece uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.mois
    from (select c.piece_id, c.mois from schedule.tva_choix c
           where c.piece_id = p_piece order by c.rang desc limit 1) x
   where app.piece_ouverte(x.piece_id)
$function$;

-- Le jour où un mois de TVA a été déclaré.
CREATE OR REPLACE FUNCTION app.tva_declaree_le(p_tenant uuid, p_jour date)
 RETURNS date
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when min(e.fait_le) is null then null
              when app.dossier_ouvert(p_tenant) then min(e.fait_le) end
    from schedule.echeances e
    join identity.organizations s on s.id = e.tenant_id
   where e.tenant_id = p_tenant
     and e.period = to_char(p_jour, 'YYYY-MM')
     and e.fait_le is not null
     and exists (select 1 from ref.fiscal_obligations o
                  where o.jurisdiction = s.jurisdiction and o.code = e.kind
                    and o.exige_assujettissement_tva)
$function$;

-- Celles que seules d'autres fonctions de la base appellent : le portier garde ce que ses portes
-- exercent, une session de personne ne les appelle plus d'elle-même.
revoke execute on function app.derniere_cloture(uuid) from public, anon, authenticated;
grant execute on function app.derniere_cloture(uuid) to portier;
revoke execute on function app.mois_tva_declare(uuid, date) from public, anon, authenticated;
grant execute on function app.mois_tva_declare(uuid, date) to portier;
revoke execute on function app.date_de_contre_passation(uuid, date) from public, anon, authenticated;
grant execute on function app.date_de_contre_passation(uuid, date) to portier;
revoke execute on function app.tva_a_prendre_des(uuid) from public, anon, authenticated;
grant execute on function app.tva_a_prendre_des(uuid) to portier;

commit;
