/**
 * Les propriétés comptables — ce qui doit rester vrai pour TOUTE pièce, pas pour des exemples.
 *
 * Les autres épreuves du Socle figent des cas choisis. Celle-ci tire des centaines de cas au hasard
 * (graine fixe : le même tirage à chaque passage) et compare les moteurs à un second calcul, écrit
 * ici en entiers de la plus petite unité, sans aucune fonction du Socle. En cas d'échec, l'outil
 * réduit le cas au plus petit qui échoue et l'affiche.
 *
 * Les taux, les comptes et les devises sont ceux du jeu d'essai (`fixtures.ts`), jamais des
 * paramètres de production (R4).
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { ExtractV1 } from "../contracts/extract.v1.ts";
import { computeAmortissement, sortieDuPlan } from "../engines/immo/amortissement.ts";
import { computePivot } from "../engines/p4/balance.ts";
import { computeStock } from "../engines/stock/valorisation.ts";
import { extraitSigne, tvaDesExtraits } from "../engines/tva/des-extraits.ts";
import { Decimal, repartir } from "../domain/decimal.ts";
import { sommeDecimale } from "../somme-decimale.ts";
import {
  DECLARATION_ESSAI,
  MAP_ACHAT,
  MAP_VENTE,
  TAX_RATES_TN,
  TND,
  TOLERANCES,
} from "./fixtures.ts";

const REGLAGE = { seed: 20261229, numRuns: 500 };

/** Une unité mineure vers sa chaîne, écrite ici pour ne rien devoir au Socle. */
const ecrire = (unites: bigint, decimales = TND.decimals): string => {
  const abs = (unites < 0n ? -unites : unites).toString().padStart(decimales + 1, "0");
  const coupe = abs.length - decimales;
  return `${unites < 0n ? "-" : ""}${abs.slice(0, coupe)}${decimales ? `.${abs.slice(coupe)}` : ""}`;
};
const lire = (montant: string): bigint => BigInt(montant.replace(".", ""));

/** base × taux, au millime le plus proche (au pair le plus proche à mi-chemin), en entiers. */
const taxe = (base: bigint, centiemes: bigint): bigint => {
  const produit = base * centiemes;
  const [quotient, reste] = [produit / 100n, produit % 100n];
  if (reste > 50n || (reste === 50n && quotient % 2n === 1n)) return quotient + 1n;
  return quotient;
};

const TAUX = TAX_RATES_TN.map((t) => ({
  code: t.code,
  centiemes: BigInt(Math.round(Number(t.rate) * 100)),
}));

/** Une pièce juste : de une à cinq lignes, des bases d'un millime à dix millions de dinars. */
const piece = fc
  .record({
    sens: fc.constantFrom("facture_achat" as const, "facture_vente" as const),
    lignes: fc.array(
      fc.record({ base: fc.bigInt(1n, 10_000_000_000n), taux: fc.constantFrom(...TAUX) }),
      { minLength: 1, maxLength: 5 },
    ),
  })
  .map(({ sens, lignes }) => {
    const l = lignes.map((x) => ({ ...x, tva: taxe(x.base, x.taux.centiemes) }));
    const base = l.reduce((t, x) => t + x.base, 0n);
    const tva = l.reduce((t, x) => t + x.tva, 0n);
    const extract: ExtractV1 = {
      contract: "extract.v1",
      issuer: "Essai",
      document_date: "2026-07-15",
      currency: TND.code,
      document_kind: sens,
      lines: l.map((x) => ({
        label: "Ligne",
        tax_code: x.taux.code,
        base_ht: ecrire(x.base),
        vat_amount: ecrire(x.tva),
        ttc: ecrire(x.base + x.tva),
      })),
      articles: [],
      other_charges: [],
      totals: { base_ht: ecrire(base), vat: ecrire(tva), ttc: ecrire(base + tva) },
      references: {},
      field_confidence: { total: 1 },
    };
    return { sens, base, tva, extract };
  });

const pivot = (extract: ExtractV1) =>
  computePivot({
    extract,
    source_item_id: null,
    tenant_currency: TND,
    tax_rates: TAX_RATES_TN,
    mapping: extract.document_kind === "facture_achat" ? MAP_ACHAT : MAP_VENTE,
    tolerances: TOLERANCES,
  });

const tvaDuMois = (extraits: readonly unknown[]) =>
  tvaDesExtraits({
    period: "2026-07",
    currency: TND,
    taux: TAX_RATES_TN.map((t) => ({
      code: t.code,
      label: t.label,
      rate: t.rate,
      validFrom: t.valid_from,
      validTo: t.valid_to,
      jurisdiction: t.jurisdiction,
    })),
    declaration: {
      natureParDefaut: DECLARATION_ESSAI.nature_par_defaut,
      affectations: DECLARATION_ESSAI.affectations.map((a) => ({
        ...a,
        origine: "pack" as const,
        decideLe: null,
      })),
      lignes: DECLARATION_ESSAI.lignes,
      natures: [],
    },
    rows: extraits.map((extract, i) => ({ pieceId: `piece-${i}`, extract })),
  });

describe("l'écriture d'une pièce", () => {
  it("est équilibrée au millime, et porte exactement le hors taxe, la TVA et le total", () => {
    fc.assert(
      fc.property(piece, ({ sens, base, tva, extract }) => {
        const p = pivot(extract);
        const debit = p.lines.reduce((t, l) => t + (l.debit === "0" ? 0n : lire(l.debit)), 0n);
        const credit = p.lines.reduce((t, l) => t + (l.credit === "0" ? 0n : lire(l.credit)), 0n);
        expect(p.traffic_light).toBe("VERT");
        expect(debit).toBe(credit);
        expect(debit).toBe(base + tva);
        const compte = sens === "facture_achat" ? MAP_ACHAT.vat_account : MAP_VENTE.vat_account;
        const posee = p.lines
          .filter((l) => l.account_code === compte)
          .reduce((t, l) => t + lire(l.debit === "0" ? l.credit : l.debit), 0n);
        expect(posee).toBe(tva);
      }),
      REGLAGE,
    );
  });

  it("n'est jamais approuvable quand le total imprimé s'écarte de plus que la tolérance", () => {
    fc.assert(
      fc.property(piece, fc.bigInt(2n, 1_000_000n), fc.boolean(), (cas, ecart, enPlus) => {
        const ttc = cas.base + cas.tva + (enPlus ? ecart : -ecart);
        const p = pivot({
          ...cas.extract,
          totals: { ...cas.extract.totals, ttc: ecrire(ttc) },
        });
        expect(p.approvable).toBe(false);
      }),
      REGLAGE,
    );
  });
});

describe("la TVA du mois", () => {
  it("est la somme exacte des pièces, dans n'importe quel ordre", () => {
    fc.assert(
      fc.property(fc.array(piece, { minLength: 1, maxLength: 20 }), (pieces) => {
        const de = (sens: string) =>
          pieces.filter((p) => p.sens === sens).reduce((t, p) => t + p.tva, 0n);
        const [collectee, deductible] = [de("facture_vente"), de("facture_achat")];
        const attendu = {
          collectee: ecrire(collectee),
          deductible: ecrire(deductible),
          solde: ecrire(collectee - deductible),
        };
        const extraits = pieces.map((p) => p.extract);
        const t = tvaDuMois(extraits);
        expect(t.totals).toEqual(attendu);
        expect(t.refused).toEqual([]);
        // Chaque millime des totaux est porté par une ligne de la déclaration.
        const ligne = (sens: string) =>
          t.declaration.filter((l) => l.sens === sens).reduce((s, l) => s + lire(l.vat), 0n);
        expect(ligne("collectee")).toBe(collectee);
        expect(ligne("deductible")).toBe(deductible);
        expect(tvaDuMois([...extraits].reverse()).totals).toEqual(attendu);
      }),
      REGLAGE,
    );
  });

  it("revient à zéro quand un avoir total suit chaque facture", () => {
    fc.assert(
      fc.property(fc.array(piece, { minLength: 1, maxLength: 10 }), (pieces) => {
        const extraits = pieces.flatMap((p) => [
          p.extract,
          extraitSigne({ ...p.extract, signe: -1 }),
        ]);
        const { collectee, deductible, solde } = tvaDuMois(extraits).totals;
        expect([collectee, deductible, solde].map(lire)).toEqual([0n, 0n, 0n]);
      }),
      REGLAGE,
    );
  });
});

describe("le plan d'amortissement", () => {
  const bien = fc.record({
    brute: fc.bigInt(1n, 5_000_000_000n),
    partResiduelle: fc.bigInt(0n, 100n),
    dureeAnnees: fc.integer({ min: 1, max: 40 }),
    methode: fc.constantFrom("lineaire" as const, "degressif" as const),
    coefficient: fc.constantFrom("1.5", "2", "2.5"),
    mois: fc.integer({ min: 1, max: 12 }),
    jour: fc.integer({ min: 1, max: 28 }),
  });

  const deux = (n: number) => String(n).padStart(2, "0");
  const dresser = (b: typeof bien extends fc.Arbitrary<infer T> ? T : never) => {
    const residuelle = (b.brute * b.partResiduelle) / 100n;
    const plan = computeAmortissement({
      currency: TND.code,
      decimals: TND.decimals,
      method: b.methode,
      dureeAnnees: b.dureeAnnees,
      coefficient: b.methode === "lineaire" ? "1" : b.coefficient,
      valeurBrute: ecrire(b.brute),
      valeurResiduelle: ecrire(residuelle),
      miseEnService: `2026-${deux(b.mois)}-${deux(b.jour)}`,
    });
    return { plan, residuelle };
  };

  it("amortit exactement la base, sans dotation négative ni valeur nette sous le résiduel", () => {
    fc.assert(
      fc.property(bien, (b) => {
        const { plan, residuelle } = dresser(b);
        let cumul = 0n;
        for (const l of plan.lignes) {
          expect(lire(l.dotation) >= 0n).toBe(true);
          cumul += lire(l.dotation);
          expect(lire(l.cumul)).toBe(cumul);
          expect(lire(l.vnc)).toBe(b.brute - cumul);
          expect(lire(l.vnc) >= residuelle).toBe(true);
        }
        expect(cumul).toBe(b.brute - residuelle);
      }),
      REGLAGE,
    );
  });

  it("dote au prorata des mois, à un millime près, en linéaire", () => {
    fc.assert(
      fc.property(bien, (b) => {
        const { plan, residuelle } = dresser({ ...b, methode: "lineaire" });
        const base = b.brute - residuelle;
        plan.lignes.slice(0, -1).forEach((l, i) => {
          const mois = BigInt(i === 0 ? 13 - b.mois : 12);
          const juste = base * mois;
          const diviseur = 12n * BigInt(b.dureeAnnees);
          const ecart = lire(l.dotation) * diviseur - juste;
          expect((ecart < 0n ? -ecart : ecart) <= diviseur).toBe(true);
        });
      }),
      REGLAGE,
    );
  });

  it("en dégressif, retient chaque année le plus fort du taux dégressif et du linéaire restant", () => {
    fc.assert(
      fc.property(bien, (b) => {
        const { plan, residuelle } = dresser({ ...b, methode: "degressif" });
        let reste = b.brute - residuelle;
        plan.lignes.slice(0, -1).forEach((l, i) => {
          const duree = BigInt(b.dureeAnnees);
          const restantes = i < b.dureeAnnees ? duree - BigInt(i) : 1n;
          const dixiemes = BigInt(Math.round(Number(b.coefficient) * 10));
          // coefficient ÷ durée contre 1 ÷ années restantes, comparés sans division.
          const [haut, bas] =
            dixiemes * restantes >= 10n * duree ? [dixiemes, 10n * duree] : [1n, restantes];
          const mois = BigInt(i === 0 ? 13 - b.mois : 12);
          const juste = reste * haut * mois;
          const diviseur = bas * 12n;
          const du = juste > reste * diviseur ? reste * diviseur : juste;
          const ecart = lire(l.dotation) * diviseur - du;
          expect((ecart < 0n ? -ecart : ecart) <= diviseur).toBe(true);
          reste -= lire(l.dotation);
        });
      }),
      REGLAGE,
    );
  });

  it("à la sortie d'un bien, cumul et valeur nette font toujours la valeur brute", () => {
    fc.assert(
      fc.property(
        bien,
        fc.integer({ min: 0, max: 45 }),
        fc.integer({ min: 1, max: 12 }),
        (b, annees, mois) => {
          const { plan, residuelle } = dresser(b);
          const le = `${2026 + annees}-${deux(annees === 0 ? 12 : mois)}-28`;
          const s = sortieDuPlan(plan, le, TND.decimals);
          expect(lire(s.cumul) + lire(s.vncAmortie)).toBe(b.brute);
          expect(lire(s.vncAmortie) >= residuelle).toBe(true);
        },
      ),
      REGLAGE,
    );
  });
});

describe("la valeur du stock", () => {
  const mouvements = fc.array(
    fc.record({
      entree: fc.boolean(),
      quantite: fc.bigInt(1n, 1_000n),
      cout: fc.bigInt(0n, 1_000_000n),
    }),
    { minLength: 1, maxLength: 25 },
  );

  /** Les mouvements possibles : une sortie est bornée au stock du moment, une sortie à vide devient une entrée. */
  const possibles = (bruts: ReadonlyArray<{ entree: boolean; quantite: bigint; cout: bigint }>) => {
    let stock = 0n;
    return bruts.map((m, i) => {
      const entree = m.entree || stock === 0n;
      const quantite = entree || m.quantite < stock ? m.quantite : stock;
      stock += entree ? quantite : -quantite;
      // Trois mouvements par jour : dans la journée, l'ordre reçu fait foi.
      const jour = `2026-01-${String(Math.floor(i / 3) + 1).padStart(2, "0")}`;
      return { jour, entree, quantite, cout: m.cout };
    });
  };
  const valoriser = (methode: "cump" | "fifo", liste: ReturnType<typeof possibles>, virgule = 0) =>
    computeStock(
      { currency: TND.code, decimals: TND.decimals, quantiteDecimals: virgule, methode },
      liste.map((m) => ({
        at: m.jour,
        sens: m.entree ? ("entree" as const) : ("sortie" as const),
        quantite: new Decimal(m.quantite.toString()).div(10 ** virgule).toFixed(virgule),
        cout_unitaire: m.entree ? ecrire(m.cout) : null,
        reference: null,
      })),
    );

  it("premier entré, premier sorti : la valeur est celle des dernières unités entrées", () => {
    fc.assert(
      fc.property(mouvements, (bruts) => {
        const liste = possibles(bruts);
        const unites = liste.flatMap((m) =>
          m.entree ? [{ reste: m.quantite, cout: m.cout }] : [],
        );
        for (const m of liste.filter((x) => !x.entree)) {
          let aPrendre = m.quantite;
          for (const lot of unites) {
            const prise = lot.reste < aPrendre ? lot.reste : aPrendre;
            lot.reste -= prise;
            aPrendre -= prise;
          }
        }
        const s = valoriser("fifo", liste);
        expect(lire(s.totals.valeur)).toBe(unites.reduce((t, l) => t + l.reste * l.cout, 0n));
        expect(BigInt(s.totals.quantite)).toBe(unites.reduce((t, l) => t + l.reste, 0n));
      }),
      REGLAGE,
    );
  });

  it("dans les deux méthodes, entrées moins sorties font le stock, ligne à ligne, au millime", () => {
    fc.assert(
      fc.property(
        mouvements,
        fc.constantFrom("cump" as const, "fifo" as const),
        // Des quantités entières, puis au dixième, au centième, au millième.
        fc.integer({ min: 0, max: 3 }),
        (bruts, methode, virgule) => {
          const liste = possibles(bruts);
          const { lignes, totals } = valoriser(methode, liste, virgule);
          let valeur = 0n;
          for (const [i, l] of lignes.entries()) {
            const mouvement = lire(l.valeur_mouvement);
            valeur += mouvement;
            expect(lire(l.valeur_apres)).toBe(valeur);
            expect(valeur >= 0n).toBe(true);
            expect(liste[i]!.entree ? mouvement >= 0n : mouvement <= 0n).toBe(true);
          }
          const entrees = lignes
            .filter((l) => l.sens === "entree")
            .reduce((t, l) => t + lire(l.valeur_mouvement), 0n);
          expect(entrees - lire(totals.sorties_valorisees)).toBe(lire(totals.valeur));
          if (/^0(\.0+)?$/.test(totals.quantite)) expect(lire(totals.valeur)).toBe(0n);
        },
      ),
      REGLAGE,
    );
  });

  /*
   * Au hasard, presque aucun montant ne tombe près d'un demi-millime, là où deux arrondis séparés
   * se contredisent. Ces cas sont donc CONSTRUITS : pour chaque quantité, le coût est cherché tel
   * que la valeur du reste tombe sur le demi-millime, ou au plus près dessous et dessus.
   */
  describe("autour du demi-millime", () => {
    /** Mille cas : 250 tirages, chacun visé juste dessous, juste dessus, et en plein milieu dans les deux méthodes. */
    const VISEES = [-1n, 0n, 1n, 0n] as const;
    const RAYON = 1_200n;

    /** numérateur / diviseur, à l'unité la plus proche, au pair à mi-chemin : en entiers. */
    const auPlusProche = (numerateur: bigint, diviseur: bigint): bigint => {
      const [q, r] = [numerateur / diviseur, numerateur % diviseur];
      return 2n * r > diviseur || (2n * r === diviseur && q % 2n === 1n) ? q + 1n : q;
    };

    interface Cas {
      methode: "cump" | "fifo";
      /** Les entrées et les sorties, en millièmes d'unité et en millimes. */
      entrees: { quantite: bigint; cout: bigint }[];
      sorties: bigint[];
      /** Deux fois l'écart au demi-millime, rapporté au diviseur : 0 en plein milieu. */
      ecart: bigint;
    }

    const construire = (): Cas[] => {
      // 250 quantités différentes, donc mille cas différents.
      const [tirages] = fc.sample(
        fc.uniqueArray(
          fc.record({
            // Un nombre rond d'unités vaut toujours un nombre pair de millimes : pas de demi possible.
            quantite: fc.bigInt(2n, 4_000n).filter((q) => q % 500n !== 0n),
            part: fc.bigInt(1n, 999n),
            coupe: fc.bigInt(1n, 999n),
            cout: fc.bigInt(1_000n, 900_000n),
          }),
          { minLength: 250, maxLength: 250, selector: (t) => t.quantite },
        ),
        { seed: REGLAGE.seed, numRuns: 1 },
      );
      return tirages!.flatMap((t, n) =>
        VISEES.map((visee, i): Cas => {
          const methode = (n + (i === 3 ? 1 : 0)) % 2 === 0 ? ("cump" as const) : ("fifo" as const);
          // En plein milieu, il faut une quantité paire : le demi n'existe pas sinon.
          const total = visee === 0n ? 2n * t.quantite : 2n * t.quantite + 1n;
          const reste = visee === 0n ? t.quantite : 1n + ((total - 2n) * t.part) / 1_000n;
          const entreesA = (cout: bigint) =>
            methode === "cump"
              ? // Deux entrées à deux prix : le coût moyen porte des décimales.
                [
                  { quantite: total - 1n, cout },
                  { quantite: 1n, cout: cout + 7_000n },
                ]
              : [{ quantite: total, cout }];
          // Assez pour que chaque pas change la valeur entrée, même pour une petite quantité.
          const pas = 1n + 1_000n / total;
          let meilleur: Cas | null = null;
          for (let k = 0n; k < RAYON; k++) {
            const entrees = entreesA(t.cout + k * pas);
            const valeur = entrees.reduce(
              (v, e) => v + auPlusProche(e.quantite * e.cout, 1_000n),
              0n,
            );
            const ecart = 2n * ((valeur * reste) % total) - total;
            const duBonCote = visee === 0n ? ecart === 0n : ecart * visee > 0n;
            const abs = (x: bigint) => (x < 0n ? -x : x);
            if (!duBonCote || (meilleur && abs(meilleur.ecart) <= abs(ecart))) continue;
            const sortie = total - reste;
            const premiere = 1n + (sortie * t.coupe) / 1_000n;
            meilleur = {
              methode,
              entrees,
              // La même quantité, sortie en une fois ou en deux.
              sorties: premiere < sortie ? [premiere, sortie - premiere] : [sortie],
              ecart,
            };
          }
          return meilleur!;
        }),
      );
    };

    const cas = construire();

    it("les mille cas visent bien le demi-millime", () => {
      expect(cas).toHaveLength(1_000);
      expect(cas.every(Boolean)).toBe(true);
      const texte = (_: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);
      expect(new Set(cas.map((c) => JSON.stringify(c, texte))).size).toBe(1_000);
      expect(cas.filter((c) => c.ecart === 0n)).toHaveLength(500);
      expect(cas.filter((c) => c.ecart < 0n)).toHaveLength(250);
      expect(cas.filter((c) => c.ecart > 0n)).toHaveLength(250);
    });

    it("la valeur du reste est juste, et rien ne se crée ni ne se perd", () => {
      for (const c of cas) {
        const liste = [
          ...c.entrees.map((e) => ({ jour: "2026-01-01", entree: true, ...e })),
          ...c.sorties.map((quantite, i) => ({
            jour: `2026-01-0${i + 2}`,
            entree: false,
            quantite,
            cout: 0n,
          })),
        ];
        const { lignes, totals } = valoriser(c.methode, liste, 3);
        const entre = c.entrees.reduce((v, e) => v + auPlusProche(e.quantite * e.cout, 1_000n), 0n);
        const total = c.entrees.reduce((q, e) => q + e.quantite, 0n);
        const contexte = JSON.stringify(c, (_, v: unknown) =>
          typeof v === "bigint" ? v.toString() : v,
        );
        let valeur = entre;
        let reste = total;
        for (const [i, l] of lignes.slice(c.entrees.length).entries()) {
          reste -= c.sorties[i]!;
          expect(lire(l.quantite_apres), contexte).toBe(reste);
          // CUMP et FIFO à une entrée : la part du reste dans la valeur entrée.
          const attendue = auPlusProche(entre * reste, total);
          valeur += lire(l.valeur_mouvement);
          expect(lire(l.valeur_apres), contexte).toBe(attendue);
          expect(valeur, contexte).toBe(attendue);
        }
        expect(entre - lire(totals.sorties_valorisees), contexte).toBe(lire(totals.valeur));
      }
    });
  });
});

describe("l'arithmétique des montants", () => {
  it("additionne sans perdre un millime, montants négatifs compris", () => {
    fc.assert(
      fc.property(fc.array(fc.bigInt(-(10n ** 15n), 10n ** 15n), { maxLength: 50 }), (unites) => {
        const total = unites.reduce((t, u) => t + u, 0n);
        expect(sommeDecimale(unites.map((u) => ecrire(u)))).toBe(ecrire(total));
      }),
      REGLAGE,
    );
  });

  it("répartit un montant sans en perdre ni en créer, et sans part négative", () => {
    fc.assert(
      fc.property(
        fc.bigInt(0n, 10n ** 12n),
        fc.array(fc.bigInt(0n, 10n ** 9n), { minLength: 1, maxLength: 20 }),
        (montant, poids) => {
          fc.pre(poids.some((p) => p > 0n));
          const parts = repartir(ecrire(montant), poids.map(String), TND.decimals).map((p) =>
            lire(p.toFixed(TND.decimals)),
          );
          expect(parts.reduce((t, p) => t + p, 0n)).toBe(montant);
          expect(parts.every((p) => p >= 0n)).toBe(true);
          // Un poids nul ne reçoit rien.
          expect(parts.every((p, i) => poids[i] !== 0n || p === 0n)).toBe(true);
          // Le reliquat va aux plus forts restes : ni plus d'une unité, ni à une part moins lésée.
          const total = poids.reduce((t, p) => t + p, 0n);
          const restes = poids.map((p) => (montant * p) % total);
          const servis = parts.map((p, i) => p - (montant * poids[i]!) / total);
          expect(servis.every((x) => x === 0n || x === 1n)).toBe(true);
          const restesServis = restes.filter((_, i) => servis[i] === 1n);
          const restesOublies = restes.filter((_, i) => servis[i] === 0n);
          for (const servi of restesServis)
            expect(restesOublies.every((oublie) => oublie <= servi)).toBe(true);
        },
      ),
      REGLAGE,
    );
  });
});
