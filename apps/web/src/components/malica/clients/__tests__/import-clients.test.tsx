// @vitest-environment jsdom
/**
 * L'import de clients : une société déjà inscrite se dit sans son nom, et les vérifications qui restent
 * s'annoncent quand la base le demande. Données d'essai manifestement fictives.
 */
import { MESSAGES } from "@malica/socle/messages";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const identity = {
  verifierDossiers: vi.fn(),
  verificationsRestantes: vi.fn(),
};
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({ identity, collab: { members: async () => [] } }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet-essai" } }),
}));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v ? `${cle} ${JSON.stringify(v)}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));

import { ErreurApi } from "@/lib/transport/erreurs";

import { ImportClients } from "../import-clients";

function deposer() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ImportClients fermer={() => undefined} offres={[]} commerce={false} />
    </QueryClientProvider>,
  );
  fireEvent.change(document.querySelector("textarea")!, {
    target: { value: "1234567A/A/M/000\tSociété d'essai\tdirigeant@exemple.test" },
  });
  fireEvent.click(screen.getByText("cab.cli.import.lire"));
}

beforeEach(() => {
  identity.verifierDossiers.mockResolvedValue([
    { ligne: 1, statut: "existant", motif: null, organisation: null },
  ]);
  identity.verificationsRestantes.mockResolvedValue(null);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("l'import de clients", () => {
  it("une société déjà inscrite se dit sans la nommer", async () => {
    deposer();
    expect(await screen.findByText("cab.cli.import.r.existant")).toBeTruthy();
    expect(document.body.textContent).not.toContain("cab.cli.import.restantes");
  });

  it("les vérifications restantes s'annoncent quand la base les rend", async () => {
    identity.verificationsRestantes.mockResolvedValue(150);
    deposer();
    expect(await screen.findByText('cab.cli.import.restantes {"count":150}')).toBeTruthy();
    expect(identity.verificationsRestantes).toHaveBeenCalledWith("cabinet-essai");
  });

  it("un refus de la base se lit, et l'écran reste sur le fichier", async () => {
    identity.verifierDossiers.mockRejectedValue(
      new ErreurApi("refus.verification.plafond_du_jour", 400),
    );
    deposer();
    expect((await screen.findByRole("alert")).textContent).toBe(
      MESSAGES.fr["refus.verification.plafond_du_jour"],
    );
    expect(screen.getByText("cab.cli.import.lire")).toBeTruthy();
  });
});
