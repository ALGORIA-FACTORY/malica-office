import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  redirect,
  HeadContent,
  Scripts,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, type ReactNode, useSyncExternalStore } from "react";

import policesCss from "../polices.css?url";
import appCss from "../styles.css?url";
import { coque, estNatif, versionClient } from "@/capabilities/coque";
import { ecouterLInvitationAInstaller } from "@/capabilities/installation-pwa";
import { useBoutonRetour } from "@/hooks/use-bouton-retour";
import { COULEUR_DE_FOND, useApparence } from "@/components/malica/apparence";
import { AvisDeLaCoque } from "@/components/malica/avis-de-la-coque";
import { GardeDeVersion } from "@/components/malica/mise-a-jour-requise";
import { VerrouDeLApp } from "@/components/malica/verrou-de-l-app";
import { LienDEvitement } from "@/components/malica/lien-d-evitement";
import { useLienDApp } from "@/hooks/use-lien-d-app";
import { I18nProvider } from "@/i18n";
import { libelleHorsArbre } from "@/i18n/dictionnaires";
import { titreDeLaPage, useTitreDeLaPage } from "@/i18n/titre-de-la-page";
import { SECOURS, type LangueDeSecours } from "@/lib/error-page";
import { installerJournalAtelier, noterAuJournal } from "@/lib/journal-atelier";
import { rapporterPlantage } from "@/lib/rapport-plantage";
import { fermerLaDerniereSuperposition } from "@/lib/superpositions";
import { CANAL, demarrerLaTelemetrie, MISE_A_JOUR_EN_VOL } from "@/lib/telemetrie";
import { auRetour } from "@/lib/au-retour";
import { oublierLeCache } from "@/lib/cache-de-l-appareil";
import { transport } from "@/lib/transport";
import { ecouterLaDeconnexion } from "@/lib/transport/etat";

/*
 * La langue et le sens d'écriture, AVANT le premier rendu : lus dans le
 * stockage par un script en tête, pour qu'une personne arabophone ne voie
 * jamais un écran français basculer sous ses yeux. Le fournisseur de
 * traductions, lui, s'accorde après montage — la coquille tolère l'écart.
 */
const LANGUE_AVANT_RENDU =
  '(function(){try{var l=localStorage.getItem("malica.locale");var d=document.documentElement;' +
  'if(l==="ar"){d.lang="ar";d.dir="rtl"}else if(l==="en"){d.lang="en"}}catch(e){}})();';

/*
 * L'apparence, AVANT le premier rendu, et pour la même raison que la langue.
 *
 * Le défaut est le SOMBRE (voir `apparence.ts`), et `useApparence` ne pose la
 * classe `dark` qu'après le montage de React : sans ce script, chaque
 * ouverture montrerait une page blanche le temps de l'hydratation puis
 * basculerait en noir. Un flash blanc sur un téléphone tenu en main le soir,
 * c'est exactement ce que le mode sombre existe pour éviter.
 *
 * Il reproduit `lue()` puis `appliquer()`, et rien d'autre : le même défaut, la
 * même tolérance pour « systeme », la même lecture de `prefers-color-scheme`.
 * Les deux doivent dire la même chose — sinon le flash revient, inversé.
 * `catch` retombe sur le défaut : stockage refusé n'est pas une raison de
 * servir du blanc.
 */
const APPARENCE_AVANT_RENDU =
  "(function(){var d=document.documentElement;try{" +
  'var a=localStorage.getItem("malica.apparence");' +
  'if(a!=="paper"&&a!=="ink"&&a!=="systeme")a="ink";' +
  'if(a==="ink"||(a==="systeme"&&window.matchMedia("(prefers-color-scheme: dark)").matches))' +
  'd.classList.add("dark")}catch(e){d.classList.add("dark")}' +
  // La barre du navigateur suit le fond choisi, avant le premier rendu aussi.
  `var c=d.classList.contains("dark")?"${COULEUR_DE_FOND.ink}":"${COULEUR_DE_FOND.paper}";` +
  "document.querySelectorAll('meta[name=\"theme-color\"]').forEach(function(m){m.content=c})})();";

/*
 * Les polices web, APRÈS la première image (`polices.css` dit pourquoi) : le
 * texte se peint d'abord dans « Inter Repli », aux mesures d'Inter, et rien ne
 * bouge quand Inter arrive. En arabe, la feuille part tout de suite : le Kufi
 * n'a pas les mesures de la police du système, et une page arabe sauterait.
 * Dans un onglet ouvert en fond, où l'image ne vient pas, au plus tard 1 s.
 * Après `LANGUE_AVANT_RENDU`, qui a posé la langue.
 */
const POLICES_APRES_RENDU =
  "(function(){var f=0,d=document,a=function(){if(f)return;f=1;" +
  `var l=d.createElement("link");l.rel="stylesheet";l.href=${JSON.stringify(policesCss)};` +
  'd.head.appendChild(l)};if(d.documentElement.lang==="ar"){a();return}' +
  "requestAnimationFrame(function(){setTimeout(a,0)});setTimeout(a,1000)})();";

/*
 * Comme la frontière d'erreur : ce composant se rend HORS du fournisseur de
 * traductions — il porte ses phrases lui-même, dans les trois langues.
 */
const INTROUVABLE = {
  fr: {
    titre: "Cette page n'existe pas.",
    corps: "L'adresse est peut-être ancienne, ou mal recopiée.",
    accueil: "Revenir à l'accueil",
  },
  en: {
    titre: "This page does not exist.",
    corps: "The address may be old, or mistyped.",
    accueil: "Back home",
  },
  ar: {
    titre: "هذه الصفحة غير موجودة.",
    corps: "ربما يكون العنوان قديمًا أو منسوخًا بشكل خاطئ.",
    accueil: "العودة إلى الرئيسية",
  },
} as const;

/** Rien à suivre : la langue ne change pas pendant que cette page se lit. */
const SANS_ABONNEMENT = () => () => undefined;

function NotFoundComponent() {
  // Le serveur ignore la langue rangée dans le navigateur : il ne dit que « 404 », et les phrases
  // viennent avec elle. Il rendait le français, que l'écran remplaçait sous les yeux.
  const langue = useSyncExternalStore<LangueDeSecours | null>(
    SANS_ABONNEMENT,
    langueDeSecours,
    () => null,
  );

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        {langue ? (
          <>
            <h2 className="mt-4 text-xl font-semibold text-foreground">
              {INTROUVABLE[langue].titre}
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">{INTROUVABLE[langue].corps}</p>
            <div className="mt-6">
              <Link
                to="/"
                className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
              >
                {INTROUVABLE[langue].accueil}
              </Link>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Ce qui s'affiche quand un écran ne peut pas se rendre.
 *
 * ================================================== POURQUOI PAS `useI18n` ICI
 *
 * Cette frontière REMPLACE l'arbre qui vient d'échouer — et le fournisseur de
 * traductions est dans cet arbre. L'appeler ici marcherait tant que la panne
 * vient d'ailleurs, et planterait le jour où c'est lui qui tombe : l'écran
 * d'erreur ne doit jamais pouvoir échouer à son tour.
 *
 * On lit donc la langue là où elle est rangée, et l'on porte les trois phrases
 * dont on a besoin. Trois phrases hors du dictionnaire valent mieux qu'un écran
 * de secours qui dépend de ce qu'il secourt ; elles vivent dans
 * `lib/error-page.ts`, que la page d'erreur du serveur dit aussi.
 */
function langueDeSecours(): LangueDeSecours {
  try {
    const rangee = window.localStorage.getItem("malica.locale");
    if (rangee === "en" || rangee === "ar" || rangee === "fr") return rangee;
  } catch {
    // Stockage inaccessible — navigation privée, réglage du navigateur.
  }
  return "fr";
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  const mots = SECOURS[langueDeSecours()];

  /*
   * ============================================ CE QU'ON N'AFFICHE PLUS JAMAIS
   *
   * Le message d'origine ne va PAS à l'écran. Un utilisateur a vu
   * « Cannot transfer object of unsupported type. » en anglais au milieu d'une
   * interface française : le texte d'un moteur, qui ne lui apprend rien et
   * qu'il ne peut pas corriger.
   *
   * Il part au journal de l'atelier, avec sa pile d'appels. Rien n'est perdu —
   * ce que l'utilisateur ne voit plus, le poste de développement le reçoit.
   *
   * ============================================== ET DEPUIS L'APPLICATION LIVRÉE
   *
   * Le journal d'atelier n'existe qu'en développement. Le 4 octobre 2026, un
   * plantage sur un téléphone n'a donc laissé AUCUNE trace, et le diagnostic
   * s'est arrêté là. `rapporterPlantage` ferme ce trou : le même message et la
   * même pile partent vers notre serveur, expurgés de tout ce qui pourrait
   * nommer une personne, une société, une somme ou un secret.
   */
  useEffect(() => {
    console.error(error);
    noterAuJournal("frontière d'erreur", error);
    void rapporterPlantage({
      ou: "frontière d'erreur",
      message: error,
      // Le routeur type l'erreur `unknown` : une valeur lancée n'est pas toujours une `Error`.
      pile: error instanceof Error ? error.stack : undefined,
      versionClient: versionClient(),
      appareil: typeof navigator === "undefined" ? undefined : navigator.userAgent,
    });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold tracking-tight text-foreground">{mots.titre}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{mots.corps}</p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {mots.reessayer}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-accent"
          >
            {mots.accueil}
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // `/index` n'est pas un écran : la réponse du serveur mène déjà à l'accueil.
  beforeLoad: ({ location }) => {
    if (location.pathname === "/index") throw redirect({ to: "/", replace: true });
  },
  head: ({ matches }) => ({
    meta: [
      { charSet: "utf-8" },
      // `viewport-fit=cover` : l'écran va jusqu'aux bords, et la zone sûre —
      // la barre de gestes d'Android — se gère par `env(safe-area-inset-*)`.
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: titreDeLaPage(matches, libelleHorsArbre) },
      {
        name: "description",
        content:
          "Suite comptable augmentée : lecture citée des pièces, écritures déterministes, supervision par expert-comptable.",
      },
      { name: "author", content: "Algoria Factory" },
      // `theme-color` est écrit dans `RootShell` : voir pourquoi là-bas.
      { property: "og:title", content: "Malica Office" },
      {
        property: "og:description",
        content: "Comptabilité augmentée, chaque chiffre se vérifie. Système Comptable Tunisien.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
    links: [
      /*
       * La feuille commune, et elle seule : celles de la PME et du cabinet
       * viennent avec leurs écrans (`components/malica/surface-*.tsx`). Les
       * polices sont embarquées avec elle : rien ne se charge depuis un tiers,
       * et l'arabe s'affiche hors ligne aussi. Aucune n'est préchargée :
       * mesuré, précharger Inter n'avançait pas le premier rendu et prenait de
       * la bande à la feuille ; la police de repli aux mesures d'Inter
       * (`polices.css`) empêche le texte de bouger quand elle arrive.
       */
      {
        rel: "stylesheet",
        href: appCss,
      },
      /*
       * L'icône porte la marque ALGORIA, et elle vient du kit.
       *
       * 11 octobre 2026 : « le favicon de lovable doit être supprimé et
       * remplacé par algoria ». L'onglet affichait encore l'icône de l'outil
       * qui a servi à démarrer le projet — sur un produit qu'un dirigeant
       * ouvre devant son comptable, c'est la marque de quelqu'un d'autre.
       *
       * Deux fichiers et non un : `favicon.ico` porte trois tailles pour
       * l'onglet, et l'icône Apple manquait — sans elle, un raccourci ajouté
       * depuis Safari prend une capture de la page.
       */
      { rel: "icon", href: "/favicon.ico", type: "image/x-icon" },
      { rel: "apple-touch-icon", href: "/apple-touch-icon.png", sizes: "180x180" },
      // L'application s'installe depuis le navigateur (ANO-033) : le manifeste
      // dit son nom, ses icônes et qu'elle s'ouvre en plein écran.
      { rel: "manifest", href: "/manifest.webmanifest" },
    ],
    scripts: [
      { children: LANGUE_AVANT_RENDU },
      { children: APPARENCE_AVANT_RENDU },
      { children: POLICES_APRES_RENDU },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    // Les scripts en tête ont pu changer la langue et poser `dark` avant
    // l'hydratation : l'écart sur ces attributs et sur `class` est voulu.
    <html lang="fr" dir="ltr" suppressHydrationWarning>
      <head>
        {/*
         * La barre du navigateur (et l'écran de lancement de l'application
         * installée) prend la couleur du fond. Elle était blanche au-dessus
         * d'un écran Ink — le défaut — : le flash que `APPARENCE_AVANT_RENDU`
         * existe pour éviter. Une entrée par schéma du système, toutes deux
         * sur le DÉFAUT (Ink, quel que soit le système : voir `apparence.ts`) ;
         * le script de tête puis `appliquer` les recalent sur le choix de la
         * personne. Ici et non dans `head()` : le routeur n'y garde qu'une
         * balise par `name`, et la seconde disparaissait.
         */}
        <meta
          name="theme-color"
          content={COULEUR_DE_FOND.ink}
          media="(prefers-color-scheme: light)"
          suppressHydrationWarning
        />
        <meta
          name="theme-color"
          content={COULEUR_DE_FOND.ink}
          media="(prefers-color-scheme: dark)"
          suppressHydrationWarning
        />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

/** Sous le fournisseur de traductions : le titre suit la langue affichée. */
function TitreDeLOnglet() {
  useTitreDeLaPage();
  return null;
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  // À la racine : le thème vaut pour toute l'application, cabinet compris, et
  // il survit à la navigation. Le poser sur l'écran des réglages ne l'aurait
  // tenu que le temps d'y rester.
  useApparence();

  // En developpement seulement : rapporte la PILE d une erreur au poste de
  // l atelier. Sans elle, un defaut propre a un appareil ne livre que son
  // texte, et l on corrige a l aveugle.
  useEffect(() => installerJournalAtelier(), []);

  // Le service worker de l'application installable (ANO-033) : en production,
  // dans le navigateur seulement. La coque Android a ses propres mises à
  // jour (« en vol ») et n'en veut pas.
  useEffect(() => {
    if (!import.meta.env.PROD || estNatif() || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch((e: unknown) => {
      console.warn("service worker non enregistré", e);
    });
    // L'annonce « installable » vient tôt et une fois : elle est gardée pour l'écran
    // « Malica Office sur votre téléphone » de l'arrivée.
    return ecouterLInvitationAInstaller();
  }, []);

  // Le transport a vu la session finir — un jeton long refusé, deux 401 de
  // suite. Ce qui était affiché appartenait à cette session : on l'oublie,
  // et l'on revient à la porte.
  useEffect(
    () =>
      ecouterLaDeconnexion(() => {
        queryClient.clear();
        // Et sur l'appareil : rien de cette session ne doit y rester.
        void oublierLeCache();
        void router.navigate({ to: "/auth", replace: true });
      }),
    [queryClient, router],
  );

  // Une déconnexion que le serveur n'a pas encore confirmée se redit d'elle-même.
  useEffect(() => auRetour(() => void transport().reprendreLesFermetures()), []);

  useBoutonRetour();

  useLienDApp();

  /*
   * Le clavier des tablettes et du bureau : `Échap` ferme ce qui est ouvert
   * par-dessus, exactement comme le bouton retour d'Android. Même pile, deux
   * portes.
   *
   * Mesuré avant : panneau de Malica ouvert, `Échap` pressé, panneau toujours
   * là. Le cabinet avait son écouteur, la PME non — donc sur une tablette
   * avec clavier, on entrait dans le fil de Malica et on n'en sortait plus
   * sans souris.
   */
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === "Escape" && fermerLaDerniereSuperposition()) e.preventDefault();
    };
    window.addEventListener("keydown", surTouche);
    return () => window.removeEventListener("keydown", surTouche);
  }, []);

  // Les plantages de la coque partent chez Sentry — dans la coque seulement,
  // et jamais un document (voir `lib/telemetrie.ts`).
  useEffect(() => {
    void demarrerLaTelemetrie();
  }, []);

  // Le premier écran est là : l'écran de lancement peut tomber, et la coque
  // s'inscrit sur le canal de mise à jour en vol de sa cible.
  useEffect(() => {
    void coque().demarrage.pret();
    // Une version native plus récente sur Google Play : téléchargée sans interrompre.
    void coque()
      .misesAJour.proposerLaVersionDuMagasin()
      .catch((raison) => noterAuJournal("version du magasin", raison));
    if (!MISE_A_JOUR_EN_VOL) return;
    void coque()
      .misesAJour.suivreLeCanal(CANAL)
      .catch((raison) => noterAuJournal("canal de mise à jour", raison));
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <TitreDeLOnglet />
        {/* Le premier arrêt de chaque page : passer la navigation (recette H-10). */}
        <LienDEvitement />
        <GardeDeVersion>
          <VerrouDeLApp>
            {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
            <Outlet />
          </VerrouDeLApp>
        </GardeDeVersion>
        <AvisDeLaCoque />
      </I18nProvider>
    </QueryClientProvider>
  );
}
