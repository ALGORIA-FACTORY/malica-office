/**
 * Une demande en attente se retire quand celui qui l'a faite décide autrement.
 *
 * Une demande (rappel, suppression) porte sur la pièce telle qu'elle a été
 * transmise. Gardée, reprise, renvoyée ou transmise de nouveau, la pièce repart
 * sans demande, et une demande se refait si elle est encore voulue. Les faits
 * restent tous au registre (R7) : la clôture s'ajoute, rien ne se réécrit.
 *
 *   node --experimental-strip-types --test src/une-demande-ne-survit-pas-a-la-decision.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  type Personne,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

const OBJETS = ["suppression", "rappel"] as const;

describe(
  "une demande ne survit pas à la décision de son auteur",
  {
    skip: !BASE_CONFIGUREE,
  },
  () => {
    let s: SocieteDEssai;

    before(async () => {
      s = await monterUneSociete(`decision-${Date.now()}`);
    });

    after(async () => {
      try {
        await s?.fermer();
      } finally {
        await fermerLePool();
      }
    });

    /** Une pièce lue du dirigeant, transmise au comptable. */
    const transmise = async () => {
      const id = await s.deposer("amel", "entite");
      await s.lire("amel", id);
      await s.fait("amel", "collab.envoyer", id);
      return id;
    };
    const retourner = (qui: Personne, id: string) =>
      s.fait(qui, "supervision.retourner", {
        pieceId: id,
        motifId: s.motifs["hors_exercice"],
        note: "La date ?",
      });
    const demander = (qui: Personne, id: string, objet: string) =>
      s.fait(qui, "collab.demanderSurPiece", id, objet, "Pièce en double.");
    const accorder = (qui: Personne, id: string, objet: string) =>
      s.fait(qui, "collab.repondreSurPiece", id, objet, true, null);
    const existe = async (id: string) =>
      (await s.admin.query(`select 1 from capture.pieces where id = $1`, [id])).rowCount === 1;
    const faits = async (id: string, objet: string) =>
      (
        await s.admin.query<{ fait: string }>(
          `select fait from collab.demandes_sur_piece
          where piece_id = $1 and objet = $2 order by created_at, id`,
          [id, objet],
        )
      ).rows.map((r) => r.fait);

    /** La demande est close, l'ancienne ne s'accorde plus, une nouvelle se fait et s'accorde. */
    const repartSansDemande = async (id: string, objet: (typeof OBJETS)[number]) => {
      assert.deepEqual(await faits(id, objet), ["demandee", "retiree"]);
      await assert.rejects(accorder("expert", id, objet), /refus\.piece\.aucune_demande/);
      assert.ok(await existe(id), "la pièce est toujours là");
      await demander("amel", id, objet);
      await accorder("expert", id, objet);
      assert.equal(await existe(id), objet === "rappel");
    };

    for (const objet of OBJETS) {
      it(`${objet} : retournée, gardée, puis transmise de nouveau`, async () => {
        const id = await transmise();
        await demander("amel", id, objet);
        await retourner("expert", id);
        await s.fait("amel", "collab.garderPiece", id);
        assert.deepEqual(await faits(id, objet), ["demandee", "retiree"]);
        await s.fait("amel", "collab.envoyer", id);
        await repartSansDemande(id, objet);
      });

      it(`${objet} : retournée, puis renvoyée`, async () => {
        const id = await transmise();
        await demander("amel", id, objet);
        await retourner("expert", id);
        await s.fait("amel", "capture.renvoyer", id);
        await repartSansDemande(id, objet);
      });
    }

    it("un retour seul ne décide de rien : la demande attend encore, et s'accorde", async () => {
      const id = await transmise();
      await demander("amel", id, "suppression");
      await retourner("expert", id);
      assert.deepEqual(await faits(id, "suppression"), ["demandee"]);
      await accorder("expert", id, "suppression");
      assert.equal(await existe(id), false);
    });

    it("un rappel accordé clôt une seule fois la suppression en attente", async () => {
      const id = await transmise();
      await demander("amel", id, "suppression");
      await demander("amel", id, "rappel");
      await accorder("expert", id, "rappel");
      assert.deepEqual(await faits(id, "suppression"), ["demandee", "retiree"]);
      assert.deepEqual(await faits(id, "rappel"), ["demandee", "accordee"]);
    });

    it("le siège : retournée par le propriétaire, puis envoyée de nouveau", async () => {
      const id = await s.deposer("sami", "entite");
      await s.lire("sami", id);
      await s.fait("sami", "collab.envoyer", id);
      await demander("sami", id, "suppression");
      await retourner("amel", id);
      await s.fait("sami", "collab.envoyer", id);
      assert.deepEqual(await faits(id, "suppression"), ["demandee", "retiree"]);
      await assert.rejects(accorder("amel", id, "suppression"));
      assert.ok(await existe(id), "la pièce est toujours là");
    });
  },
);
