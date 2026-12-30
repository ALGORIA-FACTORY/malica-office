-- Les libellés arabes suivent les mots des textes tunisiens.
--
-- Les acomptes provisionnels sont « الأقساط الاحتياطية » (CIRPPIS, art. 51) ; « تسبقة » dit une avance.
-- Le seuil d'immobilisation se nommait d'un mot qui ne veut pas dire immobiliser, et le nom de Malica
-- s'écrivait de deux façons. La lecture retenue pour le seuil dit ce que Malica fait, sans renvoyer
-- la question.
--
-- Textes seulement : aucune règle ne change.

begin;

update ref.labels l set value = x.value
  from (values
    ('fiscal_obligation', 'ACOMPTE_PM', 'ar', 'الأقساط الاحتياطية (3 أقساط)'),
    ('fiscal_obligation', 'ACOMPTE_PP', 'ar', 'الأقساط الاحتياطية (3 أقساط)'),
    ('fiscal_obligation', 'ACOMPTE_PP_ARTISANS', 'ar', 'الأقساط الاحتياطية للحرفيين (قسطان)'),
    ('reglage_comptable', 'immobilisation.seuil', 'ar', 'عتبة الأصول الثابتة (دون الأداء القابل للطرح)'),
    ('reglage_sujet_incertain', 'immobilisation', 'fr', 'L''article ne dit pas si le seuil se compare HT ou TTC. Lecture retenue : hors TVA récupérable, donc TTC quand la TVA ne se déduit pas.'),
    ('reglage_sujet_incertain', 'immobilisation', 'en', 'The article does not say whether the threshold is compared excluding or including VAT. Reading applied: excluding recoverable VAT, so including VAT when it cannot be deducted.'),
    ('reglage_sujet_incertain', 'immobilisation', 'ar', 'لا يحدد الفصل هل تُقارن العتبة دون أداء أم بكامل الأداء. القراءة المعتمدة: دون الأداء القابل للطرح، أي بكامل الأداء إذا كان غير قابل للطرح.')
  ) x (ns, key, locale, value)
 where l.ns = x.ns and l.key = x.key and l.locale = x.locale;

update ref.labels set value = replace(value, 'مليكة', 'ماليكا')
 where locale = 'ar' and value like '%مليكة%';

commit;
