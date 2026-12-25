// @vitest-environment jsdom
/**
 * « Déjà payées ? » : un moyen pour le lot, l'exception pièce par pièce (25 décembre 2026).
 * Le montant n'est jamais envoyé, et une pièce que la base ne tranche pas ne bloque pas le lot.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { PieceLue } from "@malica/socle/ports/repositories";

const api = vi.hoisted(() => ({ inscrire: vi.fn() }));
vi.mock("@/components/malica/pme-context", () => ({
  usePme: () => ({ tenantId: "societe", packId: "pack", currency: "TND" }),
}));
vi.mock("@/hooks/use-nom-de-la-piece", () => ({
  useNomDeLaPiece: () => (p: { id: string }) => p.id,
}));
vi.mock("@/i18n", () => ({ useI18n: () => ({ t: (cle: string) => cle, locale: "fr" }) }));
vi.mock("@/lib/erreur-lisible", () => ({
  vientDeNous: (e: unknown) => e instanceof Error && e.message.startsWith("refus."),
  texteDeLErreur: () => "panne",
}));
vi.mock("@/verticals/malica-office/composition", () => ({
  office: () => ({
    referential: {
      moyensDePaiement: async () => [
        { code: "especes", libelle: "Espèces", exigeJustificatif: false, exigeReference: false },
        { code: "cheque", libelle: "Chèque", exigeJustificatif: true, exigeReference: true },
        { code: "non_paye", libelle: "Non payé", exigeJustificatif: false, exigeReference: false },
      ],
    },
    capture: { enregistrerPaiement: api.inscrire },
  }),
}));

import { ReglementDuLot } from "../reglement-du-lot";

const piece = (id: string, plus: Partial<PieceLue> = {}) =>
  ({ id, total: "119.000", devise: null, ...plus }) as PieceLue;

const poser = (pieces: PieceLue[]) => {
  const onInscrit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <ReglementDuLot
        pieces={pieces}
        total={pieces.length}
        onPasEncore={vi.fn()}
        onInscrit={onInscrit}
      />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "pme.capture.pay.oui" }));
  return onInscrit;
};
const enregistrer = () => screen.getByRole("button", { name: "pme.capture.pay.enregistrer" });

describe("le règlement du lot", () => {
  beforeEach(() => api.inscrire.mockReset().mockResolvedValue({}));
  afterEach(() => cleanup());

  it("inscrit les pièces cochées seulement, sans montant, dans leur devise", async () => {
    const onInscrit = poser([piece("a"), piece("b"), piece("c", { devise: "EUR" })]);
    fireEvent.click(await screen.findByRole("button", { name: "Espèces" }));
    expect(screen.queryByRole("button", { name: "Non payé" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^b/ }));
    fireEvent.click(enregistrer());
    await waitFor(() => expect(onInscrit).toHaveBeenCalledOnce());
    const envois = api.inscrire.mock.calls.map(([x]) => x);
    expect(envois.map((x) => [x.pieceId, x.devise])).toEqual([
      ["a", "TND"],
      ["c", "EUR"],
    ]);
    for (const x of envois) expect(Object.keys(x).join()).not.toMatch(/montant/i);
  });

  it("une référence exigée se donne avant d'enregistrer", async () => {
    poser([piece("a")]);
    fireEvent.click(await screen.findByRole("button", { name: "Chèque" }));
    expect((enregistrer() as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("pme.capture.pay.reference.aria"), {
      target: { value: " 0012 " },
    });
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(api.inscrire).toHaveBeenCalledWith(expect.objectContaining({ reference: "0012" })),
    );
  });

  it("déjà soldée : sautée ; non tranchée : laissée à sa fiche ; les autres passent", async () => {
    api.inscrire
      .mockRejectedValueOnce(new Error("refus.paiement.deja_solde"))
      .mockRejectedValueOnce(new Error("refus.paiement.reglement_en_autre_devise"));
    const onInscrit = poser([piece("a"), piece("b"), piece("c"), piece("d", { total: null })]);
    fireEvent.click(await screen.findByRole("button", { name: "Espèces" }));
    fireEvent.click(enregistrer());
    await waitFor(() =>
      expect(onInscrit).toHaveBeenCalledWith({ moyen: "Espèces", talon: false, surLaFiche: 2 }),
    );
    expect(api.inscrire).toHaveBeenCalledTimes(3);
  });

  it("une vraie panne arrête, se dit, et ne passe pas au bilan", async () => {
    api.inscrire.mockRejectedValueOnce(new Error("réseau"));
    const onInscrit = poser([piece("a")]);
    fireEvent.click(await screen.findByRole("button", { name: "Espèces" }));
    fireEvent.click(enregistrer());
    expect((await screen.findByRole("alert")).textContent).toBe("panne");
    expect(onInscrit).not.toHaveBeenCalled();
  });
});
