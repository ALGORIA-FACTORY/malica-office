// @vitest-environment jsdom
/**
 * Accorder le retrait d'une pièce prise en charge contre-passe son écriture : la comptabilité
 * lit cet effet et le confirme avant que la réponse parte. Une pièce sans écriture se rend
 * d'un seul geste.
 */
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QueueItem } from "@malica/socle/ports/repositories";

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

import { DemandesDesClients } from "@/components/malica/journee-du-cabinet";

import { CABINET, laisserLire, monter, serveur } from "./banc-des-ecrans-du-cabinet";

const demande = (extra: Partial<QueueItem>): QueueItem =>
  ({
    pieceId: "p1",
    tenantId: "c1",
    clientName: "Atelier Samia",
    status: "lue",
    statut: "recue",
    envoyeeLe: "2026-11-03T08:00:00Z",
    libelle: null,
    tiers: "Fournisseur d'essai",
    ecritureId: null,
    demandeEnAttente: "rappel",
    demandeMotif: null,
    ...extra,
  }) as QueueItem;

const PRISE = { status: "supervisee", statut: "validee", ecritureId: "e1", montant: "120.000" };

const accorder = async (extra: Partial<QueueItem>) => {
  monter(<DemandesDesClients pieces={[demande(extra)]} cabinetId={CABINET.id} />);
  fireEvent.click(await screen.findByRole("button", { name: "Accorder" }));
  await laisserLire();
};
const reponses = () => serveur.appels("collab.repondreSurPiece");

beforeEach(() => serveur.remettreANeuf());
afterEach(cleanup);

describe("accorder la demande d'une société sur sa pièce", () => {
  it("sans écriture au journal, l'accord part au premier geste", async () => {
    await accorder({});
    expect(reponses()).toEqual([["p1", "rappel", true, null]]);
  });

  it.each(["suppression", "rappel"] as const)(
    "%s d'une pièce au journal : rien ne part avant que l'effet soit dit et confirmé",
    async (objet) => {
      await accorder({ ...PRISE, demandeEnAttente: objet } as Partial<QueueItem>);
      expect(reponses()).toEqual([]);
      const fenetre = within(screen.getByRole("dialog"));
      expect(screen.getByRole("dialog").textContent).toMatch(/Atelier Samia.*contre-passation/);
      // Un règlement peut s'inscrire pendant qu'une suppression attend, jamais sous un rappel.
      if (objet === "suppression")
        expect(screen.getByRole("dialog").textContent).toMatch(/règlement.*refusé/);
      else expect(screen.getByRole("dialog").textContent).not.toMatch(/règlement/);
      fireEvent.click(fenetre.getByRole("button", { name: "Annuler" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(reponses()).toEqual([]);

      fireEvent.click(screen.getByRole("button", { name: "Accorder" }));
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Accorder" }));
      await waitFor(() => expect(reponses()).toEqual([["p1", objet, true, null]]));
    },
  );
});
