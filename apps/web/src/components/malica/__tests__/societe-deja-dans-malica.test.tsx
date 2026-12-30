// @vitest-environment jsdom
/**
 * « Ajouter un client » : une société déjà dans Malica se reconnaît dès que
 * le matricule est complet (recette du 11 novembre 2026, 3.8) — un seul
 * message, puis « Envoyer une demande de mandat », sans autre champ.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { MatriculeExamine } from "@malica/socle/ports/repositories";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ Link: () => null }));
vi.mock("@/i18n", () => ({
  useI18n: () => ({
    t: (cle: string, v?: Record<string, unknown>) => (v?.["count"] ? `${cle} ${v["count"]}` : cle),
    locale: "fr",
    dir: "ltr",
  }),
}));
vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cabinet", jurisdiction: "TN", currency: "TND" } }),
}));
vi.mock("@/hooks/use-superposition", () => ({ useSuperposition: () => undefined }));

let examen: (v: string) => MatriculeExamine = () => ({ complet: false });
let restantes: number | null = null;
const proposer = vi.fn(async () => ({
  id: "m",
  pmeTenantId: "p",
  pmeName: "Société",
  status: "propose",
  deja: false,
}));
const inviter = vi.fn(async () => ({
  id: "i",
  email: "dirigeant@essai.local",
  jeton: "a".repeat(64),
  expiresAt: "2027-01-05T00:00:00Z",
  courriel: "envoye" as const,
  lien: null,
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      examinerMatricule: async (_c: string, v: string) => examen(v),
      verificationsRestantes: async () => restantes,
      proposerMandat: proposer,
      ouvrirDossier: async () => ({ id: "dossier" }),
      inviterContact: (...args: []) => inviter(...args),
    },
  }),
}));

import { fr } from "@malica/socle/messages-fr";

import { ErreurApi } from "@/lib/transport/erreurs";

import { NouveauClient } from "../clients/fiche-client";

const ouvrir = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NouveauClient fermer={() => undefined} ouvrir={() => undefined} annoncer={() => undefined} />
    </QueryClientProvider>,
  );

afterEach(() => {
  cleanup();
  restantes = null;
});

describe("ajouter un client déjà dans Malica", () => {
  it("se reconnaît au matricule complet, sans raison sociale ni clic", async () => {
    examen = (v) =>
      v === "1234567A/A/M/000"
        ? { complet: true, lettre: "conforme", societe: "existante" }
        : { complet: false };
    ouvrir();
    const mf = screen.getAllByRole("textbox")[0]!;
    fireEvent.change(mf, { target: { value: "1234567" } });
    expect(screen.queryByText("cab.cli.nouveau.existant")).toBeNull();
    fireEvent.change(mf, { target: { value: "1234567A/A/M/000" } });
    expect(await screen.findByText("cab.cli.nouveau.existant")).toBeTruthy();
    // Un seul message, et plus aucun autre champ.
    expect(screen.getAllByText("cab.cli.nouveau.existant")).toHaveLength(1);
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(screen.queryByText("cab.cli.nouveau.creer.sans")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "cab.cli.nouveau.demander" }));
    await waitFor(() => expect(proposer).toHaveBeenCalledWith("cabinet", "1234567A/A/M/000"));
  });

  it("l'adresse saisie ouvre le choix de la langue, et l'invitation part avec elle", async () => {
    examen = () => ({ complet: true, lettre: "conforme", societe: "nouvelle" });
    ouvrir();
    const champs = screen.getAllByRole("textbox");
    fireEvent.change(champs[0]!, { target: { value: "1234567A/A/M/000" } });
    fireEvent.change(champs[1]!, { target: { value: "Société" } });
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(champs[2]!, { target: { value: "dirigeant@essai.local" } });
    fireEvent.change(screen.getByRole("combobox", { name: "invitation.langue" }), {
      target: { value: "en" },
    });
    fireEvent.click(screen.getByRole("button", { name: "cab.cli.nouveau.creer" }));
    await waitFor(() =>
      expect(inviter).toHaveBeenCalledWith("dossier", "dirigeant@essai.local", "en"),
    );
  });

  it("une lettre de contrôle fausse se signale, sans fermer la saisie", async () => {
    examen = () => ({ complet: true, lettre: "discordante", societe: "nouvelle" });
    ouvrir();
    fireEvent.change(screen.getAllByRole("textbox")[0]!, {
      target: { value: "1234567B/A/M/000" },
    });
    expect(await screen.findByText("cab.cli.matricule.lettre")).toBeTruthy();
    expect(screen.getAllByRole("textbox").length).toBeGreaterThan(1);
  });

  it("une société archivée porte le matricule : elle se dit, et rien ne se crée (F-04)", async () => {
    examen = () => ({ complet: true, lettre: "conforme", societe: "archivee" });
    ouvrir();
    const champs = screen.getAllByRole("textbox");
    fireEvent.change(champs[0]!, { target: { value: "1234567A/A/M/000" } });
    expect(await screen.findByText("cab.cli.nouveau.archivee")).toBeTruthy();
    fireEvent.change(screen.getAllByRole("textbox")[1]!, { target: { value: "Société" } });
    const creer = screen.getByRole("button", { name: "cab.cli.nouveau.creer.sans" });
    expect((creer as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("les vérifications de matricules du jour", () => {
  const saisir = () => {
    ouvrir();
    fireEvent.change(screen.getAllByRole("textbox")[0]!, {
      target: { value: "1234567A/A/M/000" },
    });
  };

  it("la limite atteinte se dit sous le champ", async () => {
    examen = () => {
      throw new ErreurApi("refus.verification.plafond_du_jour", 400);
    };
    saisir();
    expect((await screen.findByRole("alert")).textContent).toBe(
      fr["refus.verification.plafond_du_jour"],
    );
  });

  it("le reste du jour se dit quand il devient court", async () => {
    examen = () => ({ complet: true, lettre: "conforme", societe: "nouvelle" });
    restantes = 12;
    saisir();
    expect(await screen.findByText("cab.cli.import.restantes 12")).toBeTruthy();
  });

  it("tant qu'il en reste assez, rien ne se dit", async () => {
    let vus = 0;
    examen = () => {
      vus += 1;
      return { complet: true, lettre: "discordante", societe: "nouvelle" };
    };
    saisir();
    await screen.findByText("cab.cli.matricule.lettre");
    expect(vus).toBe(1);
    expect(screen.queryByText(/cab\.cli\.import\.restantes/)).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
