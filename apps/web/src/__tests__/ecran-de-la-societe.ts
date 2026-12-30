/**
 * Un écran de la société, monté pour de vrai devant un serveur simulé.
 *
 * Seuls le routeur et le réseau sont remplacés : l'écran, ses hooks, le contexte de la société, le
 * client de requêtes, les adaptateurs, le transport et les dictionnaires sont ceux de l'application.
 * Une réponse en erreur traverse donc le vrai chemin (`ErreurApi`, `ErreurReseau`) avant l'écran.
 *
 * Importer ce fichier AVANT la route : il pose le routeur simulé.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ComponentType, type ReactNode } from "react";
import { expect, vi } from "vitest";

import { PmeProvider, type PmeContextValue } from "@/components/malica/pme-context";
import { I18nProvider } from "@/i18n";
import { ouverturesDuForfait } from "@/lib/forfait";
import { office } from "@/verticals/malica-office/composition";

/** L'adresse que l'écran lit : ses paramètres et sa recherche. */
const adresse = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  search: {} as Record<string, unknown>,
  aller: undefined as unknown,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({
    options,
    useParams: () => adresse.params,
    useSearch: () => adresse.search,
  }),
  Link: ({ children, className }: { children?: ReactNode; className?: string }) =>
    createElement("a", { className }, children),
  Navigate: () => null,
  useNavigate: () => adresse.aller,
  useCanGoBack: () => false,
  useRouter: () => ({ history: { back: () => undefined } }),
  useRouterState: ({ select }: { select: (etat: unknown) => unknown }) =>
    select({ location: { pathname: "/", search: adresse.search } }),
  useRouteContext: () => ({ user: { id: "personne" } }),
}));

/** Ce que rend une méthode de l'API : une valeur, ou de quoi la calculer (ou lever `panne()`). */
type Reponse = unknown | ((...args: never[]) => unknown);

class ReponseEnErreur {
  constructor(
    readonly statut: number,
    readonly erreur: string,
  ) {}
}

/** Le serveur répond, en erreur : une panne chez lui, ou un refus qu'il a rédigé. */
export const panne = (statut = 500, erreur = "erreur interne") =>
  new ReponseEnErreur(statut, erreur);

/** Le réseau tombe : la requête n'a pas de réponse. */
export const COUPURE = Symbol("coupure du réseau");

export interface ServeurSimule {
  /** Ce que rend chaque méthode, sous « depot.methode ». Modifiable en cours d'épreuve. */
  reponses: Record<string, Reponse>;
  /** Les appels reçus, dans l'ordre. */
  appels: Array<{ methode: string; args: unknown[] }>;
  /** Combien de fois une méthode a été appelée. */
  combien: (methode: string) => number;
}

const enJson = (corps: unknown, statut = 200) =>
  new Response(JSON.stringify(corps), {
    status: statut,
    headers: { "Content-Type": "application/json" },
  });

/**
 * Remplace le réseau. Une méthode que l'épreuve ne nomme pas rend `null` : l'API dit « rien ».
 * Les routes hors de `/rpc` se nomment « GET /chemin » ; que l'épreuve ne nomme pas, elles rendent 404.
 */
export function simulerLeServeur(reponses: Record<string, Reponse>): ServeurSimule {
  const serveur: ServeurSimule = {
    reponses: { ...reponses },
    appels: [],
    combien: (methode) => serveur.appels.filter((a) => a.methode === methode).length,
  };
  vi.stubGlobal("fetch", async (entree: RequestInfo | URL, init?: RequestInit) => {
    const chemin = String(entree);
    const corps =
      typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const rpc = chemin.endsWith("/rpc");
    const methode = rpc
      ? `${String(corps["depot"])}.${String(corps["methode"])}`
      : `${init?.method ?? "GET"} ${chemin}`;
    const args = rpc ? (corps["args"] as unknown[]) : [corps];
    serveur.appels.push({ methode, args });
    const prevue = serveur.reponses[methode];
    const rendue =
      typeof prevue === "function"
        ? await (prevue as (...a: unknown[]) => unknown)(...args)
        : prevue;
    if (rendue === COUPURE) throw new TypeError("Failed to fetch");
    if (rendue instanceof ReponseEnErreur) return enJson({ erreur: rendue.erreur }, rendue.statut);
    if (rpc) return enJson({ resultat: rendue ?? null });
    return prevue === undefined ? enJson({ erreur: "introuvable" }, 404) : enJson(rendue);
  });
  return serveur;
}

/** La société ouverte, telle que la coque la donne : une seule, suivie par une comptabilité. */
export function societeOuverte(plus: Partial<PmeContextValue> = {}): PmeContextValue {
  const rien = () => undefined;
  return {
    tenantId: "alpha",
    entityId: null,
    jurisdiction: "TN",
    currency: "TND",
    packId: "pack",
    orgName: "Alpha",
    matricule: null,
    adresse: null,
    dossiers: [{ id: "alpha", name: "Alpha", matricule: null, role: "dirigeant" }],
    choisirDossier: rien,
    societeAffichee: "alpha",
    afficherSociete: rien,
    aUnCabinet: true,
    capture: rien,
    ouvrirScanner: rien,
    reprendreLaPhoto: rien,
    joindreA: rien,
    capturing: false,
    captureError: null,
    file: {
      elements: [],
      reessayer: rien,
      recibler: rien,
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

/** Les sept dossiers et leurs types, réduits à ce que les épreuves rangent. */
export const REFERENTIEL = {
  "referentiel.dossiers": [
    {
      code: "achats",
      libelle: "Achats",
      teinte: "achats",
      periode: "mois",
      typeParDefaut: "facture_achat",
    },
    {
      code: "banque",
      libelle: "Banque",
      teinte: "banque",
      periode: "mois",
      typeParDefaut: "releve_bancaire",
    },
  ],
  "referentiel.typesDeDocument": [
    {
      code: "facture_achat",
      libelle: "Facture d'achat",
      dossier: "achats",
      dossierSiVente: null,
      porteEcriture: true,
    },
    {
      code: "releve_bancaire",
      libelle: "Relevé bancaire",
      dossier: "banque",
      dossierSiVente: null,
      porteEcriture: false,
    },
  ],
  "referentiel.grillesAuCrayon": [],
  "referentiel.socleParams": { moneyDecimals: 3 },
} satisfies Record<string, Reponse>;

/** Ce que n'importe quel composant voit de l'application : langue, requêtes, société. */
export function monterDansLaSociete(enfant: ReactNode, plus: Partial<PmeContextValue> = {}) {
  // Sans second essai : l'épreuve n'attend pas. Le reste est celui de `router.tsx`.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, networkMode: "offlineFirst" } },
  });
  // La coque lit les règles du pays pour tous ses écrans (`pme.tsx`, même clé).
  void client.prefetchQuery({
    queryKey: ["ref-pack", "TN"],
    queryFn: () => office().referential.activePack("TN"),
  });
  const dansLaSociete = createElement(PmeProvider, {
    value: societeOuverte(plus),
    children: enfant,
  });
  return render(
    createElement(I18nProvider, {
      children: createElement(QueryClientProvider, { client }, dansLaSociete),
    }),
  );
}

/** Monte une route de l'espace société, à l'adresse donnée. */
export function monterLEcran(
  route: unknown,
  {
    params = {},
    search = {},
    aller = vi.fn(),
    societe = {},
  }: {
    params?: Record<string, string>;
    search?: Record<string, unknown>;
    aller?: (vers: unknown) => unknown;
    societe?: Partial<PmeContextValue>;
  } = {},
) {
  adresse.params = params;
  adresse.search = search;
  adresse.aller = aller;
  const Ecran = (route as { options: { component: ComponentType } }).options.component;
  return monterDansLaSociete(createElement(Ecran), societe);
}

/** L'écran dit la panne, et offre de relire. Rend le bouton « Réessayer ». */
export async function laPanneSeDit(): Promise<HTMLElement> {
  await screen.findAllByRole("alert");
  return screen.findByRole("button", { name: "Réessayer" });
}

/** « Réessayer » relit vraiment : la méthode en échec repart. */
export async function reessayerRelit(serveur: ServeurSimule, methode: string, guerie: Reponse) {
  const avant = serveur.combien(methode);
  serveur.reponses[methode] = guerie;
  fireEvent.click(await laPanneSeDit());
  await waitFor(() => expect(serveur.combien(methode)).toBeGreaterThan(avant));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Réessayer" })).toBeNull());
}

/** À jouer après chaque épreuve : l'écran, le réseau et la langue repartent de zéro. */
export function ranger() {
  cleanup();
  vi.unstubAllGlobals();
}
