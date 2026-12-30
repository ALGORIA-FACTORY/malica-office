// @vitest-environment jsdom
/**
 * Un refus se lit dans la fenêtre où l'on a cliqué, pas sur la page qu'elle couvre : les échéances
 * et les procès-verbaux de la comptabilité.
 */
import type { Echeance, PvReunion } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const collab = vi.hoisted(() => ({
  deriverEcheances: vi.fn(),
  echeances: vi.fn(),
  marquerEcheance: vi.fn(),
  pvList: vi.fn(),
  pvReceptions: vi.fn(),
  pvEnvoyer: vi.fn(),
  addPv: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => ({
    options,
    useSearch: () => ({}),
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", name: "Comptabilité" } }),
  useMalicaPanel: () => undefined,
}));
vi.mock("@/hooks/use-logo-de-l-organisation", () => ({
  useLogoDeLOrganisation: () => ({ adresse: null }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    collab,
    supervision: {
      listClients: async () => [
        { tenantId: "client", name: "Client d'essai", engagementStatus: "actif" },
      ],
    },
  }),
}));

import { I18nProvider } from "@/i18n";
import { ErreurApi } from "@/lib/transport/erreurs";

import { Route as RouteDesEcheances } from "../routes/_authenticated/cabinet.echeances";
import { Route as RouteDesPv } from "../routes/_authenticated/cabinet.pv";

const ecran = (route: unknown) =>
  (route as { options: { component: ComponentType } }).options.component;
const monter = (route: unknown) => {
  const Ecran = ecran(route);
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <Ecran />
      </I18nProvider>
    </QueryClientProvider>,
  );
};
const jamaisDerriere = async () => {
  const alerte = await screen.findByRole("alert");
  expect(screen.getByRole("dialog"), "la fenêtre est restée ouverte").toBeTruthy();
  expect(alerte.closest('[role="dialog"]'), "l'alerte est dans la fenêtre").not.toBeNull();
};

const ECHEANCE: Echeance = {
  id: "echeance",
  tenantId: "client",
  kind: "cnss",
  label: "Cotisations sociales",
  period: "2026-T4",
  dueDate: "2026-12-31",
  enRetardApres: "2026-12-31",
  status: "en_retard",
  faitLe: null,
  regle: null,
  texteSource: null,
  article: null,
  periodicite: null,
  dateLegale: "2026-12-31",
  dateOrigine: "loi",
  reportMotif: null,
  reportSource: null,
  depotPieceId: null,
  documentType: null,
  grille: null,
  nomCourt: null,
  estTva: false,
  tvaARevoir: null,
};
const PV: PvReunion = {
  id: "pv",
  cabinetTenantId: "cabinet",
  clientTenantId: "client",
  at: "2026-12-01",
  titre: "Restitution",
  participants: null,
  ordreDuJour: null,
  decisions: null,
  createdAt: "2026-12-01T08:00:00Z",
  sections: [{ kicker: "Suivi", corps: "Une décision documentée." }],
  chiffres: [],
  ton: null,
  statut: "brouillon",
  envoyeLe: null,
  redigeParMalica: false,
  arrete: null,
};
const REFUS = new ErreurApi("refus.introuvable", 403);

beforeEach(() => {
  collab.deriverEcheances.mockResolvedValue([]);
  collab.echeances.mockResolvedValue([ECHEANCE]);
  collab.pvList.mockResolvedValue([PV]);
  collab.pvReceptions.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("marquer une échéance faite", async () => {
  collab.marquerEcheance.mockRejectedValue(REFUS);
  monter(RouteDesEcheances);
  fireEvent.click(await screen.findByRole("button", { name: "Client d'essai" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Marquer faite" }),
  );
  await jamaisDerriere();
});

it("envoyer un procès-verbal au client", async () => {
  collab.pvEnvoyer.mockRejectedValue(REFUS);
  monter(RouteDesPv);
  fireEvent.click(await screen.findByRole("button", { name: "Restitution" }));
  fireEvent.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Envoyer au client" }),
  );
  // L'envoi se confirme : le même mot, dans la fenêtre du dessus.
  fireEvent.click(screen.getAllByRole("button", { name: "Envoyer au client" }).at(-1)!);
  await jamaisDerriere();
});

it("rédiger un nouveau procès-verbal", async () => {
  collab.addPv.mockRejectedValue(REFUS);
  monter(RouteDesPv);
  fireEvent.click(await screen.findByRole("button", { name: "Nouveau PV" }));
  const fenetre = within(await screen.findByRole("dialog"));
  await fenetre.findByRole("option", { name: "Client d'essai" });
  fireEvent.change(fenetre.getByLabelText("Client"), { target: { value: "client" } });
  fireEvent.click(fenetre.getByRole("button", { name: "Rédiger avec Malica" }));
  await jamaisDerriere();
});
