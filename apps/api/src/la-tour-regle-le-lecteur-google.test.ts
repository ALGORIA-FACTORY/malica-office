/**
 * La tour met le lecteur Google en marche et règle ses pages par mois (26 décembre 2026) — ce que
 * la BASE en tient : livré arrêté à 1 000 pages ; une page réservée avant l'envoi, refusée au-delà
 * de la limite, même à deux lectures simultanées ; un mois prudent à ses bords ; personne d'autre
 * que la plateforme ne règle ni ne voit.
 *
 * Sous les VRAIS rôles, dans une transaction toujours annulée : rien ne reste en base.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type { EtatDesSecours, IaDeSecours } from "@malica/socle/ports/repositories";
import pg from "pg";

// Le registre d'abord : il charge les dépôts dans l'ordre que leurs imports croisés exigent.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Monde {
  operateur: string;
  dirigeant: string;
  pme: string;
}

async function aBlanc<T>(corps: (db: pg.PoolClient, m: Monde) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const [operateur, dirigeant] = [randomUUID(), randomUUID()];
    await personnesDEssai(db, operateur, dirigeant);
    await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
    const { rows } = await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('pme', 'PME du lecteur Google', 'TN', 'TND') returning id`,
    );
    const pme = rows[0]!.id;
    await db.query(
      "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
      [pme, dirigeant],
    );
    return await corps(db, { operateur, dirigeant, pme });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function sous(db: pg.PoolClient, personne: string, serveur = false): Promise<void> {
  await db.query("reset role");
  await db.query("select set_config('malica.origine', $1, true)", [serveur ? "serveur" : ""]);
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
}

/** Le refus (code et message), ou `null` si l'appel est passé ; le point de reprise survit. */
async function refus(
  db: pg.PoolClient,
  appel: () => Promise<unknown>,
): Promise<{ code: string; message: string } | null> {
  await db.query("savepoint essai");
  try {
    await appel();
    await db.query("release savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    const err = e as { code?: string; message?: string };
    return { code: err.code ?? "inconnu", message: err.message ?? "" };
  }
}

type Google = Extract<IaDeSecours, { lecteur: "google" }>;
const google = (e: EtatDesSecours) => e.ordre.find((x): x is Google => x.lecteur === "google")!;
const etat = async (db: pg.PoolClient) => google((await tour.secours(db)) as EtatDesSecours);

/** Régler Google seul : les deux modèles gardent leur réglage et leur ordre. */
async function reglerGoogle(
  db: pg.PoolClient,
  en_marche: boolean,
  pages_par_mois: number,
  motif: string,
): Promise<Google> {
  const { ordre } = (await tour.secours(db)) as EtatDesSecours;
  const regle = ordre.map((x) =>
    x.lecteur === "google"
      ? { lecteur: x.lecteur, en_marche, pages_par_mois }
      : { ...x, plafond: String(x.plafond) },
  );
  return google((await tour.reglerSecours(db, regle, motif)) as EtatDesSecours);
}

describe("le lecteur Google, en base", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("est livré arrêté, à 1 000 pages : rien ne se réserve", async () => {
    await aBlanc(async (db, m) => {
      const { rows } = await db.query(
        `select en_marche, pages_par_mois, pages_gratuites
           from plateforme.reglages_lecteur_google order by decide_le limit 1`,
      );
      assert.deepEqual(rows[0], { en_marche: false, pages_par_mois: 1000, pages_gratuites: 1000 });
      // Arrêté par la tour, quel que soit le réglage de la base d'essai.
      await sous(db, m.operateur);
      await reglerGoogle(db, false, 1000, "Arrêt");
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.lecteurGoogle(db), null);
      assert.equal(await capture.reserverPagesGoogle(db, 1), false);
    });
  });

  it("s'arrête net à la limite que la tour règle : toutes les pages, ou aucune", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.operateur);
      const { pages: deja } = await etat(db);
      const e = await reglerGoogle(db, true, deja + 3, "Trois pages");
      assert.deepEqual([e.en_marche, e.pages_par_mois, e.epuise], [true, deja + 3, false]);

      await sous(db, m.dirigeant, true);
      const g = await capture.lecteurGoogle(db);
      assert.equal(g?.restantes, 3);
      assert.match(g!.url, /^https:\/\/eu-documentai\.googleapis\.com\/.*2024-08-07:process$/);
      assert.equal(await capture.reserverPagesGoogle(db, 2), true);
      assert.equal(await capture.reserverPagesGoogle(db, 2), false);
      assert.equal(await capture.reserverPagesGoogle(db, 1), true);
      assert.equal(await capture.reserverPagesGoogle(db, 1), false);
      assert.equal((await capture.lecteurGoogle(db))?.restantes, 0);

      await sous(db, m.operateur);
      assert.equal((await etat(db)).epuise, true);
      // Une limite relevée rouvre ; une limite baissée sous le compte ferme.
      await reglerGoogle(db, true, deja + 4, "Une de plus");
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.reserverPagesGoogle(db, 1), true);
      await sous(db, m.operateur);
      await reglerGoogle(db, true, 0, "Aucune");
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.reserverPagesGoogle(db, 1), false);
    });
  });

  it("compte dans les deux mois une page posée près du changement de mois", async () => {
    await aBlanc(async (db) => {
      const compte = async (a: string) =>
        (
          await db.query<{ n: number }>("select app.pages_google_du_mois($1::timestamptz) as n", [
            a,
          ])
        ).rows[0]!.n;
      const poser = (n: number, le: string) =>
        db.query(
          "insert into plateforme.pages_lecteur_google (pages, nature, le) values ($1, 'lecture', $2)",
          [n, le],
        );
      await poser(10, "2031-05-20T12:00:00Z");
      await poser(5, "2031-05-31T20:00:00Z");
      assert.equal(await compte("2031-05-15T12:00:00Z"), 15);
      // Au bord : le plus plein des deux mois où la page peut tomber.
      assert.equal(await compte("2031-06-01T06:00:00Z"), 15);
      // Juin installé : seule la page du bord y compte encore.
      assert.equal(await compte("2031-06-01T13:00:00Z"), 5);
      assert.equal(await compte("2031-07-15T12:00:00Z"), 0);
    });
  });

  it("met les réservations l'une derrière l'autre", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.operateur);
      const { pages } = await etat(db);
      await reglerGoogle(db, true, pages + 10, "Verrou");
      const verrous = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ n: number }>(
          `select count(*)::integer as n from pg_locks
            where locktype = 'advisory' and granted and pid = pg_backend_pid()`,
        );
        return rows[0]!.n;
      };
      const avant = await verrous();
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.reserverPagesGoogle(db, 1), true);
      // Une autre transaction attendrait celle-ci : le verrou est tenu jusqu'à sa fin.
      assert.equal(await verrous(), avant + 1);
    });
  });

  it("ne se règle et ne se voit que depuis la tour ; ne se réserve que par le serveur", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      for (const appel of [() => tour.reglerSecours(db, [], "x"), () => tour.secours(db)])
        assert.match((await refus(db, appel))!.message, /refus\.reserve\.plateforme/);
      for (const appel of [
        () => capture.reserverPagesGoogle(db, 1),
        () => capture.lecteurGoogle(db),
      ])
        assert.match((await refus(db, appel))!.message, /refus\.reserve\.serveur/);
      const { rowCount } = await db.query("select 1 from plateforme.pages_lecteur_google");
      assert.equal(rowCount, 0);

      await sous(db, m.operateur);
      for (const [n, motif] of [
        [-1, "x"],
        [100001, "x"],
      ] as const)
        assert.match(
          (await refus(db, () => reglerGoogle(db, true, n, motif)))!.message,
          /refus\.google\.saisie/,
        );
      assert.match(
        (await refus(db, () => reglerGoogle(db, true, 1000, "  ")))!.message,
        /refus\.secours\.saisie/,
      );
      await sous(db, m.dirigeant, true);
      assert.match(
        (await refus(db, () => capture.reserverPagesGoogle(db, 0)))!.message,
        /refus\.google\.saisie/,
      );
    });
  });

  it("garde chaque décision et chaque page : rien ne se réécrit", async () => {
    await aBlanc(async (db) => {
      for (const t of ["reglages_lecteur_google", "pages_lecteur_google"])
        assert.ok(await refus(db, () => db.query(`delete from plateforme.${t}`)), t);
    });
  });

  it("le modèle a son tarif, sans quoi son appel ne s'inscrirait pas au journal", async () => {
    await aBlanc(async (db) => {
      const { rowCount } = await db.query(
        `select 1 from plateforme.reglages_lecteur_google r
           left join agents.model_pricing p on p.model = r.modele and p.role = 'vision'
          where p.id is null`,
      );
      assert.equal(rowCount, 0);
    });
  });
});
