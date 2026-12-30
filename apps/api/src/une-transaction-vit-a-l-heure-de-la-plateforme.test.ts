/**
 * « Aujourd'hui » est le même jour partout dans une transaction de l'API.
 *
 * Le serveur vit en temps universel. Entre minuit et une heure à Tunis, `current_date` y était
 * encore la veille, et un mandat accepté à cette heure commençait un jour trop tôt. Chaque
 * transaction prend donc le fuseau de la plateforme dès son ouverture.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import { uneOrganisation } from "./facturation/decor-de-facture.ts";
import { fuseauDeLaPlateforme, jourDeLaPlateforme } from "./horloge.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("une transaction vit à l'heure de la plateforme", { skip: !ADMIN }, async () => {
  const { default: pg } = await import("pg");
  const { fermerLePool, horsRlsAuthentificationSeule, sousIdentite } = await import("./db.ts");
  const admin = new pg.Pool({ connectionString: ADMIN, max: 1 });

  after(async () => {
    await fermerLePool();
    await admin.end();
  });

  const LECTURE = `select current_setting('TimeZone') as fuseau, current_date::text as jour,
                          (now() at time zone current_setting('TimeZone'))::date::text as plateforme`;
  type Lecture = { fuseau: string; jour: string; plateforme: string };

  /** Le fuseau de l'émetteur en vigueur ; sans émetteur, celui de l'unique juridiction. */
  const attendu = async (): Promise<string> => {
    const { rows } = await admin.query<{ f: string }>(
      `select coalesce(
         (select coalesce(o.fuseau, c.fuseau)
            from facturation.emetteurs e
            join identity.organizations o on o.id = e.organisation_id
            left join ref.calendrier_juridiction c on c.jurisdiction = o.jurisdiction
           where e.valide_des <= current_date
           order by e.valide_des desc limit 1),
         (select min(fuseau) from ref.calendrier_juridiction having count(distinct fuseau) = 1)
       ) as f`,
    );
    return rows[0]!.f;
  };

  it("sous l'identité d'une personne", async () => {
    const { rows } = await sousIdentite(randomUUID(), (db) => db.query<Lecture>(LECTURE));
    assert.equal(rows[0]!.fuseau, await attendu());
    // Le programme date « aujourd'hui » comme la base.
    assert.equal(fuseauDeLaPlateforme(), rows[0]!.fuseau);
    assert.equal(jourDeLaPlateforme(), rows[0]!.jour);
    assert.equal(rows[0]!.jour, rows[0]!.plateforme);
  });

  it("avant toute identité", async () => {
    const { rows } = await horsRlsAuthentificationSeule((db) => db.query<Lecture>(LECTURE));
    assert.equal(rows[0]!.fuseau, await attendu());
    assert.equal(rows[0]!.jour, rows[0]!.plateforme);
  });

  it("quel que soit le fuseau de l'émetteur, le jour est le sien", async () => {
    // Un des deux fuseaux est toujours à un autre jour que le temps universel.
    for (const fuseau of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
      const client = await admin.connect();
      try {
        await client.query("begin");
        const operateur = randomUUID();
        await personnesDEssai(client, operateur);
        const emetteur = await uneOrganisation(client, "pme", "Émetteur d'essai");
        await client.query("set local session_replication_role = replica");
        await client.query("update identity.organizations set fuseau = $1 where id = $2", [
          fuseau,
          emetteur,
        ]);
        await client.query("delete from facturation.emetteurs");
        await client.query(
          `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
           values ($1, date '2026-01-01', $2)`,
          [emetteur, operateur],
        );
        await client.query("select plateforme.prendre_l_heure_de_la_plateforme()");
        const { rows } = await client.query<Lecture & { attendu: string }>(
          `${LECTURE}, (now() at time zone $1)::date::text as attendu`,
          [fuseau],
        );
        assert.equal(rows[0]!.fuseau, fuseau);
        assert.equal(rows[0]!.jour, rows[0]!.attendu);
      } finally {
        await client.query("rollback");
        client.release();
      }
    }
  });

  it("sans émetteur, le fuseau est celui de l'unique juridiction ; à plusieurs, aucun ne se devine", async () => {
    const client = await admin.connect();
    const pris = async () =>
      (
        await client.query<{ f: string }>(
          "select plateforme.prendre_l_heure_de_la_plateforme() as f",
        )
      ).rows[0]!.f;
    try {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query("delete from facturation.emetteurs");
      await client.query("update ref.calendrier_juridiction set fuseau = 'Pacific/Kiritimati'");
      assert.equal(await pris(), "Pacific/Kiritimati");
      await client.query("set local timezone = 'Etc/UTC'");
      await client.query(
        `insert into ref.calendrier_juridiction
         select (jsonb_populate_record(c, '{"jurisdiction": "SN", "fuseau": "Africa/Dakar"}')).*
           from ref.calendrier_juridiction c limit 1`,
      );
      assert.equal(await pris(), "Etc/UTC");
    } finally {
      await client.query("rollback");
      client.release();
    }
  });
});
