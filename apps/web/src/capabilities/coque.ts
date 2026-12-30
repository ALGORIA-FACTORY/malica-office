/**
 * La coque — ce que l'application sait de l'enveloppe qui la porte.
 *
 * Deux questions, qu'il ne faut jamais confondre :
 *
 *   CIBLE_COQUE   à la compilation : ce bundle est-il celui qu'on embarque dans
 *                 la coque ? Décide de ce qui ENTRE dans le paquet — le coffre,
 *                 les greffons. Le tree-shaking retire l'autre branche.
 *
 *   estNatif()    à l'exécution : ce bundle tourne-t-il DANS la coque, ou dans
 *                 un navigateur ? Décide des comportements — jeton porteur ou
 *                 cookie, scanner de l'appareil ou cadrage de la page.
 *
 * Un bundle de coque ouvert dans Chrome (`vite preview --mode coque-staging`)
 * a CIBLE_COQUE vrai et estNatif() faux : il se comporte comme le web, et
 * c'est ce qui permet de l'éprouver sans téléphone.
 *
 * Même patron que `numerisation.ts` : le monde natif est derrière une
 * interface, jamais un import direct. Les greffons de Capacitor viennent en
 * import différé, au moment où l'on en a besoin, et jamais dans un navigateur.
 */

import { versionInferieure } from "@malica/socle/version";

import { baseApi } from "../lib/transport/base";
import { cheminDuLienDApp, type LienRecu } from "./liens-de-l-app";

// Forme pointée : Vite la remplace à la compilation (`src/env.d.ts`).
export const CIBLE_COQUE = import.meta.env.VITE_CIBLE === "coque";

/**
 * LE COMMERCE — le seul interrupteur de tout ce qui vend.
 *
 * Prix, offres, recharges, paiement, acceptation d'un abonnement proposé :
 * rien de cela n'entre dans le bundle de la coque (règles de Google Play sur
 * les biens numériques — décision du 22 octobre 2026). C'est une constante de
 * COMPILATION, pas un test d'exécution : le tree-shaking retire la branche du
 * paquet, et la CI vérifie que le bundle de la coque n'en garde aucune trace
 * (`outils/coque-sans-commerce.mjs`). Le serveur tient la même règle pour une
 * coque qui l'oublierait (`METHODES_COMMERCIALES`, `@malica/socle/commerce`).
 */
//
// La valeur vient de Vite (`__COMMERCE__`, `vite.config.ts`), remplacée dans
// le texte de chaque module AVANT le graphe : une route qui charge une page
// commerciale en différé écrit `__COMMERCE__ ? lazyRouteComponent(…) : …`
// directement, pour que l'import différé disparaisse du paquet de la coque —
// une constante importée n'est pliée qu'après le découpage en morceaux, et le
// morceau resterait (relevé le 23 octobre par `coque-sans-commerce.mjs`).
export const COMMERCE: boolean = __COMMERCE__;

/** Vrai dans la coque iOS ou Android ; faux dans un navigateur. */
export function estNatif(): boolean {
  // `Capacitor` n'est posé sur la fenêtre que par la coque native.
  const global = globalThis as { Capacitor?: { isNativePlatform?: () => boolean } };
  return global.Capacitor?.isNativePlatform?.() === true;
}

/**
 * Vrai pour l'application installée depuis le navigateur (PWA, ANO-033) :
 * elle s'ouvre en plein écran, sans barre d'adresse.
 */
export function estInstallee(): boolean {
  try {
    return globalThis.matchMedia?.("(display-mode: standalone)").matches === true;
  } catch {
    return false;
  }
}

/**
 * Ce que la coque dit d'elle à l'API : « coque-android/0.1.0 », « pwa/0.1.0 »
 * depuis l'application installée, ou « web/0.1.0 » depuis un onglet. L'API en
 * tire l'origine de ses traces. La version est celle du dépôt, posée au
 * build ; sans elle, « atelier » — que l'API ignore, comme il se doit.
 */
export function versionClient(): string {
  const version = (import.meta.env["VITE_VERSION_CLIENT"] as string | undefined) ?? "0.0.0";
  if (!CIBLE_COQUE) return `${estInstallee() ? "pwa" : "web"}/${version}`;
  const global = globalThis as { Capacitor?: { getPlatform?: () => string } };
  const plateforme = global.Capacitor?.getPlatform?.() ?? "web";
  return `coque-${plateforme}/${version}`;
}

/** Les raccourcis de l'icône : photographier une pièce, déposer un PDF. */
export const RACCOURCIS = ["photo", "pdf"] as const;
export type Raccourci = (typeof RACCOURCIS)[number];

/** L'icône Android de chaque raccourci (`android/app/src/main/res/drawable`). */
const ICONE_DU_RACCOURCI: Record<Raccourci, string> = {
  photo: "ic_raccourci_photo",
  pdf: "ic_raccourci_pdf",
};

function estUnRaccourci(id: string): id is Raccourci {
  return (RACCOURCIS as readonly string[]).includes(id);
}

/** Un partage reçu : ce qui a pu être lu, et combien de fichiers ne l'ont pas été. */
export interface PartageRecu {
  fichiers: File[];
  illisibles: number;
}

/**
 * Un fichier partagé, tel que le greffon le remet : une copie dans le cache
 * de l'application, lue par le serveur local de la WebView. Un fichier
 * illisible est écarté sans faire tomber les autres du lot, et compté : la
 * personne croirait sinon l'avoir déposé.
 */
export async function fichiersPartages(
  recus: readonly { uri: string; name: string; mimeType: string }[],
  lire: (uri: string) => Promise<Blob>,
): Promise<PartageRecu> {
  const fichiers: File[] = [];
  let illisibles = 0;
  for (const recu of recus) {
    try {
      const blob = await lire(recu.uri);
      const type = recu.mimeType || blob.type;
      fichiers.push(new File([blob], recu.name || "piece", { type }));
    } catch {
      illisibles += 1;
    }
  }
  return { fichiers, illisibles };
}

/** Ce que l'application demande à la coque, et rien de plus. */
export interface PontCoque {
  app: {
    /** L'application revient au premier plan — un téléphone déverrouillé. */
    surReprise(rappel: () => void): () => void;
    /** L'application passe en arrière-plan (écran éteint, autre application). */
    surPause(rappel: () => void): () => void;
    /** Le bouton retour d'Android. Sans auditeur, la coque quitte. */
    surBoutonRetour(rappel: () => void): () => void;
    quitter(): void;
  };
  reseau: {
    surChangement(rappel: (enLigne: boolean) => void): () => void;
  };
  demarrage: {
    /** Le premier écran est rendu : l'écran de lancement peut tomber. */
    pret(): Promise<void>;
  };
  misesAJour: {
    /**
     * Le canal de mise à jour en vol de cette cible (staging, pilote,
     * production). La coque y prend le bundle web publié par `ota.yml` sans
     * repasser par le magasin.
     */
    suivreLeCanal(canal: string): Promise<void>;
    /**
     * Une nouvelle version NATIVE attend sur Google Play (un greffon, une
     * permission : ce que la mise à jour en vol ne transporte pas). Play la
     * télécharge en arrière-plan, sous sa propre bannière ; elle s'installe
     * au démarrage suivant, avant tout geste : le dirigeant n'est jamais
     * interrompu au milieu d'une pièce (le scanner et le sélecteur de PDF
     * mettent l'app en pause, une pause ne vaut donc pas départ). Sans services Google (émulateur de la
     * CI, téléphone dégooglisé), rien ne se passe.
     */
    proposerLaVersionDuMagasin(): Promise<void>;
    /**
     * Prend tout de suite la mise à jour en vol, si elle atteint la version que
     * l'API exige ; la page redémarre alors sur elle. Faux si aucune ne suffit
     * ou si elle ne s'installe pas : il reste le magasin.
     */
    prendreEnVol(versionMinimale: string | null): Promise<boolean>;
    /**
     * La fiche de CETTE application sur Google Play : l'identifiant est celui
     * que l'appareil fait tourner. Lève si rien ne sait l'ouvrir.
     */
    ouvrirLeMagasin(): Promise<void>;
  };
  entrees: {
    /**
     * « Partager vers Malica » : des images ou des PDF arrivent d'une autre
     * application (WhatsApp, Gmail, la Galerie). Un partage reçu avant que la
     * page n'écoute — l'app était fermée — est gardé par la coque et remis au
     * premier auditeur.
     */
    surPartage(rappel: (recu: PartageRecu) => void): () => void;
    /**
     * Un lien d'app (Android App Links) : un lien https vers l'app web ouvert
     * sur le téléphone, rendu en chemin d'écran, ou reconnu pour une page qui
     * n'existe que sur le web (`liens-de-l-app.ts`). Le lien qui a LANCÉ l'app
     * est remis au premier auditeur, les suivants au fil de l'eau.
     */
    surLien(rappel: (recu: LienRecu) => void): () => void;
    /** Un raccourci de l'icône (appui long sur l'icône du lanceur). */
    surRaccourci(rappel: (raccourci: Raccourci) => void): () => void;
    /** Les raccourcis de l'icône, dans la langue de l'écran. */
    poserLesRaccourcis(
      libelles: Record<Raccourci, { titre: string; detail: string }>,
    ): Promise<void>;
  };
  versions: {
    /**
     * L'application native que l'appareil fait tourner — celle du magasin —
     * et son numéro de construction. Les écrans, eux, disent leur version par
     * `versionClient()` : en vol, ils sont souvent plus récents que l'app.
     */
    native(): Promise<{ version: string; build: string } | null>;
  };
  identite: {
    /**
     * « Continuer avec Google » dans l'application installée : le sélecteur de
     * comptes d'Android (Credential Manager), seule voie que Google accepte hors
     * d'un vrai navigateur. `disponible()` est faux dans une coque plus ancienne
     * qui a reçu ces écrans par la mise à jour en vol sans le greffon natif :
     * le bouton ne s'y montre pas, plutôt que d'échouer au toucher.
     */
    google: {
      disponible(): Promise<boolean>;
      /**
       * Le jeton d'identité de Google pour le compte choisi, émis pour notre
       * client web (`clientWeb`) : l'API le vérifie comme celui du site.
       * `null` si la personne referme le sélecteur.
       */
      jeton(clientWeb: string): Promise<string | null>;
    };
  };
  langue: {
    /**
     * La langue choisie pour l'application dans les réglages d'Android
     * (Applications › Malica Office › Langue), ou `null` si la personne suit
     * celle du téléphone. Seules les langues de l'écran sont proposées
     * (`res/xml/locales_config.xml`).
     */
    lire(): Promise<string | null>;
    /** La langue de l'écran devient celle de l'application pour Android. */
    poser(langue: string): Promise<void>;
  };
  avis: {
    /**
     * La fiche d'avis de Google Play, par-dessus l'application. Google décide
     * seul de la montrer ou non (quota par personne) et ne dit jamais si un
     * avis a été laissé : la page ne doit rien en conclure.
     */
    demander(): Promise<void>;
  };
  integrite: {
    /**
     * Un jeton Play Integrity pour ce défi du serveur : Google y atteste que
     * l'application est celle de Play, non modifiée, sur un appareil
     * authentique. Seul le serveur sait le lire. `null` sans services Google.
     */
    jeton(defi: string, projetCloud: number): Promise<string | null>;
  };
  verrou: {
    /** L'appareil sait-il reconnaître son propriétaire (empreinte, visage, code) ? */
    disponible(): Promise<boolean>;
    /**
     * Demande à Android de reconnaître le propriétaire. Vrai s'il est
     * reconnu ; faux s'il renonce ou échoue.
     */
    verifier(textes: { titre: string; detail: string; annuler: string }): Promise<boolean>;
    /**
     * L'écran protégé : aucun aperçu dans les applications récentes, aucune
     * capture. Posé tant que le verrouillage est actif.
     */
    proteger(protege: boolean): Promise<void>;
  };
  apparence: {
    /**
     * L'application vient de passer en sombre ou en clair : les icônes de la
     * barre d'état (heure, batterie) suivent, sinon elles disparaissent sur
     * un fond de la même couleur. La coque suit le thème du téléphone par
     * défaut ; c'est l'application qui a le dernier mot (`apparence.ts`).
     */
    appliquer(sombre: boolean): void;
  };
}

/** La personne a refermé le sélecteur de comptes : ce n'est pas une erreur à afficher. */
export function estUneAnnulation(e: unknown): boolean {
  return (e as { code?: unknown } | null)?.code === "USER_CANCELLED";
}

/**
 * Vrai une fois par ouverture de l'application. La mémoire d'onglet survit au
 * rechargement de la page et s'éteint avec la WebView, comme le lien de
 * lancement. Elle ne garde pas le lien : il peut porter un secret.
 */
function premiereLectureDuLancement(): boolean {
  const cle = "malica.lien-de-lancement.lu";
  try {
    if (sessionStorage.getItem(cle)) return false;
    sessionStorage.setItem(cle, "1");
  } catch {
    // Mémoire refusée : le lien est remis de nouveau, et la page n'en bouge pas.
  }
  return true;
}

/** Un auditeur posé par un greffon dont l'import est différé. */
function auditeurDiffere(
  poser: () => Promise<{ remove: () => Promise<void> } | { remove: () => void }>,
): () => void {
  let retire = false;
  let poignee: { remove: () => Promise<void> | void } | null = null;
  void poser().then((p) => {
    if (retire) void p.remove();
    else poignee = p;
  });
  return () => {
    retire = true;
    void poignee?.remove();
  };
}

/** Le greffon de l'application elle-même (`LangueDeLAppPlugin.java`), inscrit au démarrage. */
interface GreffonDeLangue {
  lire(): Promise<{ langue?: string }>;
  poser(options: { langue: string }): Promise<void>;
}

// Enveloppé : un greffon de Capacitor est un mandataire qui répond à `then`, il ne
// se rend donc pas tel quel par une promesse.
let langueNative: Promise<{ greffon: GreffonDeLangue }> | null = null;

/** Le greffon de l'écran protégé (`EcranProtegePlugin.java`). */
interface GreffonDEcran {
  poser(options: { protege: boolean }): Promise<void>;
}

let ecranNatif: Promise<{ greffon: GreffonDEcran }> | null = null;

function greffonDEcran(): Promise<{ greffon: GreffonDEcran }> {
  ecranNatif ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    greffon: registerPlugin<GreffonDEcran>("EcranProtege"),
  }));
  return ecranNatif;
}

function greffonDeLangue(): Promise<{ greffon: GreffonDeLangue }> {
  langueNative ??= import("@capacitor/core").then(({ registerPlugin }) => ({
    greffon: registerPlugin<GreffonDeLangue>("LangueDeLApp"),
  }));
  return langueNative;
}

function pontNatif(): PontCoque {
  return {
    app: {
      surReprise: (rappel) =>
        auditeurDiffere(async () => {
          const { App } = await import("@capacitor/app");
          return App.addListener("resume", rappel);
        }),
      surPause: (rappel) =>
        auditeurDiffere(async () => {
          const { App } = await import("@capacitor/app");
          return App.addListener("pause", rappel);
        }),
      surBoutonRetour: (rappel) =>
        auditeurDiffere(async () => {
          const { App } = await import("@capacitor/app");
          return App.addListener("backButton", rappel);
        }),
      quitter() {
        void import("@capacitor/app").then(({ App }) => App.exitApp());
      },
    },
    reseau: {
      surChangement: (rappel) =>
        auditeurDiffere(async () => {
          const { Network } = await import("@capacitor/network");
          return Network.addListener("networkStatusChange", (s) => rappel(s.connected));
        }),
    },
    demarrage: {
      async pret() {
        /*
         * Capgo : l'application a démarré et rendu. Sans ce signal dans les
         * dix secondes, la coque tient le bundle pour cassé et revient au
         * précédent au prochain lancement — c'est le filet de la mise à jour
         * en vol, et il ne se tend qu'ici, après le premier écran.
         */
        void import("@capgo/capacitor-updater")
          .then(({ CapacitorUpdater }) => CapacitorUpdater.notifyAppReady())
          .catch(() => undefined);
        /*
         * Les barres système sont celles du cœur de Capacitor (SystemBars) :
         * l'écran va jusqu'aux bords sur toutes les versions d'Android
         * (`EdgeToEdge.enable`, `MainActivity.java`) et la page réserve les
         * zones sûres (`pt-safe`, `styles.css`). L'ancien greffon StatusBar
         * appelait `Window.setStatusBarColor`, déprécié depuis Android 15 et
         * relevé par Play sur la 0.2.158 : il n'est plus embarqué.
         */
        const { SplashScreen } = await import("@capacitor/splash-screen");
        await SplashScreen.hide();
      },
    },
    versions: {
      async native() {
        const { App } = await import("@capacitor/app");
        // Un objet neuf, jamais le greffon ni sa réponse telle quelle.
        const info = await App.getInfo();
        return { version: info.version, build: info.build };
      },
    },
    apparence: {
      appliquer(sombre) {
        void import("@capacitor/core")
          .then(({ SystemBars, SystemBarsStyle }) =>
            SystemBars.setStyle({ style: sombre ? SystemBarsStyle.Dark : SystemBarsStyle.Light }),
          )
          .catch(() => undefined);
      },
    },
    misesAJour: {
      async suivreLeCanal(canal) {
        const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
        const actuel = await CapacitorUpdater.getChannel().catch(() => null);
        if (actuel?.channel === canal) return;
        await CapacitorUpdater.setChannel({ channel: canal, triggerAutoUpdate: true });
      },
      async proposerLaVersionDuMagasin() {
        const { AppUpdate, AppUpdateAvailability, FlexibleUpdateInstallStatus } =
          await import("@capawesome/capacitor-app-update");
        const info = await AppUpdate.getAppUpdateInfo().catch(() => null);
        if (!info) return;
        // Téléchargée lors d'une session précédente : elle s'installe ici, au démarrage, avant que
        // le dirigeant n'ouvre le scanner ou le sélecteur de PDF. Jamais sur une simple « pause » :
        // ces deux écrans natifs mettent l'activité en pause, et l'installation, qui relance l'app,
        // perdrait la pièce en cours.
        if (info.installStatus === FlexibleUpdateInstallStatus.DOWNLOADED) {
          await AppUpdate.completeFlexibleUpdate().catch(() => undefined);
          return;
        }
        if (info.updateAvailability !== AppUpdateAvailability.UPDATE_AVAILABLE) return;
        if (!info.flexibleUpdateAllowed) return;
        // Téléchargée pendant cette session : elle attend le prochain démarrage.
        await AppUpdate.startFlexibleUpdate().catch(() => undefined);
      },
      async prendreEnVol(versionMinimale) {
        const { CapacitorUpdater } = await import("@capgo/capacitor-updater");
        try {
          const { url, version, sessionKey, checksum, manifest } =
            await CapacitorUpdater.getLatest();
          if (!url || !version) return false;
          if (versionMinimale && versionInferieure(version, versionMinimale)) return false;
          const { id } = await CapacitorUpdater.download({
            url,
            version,
            // Un envoi signé porte sa clé de session et sa somme : sans elles, il est refusé.
            ...(sessionKey ? { sessionKey } : {}),
            ...(checksum ? { checksum } : {}),
            ...(manifest ? { manifest } : {}),
          });
          await CapacitorUpdater.set({ id });
          return true;
        } catch {
          // Réseau coupé, contrôle refusé : le magasin reste ouvert.
          return false;
        }
      },
      async ouvrirLeMagasin() {
        const [{ App }, { AppUpdate }] = await Promise.all([
          import("@capacitor/app"),
          import("@capawesome/capacitor-app-update"),
        ]);
        const { id } = await App.getInfo();
        await AppUpdate.openAppStore({ androidPackageName: id });
      },
    },
    identite: {
      google: {
        async disponible() {
          const { Capacitor } = await import("@capacitor/core");
          return Capacitor.isPluginAvailable("SocialLogin");
        },
        async jeton(clientWeb) {
          const { SocialLogin } = await import("@capgo/capacitor-social-login");
          await SocialLogin.initialize({
            // Seul le jeton d'identité sert : pas d'autorisation sur les API de Google
            // à demander après le choix du compte.
            google: {
              webClientId: clientWeb,
              mode: "online",
              skipAuthOnlyAuthorizationAfterSignIn: true,
            },
          });
          try {
            // Aucune liste de portées : le greffon demande déjà openid, email et profile, et
            // sur une activité Capacitor ordinaire il refuse toute liste, même celle-là
            // (« You CANNOT use scopes without modifying the main activity »), avant même
            // d'ouvrir le sélecteur. C'est ce refus qu'a vu le premier essai sur un vrai
            // téléphone, le 23/12/2026.
            const { result } = await SocialLogin.login({
              provider: "google",
              options: { style: "bottom" },
            });
            return "idToken" in result ? result.idToken : null;
          } catch (e) {
            if (estUneAnnulation(e)) return null;
            throw e;
          }
        },
      },
    },
    langue: {
      async lire() {
        const { greffon } = await greffonDeLangue();
        return (await greffon.lire().catch(() => ({ langue: undefined }))).langue ?? null;
      },
      async poser(langue) {
        const { greffon } = await greffonDeLangue();
        await greffon.poser({ langue }).catch(() => undefined);
      },
    },
    avis: {
      async demander() {
        const { AppReview } = await import("@capawesome/capacitor-app-review");
        await AppReview.requestReview().catch(() => undefined);
      },
    },
    integrite: {
      async jeton(defi, projetCloud) {
        const { PlayIntegrity } = await import("@capacitor-community/play-integrity");
        try {
          const { token } = await PlayIntegrity.requestIntegrityToken({
            nonce: defi,
            googleCloudProjectNumber: projetCloud,
          });
          return token;
        } catch {
          // Sans services Google (émulateur, téléphone dégooglisé) : rien à attester.
          return null;
        }
      },
    },
    verrou: {
      async disponible() {
        const { NativeBiometric } = await import("@capgo/capacitor-native-biometric");
        const etat = await NativeBiometric.isAvailable({ useFallback: true }).catch(() => null);
        return etat?.isAvailable === true;
      },
      async verifier(textes) {
        const { NativeBiometric } = await import("@capgo/capacitor-native-biometric");
        try {
          await NativeBiometric.verifyIdentity({
            title: textes.titre,
            description: textes.detail,
            negativeButtonText: textes.annuler,
            useFallback: true,
          });
          return true;
        } catch {
          return false;
        }
      },
      async proteger(protege) {
        const { greffon } = await greffonDEcran();
        await greffon.poser({ protege }).catch(() => undefined);
      },
    },
    entrees: {
      surPartage: (rappel) =>
        auditeurDiffere(async () => {
          const [{ CapacitorShareTarget }, { Capacitor }] = await Promise.all([
            import("@capgo/capacitor-share-target"),
            import("@capacitor/core"),
          ]);
          return CapacitorShareTarget.addListener("shareReceived", (recu) => {
            void fichiersPartages(recu.files, async (uri) => {
              const reponse = await fetch(Capacitor.convertFileSrc(uri));
              if (!reponse.ok) throw new Error(`partage illisible (${reponse.status})`);
              return reponse.blob();
            }).then((lu) => {
              if (lu.fichiers.length > 0 || lu.illisibles > 0) rappel(lu);
            });
          });
        }),
      surLien: (rappel) =>
        auditeurDiffere(async () => {
          const { App } = await import("@capacitor/app");
          const origine = baseApi();
          const remettre = (lien: string | undefined) => {
            const recu = lien ? cheminDuLienDApp(lien, origine) : null;
            if (recu) rappel(recu);
          };
          const lancement = await App.getLaunchUrl().catch(() => undefined);
          // Android garde ce lien tant que l'application vit : une page rechargée
          // (mise à jour en vol) le relirait et ramènerait la personne en arrière.
          if (lancement?.url && premiereLectureDuLancement()) remettre(lancement.url);
          return App.addListener("appUrlOpen", (evenement) => remettre(evenement.url));
        }),
      surRaccourci: (rappel) =>
        auditeurDiffere(async () => {
          const { AppShortcuts } = await import("@capawesome/capacitor-app-shortcuts");
          return AppShortcuts.addListener("click", ({ shortcutId }) => {
            if (estUnRaccourci(shortcutId)) rappel(shortcutId);
          });
        }),
      async poserLesRaccourcis(libelles) {
        const { AppShortcuts } = await import("@capawesome/capacitor-app-shortcuts");
        await AppShortcuts.set({
          shortcuts: RACCOURCIS.map((id) => ({
            id,
            title: libelles[id].titre,
            description: libelles[id].detail,
            androidIcon: ICONE_DU_RACCOURCI[id],
          })),
        }).catch(() => undefined);
      },
    },
  };
}

/** Le navigateur : les mêmes gestes, avec ce que la page sait faire. */
function pontNavigateur(): PontCoque {
  return {
    app: {
      surReprise(rappel) {
        const sur = () => {
          if (document.visibilityState === "visible") rappel();
        };
        document.addEventListener("visibilitychange", sur);
        return () => document.removeEventListener("visibilitychange", sur);
      },
      surPause(rappel) {
        const sur = () => {
          if (document.visibilityState === "hidden") rappel();
        };
        document.addEventListener("visibilitychange", sur);
        return () => document.removeEventListener("visibilitychange", sur);
      },
      // Pas de bouton retour matériel dans un navigateur : le sien suffit.
      surBoutonRetour: () => () => undefined,
      quitter: () => undefined,
    },
    reseau: {
      surChangement(rappel) {
        const enLigne = () => rappel(true);
        const horsLigne = () => rappel(false);
        window.addEventListener("online", enLigne);
        window.addEventListener("offline", horsLigne);
        return () => {
          window.removeEventListener("online", enLigne);
          window.removeEventListener("offline", horsLigne);
        };
      },
    },
    demarrage: { pret: async () => undefined },
    // Pas de mise à jour en vol dans un navigateur : il recharge la page.
    misesAJour: {
      suivreLeCanal: async () => undefined,
      proposerLaVersionDuMagasin: async () => undefined,
      prendreEnVol: async () => false,
      ouvrirLeMagasin: async () => window.location.reload(),
    },
    // Ni partage entrant ni icône de lanceur : le glisser-déposer du poste suffit.
    entrees: {
      surPartage: () => () => undefined,
      surLien: () => () => undefined,
      surRaccourci: () => () => undefined,
      poserLesRaccourcis: async () => undefined,
    },
    // Le site a le bouton officiel de Google (`ContinuerAvecGoogle`) ; la coque, le sélecteur.
    identite: { google: { disponible: async () => false, jeton: async () => null } },
    // Pas d'application native autour d'un navigateur.
    versions: { native: async () => null },
    // La langue du site est celle de l'écran, rangée par la page.
    langue: { lire: async () => null, poser: async () => undefined },
    // Ni fiche d'avis, ni attestation Play, ni verrou de l'appareil hors de la coque.
    avis: { demander: async () => undefined },
    integrite: { jeton: async () => null },
    verrou: {
      disponible: async () => false,
      verifier: async () => true,
      proteger: async () => undefined,
    },
    // Le navigateur peint sa propre barre ; `color-scheme` suffit.
    apparence: { appliquer: () => undefined },
  };
}

let instance: PontCoque | null = null;

export function coque(): PontCoque {
  if (!instance) instance = estNatif() ? pontNatif() : pontNavigateur();
  return instance;
}
