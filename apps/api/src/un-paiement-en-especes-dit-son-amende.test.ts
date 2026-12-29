/**
 * L'amende d'un paiement en espèces (CDPF art. 83 ter) : le seuil, le taux et le minimum viennent du
 * référentiel daté.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-paiement-en-especes-dit-son-amende.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

describe("un paiement en espèces", { skip: !BASE_CONFIGUREE }, () => {
  it("dit l'amende à partir du seuil : 20 %, 2 000 au moins", async () => {
    const essais = await ouvrirLesDossiersATva("especes");
    try {
      const s = await essais.monter();
      const amende = async (montant: number, jour = "2026-05-04") =>
        (
          await essais.admin.query<{ seuil: string; amende: string }>(
            `select trim_scale(seuil)::text as seuil, trim_scale(amende)::text as amende
               from app.amende_pour_especes($1, $2, $3)`,
            [s.pme, montant, jour],
          )
        ).rows;
      assert.deepEqual(await amende(4999.999), []);
      assert.deepEqual(await amende(5000), [{ seuil: "5000", amende: "2000" }]);
      assert.deepEqual(await amende(12000), [{ seuil: "5000", amende: "2400" }]);
      assert.deepEqual(await amende(12000, "2022-12-31"), [], "avant la loi");
    } finally {
      await essais.fermer();
    }
  });
});
