/**
 * Un courriel décidé qui ne part pas se dit (lot S1b, audit des silences S17 et S18, R8).
 *
 * Avant : un courriel dont le destinataire n'avait plus d'adresse (ou dont le gabarit manquait) était
 * réservé puis rendu par personne, indéfiniment ; sans clé du transporteur rien ne partait et rien ne
 * le disait. Après : chaque courriel qui attend plus que le délai réglé est une ligne « courriel_bloque »
 * de la tour, avec sa cause nommée. Les relances d'impayé n'existent plus (I4, R1) : ni plafond d'essais
 * ni réglage de la tour ; un rappel resté en file ne part pas et n'est pas un blocage.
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

/** Un courriel décidé pour le titulaire, à la date voulue ; rend l'envoi du canal courriel. */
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

  it("un rappel d'impayé resté en file ne part pas et n'est pas un blocage : la facture impayée n'existe plus", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const modele = await unCourrielDecide(db, d, "abonnement.a_payer", 3, "a_payer:modele");
      // Un rappel posé avant la décision du 1er décembre 2026 : même rendu, sous le code d'un genre retiré.
      const { rows } = await db.query<{ id: string }>(
        `insert into notif.envois (tenant_id, destinataire, code, canal, gabarit_id, sujet_cle,
                                   titre_rendu, corps_rendu, decision, donnees, cree_le)
         select tenant_id, destinataire, 'impaye.rappel', canal, gabarit_id, sujet_cle,
                titre_rendu, corps_rendu, 'a_remettre', donnees, cree_le
           from notif.envois where id = $1 returning id`,
        [modele],
      );
      const rappel = rows[0]!.id;
      assert.equal(
        (await file(db)).includes(rappel),
        false,
        "la file ne remet jamais un rappel d'impayé",
      );
      assert.equal(
        (await laTour(db, d.operateur)).some((l) => l.objet_id === rappel),
        false,
        "ce n'est pas un courriel bloqué : rien n'est à traiter",
      );
      assert.ok(
        (await laTour(db, d.operateur)).some((l) => l.objet_id === modele),
        "un courriel d'un genre vivant, lui, attend à la tour",
      );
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
