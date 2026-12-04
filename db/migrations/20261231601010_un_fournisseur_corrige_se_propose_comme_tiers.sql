-- A supplier corrected with the pencil is suggested as a tiers of its dossier.
--
-- ================================================================== POURQUOI
--
-- Décision du dirigeant (4 décembre 2026) : les corrections des utilisateurs apprennent au
-- moteur. Le moteur apprend déjà, sans IA, par le fichier des tiers du dossier : un fournisseur
-- inscrit (nom et matricule) a son nom et son matricule PROUVÉS sur ses pièces suivantes
-- (anneau 2, `nom_connu`). Mais une correction au crayon du nom de l'émetteur ne nourrissait pas
-- ce fichier : seul le comptable inscrivait un tiers, à la main.
--
-- ================================================================== CE QUI EST POSÉ
--
-- `public.tiers_suggeres(tenant)` : les fournisseurs d'un dossier que les pièces font
-- connaître et que le fichier des tiers ne porte pas encore. Un fournisseur est proposé quand
-- une PERSONNE a dit son nom (précision `issuer`, `app.emetteur_dit`) sur un achat dont la
-- lecture porte le matricule de l'émetteur, et qu'aucun tiers du dossier n'a ce matricule.
-- Rien ne s'écrit ici : la proposition préremplit le formulaire du comptable, qui choisit le
-- code et le compte collectif, et inscrit par la porte existante (`tiers_ouvrir`).
--
-- Lecture seule, `security invoker` : la RLS de `capture` et de `tiers` décide qui voit quoi
-- (le dossier, le cabinet mandaté). Le matricule se compare sans séparateurs ni casse.
--
-- REJEU (R11) : aucune donnée de référence écrite ; `create or replace`.

begin;

create or replace function public.tiers_suggeres(p_tenant uuid)
returns table (raison_sociale text, identifiant_fiscal text, pieces integer, derniere date)
language sql
stable
security invoker
set search_path = ''
as $$
  with lues as (
    select distinct on (p.id)
           p.id,
           p.created_at,
           app.emetteur_dit(p.id) as nom,
           nullif(btrim(x.payload -> 'references' ->> 'matricule_fiscal'), '') as matricule
      from capture.pieces p
      join capture.extractions x on x.piece_id = p.id
     where p.tenant_id = p_tenant
       and p.document_kind = 'facture_achat'
       and p.archivee_le is null
     order by p.id, x.created_at desc
  )
  select l.nom, upper(l.matricule), count(*)::integer, max(l.created_at)::date
    from lues l
   where l.nom is not null
     and l.matricule is not null
     and not exists (
           select 1 from tiers.auxiliaires t
            where t.tenant_id = p_tenant
              and upper(regexp_replace(coalesce(t.identifiant_fiscal, ''), '[^0-9A-Za-z]', '', 'g'))
                = upper(regexp_replace(l.matricule, '[^0-9A-Za-z]', '', 'g')))
   group by l.nom, upper(l.matricule)
   order by max(l.created_at) desc, l.nom
$$;

revoke all on function public.tiers_suggeres(uuid) from public, anon;
grant execute on function public.tiers_suggeres(uuid) to authenticated;

comment on function public.tiers_suggeres(uuid) is
  'Les fournisseurs qu''une personne a nommés au crayon sur un achat lu avec un matricule, '
  'et que le fichier des tiers du dossier ne porte pas encore : à proposer au comptable.';

commit;
