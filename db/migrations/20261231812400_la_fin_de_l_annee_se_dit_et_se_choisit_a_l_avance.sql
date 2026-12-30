-- Le titulaire est prévenu avant la fin de son année, et peut choisir de repartir pour un an.
--
-- Deux avis avant le terme, aux jours réglés dans `notif.preavis` : l'année finit, le mois suit, à tel
-- prix. « Repartir pour un an » enregistre un choix sans rien débiter : au terme, la période due est
-- l'année au lieu du mois, au prix, au taux et au timbre de ce jour-là. Le choix s'annule jusqu'au terme.
-- Sans choix, rien ne change : retour au mois. Aucune reconduction automatique.

begin;

create table facturation.annuels_a_repartir (
  id            uuid primary key default gen_random_uuid(),
  licence_id    uuid not null references facturation.licences (id),
  engagement_id uuid not null references facturation.engagements_annuels (id),
  choisi_par    uuid not null references auth.users (id),
  choisi_le     timestamptz not null default now(),
  annule_le     timestamptz
);
create unique index annuels_a_repartir_un_par_annee on facturation.annuels_a_repartir (engagement_id)
  where annule_le is null;
create index annuels_a_repartir_licence_idx on facturation.annuels_a_repartir (licence_id, choisi_le desc);
create index annuels_a_repartir_engagement_idx on facturation.annuels_a_repartir (engagement_id);
create index annuels_a_repartir_choisi_par_idx on facturation.annuels_a_repartir (choisi_par);
alter table facturation.annuels_a_repartir enable row level security;
alter table facturation.annuels_a_repartir force row level security;
create policy annuels_a_repartir_lire on facturation.annuels_a_repartir for select to authenticated
  using (facturation.titulaire_de(licence_id) or (select app.is_platform()));
grant select on facturation.annuels_a_repartir to authenticated;
comment on table facturation.annuels_a_repartir is
  'Le choix « Repartir pour un an » : au terme de cet engagement, la période due est l''année. Aucun débit.';

-- L'année qui court, si rien ne l'arrête avant son terme : ce que les avis, l'écran et la porte lisent.
create function facturation.annuel_a_son_terme(p_licence uuid, p_jour date)
 returns table(engagement_id uuid, terme date, offre text, choisi boolean, ouvert boolean)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select e.id, p.fin_effective,
         coalesce((select d.offre_code from facturation.descentes_programmees d
                    where d.licence_id = p_licence and d.statut = 'programmee'
                      and d.effet_le <= p.fin_effective),
                  (select c.offre_code from facturation.forfait_courant_v c where c.licence_id = p_licence)),
         exists (select 1 from facturation.annuels_a_repartir r
                  where r.engagement_id = e.id and r.annule_le is null),
         coalesce((public.abonnement_reglage() ->> 'annuel_ouvert')::boolean, false)
    from facturation.periode_effective(p_licence, p_jour) p
    cross join lateral facturation.annuel_de(p_licence, p_jour) e
    join facturation.licences l on l.id = p_licence and l.statut = 'active'
   where p.annuelle and e.id is not null and p.fin_effective = e.au + 1
     and not exists (select 1 from facturation.resiliations r
                      where r.licence_id = p_licence and r.statut = 'programmee')
     -- La comptabilité paiera tout, ou des jours sont offerts à la suite : le terme ne demande rien.
     and facturation.offert_a_la_suite(p_licence, p.fin_effective, p_jour) = p.fin_effective
     and exists (select 1 from facturation.part_du_titulaire_le(p_licence, p.fin_effective))
$function$;
revoke all on function facturation.annuel_a_son_terme(uuid, date) from public, anon, authenticated;

-- Les deux prix du terme, par le devis même qui sera demandé ce jour-là.
create function facturation.prix_au_terme(p_licence uuid, p_terme date, p_offre text)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  select jsonb_build_object('mensuel', m.d ->> 'ttc', 'annuel', a.d ->> 'ttc', 'devise', m.d ->> 'devise')
    from (select facturation.devis_de_periode(p_licence, 'renouvellement', p_terme,
                   jsonb_build_object('ancre', p_terme, 'offre', p_offre)) as d) m
    cross join (select facturation.devis_de_periode(p_licence, 'renouvellement', p_terme,
                   jsonb_build_object('ancre', p_terme, 'offre', p_offre, 'annuel', true)) as d) a
$function$;
revoke all on function facturation.prix_au_terme(uuid, date, text) from public, anon, authenticated;

create function public.mon_terme_annuel(p_tenant uuid default null)
 returns jsonb
 language sql
 stable security definer
 set search_path to ''
as $function$
  -- Vide : pas propriétaire principal, pas d'année en cours, ou rien à choisir à son terme.
  select jsonb_build_object('fin', t.terme - 1, 'offre', t.offre, 'choisi', t.choisi, 'ouvert', t.ouvert,
                            'annoncer', t.terme - notif.preavis_exige('abonnement.terme')
                                        <= facturation.jour_de_la_plateforme_ou_null())
         || facturation.prix_au_terme(l.id, t.terme, t.offre)
    from (select facturation.ma_licence(p_tenant) as id) l
    cross join lateral facturation.annuel_a_son_terme(l.id, facturation.jour_de_la_plateforme_ou_null()) t
   where facturation.titulaire_de(l.id)
$function$;
revoke all on function public.mon_terme_annuel(uuid) from public, anon;
grant execute on function public.mon_terme_annuel(uuid) to authenticated;
comment on function public.mon_terme_annuel(uuid) is
  'La fin de l''année en cours, les deux prix qui suivent, et le choix de repartir pour un an.';

create function public.annuel_repartir(p_tenant uuid, p_oui boolean)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_licence uuid := facturation.ma_licence(p_tenant);
  t         record;
begin
  if v_licence is null or not facturation.titulaire_de(v_licence) then
    raise exception 'refus.reserve.proprietaire_principal' using errcode = '42501';
  end if;
  if p_oui is null then
    raise exception 'refus.saisie.incomplete' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('facturation.licence:' || v_licence::text, 0));
  if exists (select 1 from facturation.resiliations r
              where r.licence_id = v_licence and r.statut = 'programmee') then
    raise exception 'refus.annuel.resiliation_programmee' using errcode = 'check_violation';
  end if;
  select * into t from facturation.annuel_a_son_terme(v_licence, facturation.jour_de_la_plateforme());
  if t.engagement_id is null then
    raise exception 'refus.annuel.rien_a_repartir' using errcode = 'check_violation';
  end if;
  if p_oui and not t.ouvert then
    raise exception '%', app.refus_avec_valeurs('refus.annuel.ferme', 'motif', 'annuel_ferme')
      using errcode = 'check_violation';
  end if;
  if p_oui = t.choisi then
    return jsonb_build_object('choisi', t.choisi, 'le', t.terme);
  end if;
  if p_oui then
    insert into facturation.annuels_a_repartir (licence_id, engagement_id, choisi_par)
    values (v_licence, t.engagement_id, auth.uid());
  else
    update facturation.annuels_a_repartir set annule_le = now()
     where engagement_id = t.engagement_id and annule_le is null;
  end if;
  insert into audit.event_log (tenant_id, actor, action, object_schema, object_table, object_id, payload)
  values (coalesce(p_tenant, facturation.societe_facturee(v_licence)), auth.uid(),
          case when p_oui then 'abonnement.annee_a_repartir' else 'abonnement.annee_a_repartir_annulee' end,
          'facturation', 'engagements_annuels', t.engagement_id, jsonb_build_object('le', t.terme));
  return jsonb_build_object('choisi', p_oui, 'le', t.terme);
end
$function$;
revoke all on function public.annuel_repartir(uuid, boolean) from public, anon;
grant execute on function public.annuel_repartir(uuid, boolean) to authenticated;
comment on function public.annuel_repartir(uuid, boolean) is
  'Repartir pour un an au terme de l''année, ou revenir sur ce choix. Rien n''est débité.';

create or replace function pg_temp.corriger(p_fonction regprocedure, variadic p_textes text[])
 returns void
 language plpgsql
as $f$
declare
  v_def text := pg_get_functiondef(p_fonction);
  i     integer;
begin
  for i in 1 .. array_length(p_textes, 1) by 2 loop
    if position(p_textes[i] in v_def) = 0 then
      raise exception '% n''a pas la forme attendue : %', p_fonction, left(p_textes[i], 60);
    end if;
    v_def := replace(v_def, p_textes[i], p_textes[i + 1]);
  end loop;
  execute v_def;
end $f$;

-- Au terme, l'année choisie est la période due.
select pg_temp.corriger('facturation.periode_due(uuid,date)',
$a$      return jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', v_ancre);$a$,
$b$      return jsonb_strip_nulls(jsonb_build_object('cause', 'renouvellement', 'le', f, 'ancre', v_ancre,
        'annuel', case when e.annuelle and f = e.fin_effective
                        and coalesce((public.abonnement_reglage() ->> 'annuel_ouvert')::boolean, false)
                        and exists (select 1 from facturation.facture_annuels fa
                                      join facturation.annuels_a_repartir r on r.engagement_id = fa.engagement_id
                                     where fa.facture_id = e.facture_id and r.annule_le is null)
                       then true end));$b$);
select pg_temp.corriger('facturation.du_a_payer(uuid,date,uuid)',
$a$'offre', v_due ->> 'offre')$a$,
$b$'offre', v_due ->> 'offre',
                                            'annuel', v_due -> 'annuel')$b$);

-- ---------------------------------------------------------------- les avis
insert into notif.preavis (code, jours, valid_from) values
  ('abonnement.terme', 30, '2026-12-01'),
  ('abonnement.terme.rappel', 7, '2026-12-01');

select pg_temp.corriger('notif.prevenir_les_abonnements()',
$a$  -- La comptabilité et son relevé impayé (D11)$a$,
$b$  -- La fin de l'année payée : un premier avis, puis un rappel. La fenêtre du premier manquée, le rappel seul.
  for r in
    select l.id as licence_id, l.titulaire, facturation.societe_facturee(l.id) as tenant,
           t.engagement_id, t.terme, t.offre, t.ouvert,
           facturation.prix_au_terme(l.id, t.terme, t.offre) as prix
      from facturation.licences l
      cross join lateral facturation.annuel_a_son_terme(l.id, (select plateforme.jour_de_la_plateforme())) t
     where l.titulaire is not null and not t.choisi
       and t.terme - greatest(notif.preavis_exige('abonnement.terme'),
                              notif.preavis_exige('abonnement.terme.rappel'))
           <= (select plateforme.jour_de_la_plateforme())
  loop
    v_code := case when r.terme - notif.preavis_exige('abonnement.terme.rappel')
                        <= (select plateforme.jour_de_la_plateforme())
                   then 'abonnement.terme.rappel' else 'abonnement.terme' end;
    v_cle := 'annuel:' || r.engagement_id::text || ':' || v_code;
    -- L'année fermée par la tour ne se propose pas : l'avis dit seulement le passage au mois.
    v_code := case when r.ouvert then v_code else 'abonnement.terme_au_mois' end;
    continue when notif.deja_dit(v_code, v_cle);
    perform notif.emettre(r.tenant, v_code,
      jsonb_build_object('offre', coalesce((ref.offre_a(r.offre, r.terme)).libelle, r.offre),
                         'fin', to_char(r.terme - 1, 'DD/MM/YYYY'),
                         'mensuel', facturation.montant_en_texte((r.prix ->> 'mensuel')::numeric, r.prix ->> 'devise'),
                         'annuel', facturation.montant_en_texte((r.prix ->> 'annuel')::numeric, r.prix ->> 'devise'),
                         'devise', r.prix ->> 'devise'),
      r.titulaire, v_cle, notif.fenetre_de('rappel_annuel'));
    v_n := v_n + 1;
  end loop;
  -- La comptabilité et son relevé impayé (D11)$b$);

insert into notif.codes_transactionnels (code, categorie) values
  ('abonnement.terme', 'avis_de_service'),
  ('abonnement.terme.rappel', 'avis_de_service'),
  ('abonnement.terme_au_mois', 'avis_de_service');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('abonnement.terme', 'email', 'abonnement.terme', '2026-12-01'),
  ('abonnement.terme.rappel', 'email', 'abonnement.terme.rappel', '2026-12-01'),
  ('abonnement.terme_au_mois', 'email', 'abonnement.terme_au_mois', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('abonnement.terme', 'app', 'fr', null, 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour garder l''année à {{annuel}} {{devise}} TTC, choisissez Repartir pour un an.', 'Repartir pour un an', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme', 'email', 'fr', 'Malica Office — votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour garder l''année à {{annuel}} {{devise}} TTC, choisissez Repartir pour un an. Rien n''est débité maintenant : la demande de paiement vient à la fin de l''année en cours. Pour arrêter, choisissez Résilier dans votre abonnement.', 'Repartir pour un an', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme', 'app', 'en', null, 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To keep the year at {{annuel}} {{devise}} incl. tax, choose Go for another year.', 'Go for another year', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme', 'email', 'en', 'Malica Office — your {{offre}} year ends soon', 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To keep the year at {{annuel}} {{devise}} incl. tax, choose Go for another year. Nothing is charged now: the payment request comes at the end of the current year. To stop, choose Cancel in your subscription.', 'Go for another year', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme', 'app', 'ar', null, 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. للاحتفاظ بالسنة بسعر {{annuel}} {{devise}} باعتبار الأداءات، اختاروا التجديد لسنة.', 'التجديد لسنة', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme', 'email', 'ar', 'Malica Office — سنتكم {{offre}} تنتهي قريبًا', 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. للاحتفاظ بالسنة بسعر {{annuel}} {{devise}} باعتبار الأداءات، اختاروا التجديد لسنة. لا يُخصم أي مبلغ الآن: يأتي طلب الدفع عند نهاية السنة الجارية. لإيقاف الاشتراك، اختاروا إنهاء الاشتراك في صفحة اشتراككم.', 'التجديد لسنة', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme.rappel', 'app', 'fr', null, 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour garder l''année à {{annuel}} {{devise}} TTC, choisissez Repartir pour un an.', 'Repartir pour un an', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme.rappel', 'email', 'fr', 'Malica Office — votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour garder l''année à {{annuel}} {{devise}} TTC, choisissez Repartir pour un an. Rien n''est débité maintenant : la demande de paiement vient à la fin de l''année en cours. Pour arrêter, choisissez Résilier dans votre abonnement.', 'Repartir pour un an', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme.rappel', 'app', 'en', null, 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To keep the year at {{annuel}} {{devise}} incl. tax, choose Go for another year.', 'Go for another year', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme.rappel', 'email', 'en', 'Malica Office — your {{offre}} year ends soon', 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To keep the year at {{annuel}} {{devise}} incl. tax, choose Go for another year. Nothing is charged now: the payment request comes at the end of the current year. To stop, choose Cancel in your subscription.', 'Go for another year', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme.rappel', 'app', 'ar', null, 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. للاحتفاظ بالسنة بسعر {{annuel}} {{devise}} باعتبار الأداءات، اختاروا التجديد لسنة.', 'التجديد لسنة', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme.rappel', 'email', 'ar', 'Malica Office — سنتكم {{offre}} تنتهي قريبًا', 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. للاحتفاظ بالسنة بسعر {{annuel}} {{devise}} باعتبار الأداءات، اختاروا التجديد لسنة. لا يُخصم أي مبلغ الآن: يأتي طلب الدفع عند نهاية السنة الجارية. لإيقاف الاشتراك، اختاروا إنهاء الاشتراك في صفحة اشتراككم.', 'التجديد لسنة', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.terme_au_mois', 'app', 'fr', null, 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour arrêter, choisissez Résilier dans votre abonnement.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme_au_mois', 'email', 'fr', 'Malica Office — votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine bientôt', 'Votre année {{offre}} se termine le {{fin}}. Ensuite, vous passez au mois : {{mensuel}} {{devise}} TTC. Pour arrêter, choisissez Résilier dans votre abonnement.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme_au_mois', 'app', 'en', null, 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To stop, choose Cancel in your subscription.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme_au_mois', 'email', 'en', 'Malica Office — your {{offre}} year ends soon', 'Your {{offre}} year ends soon', 'Your {{offre}} year ends on {{fin}}. After that you go monthly: {{mensuel}} {{devise}} incl. tax. To stop, choose Cancel in your subscription.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme_au_mois', 'app', 'ar', null, 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. لإيقاف الاشتراك، اختاروا إنهاء الاشتراك في صفحة اشتراككم.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours'),
  ('abonnement.terme_au_mois', 'email', 'ar', 'Malica Office — سنتكم {{offre}} تنتهي قريبًا', 'سنتكم {{offre}} تنتهي قريبًا', 'تنتهي سنتكم {{offre}} في {{fin}}. بعدها تنتقلون إلى الدفع الشهري: {{mensuel}} {{devise}} باعتبار الأداءات. لإيقاف الاشتراك، اختاروا إنهاء الاشتراك في صفحة اشتراككم.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'en_cours');

commit;
