/**
 * L'état du règlement d'une pièce — dit en une phrase, historique compris.
 *
 * Garantit qu'une pièce est dite non réglée, payée, payée en partie, non payée, ou à
 * confirmer quand le TTC n'est pas lu (jamais « — »). Un règlement annulé ne compte
 * pas, et il ne fait qu'une ligne d'historique, qui porte la date et le motif de
 * l'annulation.
 */
import { describe, expect, it } from "vitest";
import type { PaiementDUnePiece, SoldeDUnePiece } from "@malica/socle/ports/repositories";

import { duDeLaPiece, etatDuReglement, historiqueDuReglement } from "@/lib/etat-du-reglement";

const ligne = (id: string, autre: Partial<PaiementDUnePiece> = {}): PaiementDUnePiece => ({
  id,
  moyenCode: "especes",
  montantMineur: 1000,
  devise: "TND",
  decimales: 3,
  payeLe: "2026-10-13",
  justificatifPieceId: null,
  createdAt: "2026-10-13T10:00:00Z",
  reference: null,
  annulePaiementId: null,
  annulationMotifId: null,
  eteint: false,
  ...autre,
});

/** Ce qui se verse, sans avoir ni retenue. */
const du = (net: number | null, avoirs = 0) => ({ net, avoirs });

const solde = (autre: Partial<SoldeDUnePiece> = {}): SoldeDUnePiece => ({
  devise: "TND",
  totalMineur: 1000,
  eteintMineur: 0,
  avoirs: [],
  retenueMineur: 0,
  retenueAVerifier: false,
  suivieParLaComptabilite: false,
  ...autre,
});

describe("ce qu'un règlement doit solder", () => {
  it("retranche les avoirs rattachés et la retenue imprimée", () => {
    const avoirs = [{ pieceId: "a", reference: "A-1", montantMineur: 200 }];
    expect(duDeLaPiece(1000, solde({ avoirs }), "TND").net).toBe(800);
    // La lecture affiche le net d'une note à retenue ; la base en connaît le total.
    expect(duDeLaPiece(970, solde({ totalMineur: 1000, retenueMineur: 30 }), "TND")).toEqual({
      total: 1000,
      avoirs: 0,
      retenue: 30,
      net: 970,
    });
  });

  it("sans solde, sans total ou dans une autre devise, ne retranche rien", () => {
    expect(duDeLaPiece(1000, null, "TND").net).toBe(1000);
    expect(duDeLaPiece(null, solde(), "TND").net).toBeNull();
    const avoirs = [{ pieceId: "a", reference: null, montantMineur: 200 }];
    expect(duDeLaPiece(1000, solde({ avoirs }), "EUR").net).toBe(1000);
  });
});

describe("l'état du règlement, en une phrase", () => {
  it("un avoir rattaché, rien de versé : le reste se dit, ou la facture est couverte", () => {
    expect(etatDuReglement(du(800, 200), [], "TND")).toEqual({
      kind: "a_payer",
      paye: 0,
      reste: 800,
    });
    expect(etatDuReglement(du(0, 1000), [], "TND")).toEqual({ kind: "couverte" });
  });

  it("rien d'inscrit", () => {
    expect(etatDuReglement(du(1000), [], "TND").kind).toBe("rien");
  });

  it("payée, en partie, ou pas encore", () => {
    expect(etatDuReglement(du(1000), [ligne("a")], "TND")).toEqual({ kind: "paye", paye: 1000 });
    expect(etatDuReglement(du(3000), [ligne("a")], "TND")).toEqual({
      kind: "partiel",
      paye: 1000,
      reste: 2000,
    });
    expect(
      etatDuReglement(
        du(3000),
        [ligne("n", { moyenCode: "non_paye", montantMineur: null, payeLe: null })],
        "TND",
      ).kind,
    ).toBe("non_paye");
  });

  it("une annulation ne compte pas", () => {
    expect(
      etatDuReglement(
        du(3000),
        [ligne("a", { eteint: true }), ligne("x", { eteint: true, annulePaiementId: "a" })],
        "TND",
      ).kind,
    ).toBe("rien");
  });

  it("sans TTC lu, le total est à confirmer, jamais « — »", () => {
    expect(etatDuReglement(du(null), [ligne("a")], "TND")).toEqual({
      kind: "a_confirmer",
      paye: 1000,
    });
  });

  it("un règlement dans une autre devise que la facture : rien ne s'additionne", () => {
    expect(etatDuReglement(du(3000), [ligne("a")], "EUR")).toEqual({ kind: "illisible" });
  });
});

describe("l'historique : un règlement annulé, une seule ligne", () => {
  it("la ligne d'annulation porte la date et le motif, sans faire une ligne de plus", () => {
    const h = historiqueDuReglement([
      ligne("a", { eteint: true }),
      ligne("x", {
        eteint: true,
        annulePaiementId: "a",
        annulationMotifId: "m1",
        createdAt: "2026-10-25T09:00:00Z",
      }),
      ligne("b"),
    ]);
    expect(h.map((x) => [x.ligne.id, x.motifId, x.le])).toEqual([
      ["a", "m1", "2026-10-25T09:00:00Z"],
    ]);
  });
});
