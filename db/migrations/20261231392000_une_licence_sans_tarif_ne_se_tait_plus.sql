-- Une licence que la grille ne sait pas chiffrer ne se tait plus (recette du 28 novembre 2026,
-- lot C, point 3, T18).
--
-- MESURÉ. Une licence dont `offre_depuis` précède la première ligne de grille (17 octobre 2026)
-- n'a aucune ligne `ref.offre_a` : la jointure latérale de `facturation.periodes_v` la fait
-- disparaître. Ni demande à payer, ni facture, ni erreur, ni trace ; le service continue.
--
-- CE QUE CETTE MIGRATION NE FAIT PAS. Elle ne fixe AUCUN tarif : celui d'un client plus ancien
-- que la grille (grille du 17 ou du 19 octobre, ou prix d'origine du contrat) est une décision
-- commerciale du CEO. INCERTAIN : l'intention ; à vérifier auprès de lui avant toute régularisation
-- (voir db/verification/licences_sans_tarif.sql, qui chiffre l'enjeu sans rien écrire). Tant
-- qu'il n'a pas tranché, aucune facture ni demande ne naît pour ces licences.
--
-- CE QU'ELLE FAIT. Elle la rend visible, partout où le robot et la tour regardent :
--   1. `facturation.licences_sans_tarif()` : la liste, une seule définition (la licence elle-même,
--      puis chaque ligne de son historique de forfait, autre que l'offre en cours, que la grille
--      ne couvre pas) ;
--   2. `fabrique.cycle_de_vie_du_jour` : le passage du jour les compte (`sans_tarif`), pose UN
--      événement d'audit par licence (`facturation.licence_sans_tarif`, au nom du titulaire, sur
--      la société facturée) et les rend (`sans_tarif_signalees`) ; le bilan compte entre dans les
--      erreurs du passage côté API (`erreursDuBilan`) : le robot ne finit plus « ok » ;
--   3. `plateforme.facturation_auto_etat()` : la tour lit `licences_sans_tarif`
--      (`nombre`, `plus_ancienne_depuis`).
--
-- Une licence résiliée n'est pas comptée : plus rien n'est dû. Une licence suspendue l'est : elle
-- redeviendra facturable.
--
-- REJEU (R11) : fonction neuve ; `cycle_de_vie_du_jour` et `facturation_auto_etat` reprises de
-- leur définition EN VIGUEUR.
-- _Gardé par_ apps/api/src/facturation/une-licence-sans-tarif-ne-se-tait-plus.test.ts.

begin;

-- ---------------------------------------------------------------- 1. La liste, écrite une fois
create function facturation.licences_sans_tarif()
returns table (licence_id uuid, offre_code text, offre_depuis date, source text)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.offre_code, l.offre_depuis, 'licence'::text
    from facturation.licences l
   where l.statut <> 'resiliee'
     and ref.offre_a(l.offre_code, l.offre_depuis) is null
  union all
  select h.licence_id, h.offre_code, h.offre_depuis, 'historique'::text
    from facturation.forfait_historique h
    join facturation.licences l on l.id = h.licence_id
   where l.statut <> 'resiliee'
     and (h.offre_code, h.offre_depuis) <> (l.offre_code, l.offre_depuis)
     and ref.offre_a(h.offre_code, h.offre_depuis) is null
  order by 1, 4, 3
$$;
revoke all on function facturation.licences_sans_tarif() from public, anon, authenticated;
comment on function facturation.licences_sans_tarif() is
  'Les licences vivantes que la grille ne sait pas chiffrer (offre datée d''avant la première ligne '
  'de grille) : jamais facturées. Lue par le passage du jour et par la tour ; aucun tarif inventé.';

-- ------------------------------------------------ 2. Le passage du jour les compte et les signale
create or replace function fabrique.cycle_de_vie_du_jour(p_jour date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n integer := 0;
  v_sans integer;
  v_signalees integer := 0;
begin
  for r in
    select x.id, x.licence_id, x.effet_le, x.demandee_par,
           facturation.societe_facturee(x.licence_id) as tenant
      from facturation.resiliations x
     where x.statut = 'programmee' and x.effet_le <= p_jour
     order by x.effet_le, x.id
     for update of x skip locked
  loop
    perform facturation.resiliation_appliquer(r.licence_id, r.effet_le);
    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = r.id;
    if r.tenant is not null then
      insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
      values (r.tenant, r.demandee_par, 'abonnement.resiliee', 'facturation', 'resiliations', r.id,
              jsonb_build_object('effet_le', r.effet_le, 'jour', p_jour));
    end if;
    v_n := v_n + 1;
  end loop;

  -- Les licences que la grille ne sait pas chiffrer : comptées à chaque passage, signalées une fois.
  select count(distinct s.licence_id) into v_sans from facturation.licences_sans_tarif() s;
  with a_signaler as (
    select distinct s.licence_id, l.titulaire,
           facturation.societe_facturee(s.licence_id) as tenant
      from facturation.licences_sans_tarif() s
      join facturation.licences l on l.id = s.licence_id
     where not exists (select 1 from audit.event_log e
                        where e.action = 'facturation.licence_sans_tarif'
                          and e.object_id = s.licence_id)
  ), pose as (
    insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
    select a.tenant, a.titulaire, 'facturation.licence_sans_tarif', 'facturation', 'licences',
           a.licence_id,
           jsonb_build_object('jour', p_jour, 'raison', 'offre_datee_d_avant_la_grille')
      from a_signaler a
     where a.tenant is not null
    returning 1
  )
  select count(*) into v_signalees from pose;

  return jsonb_build_object('resiliations_appliquees', v_n,
                            'sans_tarif', v_sans,
                            'sans_tarif_signalees', v_signalees);
end
$$;
revoke all on function fabrique.cycle_de_vie_du_jour(date) from public, anon, authenticated;

-- ---------------------------------------------------------------- 3. La tour les lit
create or replace function plateforme.facturation_auto_etat()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'cabinets', plateforme.facturation_auto_etat_du_perimetre('cabinets'),
    'pme', plateforme.facturation_auto_etat_du_perimetre('pme'),
    'licences_sans_tarif', (
      select jsonb_build_object('nombre', count(distinct s.licence_id),
                                'plus_ancienne_depuis', min(s.offre_depuis))
        from facturation.licences_sans_tarif() s));
end
$$;

commit;
