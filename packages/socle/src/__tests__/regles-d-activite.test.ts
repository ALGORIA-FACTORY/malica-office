/**
 * What the law says for one activity: decided by the engine, never by the model.
 * The rules here are the shapes of the real ones; the real rules live in the base.
 */
import { describe, expect, it } from "vitest";

import { reglesApplicables, type RegleDActivite } from "../engines/regles-d-activite.ts";

const BOULANGERIE = ["10.71", "10.7", "10", "C"];
const LOGICIEL = ["62.01", "62.0", "62", "J"];
const ELECTRICITE = ["35.11", "35.1", "35", "D"];

const regle = (code: string, r: Partial<RegleDActivite>): RegleDActivite => ({
  code,
  groupe: "tfp",
  rang: 1,
  toutesActivites: false,
  criteres: [],
  conditions: [],
  validFrom: "2020-01-01",
  validTo: null,
  ...r,
});

const REDUIT = regle("reduit", {
  criteres: [{ activite: "C", sens: "inclus", niveau: "A", fait: null, attendu: null }],
});
const GENERAL = regle("general", { rang: 9, toutesActivites: true });

const juger = (
  regles: RegleDActivite[],
  chaine: string[],
  faits: Record<string, string> = {},
  jour = "2026-12-29",
) => reglesApplicables({ regles, chaine, faits, jour });

describe("reglesApplicables", () => {
  it("keeps the most specific rule that is met, reached through the section", () => {
    expect(juger([GENERAL, REDUIT], BOULANGERIE)).toEqual([
      { groupe: "tfp", retenue: "reduit", enAttente: [] },
    ]);
  });

  it("falls back to the general rule when the activity is outside the specific one", () => {
    expect(juger([GENERAL, REDUIT], LOGICIEL)).toEqual([
      { groupe: "tfp", retenue: "general", enAttente: [] },
    ]);
  });

  it("asks when a more specific rule waits for a fact, and still gives the rule met so far", () => {
    const exportatrice = regle("exoneree", {
      rang: 0,
      toutesActivites: true,
      conditions: [{ fait: "export", operateur: "egal", valeur: "oui" }],
    });
    expect(juger([GENERAL, REDUIT, exportatrice], BOULANGERIE)).toEqual([
      { groupe: "tfp", retenue: "reduit", enAttente: [{ regle: "exoneree", faits: ["export"] }] },
    ]);
    expect(juger([GENERAL, REDUIT, exportatrice], BOULANGERIE, { export: "oui" })).toEqual([
      { groupe: "tfp", retenue: "exoneree", enAttente: [] },
    ]);
    expect(juger([GENERAL, REDUIT, exportatrice], BOULANGERIE, { export: "non" })).toEqual([
      { groupe: "tfp", retenue: "reduit", enAttente: [] },
    ]);
  });

  it("never lets a rule below the retained one ask anything", () => {
    const basse = regle("basse", {
      rang: 10,
      toutesActivites: true,
      conditions: [{ fait: "export", operateur: "egal", valeur: "oui" }],
    });
    expect(juger([GENERAL, basse], LOGICIEL)[0]!.enAttente).toEqual([]);
  });

  it("prefers the narrowest code, and the exclusion on a tie", () => {
    const critere = (activite: string, sens: "inclus" | "exclu") =>
      ({ activite, sens, niveau: "B", fait: null, attendu: null }) as const;
    const deux = [critere("C", "exclu"), critere("10.71", "inclus")];
    expect(juger([regle("r", { criteres: deux })], BOULANGERIE)[0]!.retenue).toBe("r");
    const trois = [...deux, critere("10.71", "exclu")];
    expect(juger([regle("r", { criteres: trois })], BOULANGERIE)[0]!.retenue).toBeNull();
  });

  it("a code that only resembles the text decides nothing without its fact", () => {
    const exoneration = regle("exoneration", {
      toutesActivites: true,
      criteres: [
        { activite: "35", sens: "exclu", niveau: "C", fait: "renouvelable", attendu: "non" },
      ],
    });
    expect(juger([exoneration], ELECTRICITE)).toEqual([
      {
        groupe: "tfp",
        retenue: null,
        enAttente: [{ regle: "exoneration", faits: ["renouvelable"] }],
      },
    ]);
    expect(juger([exoneration], ELECTRICITE, { renouvelable: "oui" })[0]!.retenue).toBe(
      "exoneration",
    );
    expect(juger([exoneration], ELECTRICITE, { renouvelable: "non" })).toEqual([
      {
        groupe: "tfp",
        retenue: null,
        enAttente: [],
        exclusion: { regle: "exoneration", activite: "35" },
      },
    ]);
  });

  it("refuses a resemblance that names no fact to settle it", () => {
    const r = regle("r", {
      criteres: [{ activite: "C", sens: "inclus", niveau: "C", fait: null, attendu: null }],
    });
    expect(() => juger([r], BOULANGERIE)).toThrow(/activite\.ressemblance_sans_fait/);
  });

  it("compares amounts as decimals and dates as dates, bounds included for a period", () => {
    const part = regle("part", {
      toutesActivites: true,
      conditions: [{ fait: "part", operateur: "superieur", valeur: "0.5" }],
    });
    expect(juger([part], LOGICIEL, { part: "0.5" })[0]!.retenue).toBeNull();
    expect(juger([part], LOGICIEL, { part: "0.51" })[0]!.retenue).toBe("part");
    const plafond = regle("plafond", {
      toutesActivites: true,
      conditions: [{ fait: "ca", operateur: "au_plus", valeur: "100000.0" }],
    });
    expect(juger([plafond], LOGICIEL, { ca: "100000" })[0]!.retenue).toBe("plafond");
    expect(juger([plafond], LOGICIEL, { ca: "100001" })[0]!.retenue).toBeNull();
    const periode = regle("periode", {
      toutesActivites: true,
      conditions: [
        { fait: "le", operateur: "du", valeur: "2024-01-01" },
        { fait: "le", operateur: "au", valeur: "2025-12-31" },
      ],
    });
    expect(juger([periode], LOGICIEL, { le: "2025-12-31" })[0]!.retenue).toBe("periode");
    expect(juger([periode], LOGICIEL, { le: "2026-01-01" })[0]!.retenue).toBeNull();
    expect(juger([periode], LOGICIEL)[0]!.enAttente).toEqual([{ regle: "periode", faits: ["le"] }]);
  });

  it("asks nothing for a rule another condition already rules out", () => {
    const r = regle("r", {
      toutesActivites: true,
      conditions: [
        { fait: "societe", operateur: "egal", valeur: "oui" },
        { fait: "export", operateur: "egal", valeur: "oui" },
      ],
    });
    expect(juger([r], LOGICIEL, { societe: "non" })[0]!.enAttente).toEqual([]);
  });

  it("says which criterion excludes the activity, and stays silent when none names it", () => {
    const criteres = [
      { activite: "10.71", sens: "exclu", niveau: "B", fait: null, attendu: null },
    ] as const;
    const avantage = regle("avantage", { toutesActivites: true, criteres });
    expect(juger([avantage], BOULANGERIE)[0]!.exclusion).toEqual({
      regle: "avantage",
      activite: "10.71",
    });
    expect(juger([avantage], LOGICIEL)[0]!.exclusion).toBeUndefined();
    expect(juger([REDUIT], LOGICIEL)[0]!).toEqual({ groupe: "tfp", retenue: null, enAttente: [] });
  });

  it("applies the rule of the day of the operation", () => {
    const ancienne = regle("ancienne", { toutesActivites: true, validTo: "2027-01-01" });
    const nouvelle = regle("nouvelle", { toutesActivites: true, validFrom: "2027-01-01" });
    expect(juger([ancienne, nouvelle], LOGICIEL, {}, "2026-12-31")[0]!.retenue).toBe("ancienne");
    expect(juger([ancienne, nouvelle], LOGICIEL, {}, "2027-01-01")[0]!.retenue).toBe("nouvelle");
  });

  it("two rules of the same rank both met is a fault of the base, never a choice", () => {
    expect(() =>
      juger(
        [regle("a", { toutesActivites: true }), regle("b", { toutesActivites: true })],
        LOGICIEL,
      ),
    ).toThrow(/activite\.regles_en_conflit: a, b/);
  });
});
