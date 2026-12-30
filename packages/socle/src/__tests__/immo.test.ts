/**
 * Les épreuves des immobilisations — amortir, déprécier, céder, au millime.
 *
 * Garantissent le plan d'amortissement linéaire (prorata du mois de mise en service,
 * valeur résiduelle) et dégressif (bascule en linéaire quand il devient plus favorable,
 * base soldée), la dépréciation et sa reprise plafonnée au cumul déjà constaté, le
 * résultat de cession et la valeur nette comptable qui ne descend pas sous zéro.
 *
 * Elles figent aussi la sortie du plan : l'exercice de sortie est doté jusqu'au mois
 * de sortie inclus, rien n'est doté après la fin du plan, le cumul est celui des
 * dotations arrondies que les livres portent, et la dernière annuité solde la base,
 * si bien que la somme des annuités égale exactement la base. Le comptable retrouve
 * ainsi à l'écriture de cession le même cumul que dans ses livres.
 */
import { describe, expect, it } from "vitest";

import {
  computeAmortissement,
  computeCession,
  computeDepreciation,
  situationDuPlan,
  sortieDuPlan,
  vncNette,
} from "../engines/immo/amortissement.ts";
import { nomDeLExercice } from "../exercice.ts";

const base = {
  currency: "TND",
  decimals: 3,
  valeurBrute: "12000.000",
  valeurResiduelle: "0.000",
  coefficient: "1",
  dureeAnnees: 4,
} as const;

describe("amortissement linéaire", () => {
  it("répartit la base sur la durée, au prorata du mois d'entrée", () => {
    const plan = computeAmortissement({
      ...base,
      method: "lineaire",
      miseEnService: "2026-01-01",
    });
    expect(plan.lignes).toHaveLength(4);
    expect(plan.lignes[0]?.dotation).toBe("3000.000");
    expect(plan.totals.dotations).toBe("12000.000");
    expect(plan.totals.vnc_finale).toBe("0.000");
  });

  it("prorata temporis : mise en service en octobre", () => {
    const plan = computeAmortissement({
      ...base,
      method: "lineaire",
      miseEnService: "2026-10-01",
    });
    expect(plan.lignes[0]?.months).toBe(3);
    expect(plan.lignes[0]?.dotation).toBe("750.000");
    expect(plan.totals.dotations).toBe("12000.000");
  });

  it("respecte la valeur résiduelle", () => {
    const plan = computeAmortissement({
      ...base,
      valeurResiduelle: "2000.000",
      method: "lineaire",
      miseEnService: "2026-01-01",
    });
    expect(plan.totals.dotations).toBe("10000.000");
    expect(plan.totals.vnc_finale).toBe("2000.000");
  });
});

describe("amortissement dégressif", () => {
  it("bascule en linéaire quand celui-ci devient plus favorable et solde la base", () => {
    const plan = computeAmortissement({
      ...base,
      method: "degressif",
      coefficient: "1.5",
      miseEnService: "2026-01-01",
    });
    expect(plan.lignes[0]?.dotation).toBe("4500.000");
    expect(plan.totals.dotations).toBe("12000.000");
    expect(plan.totals.vnc_finale).toBe("0.000");
  });
});

describe("dépréciation et cession", () => {
  it("constate une perte de valeur", () => {
    const dep = computeDepreciation({
      currency: "TND",
      decimals: 3,
      at: "2026-12-31",
      vnc: "9000.000",
      valeurRecouvrable: "7500.000",
      cumulAvant: "0.000",
      vncSansDepreciation: "9000.000",
    });
    expect(dep.mouvement).toBe("1500.000");
    expect(dep.cumul_apres).toBe("1500.000");
  });

  it("plafonne la reprise au cumul déjà constaté", () => {
    const dep = computeDepreciation({
      currency: "TND",
      decimals: 3,
      at: "2027-12-31",
      vnc: "7000.000",
      valeurRecouvrable: "9000.000",
      cumulAvant: "1500.000",
      vncSansDepreciation: "8500.000",
    });
    expect(dep.mouvement).toBe("-1500.000");
    expect(dep.cumul_apres).toBe("0.000");
  });

  it("calcule le résultat de cession", () => {
    const cession = computeCession({
      currency: "TND",
      decimals: 3,
      at: "2028-06-30",
      prix: "4000.000",
      vnc: "3000.000",
    });
    expect(cession.resultat).toBe("1000.000");
  });
});

describe("vncNette", () => {
  it("retranche le cumul de dépréciation et ne descend pas sous zéro", () => {
    expect(vncNette({ decimals: 3, vncAmortie: "1000.000", cumulDepreciation: "250.000" })).toBe(
      "750.000",
    );
    expect(vncNette({ decimals: 3, vncAmortie: "100.000", cumulDepreciation: "250.000" })).toBe(
      "0.000",
    );
  });
});

const D_SOMME = (xs: string[]) => xs.reduce((t, x) => t + Number(x), 0).toFixed(3);

describe("sortie du plan (cession, mise au rebut)", () => {
  // 12 000 sur 4 ans, en service le 1er janvier 2026 : 3 000 par an.
  const plan = computeAmortissement({ ...base, method: "lineaire", miseEnService: "2026-01-01" });

  it("dote l'exercice de sortie jusqu'au mois de sortie inclus", () => {
    // Sortie le 15 mars 2027 : 2026 entier, puis 3 mois de 2027 sur 12.
    expect(sortieDuPlan(plan, "2027-03-15", 3)).toEqual({
      exercice: 2027,
      cloture: "2027-12-31",
      mois: 3,
      dotation: "750.000",
      cumul: "3750.000",
      vncAmortie: "8250.000",
    });
  });

  it("prend le premier exercice au prorata de la mise en service", () => {
    const tardif = computeAmortissement({
      ...base,
      method: "lineaire",
      miseEnService: "2026-07-01",
    });
    // 2026 : 6 mois, 1 500. Sortie en septembre 2026 : 3 mois sur 6.
    const s = sortieDuPlan(tardif, "2026-09-30", 3);
    expect(s.mois).toBe(3);
    expect(s.dotation).toBe("750.000");
    expect(s.cumul).toBe("750.000");
  });

  it("ne dote rien après la fin du plan", () => {
    const s = sortieDuPlan(plan, "2031-06-01", 3);
    expect(s.dotation).toBe("0.000");
    expect(s.cumul).toBe("12000.000");
    expect(s.vncAmortie).toBe("0.000");
  });

  it("cumule les dotations arrondies que les livres portent, pas le cumul du plan", () => {
    // 100 sur 3 ans : 33,333 par an aux livres.
    const arrondi = computeAmortissement({
      ...base,
      valeurBrute: "100.000",
      dureeAnnees: 3,
      method: "lineaire",
      miseEnService: "2024-01-01",
    });
    const s = sortieDuPlan(arrondi, "2026-03-15", 3);
    expect(s.dotation).toBe("8.334");
    expect(s.cumul).toBe("75.000");
    expect(D_SOMME(arrondi.lignes.slice(0, 2).map((l) => l.dotation))).toBe("66.666");
  });

  it("la dernière annuité solde la base : la somme des annuités est la base, au millime", () => {
    const tiers = computeAmortissement({
      ...base,
      valeurBrute: "100.000",
      dureeAnnees: 3,
      method: "lineaire",
      miseEnService: "2024-01-01",
    });
    expect(tiers.lignes.map((l) => l.dotation)).toEqual(["33.333", "33.333", "33.334"]);
    expect(D_SOMME(tiers.lignes.map((l) => l.dotation))).toBe("100.000");
    expect(tiers.totals.vnc_finale).toBe("0.000");
  });

  it("refuse une sortie avant la mise en service", () => {
    expect(() => sortieDuPlan(plan, "2025-12-31", 3)).toThrow();
  });
});

describe("la situation d'un bien pour un exercice", () => {
  const plan = computeAmortissement({
    ...base,
    method: "lineaire",
    miseEnService: "2026-01-01",
  });

  it("dans le plan : la ligne de l'exercice", () => {
    expect(situationDuPlan(plan, 2027)).toMatchObject({ cumul: "6000.000", vnc: "6000.000" });
    expect(situationDuPlan(plan, 2027)?.ligne?.dotation).toBe("3000.000");
  });

  it("après la fin du plan : amorti, sans dotation ; avant la mise en service : rien", () => {
    expect(situationDuPlan(plan, 2035)).toEqual({
      ligne: null,
      cumul: "12000.000",
      vnc: "0.000",
    });
    expect(situationDuPlan(plan, 2025)).toBeNull();
  });
});

describe("le plan après une dépréciation", () => {
  // 12 000 sur 5 ans depuis le 1er janvier 2025 : 2 400 par an.
  const bien = {
    ...base,
    dureeAnnees: 5,
    method: "lineaire",
    miseEnService: "2025-01-01",
  } as const;
  const origine = computeAmortissement(bien);
  const constater = (
    depreciations: Array<{ at: string; mouvement: string }>,
    at: string,
    recouvrable: string,
  ) => {
    const cumul = D_SOMME(depreciations.map((d) => d.mouvement));
    return computeDepreciation({
      currency: "TND",
      decimals: 3,
      at,
      vnc: vncNette({
        decimals: 3,
        vncAmortie: sortieDuPlan(computeAmortissement({ ...bien, depreciations }), at, 3)
          .vncAmortie,
        cumulDepreciation: cumul,
      }),
      valeurRecouvrable: recouvrable,
      cumulAvant: cumul,
      vncSansDepreciation: sortieDuPlan(origine, at, 3).vncAmortie,
    });
  };
  const perte = { at: "2027-03-31", mouvement: "1600.000" };
  const revise = computeAmortissement({ ...bien, depreciations: [perte] });

  it("mesure la perte sur la valeur nette du jour, amortissement de l'année compris", () => {
    expect(constater([], "2027-03-31", "5000")).toMatchObject({
      vnc: "6600.000",
      mouvement: "1600.000",
      cumul_apres: "1600.000",
    });
    // Le mois entamé compte : le 15 mars vaut le 31.
    expect(constater([], "2027-03-15", "5000").vnc).toBe("6600.000");
  });

  it("répartit la valeur qui reste sur les mois qui restent, dans une seule dotation par exercice", () => {
    expect(revise.lignes.map((l) => [l.exercice, l.dotation])).toEqual([
      [2025, "2400.000"],
      [2026, "2400.000"],
      [2027, "1963.636"],
      [2028, "1818.182"],
      [2029, "1818.182"],
    ]);
    expect(revise.lignes[2]!.parts).toEqual([
      { from: "2027-01-01", months: 3, dotation: "600.000" },
      { from: "2027-04-01", months: 9, dotation: "1363.636" },
    ]);
    // Amortissements et dépréciation font la valeur du bien, pas plus.
    expect(Number(revise.totals.dotations) + 1600).toBe(12000);
  });

  it("sort le bien au cumul du plan révisé", () => {
    expect(sortieDuPlan(revise, "2028-06-30", 3)).toMatchObject({
      mois: 6,
      dotation: "909.091",
      cumul: "7672.727",
    });
    // L'exercice même de la dépréciation : l'ancienne part entière, la nouvelle au prorata.
    expect(sortieDuPlan(revise, "2027-10-15", 3)).toMatchObject({ mois: 10, dotation: "1660.606" });
    expect(sortieDuPlan(revise, "2027-02-15", 3)).toMatchObject({ mois: 2, dotation: "400.000" });
  });

  it("plafonne la reprise à la valeur nette que le bien aurait eue sans dépréciation", () => {
    expect(constater([perte], "2027-12-31", "4700").mouvement).toBe("-1063.636");
    expect(constater([perte], "2027-12-31", "6000").mouvement).toBe("-1163.636");
    const repris = computeAmortissement({
      ...bien,
      depreciations: [perte, { at: "2027-12-31", mouvement: "-1063.636" }],
    });
    expect(repris.lignes.slice(3).map((l) => l.dotation)).toEqual(["2350.000", "2350.000"]);
  });

  it("deux dépréciations le même mois ne comptent ce mois qu'une fois", () => {
    const plan = computeAmortissement({
      ...bien,
      depreciations: [
        { at: "2027-03-10", mouvement: "600.000" },
        { at: "2027-03-31", mouvement: "1000.000" },
      ],
    });
    expect(plan.lignes.map((l) => l.dotation)).toEqual(revise.lignes.map((l) => l.dotation));
  });

  it("un bien entièrement déprécié n'a plus rien à doter, et ce n'est pas une erreur", () => {
    const plan = computeAmortissement({
      ...bien,
      depreciations: [{ at: "2026-12-31", mouvement: "7200.000" }],
    });
    expect(plan.lignes.map((l) => l.dotation)).toEqual(["2400.000", "2400.000"]);
    expect(sortieDuPlan(plan, "2028-06-30", 3).cumul).toBe("4800.000");
    // Constatée après la fin de la durée, une perte n'ouvre aucun plan.
    expect(
      computeAmortissement({
        ...bien,
        valeurResiduelle: "2000.000",
        depreciations: [{ at: "2031-01-31", mouvement: "500.000" }],
      }).totals.dotations,
    ).toBe("10000.000");
  });

  it("garde le dégressif, son coefficient et sa bascule sur les mois qui restent", () => {
    const plan = computeAmortissement({
      ...bien,
      method: "degressif",
      coefficient: "2",
      depreciations: [{ at: "2025-12-31", mouvement: "3200.000" }],
    });
    // 12 000 × 40 % = 4 800 ; restent 4 000 sur 48 mois, à 50 % puis en linéaire.
    expect(plan.lignes.map((l) => l.dotation)).toEqual([
      "4800.000",
      "2000.000",
      "1000.000",
      "500.000",
      "500.000",
    ]);
  });

  it("le dernier exercice d'un bien entré en cours d'année s'arrête à la fin de sa durée", () => {
    const tardif = computeAmortissement({ ...bien, dureeAnnees: 2, miseEnService: "2025-07-01" });
    expect(tardif.lignes.at(-1)).toMatchObject({ months: 6, to: "2027-06-30" });
    // Au 31 mars 2027, trois des six derniers mois : la moitié de la dernière dotation.
    expect(sortieDuPlan(tardif, "2027-03-31", 3).dotation).toBe("1500.000");
    expect(sortieDuPlan(tardif, "2027-09-30", 3).vncAmortie).toBe("0.000");
  });
});

describe("un bien de faible valeur", () => {
  const plan = computeAmortissement({
    ...base,
    valeurBrute: "480.000",
    method: "degressif",
    coefficient: "1.5",
    miseEnService: "2026-10-15",
    enUneFois: true,
  });

  it("se dote en entier l'année de sa mise en service, sans prorata", () => {
    expect(plan.lignes).toHaveLength(1);
    expect(plan.lignes[0]).toMatchObject({
      exercice: 2026,
      months: 12,
      dotation: "480.000",
      vnc: "0.000",
    });
    expect(situationDuPlan(plan, 2027)).toMatchObject({ ligne: null, vnc: "0.000" });
  });

  it("sorti la même année, il est déjà amorti en entier", () => {
    expect(sortieDuPlan(plan, "2026-11-02", 3)).toEqual({
      exercice: 2026,
      cloture: "2026-12-31",
      mois: 12,
      dotation: "480.000",
      cumul: "480.000",
      vncAmortie: "0.000",
    });
  });

  it("un exercice décalé : les mêmes mois, découpés à la clôture du dossier", () => {
    const juin = computeAmortissement({
      currency: "TND",
      decimals: 3,
      method: "lineaire",
      dureeAnnees: 2,
      coefficient: "1",
      valeurBrute: "2400.000",
      valeurResiduelle: "0.000",
      miseEnService: "2025-10-12",
      cloture: "06-30",
    });
    expect(juin.lignes.map((l) => [l.exercice, l.from, l.to, l.months, l.dotation])).toEqual([
      [2026, "2025-10-01", "2026-06-30", 9, "900.000"],
      [2027, "2026-07-01", "2027-06-30", 12, "1200.000"],
      [2028, "2027-07-01", "2027-09-30", 3, "300.000"],
    ]);
    expect(juin.totals).toEqual({ dotations: "2400.000", vnc_finale: "0.000" });
    expect(juin.lignes.map(nomDeLExercice)).toEqual(["2025/26", "2026/27", "2027/28"]);
    // Vendu en janvier 2027 : sept mois de l'exercice qui se clôt en 2027.
    expect(sortieDuPlan(juin, "2027-01-20", 3)).toMatchObject({
      exercice: 2027,
      mois: 7,
      dotation: "700.000",
      cumul: "1600.000",
    });
  });

  const bien = {
    currency: "TND",
    decimals: 3,
    method: "lineaire" as const,
    dureeAnnees: 4,
    coefficient: "1",
    valeurBrute: "1000.000",
    valeurResiduelle: "0.000",
    miseEnService: "2023-01-01",
  };
  const vu = (p: ReturnType<typeof computeAmortissement>) =>
    p.lignes.map((l) => [nomDeLExercice(l), l.from, l.to, l.months, l.dotation]);

  it("la clôture change : l'exercice de transition porte ses mois, et le plan repart", () => {
    const plan = computeAmortissement({
      ...bien,
      cloture: "06-30",
      cloturesDotees: ["2023-12-31"],
    });
    expect(vu(plan)).toEqual([
      ["2023", "2023-01-01", "2023-12-31", 12, "250.000"],
      ["2024", "2024-01-01", "2024-06-30", 6, "125.000"],
      ["2024/25", "2024-07-01", "2025-06-30", 12, "250.000"],
      ["2025/26", "2025-07-01", "2026-06-30", 12, "250.000"],
      ["2026/27", "2026-07-01", "2026-12-31", 6, "125.000"],
    ]);
    expect(plan.totals).toEqual({ dotations: "1000.000", vnc_finale: "0.000" });
    expect(sortieDuPlan(plan, "2026-03-31", 3)).toEqual({
      exercice: 2026,
      cloture: "2026-06-30",
      mois: 9,
      dotation: "187.500",
      cumul: "812.500",
      vncAmortie: "187.500",
    });
  });

  it("deux clôtures la même année : deux dotations, que l'année additionne", () => {
    const plan = computeAmortissement({
      ...bien,
      cloture: "12-31",
      cloturesDotees: ["2023-06-30"],
    });
    expect(vu(plan).slice(0, 3)).toEqual([
      ["2022/23", "2023-01-01", "2023-06-30", 6, "125.000"],
      ["2023", "2023-07-01", "2023-12-31", 6, "125.000"],
      ["2024", "2024-01-01", "2024-12-31", 12, "250.000"],
    ]);
    expect(situationDuPlan(plan, 2023)).toMatchObject({
      ligne: { dotation: "250.000" },
      vnc: "750.000",
    });
    expect(sortieDuPlan(plan, "2023-09-10", 3)).toMatchObject({ mois: 3, cumul: "187.500" });
  });

  it("clos le 15 juin : le mois va du 16 au 15, chaque exercice en compte douze", () => {
    const plan = computeAmortissement({ ...bien, cloture: "06-15" });
    expect(vu(plan)).toEqual([
      ["2022/23", "2022-12-16", "2023-06-15", 6, "125.000"],
      ["2023/24", "2023-06-16", "2024-06-15", 12, "250.000"],
      ["2024/25", "2024-06-16", "2025-06-15", 12, "250.000"],
      ["2025/26", "2025-06-16", "2026-06-15", 12, "250.000"],
      ["2026/27", "2026-06-16", "2026-12-15", 6, "125.000"],
    ]);
    // Le 15 ferme l'exercice ; le 16 ouvre le suivant.
    expect(sortieDuPlan(plan, "2024-06-15", 3)).toMatchObject({ exercice: 2024, mois: 12 });
    expect(sortieDuPlan(plan, "2024-06-16", 3)).toMatchObject({ exercice: 2025, mois: 1 });
    // Mis en service après la clôture du mois : rien ne revient à l'exercice déjà clos.
    const apres = computeAmortissement({ ...bien, miseEnService: "2023-06-20", cloture: "06-15" });
    expect(vu(apres)[0]).toEqual(["2023/24", "2023-06-16", "2024-06-15", 12, "250.000"]);
  });
});
