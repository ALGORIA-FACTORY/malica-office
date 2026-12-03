/**
 * Un dossier étranger se refuse, sans panne (recette D du 3 décembre 2026, D-07).
 *
 * Un cabinet qui ouvrait l'adresse du dossier d'une autre société (`/cabinet/dossier/<id>`)
 * recevait deux réponses 500 « erreur interne » de `charges.questions` : la devise du dossier,
 * introuvable pour lui, levait une `Error` sans clé. Rien ne fuyait, mais une panne n'est pas un
 * refus : le serveur dit désormais `refus.introuvable.dossier` (404), comme la bibliothèque.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-dossier-etranger-se-refuse-sans-panne.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { creerCompte } from "./auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { introuvableLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);
const NEANT = "00000000-0000-4000-8000-000000000000";

describe("un dossier étranger se refuse sans panne", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `etranger-${Date.now()}`;
  let intrus = "";
  let etrangere = "";

  before(async () => {
    const proprietaire = await creerCompte(`${marque}-a@essai.local`, "MotDePasseTresLong2026!");
    const autre = await creerCompte(`${marque}-b@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(proprietaire && autre);
    intrus = autre.id;
    etrangere = await sousIdentiteDuServeur(proprietaire.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', null, 'TN', 'TND') as id`,
        [`ESSAI ETRANGERE ${marque}`],
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await fermerLePool();
  });

  for (const methode of ["questions", "articles"] as const) {
    it(`charges.${methode} : le dossier d'une autre société, ou qui n'existe pas, est introuvable`, async () => {
      for (const tenant of [etrangere, NEANT]) {
        const args = methode === "questions" ? [tenant] : [tenant, "2020-01", "2030-12"];
        await assert.rejects(
          sousIdentiteDuServeur(intrus, (db) =>
            executerRpc(db, { depot: "charges", methode, args }, "serveur"),
          ),
          (e: unknown) => {
            assert.equal(introuvableLisible(e), "refus.introuvable.dossier");
            return true;
          },
        );
      }
    });
  }
});
