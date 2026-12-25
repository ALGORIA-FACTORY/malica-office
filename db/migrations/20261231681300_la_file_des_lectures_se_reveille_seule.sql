-- ======================================================================
--  La file des lectures se réveille seule.
--
--  POURQUOI. Un travail de lecture n'était pris qu'à la demande d'un membre du
--  dossier. Après une panne passagère (repli) ou un redémarrage (abandon), il
--  redevenait prenable, et personne ne le prenait : la pièce attendait le
--  prochain dépôt de la société.
--
--  CE QUE CE FICHIER POSE.
--    1. Trois réglages de la file, au référentiel (aucun n'est dans le code) ;
--    2. `fabrique.reglages_de_la_file()` : ces réglages, ou un refus (R4) ;
--    3. `fabrique.files_a_reveiller()` : quelles files ont une lecture prenable,
--       et QUI l'a demandée.
--  Les deux fonctions sont à l'ordonnanceur de l'API seul (`malica_api`, avant
--  d'endosser `authenticated`), comme `fabrique.dossiers_a_relire`. Elles ne
--  prennent rien et n'ouvrent aucune pièce : la lecture se fait ensuite sous
--  l'identité de la personne qui l'a demandée, par `fabrique.travail_prendre`,
--  sous la RLS (R6). Le relecteur de nuit reste borné à la relecture.
-- ======================================================================

begin;

insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
select p.id, v.code, v.valeur, v.fondement, date '2026-01-01'
  from ref.jurisdiction_packs p
 cross join (values
   ('lecture.file.balayage_s', 30,
    'Convention technique de la file des lectures (pas une règle fiscale) — secondes entre deux '
    'balayages : une lecture dont le repli ou l''abandon est passé repart sans nouveau dépôt.'),
   ('lecture.file.lectures_simultanees', 4,
    'Convention technique de la file des lectures (pas une règle fiscale) — lectures de fond menées '
    'à la fois par un serveur, toutes sociétés confondues ; au-delà, chaque société attend son tour.'),
   ('lecture.file.arret_s', 6,
    'Convention technique de la file des lectures (pas une règle fiscale) — secondes laissées aux '
    'lectures en cours à l''arrêt du serveur, avant de les rendre à la file. À garder sous le délai '
    'd''arrêt du conteneur (10 s par défaut).')
 ) as v(code, valeur, fondement)
 where p.jurisdiction = 'TN' and p.version = '2026.1'
on conflict (pack_version_id, code, valid_from) do nothing;

create function fabrique.reglages_de_la_file()
returns table (balayage_s numeric, lectures_simultanees numeric, arret_s numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select max(l.value_num) filter (where l.code = 'lecture.file.balayage_s'),
         max(l.value_num) filter (where l.code = 'lecture.file.lectures_simultanees'),
         max(l.value_num) filter (where l.code = 'lecture.file.arret_s')
    into balayage_s, lectures_simultanees, arret_s
    from (select distinct on (s.code) s.code, s.value_num
            from ref.socle_params s
           where s.code like 'lecture.file.%'
             and s.valid_from <= current_date
             and (s.valid_to is null or s.valid_to >= current_date)
           order by s.code, s.valid_from desc) l;
  -- Un réglage absent ou nul se dit : le serveur ne suppose aucune cadence (R4).
  if balayage_s is null or balayage_s < 1
     or lectures_simultanees is null or lectures_simultanees < 1
     or arret_s is null or arret_s < 0 then
    raise exception '%', app.refus_avec_valeurs('refus.referentiel.incomplet', 'manque', 'lecture.file')
      using errcode = 'no_data_found';
  end if;
  return next;
end
$$;

comment on function fabrique.reglages_de_la_file() is
  'Les réglages de la file des lectures : cadence du balayage, lectures menées à la fois par un '
  'serveur, délai d''arrêt. Lève si l''un manque.';

/*
 * Une ligne par (dossier, demandeur) qui a au moins une lecture prenable, la
 * plus ancienne d'abord. Un travail fini est écarté avant de calculer son état :
 * la file garde tous les travaux passés, le balayage n'a pas à les juger.
 * Écartés aussi : la société ou la pièce archivée, et le demandeur qui n'est plus
 * membre — la RLS lui refuserait la prise. Ce dernier travail reste prenable par
 * tout membre qui lit la pièce, à sa prochaine demande.
 */
create function fabrique.files_a_reveiller()
returns table (tenant_id uuid, demandeur uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select t.tenant_id, t.demande_par
    from fabrique.travaux t
    join identity.organizations o on o.id = t.tenant_id and o.archived_at is null
    join capture.pieces p on p.id = t.piece_id and p.archivee_le is null
    join lateral (select e.prenable
                    from fabrique.etat_des_travaux_v e
                   where e.travail_id = t.id) etat on etat.prenable
   where t.nature = 'lecture_piece'
     and not exists (select 1 from fabrique.travail_faits f
                      where f.travail_id = t.id
                        and f.nature in ('termine', 'refus_metier', 'erreur_technique'))
     and exists (select 1 from identity.memberships m
                  where m.tenant_id = t.tenant_id and m.user_id = t.demande_par)
   group by t.tenant_id, t.demande_par
   order by min(t.demande_le)
$$;

comment on function fabrique.files_a_reveiller() is
  'Les files où une lecture est prenable, avec la personne qui l''a demandée : ce que le balayage '
  'de l''API réveille. Réservée à l''ordonnanceur ; ne prend rien, n''ouvre aucune pièce.';

revoke all on function fabrique.reglages_de_la_file() from public, anon, authenticated;
revoke all on function fabrique.files_a_reveiller() from public, anon, authenticated;
grant execute on function fabrique.reglages_de_la_file() to malica_api;
grant execute on function fabrique.files_a_reveiller() to malica_api;

commit;
