// @vitest-environment jsdom
/**
 * Refuser le mandat qu'une société propose clôt son invitation : le geste se confirme. Et la
 * réponse donnée à la dernière demande reste à l'écran sur la page Demandes.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock(
  "@tanstack/react-router",
  async () => (await import("./banc-des-ecrans-du-cabinet")).routeur,
);
vi.mock(
  "@/components/malica/cabinet-context",
  async () => (await import("./banc-des-ecrans-du-cabinet")).contexteDuCabinet,
);
vi.mock("@/verticals/malica-office/composition", async () => ({
  office: (await import("./banc-des-ecrans-du-cabinet")).serveur.office,
}));

import { DemandesDeMandat } from "@/components/malica/DemandesDeMandat";
import { Route } from "@/routes/_authenticated/cabinet.demandes";

import {
  CABINET,
  laPanneSeDitEtSeReprend,
  laisserLire,
  monter,
  monterLaRoute,
  serveur,
} from "./banc-des-ecrans-du-cabinet";

let invitations: unknown[] = [];

beforeEach(() => {
  serveur.remettreANeuf();
  invitations = [
    {
      id: "inv-1",
      cabinetTenantId: "pme-1",
      cabinet: "Atelier Samia",
      role: "expert",
      kind: "pme",
      expiresAt: "2099-01-01T00:00:00Z",
    },
  ];
  serveur.repond("collab.invitationsPourMoi", async () => invitations);
  serveur.repond("identity.accepterInvitationDeLaSociete", async () => {
    invitations = [];
    return {};
  });
});
afterEach(cleanup);

describe("répondre à une société qui propose un mandat", () => {
  it("un premier clic sur Refuser ne clôt pas encore l'invitation", async () => {
    monter(<DemandesDeMandat cabinetId={CABINET.id} />);
    fireEvent.click(await screen.findByRole("button", { name: "Refuser" }));
    await laisserLire();
    expect(serveur.appels("collab.repondreAInvitation")).toEqual([]);
    const fenetre = within(screen.getByRole("dialog", { name: /Atelier Samia/ }));
    fireEvent.click(fenetre.getByRole("button", { name: "Annuler" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(serveur.appels("collab.repondreAInvitation")).toEqual([]);
  });

  it("refusée après confirmation, la page Demandes garde « Demande refusée » affiché", async () => {
    serveur.repond("collab.repondreAInvitation", async () => {
      invitations = [];
    });
    monterLaRoute(Route);
    fireEvent.click(await screen.findByRole("button", { name: "Refuser" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Refuser" }));
    await waitFor(() =>
      expect(serveur.appels("collab.repondreAInvitation")).toEqual([["inv-1", false]]),
    );
    await laisserLire();
    expect(screen.getByText("Demande refusée.")).toBeTruthy();
  });

  it("des demandes non lues se disent, au lieu de disparaître", async () => {
    serveur.tombe("collab.invitationsPourMoi");
    monter(<DemandesDeMandat cabinetId={CABINET.id} />);
    await laPanneSeDitEtSeReprend("collab.invitationsPourMoi", async () => invitations);
    expect(screen.getByText("Atelier Samia")).toBeTruthy();
  });

  it("la dernière demande acceptée, la page Demandes garde la confirmation affichée", async () => {
    monterLaRoute(Route);
    const accepter = await screen.findByRole("button", { name: "Accepter" });
    await waitFor(() => expect((accepter as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(accepter);
    await waitFor(() =>
      expect(serveur.appels("identity.accepterInvitationDeLaSociete")).toHaveLength(1),
    );
    await laisserLire();
    expect(screen.queryByRole("button", { name: "Accepter" })).toBeNull();
    expect(screen.queryByText(/^Mandat accepté : Atelier Samia/)).toBeTruthy();
  });
});
