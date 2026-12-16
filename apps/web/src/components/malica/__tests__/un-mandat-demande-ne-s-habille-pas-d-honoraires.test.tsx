// @vitest-environment jsdom
/**
 * Un mandat seulement demandé ne s'habille pas d'honoraires (recette D du 3 décembre 2026, D-08).
 *
 * L'expert ouvrait « Mandat et honoraires » sur une société qui n'avait pas encore accepté : le
 * formulaire se remplissait, puis « Ce dossier n'est pas mandaté par votre comptabilité » au moment
 * d'enregistrer ; et l'ouverture de la fiche faisait deux refus en console (`matriculeFige`).
 * L'onglet dit l'attente, comme l'onglet Accès, et rien n'est demandé à la base.
 */
import type { ClientSummary, MandatHonoraires } from "@malica/socle/ports/repositories";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const monde = vi.hoisted(() => ({ kind: "cabinet" as "pme" | "cabinet" }));
const appels = vi.hoisted(() => ({ noms: [] as string[] }));

vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string) => cle,
    locale: "fr",
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children?: ReactNode }) => <a>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/malica/cabinet-context", async (importe) => {
  const reel = await importe<typeof import("@/components/malica/cabinet-context")>();
  return {
    ...reel,
    useCabinet: () => ({
      org: { id: "org-1", kind: monde.kind, jurisdiction: "TN", currency: "TND" },
    }),
    useMalicaPanel: vi.fn(),
  };
});

const vide = async () => [];
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () =>
    new Proxy(
      {},
      {
        get: () =>
          new Proxy(
            {},
            {
              get: (_c, nom: string) => {
                appels.noms.push(nom);
                // Les notes d'honoraires allumées : l'onglet Mandat s'ouvre.
                return nom === "notesOuvertes" ? async () => true : vide;
              },
            },
          ),
      },
    ),
}));

import { FicheEnOnglets } from "./fiche-en-onglets";

const DEMANDE = {
  tenantId: "pme-1",
  name: "Atelier Samia",
  legalId: "1234567A/A/M/000",
  engagementStatus: "propose",
} as unknown as ClientSummary;

function rendre(ongletInitial: "societe" | "mandat") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <FicheEnOnglets
        client={DEMANDE}
        etat={undefined}
        mandat={undefined as MandatHonoraires | undefined}
        offres={[]}
        expert
        ongletInitial={ongletInitial}
        annoncer={() => undefined}
        societesDeLaLicence={[]}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  appels.noms = [];
});

describe("un mandat seulement demandé", () => {
  it("l'onglet Mandat dit l'attente de la société, sans formulaire d'honoraires", async () => {
    rendre("mandat");
    expect(await screen.findByText(/cab\.cli\.mandat\.attenteSociete/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "cab.hono.enregistrer" })).toBeNull();
    expect(document.querySelector("form")).toBeNull();
  });

  it("la fiche ne demande pas si le matricule est figé", () => {
    rendre("societe");
    expect(appels.noms).not.toContain("matriculeFige");
  });
});
