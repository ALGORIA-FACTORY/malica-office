/**
 * L'amende d'un paiement en espèces (CDPF art. 83 ter) : le seuil, le taux et le minimum viennent du
 * référentiel daté.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-paiement-en-especes-dit-son-amende.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { AmendePourEspeces } from "@malica/socle/ports/repositories";

import { AVANT, BASE_CONFIGUREE, ouvrirLesDossiersATva } from "./dossier-a-tva-d-essai.ts";

describe("un paiement en espèces", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("especes");
  });
  after(() => essais.fermer());

  it("dit l'amende à partir du seuil : 20 %, 2 000 au moins", async () => {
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
  });

  it("la dit à qui choisit les espèces pour un achat, et à lui seul", async () => {
    const s = await essais.monter();
    const amende = (piece: string, moyen = "especes", qui = s.dirigeant) =>
      essais.rpc(
        qui,
        "capture.amendePourEspeces",
        piece,
        moyen,
        AVANT.le,
      ) as Promise<AmendePourEspeces | null>;
    const grande = ["10000.000", "1900.000", "11900.000"] as const;
    const achat = await s.lue({ numero: "FA-1", montants: grande });
    assert.deepEqual(await amende(achat), {
      seuil: "5000.000",
      amende: "2380.000",
      devise: "TND",
      reference: "CDPF, art. 83 ter",
    });
    assert.equal(await amende(achat, "virement"), null, "un virement");
    const petite = await s.lue({
      numero: "FA-2",
      montants: ["1000.000", "190.000", "1190.000"],
    });
    assert.equal(await amende(petite), null, "sous le seuil");
    const vente = await s.lue({ numero: "FV-1", montants: grande, sens: "facture_vente" });
    assert.equal(await amende(vente), null, "une vente");
    const avoir = await s.lue({
      numero: "AV-1",
      titre: "FACTURE D'AVOIR",
      corrige: "FA-1",
      montants: grande,
    });
    assert.equal(await amende(avoir), null, "un avoir");
    const autre = await essais.monter();
    assert.equal(await amende(achat, "especes", autre.dirigeant), null, "une autre société");
  });

  it("compte une facture en devise au cours du jour payé, et se tait sans cours", async () => {
    const s = await essais.monter();
    const achat = await s.lue({
      numero: "FA-EUR",
      montants: ["3500.00", "665.00", "4165.00"],
      devise: "EUR",
    });
    const amende = () =>
      essais.rpc(
        s.dirigeant,
        "capture.amendePourEspeces",
        achat,
        "especes",
        AVANT.le,
      ) as Promise<AmendePourEspeces | null>;
    assert.equal(await amende(), null);
    await essais.rpc(s.expert, "office.saisirLeCoursDeLaPiece", achat, "3.4", 1, null, "3.4");
    assert.equal((await amende())?.amende, "2832.200");
  });
});
