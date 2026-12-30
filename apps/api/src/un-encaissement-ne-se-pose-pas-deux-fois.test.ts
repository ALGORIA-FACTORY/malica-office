/**
 * Un encaissement ne se pose pas deux fois (recette du 3 décembre 2026, E-01).
 *
 * Un double clic sur « Enregistrer l'encaissement » d'une note d'honoraires
 * a posé deux encaissements de 600,000 sur une note de 849,470 TTC, à 35 ms
 * d'écart : encaissé 1 200,000, reste dû −350,530, état toujours « émise ».
 * `public.honoraires_encaisser` lisait la note SANS verrou : deux
 * transactions lisaient la même somme déjà encaissée, passaient toutes deux
 * le contrôle du trop-perçu, et inséraient toutes deux.
 *
 * Ici, deux VRAIES connexions. L'ordre est forcé, sans compter sur le hasard :
 * la première pose son encaissement et garde sa transaction ouverte ; la
 * seconde demande le même ; on constate qu'elle attend la note (verrou), puis
 * la première valide. La seconde doit alors lire la somme à jour et refuser
 * par la clé `refus.honoraires.trop_percu`, dite en fr, en et ar.
 *
 * La note est montée et VALIDÉE (deux connexions ne voient que ce qui est
 * validé). L'interrupteur des notes est allumé puis éteint dans la même
 * transaction : la base garde l'état livré.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-encaissement-ne-se-pose-pas-deux-fois.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { MESSAGES } from "@malica/socle/messages";
import pg from "pg";

import {
  brouillonDEssai,
  enPersonne,
  monterLeMondeDesNotes,
  reglerLesNotes,
  rpc,
  type MondeDesNotes,
} from "./notes-d-honoraires-d-essai.ts";
import { refusLisible } from "./refus.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const REFUS = "refus.honoraires.trop_percu";

describe("un encaissement ne se pose pas deux fois", { skip: !ADMIN }, () => {
  let admin: pg.Pool;
  let m: MondeDesNotes;
  let factureId: string;
  let montant: string;
  let emiseLe: string;

  before(async () => {
    admin = new pg.Pool({ connectionString: ADMIN, max: 4 });
    const db = await admin.connect();
    try {
      await db.query("begin");
      m = await monterLeMondeDesNotes(db);
      await reglerLesNotes(db, m, true);
      await enPersonne(db, m.expert);
      const { id } = await rpc<{ id: string }>(db, "honoraires", "creerBrouillon", [
        brouillonDEssai(m),
      ]);
      await rpc(db, "honoraires", "emettre", [id]);
      factureId = id;
      // Plus de la moitié du TTC, moins que tout : deux fois, c'est trop ; une fois, c'est permis.
      await db.query("reset role");
      const { rows } = await db.query<{ m: string; le: string }>(
        `select round(total_ttc * 0.7, 3)::text as m, emise_le::text as le
           from collab.factures_honoraires where id = $1`,
        [id],
      );
      montant = rows[0]!.m;
      emiseLe = rows[0]!.le;
      await reglerLesNotes(db, m, false);
      await db.query("commit");
    } catch (e) {
      await db.query("rollback");
      throw e;
    } finally {
      db.release();
    }
  });

  after(async () => {
    await admin?.end();
  });

  /** Attend qu'une requête dont le texte contient `extrait` soit en attente d'un verrou. */
  async function enFile(extrait: string): Promise<boolean> {
    for (let i = 0; i < 300; i++) {
      const { rows } = await admin.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'
            and position($1 in query) > 0`,
        [extrait],
      );
      if (rows[0]!.n > 0) return true;
      await new Promise((r) => setTimeout(r, 10));
    }
    return false;
  }

  /** Un encaissement, sous l'expert, l'interrupteur allumé pour cette transaction seulement. */
  async function encaisser(db: pg.PoolClient) {
    await reglerLesNotes(db, m, true);
    await enPersonne(db, m.expert);
    return rpc<{ id: string; encaisse: string; soldee: boolean }>(db, "honoraires", "encaisser", [
      { factureId, montant, encaisseLe: emiseLe, moyen: "virement", reference: null },
    ]);
  }

  it("deux encaissements concurrents : le second attend la note, lit la somme à jour et refuse", async () => {
    const premier = await admin.connect();
    const second = await admin.connect();
    try {
      await premier.query("begin");
      const pose = await encaisser(premier);
      assert.equal(pose.soldee, false);
      await reglerLesNotes(premier, m, false);

      await second.query("begin");
      // Un refus annule la transaction : on y revient pour lire ce qu'elle voit.
      await second.query("savepoint essai");
      const tentative = encaisser(second).then(
        (r) => ({ ok: true as const, r }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      const aAttendu = await Promise.race([
        enFile("honoraires_encaisser"),
        tentative.then(() => false),
      ]);
      await premier.query("commit");
      const issue = await tentative;

      // Ce que la seconde transaction voit, après coup : la somme encaissée de la note.
      if (!issue.ok) await second.query("rollback to savepoint essai");
      await second.query("reset role");
      const { rows } = await second.query<{ n: number; somme: string; ttc: string }>(
        `select count(e.*)::int as n, coalesce(sum(e.montant), 0)::text as somme,
                f.total_ttc::text as ttc
           from collab.factures_honoraires f
           left join collab.encaissements_honoraires e on e.facture_id = f.id
          where f.id = $1 group by f.total_ttc`,
        [factureId],
      );
      await second.query("rollback");

      assert.equal(
        rows[0]!.n,
        1,
        `un seul encaissement (somme ${rows[0]!.somme} pour ${rows[0]!.ttc} TTC)`,
      );
      assert.equal(aAttendu, true, "la seconde transaction attend la note verrouillée");
      assert.equal(issue.ok, false, "le second encaissement est refusé");
      const cle = issue.ok ? null : refusLisible(issue.e);
      assert.ok(cle?.startsWith(`${REFUS}?`), `refus nommé, pas : ${cle}`);
    } finally {
      await premier.query("rollback").catch(() => undefined);
      await second.query("rollback").catch(() => undefined);
      premier.release();
      second.release();
    }
  });

  it("deux avoirs concurrents sur la même note : un seul avoir naît", async () => {
    // Une note à elle : celle du premier essai porte déjà un encaissement.
    const prep = await admin.connect();
    let note: string;
    try {
      await prep.query("begin");
      await reglerLesNotes(prep, m, true);
      await enPersonne(prep, m.expert);
      note = (await rpc<{ id: string }>(prep, "honoraires", "creerBrouillon", [brouillonDEssai(m)]))
        .id;
      await rpc(prep, "honoraires", "emettre", [note]);
      await reglerLesNotes(prep, m, false);
      await prep.query("commit");
    } finally {
      prep.release();
    }

    const annuler = async (db: pg.PoolClient) => {
      await reglerLesNotes(db, m, true);
      await enPersonne(db, m.expert);
      return rpc<{ id: string }>(db, "honoraires", "avoir", [note]);
    };
    const premier = await admin.connect();
    const second = await admin.connect();
    try {
      await premier.query("begin");
      await annuler(premier);
      await reglerLesNotes(premier, m, false);
      await second.query("begin");
      // Un refus annule la transaction : on y revient pour lire ce qu'elle voit.
      await second.query("savepoint essai");
      const tentative = annuler(second).then(
        () => ({ ok: true as const }),
        (e: unknown) => ({ ok: false as const, e }),
      );
      await Promise.race([enFile("honoraires_avoir"), tentative]);
      await premier.query("commit");
      const issue = await tentative;

      if (!issue.ok) await second.query("rollback to savepoint essai");
      await second.query("reset role");
      const { rows } = await second.query<{ n: number }>(
        "select count(*)::int as n from collab.factures_honoraires where avoir_de = $1",
        [note],
      );
      await second.query("rollback");
      assert.equal(rows[0]!.n, 1, "un seul avoir pour la note");
      assert.equal(issue.ok, false, "le second avoir est refusé");
      assert.equal(issue.ok ? null : refusLisible(issue.e), "refus.honoraires.avoir_d_une_emise");
    } finally {
      await premier.query("rollback").catch(() => undefined);
      await second.query("rollback").catch(() => undefined);
      premier.release();
      second.release();
    }
  });

  it("le refus du trop-perçu se dit en trois langues, avec le montant et le reste", () => {
    for (const dico of Object.values(MESSAGES)) {
      const texte = (dico as Record<string, string>)[REFUS];
      assert.ok(texte, "le refus a son message");
      assert.match(texte, /\{montant\}/);
      assert.match(texte, /\{reste\}/);
    }
  });
});
