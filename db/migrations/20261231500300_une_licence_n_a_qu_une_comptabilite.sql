-- Une licence est couverte par UNE comptabilité à la fois (règle de facturation simple du 28 novembre 2026 ;
-- revue R-08 / T2) : un accès par société, sur la licence de cette société, et jamais deux accès vivants
-- sur la même licence.
--
-- Le défaut. La contrainte ne portait que sur la SOCIÉTÉ (`acces_sans_chevauchement`, `acces_un_seul_vivant`,
-- `acces_un_seul_sortant`), et la garde de `acces_proposer` (« couvert_par_la_licence ») ne voit que les
-- accès déjà acceptés. Deux comptabilités pouvaient donc proposer, chacune sur une société d'une même
-- licence, avant toute réponse ; le titulaire acceptait les deux, `acces_repondre` n'ayant pas cette garde.
-- `periodes_v` additionne les bases des accès qui couvrent un jour (plafonnées par le prix total de la
-- licence) : la comptabilité payait deux bases pour une licence.
--
-- Le remède, en trois pièces, toutes au niveau de la base :
--   1. `acces_une_comptabilite_par_licence` : au plus un accès de comptabilité qui RESTE (accepté, actif ou
--      suspendu, dont la fin n'est pas demandée) par licence. L'accès qui s'en va (`fin_demandee_le` posé)
--      n'y compte pas : pendant un changement de comptabilité, l'ancienne part à la frontière de période
--      pendant que la nouvelle attend (D4), sur la même société, donc la même licence. Même chose pour
--      `acces_relayer` (changement d'offre : sortant + entrant) et pour la fin d'accès.
--   2. `acces_licence_sans_chevauchement` : deux accès de comptabilité de la même licence ne couvrent
--      jamais le même jour. C'est la garantie que `periodes_v` ne compte qu'une base de comptabilité par
--      licence, quel que soit l'écran ou la porte qui écrit. Deux périodes qui se suivent (la fin est
--      exclue : sortant jusqu'à la frontière, entrant dès la frontière) passent.
--   3. `acces_repondre` refuse l'acceptation d'un accès sur une licence déjà couverte, par un refus nommé
--      de la famille « couvert par la licence » (`refus.abonnement.couvert_par_la_licence.deja_une_comptabilite`,
--      traduit fr/en/ar dans le socle) AVANT toute écriture, et verrouille la licence le temps de la
--      vérification pour que deux acceptations simultanées ne passent pas toutes deux. Refuser une
--      proposition (« non ») passe toujours : elle n'ajoute aucune comptabilité.
--   4. `acces_proposer` lit « licence déjà couverte » par la même fonction que `acces_repondre` : une seule
--      définition. Seul écart avec son ancienne lecture : un accès SUSPENDU couvre la licence (il la
--      retient pour l'index ci-dessus), ce que l'ancienne garde oubliait ; la proposition qu'elle laissait
--      partir aurait été refusée à l'acceptation.
--
-- Les données existantes. Les deux contraintes ne se posent pas sur une base qui les viole : la migration
-- le DÉTECTE d'abord et s'arrête en nommant les licences, plutôt que de laisser PostgreSQL échouer à
-- demi-mot ou de corriger quoi que ce soit en silence. Une licence où deux comptabilités ont été payées en
-- même temps est une non-conformité de facturation : elle se régularise (avoir, remboursement, accès
-- terminé à sa vraie date) par un geste de l'exploitant, jamais en réécrivant l'histoire d'ici. Les
-- contraintes ne sont pas posées « pour l'avenir seulement » : un index unique ne se pose pas
-- partiellement dans le temps, et une exclusion `not valid` n'existe pas.
--
-- Rien d'autre ne change : `acces_relayer` et `acces_prendre_effet` gardent leur corps (le sortant y est
-- toujours terminé avant que l'entrant prenne effet, et sa frontière ne vient jamais après celle de l'entrant).

begin;

-- ---------------------------------------------------------------------------------------------
-- 0. Détecter avant de poser : aucune donnée n'est corrigée ici.
-- ---------------------------------------------------------------------------------------------

do $mig$
declare
  v_vivants     text;
  v_n_vivants   integer;
  v_chevauche   text;
  v_n_chevauche integer;
begin
  select count(*), string_agg(licence_id::text, ', ' order by licence_id)
    into v_n_vivants, v_vivants
    from (select a.licence_id
            from facturation.acces a
           where a.canal = 'cabinet' and a.licence_id is not null
             and a.statut in ('accepte', 'actif', 'suspendu') and a.fin_demandee_le is null
           group by a.licence_id
          having count(*) > 1
           order by a.licence_id) x;

  select count(*), string_agg(licence_id::text, ', ' order by licence_id)
    into v_n_chevauche, v_chevauche
    from (select distinct a1.licence_id
            from facturation.acces a1
            join facturation.acces a2
              on a2.licence_id = a1.licence_id and a2.id > a1.id
             and a2.canal = 'cabinet'
           where a1.canal = 'cabinet'
             and a1.effet_du is not null and a2.effet_du is not null
             and daterange(a1.effet_du, a1.effet_au, '[)') && daterange(a2.effet_du, a2.effet_au, '[)')
           order by a1.licence_id) x;

  if v_n_vivants > 0 or v_n_chevauche > 0 then
    raise exception
      'Une licence n''a qu''une comptabilité à la fois, et la base en tient déjà qui en ont deux. '
      'Régularisez d''abord ces licences (terminer l''accès en trop à sa vraie date, avoir ou '
      'remboursement de la base payée deux fois), puis rejouez cette migration. '
      'Licences avec plusieurs accès de comptabilité qui restent (%) : %. '
      'Licences dont deux accès de comptabilité couvrent le même jour (%) : %.',
      v_n_vivants, coalesce(v_vivants, 'aucune'),
      v_n_chevauche, coalesce(v_chevauche, 'aucune');
  end if;
end
$mig$;

-- ---------------------------------------------------------------------------------------------
-- 1. Les deux gardes de la licence.
-- ---------------------------------------------------------------------------------------------

create unique index acces_une_comptabilite_par_licence on facturation.acces (licence_id)
  where canal = 'cabinet' and statut in ('accepte', 'actif', 'suspendu') and fin_demandee_le is null;

alter table facturation.acces add constraint acces_licence_sans_chevauchement
  exclude using gist (
    licence_id with =,
    daterange(effet_du, effet_au, '[)') with &&
  ) where (canal = 'cabinet' and effet_du is not null);

comment on index facturation.acces_une_comptabilite_par_licence is
  'Une licence n''a qu''un accès de comptabilité qui reste (accepté, actif ou suspendu, fin non demandée). L''accès qui s''en va n''y compte pas : l''ancienne comptabilité part à la frontière pendant que la nouvelle attend.';
comment on constraint acces_licence_sans_chevauchement on facturation.acces is
  'Deux accès de comptabilité d''une même licence ne couvrent jamais le même jour : `periodes_v` ne compte qu''une base de comptabilité par licence. La fin est exclue de la période.';

-- ---------------------------------------------------------------------------------------------
-- 2. Le garde en fonction : une seule lecture de « cette licence est déjà couverte ».
-- ---------------------------------------------------------------------------------------------

-- Vrai si un accès de comptabilité, autre que `p_sauf`, reste sur la licence. Même définition que
-- l'index `acces_une_comptabilite_par_licence`.
create function facturation.licence_deja_couverte(p_licence uuid, p_sauf uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from facturation.acces a
     where a.licence_id = p_licence
       and a.canal = 'cabinet'
       and a.statut in ('accepte', 'actif', 'suspendu')
       and a.fin_demandee_le is null
       and a.id is distinct from p_sauf
  )
$$;
revoke all on function facturation.licence_deja_couverte(uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. `acces_repondre` : la garde, avant toute écriture.
-- ---------------------------------------------------------------------------------------------

-- Le corps est relu dans sa définition en vigueur (la dernière réécriture est 20261231398198, qui a déplacé
-- la lecture du jour après les gardes) et corrigé par remplacement de texte vérifié, comme le font
-- 20261231398170 et 20261231398198 : aucune définition n'est recopiée ici.
do $mig$
declare
  v_f    regprocedure := 'public.acces_repondre(uuid,boolean)'::regprocedure;
  v_def  text := pg_get_functiondef('public.acces_repondre(uuid,boolean)'::regprocedure);
  v_neuf text;
  v_ancre constant text :=
    E'    raise exception ''refus.licence.absente'' using errcode = ''P0002'';\n  end if;\n';
  v_garde constant text := v_ancre
    || E'  -- Une licence n''a qu''une comptabilité à la fois : accepter ici en ajouterait une seconde (le refus\n'
    || E'  -- « non » n''ajoute rien et passe toujours). La licence se verrouille le temps de la vérification :\n'
    || E'  -- deux acceptations simultanées sur deux sociétés de la même licence ne passent pas toutes deux.\n'
    || E'  if p_accepte then\n'
    || E'    perform 1 from facturation.licences where id = v_lic for update;\n'
    || E'    if facturation.licence_deja_couverte(v_lic, p_acces) then\n'
    || E'      raise exception ''refus.abonnement.couvert_par_la_licence.deja_une_comptabilite'' using errcode = ''check_violation'';\n'
    || E'    end if;\n'
    || E'  end if;\n';
begin
  if (length(v_def) - length(replace(v_def, v_ancre, ''))) / length(v_ancre) <> 1 then
    raise exception '% n''a pas la forme attendue : la garde « licence absente » est introuvable ou répétée', v_f;
  end if;
  v_neuf := replace(v_def, v_ancre, v_garde);
  if v_neuf = v_def or position('refus.abonnement.couvert_par_la_licence.deja_une_comptabilite' in v_neuf) = 0 then
    raise exception '% : la garde de la licence n''a pas été posée', v_f;
  end if;
  execute v_neuf;
  if position('refus.abonnement.couvert_par_la_licence.deja_une_comptabilite' in pg_get_functiondef(v_f)) = 0 then
    raise exception '% : la garde de la licence n''est pas en vigueur', v_f;
  end if;
end
$mig$;

-- ---------------------------------------------------------------------------------------------
-- 4. `acces_proposer` : la même lecture de « licence couverte ».
-- ---------------------------------------------------------------------------------------------

do $mig$
declare
  v_f    regprocedure := 'public.acces_proposer(uuid,uuid,text)'::regprocedure;
  v_def  text := pg_get_functiondef('public.acces_proposer(uuid,uuid,text)'::regprocedure);
  v_neuf text;
  v_ancien constant text :=
       E'  if exists (select 1 from facturation.licence_organisations lo\n'
    || E'               join facturation.acces a on a.licence_id = lo.licence_id\n'
    || E'              where lo.tenant_id = p_client and a.statut in (''accepte'', ''actif'')\n'
    || E'                and a.canal = ''cabinet'' and a.fin_demandee_le is null) then\n'
    || E'    raise exception ''refus.abonnement.couvert_par_la_licence''';
  v_garde constant text :=
       E'  if facturation.licence_deja_couverte(\n'
    || E'       (select lo.licence_id from facturation.licence_organisations lo where lo.tenant_id = p_client),\n'
    || E'       null) then\n'
    || E'    raise exception ''refus.abonnement.couvert_par_la_licence''';
begin
  if (length(v_def) - length(replace(v_def, v_ancien, ''))) / length(v_ancien) <> 1 then
    raise exception '% n''a pas la forme attendue : la garde « couvert par la licence » est introuvable ou répétée', v_f;
  end if;
  v_neuf := replace(v_def, v_ancien, v_garde);
  execute v_neuf;
  if position('facturation.licence_deja_couverte(' in pg_get_functiondef(v_f)) = 0 then
    raise exception '% : la lecture commune de la licence n''est pas en vigueur', v_f;
  end if;
end
$mig$;

commit;
