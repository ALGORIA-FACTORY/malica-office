-- L'identifiant RNE aide la lecture à reconnaître le sens d'une pièce, sans rien bloquer
-- (décision du dirigeant, 12 décembre 2026).
--
-- POURQUOI. Le matricule fiscal est facultatif à l'inscription (recette du 14 novembre 2026,
-- point 3). Sans lui, le moteur ne connaît pas l'identité du dossier : il ne prouve jamais le
-- sens d'une pièce (achat ou vente), et chaque facture de la société repart vers la
-- confirmation ou le modèle. Or l'identifiant unique du Registre national des entreprises, le
-- noyau du matricule (« sept chiffres et la lettre de contrôle »), est connu de toute
-- entreprise dès sa création (loi n° 2018-52 du 29 octobre 2018, art. 14 : l'identifiant
-- fiscal est l'identifiant unique de l'entreprise). Le demander à côté du matricule, sans
-- l'exiger, rend au moteur la clé qu'il compare déjà (`packages/sudoku/src/identite.rs`).
--
-- CE QUE POSE CETTE MIGRATION.
--   1. `identity.organizations.identifiant_unique` : facultatif, SANS contrainte d'unicité.
--      Il ne remplace pas le matricule : la facturation, le paiement, l'unicité d'une société
--      et les contrôles du destinataire lisent toujours `legal_id`, et lui seul.
--   2. `public.organisation_identifiant_unique_poser(p_org, p_valeur)` : la porte. Le noyau
--      se tire de ce qui est tapé ou collé (« 1958330V », « 1958330 V », le matricule complet
--      « 1958330V/A/M/000 » avec des points, des tirets ou des espaces), à la longueur du noyau
--      que le pack déclare (`ref.identifiant_formats.noyau_chiffres`, R4). Rien n'est jamais
--      refusé : une écriture sans noyau ne s'enregistre pas et le dit (`avertissement =
--      'format'`) ; une lettre que la règle du pack ne retrouve pas s'enregistre et le dit
--      (`avertissement = 'lettre'`) — la lecture ne s'en servira pas.
--   3. `public.organizations_v` gagne la colonne, en dernier (mêmes colonnes avant, même ordre) :
--      la lecture la lit sous la RLS de la personne, comme le reste de la fiche.
--   4. Les étiquettes de l'identifiant unique (« RNE », « identifiant unique », « المعرف
--      الوحيد ») rejoignent celles du matricule (`ref.identifiant_formats.etiquettes`) : la
--      lecture les retire avant le matricule, comme « MF ».
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref` ; la vue se redéclare aux mêmes colonnes,
-- la nouvelle en dernier.

begin;

alter table identity.organizations
  add column identifiant_unique text check (identifiant_unique is null or length(identifiant_unique) between 1 and 32);

comment on column identity.organizations.identifiant_unique is
  'L''identifiant unique du Registre national des entreprises (noyau du matricule : chiffres et '
  'lettre de contrôle), facultatif et non unique. Il aide la lecture à reconnaître le sens quand '
  'le matricule manque ; rien d''autre ne le lit.';

create or replace function public.organisation_identifiant_unique_poser(p_org uuid, p_valeur text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_juridiction text;
  v_noyau       integer;
  v_compact     text;
  v_valeur      text;
  v_avant       text;
  v_attendue    text;
  v_lue         text;
  v_avert       text;
begin
  if not app.has_org_role(p_org, array['dirigeant', 'expert']) then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;

  select o.jurisdiction, o.identifiant_unique into v_juridiction, v_avant
    from identity.organizations o where o.id = p_org;
  select f.noyau_chiffres into v_noyau
    from ref.identifiant_formats f
   where f.jurisdiction = v_juridiction and f.kind = 'matricule_fiscal';

  v_compact := regexp_replace(upper(coalesce(p_valeur, '')), '[^0-9A-Z]', '', 'g');
  if v_compact = '' then
    v_valeur := null;
  elsif v_noyau is not null then
    v_valeur := substring(v_compact from format('^([0-9]{%s}[A-Z])', v_noyau));
    if v_valeur is null then
      -- Pas de noyau lisible : rien ne s'enregistre, l'inscription continue.
      return jsonb_build_object('id', p_org, 'identifiant_unique', v_avant, 'avertissement', 'format');
    end if;
  else
    return jsonb_build_object('id', p_org, 'identifiant_unique', v_avant, 'avertissement', 'format');
  end if;

  if v_valeur is not null then
    select l.attendue, l.lue into v_attendue, v_lue
      from app.lettre_de_controle_du_matricule(v_juridiction, v_valeur) l;
    if v_attendue is not null and v_attendue is distinct from v_lue then
      v_avert := 'lettre';
    end if;
  end if;

  update identity.organizations set identifiant_unique = v_valeur where id = p_org;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_org, auth.uid(), 'organization.updated', 'identity', 'organizations', p_org,
          jsonb_build_object('identifiant_unique',
                             jsonb_build_object('avant', v_avant, 'apres', v_valeur)));
  return jsonb_build_object('id', p_org, 'identifiant_unique', v_valeur, 'avertissement', v_avert);
end
$$;
comment on function public.organisation_identifiant_unique_poser(uuid, text) is
  'Pose (ou efface, avec null) l''identifiant unique RNE d''une organisation, pour ses dirigeants '
  'ou son expert. Ne refuse jamais une écriture : il avertit (format, lettre).';

alter function public.organisation_identifiant_unique_poser(uuid, text) owner to portier;
revoke all on function public.organisation_identifiant_unique_poser(uuid, text) from public, anon;
grant execute on function public.organisation_identifiant_unique_poser(uuid, text) to authenticated;

create or replace view public.organizations_v
  with (security_invoker = true) as
select id,
       kind,
       name,
       legal_id,
       jurisdiction,
       currency,
       validation_mode,
       created_by,
       created_at,
       updated_at,
       archived_at,
       archived_reason,
       adresse,
       identifiant_unique
  from identity.organizations;

update ref.identifiant_formats f
   set etiquettes = f.etiquettes || array(
         select e from unnest(array[
           '\bidentifiant\s*unique\b', '\bid\s*\.?\s*unique\b', '\br\s*\.?\s*n\s*\.?\s*e\b\.?',
           'المعرف\s*الوحيد']::text[]) e
          where e <> all (f.etiquettes))
 where f.kind = 'matricule_fiscal' and f.jurisdiction = 'TN';

commit;
