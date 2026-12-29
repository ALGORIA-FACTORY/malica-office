/**
 * Les droits du cabinet se règlent, par rôle et par membre (13 décembre 2026).
 *
 * Le responsable accorde ou retire un droit réglable (`ref.droits.reglable`) à tout un rôle ou
 * à un membre ; la décision du membre passe avant celle du rôle, et « Rétablir » rend le défaut
 * du référentiel. Tenir un dossier (`dossier.tenir`) suit ces décisions dans
 * `app.supervise_le_dossier`. Les droits verrouillés, le rôle du responsable et un
 * non-responsable sont refusés par la porte.
 *
 * Tout passe par `/rpc` (`executerRpc`) sous `authenticated`, dans une transaction ANNULÉE.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import {
  enPersonne,
  monterLeMondeDesNotes,
  reglerLesNotes,
  rpc,
} from "./notes-d-honoraires-d-essai.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("les droits du cabinet se règlent", { skip: !pool }, () => {
  after(async () => {
    await pool?.end();
  });

  it("par rôle, par membre, rétablis ; verrouillés et réservés au responsable", async () => {
    const db = await pool!.connect();
    try {
      await db.query("begin");
      const m = await monterLeMondeDesNotes(db);
      const [collaborateur, assistante] = [randomUUID(), randomUUID()] as [string, string];
      await personnesDEssai(db, collaborateur, assistante);
      for (const [qui, role] of [
        [collaborateur, "collaborateur"],
        [assistante, "assistant"],
      ] as const) {
        await db.query(
          "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)",
          [m.cabinet, qui, role],
        );
      }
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
      // Un refus laisse la transaction annulée : le point de reprise de `refuse` la relève.
      const sous = async <T>(qui: string, methode: string, args: unknown[]) => {
        await enPersonne(db, qui);
        const r = await rpc<T>(db, "acces", methode, args);
        await db.query("reset role");
        return r;
      };
      const tient = (qui: string) =>
        sous<boolean>(qui, "peutArreterLeParametrage", [m.cabinet, "dossier", m.client]);
      const regler = (cible: object, droit: string, accorde: boolean | null, qui = m.expert) =>
        sous(qui, "reglerUnDroit", [m.cabinet, cible, droit, accorde]);
      // Un refus annule la transaction : chacun dans son point de reprise.
      const refuse = async (promesse: () => Promise<unknown>, motif: RegExp, message: string) => {
        await db.query("savepoint refus");
        await assert.rejects(promesse(), motif, message);
        await db.query("rollback to savepoint refus");
        await db.query("reset role");
      };
      const droits = async (qui: string) =>
        (await sous<{ droits: string[] }>(qui, "monAcces", [m.cabinet])).droits;

      // Les défauts d'avant : l'assistante affectée ne tient pas le dossier.
      await affecter(assistante);
      assert.equal(await tient(assistante), false, "défaut : l'assistante ne tient pas");

      // Accordé à tout le rôle Assistant : elle tient le dossier qui lui est confié.
      await regler({ role: "assistant" }, "dossier.tenir", true);
      assert.equal(await tient(assistante), true, "accordé au rôle");
      // Retiré à elle seule : sa décision passe avant celle du rôle.
      await regler({ membre: assistante }, "dossier.tenir", false);
      assert.equal(await tient(assistante), false, "retiré au membre");
      // Rétablie : la décision du rôle revient ; puis le rôle rétabli, le défaut.
      await regler({ membre: assistante }, "dossier.tenir", null);
      assert.equal(await tient(assistante), true, "membre rétabli : le rôle vaut");
      await regler({ role: "assistant" }, "dossier.tenir", null);
      assert.equal(await tient(assistante), false, "rôle rétabli : le défaut vaut");

      // Le collaborateur affecté tient par défaut ; retiré, il ne tient plus.
      await affecter(collaborateur);
      assert.equal(await tient(collaborateur), true, "défaut : le collaborateur tient");
      await regler({ membre: collaborateur }, "dossier.tenir", false);
      assert.equal(await tient(collaborateur), false, "retiré au collaborateur");
      // Le responsable tient toujours.
      assert.equal(await tient(m.expert), true, "le responsable");

      // Une page aussi : les Indicateurs accordés à l'assistante.
      assert.ok(!(await droits(assistante)).includes("cabinet.indicateurs"));
      await regler({ membre: assistante }, "cabinet.indicateurs", true);
      assert.ok((await droits(assistante)).includes("cabinet.indicateurs"));

      // La page Rôles lit les défauts et les décisions qui font foi.
      const lu = await sous<{
        droits: string[];
        roles: Array<{
          role: string;
          droits: Record<string, { defaut: boolean; regle: boolean | null }>;
        }>;
        membres: Array<{ userId: string; droits: Record<string, boolean | null> }>;
      }>(m.expert, "droitsDuCabinet", [m.cabinet]);
      assert.deepEqual(lu.droits, ["cabinet.indicateurs", "cabinet.parametrer", "dossier.tenir"]);
      assert.deepEqual(
        lu.roles.map((r) => r.role),
        ["collaborateur", "assistant"],
        "le responsable ne se règle pas",
      );
      const roleAssistant = lu.roles.find((r) => r.role === "assistant")!;
      assert.deepEqual(roleAssistant.droits["dossier.tenir"], { defaut: false, regle: null });
      const membre = lu.membres.find((x) => x.userId === assistante)!;
      assert.equal(membre.droits["cabinet.indicateurs"], true);

      // Les droits d'une fonction éteinte ne se proposent pas ; ils viennent quand la tour l'allume.
      const proposes = async () =>
        (await sous<{ droits: string[] }>(m.expert, "droitsDuCabinet", [m.cabinet])).droits;
      const DES_NOTES = ["honoraires.facturer", "honoraires.encaisser"];
      const parmi = (liste: string[]) => DES_NOTES.filter((d) => liste.includes(d));
      for (const [allumees, attendus] of [
        [false, []],
        [true, DES_NOTES],
        [false, []],
      ] as const) {
        await reglerLesNotes(db, m, allumees);
        await db.query("reset role");
        assert.deepEqual(parmi(await proposes()), attendus, `proposés, notes ${allumees}`);
        assert.deepEqual(parmi(await droits(m.expert)), attendus, `accès, notes ${allumees}`);
        // Le mandat et son forfait ne s'éteignent pas avec les notes.
        assert.ok((await droits(m.expert)).includes("honoraires.mandat"));
      }

      // Les refus de la porte.
      await refuse(
        () => regler({ role: "assistant" }, "dossier.tenir", true, collaborateur),
        /refus\.droits\.reserve/,
        "un non-responsable",
      );
      await refuse(
        () => regler({ role: "collaborateur" }, "cabinet.equipe", true),
        /refus\.droits\.verrouille/,
        "un droit verrouillé",
      );
      await refuse(
        () => regler({ role: "expert" }, "dossier.tenir", false),
        /refus\.droits\.saisie/,
        "le rôle du responsable",
      );
      await refuse(
        () => regler({ membre: m.expert }, "dossier.tenir", false),
        /refus\.droits\.saisie/,
        "le responsable lui-même",
      );
      await refuse(
        () => regler({ membre: m.intrus }, "dossier.tenir", true),
        /refus\.droits\.saisie/,
        "une personne hors du cabinet",
      );
    } finally {
      await db.query("rollback");
      db.release();
    }
  });
});
