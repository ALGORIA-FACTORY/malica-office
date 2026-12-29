/**
 * La référence des invariants se vérifie sans base : c'est elle qui juge la facturation, elle ne
 * doit rien devoir à ce qu'elle juge. Calendrier (échéances de 28 à 31 jours, ancres 29/30/31 et
 * 29 février), valeur non utilisée, TVA, et le script des scénarios de la règle simple.
 *
 * Les chiffres des tableaux sont CALCULÉS À LA MAIN puis RECALCULÉS par un second calcul
 * indépendant (fractions exactes, arrondi demi supérieur, hors de ce dépôt) : ils ne sortent
 * jamais de la fonction qu'ils vérifient. La grille de ces tests est une FIXTURE nommée, pas la
 * grille de production.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ajouterJours,
  ajouterMois,
  echeanceDe,
  joursEntre,
  longueurDeLEcheance,
  longueurDuMois,
  prochaineAncre,
  simuler,
  tvaDe,
  valeurNonUtilisee,
  type Etape,
  type Regles,
} from "./reference.ts";

/** La grille du 19 octobre 2026, recopiée dans la spécification : une fixture, pas la production. */
const PRIX_DE_LA_GRILLE_DE_TEST: Record<string, number> = {
  basic: 9_000,
  solo: 19_000,
  team: 34_000,
  premium: 59_000,
};
const TAUX_DE_TEST = 190_000;
const TIMBRE_DE_TEST = 1_000;
const MOIS_OFFERTS_DE_TEST = 2;

const reglesDeTest = (surcharges: Partial<Regles> = {}): Regles => ({
  prix: (offre) => PRIX_DE_LA_GRILLE_DE_TEST[offre]!,
  siegesInclus: () => 2,
  prixSiege: () => 5_000,
  moisOfferts: MOIS_OFFERTS_DE_TEST,
  fiscalite: () => ({ taux: TAUX_DE_TEST, timbre: TIMBRE_DE_TEST }),
  delaiDeFermeture: 14,
  ...surcharges,
});

describe("le calendrier de référence", () => {
  it("ajoute des jours à travers les fins de mois et les années bissextiles", () => {
    assert.equal(ajouterJours("2028-02-28", 1), "2028-02-29");
    assert.equal(ajouterJours("2027-02-28", 1), "2027-03-01");
    assert.equal(ajouterJours("2026-12-31", 1), "2027-01-01");
    assert.equal(joursEntre("2027-02-01", "2027-03-01"), 28);
    assert.equal(joursEntre("2028-02-01", "2028-03-01"), 29);
  });

  it("ramène l'ancre au dernier jour d'un mois plus court, sans la perdre", () => {
    assert.equal(ajouterMois("2026-12-31", 2), "2027-02-28");
    assert.equal(ajouterMois("2026-12-31", 3), "2027-03-31");
    assert.equal(ajouterMois("2027-12-31", 2), "2028-02-29");
    assert.equal(ajouterMois("2028-02-29", 12), "2029-02-28");
    assert.equal(ajouterMois("2028-02-29", 48), "2032-02-29");
    assert.equal(ajouterMois("2026-12-30", 2), "2027-02-28");
    assert.equal(ajouterMois("2026-12-29", 2), "2027-02-28");
  });

  it("donne à l'échéance anniversaire 28, 29, 30 ou 31 jours", () => {
    assert.equal(longueurDeLEcheance("2027-02-01", "2027-02-10"), 28);
    assert.equal(longueurDeLEcheance("2028-02-01", "2028-02-10"), 29);
    assert.equal(longueurDeLEcheance("2027-04-01", "2027-04-10"), 30);
    assert.equal(longueurDeLEcheance("2027-01-01", "2027-01-10"), 31);
    // Ancre le 31 : janvier -> 28 février est une échéance de 28 jours, puis du 28 février au 31 mars.
    assert.equal(longueurDeLEcheance("2026-12-31", "2027-01-15"), 31);
    assert.equal(longueurDeLEcheance("2026-12-31", "2027-02-10"), 28);
    assert.equal(longueurDeLEcheance("2026-12-31", "2027-03-05"), 31);
  });

  it("place chaque jour dans une seule échéance, bornes comprises", () => {
    for (const ancre of ["2026-12-29", "2026-12-30", "2026-12-31", "2028-02-29"]) {
      let precedente = "";
      let precedenteFin = "";
      for (let n = 0; n < 800; n++) {
        const jour = ajouterJours(ancre, n);
        const e = echeanceDe(ancre, jour);
        assert.ok(e.debut <= jour && jour < e.fin, `${ancre} ${jour}`);
        if (precedente && e.debut !== precedente)
          assert.equal(precedenteFin, e.debut, `${ancre} ${jour}`);
        precedente = e.debut;
        precedenteFin = e.fin;
      }
    }
  });

  it("donne la longueur du mois civil", () => {
    assert.equal(longueurDuMois("2027-02-15"), 28);
    assert.equal(longueurDuMois("2028-02-15"), 29);
    assert.equal(longueurDuMois("2026-11-30"), 30);
    assert.equal(longueurDuMois("2026-12-01"), 31);
  });

  it("choisit l'ancre future dans la bonne année, bissextile ou non", () => {
    assert.equal(
      prochaineAncre({ mois: 2, jour: 29, bissextile: true }, "2026-11-28"),
      "2028-02-29",
    );
    assert.equal(
      prochaineAncre({ mois: 12, jour: 31, bissextile: false }, "2026-12-31"),
      "2026-12-31",
    );
    assert.equal(
      prochaineAncre({ mois: 12, jour: 31, bissextile: false }, "2027-01-01"),
      "2027-12-31",
    );
    assert.equal(
      prochaineAncre({ mois: 12, jour: 31, bissextile: true }, "2026-11-28"),
      "2028-12-31",
    );
    assert.equal(
      prochaineAncre({ mois: 2, jour: 1, bissextile: true }, "2028-02-01"),
      "2028-02-01",
    );
  });
});

/** Le second calcul : quotient et reste, sans la formule du premier. */
function parLeReste(prix: number, restants: number, cycle: number): number {
  const produit = prix * restants;
  const quotient = Math.floor(produit / cycle);
  const reste = produit - quotient * cycle;
  return 2 * reste >= cycle ? quotient + 1 : quotient;
}

describe("la valeur non utilisée", () => {
  // [prix du cycle P, jours restants r, jours du cycle n, valeur non utilisée attendue].
  // Les cinq premières lignes sont celles de la spécification (§6) ; chaque ligne a été
  // recalculée à part en fractions exactes.
  const TABLEAU: Array<[number, number, number, number]> = [
    [9_000, 21, 31, 6_097],
    [9_000, 31, 31, 9_000],
    [9_000, 1, 31, 290],
    [9_000, 26, 31, 7_548],
    [19_000, 17, 31, 10_419],
    [15_000, 21, 31, 10_161],
    [340_000, 204, 365, 190_027],
    [340_000, 173, 365, 161_151],
    [9_000, 18, 28, 5_786],
    [9_000, 19, 29, 5_897],
    [19_000, 20, 31, 12_258],
    [20_000, 27, 31, 17_419],
    [9_000, 13, 31, 3_774],
    // Les demis montent : 0,5 donne 1 ; 1,5 donne 2 ; 0,25 donne 0.
    [1, 1, 2, 1],
    [3, 1, 2, 2],
    [1, 1, 4, 0],
    // Aucun prix, aucun jour : rien.
    [0, 17, 31, 0],
  ];

  for (const [p, r, n, attendu] of TABLEAU) {
    it(`P=${p}, r=${r}, n=${n} : ${attendu}`, () => {
      assert.equal(valeurNonUtilisee(p, r, n), attendu);
      assert.equal(parLeReste(p, r, n), attendu);
    });
  }

  it("donne le prix entier le jour même (r = n) et rien après la fin (r = 0)", () => {
    for (const p of [1, 9_000, 19_000, 34_000, 59_000, 340_000])
      for (const n of [28, 29, 30, 31, 365, 366]) {
        assert.equal(valeurNonUtilisee(p, n, n), p);
        assert.equal(valeurNonUtilisee(p, 0, n), 0);
      }
  });

  it("s'accorde avec le calcul par le reste sur tous les cycles, tous les restants", () => {
    const prix = [0, 1, 2, 3, 7, 999, 1_000, 8_999, 9_000, 19_000, 33_999, 34_000, 59_000, 340_001];
    let compares = 0;
    for (const p of prix)
      for (const n of [28, 29, 30, 31, 365, 366])
        for (let r = 0; r <= n; r++) {
          assert.equal(valeurNonUtilisee(p, r, n), parLeReste(p, r, n), `P=${p} r=${r} n=${n}`);
          compares += 1;
        }
    assert.ok(compares > 3_000);
  });

  it("ne dépasse jamais le prix du cycle et ne décroît jamais avec les jours restants", () => {
    for (const n of [28, 31, 365]) {
      let precedent = -1;
      for (let r = 0; r <= n; r++) {
        const v = valeurNonUtilisee(34_000, r, n);
        assert.ok(v >= precedent && v <= 34_000, `r=${r} n=${n}`);
        precedent = v;
      }
    }
  });
});

describe("la TVA de référence", () => {
  it("arrondit au millime demi supérieur, une fois, sur la somme HT", () => {
    assert.equal(tvaDe(27_903, TAUX_DE_TEST), 5_302);
    assert.equal(tvaDe(25_000, TAUX_DE_TEST), 4_750);
    assert.equal(tvaDe(33_710, TAUX_DE_TEST), 6_405);
    assert.equal(tvaDe(30_226, 210_000), 6_347);
    // 5 × 0,1 = 0,5 : monte ; 4 × 0,1 = 0,4 : descend.
    assert.equal(tvaDe(5, 100_000), 1);
    assert.equal(tvaDe(4, 100_000), 0);
    assert.equal(tvaDe(0, TAUX_DE_TEST), 0);
  });
});

const passage = (jour: string, payer = true): Etape => ({ jour, quoi: "passage", payer });
const monter = (jour: string, offre: string): Etape => ({ jour, quoi: "monter", offre });

describe("le script de la règle simple, avec les chiffres de la spécification", () => {
  it("cas 1 : Basic vers Team le 11/12, la période repart", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-11", "team")],
      },
      reglesDeTest(),
    );
    assert.equal(a.periodes.length, 2);
    const [p0, p1] = a.periodes;
    assert.deepEqual(
      [p0!.du, p0!.au, p0!.ancre, p0!.ht, p0!.tva, p0!.ttc],
      ["2026-12-01", "2027-01-01", "2026-12-01", 9_000, 1_710, 11_710],
    );
    assert.deepEqual(
      [
        p1!.du,
        p1!.au,
        p1!.ancre,
        p1!.prixCycle,
        p1!.deduction,
        p1!.ht,
        p1!.tva,
        p1!.timbre,
        p1!.ttc,
      ],
      ["2026-12-11", "2027-01-11", "2026-12-11", 34_000, 6_097, 27_903, 5_302, 1_000, 34_205],
    );
    assert.deepEqual([p1!.joursRestants, p1!.joursDuCycle, p1!.remplace], [21, 31, 0]);
    // La période remplacée s'arrête le jour de la montée : un seul service chaque jour.
    assert.deepEqual(a.finsEffectives, ["2026-12-11", "2027-01-11"]);
  });

  it("cas 2 : la montée le jour même du renouvellement payé déduit le prix entier", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-01", "team")],
      },
      reglesDeTest(),
    );
    const p = a.periodes[1]!;
    assert.deepEqual([p.deduction, p.ht, p.tva, p.ttc], [9_000, 25_000, 4_750, 30_750]);
    assert.equal(a.finsEffectives[0], "2026-12-01");
  });

  it("cas 2b : la montée quand le renouvellement n'est pas payé ne déduit rien", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01", false), monter("2026-12-01", "team")],
      },
      reglesDeTest(),
    );
    assert.equal(a.periodes.length, 1);
    const p = a.periodes[0]!;
    assert.deepEqual([p.deduction, p.ht, p.tva, p.ttc, p.remplace], [0, 34_000, 6_460, 41_460, -1]);
  });

  it("cas 3 : la montée au dernier jour (31/12) paie presque un cycle complet", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-31", "team")],
      },
      reglesDeTest(),
    );
    const p = a.periodes[1]!;
    assert.deepEqual(
      [p.joursRestants, p.deduction, p.ht, p.tva, p.ttc],
      [1, 290, 33_710, 6_405, 41_115],
    );
    assert.deepEqual([p.du, p.au], ["2026-12-31", "2027-01-31"]);
  });

  it("cas 4 : deux montées le même jour égalent le saut direct, au millime", () => {
    const deux = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-11", "solo"), monter("2026-12-11", "team")],
      },
      reglesDeTest(),
    );
    const direct = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-11", "team")],
      },
      reglesDeTest(),
    );
    const [, m1, m2] = deux.periodes;
    assert.deepEqual([m1!.deduction, m1!.ht, m1!.tva, m1!.ttc], [6_097, 12_903, 2_452, 16_355]);
    assert.deepEqual([m2!.deduction, m2!.ht, m2!.tva, m2!.ttc], [19_000, 15_000, 2_850, 18_850]);
    assert.equal(m1!.ht + m2!.ht, 27_903);
    assert.equal(m1!.ht + m2!.ht, direct.periodes[1]!.ht);
    // Le jour de la première montée n'a plus de période effective : fin effective = début.
    assert.equal(deux.finsEffectives[1], "2026-12-11");
  });

  it("cas 5 : deux montées à des jours différents, la déduction porte sur le prix brut", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), monter("2026-12-06", "solo"), monter("2026-12-20", "team")],
      },
      reglesDeTest(),
    );
    const [, m1, m2] = a.periodes;
    assert.deepEqual([m1!.deduction, m1!.ht], [7_548, 11_452]);
    assert.deepEqual(
      [m2!.joursRestants, m2!.joursDuCycle, m2!.deduction, m2!.ht],
      [17, 31, 10_419, 23_581],
    );
    // Pas d'égalité avec un saut direct : chaque période est payée en entier, la déduction de la
    // seconde porte sur le prix BRUT de Solo (19 000), pas sur les 11 452 réellement décaissés.
    assert.equal(m2!.deduction, valeurNonUtilisee(19_000, 17, 31));
    assert.notEqual(m2!.deduction, valeurNonUtilisee(m1!.ht, 17, 31));
  });

  it("cas 9 : la montée porte sur la part du titulaire quand la comptabilité paie déjà", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          { jour: "2026-12-01", quoi: "cabinet_en_place", offre: "solo" },
          passage("2026-12-01"),
          monter("2026-12-11", "premium"),
        ],
      },
      reglesDeTest(),
    );
    const [p0, p1] = a.periodes;
    assert.equal(p0!.prixCycle, 15_000);
    assert.deepEqual(
      [p1!.prixCycle, p1!.deduction, p1!.ht, p1!.tva, p1!.ttc],
      [40_000, 10_161, 29_839, 5_669, 36_508],
    );
  });

  it("cas 10 et 11 : la comptabilité acceptée en cours de période n'agit qu'à la frontière", () => {
    const sans = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-11", quoi: "cabinet_arrive", offre: "solo" },
          passage("2027-01-01"),
          passage("2027-02-01"),
        ],
      },
      reglesDeTest(),
    );
    // Solo s'ouvre à la prise d'effet : la comptabilité le paie en entier, le titulaire ne doit plus rien.
    assert.equal(sans.periodes.length, 1);
    assert.deepEqual(sans.effetsDeLaComptabilite, ["2027-01-01"]);
    assert.deepEqual(sans.releves, [{ du: "2027-01-01", au: "2027-02-01", ht: 19_000 }]);

    const monte = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "cabinet_arrive", offre: "solo" },
          monter("2026-12-15", "team"),
          passage("2027-01-01"),
          passage("2027-01-15"),
          passage("2027-02-01"),
        ],
      },
      reglesDeTest(),
    );
    // La période repart le 15/12 : l'effet glisse à sa fin, le 15/01 ; jamais de jour libre ni double.
    assert.deepEqual(monte.effetsDeLaComptabilite, ["2027-01-15"]);
    assert.equal(monte.periodes[2]!.du, "2027-01-15");
    assert.equal(monte.periodes[2]!.prixCycle, 34_000 - 19_000);
    // Relevé de janvier : la comptabilité du 15 au 31 (17 jours sur 31) à 19 000.
    assert.deepEqual(monte.releves, [{ du: "2027-01-15", au: "2027-02-01", ht: 10_419 }]);
  });

  it("cas 12 : payé en retard dans le délai, la période garde son ancre", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), passage("2027-01-10")],
      },
      reglesDeTest(),
    );
    assert.deepEqual(
      [a.periodes[1]!.du, a.periodes[1]!.au, a.periodes[1]!.ancre, a.periodes[1]!.cause],
      ["2027-01-01", "2027-02-01", "2026-12-01", "renouvellement"],
    );
  });

  it("cas 13 : payé après la fermeture, c'est une réactivation d'ancre neuve", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [passage("2026-12-01"), passage("2027-01-20")],
      },
      reglesDeTest(),
    );
    assert.deepEqual(
      [a.periodes[1]!.du, a.periodes[1]!.au, a.periodes[1]!.ancre, a.periodes[1]!.cause],
      ["2027-01-20", "2027-02-20", "2027-01-20", "reactivation"],
    );
  });

  it("cas 12b et 13b : la frontière du délai est le quatorzième jour inclus, pas le quinzième", () => {
    const payeLe = (jour: string) =>
      simuler(
        { ancre: "2026-12-01", offre: "basic", etapes: [passage("2026-12-01"), passage(jour)] },
        reglesDeTest(),
      ).periodes[1]!;
    // L'échéance est le 01/01 ; le délai de fermeture est de 14 jours.
    assert.deepEqual(
      [payeLe("2027-01-15").cause, payeLe("2027-01-15").du],
      ["renouvellement", "2027-01-01"],
    );
    assert.deepEqual(
      [payeLe("2027-01-16").cause, payeLe("2027-01-16").du],
      ["reactivation", "2027-01-16"],
    );
  });

  it("le relevé de la comptabilité s'arrondit au millime demi supérieur, une fois par ligne", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "cabinet_arrive", offre: "solo" },
          monter("2026-12-20", "team"),
          passage("2027-01-20"),
          passage("2027-02-01"),
        ],
      },
      reglesDeTest(),
    );
    // 12 jours de janvier (du 20 au 31) sur 31, à 19 000 : 7 354,84 au demi supérieur, 7 355.
    // Second calcul : /tmp/q/calc.py, fractions exactes (19000 · 12 / 31).
    assert.deepEqual(a.releves[0], { du: "2027-01-20", au: "2027-02-01", ht: 7_355 });
  });

  it("cas 14 : une période à cheval sur le 1er janvier garde le taux de son premier jour", () => {
    const loi = reglesDeTest({
      fiscalite: (jour) => ({ taux: jour >= "2027-01-01" ? 210_000 : 190_000, timbre: 1_000 }),
    });
    const a = simuler(
      {
        ancre: "2026-12-18",
        offre: "basic",
        etapes: [passage("2026-12-18"), passage("2027-01-18")],
      },
      loi,
    );
    assert.deepEqual(
      [a.periodes[0]!.taux, a.periodes[0]!.tva, a.periodes[0]!.ttc],
      [190_000, 1_710, 11_710],
    );
    assert.deepEqual(
      [a.periodes[1]!.taux, a.periodes[1]!.tva, a.periodes[1]!.ttc],
      [210_000, 1_890, 11_890],
    );
  });

  it("cas 14b : la montée du 5/01 prend le taux du 5/01 sur le HT net", () => {
    const loi = reglesDeTest({
      fiscalite: (jour) => ({ taux: jour >= "2027-01-01" ? 210_000 : 190_000, timbre: 1_000 }),
    });
    const a = simuler(
      {
        ancre: "2026-12-18",
        offre: "basic",
        etapes: [passage("2026-12-18"), monter("2027-01-05", "team")],
      },
      loi,
    );
    const p = a.periodes[1]!;
    assert.deepEqual(
      [p.deduction, p.ht, p.taux, p.tva, p.ttc],
      [3_774, 30_226, 210_000, 6_347, 37_573],
    );
  });

  it("cas 15 : l'annuel est payé en une fois, la montée relance 12 mois", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [{ jour: "2026-12-01", quoi: "annuel" }, monter("2027-06-11", "premium")],
      },
      reglesDeTest(),
    );
    const [an, mo] = a.periodes;
    assert.deepEqual(
      [an!.du, an!.au, an!.prixCycle, an!.ht, an!.tva, an!.ttc, an!.annuelle],
      ["2026-12-01", "2027-12-01", 340_000, 340_000, 64_600, 405_600, true],
    );
    assert.deepEqual(
      [
        mo!.du,
        mo!.au,
        mo!.joursRestants,
        mo!.joursDuCycle,
        mo!.deduction,
        mo!.ht,
        mo!.tva,
        mo!.ttc,
      ],
      ["2027-06-11", "2028-06-11", 173, 365, 161_151, 428_849, 81_481, 511_330],
    );
  });

  it("décision D5 : l'annuel souscrit en cours de période est une montée, avec déduction exacte", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [passage("2026-12-01"), { jour: "2026-12-11", quoi: "annuel" }],
      },
      reglesDeTest(),
    );
    const [mensuelle, an] = a.periodes;
    assert.equal(mensuelle!.du, "2026-12-01");
    // Team 34 000, 21 jours restants sur 31 : floor((2·34 000·21 + 31) / 62) = 23 032 (recalculé à
    // part en fractions exactes) ; l'année repart le jour du geste pour 12 mois, dont 2 offerts.
    assert.deepEqual(
      [an!.du, an!.au, an!.annuelle, an!.joursRestants, an!.joursDuCycle, an!.remplace],
      ["2026-12-11", "2027-12-11", true, 21, 31, 0],
    );
    assert.deepEqual(
      [an!.prixCycle, an!.deduction, an!.ht, an!.tva, an!.ttc],
      [340_000, 23_032, 316_968, 60_224, 378_192],
    );
  });

  it("cas 19 : l'ancre du 31 janvier, 28 puis 29 jours", () => {
    for (const [ancre, montee, restants, cycle, deduction, ttc] of [
      ["2027-01-31", "2027-02-10", 18, 28, 5_786, 34_575],
      ["2028-01-31", "2028-02-10", 19, 29, 5_897, 34_443],
    ] as const) {
      const a = simuler(
        { ancre, offre: "basic", etapes: [passage(ancre), monter(montee, "team")] },
        reglesDeTest(),
      );
      const p = a.periodes[1]!;
      assert.deepEqual(
        [p.joursRestants, p.joursDuCycle, p.deduction, p.ttc, p.du],
        [restants, cycle, deduction, ttc, montee],
      );
    }
  });

  it("cas 6 et 7 : la descente suit la fin de la nouvelle période, et la montée l'annule", () => {
    const apresMontee = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          monter("2026-12-11", "team"),
          { jour: "2026-12-15", quoi: "descendre", offre: "basic" },
        ],
      },
      reglesDeTest(),
    );
    assert.deepEqual(apresMontee.descentes, [
      { offre: "basic", demandeeLe: "2026-12-15", effet: "2027-01-11", statut: "programmee" },
    ]);
    assert.equal(apresMontee.periodes.length, 2);

    const annulee = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "descendre", offre: "basic" },
          monter("2026-12-15", "premium"),
          passage("2027-01-15"),
        ],
      },
      reglesDeTest(),
    );
    assert.deepEqual(
      annulee.descentes.map((d) => d.statut),
      ["annulee"],
    );
    assert.equal(annulee.periodes[annulee.periodes.length - 1]!.offre, "premium");
    assert.equal(annulee.periodes[annulee.periodes.length - 1]!.du, "2027-01-15");

    const effective = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "descendre", offre: "basic" },
          passage("2027-01-01"),
        ],
      },
      reglesDeTest(),
    );
    assert.deepEqual(
      [effective.periodes[1]!.offre, effective.periodes[1]!.ht, effective.periodes[1]!.deduction],
      ["basic", 9_000, 0],
    );
    assert.deepEqual(
      effective.descentes.map((d) => d.statut),
      ["appliquee"],
    );
  });

  it("cas 8 : une montée est refusée tant qu'une résiliation est programmée", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "resilier" },
          monter("2026-12-10", "team"),
          passage("2027-01-01"),
          passage("2027-01-05"),
        ],
      },
      reglesDeTest(),
    );
    assert.deepEqual(a.refus, [{ indexEtape: 2, motif: "resiliation_programmee" }]);
    assert.deepEqual(a.resiliations, [{ demandeeLe: "2026-12-05", effet: "2027-01-01" }]);
    // Aucune période après la fin payée, aucun avoir : la licence s'arrête.
    assert.equal(a.periodes.length, 1);
  });

  it("une résiliation annulée n'empêche plus ni la montée ni le renouvellement", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "resilier" },
          { jour: "2026-12-06", quoi: "annuler_la_resiliation" },
          monter("2026-12-10", "solo"),
          passage("2027-01-10"),
        ],
      },
      reglesDeTest(),
    );
    assert.deepEqual(a.refus, []);
    assert.equal(a.periodes.length, 3);
  });

  it("une place payante relance la période, une place incluse ne change rien", () => {
    const etapes: Etape[] = [
      passage("2026-12-01"),
      { jour: "2026-12-05", quoi: "place" },
      { jour: "2026-12-05", quoi: "place" },
      { jour: "2026-12-12", quoi: "place" },
    ];
    const a = simuler({ ancre: "2026-12-01", offre: "team", etapes }, reglesDeTest());
    // Deux places incluses (le titulaire n occupe aucune place) : la troisième est la première payante.
    assert.equal(a.periodes.length, 2);
    assert.deepEqual([a.periodes[1]!.du, a.periodes[1]!.prixCycle], ["2026-12-12", 34_000 + 5_000]);
  });

  it("une place qui part ne rend rien et le renouvellement se chiffre à l'état du jour", () => {
    const etapes: Etape[] = [
      passage("2026-12-01"),
      { jour: "2026-12-05", quoi: "place" },
      { jour: "2026-12-05", quoi: "place" },
      { jour: "2026-12-12", quoi: "place" },
      { jour: "2026-12-15", quoi: "place_retiree" },
      passage("2027-01-12"),
    ];
    const a = simuler({ ancre: "2026-12-01", offre: "team", etapes }, reglesDeTest());
    // Aucune facture de plus à cause du départ : deux périodes (naissance, place payante), puis
    // le renouvellement du 12 janvier, chiffré sans la place partie : 34 000 sans supplément.
    assert.equal(a.periodes.length, 3);
    assert.equal(a.periodes[2]!.du, "2027-01-12");
    assert.equal(a.periodes[2]!.prixCycle, 34_000);
  });

  it("le timbre est celui de la loi, sans arrondi, et il entre tel quel dans le TTC", () => {
    const regles = reglesDeTest({ fiscalite: () => ({ taux: TAUX_DE_TEST, timbre: 1_500 }) });
    const a = simuler(
      { ancre: "2026-12-01", offre: "basic", etapes: [passage("2026-12-01")] },
      regles,
    );
    const p = a.periodes[0]!;
    // 9 000 HT, TVA 19 % = 1 710, timbre 1 500 : TTC 12 210 (calculé à la main).
    assert.deepEqual([p.timbre, p.tva, p.ttc], [1_500, 1_710, 12_210]);
  });

  it("le prix de la période est celui du jour où elle commence", () => {
    const cher = reglesDeTest({
      prix: (offre, jour) =>
        offre === "solo" && jour >= "2027-01-01" ? 20_000 : PRIX_DE_LA_GRILLE_DE_TEST[offre]!,
    });
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "solo",
        etapes: [passage("2026-12-01"), monter("2026-12-12", "team"), passage("2027-01-12")],
      },
      cher,
    );
    // Payé avant la date d'effet : l'ancien prix jusqu'à la fin de la période payée.
    assert.equal(a.periodes[0]!.prixCycle, 19_000);
    assert.equal(a.periodes[1]!.deduction, 12_258);
    const renouvellement = simuler(
      {
        ancre: "2026-12-01",
        offre: "solo",
        etapes: [passage("2026-12-01"), passage("2027-01-01")],
      },
      cher,
    );
    assert.deepEqual(
      [renouvellement.periodes[1]!.prixCycle, renouvellement.periodes[1]!.ttc],
      [20_000, 24_800],
    );
    // Une montée après la date d'effet déduit le prix BRUT de la période (20 000), pas un recalcul.
    const apres = simuler(
      {
        ancre: "2026-12-01",
        offre: "solo",
        etapes: [passage("2026-12-01"), passage("2027-01-01"), monter("2027-01-05", "team")],
      },
      cher,
    );
    assert.deepEqual(
      [apres.periodes[2]!.deduction, apres.periodes[2]!.ht, apres.periodes[2]!.ttc],
      [17_419, 16_581, 20_731],
    );
  });
});

/** Les limites de l'offre pour les règles proposées au CEO : fixture, pas la grille de production. */
const SIEGES_DE_TEST: Record<string, number> = { basic: 0, solo: 0, team: 2, premium: 2 };
const reglesAvecLimites = (surcharges: Partial<Regles> = {}): Regles =>
  reglesDeTest({ siegesInclus: (o) => SIEGES_DE_TEST[o]!, ...surcharges });
const societes = (jour: string): Etape => ({ jour, quoi: "societe" });
const place = (jour: string): Etape => ({ jour, quoi: "place" });

describe("les règles par défaut proposées au CEO, chacune une décision nommée", () => {
  it("C21 : une descente est refusée à la demande si l'usage dépasse l'offre visée", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          passage("2026-12-01"),
          place("2026-12-02"),
          { jour: "2026-12-05", quoi: "descendre", offre: "basic" },
        ],
      },
      reglesAvecLimites(),
    );
    // Basic n'inclut aucune place et une place est occupée : refus nommé, aucune descente.
    assert.deepEqual(a.refus, [{ indexEtape: 2, motif: "descente_hors_limites" }]);
    assert.deepEqual(a.descentes, []);
    // Une descente dans les limites est, elle, acceptée.
    const ok = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [passage("2026-12-01"), { jour: "2026-12-05", quoi: "descendre", offre: "solo" }],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(ok.refus, []);
    assert.deepEqual(
      ok.descentes.map((d) => d.statut),
      ["programmee"],
    );
  });

  it("C21 : une descente acceptée puis dépassée à la frontière est refusée, l'offre reste", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "descendre", offre: "basic" },
          place("2026-12-20"),
          passage("2027-01-01"),
        ],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      a.descentes.map((d) => d.statut),
      ["refusee"],
    );
    assert.deepEqual([a.periodes[1]!.offre, a.periodes[1]!.prixCycle], ["team", 34_000]);
  });

  it("C22 et T21 : sans période payée en cours, la descente vaut tout de suite, sans facture", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [{ jour: "2026-12-05", quoi: "descendre", offre: "basic" }, passage("2026-12-06")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(a.descentes, [
      { offre: "basic", demandeeLe: "2026-12-05", effet: "2026-12-05", statut: "appliquee" },
    ]);
    // Une seule période, au prix de la nouvelle offre : la descente n'a créé aucune facture.
    assert.equal(a.periodes.length, 1);
    assert.deepEqual([a.periodes[0]!.offre, a.periodes[0]!.ht], ["basic", 9_000]);
  });

  it("C24 et D3 : la société en plus relance la période comme une montée (chiffres à la main)", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "premium",
        etapes: [
          passage("2026-12-01"),
          societes("2026-12-10"), // la deuxième société est incluse : rien ne change
          societes("2026-12-10"), // la troisième est la première payante
        ],
      },
      reglesAvecLimites({
        organisationsIncluses: () => 2,
        prixOrganisation: () => 29_000,
      }),
    );
    assert.equal(a.periodes.length, 2);
    const p = a.periodes[1]!;
    // 59 000 + 29 000 = 88 000 ; valeur non utilisée 59 000 × 22 / 31 = 41 871 ; HT 46 129 ;
    // TVA 19 % = 8 765 (46 129 × 0,19 = 8 764,51) ; timbre 1 000.
    assert.deepEqual(
      [p.cause, p.du, p.au, p.prixCycle, p.deduction, p.ht, p.tva, p.ttc],
      ["montee", "2026-12-10", "2027-01-10", 88_000, 41_871, 46_129, 8_765, 55_894],
    );
    assert.deepEqual([p.joursRestants, p.joursDuCycle], [22, 31]);
  });

  it("C24 : une société en plus est refusée de relance pendant une résiliation programmée", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "premium",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "resilier" },
          societes("2026-12-10"),
          societes("2026-12-10"),
        ],
      },
      reglesAvecLimites({ organisationsIncluses: () => 2, prixOrganisation: () => 29_000 }),
    );
    assert.equal(a.periodes.length, 1);
  });

  describe("SOC-05 : une société archivée libère sa place (chiffres à la main)", () => {
    const REGLES = () =>
      reglesAvecLimites({ organisationsIncluses: () => 2, prixOrganisation: () => 29_000 });
    const archivee = (jour: string): Etape => ({ jour, quoi: "societe_archivee" });
    const retablie = (jour: string): Etape => ({ jour, quoi: "societe_retablie" });
    const base = [passage("2026-12-01"), societes("2026-12-10"), societes("2026-12-10")];

    it("elle sort du prix à la période suivante ; la période facturée ne change pas", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [...base, archivee("2026-12-10"), passage("2027-01-10")],
        },
        REGLES(),
      );
      // Trois périodes : la première, la montée de la troisième société, le renouvellement.
      assert.equal(a.periodes.length, 3);
      const montee = a.periodes[1]!;
      assert.deepEqual([montee.cause, montee.prixCycle, montee.ht], ["montee", 88_000, 46_129]);
      // L'archivage n'a rien écrit : ni période, ni déduction, ni avoir.
      assert.equal(a.periodes.filter((p) => p.cause === "montee").length, 1);
      // Le renouvellement ne compte que deux sociétés, toutes deux incluses : 59 000 ; TVA 11 210.
      const renouvellement = a.periodes[2]!;
      assert.deepEqual(
        [renouvellement.cause, renouvellement.du, renouvellement.prixCycle, renouvellement.ht],
        ["renouvellement", "2027-01-10", 59_000, 59_000],
      );
      assert.deepEqual([renouvellement.tva, renouvellement.ttc], [11_210, 71_210]);
    });

    it("sans archivage, le même renouvellement porte la société payante (le témoin)", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [...base, passage("2027-01-10")],
        },
        REGLES(),
      );
      assert.deepEqual([a.periodes[2]!.prixCycle, a.periodes[2]!.ht], [88_000, 88_000]);
      assert.deepEqual([a.periodes[2]!.tva, a.periodes[2]!.ttc], [16_720, 105_720]);
    });

    it("rétablie dans la période, elle ne relance rien : la période facturée la compte déjà", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [...base, archivee("2026-12-10"), retablie("2026-12-10"), passage("2027-01-10")],
        },
        REGLES(),
      );
      assert.equal(a.periodes.length, 3);
      assert.deepEqual(
        [a.periodes[2]!.cause, a.periodes[2]!.prixCycle],
        ["renouvellement", 88_000],
      );
    });

    it("la place libérée est reprise par une société qui arrive, sans montée ni avoir", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [...base, archivee("2026-12-10"), societes("2026-12-10"), passage("2027-01-10")],
        },
        REGLES(),
      );
      assert.equal(a.periodes.length, 3);
      assert.equal(a.periodes[2]!.prixCycle, 88_000);
    });

    it("archivée puis rétablie dans une période qui ne la comptait pas : c'est une montée (D3)", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [...base, archivee("2026-12-10"), passage("2027-01-10"), retablie("2027-01-15")],
        },
        REGLES(),
      );
      // Le renouvellement du 10 janvier ne la compte pas ; le 15, elle revient comme une société en plus.
      assert.deepEqual(
        a.periodes.map((p) => [p.cause, p.prixCycle]),
        [
          ["naissance", 59_000],
          ["montee", 88_000],
          ["renouvellement", 59_000],
          ["montee", 88_000],
        ],
      );
    });

    it("cas 1 : la place libérée est reprise, puis la société revient : une montée, pas la période suivante (D3)", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [
            ...base,
            archivee("2026-12-10"),
            societes("2026-12-10"),
            retablie("2026-12-10"),
            passage("2027-01-10"),
          ],
        },
        REGLES(),
      );
      // Deux sociétés payantes (4 sur 2 incluses) : 59 000 + 2 × 29 000, le même jour, dans la période.
      assert.deepEqual(
        a.periodes.map((p) => [p.cause, p.du, p.prixCycle]),
        [
          ["naissance", "2026-12-01", 59_000],
          ["montee", "2026-12-10", 88_000],
          ["montee", "2026-12-10", 117_000],
          ["renouvellement", "2027-01-10", 117_000],
        ],
      );
    });

    it("cas 2 : rétablie après un renouvellement qui l'excluait, société payante : une montée le jour du retour (D3)", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [
            ...base,
            archivee("2026-12-10"),
            passage("2027-01-10"),
            retablie("2027-01-11"),
            passage("2027-01-11"),
            passage("2027-02-11"),
          ],
        },
        REGLES(),
      );
      // La montée du 10 décembre a relancé la période : la frontière est le 10 janvier.
      assert.deepEqual(
        a.periodes.map((p) => [p.cause, p.du, p.prixCycle]),
        [
          ["naissance", "2026-12-01", 59_000],
          ["montee", "2026-12-10", 88_000],
          ["renouvellement", "2027-01-10", 59_000],
          ["montee", "2027-01-11", 88_000],
          ["renouvellement", "2027-02-11", 88_000],
        ],
      );
    });

    it("cas 2 : rétablie après un renouvellement, société incluse : aucune montée, le renouvellement suivant la compte", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [
            passage("2026-12-01"),
            societes("2026-12-10"),
            archivee("2026-12-10"),
            passage("2027-01-01"),
            retablie("2027-01-02"),
            passage("2027-01-02"),
            passage("2027-02-01"),
          ],
        },
        REGLES(),
      );
      // Deux sociétés, toutes deux incluses : le prix ne bouge jamais.
      assert.deepEqual(
        a.periodes.map((p) => [p.cause, p.du, p.prixCycle]),
        [
          ["naissance", "2026-12-01", 59_000],
          ["renouvellement", "2027-01-01", 59_000],
          ["renouvellement", "2027-02-01", 59_000],
        ],
      );
    });

    it("cas 3 : rétablie aussitôt, dans l'inclus, rien entre-temps : aucune période de plus", () => {
      const a = simuler(
        {
          ancre: "2026-12-01",
          offre: "premium",
          etapes: [
            passage("2026-12-01"),
            societes("2026-12-10"),
            archivee("2026-12-10"),
            retablie("2026-12-10"),
            passage("2027-01-01"),
          ],
        },
        REGLES(),
      );
      assert.deepEqual(
        a.periodes.map((p) => [p.cause, p.prixCycle]),
        [
          ["naissance", 59_000],
          ["renouvellement", 59_000],
        ],
      );
    });

    it("refuse un script incohérent : rien à archiver, rien à rétablir", () => {
      assert.throws(
        () =>
          simuler(
            { ancre: "2026-12-01", offre: "premium", etapes: [archivee("2026-12-10")] },
            REGLES(),
          ),
        /aucune société en plus à archiver/,
      );
      assert.throws(
        () =>
          simuler(
            { ancre: "2026-12-01", offre: "premium", etapes: [retablie("2026-12-10")] },
            REGLES(),
          ),
        /aucune société archivée à rétablir/,
      );
    });
  });

  it("C33 : la reprise ouvre une période neuve le jour même, sans rien déduire de l'ancien titulaire", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "team",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-10", quoi: "transmettre" },
          passage("2027-01-10"),
        ],
      },
      reglesAvecLimites(),
    );
    assert.equal(a.periodes.length, 3);
    const reprise = a.periodes[1]!;
    assert.deepEqual(
      [reprise.cause, reprise.du, reprise.au, reprise.deduction, reprise.ht],
      ["reprise_titulaire", "2026-12-10", "2027-01-10", 0, 34_000],
    );
    // L'ancienne période s'arrête le jour de la reprise : un seul service chaque jour.
    assert.deepEqual(a.finsEffectives, ["2026-12-10", "2027-01-10", "2027-02-10"]);
    assert.equal(a.periodes[2]!.du, "2027-01-10");
  });

  it("C36 : un périmètre PME coupé refuse la montée, nommément, et fige le renouvellement", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "perimetre_coupe", perimetre: "pme" },
          monter("2026-12-10", "team"),
          passage("2027-01-01"),
          passage("2027-02-01"),
        ],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(a.refus, [{ indexEtape: 2, motif: "perimetre_coupe" }]);
    assert.equal(a.periodes.length, 1);
  });

  it("T17bis : un périmètre cabinet coupé n'établit plus aucun relevé après la coupure", () => {
    const base: Etape[] = [
      { jour: "2026-12-01", quoi: "cabinet_en_place", offre: "solo" },
      passage("2026-12-01"),
    ];
    const sansCoupure = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...base, passage("2027-01-01"), passage("2027-02-01"), passage("2027-03-01")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      sansCoupure.releves.map((l) => l.du),
      ["2026-12-01", "2027-01-01", "2027-02-01"],
    );
    const coupe = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          ...base,
          { jour: "2027-01-15", quoi: "perimetre_coupe", perimetre: "cabinets" },
          passage("2027-01-01"),
          passage("2027-02-01"),
          passage("2027-03-01"),
        ],
      },
      reglesAvecLimites(),
    );
    // Le relevé de décembre est clos avant la coupure du 15 janvier ; ceux de janvier et après, non.
    // Solo plafonné à Basic : la comptabilité paie les 9 000 du mois entier.
    assert.deepEqual(coupe.releves, [{ du: "2026-12-01", au: "2027-01-01", ht: 9_000 }]);
  });

  it("C51 et T15 : un relevé impayé ou manqué s'établit à la première occasion, mois par mois", () => {
    const ouverture: Etape[] = [
      { jour: "2026-12-01", quoi: "cabinet_en_place", offre: "solo" },
      passage("2026-12-01"),
    ];
    const impaye = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...ouverture, passage("2027-01-01", false)],
      },
      reglesAvecLimites(),
    );
    // Le passage du 1er janvier n'a rien payé : aucun relevé n'est établi, rien n'est facturé.
    assert.deepEqual(impaye.releves, []);
    const paye = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          ...ouverture,
          passage("2027-01-01", false),
          passage("2027-01-10"),
          passage("2027-02-01"),
        ],
      },
      reglesAvecLimites(),
    );
    // Payé le 10 janvier (dans le délai) puis le 1er février : décembre puis janvier sont établis,
    // un par mois, aux mêmes montants.
    assert.deepEqual(paye.releves, [
      { du: "2026-12-01", au: "2027-01-01", ht: 9_000 },
      { du: "2027-01-01", au: "2027-02-01", ht: 9_000 },
    ]);
    // Le robot saute le 1er février et passe le 10 (dans le délai) : le relevé de janvier, manqué,
    // est établi à ce premier passage, avec celui de décembre, rien ne se perd.
    const manque = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...ouverture, passage("2027-01-01"), passage("2027-02-10")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      manque.releves.map((l) => l.du),
      ["2026-12-01", "2027-01-01"],
    );
    const avantLePassage = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...ouverture, passage("2027-01-01")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      avantLePassage.releves.map((l) => l.du),
      ["2026-12-01"],
    );
  });

  it("C52, C57 et C58 : le surplus d'un paiement ne crée ni période, ni refus, ni relevé", () => {
    const base: Etape[] = [passage("2026-12-01"), monter("2026-12-10", "solo")];
    const nu = simuler({ ancre: "2026-12-01", offre: "basic", etapes: base }, reglesAvecLimites());
    const avec = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          ...base,
          { jour: "2026-12-10", quoi: "paiement_en_double" },
          { jour: "2026-12-10", quoi: "solde_rembourse" },
          { jour: "2026-12-10", quoi: "releve_repaye" },
        ],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(avec.periodes, nu.periodes);
    assert.deepEqual(avec.refus, []);
    assert.deepEqual(avec.releves, []);
  });

  it("essai : aucune période avant la fin de l'essai, la première naît ce jour-là et lui donne son ancre", () => {
    const sansPassageUtile = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        essaiJusqua: "2026-12-15",
        etapes: [passage("2026-12-10")],
      },
      reglesAvecLimites(),
    );
    assert.equal(sansPassageUtile.periodes.length, 0);
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        essaiJusqua: "2026-12-15",
        etapes: [passage("2026-12-10"), passage("2026-12-15"), passage("2027-01-15")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      a.periodes.map((p) => [p.cause, p.du, p.au, p.ancre, p.ht]),
      [
        ["naissance", "2026-12-15", "2027-01-15", "2026-12-15", 9_000],
        ["renouvellement", "2027-01-15", "2027-02-15", "2026-12-15", 9_000],
      ],
    );
  });

  it("C54 et D10 : la comptabilité qui arrive pendant l'essai prend effet à la fin de l'essai", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        essaiJusqua: "2026-12-15",
        etapes: [
          { jour: "2026-12-05", quoi: "cabinet_arrive", offre: "solo" },
          passage("2026-12-15"),
          passage("2027-01-15"),
        ],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(a.effetsDeLaComptabilite, ["2026-12-15"]);
    // Solo, au-dessus de Basic, s'ouvre avec elle : la comptabilité paie tout, le titulaire ne doit jamais rien.
    assert.equal(a.periodes.length, 0);
    // Sans essai, la même arrivée en cours de période n'agit qu'à la frontière, jamais le jour même.
    const horsEssai = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [
          passage("2026-12-01"),
          { jour: "2026-12-05", quoi: "cabinet_arrive", offre: "solo" },
          passage("2027-01-01"),
        ],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(horsEssai.effetsDeLaComptabilite, ["2027-01-01"]);
  });
});

describe("R1 et D2 : une période par paiement, une licence héritée n'est jamais rattrapée d'un coup", () => {
  it("pour chaque retard de 0 à 120 jours, un passage fait naître au plus UNE période facturée", () => {
    for (let n = 0; n <= 120; n++) {
      const jour = ajouterJours("2026-12-01", n);
      const a = simuler(
        { ancre: "2026-12-01", offre: "solo", etapes: [passage("2026-12-01"), passage(jour)] },
        reglesAvecLimites(),
      );
      assert.ok(
        a.periodes.length <= 2,
        `n=${n} : ${a.periodes.length} périodes pour deux paiements`,
      );
      const seconde = a.periodes[1];
      if (!seconde) continue;
      if (n <= 45) {
        // Payé dans le délai de 14 jours après la frontière du 1er janvier (n = 31) : la période de
        // la frontière, ancre gardée (D2).
        assert.deepEqual([seconde.cause, seconde.du], ["renouvellement", "2027-01-01"], `n=${n}`);
      } else {
        // Payé après la fermeture : UNE période d'ancre NEUVE le jour du paiement (D2), jamais les
        // frontières échues une à une ; les jours de fermeture ne se facturent pas.
        assert.deepEqual(
          [seconde.cause, seconde.du, seconde.ancre],
          ["reactivation", jour, jour],
          `n=${n}`,
        );
      }
    }
  });

  it("un script qui ne passe qu'au jour dû d'une licence née il y a 45 jours : une période, ancre neuve", () => {
    const a = simuler(
      { ancre: "2026-10-20", offre: "solo", etapes: [passage("2026-12-04")] },
      reglesAvecLimites(),
    );
    // Premier paiement 45 jours après la naissance : fermée depuis 31 jours (14 de délai).
    assert.equal(a.periodes.length, 1);
    assert.deepEqual(
      [a.periodes[0]!.cause, a.periodes[0]!.du, a.periodes[0]!.ancre],
      ["reactivation", "2026-12-04", "2026-12-04"],
    );
  });

  it("R8 : une naissance que la grille ne chiffre pas n'ouvre aucune période, la montée se chiffre à son jour", () => {
    const sans = simuler(
      {
        ancre: "2026-10-10",
        offre: "solo",
        sansTarifALaNaissance: true,
        etapes: [passage("2026-10-10"), passage("2026-11-10")],
      },
      reglesAvecLimites(),
    );
    assert.equal(sans.periodes.length, 0);
    const monte = simuler(
      {
        ancre: "2026-10-10",
        offre: "solo",
        sansTarifALaNaissance: true,
        etapes: [passage("2026-10-10"), monter("2026-11-20", "team"), passage("2026-12-20")],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(
      monte.periodes.map((p) => [p.cause, p.du]),
      [
        ["montee", "2026-11-20"],
        ["renouvellement", "2026-12-20"],
      ],
    );
  });
});

describe("le solde créditeur, décision du CEO du 25/11 : reçu, imputé à la période suivante ou rendu", () => {
  const base: Etape[] = [passage("2026-12-01"), monter("2026-12-10", "solo")];
  const double: Etape = { jour: "2026-12-10", quoi: "paiement_en_double" };

  it("le second paiement ne crée aucune période ni facture ; son montant est un solde créditeur", () => {
    const a = simuler(
      { ancre: "2026-12-01", offre: "basic", etapes: [...base, double] },
      reglesAvecLimites(),
    );
    // Montée Basic → Solo le 10/12 : 19 000 − 6 387 = 12 613 HT, TVA 2 396, timbre 1 000 : 16 009.
    assert.equal(a.periodes.length, 2);
    assert.equal(a.periodes[1]!.ttc, 16_009);
    assert.deepEqual(a.solde, { recu: 16_009, impute: 0, rendu: 0, restant: 16_009 });
  });

  it("la période suivante naît réglée par le solde : imputé dans la limite de son TTC", () => {
    const a = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...base, double, passage("2027-01-10")],
      },
      reglesAvecLimites(),
    );
    // Renouvellement Solo : 19 000 + TVA 3 610 + timbre 1 000 = 23 610 > 16 009 : tout le solde y passe.
    assert.equal(a.periodes[2]!.ttc, 23_610);
    assert.deepEqual(a.solde, { recu: 16_009, impute: 16_009, rendu: 0, restant: 0 });
  });

  it("la tour rend le solde : rien ne reste, et rendre un solde vide est refusé nommément", () => {
    const rendu = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...base, double, { jour: "2026-12-10", quoi: "solde_rembourse" }],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(rendu.solde, { recu: 16_009, impute: 0, rendu: 16_009, restant: 0 });
    const vide = simuler(
      {
        ancre: "2026-12-01",
        offre: "basic",
        etapes: [...base, { jour: "2026-12-10", quoi: "solde_rembourse" }],
      },
      reglesAvecLimites(),
    );
    assert.deepEqual(vide.refus, [{ indexEtape: 2, motif: "solde_aucun" }]);
  });

  it("rien ne se perd : reçu = imputé + rendu + restant, quel que soit l'ordre des gestes", () => {
    for (const etapes of [
      [...base, double, passage("2027-01-10")],
      [...base, double, { jour: "2026-12-10", quoi: "solde_rembourse" } as Etape],
      [...base, double],
    ]) {
      const { solde } = simuler(
        { ancre: "2026-12-01", offre: "basic", etapes },
        reglesAvecLimites(),
      );
      assert.equal(solde.recu, solde.impute + solde.rendu + solde.restant);
    }
  });
});

describe("décision du CEO du 29/11 (R3, R4, D2) : descente programmée, résiliation effective, réactivation", () => {
  const cas = (avec: boolean, reactivation: string, cycle: "mensuel" | "annuel"): Etape[] => [
    passage("2026-12-01"),
    ...(cycle === "annuel" ? [{ jour: "2026-12-01", quoi: "annuel" } as Etape] : []),
    ...(avec ? [{ jour: "2026-12-01", quoi: "descendre", offre: "basic" } as Etape] : []),
    { jour: "2026-12-01", quoi: "resilier" },
    passage(cycle === "annuel" ? "2027-12-01" : "2027-01-01"),
    { jour: reactivation, quoi: "reactiver" },
  ];
  const quand: Array<[string, string, "mensuel" | "annuel"]> = [
    ["mensuel, réactivation immédiate", "2027-01-01", "mensuel"],
    ["mensuel, réactivation après trois mois", "2027-04-01", "mensuel"],
    ["annuel, réactivation immédiate", "2027-12-01", "annuel"],
    ["annuel, réactivation après trois mois", "2028-03-01", "annuel"],
  ];
  for (const [nom, jour, cycle] of quand) {
    it(`${nom} : avec descente la période neuve naît à Basic, sans descente elle garde Team`, () => {
      const avec = simuler(
        { ancre: "2026-12-01", offre: "team", etapes: cas(true, jour, cycle) },
        reglesAvecLimites(),
      );
      const derniere = avec.periodes.at(-1)!;
      assert.equal(derniere.cause, "reactivation");
      assert.equal(derniere.du, jour);
      assert.equal(derniere.offre, "basic");
      // Aucune facture de descente : une période de plus que sans réactivation, jamais un avoir.
      assert.equal(avec.descentes[0]!.statut, "appliquee");
      assert.equal(avec.descentes[0]!.effet, cycle === "annuel" ? "2027-12-01" : "2027-01-01");
      assert.equal(derniere.deduction, 0);
      assert.equal(derniere.remplace, -1);
      const sans = simuler(
        { ancre: "2026-12-01", offre: "team", etapes: cas(false, jour, cycle) },
        reglesAvecLimites(),
      );
      assert.equal(sans.periodes.at(-1)!.offre, "team");
      assert.equal(sans.descentes.length, 0);
      assert.ok(derniere.ht < sans.periodes.at(-1)!.ht);
      assert.equal(avec.periodes.length, sans.periodes.length);
    });
  }
});
