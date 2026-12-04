-- La langue choisie à l'inscription reste au compte (recette du 3 décembre 2026, A-04).
--
-- Inscrits en arabe ou en anglais, les comptes avaient `identity.profiles.locale = 'fr'` : la
-- langue ne vivait que dans le navigateur. Les courriels de la personne (confirmation d'adresse,
-- mot de passe oublié) choisissent leur langue par `notif.langue_de_la_personne`, qui lit ce
-- profil : ils partaient en français à qui s'était inscrit en arabe.
--
-- L'inscription envoie désormais la langue de l'écran ; `creerCompte` la range dans
-- `auth.users.raw_user_meta_data ->> 'locale'`. Le profil naît avec le compte, dans la même
-- transaction (`identity.profil_naissant`, 8 novembre 2026), dès qu'il a un nom OU une langue :
-- le premier courriel, envoyé aussitôt après, la lit déjà. Sans langue, la valeur par défaut de la
-- colonne s'applique, comme avant. La liste des langues n'est pas recopiée ici : l'API refuse une
-- langue inconnue (la liste du socle), et la contrainte de la colonne reste la dernière garde.
--
-- Les comptes déjà ouverts ne sont pas touchés : leur langue d'inscription n'a été gardée nulle
-- part, il n'y a rien à retrouver.
--
-- REJEU (R11) : `create or replace`, aucune donnée écrite.

begin;

create or replace function identity.profil_naissant()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, identity
as $$
declare
  v_locale text := nullif(btrim(new.raw_user_meta_data ->> 'locale'), '');
begin
  if coalesce(nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
              nullif(btrim(new.raw_user_meta_data ->> 'prenom'), ''),
              nullif(btrim(new.raw_user_meta_data ->> 'nom'), ''),
              v_locale) is null then
    return new;
  end if;
  insert into identity.profiles (user_id, display_name, prenom, nom)
  values (
    new.id,
    nullif(btrim(new.raw_user_meta_data ->> 'display_name'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'prenom'), ''),
    nullif(btrim(new.raw_user_meta_data ->> 'nom'), '')
  )
  on conflict (user_id) do nothing;
  if v_locale is not null then
    update identity.profiles set locale = v_locale where user_id = new.id;
  end if;
  return new;
end;
$$;

revoke all on function identity.profil_naissant() from public;

commit;
