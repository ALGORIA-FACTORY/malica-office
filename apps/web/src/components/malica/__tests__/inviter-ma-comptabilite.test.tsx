// @vitest-environment jsdom
/**
 * « Inviter ma comptabilité » (7.1, 7.2) : Externe et Interne dans le même
 * geste ; chaque choix n'est offert que s'il peut aboutir — pas d'externe
 * quand un mandat est actif, pas d'interne quand la place comprise est prise.
 * Externe passe par la porte de l'invitation de la comptabilité, Interne par
 * celle de la place « Comptable interne ».
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const etat = vi.hoisted(() => ({
  engagees: 0,
  attendus: [] as Array<{ id: string; email: string; envoyeeLe: string; expiresAt: string }>,
  invitation: null as null | { email: string; envoyeeLe: string; statut: string },
}));
const api = vi.hoisted(() => ({
  inviterMaComptabilite: vi.fn(),
  inviterComptableInterne: vi.fn(),
}));

vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    identity: {
      invitationDeMaComptabilite: async () => etat.invitation,
      inviterMaComptabilite: api.inviterMaComptabilite,
    },
    facturation: {
      placeComptable: async () => ({
        incluses: 1,
        engagees: etat.engagees,
        comptables: [],
        invitations: etat.attendus,
      }),
      inviterComptableInterne: api.inviterComptableInterne,
    },
  }),
}));

import { InviterMaComptabilite } from "@/components/malica/inviter-ma-comptabilite";

function afficher(aUnMandat: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    createElement(
      QueryClientProvider,
      { client: qc },
      createElement(InviterMaComptabilite, { tenantId: "societe", aUnMandat }),
    ),
  );
}

beforeEach(() => {
  etat.engagees = 0;
  etat.attendus = [];
  etat.invitation = null;
  api.inviterMaComptabilite.mockReset().mockResolvedValue({
    id: "i",
    email: "expert@essai.local",
    jeton: "a".repeat(64),
    expiresAt: "2026-12-12T00:00:00Z",
    relance: false,
    courriel: "non_configure",
    lien: null,
  });
  api.inviterComptableInterne.mockReset().mockResolvedValue({
    id: "j",
    email: "salarie@essai.local",
    role: "comptable",
    expiresAt: "2026-12-12T00:00:00Z",
    deja: false,
    jeton: "b".repeat(64),
    courriel: "envoye",
    lien: `https://essai.local/invitation#${"b".repeat(64)}`,
  });
});
afterEach(cleanup);

describe("inviter ma comptabilité", () => {
  it("offre Externe et Interne ; Externe invite l'expert par sa porte", async () => {
    afficher(false);
    await screen.findByText("pme.inviterCompta.interne");
    expect(screen.getByText("pme.inviterCompta.externe")).toBeTruthy();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "expert@essai.local" } });
    fireEvent.click(screen.getByText("pme.inviterCompta.envoyer"));
    await waitFor(() =>
      expect(api.inviterMaComptabilite).toHaveBeenCalledWith(
        "societe",
        "expert@essai.local",
        "fr_ar",
      ),
    );
    expect(api.inviterComptableInterne).not.toHaveBeenCalled();
  });

  it("l'anglais se choisit à l'envoi", async () => {
    afficher(false);
    const langue = await screen.findByRole("combobox", { name: "invitation.langue" });
    expect((langue as HTMLSelectElement).value).toBe("fr_ar");
    fireEvent.change(langue, { target: { value: "en" } });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "expert@essai.local" } });
    fireEvent.click(screen.getByText("pme.inviterCompta.envoyer"));
    await waitFor(() =>
      expect(api.inviterMaComptabilite).toHaveBeenCalledWith("societe", "expert@essai.local", "en"),
    );
  });

  it("relancer ne dit pas de langue : la base reprend celle de l'invitation", async () => {
    etat.invitation = {
      email: "expert@essai.local",
      envoyeeLe: "2026-12-01T00:00:00Z",
      statut: "en_attente",
    };
    afficher(false);
    fireEvent.click(await screen.findByText("pme.inviterCompta.relancer"));
    await waitFor(() =>
      expect(api.inviterMaComptabilite).toHaveBeenCalledWith(
        "societe",
        "expert@essai.local",
        undefined,
      ),
    );
  });

  it("un mandat actif : seul Interne reste, par la place comprise", async () => {
    afficher(true);
    await screen.findByText("pme.inviterCompta.interne");
    expect(screen.queryByText("pme.inviterCompta.externe")).toBeNull();
    // Aucun courriel ne part au comptable interne : pas de langue à choisir.
    expect(screen.queryByRole("combobox")).toBeNull();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "salarie@essai.local" } });
    fireEvent.click(screen.getByText("pme.inviterCompta.envoyer"));
    await waitFor(() =>
      expect(api.inviterComptableInterne).toHaveBeenCalledWith("salarie@essai.local", "societe"),
    );
  });

  it("un mandat actif et la place prise : rien à inviter", async () => {
    etat.engagees = 1;
    const { container } = afficher(true);
    await waitFor(() => expect(container.querySelector("input")).toBeNull());
    expect(screen.queryByText("pme.inviterCompta.envoyer")).toBeNull();
  });

  // Re-test D du 3 décembre 2026 : sous mandat externe actif, le comptable interne invité
  // rejoignait puis était renvoyé sans un mot (règle 20261226110000). La règle se dit avant.
  it("un mandat actif : la règle du comptable interne se dit avant l'invitation", async () => {
    afficher(true);
    expect(await screen.findByText("pme.inviterCompta.interneSousMandat")).toBeTruthy();
  });

  it("sans mandat : pas de mise en garde", async () => {
    afficher(false);
    await screen.findByText("pme.inviterCompta.interne");
    expect(screen.queryByText("pme.inviterCompta.interneSousMandat")).toBeNull();
  });

  const envoyer = async (choix: "externe" | "interne") => {
    fireEvent.click(await screen.findByText(`pme.inviterCompta.${choix}`));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "personne@essai.local" } });
    fireEvent.click(screen.getByText("pme.inviterCompta.envoyer"));
  };

  it.each(["externe", "interne"] as const)(
    "%s : « envoyée » ne se dit que si l'e-mail est parti, et le lien se copie toujours",
    async (choix) => {
      const ecrire = vi.fn(async () => undefined);
      vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: ecrire } });
      const porte = choix === "externe" ? api.inviterMaComptabilite : api.inviterComptableInterne;
      const reponse = { id: "i", email: "personne@essai.local", jeton: "c".repeat(64) };

      porte.mockResolvedValue({ ...reponse, courriel: "envoye", lien: "https://essai.local/l" });
      afficher(false);
      await envoyer(choix);
      expect(await screen.findByText("pme.membres.envoyee")).toBeTruthy();
      expect(screen.queryByText("pme.inviterCompta.nonPartie")).toBeNull();
      cleanup();

      for (const courriel of ["echec", "non_configure"]) {
        porte.mockResolvedValue({ ...reponse, courriel, lien: null });
        afficher(false);
        await envoyer(choix);
        expect(await screen.findByText("pme.inviterCompta.nonPartie")).toBeTruthy();
        expect(screen.queryByText("pme.membres.envoyee")).toBeNull();
        fireEvent.click(screen.getByText("pme.inviterCompta.copier"));
        await screen.findByText("pme.inviterCompta.copie");
        expect(ecrire).toHaveBeenLastCalledWith(
          `${window.location.origin}/invitation#${"c".repeat(64)}`,
        );
        cleanup();
      }
      vi.unstubAllGlobals();
    },
  );

  it("un appareil qui refuse la copie montre le lien", async () => {
    vi.stubGlobal("navigator", {
      ...navigator,
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("refusé")) },
    });
    afficher(false);
    await envoyer("interne");
    fireEvent.click(await screen.findByText("pme.inviterCompta.copier"));
    expect(
      await screen.findByText(`https://essai.local/invitation#${"b".repeat(64)}`),
    ).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("le comptable interne attendu se relance, même quand sa place est prise", async () => {
    etat.engagees = 1;
    etat.attendus = [
      {
        id: "k",
        email: "salarie@essai.local",
        envoyeeLe: "2026-12-01T00:00:00Z",
        expiresAt: "2026-12-31T00:00:00Z",
      },
    ];
    afficher(true);
    fireEvent.click(await screen.findByText("pme.inviterCompta.relancerInterne"));
    await waitFor(() =>
      expect(api.inviterComptableInterne).toHaveBeenCalledWith("salarie@essai.local", "societe"),
    );
  });
});
