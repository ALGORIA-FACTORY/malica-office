-- Un dossier sans fuseau n'est pas « ok » (audit des silences S24, lot S1b, règle R8).
--
-- `notif.echeances_qui_approchent` passait les dossiers sans fuseau (`passes`) sans rien écrire : le
-- cabinet ne recevait jamais l'alerte de ses échéances. Le dossier passé est maintenant un blocage nommé
-- `echeance_sans_fuseau` (objet = le cabinet, porte `public.cabinet_fuseau_definir`, déjà existante),
-- listé par la tour (`a_traiter_s1b`, 397970) et levé au tour suivant qui trouve un fuseau.
-- Fonction partagée redéfinie : `notif.echeances_qui_approchent` (une seule modification : le `when
-- invalid_parameter_value` inscrit le blocage, la branche saine le lève).
-- _Gardé par_ apps/api/src/facturation/un-dossier-sans-fuseau-n-est-pas-ok.test.ts.

begin;

CREATE OR REPLACE FUNCTION notif.echeances_qui_approchent()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_jours  smallint;
  v_tenant uuid;
  v_jour   date;
  r        record;
  v_cle    text;
  v_dites  integer := 0;
  v_dest   integer := 0;
  v_passes integer := 0;
begin
  -- Deux API qui passent la même heure : la seconde attend, puis voit ce que
  -- la première a dit.
  perform pg_advisory_xact_lock(hashtext('notif.echeances_qui_approchent'));

  select p.jours into v_jours
    from notif.preavis p
   where p.code = 'echeance.approche'
     and p.valid_from <= current_date and (p.valid_to is null or p.valid_to > current_date)
   order by p.valid_from desc
   limit 1;
  if v_jours is null then
    return jsonb_build_object('preavis', null, 'dites', 0, 'destinataires', 0, 'passes', 0);
  end if;

  -- Un premier tri large (un jour de part et d'autre, pour les fuseaux), puis
  -- le jour exact de chaque dossier.
  for v_tenant in
    select distinct e.tenant_id
      from schedule.echeances e
      join identity.organizations o on o.id = e.tenant_id and o.archived_at is null
     where e.status = 'a_venir'
       and e.due_date between current_date - 1 and current_date + v_jours + 1
  loop
    begin
      v_jour := public.jour_du_dossier(v_tenant);
    exception when invalid_parameter_value then
      v_passes := v_passes + 1;
      -- S24 : le dossier passé est un blocage nommé (la tour le liste, la porte est le fuseau du
      -- cabinet), pas seulement un compteur : l'alerte de ses échéances ne part pas.
      perform facturation.blocage_inscrire(
        'echeance_sans_fuseau', coalesce(app.cabinet_du_parametrage(v_tenant), v_tenant), v_tenant,
        'refus.fuseau.dossier_non_defini', jsonb_build_object('dossier', v_tenant));
      continue;
    end;
    -- Un fuseau existe (ou existe de nouveau) : le blocage de ce dossier se lève de lui-même.
    perform facturation.blocage_lever(
      'echeance_sans_fuseau', coalesce(app.cabinet_du_parametrage(v_tenant), v_tenant), 'rejoue',
      'Le dossier a un fuseau', null);

    for r in
      select e.due_date, count(*)::int as nombre
        from schedule.echeances e
       where e.tenant_id = v_tenant
         and e.status = 'a_venir'
         and e.due_date between v_jour and v_jour + v_jours
       group by e.due_date
       order by e.due_date
    loop
      v_cle := 'echeance:' || v_tenant || ':' || r.due_date;
      continue when exists (
        select 1 from notif.envois n
         where n.tenant_id = v_tenant
           and n.code = 'echeance.approche'
           and n.sujet_cle = v_cle);
      v_dest := v_dest + notif.emettre(
        v_tenant, 'echeance.approche',
        jsonb_build_object(
          'date', to_char(r.due_date, 'DD/MM/YYYY'),
          'due_date', r.due_date::text,
          'nombre', r.nombre,
          'chez', 'proprietaire'),
        null, v_cle, (v_jours + 1) * interval '1 day');
      v_dites := v_dites + 1;
    end loop;
  end loop;

  return jsonb_build_object('preavis', v_jours, 'dites', v_dites,
                            'destinataires', v_dest, 'passes', v_passes);
end
$function$;

commit;
