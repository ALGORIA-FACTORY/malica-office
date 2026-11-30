/**
 * Une descente refusée se dit et se reprend (lot S1b, audit des silences S19, R8).
 *
 * Avant : la descente due, que l'offre empêchait, devenait « refusee » (état terminal) ; le titulaire
 * recevait un avis (qui pouvait lui-même se perdre), et rien d'autre : pas d'événement d'audit, pas de
 * porte. Le client croyait payer moins à l'échéance, et payait l'ancienne offre. Après : l'audit nomme
 * la cause, la tour liste la descente avec sa porte, et la tour peut la reprogrammer (la même descente,
 * aujourd'hui, par le même chemin qui l'a refusée) ou la clore par une décision signée.
 *
 * Elle ne contredit pas le lot P3 : la porte n'écrit ni facture ni avoir, elle ne touche pas aux dates
 * de descente que P3 recale (`la_descente_suit_la_fin_effective` ne regarde que les lignes
 * « programmee » : la reprise applique la sienne dans le même geste).
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, type Decor } from "./decor-de-facture.ts";

interface Ligne {
  famille: string;
  objet_id: string;
  porte: string | null;
  cle_du_refus: string | null;
}

const laTour = (db: pg.PoolClient, d: Decor) =>
  enPersonne(
    db,
    d.operateur,
    async () =>
      (
        await db.query<Ligne>(
          "select * from plateforme.a_traiter() where famille = 'descente_refusee' and societe = $1",
          [d.tenant],
        )
      ).rows,
  );

const offre = async (db: pg.PoolClient, d: Decor) =>
  (
    await db.query<{ offre_code: string }>(
      "select offre_code from facturation.forfait_courant_v where licence_id = $1",
      [d.licence],
    )
  ).rows[0]!.offre_code;

/** Une descente team → solo due aujourd'hui, que la perte du rôle du titulaire fait refuser. */
async function uneDescenteRefusee(db: pg.PoolClient) {
  const d = await decor(db, "team");
  const { rows: p } = await db.query<{ jour: string }>(
    "select plateforme.jour_de_la_plateforme()::text as jour",
  );
  const jour = p[0]!.jour;
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.descentes_programmees (licence_id, offre_code, effet_le, demandee_par)
     values ($1, 'solo', $2::date, $3) returning id`,
    [d.licence, jour, d.titulaire],
  );
  await db.query("set local session_replication_role = replica");
  const { rows: m } = await db.query<{ role: string }>(
    "delete from identity.memberships where tenant_id = $1 and user_id = $2 returning role",
    [d.tenant, d.titulaire],
  );
  await db.query("set local session_replication_role = origin");
  await db.query("select facturation.descentes_dues_appliquer($1, $2::date)", [d.licence, jour]);
  return { d, id: rows[0]!.id, jour, role: m[0]!.role };
}

const rendreLeRole = (db: pg.PoolClient, d: Decor, role: string) =>
  db.query("insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, $3)", [
    d.tenant,
    d.titulaire,
    role,
  ]);

const reprogrammer = (db: pg.PoolClient, qui: string, licence: string, motif: string) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ r: { statut: string } }>(
      "select plateforme.descente_reprogrammer($1, $2) as r",
      [licence, motif],
    );
    return rows[0]!.r;
  });

describe("une descente refusée", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le refus laisse un audit nommé et une ligne de la tour avec sa porte", async () => {
    await aBlanc(async (db) => {
      const { d, id } = await uneDescenteRefusee(db);
      const { rows } = await db.query<{ statut: string; motif_fin: string }>(
        "select statut, motif_fin from facturation.descentes_programmees where id = $1",
        [id],
      );
      assert.equal(rows[0]!.statut, "refusee");
      const audit = await db.query<{ payload: { cle: string; offre: string } }>(
        "select payload from audit.event_log where action = 'forfait.descente_refusee' and object_id = $1",
        [id],
      );
      assert.equal(audit.rowCount, 1, "le refus est un événement d'audit, pas seulement un avis");
      assert.match(audit.rows[0]!.payload.cle, /^refus\./, "la cause est une clé nommée");
      assert.equal(audit.rows[0]!.payload.offre, "solo");
      const ligne = (await laTour(db, d)).find((l) => l.objet_id === d.licence);
      assert.ok(ligne, "la tour la liste");
      assert.equal(ligne.porte, "plateforme.descente_reprogrammer");
    });
  });

  it("reprogrammée une fois la cause réparée, la descente s'applique ; la porte ne rejoue pas deux fois", async () => {
    await aBlanc(async (db) => {
      const { d, role } = await uneDescenteRefusee(db);
      assert.equal(await offre(db, d), "team", "refusée : le client est resté sur son offre");
      await assert.rejects(
        () => reprogrammer(db, d.titulaire, d.licence, "x"),
        /refus\.reserve\.plateforme/,
      );
      await assert.rejects(
        () => reprogrammer(db, d.operateur, d.licence, " "),
        /refus\.saisie\.incomplete/,
      );

      // Cause persistante : la reprise le dit, la ligne reste (avec sa nouvelle cause).
      const encore = await reprogrammer(db, d.operateur, d.licence, "Premier essai");
      assert.equal(encore.statut, "refusee");
      assert.equal(await offre(db, d), "team");
      const restante = (await laTour(db, d)).find((l) => l.objet_id === d.licence);
      assert.ok(restante, "toujours listée : rien n'est caché");

      await rendreLeRole(db, d, role);
      const nouveau = (
        await db.query<{ id: string }>(
          `select id from facturation.descentes_programmees
            where licence_id = $1 and statut = 'refusee' order by demandee_le desc, id desc limit 1`,
          [d.licence],
        )
      ).rows[0]!.id;
      const r = await reprogrammer(db, d.operateur, d.licence, "Rôle du titulaire rétabli");
      assert.equal(r.statut, "appliquee");
      assert.equal(await offre(db, d), "solo", "la descente vaut");
      assert.equal((await laTour(db, d)).length, 0, "plus rien à traiter");
      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where action = 'forfait.descente_reprogrammee' and object_id = $1",
        [nouveau],
      );
      assert.equal(audit.rowCount, 1);
      assert.equal(audit.rows[0]!.actor, d.operateur, "nominatif");
      await assert.rejects(
        () => reprogrammer(db, d.operateur, d.licence, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
      );
    });
  });

  it("une décision signée peut clore la descente sans l'appliquer ; elle est dite, une seule fois", async () => {
    await aBlanc(async (db) => {
      const { d, id } = await uneDescenteRefusee(db);
      const clore = (qui: string, motif: string) =>
        enPersonne(db, qui, async () => {
          await db.query("select plateforme.descente_clore($1, $2)", [d.licence, motif]);
        });
      await assert.rejects(() => clore(d.titulaire, "x"), /refus\.reserve\.plateforme/);
      await assert.rejects(() => clore(d.operateur, " "), /refus\.saisie\.incomplete/);
      await clore(d.operateur, "Le client garde Team : décision du support");
      assert.equal((await laTour(db, d)).length, 0);
      const { rows } = await db.query<{ statut: string; motif_fin: string }>(
        "select statut, motif_fin from facturation.descentes_programmees where id = $1",
        [id],
      );
      assert.equal(rows[0]!.statut, "annulee");
      assert.match(rows[0]!.motif_fin, /Le client garde Team/);
      assert.equal(await offre(db, d), "team");
      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where action = 'forfait.descente_close' and object_id = $1",
        [id],
      );
      assert.equal(audit.rows[0]!.actor, d.operateur);
      await assert.rejects(() => clore(d.operateur, "encore"), /refus\.reprise\.rien_a_reprendre/);
    });
  });
});
