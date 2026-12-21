-- Un essai se prolonge par la tour, écrit, daté, signé (21 décembre 2026).
--
-- POURQUOI. Le compte de démonstration remis à Google Play pour l'examen de l'application
-- doit rester ouvert plus longtemps que l'essai réglé pour tous (`essai_jours`). L'essai
-- d'une licence était figé (`refus.essai.fige`) : aucune porte ne l'allongeait pour UNE
-- licence. Allonger le réglage de tous pour un seul compte changerait l'offre de chaque
-- nouvelle entrée ; contourner le déclencheur en base serait un geste sans trace.
--
-- CE QUE CE FICHIER POSE
--
-- 1. `facturation.essais_prolonges` : chaque prolongation, en ajout seul (R7), motivée et
--    signée par l'opérateur qui l'accorde. Aucune licence n'est nommée ici (R4).
--
-- 2. `plateforme.essai_prolonger(licence, jusqu_au, motif)` : réservée à la plateforme.
--    `jusqu_au` est le jour où l'essai prend fin (la même borne que `facturation.essais.fin`).
--    Elle refuse un essai clos (payé ou pris en charge), un terme qui ne l'allonge pas, ou
--    un terme déjà passé. Elle inscrit la prolongation, porte `jours` à `jusqu_au - debut`
--    (la fin calculée suit, et avec elle l'écran, les avis et l'accès), et le dit dans
--    `audit.event_log` (`abonnement.essai_prolonge`).
--
-- 3. `plateforme.licences_de_la_tour` dit la fin de l'essai ouvert (`essai_fin`).
--
-- 4. Le déclencheur qui fige l'essai laisse passer UN seul changement de plus : `jours` qui
--    croît sur un essai encore ouvert, quand la prolongation qui le justifie est inscrite.
--    Tout le reste reste refusé (`refus.essai.fige`).
--
-- Ce que la migration NE fait PAS : elle ne prolonge aucun essai. Les avis déjà partis
-- (« fin proche ») ne repartent pas pour la nouvelle fin.
--
-- REJEU (R11) : la table et la fonction sont neuves ; le déclencheur est remplacé.

begin;

create table facturation.essais_prolonges (
  id          uuid primary key default gen_random_uuid(),
  licence_id  uuid not null references facturation.essais (licence_id),
  -- Le jour où l'essai prend fin (même borne que facturation.essais.fin).
  jusqu_au    date not null,
  motif       text not null check (btrim(motif) <> ''),
  accorde_par uuid not null,
  accorde_le  timestamptz not null default now()
);
create index essais_prolonges_licence_idx on facturation.essais_prolonges (licence_id, jusqu_au desc);
alter table facturation.essais_prolonges enable row level security;
revoke all on facturation.essais_prolonges from public, anon, authenticated;
create trigger essais_prolonges_ne_se_reecrivent_pas
  before update or delete on facturation.essais_prolonges
  for each row execute function app.deny_mutation();
comment on table facturation.essais_prolonges is
  'Une prolongation d''essai accordée par la tour à une licence : ajout seul, motivée, signée. '
  'Fermée par la RLS sans politique : seules ses portes (security definer) l''atteignent.';

create or replace function facturation.un_essai_ne_se_clot_qu_une_fois()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if tg_op = 'DELETE'
     or new.licence_id is distinct from old.licence_id or new.debut is distinct from old.debut
     or new.reglage_id is distinct from old.reglage_id
     or old.converti_le is not null then
    raise exception 'refus.essai.fige' using errcode = 'check_violation';
  end if;
  -- Seule une prolongation inscrite allonge un essai ouvert ; rien ne le raccourcit.
  if new.jours is distinct from old.jours
     and (new.jours < old.jours or new.converti_le is not null
          or not exists (select 1 from facturation.essais_prolonges p
                          where p.licence_id = new.licence_id
                            and p.jusqu_au = new.debut + new.jours)) then
    raise exception 'refus.essai.fige' using errcode = 'check_violation';
  end if;
  return new;
end
$function$;

create function plateforme.essai_prolonger(p_licence uuid, p_jusqu_au date, p_motif text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_motif  text := btrim(coalesce(p_motif, ''));
  e        facturation.essais;
  v_tenant uuid;
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  if v_motif = '' or p_jusqu_au is null or p_licence is null then
    raise exception 'refus.saisie.incomplete' using errcode = 'check_violation';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || p_licence::text, 0));
  select x.* into e from facturation.essais x where x.licence_id = p_licence;
  if e.licence_id is null or e.converti_le is not null then
    raise exception 'refus.essai.prolongation_inutile' using errcode = 'check_violation';
  end if;
  -- Un terme passé (au jour de la plateforme, celui que lit l'écran), ou qui n'allonge pas l'essai, n'accorde rien.
  if p_jusqu_au <= facturation.jour_de_la_plateforme() or p_jusqu_au <= e.fin then
    raise exception 'refus.essai.prolongation_inutile' using errcode = 'check_violation';
  end if;
  insert into facturation.essais_prolonges (licence_id, jusqu_au, motif, accorde_par)
  values (p_licence, p_jusqu_au, v_motif, auth.uid());
  update facturation.essais set jours = (p_jusqu_au - e.debut)::smallint
   where licence_id = p_licence;
  v_tenant := coalesce(facturation.societe_facturee(p_licence),
                       plateforme.organisation_de_la_plateforme());
  if v_tenant is not null then
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    values (v_tenant, auth.uid(), 'abonnement.essai_prolonge', 'facturation', 'essais', p_licence,
            jsonb_build_object('fin_avant', e.fin, 'jusqu_au', p_jusqu_au, 'motif', v_motif));
  end if;
  return jsonb_build_object('licence', p_licence, 'fin_avant', e.fin, 'jusqu_au', p_jusqu_au);
end
$function$;
revoke all on function plateforme.essai_prolonger(uuid, date, text) from public, anon;
grant execute on function plateforme.essai_prolonger(uuid, date, text) to authenticated;

-- La tour voit la fin de l'essai encore ouvert d'une licence (`essai_fin`, null sans essai
-- ouvert) : c'est là que se prolonge l'essai. Le type de retour change : la fonction se recrée.
drop function plateforme.licences_de_la_tour();
create function plateforme.licences_de_la_tour()
returns table (licence_id uuid, titulaire uuid, titulaire_nom text, titulaire_email text,
               offre_code text, statut text, motif_suspension text, nee_le timestamptz,
               etat_societes text, societes jsonb, demandes jsonb, lectures_droit integer,
               lectures_consommees integer, sieges_occupes integer, recharges_disponibles integer,
               essai_fin date)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
  -- Le nom du titulaire se lit comme ailleurs (`plateforme.nom_du_titulaire`, 20261231650200), le motif de
  -- suspension aussi (`sans_societe_vivante` : suspendue d'elle-même, sa dernière société archivée).
  select l.id, l.titulaire, coalesce(plateforme.nom_du_titulaire(l.id), pr.display_name::text),
         u.email::text, l.offre_code, l.statut, l.motif_suspension, l.created_at,
         facturation.societes_de_la_licence(l.id),
         coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'nom', o.name,
                                                       'archivee_le', o.archived_at)
                                    order by (o.archived_at is not null), o.name, o.id)
                     from facturation.licence_organisations lo
                     join identity.organizations o on o.id = lo.tenant_id
                    where lo.licence_id = l.id), '[]'::jsonb),
         coalesce((select jsonb_agg(to_jsonb(d) || jsonb_build_object('montant_ttc', d.montant_ttc::text)
                                   order by d.cree_le)
                     from facturation.demandes_impayees(l.id) d), '[]'::jsonb),
         v.lectures_droit, v.lectures_consommees, v.sieges_occupes, v.recharges_disponibles,
         (select e.fin from facturation.essais e
           where e.licence_id = l.id and e.converti_le is null)
    from facturation.licences l
    left join identity.profiles pr on pr.user_id = l.titulaire
    left join auth.users u on u.id = l.titulaire
    left join plateforme.licences_v v on v.licence_id = l.id
   -- Ce qui attend la tour d'abord : aucune société servie, puis résiliée en dernier.
   order by (facturation.societes_de_la_licence(l.id) = 'servie'), (l.statut = 'resiliee'),
            l.offre_code, l.id;
end $$;
revoke all on function plateforme.licences_de_la_tour() from public, anon;
grant execute on function plateforme.licences_de_la_tour() to authenticated;
comment on function plateforme.licences_de_la_tour() is
  'Chaque licence pour la tour, celles sans société comprises : titulaire, offre, statut, sociétés, demandes impayées, fin de l''essai ouvert.';
comment on function plateforme.essai_prolonger(uuid, date, text) is
  'La tour prolonge l''essai ouvert d''une licence jusqu''au jour donné (motif obligatoire, ajout seul, journalisé). Un essai clos, ou un terme qui ne l''allonge pas, est refusé.';

commit;
