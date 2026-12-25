/**
 * Un fournisseur qui tombe se dit : le lecteur n'a pas répondu, jamais « erreur interne ».
 *
 * Le fournisseur est un vrai serveur HTTP local, qui répond ce qu'on lui demande.
 */
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, afterEach, before, describe, it } from "node:test";

import { codeDeLecture } from "@malica/socle/issue-de-lecture";

import { PanneFournisseur, qualifierEchec } from "../../fabrique/travaux-execution.ts";
import { chaineDeBanc } from "./designation.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { relever, runVisionRead } from "./vision.ts";

const CLES = ["OCR_URL", "QWEN_API_KEY", "QWEN_BASE_URL"] as const;

describe("la panne d'un fournisseur se dit", () => {
  const avant = new Map(CLES.map((c) => [c, process.env[c]]));
  let fournisseur: Server;
  let adresse = "";
  let reponse: { statut: number; corps: string } = { statut: 500, corps: "" };
  let appels = 0;

  before(async () => {
    fournisseur = createServer((req, res) => {
      appels += 1;
      req.resume();
      req.on("end", () => {
        res.writeHead(reponse.statut, { "Content-Type": "application/json" });
        res.end(reponse.corps);
      });
    }).listen(0, "127.0.0.1");
    await new Promise((r) => fournisseur.once("listening", r));
    adresse = `http://127.0.0.1:${(fournisseur.address() as AddressInfo).port}`;
    delete process.env["OCR_URL"];
    process.env["QWEN_API_KEY"] = "cle-d-essai";
  });
  afterEach(() => {
    appels = 0;
  });
  after(async () => {
    await new Promise((r) => fournisseur.close(r));
    for (const [c, v] of avant)
      if (v === undefined) delete process.env[c];
      else process.env[c] = v;
  });

  const echecDuReleve = async (url: string): Promise<unknown> => {
    process.env["QWEN_BASE_URL"] = url;
    return relever({
      dataUrl: "data:image/png;base64,AA==",
      mime: "image/png",
      cote: 1600,
      envoi: porteDEnvoi("texte_et_image"),
    }).then(
      () => assert.fail("la lecture devait échouer"),
      (e: unknown) => e,
    );
  };
  const code = (e: unknown) => codeDeLecture((e as Error).message);

  it("le modèle de vision répond 500 : le lecteur n'a pas répondu, et la file rejoue", async () => {
    reponse = { statut: 500, corps: "{}" };
    const e = await echecDuReleve(adresse);
    assert.equal(appels, 3);
    assert.equal(code(e), "lecture.lecteur_indisponible");
    assert.equal(qualifierEchec(e), "panne_fournisseur");
  });

  it("le modèle de vision est injoignable : la même panne", async () => {
    // Le port 1 n'écoute pas : la connexion est refusée, sans aucun réseau extérieur.
    const e = await echecDuReleve("http://127.0.0.1:1");
    assert.equal(code(e), "lecture.lecteur_indisponible");
    assert.equal(qualifierEchec(e), "panne_fournisseur");
  });

  it("il répond, sans avoir trouvé un mot : la page est muette, pas le lecteur absent", async () => {
    reponse = {
      statut: 200,
      corps: JSON.stringify({ output: { choices: [{ message: { content: [{ text: "" }] } }] } }),
    };
    const e = await echecDuReleve(adresse);
    assert.equal(code(e), "lecture.page_muette");
    assert.equal(qualifierEchec(e), "panne_fournisseur");
  });

  it("une requête refusée (400) reste une erreur de notre côté : jamais « pas répondu »", async () => {
    reponse = { statut: 400, corps: "{}" };
    const e = await echecDuReleve(adresse);
    assert.equal(appels, 1);
    assert.equal(code(e), null);
    assert.equal(qualifierEchec(e), "erreur_technique");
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
