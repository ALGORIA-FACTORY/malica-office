import { createFileRoute, Link, useCanGoBack, useRouter } from "@tanstack/react-router";

import { useI18n } from "@/i18n";
import { dateEnLettres } from "@/lib/lisible";

/**
 * La politique de confidentialité — la page publique que Google Play exige,
 * et que la convention de pilote cite.
 *
 * Elle dit ce que l'application collecte, pourquoi, chez qui cela passe et
 * combien de temps cela reste. En français, en arabe et en anglais sur la même
 * page : une adresse unique, lisible par tous ceux à qui elle s'adresse. Le
 * français et l'arabe ont la même valeur ; l'anglais est une traduction
 * d'information, et chaque version le dit en tête. Elle ne
 * promet rien que le code ne tienne ; les durées sont celles de R7 et de la loi.
 *
 * Elle ne nomme ni prestataire ni pays d'hébergement (décision du dirigeant,
 * 6 décembre 2026) : les prestataires changent, la page reste vraie. Elle dit
 * le rôle de chacun — hébergement, reconnaissance de texte, modèle de langage,
 * rapports de plantage, mises à jour — sans rien affirmer qui ne soit établi.
 * `la-page-de-confidentialite.test.tsx` y veille.
 */
export const Route = createFileRoute("/confidentialite")({
  staticData: { titre: "titre.confidentialite" },
  head: () => ({
    meta: [
      {
        name: "description",
        content:
          "Ce que Malica Office collecte, pourquoi, chez qui les données passent, et combien de temps elles restent.",
      },
    ],
  }),
  component: Confidentialite,
});

/** Le jour où le texte a changé pour la dernière fois, pas celui d'une correction de code. */
const MISE_A_JOUR = "2026-12-29";
const CONTACT = "hello@algoria-factory.com";

function Confidentialite() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="rule-b">
        <div className="flex w-full items-center justify-between gap-3 px-4 py-4 sm:px-6 lg:px-9">
          <div className="flex min-w-0 items-center gap-3">
            <Revenir />
            <Link to="/" className="text-sm font-semibold uppercase tracking-[0.2em]">
              Malica Office
            </Link>
          </div>
        </div>
      </header>

      <main className="w-full px-4 py-8 sm:px-6 lg:px-9 lg:py-10">
        <article lang="fr" className="space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-semibold tracking-tight">Politique de confidentialité</h1>
          <OrdreDeFoi>
            Cette page est publiée en français et en arabe, avec la même valeur. En cas d'écart
            entre les deux, le sens le plus favorable à la personne concernée s'applique. La version
            anglaise est une traduction d'information.
          </OrdreDeFoi>
          <MisAJour>Mise à jour : {dateEnLettres(MISE_A_JOUR, "fr")}</MisAJour>
          <p>
            Malica Office est une application de comptabilité pour les petites et moyennes
            entreprises, tenue avec leur cabinet d'expertise comptable. Elle est éditée par{" "}
            <strong>Algoria Factory</strong> (Tunisie). Cette page dit ce que l'application
            collecte, pourquoi, chez qui les données passent, et combien de temps elles restent.
          </p>

          <Section titre="Ce que nous collectons">
            <ul className="list-disc space-y-2 ps-6">
              <li>
                <strong>Votre compte</strong> : adresse e-mail, nom affiché, mot de passe (haché,
                jamais lisible), et les organisations auxquelles vous appartenez. Si vous en ajoutez
                une, votre <strong>photo de profil</strong> : recadrée en carré et réduite sur nos
                serveurs, sans les métadonnées de la photo d'origine, elle n'est visible que des
                membres de vos organisations et de l'administration de la plateforme. Vous pouvez la
                retirer à tout moment depuis les réglages. Si vous choisissez{" "}
                <strong>« Continuer avec Google »</strong>, Google nous transmet votre adresse
                e-mail, votre nom et un identifiant de compte Google : rien d'autre (ni contacts, ni
                fichiers), et nous ne les utilisons que pour ouvrir votre session.
              </li>
              <li>
                <strong>Vos pièces</strong> : les factures, tickets, reçus et documents que vous
                photographiez ou déposez, avec ce que l'application en lit (montants, dates,
                émetteur, lignes) et les écritures comptables qui en découlent.
              </li>
              <li>
                <strong>Vos échanges</strong> : les questions posées à Malica sur votre dossier, les
                réponses, et les messages avec votre cabinet.
              </li>
              <li>
                <strong>Les alertes sur le téléphone</strong> : seulement si vous les activez dans
                l'application Android, une adresse technique de votre téléphone, fournie par Google.
                Elle est oubliée quand vous coupez les alertes ou fermez votre session.
              </li>
              <li>
                <strong>Le fonctionnement</strong> : les signalements que vous envoyez depuis les
                réglages (écran, version, appareil) et, lorsque la télémétrie est activée, les
                rapports de plantage — sans contenu de pièce, sans adresse IP.
              </li>
            </ul>
            <p>
              L'application accède à la <strong>caméra</strong> pour photographier vos documents, et
              au <strong>stockage de l'appareil</strong> pour garder vos photos en attente lorsque
              le réseau manque. Elle n'accède ni à vos contacts, ni à votre position, ni à vos
              autres fichiers.
            </p>
            <p>
              L'adresse e-mail et le mot de passe, ou un compte Google, sont nécessaires pour ouvrir
              un compte. La photo est facultative. Sans pièces déposées, la comptabilité ne peut pas
              être tenue.
            </p>
          </Section>

          <Section titre="Pourquoi">
            <p>
              Pour tenir votre comptabilité : lire vos pièces, proposer les écritures, calculer la
              TVA et les échéances, et les soumettre à votre cabinet qui supervise et tranche. Les
              montants qui vous engagent sortent toujours d'un calcul déterministe, jamais d'un
              modèle de langage ; chaque montant porte la citation de la zone du document d'où il
              vient.
            </p>
          </Section>

          <Section titre="Chez qui les données passent">
            <p>
              Vos données sont hébergées sur des serveurs exploités pour Algoria Factory, chiffrées
              en transit et sauvegardées chiffrées. Pour lire une pièce, son image est transmise à
              des sous-traitants techniques : un service de reconnaissance de texte, puis un modèle
              de langage qui en structure le contenu. Ils les traitent selon leurs propres
              conditions. Les questions posées à Malica passent aussi par un modèle de langage.
              Lorsque la télémétrie est activée, les rapports de plantage passent par un
              sous-traitant technique ; les mises à jour de l'application passent par un
              sous-traitant technique et par la boutique d'applications. Les alertes sur le
              téléphone passent par Google, sans montant ni nom de client. D'autres sous-traitants
              techniques assurent l'envoi des courriels et, si vous réglez un abonnement en ligne,
              le paiement en ligne. Aucune donnée n'est vendue ni cédée à des fins publicitaires.
            </p>
          </Section>

          <Section titre="Qui y accède">
            <p>
              Vous, et les personnes de votre cabinet à qui vous avez confié votre dossier. Chaque
              accès est cloisonné dans la base de données : une entreprise ne voit jamais les
              données d'une autre. L'équipe d'Algoria Factory n'accède aux données qu'en cas
              d'incident technique, sur demande, et le consigne.
            </p>
            <p>
              Pour les pièces, l'entreprise ou son cabinet décide du traitement ; Algoria Factory
              agit pour leur compte. Pour votre compte d'utilisateur, Algoria Factory est
              responsable.
            </p>
          </Section>

          <Section titre="Combien de temps">
            <p>
              Les pièces comptables et les écritures sont conservées{" "}
              <strong>au moins dix ans</strong>, durée légale d'archivage des documents comptables.
              Les photos en attente sur l'appareil sont effacées dès qu'elles sont envoyées. Les
              signalements et rapports de plantage servent à comprendre et à corriger les pannes ;
              ceux qui vous concernent sont supprimés à votre demande. À votre demande, nous
              supprimons votre compte et ses données personnelles ; les pièces comptables restent
              archivées pour le compte de l'entreprise, jusqu'au terme légal.
            </p>
          </Section>

          <Section titre="Vos droits">
            <p>
              Conformément à la loi organique n° 2004-63 relative à la protection des données à
              caractère personnel, vous pouvez accéder à vos données, les faire corriger, vous
              opposer à un traitement ou demander la suppression de ce qui n'est pas soumis à une
              obligation légale de conservation. Écrivez à{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              . Nous répondons sous trente jours.
            </p>
            <p>Vous pouvez retirer votre accord à tout moment.</p>
          </Section>

          <Section titre="En cas d'incident">
            <p>
              Si un incident touchait vos données, votre cabinet et vous en seriez informés sous
              soixante-douze heures, avec ce qui s'est passé et ce qui a été fait.
            </p>
          </Section>

          <Section id="suppression" titre="Demander la suppression de vos données">
            <p>
              Pour demander la suppression de vos données dans Malica Office, éditée par Algoria
              Factory :
            </p>
            <ol className="list-decimal space-y-2 ps-6">
              <li>
                Écrivez à{" "}
                <a
                  className="underline"
                  href={`mailto:${CONTACT}?subject=Suppression%20de%20mes%20donn%C3%A9es`}
                >
                  {CONTACT}
                </a>{" "}
                depuis l'adresse e-mail de votre compte, avec l'objet « Suppression de mes données
                ».
              </li>
              <li>
                Nous vérifions que la demande vient bien du titulaire du compte, puis nous
                confirmons la suppression par retour d'e-mail, sous trente jours au plus.
              </li>
            </ol>
            <p>
              <strong>Ce qui est supprimé</strong> : votre compte, votre adresse e-mail, votre nom
              affiché, votre photo de profil, vos échanges avec Malica et votre cabinet, vos
              signalements et les rapports de plantage qui vous concernent, ainsi que les photos en
              attente sur votre appareil (effacées à la désinstallation).
            </p>
            <p>
              <strong>Ce qui est conservé</strong> : les pièces comptables et les écritures de
              l'entreprise, que la loi oblige à archiver au moins dix ans ; elles restent au nom de
              l'entreprise, sans lien avec votre compte. Vous pouvez aussi ne demander que la
              suppression d'une partie de vos données : dites-le dans votre message.
            </p>
          </Section>
        </article>

        <hr className="my-12 border-border" />

        <article lang="ar" dir="rtl" className="space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-semibold tracking-tight">سياسة الخصوصية</h1>
          <OrdreDeFoi>
            تُنشر هذه الصفحة بالفرنسية والعربية بالقيمة نفسها. عند وجود اختلاف بينهما، يُعتمد المعنى
            الأكثر فائدة للشخص المعني. النسخة الإنجليزية ترجمة للإعلام فقط.
          </OrdreDeFoi>
          <MisAJour>آخر تحديث: {dateEnLettres(MISE_A_JOUR, "ar-TN")}</MisAJour>
          <p>
            ماليكا أوفيس تطبيق محاسبة للمؤسسات الصغيرة والمتوسطة، يُمسَك مع مكتب الخبرة المحاسبية.
            تنشره <strong>Algoria Factory</strong> (تونس). تبيّن هذه الصفحة ما يجمعه التطبيق،
            ولماذا، وعند من تمرّ البيانات، وكم تبقى.
          </p>

          <Section titre="ما نجمعه">
            <ul className="list-disc space-y-2 ps-6">
              <li>
                <strong>حسابك</strong>: البريد الإلكتروني، الاسم المعروض، كلمة المرور (محفوظة في شكل
                بصمة لا يمكن قراءتها أبدًا)، والمؤسسات التي تنتمي إليها. وإذا أضفت{" "}
                <strong>صورة لملفك الشخصي</strong>، نقصّها على شكل مربّع ونصغّرها على خوادمنا، دون
                البيانات الوصفية للصورة الأصلية، ولا يراها إلا أعضاء المؤسسات التي تنتمي إليها
                وإدارة المنصة. يمكنك إزالتها في أي وقت من الإعدادات. إذا اخترت{" "}
                <strong>«المتابعة باستخدام Google»</strong>، يرسل إلينا Google بريدك الإلكتروني
                واسمك ومعرّف حسابك على Google فقط (لا جهات اتصال ولا ملفات)، ولا نستعملها إلا لفتح
                جلستك.
              </li>
              <li>
                <strong>وثائقك</strong>: الفواتير والتذاكر والإيصالات والوثائق التي تصوّرها أو
                تودعها، وما يقرأه التطبيق منها (المبالغ، التواريخ، المصدر، السطور) والقيود المحاسبية
                الناتجة عنها.
              </li>
              <li>
                <strong>مراسلاتك</strong>: أسئلتك لماليكا عن ملفك، والأجوبة، والرسائل مع مكتبك.
              </li>
              <li>
                <strong>التنبيهات على الهاتف</strong>: فقط إذا فعّلتها في تطبيق أندرويد، عنوان تقني
                لهاتفك يوفّره Google. ننساه عندما توقف التنبيهات أو تغلق جلستك.
              </li>
              <li>
                <strong>التشغيل</strong>: البلاغات التي ترسلها من الإعدادات (الشاشة، الإصدار،
                الجهاز)، وعند تفعيل القياس عن بُعد، تقارير الأعطال — بلا محتوى وثيقة وبلا عنوان IP.
              </li>
            </ul>
            <p>
              يصل التطبيق إلى <strong>الكاميرا</strong> لتصوير وثائقك، وإلى{" "}
              <strong>ذاكرة الجهاز</strong> لحفظ صورك في الانتظار عند غياب الشبكة. لا يصل إلى جهات
              اتصالك ولا موقعك ولا ملفاتك الأخرى.
            </p>
            <p>
              البريد الإلكتروني وكلمة المرور، أو حساب Google، ضروريان لفتح حساب. الصورة اختيارية.
              دون إيداع وثائق، لا يمكن مسك المحاسبة.
            </p>
          </Section>

          <Section titre="لماذا">
            <p>
              لمسك محاسبتك: قراءة وثائقك، اقتراح القيود، حساب الأداء على القيمة المضافة والآجال،
              وعرضها على مكتبك الذي يراقب ويقرّر. المبالغ الملزِمة تصدر دائمًا عن حساب حتمي، لا عن
              نموذج لغوي؛ وكل مبلغ يحمل الإحالة إلى موضعه في الوثيقة.
            </p>
          </Section>

          <Section titre="عند من تمرّ البيانات">
            <p>
              تُستضاف بياناتك على خوادم مُشغَّلة لحساب Algoria Factory، مشفّرة أثناء النقل ومحفوظة
              نسخها الاحتياطية مشفّرة. لقراءة وثيقة، تُرسل صورتها إلى مناولين تقنيين: خدمة تعرّف على
              النص، ثم نموذج لغوي يهيكل محتواها. يعالجونها وفق شروطهم الخاصة. وتمرّ أسئلتك لماليكا
              أيضًا عبر نموذج لغوي. عند تفعيل القياس عن بُعد تمرّ تقارير الأعطال عبر مناول تقني؛
              وتمرّ تحديثات التطبيق عبر مناول تقني وعبر متجر التطبيقات. وتمرّ التنبيهات على الهاتف
              عبر Google، بلا مبلغ وبلا اسم حريف. ويتولّى مناولون تقنيون آخرون إرسال الرسائل
              الإلكترونية، وإذا دفعت اشتراكًا عبر الإنترنت، الدفع الإلكتروني. لا تُباع أي بيانات ولا
              تُمنح لأغراض إعلانية.
            </p>
          </Section>

          <Section titre="من يطّلع عليها">
            <p>
              أنت، وأشخاص مكتبك الذين عهدت إليهم بملفك. كل وصول معزول في قاعدة البيانات: لا ترى
              مؤسسة بيانات مؤسسة أخرى. لا يصل فريق Algoria Factory إلى البيانات إلا عند حادث تقني،
              بطلب، ويدوّن ذلك.
            </p>
            <p>
              بالنسبة إلى الوثائق، تقرّر المؤسسة أو مكتبها كيفية المعالجة، وتعمل Algoria Factory
              لحسابهما. أما حسابك كمستعمل، فالمسؤول عنه هو Algoria Factory.
            </p>
          </Section>

          <Section titre="كم تبقى">
            <p>
              تُحفظ الوثائق المحاسبية والقيود <strong>عشر سنوات على الأقل</strong>، وهي المدة
              القانونية لأرشفة الوثائق المحاسبية. تُمحى الصور المنتظرة على الجهاز فور إرسالها.
              تُستعمل البلاغات وتقارير الأعطال لفهم الأعطال وإصلاحها؛ ويُحذف ما يتعلق بك منها بطلب
              منك. بطلب منك، نحذف حسابك وبياناته الشخصية؛ وتبقى الوثائق المحاسبية مؤرشفة لحساب
              المؤسسة حتى انقضاء الأجل القانوني.
            </p>
          </Section>

          <Section titre="حقوقك">
            <p>
              وفق القانون الأساسي عدد 63 لسنة 2004 المتعلق بحماية المعطيات الشخصية، يمكنك الاطلاع
              على بياناتك وتصحيحها والاعتراض على معالجة وطلب حذف ما لا يخضع لواجب حفظ قانوني. راسلنا
              على{" "}
              <a className="underline" href={`mailto:${CONTACT}`} dir="ltr">
                {CONTACT}
              </a>
              . نجيب خلال ثلاثين يومًا.
            </p>
            <p>يمكنك سحب موافقتك في أي وقت.</p>
          </Section>

          <Section titre="عند وقوع حادث">
            <p>
              إذا مسّ حادث بياناتك، يُعلَم مكتبك وأنت خلال اثنتين وسبعين ساعة، بما وقع وما تم فعله.
            </p>
          </Section>

          <Section id="حذف" titre="طلب حذف بياناتك">
            <p>لطلب حذف بياناتك من ماليكا أوفيس، الذي تنشره Algoria Factory:</p>
            <ol className="list-decimal space-y-2 ps-6">
              <li>
                راسل{" "}
                <a
                  className="underline"
                  href={`mailto:${CONTACT}?subject=%D8%AD%D8%B0%D9%81%20%D8%A8%D9%8A%D8%A7%D9%86%D8%A7%D8%AA%D9%8A`}
                  dir="ltr"
                >
                  {CONTACT}
                </a>{" "}
                من عنوان البريد الإلكتروني لحسابك، بعنوان «حذف بياناتي».
              </li>
              <li>
                نتحقق من أن الطلب صادر عن صاحب الحساب، ثم نؤكد الحذف بالبريد الإلكتروني خلال ثلاثين
                يومًا على الأكثر.
              </li>
            </ol>
            <p>
              <strong>ما يُحذف</strong>: حسابك، بريدك الإلكتروني، اسمك المعروض، صورة ملفك الشخصي،
              مراسلاتك مع ماليكا ومكتبك، بلاغاتك وتقارير الأعطال المتعلقة بك، والصور المنتظرة على
              جهازك (تُمحى عند إزالة التطبيق).
            </p>
            <p>
              <strong>ما يُحتفظ به</strong>: الوثائق المحاسبية وقيود المؤسسة، التي يُلزم القانون
              بأرشفتها عشر سنوات على الأقل؛ تبقى باسم المؤسسة دون ارتباط بحسابك. يمكنك أيضًا طلب حذف
              جزء من بياناتك فقط: اذكر ذلك في رسالتك.
            </p>
          </Section>
        </article>

        <hr className="my-12 border-border" />

        <article lang="en" dir="ltr" className="space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-semibold tracking-tight">Privacy policy</h1>
          <OrdreDeFoi>
            This page is published in French and Arabic, which carry equal weight. If they differ,
            the meaning more favourable to the person concerned applies. This English version is a
            translation for information only.
          </OrdreDeFoi>
          <MisAJour>Last updated: {dateEnLettres(MISE_A_JOUR, "en-GB")}</MisAJour>
          <p>
            Malica Office is an accounting application for small and medium-sized businesses, kept
            together with their accounting firm. It is published by <strong>Algoria Factory</strong>{" "}
            (Tunisia). This page says what the application collects, why, who the data passes
            through, and how long it is kept.
          </p>

          <Section titre="What we collect">
            <ul className="list-disc space-y-2 ps-6">
              <li>
                <strong>Your account</strong>: email address, display name, password (hashed, never
                readable), and the organisations you belong to. If you add one, your{" "}
                <strong>profile photo</strong>: cropped to a square and reduced on our servers,
                without the metadata of the original photo, it is visible only to members of your
                organisations and to the platform administration. You can remove it at any time from
                the settings. If you choose <strong>"Continue with Google"</strong>, Google sends us
                your email address, your name and a Google account identifier: nothing else (no
                contacts, no files), and we use them only to sign you in.
              </li>
              <li>
                <strong>Your documents</strong>: the invoices, till receipts, payment receipts and
                other documents you photograph or upload, with what the application reads from them
                (amounts, dates, issuer, lines) and the accounting entries that result.
              </li>
              <li>
                <strong>Your exchanges</strong>: the questions you ask Malica about your file, the
                answers, and your messages with your accounting firm.
              </li>
              <li>
                <strong>Alerts on your phone</strong>: only if you turn them on in the Android
                application, a technical address for your phone, provided by Google. It is forgotten
                when you turn alerts off or sign out.
              </li>
              <li>
                <strong>How the application runs</strong>: the reports you send from the settings
                (screen, version, device) and, when telemetry is enabled, crash reports, with no
                document content and no IP address.
              </li>
            </ul>
            <p>
              The application uses the <strong>camera</strong> to photograph your documents, and the{" "}
              <strong>device storage</strong> to keep your photos waiting when there is no network.
              It does not access your contacts, your location or your other files.
            </p>
            <p>
              An email address and a password, or a Google account, are required to open an account.
              The photo is optional. Without documents, the accounts cannot be kept.
            </p>
          </Section>

          <Section titre="Why">
            <p>
              To keep your accounts: read your documents, propose entries, calculate VAT and
              deadlines, and submit them to your accounting firm, which supervises and decides. The
              amounts that bind you always come from a deterministic calculation, never from a
              language model; each amount carries a reference to the area of the document it comes
              from.
            </p>
          </Section>

          <Section titre="Who the data passes through">
            <p>
              Your data is hosted on servers operated for Algoria Factory, encrypted in transit and
              backed up in encrypted form. To read a document, its image is sent to technical
              subprocessors: a text recognition service, then a language model that structures its
              content. They process them under their own terms. The questions you ask Malica also
              pass through a language model. When telemetry is enabled, crash reports pass through a
              technical subprocessor; application updates pass through a technical subprocessor and
              through the app store. Alerts on your phone pass through Google, with no amount and no
              client name. Other technical subprocessors send the emails and, if you pay for a
              subscription online, handle the online payment. No data is sold or passed on for
              advertising purposes.
            </p>
          </Section>

          <Section titre="Who has access">
            <p>
              You, and the people in your accounting firm to whom you have entrusted your file. Each
              access is partitioned in the database: a company never sees another company's data.
              The Algoria Factory team accesses data only in the event of a technical incident, on
              request, and records it.
            </p>
            <p>
              For the documents, the company or its accounting firm decides on the processing;
              Algoria Factory acts on their behalf. For your user account, Algoria Factory is
              responsible.
            </p>
          </Section>

          <Section titre="How long">
            <p>
              Accounting documents and entries are kept for <strong>at least ten years</strong>, the
              legal archiving period for accounting documents. Photos waiting on the device are
              erased as soon as they are sent. Reports and crash reports are used to understand and
              fix failures; those concerning you are deleted at your request. At your request, we
              delete your account and its personal data; accounting documents remain archived on
              behalf of the company until the end of the legal period.
            </p>
          </Section>

          <Section titre="Your rights">
            <p>
              Under Organic Law No. 2004-63 on the protection of personal data, you may access your
              data, have it corrected, object to processing, or request the deletion of anything not
              subject to a legal retention obligation. Write to{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              . We reply within thirty days.
            </p>
            <p>You may withdraw your consent at any time.</p>
          </Section>

          <Section titre="In the event of an incident">
            <p>
              If an incident affected your data, your accounting firm and you would be informed
              within seventy-two hours, with what happened and what was done.
            </p>
          </Section>

          <Section id="deletion" titre="Requesting the deletion of your data">
            <p>
              To request the deletion of your data in Malica Office, published by Algoria Factory:
            </p>
            <ol className="list-decimal space-y-2 ps-6">
              <li>
                Write to{" "}
                <a
                  className="underline"
                  href={`mailto:${CONTACT}?subject=Deletion%20of%20my%20data`}
                >
                  {CONTACT}
                </a>{" "}
                from the email address of your account, with the subject "Deletion of my data".
              </li>
              <li>
                We check that the request really comes from the account holder, then confirm the
                deletion by email, within thirty days at most.
              </li>
            </ol>
            <p>
              <strong>What is deleted</strong>: your account, your email address, your display name,
              your profile photo, your exchanges with Malica and your accounting firm, your reports
              and the crash reports concerning you, and the photos waiting on your device (erased
              when the application is uninstalled).
            </p>
            <p>
              <strong>What is kept</strong>: the company's accounting documents and entries, which
              the law requires to be archived for at least ten years; they remain in the company's
              name, with no link to your account. You may also request the deletion of only part of
              your data: say so in your message.
            </p>
          </Section>
        </article>
      </main>

      <footer className="rule-t">
        <div className="w-full px-4 py-6 text-xs text-muted-foreground sm:px-6 lg:px-9">
          Malica Office · Algoria Factory · {CONTACT}
        </div>
      </footer>
    </div>
  );
}

/**
 * La flèche de retour, en haut à gauche (à droite en arabe) : la page s'ouvre
 * depuis les réglages, l'écran de paiement ou un lien extérieur (fiche de la
 * boutique d'applications), et n'avait aucun chemin de sortie.
 *
 * Avec un historique, elle y revient. Sans historique (lien ouvert
 * directement), elle mène à la racine, qui trie déjà : la coque ouvre l'espace
 * du dirigeant, le navigateur ouvre la connexion — qui renvoie une session
 * ouverte vers ses espaces. Pas de seconde lecture de la session ici.
 */
function Revenir() {
  const { t } = useI18n();
  const router = useRouter();
  const peutRevenir = useCanGoBack();
  return (
    <Link
      to="/"
      onClick={(e) => {
        if (!peutRevenir) return;
        e.preventDefault();
        router.history.back();
      }}
      aria-label={t("common.retour")}
      title={t("common.retour")}
      data-confidentialite-retour
      className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border hover:bg-muted"
    >
      <svg
        viewBox="0 0 24 24"
        className="h-4 w-4 rtl:-scale-x-100"
        fill="none"
        stroke="currentColor"
        aria-hidden
      >
        <path d="M14.5 5.5L8 12l6.5 6.5" strokeWidth="2" />
      </svg>
    </Link>
  );
}

function Section({
  id,
  titre,
  children,
}: {
  id?: string;
  titre: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20 space-y-3">
      <h2 className="text-lg font-semibold">{titre}</h2>
      {children}
    </section>
  );
}

/** Quelle langue fait foi, en tête de chaque version. */
function OrdreDeFoi({ children }: { children: React.ReactNode }) {
  return (
    <p data-ordre-de-foi className="text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** La date du texte, dans la langue de chaque version. */
function MisAJour({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-muted-foreground">{children}</p>;
}
