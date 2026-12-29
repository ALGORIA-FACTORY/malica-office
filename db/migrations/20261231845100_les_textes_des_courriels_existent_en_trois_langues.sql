-- Chaque texte de notification et de courriel existe en français, en anglais et en arabe.
--
-- Constat du 29 décembre 2026 : quatre gabarits n'existaient qu'en français, et six libellés faits
-- d'un seul jeton n'avaient ni ligne anglaise ni ligne arabe. L'arabe des courriels disait aussi
-- « عقد » pour le mandat, que l'application nomme « تكليف ».
--
-- Tout entre par de nouvelles lignes datées : une version déjà partie ne se réécrit pas (R7), et
-- la date est un littéral (R11). L'action et le ton sont ceux du gabarit français en vigueur.
-- L'arabe et l'anglais restent à relire par une personne dont c'est la langue.

begin;

-- --- 1. Les quatre gabarits en français seul -----------------------------------------------------

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select n.code, n.canal, n.locale, n.sujet, n.titre, n.corps, n.action_libelle,
       fr.action_route, fr.ton, date '2026-12-29'
  from (values
    ('invitation.recue', 'email', 'en',
     '{{invitant}} invites you to join {{societe}}', '{{invitant}} invites you to {{societe}}',
     'You will have access to the documents of {{societe}}. Your personal space stays private: nobody else can see it.',
     'Accept the invitation'),
    ('invitation.recue', 'email', 'ar',
     '{{invitant}} يدعوكم إلى الانضمام إلى {{societe}}', '{{invitant}} يدعوكم إلى {{societe}}',
     'ستتمكنون من الاطلاع على مستندات {{societe}}. أما فضاؤكم الشخصي فلا يطّلع عليه أحد.',
     'قبول الدعوة'),
    ('cabinet.a_repondu', 'push', 'en', null, '{{cabinet}} has replied', '{{resume}}', 'Read the reply'),
    ('cabinet.a_repondu', 'push', 'ar', null, 'ردّ من {{cabinet}}', '{{resume}}', 'قراءة الرد'),
    ('echeance.approche', 'push', 'en', null, 'This month''s VAT: filing due on {{date}}',
     'Unread documents left: {{pieces}}. I can read them now if you wish.', 'See my documents'),
    ('echeance.approche', 'push', 'ar', null,
     'الأداء على القيمة المضافة لهذا الشهر: الإيداع يوم {{date}}',
     'عدد المستندات غير المقروءة: {{pieces}}. يمكنني قراءتها الآن إن أردتم.', 'عرض مستنداتي'),
    ('piece.a_valider', 'push', 'en', null, '{{auteur}} is waiting for your approval',
     'Documents ready to go to the accounting firm: {{pieces}}.', 'Approve them'),
    ('piece.a_valider', 'push', 'ar', null, '{{auteur}} ينتظر تأكيدكم',
     'عدد المستندات الجاهزة للإرسال إلى المكتب: {{pieces}}.', 'تأكيدها')
  ) as n (code, canal, locale, sujet, titre, corps, action_libelle)
  join lateral (select g.action_route, g.ton
                  from notif.gabarits g
                 where g.code = n.code and g.canal = n.canal and g.locale = 'fr'
                   and g.effective_from <= date '2026-12-29'
                 order by g.effective_from desc
                 limit 1) fr on true;

-- --- 2. Les libellés faits d'un seul jeton ---------------------------------------------------------

insert into notif.libelles_courriel (cle, locale, texte, effective_from)
select fr.cle, l.locale, fr.texte, date '2026-12-29'
  from (select distinct on (x.cle) x.cle, x.texte
          from notif.libelles_courriel x
         where x.locale = 'fr' and x.effective_from <= date '2026-12-29'
           and x.cle in ('valeur.offre', 'valeur.cabinet', 'valeur.client', 'valeur.email',
                         'carte.passage.avant', 'carte.passage.offre')
         order by x.cle, x.effective_from desc) fr
 cross join (values ('en'), ('ar')) as l (locale);

-- --- 3. L'arabe : le mandat se dit « تكليف », et ce qui vaut est « ساري المفعول » --------------------

insert into notif.libelles_courriel (cle, locale, texte, effective_from) values
  ('donnee.mandat', 'ar', 'التكليف', date '2026-12-29'),
  ('etiquette.mandat', 'ar', 'التكليف', date '2026-12-29'),
  ('etiquette.demandeMandat', 'ar', 'طلب تكليف', date '2026-12-29'),
  ('mandat.actifDesAccord', 'ar', 'ساري المفعول فور موافقتكم', date '2026-12-29'),
  ('invitation.comptabilite.apercu', 'ar', 'اقبلوا التكليف: يصبح ساريًا فورًا.', date '2026-12-29'),
  ('invitation.comptabilite.apercuSansFrais', 'ar', 'اقبلوا التكليف: يصبح ساريًا فورًا. لا شيء يُفوتر عليكم.', date '2026-12-29');

insert into notif.gabarits
  (code, canal, locale, sujet, titre, corps, action_libelle, action_route, ton, effective_from)
select n.code, 'email', 'ar', g.sujet, coalesce(n.titre, g.titre), n.corps, g.action_libelle,
       g.action_route, g.ton, date '2026-12-29'
  from (values
    ('mandat.propose', 'اقتُرح تكليف بمسك المحاسبة',
     'يقترح {{cabinet}} مسك محاسبتكم. اقبلوا التكليف أو ارفضوه من Malica.'),
    ('mandat.accepte', 'قُبل التكليف',
     'قُبل التكليف بمسك المحاسبة بين {{client}} و{{cabinet}}. صار الملف في عهدة هذه المحاسبة.'),
    ('mandat.refuse', 'رُفض التكليف', 'رُفض اقتراح التكليف بين {{client}} و{{cabinet}}.'),
    ('mandat.revoque', 'انتهى التكليف', 'انتهى التكليف بين {{client}} و{{cabinet}}.'),
    ('mandat.succede', null, 'أُسندت محاسبة الملف إلى محاسبة أخرى، وينتهي التكليف السابق.')
  ) as n (code, titre, corps)
  join lateral (select x.*
                  from notif.gabarits x
                 where x.code = n.code and x.canal = 'email' and x.locale = 'ar'
                   and x.effective_from <= date '2026-12-29'
                 order by x.effective_from desc
                 limit 1) g on true;

commit;
