-- La tour dit le timbre à déclarer, mois par mois.
--
-- Le timbre de chaque avoir, à la charge de l'émetteur, s'écrivait sur l'avoir et s'imprimait sur son
-- document ; rien ne l'additionnait pour la déclaration. Et les avoirs émis avant cette règle n'en
-- portent aucun, sans que rien ne les nomme.
--
--   1. Un mois réunit le timbre des factures et celui des avoirs, au mois de leur émission. Le timbre
--      d'une facture annulée reste dû : un avoir ne le retire jamais.
--   2. Un avoir émis sans timbre avant la règle se régularise au tarif de son jour d'émission, dans le
--      mois où la règle a été décidée dans cette base, donc dans la déclaration qui suit. Il est nommé.
--
-- Rien ne se stocke : tout se relit des factures. Montants : le tarif daté de `ref.socle_params`.
--
-- REJEU (R11) : `create or replace`, droits redonnés à l'identique.

begin;

create or replace function plateforme.timbre_a_declarer()
returns table (mois date, devise text, factures integer, timbre_des_factures numeric,
               avoirs integer, timbre_des_avoirs numeric,
               a_regulariser text[], timbre_a_regulariser numeric, total numeric)
language plpgsql stable security definer set search_path to ''
as $function$
begin
  if not app.is_platform() then
    raise exception 'refus.reserve.plateforme' using errcode = '42501';
  end if;
  return query
    with pieces as (
      select f.id, f.numero, f.emise_le, f.created_at, f.devise, f.avoir_de is not null as avoir,
             nullif(greatest(f.timbre::numeric, m.timbre_declare::numeric, 0), 0) as timbre
        from facturation.factures f
        left join facturation.avoirs_manuels m on m.avoir_id = f.id
    ), dues as (
      select date_trunc('month', p.emise_le)::date as mois, p.devise, p.avoir, false as oublie,
             p.numero, p.timbre
        from pieces p
       where p.timbre is not null
      union all
      select date_trunc('month', r.jour)::date, p.devise, true, true, p.numero, t.timbre
        from pieces p
       -- La première règle décidée depuis l'avoir ; sans elle, rien n'est dit de son timbre.
       cross join lateral (
         select greatest(g.valide_des, (g.decide_le at time zone plateforme.fuseau_de_la_plateforme())::date) as jour
           from plateforme.reglages_avoirs g
          where g.timbre = 'a_charge_emetteur' and g.decide_le >= p.created_at
          order by g.decide_le limit 1) r
       cross join lateral facturation.fiscalite_en_vigueur(p.emise_le) t
       where p.avoir and p.timbre is null
    )
    select d.mois, d.devise,
           (count(*) filter (where not d.avoir))::integer,
           coalesce(sum(d.timbre) filter (where not d.avoir), 0),
           (count(*) filter (where d.avoir and not d.oublie))::integer,
           coalesce(sum(d.timbre) filter (where d.avoir and not d.oublie), 0),
           coalesce(array_agg(d.numero order by d.numero) filter (where d.oublie), '{}'),
           coalesce(sum(d.timbre) filter (where d.oublie), 0),
           sum(d.timbre)
      from dues d
     group by d.mois, d.devise
     order by d.mois desc, d.devise;
end
$function$;
comment on function plateforme.timbre_a_declarer() is
  'Le droit de timbre à déclarer, par mois d''émission : factures, avoirs, et avoirs d''avant la règle, nommés.';

revoke all on function plateforme.timbre_a_declarer() from public, anon;
grant execute on function plateforme.timbre_a_declarer() to authenticated;

commit;
