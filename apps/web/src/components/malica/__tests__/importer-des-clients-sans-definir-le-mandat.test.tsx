// @vitest-environment jsdom
/**
 * Importer des clients avec leurs honoraires : le mandat type se pose par qui en tient le droit.
 * Les autres ouvrent quand même les clients, et l'écran dit qui définira le mandat. Une invitation
 * n'est comptée comme reçue que si le serveur confirme l'envoi.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({ droits: [] as string[], courriel: "envoye" }));
const appels = vi.hoisted(() => ({ definirMandat: vi.fn(), ouvrirDossier: vi.fn() }));

vi.mock("@/components/malica/cabinet-context", () => ({
  useCabinet: () => ({ org: { id: "cab", name: "Comptabilité" } }),
}));
vi.mock("@/hooks/use-mon-acces", () => ({
  useMonAcces: () => ({ data: { role: "essai", droits: etat.droits } }),
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    collab: { members: async () => [], assign: vi.fn() },
    honoraires: { definirMandat: appels.definirMandat },
    identity: {
      verifierDossiers: async (_c: string, lignes: Array<Record<string, string>>) =>
        lignes.map((l, i) => ({ ...l, ligne: i + 1, statut: "pret", motif: null })),
      ouvrirDossier: appels.ouvrirDossier,
      inviterContact: async (id: string, email: string) => ({
        id,
        email,
        jeton: "j",
        expiresAt: "2027-01-10",
        courriel: etat.courriel,
      }),
    },
  }),
}));

import { I18nProvider } from "@/i18n";

import { ImportClients } from "../clients/import-clients";

const MANDAT_PAR_L_EXPERT = /Mandat à définir par l'expert-comptable/;

async function importer() {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <I18nProvider>
        <ImportClients fermer={() => undefined} offres={[]} commerce={false} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.change(screen.getByRole("textbox"), {
    target: {
      value:
        "matricule\traison sociale\temail\thonoraires\n0000000A/A/M/000\tEssai SARL\tcontact@essai.test\t250",
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Lire les lignes collées" }));
  fireEvent.click(await screen.findByRole("button", { name: /Continuer|Réglages/ }));
}

async function creer() {
  fireEvent.click(screen.getByRole("button", { name: /^(Créer|Ouvrir)/ }));
  await screen.findByText(/dans votre portefeuille/);
}

beforeEach(() => {
  etat.courriel = "envoye";
  appels.definirMandat.mockReset().mockResolvedValue({ id: "m" });
  appels.ouvrirDossier.mockReset().mockResolvedValue({ id: "d" });
});
afterEach(cleanup);

describe("importer des clients", () => {
  it("sans le droit du mandat : le client s'ouvre, le mandat reste à l'expert-comptable", async () => {
    etat.droits = ["honoraires.facturer"];
    await importer();
    expect(screen.getByText(MANDAT_PAR_L_EXPERT)).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /^Honoraires mensuels/ })).toBeNull();
    await creer();
    expect(appels.ouvrirDossier).toHaveBeenCalledTimes(1);
    expect(appels.definirMandat).not.toHaveBeenCalled();
    expect(screen.getByText(MANDAT_PAR_L_EXPERT)).toBeTruthy();
    expect(screen.getByText(/1 dirigeant a reçu son invitation/)).toBeTruthy();
  });

  it("avec le droit du mandat : les honoraires du fichier posent le mandat", async () => {
    etat.droits = ["honoraires.mandat"];
    await importer();
    await creer();
    await waitFor(() =>
      expect(appels.definirMandat).toHaveBeenCalledWith(
        expect.objectContaining({ clientTenantId: "d", forfait: "250" }),
      ),
    );
    expect(screen.queryByText(MANDAT_PAR_L_EXPERT)).toBeNull();
  });

  it("un montant qui ne se lit pas arrête la création, et le champ dit pourquoi", async () => {
    etat.droits = ["honoraires.mandat"];
    await importer();
    const forfait = screen.getByRole<HTMLInputElement>("textbox", { name: /^Honoraires mensuels/ });
    fireEvent.change(forfait, { target: { value: "1.250,5" } });
    fireEvent.click(screen.getByRole("button", { name: /^(Créer|Ouvrir)/ }));
    await act(async () => undefined);
    expect(appels.ouvrirDossier).not.toHaveBeenCalled();
    expect(forfait.validationMessage).not.toBe("");
    fireEvent.change(forfait, { target: { value: "1250,5" } });
    await creer();
    expect(appels.ouvrirDossier).toHaveBeenCalledTimes(1);
  });

  it("un courriel qui n'est pas parti n'est pas compté comme reçu", async () => {
    etat.droits = ["honoraires.mandat"];
    etat.courriel = "echec";
    await importer();
    await creer();
    expect(screen.queryByText(/a reçu son invitation/)).toBeNull();
    expect(screen.getByText(/aucun e-mail n'est parti/)).toBeTruthy();
  });
});
