// @vitest-environment jsdom
/**
 * L'identité de la comptabilité dans ses Réglages : lue telle que la base la rend, modifiée
 * dans une fenêtre de côté par l'expert seul. Le matricule s'examine dès la frappe ; inscrit,
 * il est figé et ne repart pas vers la base ; seule l'adresse changée appelle sa porte.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  role: "expert",
  org: {
    id: "compta",
    name: "Compta Test",
    legalId: null as string | null,
    adresse: null as string | null,
    jurisdiction: "pack",
    currency: "devise",
  },
  definir: vi.fn(),
  adresse: vi.fn(),
  examiner: vi.fn(),
  restantes: vi.fn(),
  poserLogo: vi.fn(),
}));
vi.mock("@/lib/logo-de-l-organisation", () => ({
  poserLeLogo: api.poserLogo,
  oterLeLogo: vi.fn(),
  lireLeLogo: async () => null,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({ options }),
  Link: () => null,
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (k: string) => k, locale: "fr" }) }));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: api.org }),
  useMalicaPanel: vi.fn(),
}));
vi.mock("@/components/malica/champ-du-matricule", () => ({
  ChampDuMatricule: (p: { value: string; onChange: (v: string) => void }) => (
    <input aria-label="matricule" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
  ),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    parametrage: {
      reglagesCabinet: async () => ({
        seuilConfianceLot: 0.9,
        seuilConfianceRevue: 0.7,
        doubleValidationAuDela: null,
        propositionsProactives: true,
        capaciteDossiers: 8,
        ton: "sobre",
        seuilCertitudeConseil: 0.8,
        regle: true,
      }),
      plan: async () => [],
      fuseauDuCabinet: async () => ({ regle: false, fuseau: null, defaut: "Africa/Tunis" }),
    },
    acces: { monAcces: async () => ({ role: api.role }) },
    referential: { activePack: async () => ({ version: "test" }) },
    collab: { members: async () => [], invitations: async () => [] },
    identity: {
      definirOrganisation: api.definir,
      poserAdresse: api.adresse,
      examinerMatricule: api.examiner,
      verificationsRestantes: api.restantes,
      logoDeLOrganisation: async () => null,
    },
  }),
}));

import { Route } from "@/routes/_authenticated/cabinet.reglages";

const MODIFIER = "relation.modifier · cab.identite.titre";

function monter() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const Component = Route.options.component!;
  render(
    <QueryClientProvider client={client}>
      <Component />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  api.role = "expert";
  api.org = { ...api.org, legalId: null, adresse: null };
  api.definir.mockResolvedValue({});
  api.restantes.mockResolvedValue(null);
  api.adresse.mockResolvedValue({});
});
afterEach(cleanup);

describe("l'identité de la comptabilité", () => {
  it("se lit, avec « Non renseigné » pour ce qui manque", async () => {
    monter();
    expect(await screen.findByText("Compta Test")).toBeTruthy();
    // Matricule et adresse sur la ligne de l'identité, le logo sur la sienne.
    expect(
      screen.getByText(
        "cab.identite.matricule · cab.identite.vide · cab.identite.adresse · cab.identite.vide",
      ),
    ).toBeTruthy();
    expect(screen.getByText("cab.identite.vide")).toBeTruthy();
  });

  it("le matricule s'examine dès la frappe et se dit conforme ou discordant", async () => {
    api.examiner.mockResolvedValueOnce({
      complet: true,
      lettre: "discordante",
      societe: "nouvelle",
    });
    monter();
    fireEvent.click(await screen.findByRole("button", { name: MODIFIER }));
    fireEvent.change(screen.getByLabelText("matricule"), { target: { value: "1234567X" } });
    expect(await screen.findByText("cab.cli.matricule.lettre", {}, { timeout: 2000 })).toBeTruthy();
    expect(api.examiner).toHaveBeenCalledWith("compta", "1234567X");
  });

  it("la limite de vérifications du jour, et ce qu'il en reste, se disent sous le matricule", async () => {
    api.examiner.mockRejectedValueOnce(new Error("refus.verification.plafond_du_jour"));
    monter();
    fireEvent.click(await screen.findByRole("button", { name: MODIFIER }));
    fireEvent.change(screen.getByLabelText("matricule"), { target: { value: "1234567X" } });
    expect((await screen.findByRole("alert", {}, { timeout: 2000 })).textContent).toBeTruthy();

    api.examiner.mockResolvedValue({ complet: true, lettre: "conforme", societe: "nouvelle" });
    api.restantes.mockResolvedValue(3);
    fireEvent.change(screen.getByLabelText("matricule"), { target: { value: "1234567A" } });
    expect(await screen.findByText("cab.cli.import.restantes", {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("enregistre la raison sociale et le matricule, puis referme la fenêtre", async () => {
    api.examiner.mockResolvedValue({ complet: false });
    monter();
    fireEvent.click(await screen.findByRole("button", { name: MODIFIER }));
    fireEvent.change(screen.getByDisplayValue("Compta Test"), {
      target: { value: "Compta Neuve" },
    });
    fireEvent.change(screen.getByLabelText("matricule"), { target: { value: "1234567A" } });
    fireEvent.click(screen.getByRole("button", { name: "cab.identite.enregistrer" }));
    await waitFor(() =>
      expect(api.definir).toHaveBeenCalledWith({
        tenantId: "compta",
        name: "Compta Neuve",
        legalId: "1234567A",
        jurisdiction: "pack",
      }),
    );
    expect(api.adresse).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("un matricule inscrit est figé : seule l'adresse changée part vers sa porte", async () => {
    api.org = { ...api.org, legalId: "1234567A" };
    monter();
    fireEvent.click(await screen.findByRole("button", { name: MODIFIER }));
    expect(screen.queryByLabelText("matricule")).toBeNull();
    expect(screen.getByText("cab.identite.matricule.fige")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox", { name: "cab.identite.adresse" }), {
      target: { value: "Rue du Lac" },
    });
    fireEvent.click(screen.getByRole("button", { name: "cab.identite.enregistrer" }));
    await waitFor(() => expect(api.adresse).toHaveBeenCalledWith("compta", "Rue du Lac"));
    expect(api.definir).not.toHaveBeenCalled();
    expect(api.examiner).not.toHaveBeenCalled();
  });

  it("hors de l'expert, rien ne s'offre à modifier", async () => {
    api.role = "collaborateur";
    monter();
    expect(await screen.findByText("Compta Test")).toBeTruthy();
    await screen.findByText("cab.settings.lectureSeule");
    expect(screen.queryByRole("button", { name: MODIFIER })).toBeNull();
  });

  it("l'expert pose le logo d'un fichier choisi", async () => {
    api.poserLogo.mockResolvedValue("a".repeat(64));
    monter();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "cab.settings.logo.ajouter · cab.identite.logo",
      }),
    );
    const champ = (await screen.findByLabelText("cab.identite.logo.choisir")) as HTMLInputElement;
    const fichier = new File([new Uint8Array([1])], "logo.png", { type: "image/png" });
    fireEvent.change(champ, { target: { files: [fichier] } });
    await waitFor(() => expect(api.poserLogo).toHaveBeenCalledWith("compta", fichier));
  });
});
