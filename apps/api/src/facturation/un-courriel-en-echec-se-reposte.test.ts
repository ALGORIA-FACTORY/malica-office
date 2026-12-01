/**
 * Un courriel dont le canal a échoué se reposte par une porte de la tour (lot S1b, couverture de S13).
 *
 * S1 a fait de l'échec d'un canal une ligne nommée (`courriel_en_echec`) listée par la tour, sans lui
 * donner de sortie. La porte `plateforme.notification_reposter` la reprend : elle refait la pose du
 * courriel, par le même moteur (mêmes préférences, mêmes verrous), et elle échoue haut et clair si la
 * cause n'est pas réparée. Nominative, motivée, une seule fois.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, type Decor } from "./decor-de-facture.ts";

interface Ligne {
  objet_id: string;
  porte: string | null;
  cle_du_refus: string;
}

const laTour = (db: pg.PoolClient, d: Decor) =>
  enPersonne(
    db,
    d.operateur,
    async () =>
      (
        await db.query<Ligne>(
          "select * from plateforme.a_traiter() where famille = 'courriel_en_echec' and societe = $1",
          [d.tenant],
        )
      ).rows,
  );

/**
 * Le gabarit courriel de l'avis disparaît puis revient : la même ligne, avant et après. Toutes ses versions (une par
 * langue, et les versions corrigées d'une même langue) se décalent ensemble d'un millénaire, puis reviennent : un
 * jour fixe collisionnerait avec la clé (code, canal, langue, début) dès qu'une langue a deux versions.
 */
async function gabaritEnPanne(db: pg.PoolClient, enPanne: boolean) {
  await db.query("set local session_replication_role = replica");
  await db.query(
    `update notif.gabarits
        set effective_from = effective_from ${enPanne ? "+" : "-"} 365000
      where code = 'abonnement.a_payer' and canal = 'email'
        and ${enPanne ? "effective_from < date '2900-01-01'" : "effective_from > date '2900-01-01'"}`,
  );
  await db.query("set local session_replication_role = origin");
}

const reposter = (db: pg.PoolClient, qui: string, envoi: string, motif: string) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ r: { poste: boolean; abandon: string | null } }>(
      "select plateforme.notification_reposter($1, $2) as r",
      [envoi, motif],
    );
    return rows[0]!.r;
  });

async function unEchecDeCanal(db: pg.PoolClient) {
  const d = await decor(db, "solo");
  await gabaritEnPanne(db, true);
  await db.query(
    "select notif.emettre($1, 'abonnement.a_payer', jsonb_build_object('ttc', '119,000', 'devise', 'TND', 'offre', 'Solo', 'echeance_longue', '30/12/2026'), $2, 'sujet-reposte')",
    [d.tenant, d.titulaire],
  );
  const lignes = await laTour(db, d);
  assert.equal(lignes.length, 1, "l'échec du canal est listé");
  return { d, ligne: lignes[0]! };
}

describe("le re-poste d'un courriel en échec", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("la ligne dit sa porte ; la porte échoue tant que la cause n'est pas réparée, puis reposte une fois", async () => {
    await aBlanc(async (db) => {
      const { d, ligne } = await unEchecDeCanal(db);
      assert.equal(ligne.porte, "plateforme.notification_reposter");

      await assert.rejects(
        () => reposter(db, d.titulaire, ligne.objet_id, "x"),
        /refus\.reserve\.plateforme/,
      );
      await assert.rejects(
        () => reposter(db, d.operateur, ligne.objet_id, " "),
        /refus\.saisie\.incomplete/,
      );
      await assert.rejects(
        () => reposter(db, d.operateur, ligne.objet_id, "Gabarit rétabli"),
        /refus\.referentiel\.gabarit_absent/,
        "cause non réparée : la porte le dit, elle ne se replie sur rien",
      );
      assert.equal((await laTour(db, d)).length, 1, "et la ligne reste à traiter");

      await gabaritEnPanne(db, false);
      const r = await reposter(db, d.operateur, ligne.objet_id, "Gabarit rétabli");
      assert.equal(r.poste, true, "le courriel est décidé : la file le remettra");
      const { rows } = await db.query<{ decision: string; titre_rendu: string }>(
        `select decision, titre_rendu from notif.envois
          where destinataire = $1 and code = 'abonnement.a_payer' and canal = 'email'
            and sujet_cle = 'sujet-reposte' and motif_abandon is null`,
        [d.titulaire],
      );
      assert.equal(rows.length, 1);
      assert.equal(rows[0]!.decision, "a_remettre");
      assert.ok(
        !rows[0]!.titre_rendu.includes("{{"),
        "rendu avec les jetons de l'événement d'origine",
      );
      assert.equal((await laTour(db, d)).length, 0, "la ligne n'est plus à traiter");

      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where action = 'notif.courriel_reposte' and object_id = $1",
        [ligne.objet_id],
      );
      assert.equal(audit.rowCount, 1);
      assert.equal(audit.rows[0]!.actor, d.operateur, "nominatif");
      await assert.rejects(
        () => reposter(db, d.operateur, ligne.objet_id, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
        "reposté une fois, jamais deux",
      );
    });
  });

  it("retenu par une préférence de la personne, le re-poste le dit au lieu de forcer l'envoi", async () => {
    await aBlanc(async (db) => {
      const { d, ligne } = await unEchecDeCanal(db);
      await gabaritEnPanne(db, false);
      await db.query(
        `insert into notif.preferences (user_id, cadence) values ($1, 'jamais')
         on conflict (user_id) do update set cadence = 'jamais'`,
        [d.titulaire],
      );
      const r = await reposter(db, d.operateur, ligne.objet_id, "Gabarit rétabli");
      assert.equal(r.poste, false);
      assert.equal(r.abandon, "cadence", "la préférence de la personne est respectée, et dite");
      assert.equal((await laTour(db, d)).length, 0, "décidé, donc plus à traiter");
    });
  });
});
