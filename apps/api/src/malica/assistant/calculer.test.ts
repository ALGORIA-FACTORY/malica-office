/**
 * L'outil `calculer` : le moteur du Socle calcule, et le modèle n'y fait entrer
 * aucun nombre à lui. Pur : aucune base, aucun réseau.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { AppelApi } from "../appel-local.ts";
import { executerOutil, type ContexteDesOutils } from "./outils.ts";

const ctx = (admis: string[]): ContexteDesOutils => ({
  api: {
    rpc: async () => {
      throw new Error("un calcul ne lit rien");
    },
    contenu: async () => {
      throw new Error("un calcul ne lit rien");
    },
  } satisfies AppelApi,
  tenantId: "11111111-1111-4111-8111-111111111111",
  locale: "fr",
  organisation: { jurisdiction: "TN", currency: "TND" },
  aujourdhui: "2026-11-11",
  conseil: async () => {
    throw new Error("un calcul ne consulte pas le droit");
  },
  idProposition: () => "p",
  nombresAdmis: () => new Set(admis),
});

describe("conseil_fiscal quand l'article n'a pas de version ce jour-là", () => {
  it("dit la lacune et remet les textes en vigueur, sans inviter à répondre de mémoire", async () => {
    const r = await executerOutil(
      {
        ...ctx([]),
        repondreSansTexte: true,
        conseil: async () =>
          ({
            refus: true,
            horsCorpus: true,
            reponse: "Je ne trouve pas le texte en vigueur.",
            enVigueurAu: "2024-06-30",
            coutUsd: 0,
            textesRemis: [
              {
                corpus: "LF-ESSAI",
                numero: "3",
                code: null,
                validFrom: "2024-01-01",
                titre: "Loi d'essai, article 3",
                texte: "La règle d'essai.",
              },
            ],
          }) as unknown as Awaited<ReturnType<ContexteDesOutils["conseil"]>>,
      },
      "conseil_fiscal",
      { question: "Quelle règle d'essai ?", date_effet: "2024-06-30" },
    );
    assert.ok(r.ok);
    assert.equal(r.sources.length, 2);
    assert.match(r.sources[0]!.texte, /Je ne trouve pas le texte en vigueur/);
    assert.doesNotMatch(r.sources[0]!.texte, /de mémoire/);
    assert.equal(r.sources[1]!.cle, "malica:article:LF-ESSAI:3@2024-01-01");
  });
});

describe("l'outil calculer", () => {
  it("rend le résultat exact comme une source, sur les nombres de la personne", async () => {
    const r = await executerOutil(ctx(["17", "2450"]), "calculer", {
      expression: "2450 * 17 / 100",
    });
    assert.ok(r.ok);
    assert.equal(r.sources.length, 1);
    assert.equal(r.sources[0]!.genre, "calcul");
    assert.match(r.sources[0]!.texte, /Résultat exact : 416,5/);
  });

  it("refuse un nombre que ni la personne ni un outil n'a donné", async () => {
    // Un taux sorti de la mémoire du modèle ne ressort pas « sourcé » par le calcul.
    const r = await executerOutil(ctx(["1200"]), "calculer", { expression: "1200 * 19 / 100" });
    assert.ok(!r.ok);
    assert.match(r.erreur, /emploie 19/);
    const { nombresAdmis: _, ...nu } = ctx([]);
    const sans = await executerOutil(nu, "calculer", { expression: "2 + 2" });
    assert.ok(!sans.ok, "sans nombres admis, rien n'entre");
  });

  it("applique un plancher, et n'y laisse entrer aucun nombre étranger", async () => {
    const expression = "max(1000 ; 2 % * 30000)";
    const r = await executerOutil(ctx(["1000", "2", "30000"]), "calculer", { expression });
    assert.ok(r.ok);
    assert.match(r.sources[0]!.texte, /Résultat exact : 1000/);
    assert.equal(
      r.sources[0]!.extrait,
      "1\u202f000 ≥ 2 % × 30\u202f000 : 1\u202f000",
      "la personne ne lit aucune fonction du calculateur",
    );
    assert.match(r.sources[0]!.texte, /^Comparaison : 1000 ≥ 2 % × 30000$/m);
    assert.doesNotMatch(r.sources[0]!.texte, /max\(/, "le modèle recopie ce qu'il lit");
    const sans = await executerOutil(ctx(["2", "30000"]), "calculer", { expression });
    assert.ok(!sans.ok && /emploie 1000/.test(sans.erreur));
  });

  it("rend un seuil comme il se lit : la comparaison, puis l'opération retenue", async () => {
    const au = async (jours: string) => {
      const r = await executerOutil(ctx([jours, "60", "12000", "3"]), "calculer", {
        expression: `si(${jours} > 60 ; 12000 * 3 % ; 0)`,
      });
      assert.ok(r.ok);
      return r.sources[0]!.texte;
    };
    assert.equal(
      await au("65"),
      "Comparaison : 65 > 60\nOpération : 12000 × 3 %\nRésultat exact : 360",
    );
    assert.equal(await au("60"), "Comparaison : 60 ≤ 60\nRésultat exact : 0");
  });

  it("dit qu'une opération est illisible ou impossible, sans lever", async () => {
    for (const expression of ["", "A2*(1+B2)", "process.exit(1)", "2 +"]) {
      const r = await executerOutil(ctx([]), "calculer", { expression });
      assert.ok(!r.ok && /illisible/.test(r.erreur), expression);
    }
    const r = await executerOutil(ctx(["5", "2"]), "calculer", { expression: "5 / (2 - 2)" });
    assert.ok(!r.ok && /zéro/.test(r.erreur));
  });
});
