/** Ce que le jugement d'une pièce dit au cabinet, en arabe (`messages-jugement.ts`). */
import type { MessagesDuJugement } from "./messages-jugement.ts";

export const arJugement: MessagesDuJugement = {
  "jugement.constat.total": "مجموعان مطبوعان يتناقضان: {detail}. للتثبت.",
  "jugement.constat.lettres": "المبلغ بالحروف يناقض المجموع بالأرقام: {detail}. للتثبت.",
  "jugement.constat.lignes": "مجموع الأسطر المقروءة لا يساوي المجموع دون الأداء: {detail}. للتثبت.",
  "jugement.constat.lignes_non_lues": "لم يُقرأ أي سطر، والمجموع دون الأداء هو {detail}. للتثبت.",
  "jugement.constat.non_repris": "مبلغ مطبوع تحت المجموع ولم يُدرج في القيد: {detail}. للتثبت.",
  "jugement.constat.non_controle": "تعذّر إجراء التدقيق الآلي: تُقارَن كل قيمة بالمستند.",
  "jugement.m.base_du_pied":
    "أساس السطر «{ligne}» غير مقروء، واعتُمد الأساس الوارد في أسفل الفاتورة",
  "jugement.m.ht_absent": "مبلغ دون الأداء غير موجود: لا يمكن التثبت من الفاتورة",
  "jugement.m.negatifs": "المبالغ مطبوعة بالسالب: إشعار دائن تسجّله المحاسبة",
  "jugement.m.total_non_lu": "تعذّرت قراءة المجموع المطبوع «{total}»",
  "jugement.m.droit_non_cite": "مبلغ معلوم خارج الأداء على القيمة المضافة غير مذكور",
  "jugement.m.illisible": "مبلغ غير مقروء «{montant}»",
  "jugement.m.chiffres_arabes": "مبلغ بالأرقام المشرقية لا يؤكده شيء «{montant}»: للإدخال",
  "jugement.m.ambigu": "مبلغ ملتبس ولا شيء للتثبت منه: لا يمكن تخمين طريقة كتابة الأرقام",
  "jugement.m.unique_non_verifiee": "قراءة واحدة غير مؤكدة",
  "jugement.m.unique_sans_total":
    "قراءة واحدة غير مؤكدة: لا المجموع ولا الأداء على القيمة المضافة مطبوعان",
  "jugement.m.timbre_compris":
    "المبلغ المطبوع دون الأداء يشمل المبالغ الأخرى (الطابع): استُنتج منه الأساس الخاضع للأداء، ويؤكده الأداء والمجموع المطبوعان",
  "jugement.m.timbre_compris_tva":
    "المبلغ المطبوع دون الأداء يشمل المبالغ الأخرى (الطابع): استُنتج منه الأساس الخاضع للأداء، ويؤكده الأداء المطبوع",
  "jugement.m.ttc_avant_timbre":
    "المجموع المطبوع يسبق المبالغ الأخرى (الطابع): المبلغ المستحق يضيفها إليه",
  "jugement.m.incoherent":
    "لا قراءة تحقق Σ المبلغ دون الأداء × (1 + النسبة) + المبالغ الأخرى = المجموع",
  "jugement.m.incoherent_tva":
    "لا قراءة تحقق Σ المبلغ دون الأداء × (1 + النسبة) + المبالغ الأخرى = المجموع ولا الأداء المطبوع",
  "jugement.m.echelle":
    "تعذّر حسم الوحدة: المبالغ تستقيم بالدينار وبالمليم معًا، ويلزم مبلغ معروف الوحدة (الطابع أو الأداء)",
  "jugement.m.plusieurs": "عدة قراءات مختلفة تستقيم مع الفاتورة",
  "jugement.m.deduite": "قيمة غير مقروءة استُنتجت من المبالغ المطبوعة وتؤكدها الفاتورة",
  "jugement.m.unique_verifiee": "قراءة واحدة تؤكدها الفاتورة",
  "jugement.m.ancree":
    "طريقة كتابة الأرقام حسمها حساب الفاتورة، والوحدة ثبّتها معلوم محدد في الإعدادات",
  "jugement.m.tranchee": "طريقة كتابة الأرقام حسمها حساب الفاتورة",
  "jugement.m.assiette_ajoutee": "المعاليم الخاضعة للأداء تدخل في أساس الأداء على القيمة المضافة",
  "jugement.m.assiette_comprise":
    "الأساس المطبوع هو أساس الأداء شاملًا المعاليم الخاضعة له: المبلغ دون الأداء هو الباقي",
  "jugement.m.convention":
    "حُسم حسب فاصل الكسور المعتمد للعملة: المبالغ تستقيم أيضًا إذا قُرئت بالطريقة الإنجليزية",
  "jugement.m.convention_echelle": "الوحدة حُسمت فقط حسب فاصل الكسور المعتمد للعملة",
  "jugement.m.devises_plusieurs": "عدة عملات مطبوعة: {devises}",
  "jugement.m.devise_contredite": "العملة المطبوعة ({imprimee}) ≠ العملة المقروءة ({lue})",
  "jugement.m.devise_inconnue": "العملة «{devise}» غير معروفة في المرجع",
  "jugement.m.taux_non_lus": "نسبة الأداء للتحديد: لم يُقرأ الأساس والأداء والمجموع كلها",
  "jugement.m.taux_aucun": "نسبة الأداء للتحديد: لا نسبة معمول بها في {date} تستقيم مع الفاتورة",
  "jugement.m.taux_plusieurs": "نسبة الأداء للتحديد: {codes} أو خليط من النسب",
  "jugement.m.taux_dit": "النسبة {code} هي التي أدخلها الشخص",
  "jugement.m.taux_mention": "النسبة {code} تحددها العبارة المطبوعة «{mention}»",
  "jugement.m.taux_deduit": "النسبة {code} استُنتجت من الأداء والأساس المطبوعين",
  "jugement.m.taux_des_lignes": "نسب الأسطر التي بلا رمز استُنتجت من الأداء والمجموع المطبوعين",
  "jugement.m.partage_aucun":
    "نسبة الأداء للتحديد: لا توزيع للنسب المعمول بها في {date} على الأسطر التي بلا رمز يستقيم مع الأداء والمجموع المطبوعين",
  "jugement.m.partage_plusieurs":
    "نسبة الأداء للتحديد: عدة توزيعات للنسب على الأسطر التي بلا رمز تستقيم مع الأداء والمجموع المطبوعين",
  "jugement.m.taux_inconnu": "النسبة «{code}» غير معروفة في الإعدادات في {date}",
  "jugement.f.valeur": "{champ} = {valeur} ({formule})",
  "jugement.f.tva_du_net":
    "الأداء = الصافي + الخصم من المورد − المبلغ دون الأداء − المعاليم، يؤكده المبلغ دون الأداء × النسبة",
  "jugement.f.tva_du_ttc":
    "الأداء = المجموع − المبلغ دون الأداء − المعاليم، يؤكده المبلغ دون الأداء × النسبة",
  "jugement.f.tva_nulle": "الأداء = المجموع − المبلغ دون الأداء − المعاليم",
  "jugement.f.base_du_net": "الأساس = الصافي + الخصم من المورد − المعاليم (نسبة صفر)",
  "jugement.f.base_du_ttc": "الأساس = المجموع − المعاليم (نسبة صفر)",
  "jugement.f.base_sans_droit": "الأساس = المجموع (نسبة صفر، دون معاليم)",
  "jugement.f.base_du_pied":
    "الأساس = المبلغ دون الأداء في الأسفل − بقية الأسس، يؤكده الأداء والمجموع",
  "jugement.f.droit":
    "المعلوم = المجموع − المبلغ دون الأداء − الأداء، ويساوي المبلغ المحدد في الإعدادات",
  "jugement.f.taux_dit":
    "النسبة = الأداء ÷ المبلغ دون الأداء: {codes} تستقيم مع الفاتورة في {date}؛ وأدخل الشخص {code}",
  "jugement.f.taux_mention":
    "النسبة = الأداء ÷ المبلغ دون الأداء: {codes} تستقيم مع الفاتورة في {date}؛ والعبارة المطبوعة «{mention}» تحدد {code}",
  "jugement.f.taux_seul":
    "النسبة = الأداء ÷ المبلغ دون الأداء: النسبة الوحيدة المعمول بها في {date} التي تستقيم مع الفاتورة ولا يعطيها أي خليط من بقية النسب",
  "jugement.f.taux_de_la_ligne":
    "نسبة السطر: التوزيع الوحيد للنسب المعمول بها في {date} على الأسطر التي بلا رمز الذي يستقيم مع الأداء والمجموع المطبوعين",
  "jugement.c.sans_objet": "غير معني: الوثيقة قُرئت على أنها «{grille}» وليست فاتورة.",
  "jugement.c.avoir_non_ventile": "إشعار دائن: تسجّله المحاسبة (مبالغه غير موزعة حسب النسب).",
  "jugement.c.avoir_negatif": "إشعار دائن: تسجّله المحاسبة (المبالغ مطبوعة بالسالب).",
  "jugement.c.deduit": "مستنتج وغير مقروء: {valeurs}. للتثبت.",
  "jugement.c.total_en_lettres":
    "المجموع مأخوذ من المبلغ بالحروف «{total}»: المجموع بالأرقام غير مقروء؛ والمبالغ المعتمدة يؤكد بعضها بعضًا: {raison}. للتثبت على الوثيقة.",
  "jugement.c.total_non_lu":
    "تعذّرت قراءة المجموع المطبوع «{total}»؛ والمبالغ المعتمدة يؤكد بعضها بعضًا: {raison}.",
  "jugement.c.base_du_pied": "الأساس مأخوذ من أسفل الفاتورة: السطر «{ligne}» غير مقروء. للتثبت.",
  "jugement.c.droits_hors_assiette":
    "الأداء المطبوع غير محتسب على {droits}، والمرجع يدخله في أساس الأداء: الفاتورة تستقيم هكذا: {raison}. للتثبت.",
  "jugement.c.par_convention": "حُسم حسب المتعارف عليه: {raison}. للتثبت.",
  "jugement.c.montants_ok":
    "المبالغ تحقق المبلغ دون الأداء × (1 + النسبة) + المبالغ الأخرى = المجموع: {raison}.",
  "jugement.c.non_verifiables": "المبالغ مقروءة ولا شيء يسمح بالتثبت منها: {raison}.",
  "jugement.c.incoherent": "الفاتورة لا تستقيم: {raison}.",
  "jugement.c.a_saisir": "للإدخال: {raison}.",
  "jugement.c.mentions_ok":
    "التنصيصات الوجوبية القابلة للمعاينة موجودة (عدد ما تم التثبت منه: {n}).",
  "jugement.c.mentions_absentes": "تنصيصات وجوبية غائبة أو غير مقروءة: {mentions}.",
  "jugement.c.avoir_declare_lie":
    "إشعار دائن مصرّح به: العنوان المطبوع لا يؤكده. يُقترح كإشعار دائن في الجانب المذكور، عكسًا لفاتورته الأصلية.",
  "jugement.c.avoir_lie":
    "إشعار دائن («{titre}»): يُقترح عكسًا لفاتورته الأصلية التي يجب ربطها به.",
  "jugement.c.avoir_cote": "إشعار دائن مصرّح به: شراء أم بيع؟ يجب تحديد الجانب.",
  "jugement.c.avoir_declare": "إشعار دائن مصرّح به: العنوان المطبوع لا يؤكده. تسجّله المحاسبة.",
  "jugement.c.hors_facture": "وثيقة قُرئت على أنها «{grille}» وليست فاتورة: لا يُقترح قيد فاتورة.",
  "jugement.c.haut_illisible":
    "أعلى الوثيقة غير مقروء (نص بلا مقابل Unicode): لا يمكن معرفة إن كانت فاتورة أو إشعارًا دائنًا. المحاسبة تحسم.",
  "jugement.c.nature_inconnue": "لم تُحدد طبيعة الوثيقة (شراء أو بيع): للتأكيد.",
  "jugement.c.sans_ecriture": "النوع «{type}» لا يولّد قيدًا محاسبيًا حسب الإعدادات.",
  "jugement.c.sans_titre":
    "وثيقة من نوع «{type}»، ولم يُرصد أي عنوان في أعلاها: فاتورة أو إشعار دائن، للتأكيد.",
  "jugement.c.nature_ok": "وثيقة من نوع «{type}» تولّد قيدًا محاسبيًا.",
  "jugement.c.dossier_sans_mf": "الملف بلا معرف جبائي: لا يمكن التثبت من المرسل إليه.",
  "jugement.c.sens_non_confirme": "اتجاه الوثيقة غير مؤكد: لا يمكن بعد معرفة أي طرف هو صاحب الملف.",
  "jugement.c.emetteur_sans_mf":
    "لم يُقرأ المعرف الجبائي للطرف المُصدر: لا يمكن التثبت من أن الوثيقة تخص {dossier}.",
  "jugement.c.emetteur_lettre":
    "المعرف الجبائي للطرف المُصدر مطبوع دون حرف المراقبة، والحرف المحتسب لا يؤكد حرف {dossier}: للتثبت.",
  "jugement.c.emetteur_ok": "الطرف المُصدر هو فعلًا {dossier} ({matricule}).",
  "jugement.c.destinataire_sans_mf":
    "لم يُقرأ المعرف الجبائي للطرف المرسل إليه: لا يمكن التثبت من أن الوثيقة تخص {dossier}.",
  "jugement.c.destinataire_lettre":
    "المعرف الجبائي للطرف المرسل إليه مطبوع دون حرف المراقبة، والحرف المحتسب لا يؤكد حرف {dossier}: للتثبت.",
  "jugement.c.destinataire_ok": "الطرف المرسل إليه هو فعلًا {dossier} ({matricule}).",
  "jugement.c.autre_partie": "الوثيقة تخص {partie} وليس {dossier} ({matricule}).",
  "jugement.c.sens_inconnu": "اتجاه الوثيقة غير محدد: يبقى للتأكيد.",
  "jugement.c.emetteur_non_lu": "لم يُقرأ اسم المُصدر: لا يمكن مقابلة الاتجاه.",
  "jugement.c.vente_ok": "بيع: الوثيقة صادرة فعلًا عن {dossier}.",
  "jugement.c.vente_ok_mf": "بيع: الوثيقة صادرة فعلًا عن {dossier} (المعرف الجبائي {matricule}).",
  "jugement.c.achat_ok": "شراء: الوثيقة صادرة عن طرف آخر، {emetteur}.",
  "jugement.c.achat_ok_mf":
    "شراء: الوثيقة صادرة عن طرف آخر، {emetteur} (المعرف الجبائي {matricule}).",
  "jugement.c.vente_confirmee": "بيع أكده الشخص، رغم أن المُصدر المقروء هو «{emetteur}».",
  "jugement.c.achat_confirme": "شراء أكده الشخص، رغم أن المُصدر المقروء هو «{emetteur}».",
  "jugement.c.mf_contredit_nom":
    "المعرف الجبائي للمُصدر ({matricule}) هو معرف {dossier}، لكن الاسم المقروء هو «{emetteur}»: القراءة متناقضة ويجب تأكيد الاتجاه.",
  "jugement.c.nom_contredit_mf":
    "المعرف الجبائي للمُصدر ({matricule}) ليس معرف {dossier}، لكن الاسم المقروء هو «{emetteur}»: القراءة متناقضة ويجب تأكيد الاتجاه.",
  "jugement.c.vente_contredite":
    "الوثيقة قُرئت على أنها بيع، لكنها صادرة عن {emetteur} وليس عن {dossier}: يجب تأكيد الاتجاه.",
  "jugement.c.achat_contredit":
    "الوثيقة قُرئت على أنها شراء، لكنها صادرة عن {dossier}: يجب تأكيد الاتجاه.",
  "jugement.c.doublon_strict": "نسخة مطابقة: الملف نفسه بالضبط سبق استلامه.",
  "jugement.c.doublon_probable":
    "نفس المُصدر ونفس الرقم ({numero}) لوثيقة أخرى: صورة ثانية لنفس الفاتورة أو فاتورة أُعيد إصدارها، للمقارنة قبل أي قيد.",
  "jugement.c.doublon_aucun":
    "لا وثيقة أخرى لها نفس الملف، ولا نفس المُصدر بنفس الرقم أو بنفس التاريخ والمجموع.",
  "jugement.c.date_non_lue": "لم يُقرأ تاريخ الوثيقة: للإدخال، فهو يحدد الفترة.",
  "jugement.c.date_future": "التاريخ للتحديد: {date} يقع في فترة أداء لاحقة للاستلام ({recue}).",
  "jugement.c.date_apres":
    "الوثيقة مؤرخة في {date}، بعد استلامها في {recue}، في نفس فترة الأداء: للتثبت.",
  "jugement.c.date_aberrante":
    "التاريخ للتحديد: الوثيقة مؤرخة في {date}، قبل {ecart} يومًا من استلامها في {recue} (أكثر من {seuil} يومًا): تاريخ أُسيئت قراءته أو سنة محاسبية مغلقة.",
  "jugement.c.date_ancienne":
    "الوثيقة مؤرخة في {date} ولم تُستلم إلا في {recue}، أي بعد {ecart} يومًا: للتثبت قبل ترتيبها في شهر.",
  "jugement.c.date_ok": "مؤرخة في {date}، استُلمت في {recue}.",
  "jugement.c.pages_non_lues":
    "صفحات غير مقروءة من الوثيقة: {n}. لا شيء مؤكد فيها؛ لإعادة القراءة.",
  "jugement.c.lecture_bloquante": "قراءة غير موثوقة بما يكفي: {champs} (دون {seuil}).",
  "jugement.c.lecture_incertaine": "قراءة غير مؤكدة: {champs} (دون {seuil})، لإعادة القراءة.",
  "jugement.c.lecture_fermee": "{champs}: يؤكده حساب الفاتورة.",
  "jugement.c.lecture_ok": "جميع الحقول المقروءة فوق العتبة {seuil}.",
  "jugement.c.lecture_sans_objet": "لا توجد درجة ثقة للحقول لتقييمها.",
  "jugement.c.change_sans_regle": "لا قاعدة صرف في المرجع لتحويل {devise} إلى {vers}",
  "jugement.c.change_sans_date":
    "تاريخ الوثيقة للإدخال: سعر الصرف {devise}/{vers} يُقرأ في ذلك التاريخ",
  "jugement.c.change_a_saisir": "سعر الصرف {devise}/{vers} ليوم {date} للإدخال",
  "jugement.c.change_ok": "سعر الصرف {date} {source}",
  "jugement.c.tva_exclue":
    "أداء قد لا يكون قابلًا للطرح ({bases}): {articles}. القيد المقترح يبقيه في الكلفة؛ والمحاسبة تحدّد استعمال السيارة.",
  "jugement.c.immo_susceptible": "مكسب قد يكون أصلًا ثابتًا: {articles}.",
  "jugement.c.immo_lot":
    "مجموعة أصول متطابقة: قيمة كل واحد لا تتجاوز {seuil} والمجموع يتجاوزها: {articles}.",
  "jugement.c.immo_illisible": "وصف غير مقروء (نص مفقود): بند لا يمكن التثبت من طبيعته.",
  "jugement.c.immo_illisibles": "وصف غير مقروء (نص مفقود): بنود لا يمكن التثبت من طبيعتها ({n}).",
  "jugement.c.immo_a_trancher":
    "لا تُخمَّن الطبيعة: أصل تحتفظ به المؤسسة، أو يُعاد بيعه، أو خدمة. تُحدَّد في «طبيعة الشراء»، ولا يُقترح أي حساب قبل ذلك.",
  "jugement.c.immo_actif_ht":
    "مكسب ضعيف القيمة (لا يتجاوز {seuil} دون الأداء): {articles}. يُسجل بالأصول ويُستهلك بنسبة 100 % في سنة الاستعمال.",
  "jugement.c.immo_charge_ht":
    "مكسب ضعيف القيمة (لا يتجاوز {seuil} دون الأداء): {articles}. إعداد المحاسبة يسجله ضمن الأعباء.",
  "jugement.c.immo_actif_ttc":
    "مكسب ضعيف القيمة (لا يتجاوز {seuil} باحتساب الأداء): {articles}. يُسجل بالأصول ويُستهلك بنسبة 100 % في سنة الاستعمال.",
  "jugement.c.immo_charge_ttc":
    "مكسب ضعيف القيمة (لا يتجاوز {seuil} باحتساب الأداء): {articles}. إعداد المحاسبة يسجله ضمن الأعباء.",
  "jugement.c.immo_charge_condition": "تقبل الإدارة الطرح الكلي شريطة تسجيل الأصل بالأصول.",
  "jugement.v.comptabilisable": "للتسجيل",
  "jugement.v.reserve": "للتسجيل بتحفظ",
  "jugement.v.rapprocher": "للمقارنة",
  "jugement.v.anomalie": "خلل للإشارة",
  "jugement.v.rejet": "للرفض",
  "jugement.rien": "لا يُقترح أي قيد: {raison}.",
  "jugement.champ.lignes": "أسطر الأداء على القيمة المضافة",
  "jugement.champ.totaux": "المجاميع",
  "jugement.r.non_lue": "لم تُقرأ هذه الوثيقة بعد.",
  "jugement.r.hors_pack": "لا قواعد جبائية سارية في {date}، يجب التثبت من تاريخ الوثيقة",
  "jugement.r.verdict": "الوثيقة «{verdict}»",
  "jugement.r.devise_a_confirmer": "عملة الوثيقة للتأكيد",
  "jugement.r.devise_non_decidee": "عملة الوثيقة غير محسومة",
  "jugement.r.conversion_a_saisir": "فاتورة بـ{devise} وملف ممسوك بـ{vers}: المبلغ المحوّل للإدخال",
  "jugement.r.base_non_lue": "لم يُقرأ أحد الأسس",
  "jugement.r.droit_non_lu": "لم يُقرأ معلوم خارج الأداء على القيمة المضافة",
  "jugement.r.desequilibre": "القيد غير متوازن: {motifs}",
  "jugement.r.a_completer": "للاستكمال: {champs}",
  "jugement.r.compte_manquant": "لا حساب في الإعدادات لهذا النوع من الوثائق",
  "jugement.r.cours_change": "تغيّر سعر الصرف منذ تقييم الوثيقة، وهي في انتظار إعادة التقييم",
  "jugement.r.reglage_change":
    "تغيّر إعداد محاسبي ضبطته المحاسبة منذ تقييم الوثيقة، وهي في انتظار إعادة التقييم",
  "jugement.r.devise_inconnue": "عملة غير معروفة «{devise}»",
  "jugement.r.comptes_tva":
    "محاسبتان تحددان حسابي أداء مختلفين لهذا الملف: احسموا الأمر على مستوى الملف.",
  "jugement.r.avoir_en_devise":
    "الإشعار الدائن بعملة أجنبية يأخذ سعر صرف فاتورته: اربط الفاتورة، بنفس العملة",
  "jugement.r.avoir_sans_facture": "الفاتورة الأصلية للربط أو للتسجيل",
  "jugement.r.avoir_incomplet": "قراءة الإشعار الدائن غير مكتملة",
  "jugement.r.avoir_excede_la_facture":
    "الإشعار الدائن يتجاوز فاتورته الأصلية (في المجموع أو في نسبة أو في معلوم)",
  "jugement.r.avoir_hors_facture": "الإشعار الدائن يحمل نسبة أو معلومًا لا يوجد في فاتورته الأصلية",
  "jugement.r.avoir_desequilibre": "قيد الإشعار الدائن لن يكون متوازنًا",
  "jugement.r.facture_illisible": "قيد الفاتورة الأصلية لا يُقرأ كفاتورة",
  "jugement.r.droit_au_cout_non_attribue":
    "المعلوم المضاف إلى كلفة الفاتورة الأصلية غير موجود في أي من أسطرها",
  "jugement.conversion.regle_inconnue": "قاعدة فارق التحويل غير معروفة: «{regle}»",
  "jugement.conversion.desequilibre":
    "الفاتورة لا تستقيم بعملتها: الأسس والأداء والمعاليم تساوي {somme} والمجموع {total}",
  "jugement.conversion.ecart": "فارق التحويل {ecart} يتجاوز حده {borne}",
  "jugement.conversion.signe": "التحويل يغيّر إشارة أحد الأسس",
  "jugement.pivot.OK": "قيد متوازن ومتناسق",
  "jugement.pivot.UNBALANCED": "عدم توازن: مدين {debit}، دائن {credit}",
  "jugement.pivot.MISSING_TAX_RATE": "لا نسبة معمول بها في {document_date} لـ{tax_code}",
  "jugement.pivot.TAX_RATE_MISMATCH":
    "أداء غير متناسق لـ{tax_code}: المنتظر {expected}، المقروء {actual}",
  "jugement.pivot.FISCAL_CHARGE_MISMATCH":
    "المعلوم «{charge_code}» مختلف عن الجدول المعمول به: المقروء {actual}، المنتظر {expected}",
  "jugement.pivot.LOW_CONFIDENCE": "درجة الثقة في القراءة {confidence}، أقل من الحدّ {threshold}",
  "jugement.pivot.MISSING_ACCOUNT_MAPPING": "لا حساب في القواعد السارية للمعلوم «{charge_code}»",
  "jugement.pivot.ROUNDING_WITHIN_TOLERANCE": "فارق تقريب {gap}",
  "jugement.pivot.CURRENCY_UNSUPPORTED": "عملة غير مدعومة",
  "jugement.pivot.RESIDUAL_UNEXPLAINED":
    "باقٍ غير مفسَّر {residual} بين المجموع المطبوع والمبلغ دون الأداء + الأداء",
  "jugement.pivot.RESIDUAL_MATCHED_PACK_CHARGE": "باقٍ يساوي معلومًا تنصّ عليه القواعد السارية",
};
