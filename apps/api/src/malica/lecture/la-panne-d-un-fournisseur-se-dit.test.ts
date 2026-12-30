/**
 * Un fournisseur qui tombe se dit : le lecteur n'a pas répondu, jamais « erreur interne ».
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { codeDeLecture } from "@malica/socle/issue-de-lecture";

import { PanneFournisseur, qualifierEchec } from "../../fabrique/travaux-execution.ts";
import { chaineDeBanc } from "./designation.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { googleDEssai } from "./lectures-d-essai.ts";
import { relever, runVisionRead } from "./vision.ts";

describe("la panne d'un fournisseur se dit", () => {
  const avant = process.env["OCR_URL"];
  before(() => {
    delete process.env["OCR_URL"];
  });
  after(() => {
    if (avant !== undefined) process.env["OCR_URL"] = avant;
  });
  const code = (e: unknown) => codeDeLecture((e as Error).message);

  it("Google tombe, et notre lecteur n'est pas là : le lecteur n'a pas répondu, la file rejoue", async () => {
    let appels = 0;
    const e = await relever({
      dataUrl: "data:image/png;base64,AA==",
      mime: "image/png",
      cote: 1600,
      envoi: porteDEnvoi("texte_et_image"),
      google: googleDEssai(async () => {
        appels += 1;
        throw new PanneFournisseur("lecture.lecteur_indisponible : Google 500");
      }),
    }).then(
      () => assert.fail("la lecture devait échouer"),
      (x: unknown) => x,
    );
    assert.equal(appels, 1, "une page réservée ne part qu'une fois");
    assert.equal(code(e), "lecture.lecteur_indisponible");
    assert.equal(qualifierEchec(e), "panne_fournisseur");
  });

  it("tous les désignateurs en panne : le lecteur n'a pas répondu", async () => {
    const e = await runVisionRead({
      dataUrl: "data:,",
      tokens: [{ page: 1, ordinal: 0, text: "ATLAS", x0: 0.1, y0: 0.1, x1: 0.2, y1: 0.12 }],
      taxCodes: [],
      envoi: porteDEnvoi("texte_et_image"),
      designation: {
        chaine: async () => chaineDeBanc("anthropic", "claude-haiku-5-5"),
        appeler: async () => {
          throw new PanneFournisseur("Anthropic 529 : surcharge");
        },
      },
    }).then(
      () => assert.fail("la lecture devait échouer"),
      (x: unknown) => x,
    );
    assert.equal(code(e), "lecture.lecteur_indisponible");
    assert.equal(qualifierEchec(e), "panne_fournisseur");
  });
});
