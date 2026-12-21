-- Le téléphone de la société devient obligatoire en base (décision du dirigeant, 21 décembre 2026).
--
-- POURQUOI. La migration 20261231671700 l'a exigé à la création par l'application, mais laissé
-- les colonnes nullables : les sociétés pilote inscrites avant n'en avaient pas. Le dirigeant
-- tranche : un numéro générique pour elles, que leurs utilisateurs changent depuis les Réglages.
--
-- CE QUE FAIT CETTE MIGRATION.
--   1. `ref.indicatifs_telephoniques.provisoire_par_defaut` : le pays dont l'exemple sert de
--      numéro provisoire quand la juridiction de la société n'est pas au référentiel (une
--      seule ligne, la Tunisie). Le numéro générique est l'exemple du pays, jamais un littéral
--      du code (R4).
--   2. `identity.organizations.telephone_a_confirmer` : vrai tant que le numéro est provisoire.
--      Le bandeau des écrans de la société le demande à son dirigeant ; la porte
--      `organisation_telephone_poser` le remet à faux.
--   3. `identity.telephone_provisoire` (avant insertion) : une société créée sans téléphone
--      reçoit l'exemple de sa juridiction, à confirmer. Ce sont les chemins qui ne le demandent
--      pas encore (le cabinet qui ouvre le dossier d'un client, les jeux d'essai) ; l'arrivée et
--      « Ajouter une société » posent le vrai numéro dans la même transaction.
--   4. Rattrapage des sociétés existantes, puis NOT NULL sur `telephone` et `telephone_pays`.
--   5. `public.organizations_v` gagne `telephone_a_confirmer`, en dernier.
--
-- RISQUE CONNU. L'exemple d'un pays a la forme d'un vrai numéro (il vient du plan de
-- numérotation) : il peut appartenir à quelqu'un. Rien ne l'appelle ni ne lui écrit tant
-- qu'il est à confirmer ; tout envoi futur vers le téléphone d'une société doit l'exclure.
--
-- REJEU (R11) : aucune horloge n'écrit dans `ref`.

begin;

alter table ref.indicatifs_telephoniques
  add column provisoire_par_defaut boolean not null default false;
create unique index indicatifs_telephoniques_un_seul_provisoire_par_defaut
  on ref.indicatifs_telephoniques (provisoire_par_defaut) where provisoire_par_defaut;
update ref.indicatifs_telephoniques set provisoire_par_defaut = true where pays = 'TN';
comment on column ref.indicatifs_telephoniques.provisoire_par_defaut is
  'Le pays dont l''exemple sert de téléphone provisoire à une société dont la juridiction n''est '
  'pas au référentiel. Une seule ligne.';

alter table identity.organizations
  add column telephone_a_confirmer boolean not null default false;
comment on column identity.organizations.telephone_a_confirmer is
  'Vrai tant que le téléphone est le numéro générique posé faute de numéro (sociétés pilote '
  'inscrites avant le 21 décembre 2026, dossier ouvert par un cabinet) ; la porte '
  'organisation_telephone_poser le remet à faux.';

-- Le numéro provisoire d'une juridiction : l'exemple de son pays, sinon celui du pays par défaut.
create function identity.telephone_provisoire_de(p_juridiction text)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select public.telephone_examiner(i.pays, i.exemple)
    from ref.indicatifs_telephoniques i
   where i.pays = p_juridiction or i.provisoire_par_defaut
   order by i.pays = p_juridiction desc
   limit 1
$$;

create function identity.telephone_provisoire()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_examen jsonb;
begin
  if new.telephone is null then
    v_examen := identity.telephone_provisoire_de(new.jurisdiction);
    new.telephone := v_examen ->> 'e164';
    new.telephone_pays := v_examen ->> 'pays';
    new.telephone_a_confirmer := true;
  end if;
  return new;
end
$$;
create trigger organizations_telephone_provisoire
  before insert on identity.organizations
  for each row execute function identity.telephone_provisoire();

-- Rattrapage : une société archivée reçoit aussi son numéro ; ni l'archive ni l'horodatage
-- ne se déclenchent pour une écriture de structure.
alter table identity.organizations disable trigger une_societe_archivee_ne_s_ecrit_plus;
alter table identity.organizations disable trigger organizations_touch;
update identity.organizations o
   set telephone = p.examen ->> 'e164',
       telephone_pays = p.examen ->> 'pays',
       telephone_a_confirmer = true
  from (select id, identity.telephone_provisoire_de(jurisdiction) as examen
          from identity.organizations where telephone is null) p
 where o.id = p.id;
alter table identity.organizations enable trigger organizations_touch;
alter table identity.organizations enable trigger une_societe_archivee_ne_s_ecrit_plus;

alter table identity.organizations
  alter column telephone set not null,
  alter column telephone_pays set not null;
comment on column identity.organizations.telephone is
  'Le téléphone de la société, au format international E.164 (« +21671234567 »). Obligatoire ; '
  'provisoire tant que telephone_a_confirmer est vrai.';

create or replace function public.organisation_telephone_poser(p_org uuid, p_pays text, p_saisie text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_examen     jsonb;
  v_avant      text;
  v_avant_pays text;
begin
  if not app.has_org_role(p_org, array['dirigeant', 'expert']) then
    raise exception 'refus.introuvable.organisation' using errcode = '42501';
  end if;

  v_examen := public.telephone_examiner(p_pays, p_saisie);
  case v_examen ->> 'raison'
    when 'requis' then
      raise exception 'refus.telephone.requis' using errcode = '22023';
    when 'pays' then
      raise exception 'refus.telephone.pays' using errcode = '22023';
    when 'indicatif' then
      raise exception '%', app.refus_avec_valeurs('refus.telephone.indicatif',
                                                  'indicatif', v_examen ->> 'indicatif')
        using errcode = '22023';
    when 'longueur' then
      if v_examen ->> 'min' = v_examen ->> 'max' then
        raise exception '%', app.refus_avec_valeurs('refus.telephone.longueur',
                                                    'chiffres', v_examen ->> 'min')
          using errcode = '22023';
      end if;
      raise exception '%', app.refus_avec_valeurs('refus.telephone.longueur_plage',
                                                  'min', v_examen ->> 'min',
                                                  'max', v_examen ->> 'max')
        using errcode = '22023';
    when 'debut' then
      raise exception '%', app.refus_avec_valeurs('refus.telephone.debut',
                                                  'exemple', v_examen ->> 'exemple')
        using errcode = '22023';
    else
      null;
  end case;

  select o.telephone, o.telephone_pays into v_avant, v_avant_pays
    from identity.organizations o where o.id = p_org;
  update identity.organizations
     set telephone = v_examen ->> 'e164',
         telephone_pays = v_examen ->> 'pays',
         telephone_a_confirmer = false
   where id = p_org;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (p_org, auth.uid(), 'organization.updated', 'identity', 'organizations', p_org,
          jsonb_build_object('telephone',
                             jsonb_build_object('avant', v_avant, 'apres', v_examen ->> 'e164',
                                                'pays_avant', v_avant_pays,
                                                'pays_apres', v_examen ->> 'pays')));
  return jsonb_build_object('id', p_org, 'telephone', v_examen ->> 'e164',
                            'telephonePays', v_examen ->> 'pays');
end
$$;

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
       identifiant_unique,
       telephone,
       telephone_pays,
       telephone_a_confirmer
  from identity.organizations;

commit;
