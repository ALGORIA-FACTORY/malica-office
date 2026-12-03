-- ======================================================================
--  L'arrivée vue se garde sur le compte (UX-06 / ONB-30).
--
--  L'écran de présentation « arrivée » n'était mémorisé que dans le
--  navigateur : il revenait à la reconnexion et sur chaque autre appareil.
--  Le fait « cette personne l'a vu » devient un fait du compte, dans son
--  profil, et ne s'écrit que par sa porte (R6), pour soi seul.
--
--  `arrivee_vue_le` porte la date du premier passage ; null = jamais vue.
--  Les comptes déjà ouverts restent à null : rien n'est deviné.
-- ======================================================================

begin;

alter table identity.profiles
  add column if not exists arrivee_vue_le timestamptz;

comment on column identity.profiles.arrivee_vue_le is
  'Quand la personne a écarté l''écran d''arrivée pour la première fois ; null tant qu''elle ne l''a pas vu. Suit le compte, sur tous les appareils.';

-- L'arrivée vue, pour soi seul ; un second passage garde la date du premier.
create or replace function public.mon_arrivee_marquer_vue()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  insert into identity.profiles (user_id, arrivee_vue_le)
  values (auth.uid(), now())
  on conflict (user_id) do update
    set arrivee_vue_le = coalesce(identity.profiles.arrivee_vue_le, excluded.arrivee_vue_le);
  return true;
end
$$;

comment on function public.mon_arrivee_marquer_vue() is
  'Marque l''arrivée comme vue pour l''appelant ; idempotente, la date du premier passage est gardée.';

alter function public.mon_arrivee_marquer_vue() owner to portier;
revoke all on function public.mon_arrivee_marquer_vue() from public, anon;
grant execute on function public.mon_arrivee_marquer_vue() to authenticated;

-- Écrire son nom rend aussi l'état de l'arrivée : le profil revient entier.
create or replace function public.mon_profil_ecrire(p_prenom text, p_nom text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profil jsonb;
begin
  if auth.uid() is null then
    raise exception 'refus.authentification_requise' using errcode = '42501';
  end if;
  insert into identity.profiles (user_id, prenom, nom)
  values (auth.uid(), nullif(btrim(p_prenom), ''), nullif(btrim(p_nom), ''))
  on conflict (user_id) do update set prenom = excluded.prenom, nom = excluded.nom
  returning jsonb_build_object('prenom', prenom, 'nom', nom, 'display_name', display_name,
                               'cote_du_plus', cote_du_plus,
                               'arrivee_vue', arrivee_vue_le is not null)
    into v_profil;
  return v_profil;
end
$$;

commit;
