/**
 * Le règlement qu'une ligne de relevé éteint (recette du 11 novembre 2026,
 * point 2.5) : la ligne « VIR PAPETERIE EL AMEN FA-2026-1111 −358,000 »
 * désigne la facture d'achat ouverte de 358,000, et rien d'ambigu n'est
 * proposé.
 */
import { describe, expect, it } from "vitest";

import {
  facturesQueLaLigneRegle,
  reglementsDesLignes,
  repartirSurFactures,
  type FactureOuverte,
} from "../engines/banque/reglement-de-ligne.ts";

const ligne = (id: string, montant: string, label: string, reference: string | null = null) => ({
  id,
  at: "2026-11-10",
  label,
  montant,
  reference,
});
const facture = (
  pieceId: string,
  reste: string,
  reference: string | null,
  sens: FactureOuverte["sens"] = "facture_achat",
): FactureOuverte => ({
  pieceId,
  paiementId: null,
  devise: "TND",
  sens,
  reste,
  reference,
  tiers: null,
  date: "2026-11-02",
  compteTiers: sens === "facture_achat" ? "401-essai" : "411-essai",
  retenueAConfirmer: false,
  comptes: [],
});

describe("le règlement qu'une ligne de relevé éteint", () => {
  it("une sortie de 358 désigne la facture d'achat ouverte de 358 qu'elle nomme", () => {
    const r = reglementsDesLignes(
      [ligne("l1", "-358.000", "VIR PAPETERIE EL AMEN FA-2026-1111")],
      [facture("autre", "358.000", "FA-2026-0999"), facture("f1", "358.000", "FA-2026-1111")],
    );
    expect(r).toEqual([
      { ligneId: "l1", facture: expect.objectContaining({ pieceId: "f1" }), referenceExacte: true },
    ]);
  });

  it("une référence se lit entière : « FA-10 » ne cite pas « FA-1 » (revue de #361)", () => {
    const factures = [facture("f1", "358.000", "FA-1"), facture("f10", "358.000", "FA-10")];
    expect(
      reglementsDesLignes([ligne("l1", "-358.000", "VIR PAPETERIE FA-10")], factures).map((p) => [
        p.facture.pieceId,
        p.referenceExacte,
      ]),
    ).toEqual([["f10", true]]);
    expect(
      reglementsDesLignes([ligne("l2", "-358.000", "VIR PAPETERIE FA 1")], factures).map(
        (p) => p.facture.pieceId,
      ),
    ).toEqual(["f1"]);
  });

  it("le montant seul suffit quand une seule facture le porte", () => {
    const r = reglementsDesLignes(
      [ligne("l1", "-358.000", "VIR PAPETERIE")],
      [facture("f1", "358.000", "FA-1"), facture("f2", "120.000", "FA-2")],
    );
    expect(r.map((p) => [p.facture.pieceId, p.referenceExacte])).toEqual([["f1", false]]);
  });

  it("deux factures du même montant, sans référence sur la ligne : rien n'est proposé", () => {
    expect(
      reglementsDesLignes(
        [ligne("l1", "-358.000", "VIR PAPETERIE")],
        [facture("f1", "358.000", "FA-1"), facture("f2", "358.000", "FA-2")],
      ),
    ).toEqual([]);
  });

  it("le sens compte : une entrée règle une vente, jamais un achat", () => {
    expect(
      reglementsDesLignes([ligne("l1", "358.000", "VIR RECU")], [facture("f1", "358.000", null)]),
    ).toEqual([]);
    const r = reglementsDesLignes(
      [ligne("l1", "358.000", "VIR RECU")],
      [facture("f1", "358.000", null, "facture_vente")],
    );
    expect(r.map((p) => p.facture.pieceId)).toEqual(["f1"]);
  });

  it("aucune tolérance : un écart d'un millime n'est pas ce règlement", () => {
    expect(
      reglementsDesLignes(
        [ligne("l1", "-357.999", "VIR FA-1")],
        [facture("f1", "358.000", "FA-1")],
      ),
    ).toEqual([]);
  });

  it("une facture n'est pas proposée à deux lignes", () => {
    expect(
      reglementsDesLignes(
        [ligne("l1", "-358.000", "VIR A"), ligne("l2", "-358.000", "VIR B")],
        [facture("f1", "358.000", "FA-1")],
      ),
    ).toEqual([]);
    // Nommée par l'une, elle va à celle-là ; l'autre n'a rien.
    const r = reglementsDesLignes(
      [ligne("l1", "-358.000", "VIR A FA-1"), ligne("l2", "-358.000", "VIR B")],
      [facture("f1", "358.000", "FA-1")],
    );
    expect(r.map((p) => p.ligneId)).toEqual(["l1"]);
  });

  it("un tiers que l'écriture ne dit pas univoquement : rien n'est proposé", () => {
    expect(
      reglementsDesLignes(
        [ligne("l1", "-358.000", "VIR FA-1")],
        [{ ...facture("f1", "358.000", "FA-1"), compteTiers: null }],
      ),
    ).toEqual([]);
  });

  it("un règlement déclaré et le reste de la même facture se proposent chacun à sa ligne", () => {
    const declare = { ...facture("f1", "100.000", "FA-1"), paiementId: "p1" };
    const r = reglementsDesLignes(
      [ligne("l1", "-100.000", "VIR A"), ligne("l2", "-258.000", "VIR B")],
      [declare, facture("f1", "258.000", "FA-1")],
    );
    expect(r.map((p) => [p.ligneId, p.facture.paiementId])).toEqual([
      ["l1", "p1"],
      ["l2", null],
    ]);
  });

  it("la ligne se répartit sur les factures cochées, et dit ce qui reste", () => {
    const factures = [facture("f1", "100.000", null), facture("f2", "50.000", null)];
    const parts = (montant: string) => {
      const r = repartirSurFactures(montant, factures, 3);
      return r && [r.reglements.map((x) => x.montant), r.reste];
    };
    expect(parts("-150.000")).toEqual([["100.000", "50.000"], "0.000"]);
    expect(parts("-120.000")).toEqual([["100.000", "20.000"], "0.000"]);
    expect(parts("-200.000")).toEqual([["100.000", "50.000"], "50.000"]);
    // Une facture de trop, ou un règlement déclaré que la ligne ne couvre pas entier.
    expect(parts("-100.000")).toBeNull();
    expect(repartirSurFactures("-80", [{ ...factures[0]!, paiementId: "p1" }], 3)).toBeNull();
  });
});

describe("la facture ouverte qu'une charge de la ligne doublerait", () => {
  const loyer = { ...facture("loyer", "900.000", "L-11"), comptes: ["6132"], tiers: "SCI Rades" };
  const regle = (montant: string, label: string, comptes: string[]) =>
    facturesQueLaLigneRegle({ montant, label, reference: null }, comptes, [loyer]).length === 1;

  it("porte le même compte de charge, ou un de ses sous-comptes", () => {
    expect(regle("-450.000", "PRLV", ["6132"])).toBe(true);
    expect(regle("-450.000", "PRLV", ["613"])).toBe(true);
    expect(regle("-450.000", "PRLV", ["606"])).toBe(false);
  });

  it("est nommée par la ligne, ou a son montant", () => {
    expect(regle("-450.000", "PRLV SCI RADES", ["606"])).toBe(true);
    expect(regle("-900.000", "PRLV", ["606"])).toBe(true);
  });

  it("va dans le sens de la ligne : une entrée ne règle pas un achat", () => {
    expect(regle("900.000", "VIR SCI RADES", ["6132"])).toBe(false);
  });
});
