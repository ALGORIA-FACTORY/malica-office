/**
 * L'identifiant unique RNE se donne à l'inscription, facultatif (décision du dirigeant,
 * 12 décembre 2026). La porte ne refuse jamais une saisie : elle tire le noyau de ce qui est
 * tapé, avertit d'un format sans noyau (rien ne s'écrit) ou d'une lettre que la règle ne
 * retrouve pas (l'écriture reste, la lecture ne s'en servira pas). Elle ne s'ouvre qu'aux
 * dirigeants et à l'expert, et l'écriture se journalise. Le matricule n'est pas touché.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "./personne-d-essai.ts";
import { refusLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("l'identifiant unique RNE", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("se pose à la création, avertit sans bloquer, et reste aux siens", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const [moi, etranger] = [randomUUID(), randomUUID()];
      await personnesDEssai(db, moi, etranger);
      const enPersonne = async (qui: string) => {
        await db.query("reset role");
        await db.query("set local role authenticated");
        await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
      };
      await enPersonne(moi);
      // La lettre de 1958330 est V par la règle du pack d'essai (poids 7..1, modulo 23).
      const id = (await executerRpc(db, {
        depot: "identite",
        methode: "createOrganization",
        args: [
          {
            kind: "pme",
            name: "Atelier d'essai de l'identifiant",
            jurisdiction: "TN",
            telephone: { pays: "TN", saisie: "71 000 000" },
            currency: "TND",
            identifiantUnique: " 1958330 v / A . M - 000 ",
          },
        ],
      })) as string;
      const lire = async () =>
        (
          await db.query<{ identifiant_unique: string | null; legal_id: string | null }>(
            `select identifiant_unique, legal_id from organizations_v where id = $1`,
            [id],
          )
        ).rows[0];
      assert.deepEqual(await lire(), { identifiant_unique: "1958330V", legal_id: null });

      const poser = async (valeur: string | null) =>
        (
          await db.query<{
            r: { identifiant_unique: string | null; avertissement: string | null };
          }>(`select public.organisation_identifiant_unique_poser($1, $2) as r`, [id, valeur])
        ).rows[0]!.r;

      // Sans lettre, pas de noyau : rien ne s'écrit, et la porte le dit.
      assert.deepEqual(await poser("1958330"), {
        id,
        identifiant_unique: "1958330V",
        avertissement: "format",
      });
      assert.equal((await lire())?.identifiant_unique, "1958330V");

      // Une lettre discordante s'enregistre et le dit.
      assert.deepEqual(await poser("1958330W"), {
        id,
        identifiant_unique: "1958330W",
        avertissement: "lettre",
      });

      // Vide : l'identifiant s'efface.
      assert.deepEqual(await poser("  "), { id, identifiant_unique: null, avertissement: null });
      assert.equal((await lire())?.identifiant_unique, null);

      // Pas d'unicité : deux sociétés peuvent porter la même saisie sans que rien ne refuse.
      await poser("1958330V");

      await db.query("reset role");
      const { rows: journal } = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where object_id = $1 and action = 'organization.updated' and payload ? 'identifiant_unique'`,
        [id],
      );
      // La création, la lettre, l'effacement, la reprise : l'avertissement de format n'écrit rien.
      assert.equal(journal[0]?.n, 4);

      await enPersonne(etranger);
      await db.query("savepoint x");
      const refus = await db
        .query("select public.organisation_identifiant_unique_poser($1, '1958330V')", [id])
        .then(() => null)
        .catch((e: unknown) => refusLisible(e));
      await db.query("rollback to savepoint x");
      assert.equal(refus, "refus.introuvable.organisation");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
