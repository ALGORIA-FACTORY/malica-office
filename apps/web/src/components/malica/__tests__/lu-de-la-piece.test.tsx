// @vitest-environment jsdom
/**
 * « Vérifier la lecture » montre ce que la lecture a trouvé — OCR-40.
 *
 * Recette du 27 novembre 2026 : l'écran n'affichait que l'émetteur, la date, le
 * type et le total. Une pièce dont l'HT était lu faux (2 399,259 pour 2 391,259)
 * se validait sur ces quatre lignes : la personne ne voyait ni l'HT ni la TVA,
 * seuls montants qui permettent de relire la somme. HT, TVA et — quand une retenue
 * est tranchée — la retenue et le net s'affichent désormais ; un montant absent
 * se dit « non lu » au lieu de se taire.
 *
 * Les montants du test sont ceux du constat (HT 2 391,259, TVA 458,883, TTC
 * 2 875,055) ; aucun nom de tiers réel.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/i18n", () => ({
  useI18n: () => ({ t: (k: string) => k, locale: "fr" }),
}));

import { LuDeLaPiece, type PieceAVerifier } from "../lu-de-la-piece";

const piece = (p: Partial<PieceAVerifier> = {}): PieceAVerifier => ({
  emetteur: "FOURNISSEUR D'ESSAI",
  dateDocument: "2026-02-14",
  kind: "facture_achat",
  total: "2875.055",
  devise: "TND",
  ht: "2391.259",
  tva: "458.883",
  retenue: null,
  ...p,
});

const monter = (p: PieceAVerifier, devise = "TND") =>
  render(<LuDeLaPiece piece={p} devise={devise} jour={(d) => d} onCorriger={() => {}} />);

const ligne = (cle: string) =>
  screen.getAllByRole("button").find((b) => b.getAttribute("aria-label")?.startsWith(`${cle} —`));

afterEach(cleanup);

describe("LuDeLaPiece", () => {
  it("montre la base HT et la TVA lues, avec la devise", () => {
    monter(piece());
    expect(ligne("pme.extract.base")?.textContent).toContain("2");
    expect(ligne("pme.extract.base")?.textContent).toMatch(/391,259/);
    expect(ligne("pme.extract.vat")?.textContent).toMatch(/458,883/);
    expect(ligne("pme.capture.lu.total")?.textContent).toMatch(/875,055/);
  });

  it("dit « non lu » quand l'HT ou la TVA manquent, jamais le silence", () => {
    monter(piece({ ht: null, tva: null }));
    expect(ligne("pme.extract.base")?.textContent).toContain("pme.capture.lu.nonLu");
    expect(ligne("pme.extract.vat")?.textContent).toContain("pme.capture.lu.nonLu");
  });

  it("une retenue tranchée montre le TTC avant retenue, la retenue et le net à payer", () => {
    monter(piece({ total: "9579.617", retenue: { montant: "145.882", totalTtc: "9725.499" } }));
    expect(ligne("pme.extract.totalAvantRetenue")?.textContent).toMatch(/725,499/);
    expect(ligne("pme.extract.retenue")?.textContent).toMatch(/145,882/);
    expect(ligne("pme.extract.netAPayer")?.textContent).toMatch(/579,617/);
    expect(ligne("pme.capture.lu.total")).toBeUndefined();
  });

  it("sans retenue, le total reste une seule ligne", () => {
    monter(piece());
    expect(ligne("pme.extract.retenue")).toBeUndefined();
    expect(ligne("pme.extract.netAPayer")).toBeUndefined();
  });

  it("garde l'émetteur, la date et le type", () => {
    monter(piece());
    expect(ligne("pme.extract.issuer")?.textContent).toContain("FOURNISSEUR D'ESSAI");
    expect(ligne("pme.extract.date")).toBeDefined();
    expect(ligne("pme.capture.lu.type")?.textContent).toContain("pme.capture.type.achat");
  });
});
