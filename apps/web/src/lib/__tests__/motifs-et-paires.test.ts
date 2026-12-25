/** Les motifs selon le geste, et les paires d'un relevé avec les écritures de la banque. */
import type {
  BankBookLine,
  BankStatementLine,
  RejetMotif,
  SocleParams,
} from "@malica/socle/ports/repositories";
import { describe, expect, it } from "vitest";

import { motifsParGeste } from "../motifs-du-retour";
import { joursAvecTolerance, pairesProposees } from "../paires-proposees";

const motif = (code: string, severity: string) => ({ code, severity }) as RejetMotif;

describe("les motifs selon le geste", () => {
  it("un motif bloquant retourne la pièce, un avertissement demande un complément", () => {
    const { retour, complement } = motifsParGeste([
      motif("illisible", "bloquant"),
      motif("piece_jointe", "avertissement"),
    ]);
    expect(retour.map((m) => m.code)).toEqual(["illisible"]);
    expect(complement.map((m) => m.code)).toEqual(["piece_jointe"]);
  });
  it("sans motif bloquant, le retour les garde tous", () => {
    expect(motifsParGeste([motif("piece_jointe", "avertissement")]).retour).toHaveLength(1);
  });
});

describe("les paires proposées", () => {
  const params = {
    moneyDecimals: 3,
    rapprochementToleranceJours: 3,
    rapprochementToleranceMontant: "0.000",
  } as unknown as SocleParams;
  const ligne = (id: string, status: string, montant = "300.000") =>
    ({
      id,
      at: "2026-04-02",
      label: "VERSEMENT",
      montant,
      reference: null,
      status,
    }) as BankStatementLine;
  const ecriture = (id: string, lettree: boolean, montant = "300.000") =>
    ({
      id,
      at: "2026-04-02",
      label: "VERSEMENT",
      montant,
      reference: null,
      lettree,
    }) as BankBookLine;

  it("apparie une ligne ouverte à une écriture non lettrée du même montant", () => {
    const r = pairesProposees([ligne("b1", "ouverte")], [ecriture("e1", false)], "TND", params);
    expect(r?.paires.map((p) => [p.bank_id, p.book_id])).toEqual([["b1", "e1"]]);
  });
  it("rien d'ouvert d'un côté ou de l'autre : aucune paire", () => {
    expect(
      pairesProposees([ligne("b1", "rapprochee")], [ecriture("e1", false)], "TND", params),
    ).toBeNull();
    expect(
      pairesProposees([ligne("b1", "ouverte")], [ecriture("e1", true)], "TND", params),
    ).toBeNull();
  });
  it("cherche les écritures au-delà des bornes du relevé, de la tolérance du pack", () => {
    expect(joursAvecTolerance("2026-12-01", "2026-12-31", 3)).toEqual({
      from: "2026-11-28",
      to: "2027-01-03",
    });
    expect(joursAvecTolerance("2026-04-02", "2026-04-02", 0)).toEqual({
      from: "2026-04-02",
      to: "2026-04-02",
    });
  });
});
