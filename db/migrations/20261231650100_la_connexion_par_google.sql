-- La connexion par Google (5 décembre 2026).
--
-- Un compte Malica peut s'ouvrir, ou se rejoindre, par Google. Google prouve l'adresse
-- (`email_verified`) et donne un identifiant stable de la personne (`sub`), qui ne change pas
-- quand l'adresse change chez Google. Cette table relie cet identifiant au compte.
--
-- Hors RLS, comme les autres tables de `auth` : seule l'API y lit et y écrit
-- (`apps/api/src/connexion-google.ts`). Une personne a au plus un lien par fournisseur, et un
-- identifiant de fournisseur ne mène qu'à un compte.
--
-- REJEU (R11) : rien n'écrit dans une donnée de référence.

begin;

create table auth.identites_externes (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  fournisseur text not null check (fournisseur in ('google')),
  sujet       text not null check (length(sujet) between 1 and 255),
  cree_le     timestamptz not null default now(),
  unique (fournisseur, sujet),
  unique (user_id, fournisseur)
);
comment on table auth.identites_externes is
  'Les comptes ouverts ou rejoints par un fournisseur d''identité (Google) : son identifiant stable de la personne (sub), relié au compte.';

revoke all on auth.identites_externes from public, anon, authenticated;
grant select, insert on auth.identites_externes to malica_api;

commit;
