-- La société donne son téléphone à l'inscription, avec l'indicatif de son pays, et il est
-- exigé (décision du dirigeant, 21 décembre 2026, sur la maquette « Votre société »).
--
-- POURQUOI. Une société inscrite n'avait aucun numéro où la joindre : seul le profil de la
-- personne portait un téléphone (`identity.profiles.phone`). Le numéro de la société se
-- demande sur la page « Votre société » et sur « Ajouter une société », avec son pays.
--
-- CE QUE POSE CETTE MIGRATION.
--   1. `ref.indicatifs_telephoniques` : un pays, son indicatif, la longueur et le motif du
--      numéro national, le préfixe national à retirer (« 0 » en France, rien en Tunisie, et
--      rien en Italie ni en Côte d'Ivoire, où le 0 fait partie du numéro), le découpage
--      d'affichage, un exemple, une zone (`bceao`), et la source de chaque règle. Les règles
--      ont été relues le 21 décembre 2026 sur les plans nationaux publiés par l'UIT
--      (rubrique T0202) : `verification = 'plan_uit'`. Sept pays n'y ont pas de plan lisible
--      ou complet (Algérie, Libye, Belgique, Pays-Bas, Italie, Irlande, Royaume-Uni) : leur
--      règle vient de libphonenumber, et la ligne le dit (`verification = 'a_valider'`).
--      Rien n'est bloqué pour autant : un numéro bien formé selon cette règle est accepté.
--   2. `identity.organizations.telephone` (E.164, « +21671234567 ») et `telephone_pays` (le
--      pays choisi, clé vers le référentiel), posés ensemble ou pas du tout. Ils restent
--      nullables : les sociétés inscrites avant cette migration n'en ont pas, et l'exiger
--      d'elles se fera par l'écran, pas par une valeur inventée.
--   3. `public.telephone_examiner(pays, saisie)` : la SEULE règle. Elle lit ce qui est tapé
--      ou collé (« 20 123 456 », « +216 20 123 456 », « 00216… », « 06 12 34 56 78 »),
--      retire l'indicatif et le préfixe national, contrôle longueur et début, et rend le
--      numéro E.164 ou la raison du refus. L'écran l'appelle pour dire l'état du champ ; la
--      porte l'appelle pour écrire. Le contrôle dit « bien formé », pas « attribué ».
--   4. `public.organisation_telephone_poser(org, pays, saisie)` : la porte, aux dirigeants et
--      à l'expert. Elle refuse une saisie vide ou mal formée (le téléphone est exigé), et
--      journalise le changement. Le dépôt l'appelle dans la transaction de création : une
--      société créée par l'application a toujours son téléphone.
--   5. `public.organizations_v` gagne les deux colonnes, en dernier.
--
-- REJEU (R11) : les dates de source sont des littéraux ; aucune horloge n'écrit dans `ref`.

begin;

create table ref.indicatifs_telephoniques (
  pays             text primary key check (pays ~ '^[A-Z]{2}$'),
  indicatif        text not null check (indicatif ~ '^[1-9][0-9]{0,2}$'),
  longueur_min     smallint not null check (longueur_min between 4 and 14),
  longueur_max     smallint not null check (longueur_max between longueur_min and 14),
  motif_national   text not null check (length(motif_national) > 0),
  prefixe_national text check (prefixe_national ~ '^[0-9]$'),
  groupes          smallint[] not null check (cardinality(groupes) > 0),
  exemple          text not null,
  zone             text check (zone in ('bceao')),
  verification     text not null check (verification in ('plan_uit', 'a_valider')),
  source           text not null check (length(btrim(source)) > 0),
  source_date      date
);

comment on table ref.indicatifs_telephoniques is
  'Le plan de numérotation de chaque pays proposé pour le téléphone d''une société : indicatif, '
  'longueur et motif du numéro national (sans indicatif ni préfixe national), préfixe national '
  'à retirer, découpage d''affichage, exemple, zone, et la source de la règle. Lu par '
  'public.telephone_examiner, seule règle du numéro.';
comment on column ref.indicatifs_telephoniques.verification is
  'plan_uit : la règle a été relue sur le plan national publié par l''UIT (T0202). a_valider : '
  'elle vient de libphonenumber, faute de plan lisible ou complet à l''UIT ; à relire sur le plan '
  'du régulateur.';

alter table ref.indicatifs_telephoniques enable row level security;
alter table ref.indicatifs_telephoniques force row level security;
create policy ref_indicatifs_telephoniques_sel on ref.indicatifs_telephoniques
  for select to authenticated using (true);
grant select on ref.indicatifs_telephoniques to authenticated;

insert into ref.indicatifs_telephoniques
  (pays, indicatif, longueur_min, longueur_max, motif_national, prefixe_national, groupes,
   exemple, zone, verification, source, source_date)
values
  ('TN', '216', 8, 8, '[2-57-9]\d{7}', null, '{2,3,3}', '20 123 456', null, 'plan_uit', 'UIT T02020000D5 (communication du 28/09/2015)', date '2015-11-13'),
  ('SN', '221', 9, 9, '(?:[378]\d|93)\d{7}', null, '{2,3,2,2}', '77 123 45 67', 'bceao', 'plan_uit', 'UIT T02020000B8', date '2023-11-29'),
  ('DZ', '213', 8, 9, '(?:[1-4]|[5-79]\d|80)\d{7}', '0', '{3,2,2,2}', '551 23 45 67', null, 'a_valider', 'libphonenumber (aucun PDF à l''UIT, ARPCE)', null),
  ('MA', '212', 9, 9, '[5-8]\d{8}', '0', '{3,3,3}', '612 345 678', null, 'plan_uit', 'UIT T0202000090 (communication du 13/07/2026)', date '2026-08-13'),
  ('LY', '218', 9, 9, '[2-9]\d{8}', '0', '{2,3,4}', '91 234 5678', null, 'a_valider', 'libphonenumber (aucun PDF à l''UIT)', null),
  ('FR', '33', 9, 9, '[1-9]\d{8}', '0', '{1,2,2,2,2}', '6 12 34 56 78', null, 'plan_uit', 'UIT T020200004A (communications Arcep du 03/12/2025 et du 16/04/2026)', date '2026-06-12'),
  ('BE', '32', 8, 9, '4\d{8}|[1-9]\d{7}', '0', '{3,2,2,2}', '470 12 34 56', null, 'a_valider', 'libphonenumber (aucun PDF à l''UIT, IBPT)', null),
  ('CI', '225', 10, 10, '(?:0[157]|2[157])\d{8}', null, '{2,2,2,2,2}', '07 12 34 56 78', 'bceao', 'plan_uit', 'UIT T0202000031 (10 chiffres depuis le 31/01/2021)', date '2021-01-14'),
  ('ML', '223', 8, 8, '[24-9]\d{7}', null, '{2,2,2,2}', '76 12 34 56', 'bceao', 'plan_uit', 'UIT T0202000083 (communication du 06/03/2018)', date '2018-04-27'),
  ('MR', '222', 8, 8, '800\d{5}|[2-4]\d{7}', null, '{2,2,2,2}', '22 12 34 56', null, 'plan_uit', 'UIT T0202000087 (communication du 30/06/2010)', date '2010-08-03'),
  ('BJ', '229', 10, 10, '01\d{8}', null, '{2,2,2,2,2}', '01 97 12 34 56', 'bceao', 'plan_uit', 'UIT T0202000017 (10 chiffres, préfixe 01, depuis le 30/11/2024)', date '2024-06-14'),
  ('BF', '226', 8, 8, '[025-7]\d{7}', null, '{2,2,2,2}', '70 12 34 56', 'bceao', 'plan_uit', 'UIT T0202000021 (communication du 04/05/2023)', date '2023-06-20'),
  ('GW', '245', 9, 9, '44\d{7}|9[5-7]\d{7}', null, '{3,3,3}', '955 012 345', 'bceao', 'plan_uit', 'UIT T020200005C (communication du 29/10/2022)', date '2022-12-13'),
  ('NE', '227', 8, 8, '[2789]\d{7}', null, '{2,2,2,2}', '93 12 34 56', 'bceao', 'plan_uit', 'UIT T020200009B (communication du 28/10/2020)', date '2020-12-14'),
  ('TG', '228', 8, 8, '[279]\d{7}', null, '{2,2,2,2}', '90 12 34 56', 'bceao', 'plan_uit', 'UIT T02020000D1 (communication du 11/01/2021)', date '2021-02-25'),
  ('IT', '39', 6, 12, '0\d{5,11}|1\d{8,10}|3(?:[0-8]\d{7,10}|9\d{7,8})|(?:43|55|70)\d{8}|8\d{5}(?:\d{2,4})?', null, '{3,3,5}', '312 345 6789', null, 'a_valider', 'libphonenumber (plan UIT T020200006B de 2012, AGCOM)', date '2012-08-21'),
  ('DE', '49', 5, 13, '[2579]\d{5,14}|490[579]\d{1,4}|49(?:01|[34]0|69|8\d)\d\d?|49(?:0[468]|37|49|60|7[089]|9\d)\d{1,3}|49(?:0[023]|2[024-9]|3[2-689]|7[1-7])\d{1,8}|(?:1|[368]\d|4[0-8])\d{3,13}|49(?:[15]\d|2[13]|31|[46][1-8])\d{1,9}', '0', '{3,4,6}', '151 2345 6789', null, 'plan_uit', 'UIT T0202000051 (communication BNetzA du 08/08/2025)', date '2025-09-29'),
  ('NL', '31', 9, 11, '(?:[124-7]\d\d|3(?:[02-9]\d|1[0-8]))\d{6}|8\d{6,9}|9\d{6,10}|1\d{4,5}', '0', '{1,2,2,2,2}', '6 12 34 56 78', null, 'a_valider', 'libphonenumber (aucun PDF à l''UIT, ACM)', null),
  ('LU', '352', 4, 11, '35[013-9]\d{4,8}|6(?:[0-79]\d|8[02-9])\d{6}|35\d{2,4}|(?:[2457-9]\d|3[0-46-9])\d{2,9}', null, '{3,3,5}', '621 123 456', null, 'plan_uit', 'UIT T020200007D (communication ILR du 11/11/2026, série 681 fermée)', date '2026-12-14'),
  ('IE', '353', 7, 10, '(?:1\d|[2569])\d{6,8}|4\d{6,9}|7\d{8}|8[0-79]\d{7,8}', '0', '{2,3,4}', '85 123 4567', null, 'a_valider', 'UIT T0202000068 (2018, mobile non décrit) et libphonenumber', date '2018-09-10'),
  ('GB', '44', 9, 10, '(?:[1-35]\d|7[0-57-9]|[89]\d)\d{8}|[18]\d{8}|8\d{6}', '0', '{4,6}', '7400 123456', null, 'a_valider', 'UIT T02020000DD (Ofcom, 13/01/2025 ; mobile seulement, fixe selon libphonenumber)', date '2025-02-28');

alter table identity.organizations
  add column telephone text check (telephone ~ '^\+[1-9][0-9]{6,14}$'),
  add column telephone_pays text references ref.indicatifs_telephoniques (pays),
  add constraint organizations_telephone_et_pays_ensemble
    check ((telephone is null) = (telephone_pays is null));
create index organizations_telephone_pays_fk_idx on identity.organizations (telephone_pays);

comment on column identity.organizations.telephone is
  'Le téléphone de la société, au format international E.164 (« +21671234567 »). Exigé à la '
  'création par l''application (organisation_telephone_poser) ; vide pour les sociétés '
  'inscrites avant le 21 décembre 2026.';
comment on column identity.organizations.telephone_pays is
  'Le pays choisi pour le téléphone (ref.indicatifs_telephoniques), posé avec lui.';

create function public.telephone_examiner(p_pays text, p_saisie text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  r          ref.indicatifs_telephoniques;
  v_brut     text := btrim(coalesce(p_saisie, ''));
  v_chiffres text;
begin
  select * into r from ref.indicatifs_telephoniques i
   where i.pays = upper(btrim(coalesce(p_pays, '')));
  if not found then
    return jsonb_build_object('raison', 'pays');
  end if;
  if v_brut !~ '[0-9]' then
    return jsonb_build_object('raison', 'requis', 'pays', r.pays);
  end if;

  v_chiffres := regexp_replace(v_brut, '[^0-9]', '', 'g');
  if v_brut ~ '^(\+|00)' then
    -- Un numéro collé au format international : son indicatif doit être celui du pays choisi.
    if v_brut ~ '^00' then
      v_chiffres := substr(v_chiffres, 3);
    end if;
    if left(v_chiffres, length(r.indicatif)) <> r.indicatif then
      return jsonb_build_object('raison', 'indicatif', 'pays', r.pays, 'indicatif', r.indicatif);
    end if;
    v_chiffres := substr(v_chiffres, length(r.indicatif) + 1);
  elsif length(v_chiffres) > r.longueur_max
        and left(v_chiffres, length(r.indicatif)) = r.indicatif then
    -- L'indicatif tapé sans « + » : « 21620123456 ».
    v_chiffres := substr(v_chiffres, length(r.indicatif) + 1);
  end if;
  if r.prefixe_national is not null
     and left(v_chiffres, length(r.prefixe_national)) = r.prefixe_national then
    v_chiffres := substr(v_chiffres, length(r.prefixe_national) + 1);
  end if;

  if length(v_chiffres) not between r.longueur_min and r.longueur_max then
    return jsonb_build_object('raison', 'longueur', 'pays', r.pays, 'national', v_chiffres,
                              'min', r.longueur_min, 'max', r.longueur_max);
  end if;
  if v_chiffres !~ ('^(?:' || r.motif_national || ')$') then
    return jsonb_build_object('raison', 'debut', 'pays', r.pays, 'national', v_chiffres,
                              'exemple', r.exemple);
  end if;
  return jsonb_build_object('raison', null, 'pays', r.pays, 'national', v_chiffres,
                            'e164', '+' || r.indicatif || v_chiffres);
end
$$;
comment on function public.telephone_examiner(text, text) is
  'La seule règle du téléphone d''une société : rend le numéro E.164 (e164) ou la raison du refus '
  '(requis, pays, indicatif, longueur, debut). Ne dit pas si le numéro est attribué.';
revoke all on function public.telephone_examiner(text, text) from public, anon;
grant execute on function public.telephone_examiner(text, text) to authenticated;

create function public.organisation_telephone_poser(p_org uuid, p_pays text, p_saisie text)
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
     set telephone = v_examen ->> 'e164', telephone_pays = v_examen ->> 'pays'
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
comment on function public.organisation_telephone_poser(uuid, text, text) is
  'Pose le téléphone d''une organisation (E.164 et pays), pour ses dirigeants ou son expert. '
  'Refuse une saisie vide ou mal formée : le téléphone de la société est exigé.';

alter function public.organisation_telephone_poser(uuid, text, text) owner to portier;
revoke all on function public.organisation_telephone_poser(uuid, text, text) from public, anon;
grant execute on function public.organisation_telephone_poser(uuid, text, text) to authenticated;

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
       telephone_pays
  from identity.organizations;

commit;
