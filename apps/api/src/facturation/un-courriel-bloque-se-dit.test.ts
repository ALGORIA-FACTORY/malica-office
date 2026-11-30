/**
 * Un courriel décidé qui ne part pas se dit (lot S1b, audit des silences S17 et S18, R8).
 *
 * Avant : une relance d'impayé arrivée au plafond d'essais restait « à réessayer » pour toujours, sans
 * un mot ; l'absence de réglage des relances n'était qu'un avertissement du journal du serveur, redit
 * chaque heure ; un courriel dont le destinataire n'avait plus d'adresse (ou dont le gabarit
 * manquait) était réservé puis rendu par personne, indéfiniment ; sans clé du transporteur rien ne
 * partait et rien ne le disait. Après : chaque courriel qui attend plus que le délai réglé, ou qui a
 * atteint son plafond, ou que le réglage des relances retient, est une ligne « courriel_bloque » de la
 * tour, avec sa cause nommée et, quand il y en a une, sa porte.
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc } from "./decor-d-avance.ts";
import { decor, enPersonne, type Decor } from "./decor-de-facture.ts";

interface Bloque {
  famille: string;
  objet_id: string;
  societe: string;
  cle_du_refus: string;
  porte: string | null;
}

const laTour = (db: pg.PoolClient, operateur: string) =>
  enPersonne(
    db,
    operateur,
    async () =>
      (
        await db.query<Bloque>(
          "select * from plateforme.a_traiter() where famille = 'courriel_bloque'",
        )
      ).rows,
  );

const reglerLesRelances = (db: pg.PoolClient, operateur: string) =>
  enPersonne(db, operateur, async () => {
    await db.query("select plateforme.relances_regler(true, false, 'Essai')");
  });

/** Un courriel d'impayé décidé pour le titulaire, à la date voulue ; rend l'envoi du canal courriel. */
async function unCourrielDecide(
  db: pg.PoolClient,
  d: Decor,
  code: string,
  ageHeures: number,
  cle: string,
): Promise<string> {
  await db.query("select notif.emettre($1, $2, '{}'::jsonb, $3, $4, interval '400 days')", [
    d.tenant,
    code,
    d.titulaire,
    cle,
  ]);
  const { rows } = await db.query<{ id: string }>(
    "select id from notif.envois where destinataire = $1 and code = $2 and canal = 'email' and sujet_cle = $3",
    [d.titulaire, code, cle],
  );
  assert.equal(rows.length, 1, "le courriel est décidé");
  if (ageHeures > 0) {
    await db.query("alter table notif.envois disable trigger notif_envois_no_upd");
    await db.query(
      "update notif.envois set cree_le = now() - make_interval(hours => $2) where id = $1",
      [rows[0]!.id, ageHeures],
    );
    await db.query("alter table notif.envois enable trigger notif_envois_no_upd");
  }
  return rows[0]!.id;
}

const echouer = (db: pg.PoolClient, envoi: string, fois: number) =>
  db.query(
    "insert into notif.remises (envoi_id, resultat, erreur) select $1, 'echoue', 'HTTP 500' from generate_series(1, $2)",
    [envoi, fois],
  );

const file = async (db: pg.PoolClient) => {
  await db.query("set local role malica_api");
  try {
    return (
      await db.query<{ envoi_id: string }>(
        "select envoi_id from notif.reserver_courriels(500, interval '10 minutes')",
      )
    ).rows.map((r) => r.envoi_id);
  } finally {
    await db.query("reset role");
  }
};

describe("un courriel décidé qui ne part pas", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("au plafond d'essais, une relance d'impayé est une ligne de la tour ; la porte la reprend une fois", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      await reglerLesRelances(db, d.operateur);
      const plafond = (
        await db.query<{ n: number }>(
          "select (plateforme.relances_reglage() ->> 'tentatives_max')::int as n",
        )
      ).rows[0]!.n;
      const envoi = await unCourrielDecide(db, d, "impaye.rappel", 0, "f-1:rappel");
      await echouer(db, envoi, plafond);
      assert.equal((await file(db)).includes(envoi), false, "au plafond, la file n'y touche plus");

      const ligne = (await laTour(db, d.operateur)).find((l) => l.objet_id === envoi);
      assert.ok(ligne, "la tour le liste, tout de suite : un plafond atteint est définitif");
      assert.equal(ligne.cle_du_refus, "refus.relances.plafond_atteint");
      assert.equal(ligne.porte, "plateforme.relance_reprendre");

      const reprendre = (qui: string, motif: string) =>
        enPersonne(db, qui, async () => {
          const { rows } = await db.query<{ r: { envoi_id: string } }>(
            "select plateforme.relance_reprendre($1, $2) as r",
            [envoi, motif],
          );
          return rows[0]!.r;
        });
      await assert.rejects(() => reprendre(d.titulaire, "x"), /refus\.reserve\.plateforme/);
      await assert.rejects(() => reprendre(d.operateur, " "), /refus\.saisie\.incomplete/);
      const r = await reprendre(d.operateur, "Brevo rétabli, le client attend sa relance");
      assert.ok(r.envoi_id && r.envoi_id !== envoi, "une nouvelle ligne, avec ses essais à zéro");
      assert.ok((await file(db)).includes(r.envoi_id), "elle repart par la file");
      assert.equal(
        (await laTour(db, d.operateur)).some((l) => l.objet_id === envoi),
        false,
        "l'ancienne ligne n'est plus à traiter",
      );
      const audit = await db.query<{ actor: string }>(
        "select actor from audit.event_log where action = 'notif.relance_reprise' and object_id = $1",
        [envoi],
      );
      assert.equal(audit.rowCount, 1);
      assert.equal(audit.rows[0]!.actor, d.operateur, "nominatif");
      await assert.rejects(
        () => reprendre(d.operateur, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
        "reprise une fois, jamais deux",
      );
    });
  });

  it("sans réglage des relances : plus d'avertissement au journal, une ligne de la tour avec sa porte", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      // Aucune décision de la tour sur les relances : un courriel d'impayé déjà décidé attend.
      const envoi = await unCourrielDecide(db, d, "impaye.rappel", 0, "f-2:rappel");
      const avis: string[] = [];
      const ecoute = (m: { message?: string }) => avis.push(m.message ?? "");
      const emetteur = db as unknown as NodeJS.EventEmitter;
      emetteur.on("notice", ecoute);
      await file(db);
      emetteur.off("notice", ecoute);
      assert.deepEqual(avis, [], "la file ne dit plus son état par un avertissement du serveur");
      const ligne = (await laTour(db, d.operateur)).find((l) => l.objet_id === envoi);
      assert.ok(ligne, "c'est la tour qui le dit");
      assert.equal(ligne.cle_du_refus, "refus.relances.reglage_absent");
      assert.equal(ligne.porte, "plateforme.relances_regler");
    });
  });

  it("un destinataire sans adresse : la file le constate, ne le re-réserve pas sans fin, la tour le dit", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const envoi = await unCourrielDecide(db, d, "abonnement.a_payer", 3, "a_payer:orphelin");
      await db.query("update auth.users set email = null where id = $1", [d.titulaire]);
      assert.equal((await file(db)).includes(envoi), false, "rien à remettre sans adresse");
      const r = await db.query<{ resultat: string; erreur: string }>(
        "select resultat, erreur from notif.remises where envoi_id = $1",
        [envoi],
      );
      assert.equal(r.rowCount, 1, "l'échec est une remise écrite, pas une réservation qui expire");
      assert.equal(r.rows[0]!.resultat, "echoue");
      assert.match(r.rows[0]!.erreur, /^refus\.courriel\./);
      const ligne = (await laTour(db, d.operateur)).find((l) => l.objet_id === envoi);
      assert.ok(ligne, "la tour le liste : il attend depuis trois heures");
      assert.equal(ligne.cle_du_refus, "refus.courriel.destinataire_ou_gabarit_absent");
    });
  });

  it("un courriel qu'aucun travailleur n'a tenté depuis le délai réglé est à la tour ; un courriel récent, non", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const ancien = await unCourrielDecide(db, d, "abonnement.a_payer", 3, "a_payer:ancien");
      const recent = await unCourrielDecide(db, d, "abonnement.a_payer", 0, "a_payer:recent");
      const tour = await laTour(db, d.operateur);
      const ligne = tour.find((l) => l.objet_id === ancien);
      assert.ok(ligne, "sans clé du transporteur, un courriel attend ; la tour le voit");
      assert.equal(ligne.cle_du_refus, "refus.courriel.non_remis");
      assert.equal(
        tour.some((l) => l.objet_id === recent),
        false,
        "le délai n'est pas écoulé",
      );
      // La remise le sort de la liste.
      await db.query("insert into notif.remises (envoi_id, resultat) values ($1, 'remis')", [
        ancien,
      ]);
      assert.equal(
        (await laTour(db, d.operateur)).some((l) => l.objet_id === ancien),
        false,
      );
    });
  });

  it("un échec de remise répété se nomme sans livrer le texte brut de l'erreur", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const envoi = await unCourrielDecide(db, d, "abonnement.a_payer", 3, "a_payer:echec");
      await echouer(db, envoi, 2);
      const ligne = (await laTour(db, d.operateur)).find((l) => l.objet_id === envoi);
      assert.ok(ligne);
      assert.equal(ligne.cle_du_refus, "refus.courriel.remise_en_echec");
    });
  });
});
