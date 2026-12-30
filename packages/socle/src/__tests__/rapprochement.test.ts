/**
 * Les épreuves du rapprochement bancaire — apparier le relevé et les livres, sans doublon.
 *
 * Garantissent qu'un montant exact avec la même référence reçoit le meilleur score, qu'on
 * apparie sans référence quand montant et date concordent, que les lignes hors tolérance
 * restent orphelines des deux côtés, qu'une ligne n'est jamais appariée deux fois, et
 * que l'écart global entre relevé et livres est exposé. Les tolérances (jours, montant)
 * sont passées en paramètres, jamais en dur (R4).
 */
import { describe, expect, it } from "vitest";

import { computeRapprochement, ecrituresPossibles } from "../engines/banque/rapprochement.ts";
import type { BankLine, BookLine } from "../contracts/rapprochement.v1.ts";

const params = {
  currency: "TND",
  decimals: 3,
  toleranceJours: 5,
  toleranceMontant: "1.000",
} as const;

const bank: BankLine[] = [
  { id: "b1", at: "2026-02-03", label: "VIR STEG", montant: "-236.000", reference: "F2026-014" },
  { id: "b2", at: "2026-02-10", label: "REM CHQ", montant: "1180.000", reference: null },
  { id: "b3", at: "2026-02-28", label: "FRAIS", montant: "-12.500", reference: null },
];

const book: BookLine[] = [
  {
    id: "k1",
    at: "2026-02-01",
    label: "STEG février",
    montant: "-236.000",
    reference: "F2026-014",
  },
  { id: "k2", at: "2026-02-09", label: "Client Nour", montant: "1180.000", reference: null },
  { id: "k3", at: "2026-03-15", label: "Loyer", montant: "-900.000", reference: null },
];

describe("rapprochement bancaire", () => {
  it("apparie montant exact + référence identique avec le meilleur score", () => {
    const res = computeRapprochement(params, bank, book);
    const paire = res.paires.find((p) => p.bank_id === "b1");
    expect(paire?.book_id).toBe("k1");
    expect(paire?.score).toBeGreaterThanOrEqual(90);
    expect(paire?.reference_exacte).toBe(true);
  });

  it("apparie sans référence quand montant et date concordent", () => {
    const res = computeRapprochement(params, bank, book);
    expect(res.paires.find((p) => p.bank_id === "b2")?.book_id).toBe("k2");
  });

  it("laisse les lignes hors tolérance orphelines des deux côtés", () => {
    const res = computeRapprochement(params, bank, book);
    expect(res.bank_orphelines).toEqual(["b3"]);
    expect(res.book_orphelines).toEqual(["k3"]);
  });

  it("n'apparie jamais deux fois la même ligne", () => {
    const res = computeRapprochement(params, bank, [
      ...book,
      {
        id: "k4",
        at: "2026-02-03",
        label: "STEG doublon",
        montant: "-236.000",
        reference: "F2026-014",
      },
    ]);
    const bankIds = res.paires.map((p) => p.bank_id);
    expect(new Set(bankIds).size).toBe(bankIds.length);
  });

  it("expose l'écart global entre les deux bords", () => {
    const res = computeRapprochement(params, bank, book);
    expect(res.totals.ecart).toBe("887.500");
  });

  it("n'apparie jamais une sortie à une entrée, même sous la tolérance", () => {
    const res = computeRapprochement(
      params,
      [{ id: "b1", at: "2026-02-03", label: "FRAIS", montant: "-0.500", reference: null }],
      [{ id: "k1", at: "2026-02-03", label: "Intérêts", montant: "0.400", reference: null }],
    );
    expect(res.paires).toEqual([]);
    expect(res.ambigues).toEqual([]);
  });

  const loyer = (id: string, at = "2026-02-03") => ({
    id,
    at,
    label: "LOYER",
    montant: "-500.000",
    reference: null,
  });

  it("deux écritures aussi probables : la ligne est une question, aucune n'est retenue", () => {
    const res = computeRapprochement(params, [loyer("b1")], [loyer("k1"), loyer("k2")]);
    expect(res.paires).toEqual([]);
    expect(res.ambigues).toEqual([{ bank_id: "b1", book_ids: ["k1", "k2"] }]);
  });

  it("deux lignes pour une même écriture : aucune ne la reçoit", () => {
    const res = computeRapprochement(params, [loyer("b1"), loyer("b2")], [loyer("k1")]);
    expect(res.paires).toEqual([]);
    expect(res.ambigues.map((a) => a.bank_id)).toEqual(["b1", "b2"]);
  });

  it("une écriture nettement meilleure départage, l'autre reste sans ligne", () => {
    const res = computeRapprochement(
      params,
      [loyer("b1")],
      [loyer("k1"), loyer("k2", "2026-02-06")],
    );
    expect(res.paires.map((p) => p.book_id)).toEqual(["k1"]);
    expect(res.book_orphelines).toEqual(["k2"]);
  });

  it("à la main, la date ne limite plus : les écritures possibles, la plus proche d'abord", () => {
    const [ligne] = [loyer("b1", "2026-02-28")];
    const possibles = ecrituresPossibles(params, ligne!, [
      loyer("loin", "2026-01-03"),
      loyer("proche", "2026-02-10"),
      { ...loyer("presque", "2026-02-28"), montant: "-500.900" },
      { ...loyer("entree", "2026-02-28"), montant: "500.000" },
      { ...loyer("autre", "2026-02-28"), montant: "-700.000" },
    ]);
    expect(possibles.map((p) => [p.book_id, p.ecart_montant, p.ecart_jours])).toEqual([
      ["proche", "0.000", 18],
      ["loin", "0.000", 56],
      ["presque", "0.900", 0],
    ]);
  });
});
