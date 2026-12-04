/**
 * L'écran n'offre que la portée que la base accepte (recette H-19, 4 décembre 2026).
 *
 * L'assistante affectée à un dossier voyait « Pour ce dossier » sur la
 * déclaration de TVA, la règle de change et les réglages comptables ; au
 * clic, la base refusait (`refus.tva.affectation.droits`). La base réserve la
 * portée « dossier » à l'expert et au collaborateur affecté
 * (`app.peut_arreter_le_parametrage` → `app.supervise_le_dossier`). L'écran
 * lui pose désormais la question par `acces.peutArreterLeParametrage` : la
 * même règle, sans copie.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une
 * transaction ANNULÉE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test --test-concurrency=1 src/l-ecran-n-offre-que-la-portee-que-la-base-accepte.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { enPersonne, monterLeMondeDesNotes, rpc } from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("l'écran n'offre que la portée que la base accepte", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("dossier : l'expert et le collaborateur affecté ; cabinet : l'expert seul", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const [affecte, libre, assistante] = [1, 2, 3].map(() => randomUUID()) as [
        string,
        string,
        string,
      ];
      await personnesDEssai(db, affecte, libre, assistante);
      for (const [qui, role] of [
        [affecte, "collaborateur"],
        [libre, "collaborateur"],
        [assistante, "assistant"],
      ] as const) {
        await db.query(
          "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
          [m.cabinet, qui, role],
        );
      }
      // Un dossier n'a qu'une affectation active à la fois (`assignments_active_uq`).
      const affecter = async (qui: string) => {
        await db.query(
          "update collab.assignments set active = false where cabinet_tenant_id = $1 and client_tenant_id = $2 and active",
          [m.cabinet, m.client],
        );
        await db.query(
          `insert into collab.assignments (cabinet_tenant_id, client_tenant_id, collaborator_id, decided_by)
           values ($1, $2, $3, $4)`,
          [m.cabinet, m.client, qui, m.expert],
        );
      };
      await affecter(affecte);

      const peut = async (qui: string) => {
        await enPersonne(db, qui);
        const dossier = await rpc<boolean>(db, "acces", "peutArreterLeParametrage", [
          m.cabinet,
          "dossier",
          m.client,
        ]);
        const cabinet = await rpc<boolean>(db, "acces", "peutArreterLeParametrage", [
          m.cabinet,
          "cabinet",
          m.cabinet,
        ]);
        await db.query("reset role");
        return { dossier, cabinet };
      };

      assert.deepEqual(await peut(m.expert), { dossier: true, cabinet: true }, "l'expert");
      assert.deepEqual(
        await peut(affecte),
        { dossier: true, cabinet: false },
        "le collaborateur affecté",
      );
      assert.deepEqual(
        await peut(libre),
        { dossier: false, cabinet: false },
        "le collaborateur non affecté",
      );
      await affecter(assistante);
      assert.deepEqual(
        await peut(assistante),
        { dossier: false, cabinet: false },
        "l'assistante, même affectée",
      );
      assert.deepEqual(
        await peut(m.intrus),
        { dossier: false, cabinet: false },
        "une personne hors de la comptabilité",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
