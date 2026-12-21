/**
 * Le téléphone de la société est exigé à la création, avec l'indicatif de son pays (décision du
 * dirigeant, 21 décembre 2026). Une seule règle, en base (`telephone_examiner`) : l'écran
 * l'interroge, la porte l'applique. Elle lit ce qui est tapé ou collé, retire l'indicatif et le
 * préfixe national, et rend le numéro au format international ou la raison du refus. Sans
 * téléphone valable, la création entière se défait. La porte ne s'ouvre qu'aux dirigeants et à
 * l'expert, et le changement se journalise.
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

describe("le téléphone de la société", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("chaque pays du référentiel accepte son propre exemple", async () => {
    const db = await pool!.connect();
    try {
      const { rows } = await db.query<{ pays: string; e164: string | null; raison: string }>(
        `select i.pays, x ->> 'e164' as e164, x ->> 'raison' as raison
           from ref.indicatifs_telephoniques i,
                lateral public.telephone_examiner(i.pays, i.exemple) x
          order by i.pays`,
      );
      assert.ok(rows.length >= 21, `${rows.length} pays au référentiel`);
      for (const r of rows) {
        assert.equal(r.raison, null, `${r.pays} : son exemple est refusé (${r.raison})`);
        assert.match(r.e164 ?? "", /^\+[1-9]\d{6,14}$/, r.pays);
      }
    } finally {
      db.release();
    }
  });

  it("se lit tapé ou collé, et dit pourquoi il refuse", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const [moi] = [randomUUID()];
      await personnesDEssai(db, moi, randomUUID());
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [moi]);
      const examiner = async (pays: string, saisie: string) =>
        (await executerRpc(db, {
          depot: "referentiel",
          methode: "examinerTelephone",
          args: [pays, saisie],
        })) as { raison: string | null; e164: string | null };

      for (const saisie of ["20 123 456", "+216 20 123 456", "00216 20-123-456", "21620123456"]) {
        assert.equal((await examiner("TN", saisie)).e164, "+21620123456", saisie);
      }
      // Le préfixe national se retire en France, même collé entre parenthèses…
      assert.equal((await examiner("FR", "06 12 34 56 78")).e164, "+33612345678");
      assert.equal((await examiner("FR", "+33 (0)6 12 34 56 78")).e164, "+33612345678");
      // …mais le 0 fait partie du numéro en Italie et en Côte d'Ivoire.
      assert.equal((await examiner("IT", "06 1234 5678")).e164, "+390612345678");
      assert.equal((await examiner("CI", "07 12 34 56 78")).e164, "+2250712345678");
      // Le Bénin compte 10 chiffres depuis le 30 novembre 2024 : l'ancien numéro ne passe plus.
      assert.equal((await examiner("BJ", "97 12 34 56")).raison, "longueur");

      assert.equal((await examiner("TN", "  ")).raison, "requis");
      assert.equal((await examiner("XX", "20 123 456")).raison, "pays");
      assert.equal((await examiner("TN", "+33 6 12 34 56 78")).raison, "indicatif");
      assert.equal((await examiner("TN", "2012345")).raison, "longueur");
      // Le bloc 6 n'est pas attribué en Tunisie (plan UIT).
      assert.equal((await examiner("TN", "60 123 456")).raison, "debut");
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("est exigé à la création, se pose aux siens, et se journalise", async () => {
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
      const societe = (telephone: unknown) => ({
        depot: "identite",
        methode: "createOrganization",
        args: [
          {
            kind: "pme",
            name: "Atelier d'essai du téléphone",
            jurisdiction: "TN",
            currency: "TND",
            telephone,
          },
        ],
      });
      const refusDe = async (appel: () => Promise<unknown>) => {
        await db.query("savepoint x");
        const refus = await appel()
          .then(() => null)
          .catch((e: unknown) => refusLisible(e));
        await db.query("rollback to savepoint x");
        return refus;
      };

      // Sans téléphone, ou mal formé : rien n'est créé.
      const avant = await db.query(`select count(*)::int as n from organizations_v`);
      assert.equal(
        await refusDe(() => executerRpc(db, societe(undefined))),
        "refus.telephone.pays",
      );
      assert.equal(
        await refusDe(() => executerRpc(db, societe({ pays: "TN", saisie: "" }))),
        "refus.telephone.requis",
      );
      assert.match(
        (await refusDe(() => executerRpc(db, societe({ pays: "TN", saisie: "2012" })))) ?? "",
        /^refus\.telephone\.longueur\b/,
      );
      assert.deepEqual(
        (await db.query(`select count(*)::int as n from organizations_v`)).rows,
        avant.rows,
      );

      const id = (await executerRpc(
        db,
        societe({ pays: "TN", saisie: "+216 71 234 567" }),
      )) as string;
      const lire = async () =>
        (
          await db.query<{ telephone: string | null; telephone_pays: string | null }>(
            `select telephone, telephone_pays from organizations_v where id = $1`,
            [id],
          )
        ).rows[0];
      assert.deepEqual(await lire(), { telephone: "+21671234567", telephone_pays: "TN" });

      // Ses sociétés le portent : les Réglages le montrent, le bandeau s'en va.
      const miennes = (await executerRpc(db, {
        depot: "identite",
        methode: "listMyOrganizations",
        args: [],
      })) as Array<{ id: string; telephone: string | null; telephonePays: string | null }>;
      const la = miennes.find((o) => o.id === id) as
        { telephone: string; telephonePays: string; telephoneAConfirmer: boolean } | undefined;
      assert.equal(la?.telephone, "+21671234567");
      assert.equal(la?.telephonePays, "TN");
      assert.equal(la?.telephoneAConfirmer, false);

      // Le dirigeant le change depuis les Réglages ; un numéro vide ne l'efface pas.
      const poser = (pays: string, saisie: string) =>
        executerRpc(db, {
          depot: "identite",
          methode: "poserTelephone",
          args: [{ tenantId: id, pays, saisie }],
        });
      assert.deepEqual(await poser("FR", "06 12 34 56 78"), {
        id,
        telephone: "+33612345678",
        telephonePays: "FR",
      });
      assert.equal(await refusDe(() => poser("FR", "")), "refus.telephone.requis");
      assert.deepEqual(await lire(), { telephone: "+33612345678", telephone_pays: "FR" });

      await db.query("reset role");
      const { rows: journal } = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where object_id = $1 and action = 'organization.updated' and payload ? 'telephone'`,
        [id],
      );
      // La création, puis le changement : le refus n'écrit rien.
      assert.equal(journal[0]?.n, 2);

      await enPersonne(etranger);
      assert.equal(
        await refusDe(() => poser("TN", "71 234 567")),
        "refus.introuvable.organisation",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });

  it("est obligatoire en base : faute de numéro, l'exemple du pays, à confirmer", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const [moi] = [randomUUID()];
      await personnesDEssai(db, moi, randomUUID());
      const { rows: colonnes } = await db.query<{ column_name: string; is_nullable: string }>(
        `select column_name, is_nullable from information_schema.columns
          where table_schema = 'identity' and table_name = 'organizations'
            and column_name in ('telephone', 'telephone_pays') order by column_name`,
      );
      assert.deepEqual(
        colonnes.map((c) => c.is_nullable),
        ["NO", "NO"],
      );
      await db.query("set local role authenticated");
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [moi]);
      // Un chemin qui ne demande pas le numéro (le dossier ouvert par un cabinet, un jeu d'essai).
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'Dossier sans téléphone', 'autonome', null, 'TN', 'TND') as id`,
      );
      const id = rows[0]!.id;
      const lire = async () =>
        (
          await db.query<{
            telephone: string;
            telephone_pays: string;
            telephone_a_confirmer: boolean;
          }>(
            `select telephone, telephone_pays, telephone_a_confirmer from organizations_v where id = $1`,
            [id],
          )
        ).rows[0];
      const { rows: exemple } = await db.query<{ e164: string }>(
        `select public.telephone_examiner('TN', exemple) ->> 'e164' as e164
           from ref.indicatifs_telephoniques where pays = 'TN'`,
      );
      assert.deepEqual(await lire(), {
        telephone: exemple[0]!.e164,
        telephone_pays: "TN",
        telephone_a_confirmer: true,
      });
      // Le dirigeant donne le vrai numéro : il n'est plus à confirmer.
      await executerRpc(db, {
        depot: "identite",
        methode: "poserTelephone",
        args: [{ tenantId: id, pays: "TN", saisie: "71 234 567" }],
      });
      assert.deepEqual(await lire(), {
        telephone: "+21671234567",
        telephone_pays: "TN",
        telephone_a_confirmer: false,
      });
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
