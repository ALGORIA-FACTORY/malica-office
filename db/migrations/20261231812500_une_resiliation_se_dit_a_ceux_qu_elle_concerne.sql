-- Une résiliation demandée, annulée ou appliquée se dit à ceux qu'elle concerne.
--
-- Un avis par acte, dans sa transaction, une fois : au titulaire (application et courriel, même quand le
-- geste est le sien : il garde une preuve), et à la comptabilité sous mandat, dans l'application seulement.

begin;

create function facturation.resiliation_dire(p_resiliation uuid, p_code text)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  r         record;
  c         record;
  v_devise  text;
  v_cle     text := p_code || ':' || p_resiliation::text;
  v_donnees jsonb;
begin
  -- Le même acte rejoué ne se redit pas.
  if notif.deja_dit(p_code, v_cle) then
    return;
  end if;
  select x.licence_id, x.effet_le, x.demandee_le, l.titulaire,
         facturation.societe_facturee(x.licence_id) as tenant, f.offre_code, f.offre_depuis
    into r
    from facturation.resiliations x
    join facturation.licences l on l.id = x.licence_id
    left join facturation.forfait_courant_v f on f.licence_id = x.licence_id
   where x.id = p_resiliation;
  -- Une licence que la tour solde sans société ni titulaire n'a personne à prévenir.
  if r.titulaire is null and r.tenant is null then
    return;
  end if;
  v_devise := (select o.currency from facturation.emetteurs em
                 join identity.organizations o on o.id = em.organisation_id
                where em.valide_des <= facturation.jour_de_la_plateforme()
                order by em.valide_des desc limit 1);
  v_donnees := jsonb_build_object(
    'offre', coalesce((ref.offre_a(r.offre_code, r.offre_depuis)).libelle, r.offre_code, ''),
    'demandee', to_char(r.demandee_le at time zone plateforme.fuseau_de_la_plateforme(), 'DD/MM/YYYY'),
    'effet', to_char(r.effet_le, 'DD/MM/YYYY'),
    'fin', to_char(r.effet_le - 1, 'DD/MM/YYYY'),
    -- Annulée, la résiliation rend l'échéance qu'elle avait prise pour terme.
    'echeance', to_char(r.effet_le, 'DD/MM/YYYY'),
    'solde', facturation.montant_en_texte(facturation.solde_crediteur(r.licence_id), v_devise),
    'devise', v_devise);
  perform notif.emettre(r.tenant, p_code, v_donnees, r.titulaire, v_cle, notif.fenetre_de('rappel_annuel'));
  for c in
    select e.cabinet_org_id as cabinet, (array_agg(o.id order by lo.rattachee_le, o.id))[1] as societe,
           string_agg(o.name, ', ' order by lo.rattachee_le, o.id) as client
      from facturation.licence_organisations lo
      join identity.organizations o on o.id = lo.tenant_id
      join identity.engagements e on e.pme_org_id = lo.tenant_id and e.status = 'actif'
     where lo.licence_id = r.licence_id
     group by e.cabinet_org_id
  loop
    perform notif.emettre_aux_experts(c.cabinet, p_code || '.cabinet',
      jsonb_build_object('client', c.client, 'pme_org_id', c.societe,
                         'effet', v_donnees -> 'effet', 'fin', v_donnees -> 'fin'),
      v_cle, notif.fenetre_de('rappel_annuel'));
  end loop;
end
$function$;
revoke all on function facturation.resiliation_dire(uuid, text) from public, anon, authenticated;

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

select pg_temp.corriger('facturation.resiliation_poser(uuid,uuid)',
$a$    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
  end if;$a$,
$b$    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = v_id;
    perform facturation.resiliation_dire(v_id, 'abonnement.resilie');
  else
    perform facturation.resiliation_dire(v_id, 'abonnement.resiliation_programmee');
  end if;$b$);
select pg_temp.corriger('fabrique.cycle_de_vie_du_jour(date)',
$a$    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = r.id;
$a$,
$b$    update facturation.resiliations set statut = 'appliquee', traitee_le = now() where id = r.id;
    perform facturation.resiliation_dire(r.id, 'abonnement.resilie');
$b$);
select pg_temp.corriger('public.abonnement_resiliation_annuler(uuid)',
$a$  return jsonb_build_object('annulee', true, 'effet_le', v_prog.effet_le);$a$,
$b$  perform facturation.resiliation_dire(v_prog.id, 'abonnement.resiliation_annulee');
  return jsonb_build_object('annulee', true, 'effet_le', v_prog.effet_le);$b$);

insert into notif.codes_transactionnels (code, categorie) values
  ('abonnement.resiliation_programmee', 'avis_de_service'),
  ('abonnement.resiliation_annulee', 'avis_de_service'),
  ('abonnement.resilie', 'avis_de_service');
insert into notif.diffusions (code, canal, gabarit, valid_from) values
  ('abonnement.resiliation_programmee', 'email', 'abonnement.resiliation_programmee', '2026-12-01'),
  ('abonnement.resiliation_annulee', 'email', 'abonnement.resiliation_annulee', '2026-12-01'),
  ('abonnement.resilie', 'email', 'abonnement.resilie', '2026-12-01');
insert into notif.gabarits (code, canal, locale, sujet, titre, corps, action_libelle, action_route, effective_from, ton) values
  ('abonnement.resiliation_programmee', 'app', 'fr', null, 'Votre résiliation est enregistrée', 'Votre dossier reste ouvert jusqu''au {{fin}} et se ferme le {{effet}}. Rien n''est remboursé. Vous pouvez annuler jusqu''à cette date.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee', 'email', 'fr', 'Malica Office — votre résiliation est enregistrée', 'Votre résiliation est enregistrée', 'Vous avez demandé la résiliation de votre abonnement {{offre}} le {{demandee}}. Elle prend effet le {{effet}} : le dernier jour où votre dossier est ouvert est le {{fin}}. La période payée n''est pas remboursée. Pour annuler la résiliation avant cette date, ouvrez votre abonnement. Avant la fermeture, pensez à télécharger vos documents et vos rapports depuis votre dossier. Vos factures restent consultables dans les réglages.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee', 'app', 'en', null, 'Your cancellation is recorded', 'Your file stays open until {{fin}} and closes on {{effet}}. Nothing is refunded. You can undo this until that date.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee', 'email', 'en', 'Malica Office — your cancellation is recorded', 'Your cancellation is recorded', 'You asked to cancel your {{offre}} subscription on {{demandee}}. It takes effect on {{effet}}: the last day your file is open is {{fin}}. The paid period is not refunded. To undo the cancellation before that date, open your subscription. Before your file closes, remember to download your documents and reports from it. Your invoices stay available in the settings.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee', 'app', 'ar', null, 'تم تسجيل إنهاء اشتراككم', 'يبقى ملفكم مفتوحًا إلى {{fin}} ويُغلق في {{effet}}. لا يُسترجع أي مبلغ. يمكنكم التراجع إلى ذلك التاريخ.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee', 'email', 'ar', 'Malica Office — تم تسجيل إنهاء اشتراككم', 'تم تسجيل إنهاء اشتراككم', 'طلبتم إنهاء اشتراككم {{offre}} في {{demandee}}. يسري الإنهاء في {{effet}}: آخر يوم يكون فيه ملفكم مفتوحًا هو {{fin}}. الفترة المدفوعة لا تُسترجع. للتراجع عن الإنهاء قبل هذا التاريخ، افتحوا اشتراككم. قبل الإغلاق، حمّلوا وثائقكم وتقاريركم من ملفكم. تبقى فواتيركم متاحة في الإعدادات.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_annulee', 'app', 'fr', null, 'Votre abonnement continue', 'La résiliation est annulée. Votre prochaine échéance est le {{echeance}}.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee', 'email', 'fr', 'Malica Office — votre abonnement continue', 'Votre abonnement continue', 'La résiliation de votre abonnement {{offre}} est annulée : votre dossier reste ouvert. Votre prochaine échéance est le {{echeance}}.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee', 'app', 'en', null, 'Your subscription continues', 'The cancellation is undone. Your next payment date is {{echeance}}.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee', 'email', 'en', 'Malica Office — your subscription continues', 'Your subscription continues', 'The cancellation of your {{offre}} subscription is undone: your file stays open. Your next payment date is {{echeance}}.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee', 'app', 'ar', null, 'اشتراككم مستمر', 'أُلغي طلب الإنهاء. موعد دفعكم القادم هو {{echeance}}.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee', 'email', 'ar', 'Malica Office — اشتراككم مستمر', 'اشتراككم مستمر', 'أُلغي طلب إنهاء اشتراككم {{offre}}: يبقى ملفكم مفتوحًا. موعد دفعكم القادم هو {{echeance}}.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'succes'),
  ('abonnement.resilie', 'app', 'fr', null, 'Votre abonnement est résilié', 'Votre dossier est fermé depuis le {{effet}}. Solde à vous rendre : {{solde}} {{devise}}. Vos données sont conservées.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resilie', 'email', 'fr', 'Malica Office — votre abonnement est résilié', 'Votre abonnement est résilié', 'Votre abonnement {{offre}} est résilié. Votre dossier est fermé depuis le {{effet}}. Solde à vous rendre : {{solde}} {{devise}}. Vos données sont conservées et vos factures restent consultables dans les réglages. Pour repartir, écrivez-nous depuis vos réglages.', 'Voir mon abonnement', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resilie', 'app', 'en', null, 'Your subscription is cancelled', 'Your file has been closed since {{effet}}. Balance to return to you: {{solde}} {{devise}}. Your data is kept.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resilie', 'email', 'en', 'Malica Office — your subscription is cancelled', 'Your subscription is cancelled', 'Your {{offre}} subscription is cancelled. Your file has been closed since {{effet}}. Balance to return to you: {{solde}} {{devise}}. Your data is kept and your invoices stay available in the settings. To start again, write to us from your settings.', 'View my subscription', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resilie', 'app', 'ar', null, 'تمّ إنهاء اشتراككم', 'ملفكم مغلق منذ {{effet}}. الرصيد الذي يُعاد إليكم: {{solde}} {{devise}}. بياناتكم محفوظة.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resilie', 'email', 'ar', 'Malica Office — تمّ إنهاء اشتراككم', 'تمّ إنهاء اشتراككم', 'تمّ إنهاء اشتراككم {{offre}}. ملفكم مغلق منذ {{effet}}. الرصيد الذي يُعاد إليكم: {{solde}} {{devise}}. بياناتكم محفوظة وتبقى فواتيركم متاحة في الإعدادات. للعودة، راسلونا من الإعدادات.', 'عرض اشتراكي', '/pme/reglages?page=abonnement', '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee.cabinet', 'app', 'fr', null, '{{client}} résilie son abonnement', 'Son dossier reste ouvert jusqu''au {{fin}}.', null, null, '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee.cabinet', 'app', 'en', null, '{{client}} is cancelling its subscription', 'Its file stays open until {{fin}}.', null, null, '2026-12-01', 'alerte'),
  ('abonnement.resiliation_programmee.cabinet', 'app', 'ar', null, '{{client}} ينهي اشتراكه', 'يبقى ملفه مفتوحًا إلى {{fin}}.', null, null, '2026-12-01', 'alerte'),
  ('abonnement.resiliation_annulee.cabinet', 'app', 'fr', null, '{{client}} garde son abonnement', 'La résiliation est annulée : son dossier reste ouvert.', null, null, '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee.cabinet', 'app', 'en', null, '{{client}} keeps its subscription', 'The cancellation is undone: its file stays open.', null, null, '2026-12-01', 'succes'),
  ('abonnement.resiliation_annulee.cabinet', 'app', 'ar', null, '{{client}} يحتفظ باشتراكه', 'أُلغي طلب الإنهاء: يبقى ملفه مفتوحًا.', null, null, '2026-12-01', 'succes'),
  ('abonnement.resilie.cabinet', 'app', 'fr', null, 'L''abonnement de {{client}} est résilié', 'Son dossier est fermé depuis le {{effet}}.', null, null, '2026-12-01', 'alerte'),
  ('abonnement.resilie.cabinet', 'app', 'en', null, 'The subscription of {{client}} is cancelled', 'Its file has been closed since {{effet}}.', null, null, '2026-12-01', 'alerte'),
  ('abonnement.resilie.cabinet', 'app', 'ar', null, 'تمّ إنهاء اشتراك {{client}}', 'ملفه مغلق منذ {{effet}}.', null, null, '2026-12-01', 'alerte');

commit;
