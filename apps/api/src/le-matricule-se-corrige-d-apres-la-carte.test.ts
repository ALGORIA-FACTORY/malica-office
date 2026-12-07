/**
 * Le matricule se corrige d'après la carte (« Régime d'imposition », 7 décembre 2026) :
 * `organisation_corriger_matricule`, par le dépôt `identite.corrigerMatricule`.
 *
 * - le dirigeant corrige tant que la société n'a reçu aucune pièce, la carte mise à part ;
 *   après, il est renvoyé à sa comptabilité ;
 * - l'expert mandaté corrige par la règle du cabinet (figé dès la première pièce) ;
 * - le format, la lettre de contrôle (qui avertit au pack TN), le doublon, la carte d'une
 *   autre société et l'étranger sont refusés ou dits ;
 * - chaque correction est journalisée : avant, après, la carte.
 */
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "./personne-d-essai.ts";
import { refusLisible } from "./refus.ts";
import { executerRpc } from "./rpc.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Corrige {
  legalId: string;
  avant: string | null;
  change: boolean;
  avertissement: string | null;
}

describe("identite.corrigerMatricule", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le dirigeant avant les pièces, l'expert mandaté, et les refus", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const [expert, dirigeant, etranger] = [randomUUID(), randomUUID(), randomUUID()];
      await personnesDEssai(db, expert, dirigeant, etranger);

      /** Un matricule au format du pack, sa lettre calculée par la règle du pack (ou faussée). */
      const matricule = async (lettreFausse = false) => {
        const chiffres = String(randomInt(1_000_000, 9_999_999));
        const { rows } = await db.query<{ attendue: string }>(
          `select attendue from app.lettre_de_controle_du_matricule('TN', $1 || 'A')`,
          [chiffres],
        );
        const bonne = rows[0]!.attendue;
        const lettre = lettreFausse ? (bonne === "A" ? "B" : "A") : bonne;
        return `${chiffres}${lettre}/A/M/000`;
      };
      const org = async (kind: string, legalId: string | null) =>
        (
          await db.query<{ id: string }>(
            `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id)
             values ($1, 'Essai correction ' || $1, 'TN', 'TND', $2) returning id`,
            [kind, legalId],
          )
        ).rows[0]!.id;
      const piece = async (tenant: string, kind: string | null) =>
        (
          await db.query<{ id: string }>(
            `insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key,
                                         created_by, document_kind)
             values ($1, 'personnel', 'photo', 'essai/carte', $2, $3, $4) returning id`,
            [tenant, `correction-${randomUUID()}`, dirigeant, kind],
          )
        ).rows[0]!.id;

      const inscrit = await matricule();
      const cabinet = await org("cabinet", null);
      const pme = await org("pme", inscrit);
      const autre = await org("pme", await matricule());
      await db.query(
        `insert into identity.memberships (tenant_id, user_id, role)
         values ($1, $2, 'expert'), ($3, $4, 'dirigeant'), ($5, $6, 'dirigeant')`,
        [cabinet, expert, pme, dirigeant, autre, etranger],
      );
      await db.query(
        `insert into identity.engagements (pme_org_id, cabinet_org_id, status, starts_on)
         values ($1, $2, 'actif', date '2026-01-01')`,
        [pme, cabinet],
      );

      const corriger = async (qui: string, mf: string, pieceId: string | null = null) => {
        await db.query("reset role");
        await db.query("set local role authenticated");
        await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
        await db.query("savepoint correction");
        try {
          const r = (await executerRpc(db, {
            depot: "identite",
            methode: "corrigerMatricule",
            args: [{ tenantId: pme, matricule: mf, pieceId }],
          })) as Corrige;
          await db.query("release savepoint correction");
          return r;
        } catch (e) {
          await db.query("rollback to savepoint correction");
          return refusLisible(e);
        } finally {
          await db.query("reset role");
        }
      };
      const legalId = async () =>
        (
          await db.query<{ legal_id: string | null }>(
            `select legal_id from identity.organizations where id = $1`,
            [pme],
          )
        ).rows[0]!.legal_id;

      // L'étranger ne touche pas la société ; le format du pack est exigé.
      assert.equal(await corriger(etranger, await matricule()), "refus.introuvable.organisation");
      assert.match(String(await corriger(dirigeant, "1234567")), /^refus\.identifiant\.invalide/);

      // L'expert mandaté, avant toute pièce : la règle du cabinet le laisse corriger.
      const parLExpert = await matricule();
      const r1 = (await corriger(expert, parLExpert)) as Corrige;
      assert.equal(r1.change, true);
      assert.equal(r1.avant, inscrit);
      assert.equal(await legalId(), parLExpert);

      // La carte du dirigeant est rangée : elle ne fige pas le matricule qu'elle corrige.
      const carte = await piece(pme, "carte_identification_fiscale");
      const deLaCarte = await matricule();
      const r2 = (await corriger(dirigeant, deLaCarte.toLowerCase(), carte)) as Corrige;
      assert.deepEqual(
        { change: r2.change, avant: r2.avant, legalId: r2.legalId, avert: r2.avertissement },
        { change: true, avant: parLExpert, legalId: deLaCarte, avert: null },
      );
      assert.equal(await legalId(), deLaCarte);
      // Dans une seule transaction, les faits ont la même heure : ils se distinguent par l'après.
      const fait = async (apres: string) => {
        const { rows } = await db.query<{ actor: string; payload: Record<string, unknown> }>(
          `select actor, payload from audit.event_log
            where tenant_id = $1 and action = 'organisation.matricule_corrige'
              and payload ->> 'apres' = $2`,
          [pme, apres],
        );
        assert.equal(rows.length, 1);
        return rows[0]!;
      };
      const duDirigeant = await fait(deLaCarte);
      assert.equal(duDirigeant.actor, dirigeant);
      assert.deepEqual(
        {
          avant: duDirigeant.payload["avant"],
          piece: duDirigeant.payload["piece_id"],
          cabinet: duDirigeant.payload["cabinet"],
        },
        { avant: parLExpert, piece: carte, cabinet: null },
      );
      const deLExpert = await fait(parLExpert);
      assert.deepEqual(
        {
          actor: deLExpert.actor,
          avant: deLExpert.payload["avant"],
          cabinet: deLExpert.payload["cabinet"],
        },
        { actor: expert, avant: inscrit, cabinet },
      );

      // Le même matricule : rien ne change, rien ne s'écrit.
      const r3 = (await corriger(dirigeant, deLaCarte, carte)) as Corrige;
      assert.equal(r3.change, false);

      // Une lettre de contrôle fausse : le pack TN avertit, il ne refuse pas.
      const lettreFausse = await matricule(true);
      const r4 = (await corriger(dirigeant, lettreFausse)) as Corrige;
      assert.equal(r4.avertissement, "lettre");
      assert.equal(await legalId(), lettreFausse);

      // Le matricule d'une autre société, la carte d'une autre société : refusés.
      const { rows: pris } = await db.query<{ legal_id: string }>(
        `select legal_id from identity.organizations where id = $1`,
        [autre],
      );
      assert.equal(
        await corriger(dirigeant, pris[0]!.legal_id),
        "refus.societe.matricule_existant",
      );
      assert.equal(
        await corriger(dirigeant, await matricule(), await piece(autre, null)),
        "refus.organisation.carte_inconnue",
      );

      // Une pièce reçue : le dirigeant est renvoyé à sa comptabilité, et la règle du cabinet
      // fige aussi le matricule pour l'expert.
      await piece(pme, null);
      assert.equal(
        await corriger(dirigeant, await matricule(), carte),
        "refus.organisation.matricule_par_le_cabinet",
      );
      assert.equal(await corriger(expert, await matricule()), "refus.dossier.matricule_fige");
      assert.equal(await legalId(), lettreFausse);
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
