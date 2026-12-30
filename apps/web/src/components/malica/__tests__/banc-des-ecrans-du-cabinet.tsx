/**
 * Un banc pour monter un écran de la comptabilité devant un serveur simulé.
 *
 * L'écran, ses lectures, son cache et le dictionnaire français sont les vrais ; seul `office()`
 * répond d'ici. Une méthode que l'épreuve n'a pas réglée rend une liste vide : une lecture
 * réussie, sans rien dedans.
 *
 * Chaque épreuve remplace elle-même les modules (`vi.mock` se hisse par fichier) et prend ici
 * leur contenu : `serveur.office`, `routeur`, `contexteDuCabinet`.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { expect, vi } from "vitest";

import { I18nProvider } from "@/i18n";
import type { ClientSummary } from "@malica/socle/ports/repositories";

export const CABINET = { id: "cabinet", name: "Comptabilité d'essai", currency: "TND" };

type Reponse = (...args: never[]) => unknown;

function creerLeServeur() {
  const reponses = new Map<string, Reponse>();
  const recus: Array<{ methode: string; args: unknown[] }> = [];
  const depot = (nom: string) =>
    new Proxy(
      {},
      {
        get:
          (_c, geste: string) =>
          async (...args: unknown[]) => {
            const methode = `${nom}.${geste}`;
            recus.push({ methode, args });
            const reponse = reponses.get(methode);
            return reponse ? await reponse(...(args as never[])) : [];
          },
      },
    );
  return {
    office: () => new Proxy({}, { get: (_c, nom: string) => depot(nom) }),
    /** Ce que rend une lecture ou un geste, par exemple `"collab.members"`. */
    repond(methode: string, reponse: Reponse) {
      reponses.set(methode, reponse);
    },
    /** La lecture échoue jusqu'à ce qu'on la règle de nouveau. */
    tombe(methode: string) {
      reponses.set(methode, async () => {
        throw new Error("service indisponible");
      });
    },
    appels: (methode: string) => recus.filter((r) => r.methode === methode).map((r) => r.args),
    remettreANeuf() {
      reponses.clear();
      recus.length = 0;
      reponses.set("acces.monAcces", async () => ({ role: "expert", droits: [] }));
      reponses.set("collab.limiteDuMotif", async () => 1000);
      reponses.set("capture.miniature", async () => null);
    },
  };
}

export const serveur = creerLeServeur();

/** Le routeur : une route rend ses options, un lien est une ancre. */
export const routeur = {
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => ({}),
    useParams: () => ({}),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ to, children, className }: { to: string; children?: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
};

export const contexteDuCabinet = {
  useCabinet: () => ({ org: CABINET }),
  useMalicaPanel: () => undefined,
};

export function monter(ecran: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider>{ecran}</I18nProvider>
    </QueryClientProvider>,
  );
}

/** L'écran d'une route de fichier. */
export function monterLaRoute(route: unknown) {
  const Ecran = (route as { options: { component: ComponentType } }).options.component;
  return monter(<Ecran />);
}

export const clientDEssai = (
  tenantId: string,
  name: string,
  extra: Partial<ClientSummary> = {},
): ClientSummary =>
  ({
    tenantId,
    name,
    legalId: null,
    jurisdiction: "TN",
    currency: "TND",
    engagementStatus: "actif",
    mandatDepuis: null,
    mandatJusquau: null,
    archive: false,
    aTraiter: 0,
    ...extra,
  }) as ClientSummary;

/** Laisse finir les lectures en cours : l'écran ne bouge plus. */
export const laisserLire = () => waitFor(() => new Promise((r) => setTimeout(r, 40)));

/**
 * La panne d'une lecture se dit : une alerte, avec un bouton « Réessayer » qui relit
 * `methode`. `guerie` remet la lecture en état avant de cliquer.
 */
export async function laPanneSeDitEtSeReprend(methode: string, guerie: Reponse) {
  await laisserLire();
  const reessayer = screen
    .queryAllByRole("alert")
    .flatMap((alerte) => within(alerte).queryAllByRole("button", { name: "Réessayer" }));
  expect(reessayer.length, "une alerte qui propose de réessayer").toBeGreaterThan(0);
  const avant = serveur.appels(methode).length;
  serveur.repond(methode, guerie);
  for (const bouton of reessayer) fireEvent.click(bouton);
  await waitFor(() => expect(serveur.appels(methode).length).toBeGreaterThan(avant));
  await laisserLire();
  expect(screen.queryAllByRole("button", { name: "Réessayer" })).toEqual([]);
}
