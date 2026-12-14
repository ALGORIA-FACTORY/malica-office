-- Chacun règle ses alertes depuis son profil.
--
-- `notif.preferences` porte depuis le 19 octobre 2026 ce que la personne a demandé : la cadence
-- (à l'échéance, le matin, jamais), le canal (notification, courriel), la plage de silence et son
-- fuseau. `notif.remettre` les respecte. Aucune porte ne les laissait changer : seul
-- `mes_preferences_ouvrir` posait la ligne à ses défauts. Cette porte écrit la ligne de la
-- personne connectée, et d'elle seule.
--
-- Refus : `refus.authentification_requise` sans session, `refus.alertes.fuseau_inconnu` pour un
-- fuseau que la base ne connaît pas. La cadence est déjà tenue par la contrainte de la table.
--
-- REJEU (R11) : `create or replace` et des droits idempotents.

begin;

grant update (cadence, push_actif, email_actif, silence_de, silence_a, fuseau)
  on notif.preferences to portier;

create or replace function public.mes_alertes_regler(
  p_cadence text,
  p_push boolean,
  p_email boolean,
  p_silence_de time,
  p_silence_a time,
  p_fuseau text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v notif.preferences;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_fuseau) then
    raise exception 'refus.alertes.fuseau_inconnu' using errcode = '22023';
  end if;

  insert into notif.preferences (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  update notif.preferences
     set cadence = p_cadence,
         push_actif = p_push,
         email_actif = p_email,
         silence_de = p_silence_de,
         silence_a = p_silence_a,
         fuseau = p_fuseau
   where user_id = auth.uid()
  returning * into v;

  return jsonb_build_object(
    'cadence', v.cadence,
    'push', v.push_actif,
    'email', v.email_actif,
    'silenceDe', to_char(v.silence_de, 'HH24:MI'),
    'silenceA', to_char(v.silence_a, 'HH24:MI'),
    'fuseau', v.fuseau);
end
$$;

alter function public.mes_alertes_regler(text, boolean, boolean, time, time, text) owner to portier;
revoke all on function public.mes_alertes_regler(text, boolean, boolean, time, time, text)
  from public, anon;
grant execute on function public.mes_alertes_regler(text, boolean, boolean, time, time, text)
  to authenticated;

commit;
