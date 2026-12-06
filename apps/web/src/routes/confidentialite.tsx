import { createFileRoute, Link, useCanGoBack, useRouter } from "@tanstack/react-router";

import { useI18n } from "@/i18n";

/**
 * La politique de confidentialité — la page publique que Google Play exige,
 * et que la convention de pilote cite.
 *
 * Elle dit ce que l'application collecte, pourquoi, chez qui cela passe et
 * combien de temps cela reste. En français et en arabe sur la même page :
 * une adresse unique, lisible par tous ceux à qui elle s'adresse. Elle ne
 * promet rien que le code ne tienne ; les durées sont celles de R7 et de la loi.
 *
 * Elle ne nomme ni prestataire ni pays d'hébergement (décision du dirigeant,
 * 6 décembre 2026) : les prestataires changent, la page reste vraie. Elle dit
 * le rôle de chacun — hébergement, reconnaissance de texte, modèle de langage,
 * rapports de plantage, mises à jour — sans rien affirmer qui ne soit établi.
 * `la-page-de-confidentialite.test.tsx` y veille.
 */
export const Route = createFileRoute("/confidentialite")({
  head: () => ({
    meta: [
      { title: "Politique de confidentialité — Malica Office" },
      {
        name: "description",
        content:
          "Ce que Malica Office collecte, pourquoi, chez qui les données passent, et combien de temps elles restent.",
      },
    ],
  }),
  component: Confidentialite,
});

const MISE_A_JOUR = "6 décembre 2026";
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
          <span className="text-xs text-muted-foreground">Mise à jour : {MISE_A_JOUR}</span>
        </div>
      </header>

      <main className="w-full px-4 py-8 sm:px-6 lg:px-9 lg:py-10">
        <article lang="fr" className="space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-semibold tracking-tight">Politique de confidentialité</h1>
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
              de langage qui en structure le contenu. Ils ne conservent pas vos documents au-delà du
              traitement, selon leurs conditions. Les questions posées à Malica passent aussi par un
              modèle de langage. Lorsque la télémétrie est activée, les rapports de plantage passent
              par un sous-traitant technique ; les mises à jour de l'application passent par un
              sous-traitant technique et par la boutique d'applications. Aucune donnée n'est vendue
              ni cédée à des fins publicitaires.
            </p>
          </Section>

          <Section titre="Qui y accède">
            <p>
              Vous, et les personnes de votre cabinet à qui vous avez confié votre dossier. Chaque
              accès est cloisonné dans la base de données : une entreprise ne voit jamais les
              données d'une autre. L'équipe d'Algoria Factory n'accède aux données qu'en cas
              d'incident technique, sur demande, et le consigne.
            </p>
          </Section>

          <Section titre="Combien de temps">
            <p>
              Les pièces comptables et les écritures sont conservées <strong>dix ans</strong>, durée
              légale d'archivage des documents comptables. Les photos en attente sur l'appareil sont
              effacées dès qu'elles sont envoyées. Les signalements et rapports de plantage sont
              conservés douze mois. Un compte fermé est supprimé avec ses données personnelles ; les
              pièces comptables restent archivées pour le compte de l'entreprise, jusqu'au terme
              légal.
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
              affiché, vos échanges avec Malica et votre cabinet, vos signalements et les rapports
              de plantage qui vous concernent, ainsi que les photos en attente sur votre appareil
              (effacées à la désinstallation).
            </p>
            <p>
              <strong>Ce qui est conservé</strong> : les pièces comptables et les écritures de
              l'entreprise, que la loi oblige à archiver dix ans ; elles restent au nom de
              l'entreprise, sans lien avec votre compte. Vous pouvez aussi ne demander que la
              suppression d'une partie de vos données : dites-le dans votre message.
            </p>
          </Section>
        </article>

        <hr className="my-12 border-border" />

        <article lang="ar" dir="rtl" className="space-y-6 text-[15px] leading-relaxed">
          <h1 className="text-3xl font-semibold tracking-tight">سياسة الخصوصية</h1>
          <p>
            ماليكا أوفيس تطبيق محاسبة للمؤسسات الصغيرة والمتوسطة، يُمسَك مع مكتب الخبرة المحاسبية.
            تنشره <strong>Algoria Factory</strong> (تونس). تبيّن هذه الصفحة ما يجمعه التطبيق،
            ولماذا، وعند من تمرّ البيانات، وكم تبقى.
          </p>

          <Section titre="ما نجمعه">
            <ul className="list-disc space-y-2 ps-6">
              <li>
                <strong>حسابك</strong>: البريد الإلكتروني، الاسم المعروض، كلمة المرور (مشفّرة، لا
                تُقرأ أبدًا)، والمؤسسات التي تنتمي إليها. إذا اخترت{" "}
                <strong>«المتابعة باستخدام Google»</strong>، يرسل إلينا Google بريدك الإلكتروني
                واسمك ومعرّف حسابك على Google فقط (لا جهات اتصال ولا ملفات)، ولا نستعملها إلا لفتح
                جلستك.
              </li>
              <li>
                <strong>وثائقك</strong>: الفواتير والتذاكر والإيصالات التي تصوّرها أو تودعها، وما
                يقرأه التطبيق منها (المبالغ، التواريخ، المصدر، السطور) والقيود المحاسبية الناتجة
                عنها.
              </li>
              <li>
                <strong>مراسلاتك</strong>: أسئلتك لماليكا عن ملفك، والأجوبة، والرسائل مع مكتبك.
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
              النص، ثم نموذج لغوي يهيكل محتواها. لا يحتفظون بوثائقك بعد المعالجة، وفق شروطهم. وتمرّ
              أسئلتك لماليكا أيضًا عبر نموذج لغوي. عند تفعيل القياس عن بُعد تمرّ تقارير الأعطال عبر
              مناول تقني؛ وتمرّ تحديثات التطبيق عبر مناول تقني وعبر متجر التطبيقات. لا تُباع أي
              بيانات ولا تُمنح لأغراض إعلانية.
            </p>
          </Section>

          <Section titre="من يطّلع عليها">
            <p>
              أنت، وأشخاص مكتبك الذين عهدت إليهم بملفك. كل وصول معزول في قاعدة البيانات: لا ترى
              مؤسسة بيانات مؤسسة أخرى. لا يصل فريق Algoria Factory إلى البيانات إلا عند حادث تقني،
              بطلب، ويدوّن ذلك.
            </p>
          </Section>

          <Section titre="كم تبقى">
            <p>
              تُحفظ الوثائق المحاسبية والقيود <strong>عشر سنوات</strong>، وهي المدة القانونية لأرشفة
              الوثائق المحاسبية. تُمحى الصور المنتظرة على الجهاز فور إرسالها. تُحفظ البلاغات وتقارير
              الأعطال اثني عشر شهرًا. يُحذف الحساب المغلق مع بياناته الشخصية؛ وتبقى الوثائق
              المحاسبية مؤرشفة لحساب المؤسسة حتى انقضاء الأجل القانوني.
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
                  href={`mailto:${CONTACT}?subject=Suppression%20de%20mes%20donn%C3%A9es`}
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
              <strong>ما يُحذف</strong>: حسابك، بريدك الإلكتروني، اسمك المعروض، مراسلاتك مع ماليكا
              ومكتبك، بلاغاتك وتقارير الأعطال المتعلقة بك، والصور المنتظرة على جهازك (تُمحى عند
              إزالة التطبيق).
            </p>
            <p>
              <strong>ما يُحتفظ به</strong>: الوثائق المحاسبية وقيود المؤسسة، التي يُلزم القانون
              بأرشفتها عشر سنوات؛ تبقى باسم المؤسسة دون ارتباط بحسابك. يمكنك أيضًا طلب حذف جزء من
              بياناتك فقط: اذكر ذلك في رسالتك.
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
