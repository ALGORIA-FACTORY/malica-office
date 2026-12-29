/**
 * Une ligne du relevé et la retenue à la source : la facture reçoit son net, et le taux qui explique
 * l'écart se propose sans jamais se décider.
 */
import { describe, expect, it } from "vitest";

import type { ReglementPropose } from "@/components/malica/retenue-du-reglement";
import {
  qualifierLaFacture,
  reglementsAQualifier,
  repartirAvecRetenues,
  retenueDeLaLigne,
} from "@/lib/reglements-de-la-ligne";
import type { FactureOuverte } from "@malica/socle/engines/banque/reglement-de-ligne";

const facture = (pieceId: string, reste: string): FactureOuverte => ({
  pieceId,
  paiementId: null,
  reference: pieceId,
  tiers: "Tiers",
  sens: "facture_achat",
  date: "2026-12-01",
  devise: "TND",
  reste,
  compteTiers: "401",
  retenueAConfirmer: true,
  comptes: [],
});
const propose = (paye: string): ReglementPropose => ({
  ok: true,
  inscrite: null,
  ecriture: {
    journal: "BQ",
    dateEcriture: "2026-12-15",
    devise: "TND",
    libelle: "",
    lignes: [],
  },
  tauxDisponibles: [
    { code: "UN", taux: "0.01", libelle: "1 %", seuil: "1000", base: "ttc", famille: "ir" },
    { code: "TROIS", taux: "0.03", libelle: "3 %", seuil: null, base: "ttc", famille: "ir" },
  ],
  tauxDeTva: [],
  factureAvecTva: false,
  ttc: "2000.000",
  paye,
  retenueLue: null,
  retenue: { cas: "a_confirmer" },
  retenueNonGardee: null,
  change: null,
});
const retenir = (codes: string[]) => ({
  codes,
  baseReglee: "2000.000",
  justification: "Certificat",
});

describe("la retenue qui explique une ligne", () => {
  it("est celle dont le calcul tombe juste, sinon aucune", () => {
    expect(retenueDeLaLigne(propose("1980.000"), "2000.000", 3)).toEqual({
      code: "UN",
      assiette: "2000.000",
      montant: "20.000",
    });
    expect(retenueDeLaLigne(propose("1500.000"), "2000.000", 3)).toBeNull();
    expect(retenueDeLaLigne(propose("2000.000"), "2000.000", 3)).toBeNull();
  });
});

describe("une ligne répartie sur ses factures", () => {
  it("donne à la facture son net, et le reste à la suivante", () => {
    const q = qualifierLaFacture(propose("2000.000"), retenir(["UN"]), 3);
    expect(q.net).toBe("1980.000");
    const parts = repartirAvecRetenues(
      "-2480.000",
      [facture("a", "2000.000"), facture("b", "500.000")],
      new Map([["a", q]]),
      3,
    );
    expect(parts?.reglements.map((r) => [r.montant, r.qualification?.codes])).toEqual([
      ["1980.000", ["UN"]],
      ["500.000", undefined],
    ]);
    expect(parts?.reste).toBe("0.000");
  });

  it("sans retenue, garde la part de la ligne comme part réglée", () => {
    const q = qualifierLaFacture(propose("700.000"), retenir([]), 3);
    const parts = repartirAvecRetenues(
      "-700.000",
      [facture("a", "2000.000")],
      new Map([["a", q]]),
      3,
    );
    expect(parts?.reglements[0]).toMatchObject({
      montant: "700.000",
      qualification: { baseReglee: "700.000" },
    });
  });

  it("laisse au serveur le refus d'une saisie que le Socle n'accepte pas", () => {
    expect(qualifierLaFacture(propose("1980.000"), retenir(["INCONNU"]), 3).net).toBeNull();
  });
});

describe("une retenue sur deux factures payées ensemble", () => {
  const factures = [facture("a", "2000.000"), facture("b", "10.000")];

  it("se qualifie avant que la ligne ne se répartisse, puis tombe juste", () => {
    expect(repartirAvecRetenues("-1990.000", factures, new Map(), 3)).toBeNull();
    expect(reglementsAQualifier(factures, new Map()).map((r) => r.montant)).toEqual([
      "2000.000",
      "10.000",
    ]);
    const q = qualifierLaFacture(propose("2000.000"), retenir(["UN"]), 3);
    const parts = repartirAvecRetenues("-1990.000", factures, new Map([["a", q]]), 3);
    expect(parts?.reste).toBe("0.000");
    expect(parts?.reglements.map((r) => r.montant)).toEqual(["1980.000", "10.000"]);
  });
});
