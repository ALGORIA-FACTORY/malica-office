/**
 * Monter un vrai écran devant un serveur simulé — partagé par les épreuves des écrans d'espace.
 *
 * Le routeur, les requêtes, les textes et les composants sont les vrais ; seul le serveur est
 * simulé, appel par appel (`depot.methode`). Un appel que l'épreuve n'a pas prévu reste sans
 * réponse : il ne fabrique ni une réussite ni une panne.
 *
 *   vi.mock("@/verticals/malica-office/composition", async () => ({
 *     office: (await import("./ecran-et-serveur-simules")).officeSimule,
 *   }));
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRoute,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { expect, vi } from "vitest";

import { fr } from "@malica/socle/messages-fr";

import { PmeProvider, type PmeContextValue } from "@/components/malica/pme-context";
import { I18nProvider } from "@/i18n";
import { writeActiveOrgId } from "@/lib/active-org";
import { ouverturesDuForfait } from "@/lib/forfait";

type Reponse = (...args: never[]) => unknown;

/** Le serveur : ce qu'il répond, et ce qu'on lui a demandé. */
export const serveur = {
  reponses: new Map<string, Reponse>(),
  appels: [] as Array<{ methode: string; args: unknown[] }>,
  /** Ce que chaque appel rend : une valeur, ou une fonction de ses arguments. */
  repond(reponses: Record<string, unknown>) {
    for (const [methode, r] of Object.entries(reponses))
      this.reponses.set(methode, typeof r === "function" ? (r as Reponse) : () => r);
  },
  tombe(...methodes: string[]) {
    for (const m of methodes)
      this.reponses.set(m, () => Promise.reject(new Error("service indisponible")));
  },
  /** Les arguments de chaque appel reçu par cette méthode. */
  demandes(methode: string): unknown[][] {
    return this.appels.filter((a) => a.methode === methode).map((a) => a.args);
  },
  remettreAZero() {
    this.reponses.clear();
    this.appels.length = 0;
  },
};

const depotSimule = (depot: string) =>
  new Proxy({} as Record<string, unknown>, {
    get:
      (_, methode: string) =>
      (...args: unknown[]) => {
        const nom = `${depot}.${methode}`;
        serveur.appels.push({ methode: nom, args });
        const r = serveur.reponses.get(nom);
        return r ? Promise.resolve().then(() => r(...(args as never[]))) : new Promise(() => {});
      },
  });

const depots = new Proxy({} as Record<string, unknown>, {
  get: (_, depot: string) => depotSimule(depot),
});
export const officeSimule = () => depots;

/** La personne connectée : la garde de session la donne à tous les écrans. */
const PERSONNE = { id: "amel", email: "amel@essai.local" };

/** Une société telle que `listMyOrganizations` la rend. */
export const societe = (id: string, name: string, plus: Record<string, unknown> = {}) => ({
  id,
  name,
  kind: "pme",
  role: "dirigeant",
  jurisdiction: "TN",
  currency: "TND",
  legalId: null,
  archiveeLe: null,
  ...plus,
});
/** Une comptabilité, qui suit des sociétés clientes. */
export const comptabilite = (id: string, name: string, plus: Record<string, unknown> = {}) =>
  societe(id, name, { kind: "cabinet", role: "expert", ...plus });

/** Le contexte que la coque de l'espace société donne à ses écrans. */
export function contexteDeLaSociete(plus: Partial<PmeContextValue> = {}): PmeContextValue {
  return {
    tenantId: "alpha",
    entityId: null,
    jurisdiction: "TN",
    currency: "TND",
    packId: "pack-tn",
    orgName: "Alpha SARL",
    matricule: null,
    adresse: null,
    dossiers: [
      { id: "alpha", name: "Alpha SARL", role: "dirigeant", jurisdiction: "TN", currency: "TND" },
    ],
    choisirDossier: writeActiveOrgId,
    societeAffichee: "alpha",
    afficherSociete: (id) => id && writeActiveOrgId(id),
    aUnCabinet: false,
    capture: vi.fn(),
    ouvrirScanner: vi.fn(),
    reprendreLaPhoto: vi.fn(),
    joindreA: vi.fn(),
    capturing: false,
    captureError: null,
    file: {
      elements: [],
      reessayer: vi.fn(),
      recibler: vi.fn(),
      abandonner: async () => null,
    },
    forfait: {
      ligne: null,
      enCours: false,
      illisible: false,
      ouvertures: ouverturesDuForfait(null, undefined),
    },
    ...plus,
  };
}

/** Une page de l'application : sa route, son chemin sous son espace. */
interface Page {
  route: unknown;
  /** Le chemin sous l'espace : « /malica », « / ». */
  chemin: string;
  /** L'espace qui la porte ; absent, la page est sous la racine. */
  sous?: "/_authenticated" | "/_authenticated/pme";
  /** La vraie coque de l'espace société, au lieu du contexte donné. */
  coque?: unknown;
}

/**
 * Ouvre une page à une adresse. Toute autre adresse existe et ne montre rien : l'épreuve lit où
 * l'écran a mené par `adresse()`.
 */
export function ouvrir(page: Page, adresse: string, pme?: PmeContextValue) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 30_000, networkMode: "offlineFirst" },
    },
  });
  const racine = createRootRoute();
  const ailleurs = createRoute({
    getParentRoute: () => racine,
    path: "$",
    component: () => <p>Une autre page</p>,
  });
  const rattacher = (route: unknown, chemin: string, parent: AnyRoute) =>
    (route as AnyRoute).update({
      id: chemin,
      path: chemin,
      getParentRoute: () => parent,
    } as never) as AnyRoute;

  let arbre: AnyRoute;
  if (!page.sous) {
    arbre = racine.addChildren([ailleurs, rattacher(page.route, page.chemin, racine)]);
  } else {
    const connecte = createRoute({
      getParentRoute: () => racine,
      id: "_authenticated",
      beforeLoad: () => ({ user: PERSONNE }),
    });
    if (page.sous === "/_authenticated") {
      connecte.addChildren([rattacher(page.route, page.chemin, connecte)] as never);
    } else {
      const espace = page.coque
        ? rattacher(page.coque, "/pme", connecte)
        : (createRoute({
            getParentRoute: () => connecte,
            path: "/pme",
            component: () => (
              <PmeProvider value={pme ?? contexteDeLaSociete()}>
                <Outlet />
              </PmeProvider>
            ),
          }) as unknown as AnyRoute);
      espace.addChildren([rattacher(page.route, page.chemin, espace)] as never);
      connecte.addChildren([espace] as never);
    }
    arbre = racine.addChildren([ailleurs, connecte]);
  }
  const routeur = createRouter({
    routeTree: arbre,
    history: createMemoryHistory({ initialEntries: [adresse] }),
    defaultPendingMinMs: 0,
  });
  const vue = render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <RouterProvider router={routeur as never} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return {
    ...vue,
    client,
    /** Où l'on est, avec ses paramètres. */
    adresse: () => routeur.state.location.href,
    chemin: () => routeur.state.location.pathname,
  };
}

/** Un composant seul, avec les vrais textes et le contexte de la société. */
export function monter(contenu: ReactNode, pme: PmeContextValue = contexteDeLaSociete()) {
  const racine = createRootRoute({
    component: () => <PmeProvider value={pme}>{contenu}</PmeProvider>,
  });
  const routeur = createRouter({
    routeTree: racine,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30_000 } } })}
    >
      <I18nProvider>
        <RouterProvider router={routeur as never} />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

/** Laisse arriver les réponses déjà parties, et les écrans qui en découlent. */
export const laisserArriver = () => new Promise((r) => setTimeout(r, 60));

/** La lecture est tombée : le serveur l'a bien refusée, et l'écran a eu le temps de le savoir. */
export async function lectureTombee(methode: string) {
  await waitFor(() => expect(serveur.demandes(methode).length).toBeGreaterThan(0));
  await laisserArriver();
}

/** L'écran dit la panne, et « Réessayer » relit ce qui n'a pas pu l'être. */
export async function laPanneSeDitEtSeRelit(methode: string) {
  await lectureTombee(methode);
  expect(
    screen.queryAllByRole("alert").filter((a) => a.textContent?.trim()),
    "la panne se dit",
  ).not.toHaveLength(0);
  const avant = serveur.demandes(methode).length;
  fireEvent.click(screen.getAllByRole("button", { name: fr["common.reessayer"] })[0]!);
  await waitFor(() => expect(serveur.demandes(methode).length).toBeGreaterThan(avant));
}

/** Un geste a échoué : l'écran le dit. */
export async function lEchecSeDit() {
  await waitFor(() =>
    expect(
      screen.queryAllByRole("alert").filter((a) => a.textContent?.trim()),
      "l'échec se dit",
    ).not.toHaveLength(0),
  );
}

/** Combien de fois un texte est écrit à l'écran, titres de fenêtres compris. */
const mentions = (texte: string) =>
  document.body.textContent!.split(texte).length -
  1 +
  [...document.querySelectorAll("[aria-label]")].filter((e) =>
    e.getAttribute("aria-label")!.includes(texte),
  ).length;

/**
 * Un geste qui retire quelque chose à quelqu'un : la première touche n'envoie rien et redit de qui il
 * s'agit ; la seconde, sur le bouton apparu, l'envoie. `parti` dit si le serveur l'a reçu.
 */
export async function seConfirmeAvantDePartir(
  bouton: HTMLElement,
  nommes: string[],
  parti: () => boolean,
) {
  const avant = nommes.map(mentions);
  const boutons = new Set(screen.getAllByRole("button"));
  const textes = new Map([...boutons].map((b) => [b, b.textContent]));
  fireEvent.click(bouton);
  await laisserArriver();
  expect(parti(), "rien ne part à la première touche").toBe(false);
  nommes.forEach((nom, i) =>
    expect(mentions(nom), `la confirmation nomme ${nom}`).toBeGreaterThan(avant[i]!),
  );
  const confirmer = screen
    .getAllByRole("button")
    .find(
      (b) =>
        (!boutons.has(b) || textes.get(b) !== b.textContent) &&
        b.textContent !== fr["common.cancel"],
    );
  expect(confirmer, "un bouton confirme").toBeDefined();
  fireEvent.click(confirmer!);
  await waitFor(() => expect(parti(), "la confirmation l'envoie").toBe(true));
}
