-- Un réglage que la tour retient se dit coupé (26 décembre 2026).
--
-- Les défauts du pack de la relecture de nuit et des zones par IA sont « active », mais la tour les
-- retient à la livraison (693000, 693100). Sans ceci, l'écran des réglages d'un cabinet les dirait
-- actives alors que rien ne part. Le défaut suit donc l'état réel : « coupée » tant que la tour
-- retient, « active » dès qu'elle ouvre, sans livraison ni nouvelle décision du cabinet.
--
-- Une décision du cabinet n'est pas touchée : elle se lit avant le défaut (`app.reglages_resolus`).

create or replace function app.retenu_par_la_tour(p_code text)
returns boolean
language sql
stable security definer
set search_path to ''
as $function$
  select case p_code
           when 'lecture.relecture_nuit' then
             not coalesce((plateforme.relecture_nuit_en_vigueur()).actif, false)
           -- Le budget EN VIGUEUR de chaque maillon, dépensé ou non : un budget épuisé reste ouvert.
           when 'lecture.zones_ia' then not exists (
             select 1
               from (select distinct on (r.rang) r.plafond_usd
                       from plateforme.reglages_zones r
                      order by r.rang, r.decide_le desc, r.id desc) z
              where z.plafond_usd > 0)
           else false
         end
$function$;
revoke all on function app.retenu_par_la_tour(text) from public;

create or replace function app.reglages_du_pack(p_pack uuid, p_jour date)
returns table(code text, valeur text, reference text)
language sql
stable security definer
set search_path to ''
as $function$
  select distinct on (s.code) s.code,
         case when app.retenu_par_la_tour(s.code) then 'coupee'
              else coalesce(s.value_text, trim_scale(s.value_num)::text) end,
         s.legal_reference
    from ref.socle_params s
    join ref.reglages_comptables g on g.code = s.code and g.porte = 'reglages_comptables'
   where s.pack_version_id = p_pack
     and s.valid_from <= p_jour and (s.valid_to is null or s.valid_to >= p_jour)
   order by s.code, s.valid_from desc
$function$;
