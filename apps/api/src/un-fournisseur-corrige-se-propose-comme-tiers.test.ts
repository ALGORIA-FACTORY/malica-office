/**
 * Un fournisseur corrigé au crayon se propose comme tiers de son dossier (décision du 4 décembre
 * 2026 : les corrections des utilisateurs apprennent au moteur, par le fichier des tiers).
 *
 * Proposé : un achat lu avec le matricule de l'émetteur, dont une personne a dit le nom. Pas
 * proposé : sans nom dit, sur une vente, ou quand un tiers du dossier porte déjà ce matricule
 * (écrit autrement). Rien ne s'écrit : la proposition préremplit le formulaire du comptable.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-fournisseur-corrige-se-propose-comme-tiers.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { TiersSuggere } from "@malica/socle/ports/repositories";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { lireLaPieceDEssai } from "./lecture-d-essai.ts";

describe(
  "un fournisseur corrigé au crayon se propose comme tiers",
  { skip: !BASE_CONFIGUREE },
  () => {
    let s: SocieteDEssai;
    before(async () => {
      s = await monterUneSociete(`tiers-suggeres-${Date.now()}`);
    });
    after(async () => {
      await s?.fermer();
      await fermerLePool();
    });

    const achatLu = async (matricule: string, kind = "facture_achat") => {
      const id = await s.deposer("bilel", "entite");
      await sousIdentiteDuServeur(s.gens.bilel.id, (db) =>
        lireLaPieceDEssai(db, id, {
          document_kind: kind,
          references: { matricule_fiscal: matricule },
        }),
      );
      return id;
    };
    const suggeres = async () =>
      (await s.fait("expert", "tiers.suggeres", s.pme)) as TiersSuggere[];

    it("propose le fournisseur nommé au crayon, une fois, avec ses pièces envoyées", async () => {
      const a = await achatLu("1234567A/A/M/000");
      const b = await achatLu("1234567A/A/M/000");
      const c = await achatLu("7654321B/A/M/000"); // lu, jamais nommé par personne
      for (const id of [a, b])
        await s.fait("bilel", "capture.preciser", id, "issuer", "Papeterie El Kiteb");
      const vente = await achatLu("1111111C/A/M/000", "facture_vente");
      await s.fait("bilel", "capture.preciser", vente, "issuer", "Une vente");
      // La comptabilité ne voit que ce qu'on lui envoie : la pièce gardée ne se propose pas.
      const gardee = await achatLu("2222222D/A/M/000");
      await s.fait("bilel", "capture.preciser", gardee, "issuer", "Pas encore envoyée");
      for (const id of [a, b, c, vente]) await s.fait("bilel", "collab.envoyer", id);

      const r = await suggeres();
      assert.deepEqual(
        r.map((x) => [x.raisonSociale, x.identifiantFiscal, x.pieces]),
        [["Papeterie El Kiteb", "1234567A/A/M/000", 2]],
      );
    });

    it("ne propose plus un fournisseur que le fichier porte, même écrit autrement", async () => {
      await s.fait("expert", "tiers.creer", {
        tenantId: s.pme,
        nature: "fournisseur",
        code: "F-KITEB",
        raisonSociale: "Papeterie El Kiteb",
        compteCollectif: "401",
        identifiantFiscal: "1234567 a/a/m/000",
      });
      assert.deepEqual(await suggeres(), []);
    });
  },
);
