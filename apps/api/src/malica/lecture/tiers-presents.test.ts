/** Le désignateur ne reçoit que les tiers dont un mot est sur la pièce (`tiers-presents.ts`). */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { chaineDeBanc } from "./designation.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { aUneLettrePres, tiersPresents } from "./tiers-presents.ts";
import type { PageToken } from "./token-plan.ts";
import { runVisionRead } from "./vision.ts";

const FORMES = new Set(["societe", "sarl", "suarl", "sa"]);
const plan = (texte: string): PageToken[] =>
  texte.split(" ").map((text, ordinal) => ({
    page: 1,
    ordinal,
    text,
    x0: 0.1,
    y0: 0.1,
    x1: 0.2,
    y1: 0.12,
  }));
const tiers = (...noms: Array<string | [string, string]>) =>
  noms.map((n, i) => {
    const [raisonSociale, identifiantFiscal] = typeof n === "string" ? [n, null] : n;
    return { code: `F${i}`, raisonSociale, identifiantFiscal, nature: "fournisseur" };
  });
const gardes = (piece: string, ...noms: Array<string | [string, string]>) =>
  tiersPresents(tiers(...noms), plan(piece), FORMES).map((x) => x.raisonSociale);

describe("les tiers présents sur la pièce", () => {
  it("un nom abîmé par le relevé reste reconnu", () => {
    assert.deepEqual(gardes("REAM OPTI facture 12", "DREAM OPTIC", "ATLAS TRANSPORT"), [
      "DREAM OPTIC",
    ]);
    assert.deepEqual(gardes("Hôtel ÉTOILE-DU-SUD", "Etoile du Sud"), ["Etoile du Sud"]);
    assert.deepEqual(gardes("شركة الأفق للتجارة", "الافق"), ["الافق"]);
  });

  it("la forme juridique ne suffit pas, un petit mot non plus", () => {
    assert.deepEqual(
      gardes("SOCIÉTÉ ATLAS SARL de Sfax", "Société Baraka SARL", "Fils de Ali"),
      [],
    );
  });

  it("un sigle court se reconnaît à l'identique seulement", () => {
    assert.deepEqual(gardes("STB agence", "STB", "SNB"), ["STB"]);
  });

  it("le matricule imprimé suffit, collé ou en morceaux", () => {
    const x: [string, string] = ["Nom illisible", "1234567A/M/000"];
    assert.deepEqual(gardes("MF 1234567/A/M/000", x), [x[0]]);
    assert.deepEqual(gardes("MF 1234 567 A", x), [x[0]]);
    assert.deepEqual(gardes("MF 7654321", x), []);
  });

  it("à une lettre près : ajoutée, ôtée, changée, jamais deux", () => {
    for (const [a, b] of [
      ["dream", "ream"],
      ["optic", "opti"],
      ["atlas", "atlos"],
      ["atlas", "atlas"],
      ["atlas", "altlas"],
    ] as const) {
      assert.equal(aUneLettrePres(a, b), true, `${a}/${b}`);
      assert.equal(aUneLettrePres(b, a), true, `${b}/${a}`);
    }
    for (const [a, b] of [
      ["atlas", "altas"],
      ["atlas", "las"],
      ["dream", "cream1"],
    ] as const)
      assert.equal(aUneLettrePres(a, b), false, `${a}/${b}`);
  });

  it("l'invite ne porte que les tiers de la pièce", async () => {
    let invite = "";
    await runVisionRead({
      dataUrl: "data:,",
      tokens: plan("REAM OPTI TOTAL 12,000"),
      taxCodes: [],
      tiers: tiers("DREAM OPTIC", "ATLAS TRANSPORT", "Société Baraka SARL"),
      formesJuridiques: FORMES,
      envoi: porteDEnvoi("texte"),
      designation: {
        chaine: async () => chaineDeBanc("anthropic", "claude-sonnet-5-5"),
        appeler: async (_m, i) => {
          invite = i.user;
          return { answer: "{}", tokensIn: 1, tokensOut: 1, latencyMs: 1 };
        },
      },
    });
    assert.match(invite, /F0 — DREAM OPTIC/);
    assert.doesNotMatch(invite, /ATLAS|Baraka/);
  });
});
