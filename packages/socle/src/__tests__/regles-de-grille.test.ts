/**
 * Le moteur des règles d'une grille : une règle écrite se lit, puis juge une lecture.
 *
 * Ce que ces épreuves tiennent : un écart d'arrondi n'est pas une faute ; un champ non lu ou douteux
 * rend la règle non évaluable, jamais contredite ; une règle sans objet se tait ; un seuil absent du
 * référentiel ne se devine pas ; un champ mal lu n'est pas un champ manquant.
 */
import { describe, expect, it } from "vitest";

import { Decimal } from "../domain/decimal.ts";
import {
  juger,
  lireLaRegle,
  presenceDe,
  RegleIllisible,
  type Contexte,
  type DefinitionDeChamp,
  type PieceLue,
  type TypeDeChamp,
} from "../engines/regles-de-grille/index.ts";
import { memeTexte } from "../engines/regles-de-grille/valeurs.ts";
import { lireLaPeriode } from "../engines/regles-de-grille/periode.ts";

const TYPES: Record<string, TypeDeChamp> = {
  ht: "montant",
  tva: "montant",
  timbre: "montant",
  ttc: "montant",
  mention: "texte",
  emise: "date",
  echeance: "date",
  taux: "taux",
};
const definitions = new Map([
  [
    "essai",
    new Map(
      Object.entries(TYPES).map(([code, type]): [string, DefinitionDeChamp] => [
        code,
        { type, repetee: false, annonce: code !== "mention", noyau: null },
      ]),
    ),
  ],
]);

const piece = (
  valeurs: Record<string, string | [valeur: string | null, statut: string]>,
  annonces: readonly string[] | null = [],
): PieceLue => ({
  id: "p",
  grille: "essai",
  exposant: 3,
  annonces: annonces ? new Set(annonces) : null,
  valeurs: Object.entries(valeurs).map(([champ, v]) => ({
    champ,
    rang: null,
    instance: null,
    valeur: typeof v === "string" ? v : v[0],
    statut: typeof v === "string" ? "prouve" : v[1],
  })),
});
/** Quelques glyphes de `ref.glyphes_confondus`. */
const GLYPHES = ["O", "I", "L", "|", "Z", "S", "B"];
const contexte = (p: PieceLue, parametres: Record<string, string> = {}): Contexte => ({
  piece: p,
  definitions,
  relations: new Map(),
  pieces: new Map(),
  tronquees: new Set(),
  parametres: new Map(Object.entries(parametres).map(([k, v]) => [k, new Decimal(v)])),
  faits: new Map(),
  formats: new Map(),
  toleranceMineure: 1,
  mois: new Map([["mars", 3]]),
  glyphes: GLYPHES,
});
const dit = (regle: string, p: PieceLue, parametres?: Record<string, string>) =>
  juger(lireLaRegle(regle), contexte(p, parametres)).issue;

describe("une règle juge une lecture", () => {
  const TTC = "ttc = ht + tva + timbre?";

  it("juste, à l'arrondi près ; fausse au-delà", () => {
    expect(dit(TTC, piece({ ht: "100000", tva: "19000", timbre: "1000", ttc: "120000" }))).toBe(
      "respectee",
    );
    expect(dit(TTC, piece({ ht: "100000", tva: "19000", ttc: "119001" }))).toBe("respectee");
    expect(dit(TTC, piece({ ht: "100000", tva: "19000", ttc: "129000" }))).toBe("contredite");
  });

  it("un champ absent ou douteux ne contredit jamais", () => {
    expect(dit(TTC, piece({ ht: "100000", ttc: "129000" }))).toBe("non_evaluable");
    expect(dit(TTC, piece({ ht: "100000", tva: ["19000", "signale"], ttc: "129000" }))).toBe(
      "non_evaluable",
    );
  });

  it("une condition non remplie laisse la règle sans objet", () => {
    const regle = "si dit(mention, 'suspension') alors tva = 0";
    expect(dit(regle, piece({ mention: "Vente ferme", tva: "19000" }))).toBe("sans_objet");
    expect(dit(regle, piece({ mention: "En suspension de TVA", tva: "19000" }))).toBe("contredite");
  });

  it("un seuil vient du référentiel ; absent, il ne se devine pas", () => {
    const p = piece({ timbre: "1000" });
    expect(dit("timbre = $TIMBRE", p, { TIMBRE: "1" })).toBe("respectee");
    expect(dit("timbre = $TIMBRE", p, { TIMBRE: "2" })).toBe("contredite");
    expect(dit("timbre = $TIMBRE", p)).toBe("non_evaluable");
  });

  it("les dates se comparent", () => {
    expect(dit("emise <= echeance", piece({ emise: "2026-03-01", echeance: "2026-02-01" }))).toBe(
      "contredite",
    );
  });

  it("une règle mal écrite se refuse à la lecture", () => {
    for (const r of ["ttc = ", "ttc == ht", "inconnue(ttc)", "(ttc = ht"])
      expect(() => lireLaRegle(r)).toThrow(RegleIllisible);
  });
});

describe("un champ attendu est-il sur la pièce ?", () => {
  const presence = (p: PieceLue, code: string, condition?: string) =>
    presenceDe({ code, condition: condition ? lireLaRegle(condition) : null }, contexte(p))
      .presence;

  it("lu, illisible, manquant, non cherché : quatre réponses différentes", () => {
    expect(presence(piece({ ttc: "1000" }), "ttc")).toBe("lu");
    expect(presence(piece({}, ["ttc"]), "ttc")).toBe("illisible");
    expect(presence(piece({}), "ttc")).toBe("manquant");
    expect(presence(piece({}), "mention")).toBe("non_cherche");
    expect(presence(piece({}, null), "ttc")).toBe("non_cherche");
  });

  it("un champ qui n'a pas lieu d'être n'est pas un manque", () => {
    expect(presence(piece({ tva: "0" }), "mention", "tva > 0")).toBe("sans_objet");
  });
});

describe("un taux imprimé", () => {
  it("ne se juge pas quand un caractère touche son premier chiffre", () => {
    expect(dit("taux > 0", piece({ taux: "19 %" }))).toBe("respectee");
    expect(dit("taux > 0", piece({ taux: "TVA19" }))).toBe("respectee");
    expect(dit("taux > 0", piece({ taux: "l9 %" }))).toBe("non_evaluable");
  });
});

describe("une période imprimée", () => {
  const mots = { mois: new Map([["mars", 3]]), glyphes: GLYPHES };
  it("se lit en deux dates, et n'invente pas son année", () => {
    expect(lireLaPeriode("T1 2026", mots)).toEqual({ de: "2026-01-01", a: "2026-03-31" });
    expect(lireLaPeriode("mars", mots)).toBeNull();
    expect(lireLaPeriode("mars", mots, 2026)).toEqual({ de: "2026-03-01", a: "2026-03-31" });
    expect(lireLaPeriode("3 ans", mots)).toBeNull();
  });

  it("ne se lit pas quand un caractère touche un nombre qui peut encore recevoir un chiffre", () => {
    for (const douteuse of [
      "l2/2026",
      "Date|Z3/11/2026",
      "Mois|2/2026",
      "O6/2026",
      "lO/2026",
      "2026-1l",
      "Tl 2026",
      "Z trimestre 2026",
      "du l1/01/2026 au 31/03/2026",
      "du 01/01/2026 au Z1/03/2026",
    ])
      expect(lireLaPeriode(douteuse, mots), douteuse).toBeNull();
    // Un nombre complet, ou un mot collé, ne laisse pas de doute.
    expect(lireLaPeriode("|12/2026", mots)).toEqual({ de: "2026-12-01", a: "2026-12-31" });
    expect(lireLaPeriode("période:3/2026", mots)).toEqual({ de: "2026-03-01", a: "2026-03-31" });
    expect(lireLaPeriode("l'exercice 2025", mots)).toEqual({ de: "2025-01-01", a: "2025-12-31" });
  });
});

describe("deux codes imprimés", () => {
  it("un matricule fiscal court ou entier est le même ; une référence se compare entière", () => {
    expect(memeTexte("1234567A", "1234567/A/A/M/000", "code", 7)).toBe(true);
    expect(memeTexte("1234567A", "1234567B/A/M/000", "code", 7)).toBe(false);
    expect(memeTexte("1234567A001", "1234567A002", "code")).toBe(false);
    expect(memeTexte("٢٠٢٦٠٠١", "2026-001", "code")).toBe(true);
  });
});
