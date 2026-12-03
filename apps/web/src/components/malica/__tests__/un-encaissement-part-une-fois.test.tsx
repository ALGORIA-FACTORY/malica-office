// @vitest-environment jsdom
/**
 * « Enregistrer l'encaissement » part une seule fois (recette du 3 décembre
 * 2026, E-01).
 *
 * Le bouton n'était grisé qu'au rendu qui suit `isPending` : un double clic
 * partait avant, et posait deux encaissements. La base refuse désormais le
 * second (verrou de la note) ; l'écran, lui, ne l'envoie plus : le bouton se
 * grise dès le premier clic, et un second envoi du formulaire ne part pas.
 * Après un refus, le geste redevient possible.
 */
import type { FactureHonorairesDossier } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const appels = vi.hoisted(() => ({
  encaisser: vi.fn((_: unknown) => new Promise<never>(() => undefined)),
}));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useParams: () => ({ factureId: "f1" }),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  Navigate: ({ to }: { to: string }) => <p data-redirige={to} />,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "pack", currency: "TND" } }),
  useMalicaPanel: vi.fn(),
}));

const FACTURE: FactureHonorairesDossier = {
  id: "f1",
  tenantId: "cabinet",
  clientTenantId: "pme-1",
  clientName: "Atelier Samia",
  mandatId: null,
  numero: "H-2026-0003",
  periodeDu: "2026-11-01",
  periodeAu: "2026-11-30",
  statut: "emise",
  tauxTvaCode: "TVA_NORMAL",
  tauxTva: "0.19",
  totalHt: "713.000",
  totalTva: "135.470",
  droitsFixes: "1.000",
  droitsLibelle: "Droit de timbre",
  totalTtc: "849.470",
  encaisse: "0.000",
  devise: "TND",
  emiseLe: "2026-12-03",
  echeanceLe: "2099-01-02",
  payeeLe: null,
  annuleeLe: null,
  avoirDe: null,
  createdAt: "2026-12-03T00:00:00.000Z",
  cabinet: { name: "Cabinet d'essai", legalId: "1234567A/A/M/000" },
  client: { name: "Atelier Samia", legalId: "7654321B/A/M/000" },
  mandat: null,
  lignes: [],
  encaissements: [],
  mentions: [],
};

const vide = async () => [];
const depot = (methodes: Record<string, unknown>) =>
  new Proxy(methodes, { get: (cible, nom: string) => cible[nom] ?? vide });
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {
        honoraires: depot({
          notesOuvertes: async () => true,
          facture: async () => FACTURE,
          encaisser: appels.encaisser,
        }),
        referential: depot({ activePack: async () => null }),
      } as Record<string, unknown>,
      { get: (cible, nom: string) => cible[nom] ?? depot({}) },
    ),
}));

import { Route } from "@/routes/_authenticated/cabinet.facture.$factureId";

const Page = (Route as unknown as { options: { component: () => ReactNode } }).options.component;

async function ouvrirLeFormulaire() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("cab.hono.facture.encaisser"));
  return screen.getByText("cab.hono.encaisser.valider").closest("button")!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("le formulaire d'encaissement", () => {
  it("un double clic n'envoie qu'un encaissement, et le bouton se grise dès le premier", async () => {
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    // Deux envois dans la même tâche, avant tout rendu : ce que fait un double clic.
    act(() => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(true);
    await act(async () => undefined);
    expect(appels.encaisser).toHaveBeenCalledTimes(1);
  });

  it("après un refus, le geste redevient possible", async () => {
    appels.encaisser.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error("refus.honoraires.trop_percu"), {})),
    );
    const bouton = await ouvrirLeFormulaire();
    const formulaire = bouton.closest("form")!;
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(bouton.hasAttribute("disabled")).toBe(false);
    await act(async () => {
      formulaire.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(appels.encaisser).toHaveBeenCalledTimes(2);
  });
});
