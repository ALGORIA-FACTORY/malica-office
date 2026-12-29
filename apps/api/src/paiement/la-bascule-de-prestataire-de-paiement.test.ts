/**
 * TOU-09 (recette v29) — « prestataires de paiement : clés (jamais affichées), activation, bascule ».
 *
 * La bascule : la tour passe d'un prestataire à un autre, motif à l'appui. Ce que l'épreuve tient :
 *
 *   - UN SEUL prestataire est en vigueur à la fois : le dernier choix. Toute la chaîne (simulateur, ClicToPay,
 *     Flouci, fermé, retour) se lit à chaque pas par ce que le serveur lit pour ouvrir un paiement
 *     (`reglageEnVigueur` → `prestataireDuReglage`), pas par une copie de la règle ;
 *   - les choix passés restent, dans l'ordre, avec leur motif et leur auteur ; aucun ne se réécrit ni ne s'efface ;
 *   - une bascule que la base refuse ne change rien : sans adresse d'API, vers un hôte qui n'est pas celui du
 *     prestataire, sans adresse de retour https, sans motif, vers un prestataire inconnu ou hors ligne, ou de la
 *     part de qui n'est pas opérateur ;
 *   - le prestataire choisi sans ses secrets reste FERMÉ : la bascule ne l'ouvre pas dans le vide ;
 *   - la clé ne s'affiche jamais : ce que la tour lit dit seulement si elle est posée (oui ou non), jamais sa valeur.
 *
 * Tout dans une transaction annulée ; les secrets sont des valeurs d'essai passées en paramètre, jamais l'environnement.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/paiement/la-bascule-de-prestataire-de-paiement.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { reglageEnVigueur } from "../depots/facturation.ts";
import { tour } from "../depots/tour.ts";
import { personnesDEssai } from "../personne-d-essai.ts";
import { prestataireDuReglage, type ReglagePaiement } from "./prestataires.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

const RETOUR = "https://pilote.exemple.tn";
const API_CLICTOPAY = "https://test.clictopay.com/payment/rest/";
const API_FLOUCI = "https://developers.flouci.com/api/";
/** Des secrets d'essai, reconnaissables : s'ils apparaissaient quelque part, ce serait une fuite. */
const SECRETS = {
  CLICTOPAY_UTILISATEUR: "u-essai-bascule",
  CLICTOPAY_MOT_DE_PASSE: "MOT-DE-PASSE-CLICTOPAY-DE-LA-BASCULE",
  FLOUCI_CLE_PUBLIQUE: "CLE-PUBLIQUE-FLOUCI-DE-LA-BASCULE",
  FLOUCI_CLE_PRIVEE: "CLE-PRIVEE-FLOUCI-DE-LA-BASCULE",
} as const;

interface Monde {
  operateur: string;
  client: string;
}

async function aBlanc<T>(corps: (db: pg.PoolClient, m: Monde) => Promise<T>): Promise<T> {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    const [operateur, client] = [randomUUID(), randomUUID()];
    await personnesDEssai(db, operateur, client);
    await db.query("insert into app.platform_operators (user_id, note) values ($1, 'recette')", [
      operateur,
    ]);
    return await corps(db, { operateur, client });
  } finally {
    await db.query("rollback");
    db.release();
  }
}

async function sous(db: pg.PoolClient, personne: string): Promise<void> {
  await db.query("reset role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
}

async function refus(db: pg.PoolClient, appel: () => Promise<unknown>): Promise<string | null> {
  await db.query("savepoint essai");
  try {
    await appel();
    await db.query("release savepoint essai");
    return null;
  } catch (e) {
    await db.query("rollback to savepoint essai");
    return (e as { code?: string }).code ?? "inconnu";
  }
}

/**
 * Une bascule, par la tour, puis le temps qui passe : dans une transaction, `now()` ne bouge pas, et deux choix
 * du même instant ne s'ordonnent pas. En production chaque geste est sa propre transaction ; ici on décale
 * la date du choix qui vient d'être inscrit, le seul encore daté de `now()` (la garde « ne se réécrit pas » est levée le temps du décalage, dans
 * la transaction annulée).
 */
let pas = 0;
async function basculer(
  db: pg.PoolClient,
  m: Monde,
  prestataire: string,
  urlApi: string | null,
  motif = "bascule d'essai",
): Promise<void> {
  await sous(db, m.operateur);
  await tour.reglerPaiement(db, prestataire, urlApi, RETOUR, motif);
  await db.query("reset role");
  pas += 1;
  await db.query(
    "alter table plateforme.reglages_paiement disable trigger reglages_paiement_ne_se_reecrivent_pas",
  );
  await db.query(
    `update plateforme.reglages_paiement set decide_le = now() + make_interval(mins => $1)
      where decide_le = now() and decide_par = $2`,
    [pas, m.operateur],
  );
  await db.query(
    "alter table plateforme.reglages_paiement enable trigger reglages_paiement_ne_se_reecrivent_pas",
  );
}

/** Ce que le serveur lit pour ouvrir un paiement, à l'instant. */
async function enVigueur(db: pg.PoolClient, env: Record<string, string> = {}) {
  const r = (await reglageEnVigueur(db)) as ReglagePaiement;
  return { reglage: r, ouvert: prestataireDuReglage(r, env) };
}

describe("TOU-09 : la bascule de prestataire de paiement", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("un seul prestataire à la fois : chaque bascule devient le prestataire du serveur, le précédent se ferme", async () => {
    await aBlanc(async (db, m) => {
      const tout = { ...SECRETS, NODE_ENV: "test" };
      await sous(db, m.client);
      assert.equal((await enVigueur(db, tout)).ouvert, null, "fermé tant que la tour n'a rien dit");

      await basculer(db, m, "simulateur", null);
      await sous(db, m.client);
      assert.equal((await enVigueur(db, tout)).ouvert?.prestataire.code, "simulateur");

      await basculer(db, m, "clictopay", API_CLICTOPAY);
      await sous(db, m.client);
      let v = await enVigueur(db, tout);
      assert.equal(v.reglage.prestataire, "clictopay");
      assert.equal(v.ouvert?.prestataire.code, "clictopay");
      assert.equal(v.ouvert?.prestataire.simule, false, "le simulateur est fermé : un seul actif");

      await basculer(db, m, "flouci", API_FLOUCI);
      await sous(db, m.client);
      v = await enVigueur(db, tout);
      assert.equal(v.reglage.prestataire, "flouci");
      assert.equal(v.ouvert?.prestataire.code, "flouci", "ClicToPay est fermé : un seul actif");

      await basculer(db, m, "aucun", null, "retour à l'arrêt");
      await sous(db, m.client);
      assert.equal(
        (await enVigueur(db, tout)).ouvert,
        null,
        "aucun : le paiement en ligne est fermé",
      );

      await basculer(db, m, "clictopay", API_CLICTOPAY, "on revient à ClicToPay");
      await sous(db, m.client);
      assert.equal((await enVigueur(db, tout)).ouvert?.prestataire.code, "clictopay");
    });
  });

  it("les choix passés restent, dans l'ordre, avec leur motif et leur auteur ; aucun ne se réécrit", async () => {
    await aBlanc(async (db, m) => {
      await basculer(db, m, "simulateur", null, "premier choix");
      await basculer(db, m, "flouci", API_FLOUCI, "second choix");
      await basculer(db, m, "clictopay", API_CLICTOPAY, "troisième choix");
      await db.query("reset role");
      const { rows } = await db.query<{ prestataire: string; motif: string; decide_par: string }>(
        `select prestataire, motif, decide_par from plateforme.reglages_paiement
          where decide_par = $1 order by decide_le`,
        [m.operateur],
      );
      assert.deepEqual(
        rows.map((r) => [r.prestataire, r.motif]),
        [
          ["simulateur", "premier choix"],
          ["flouci", "second choix"],
          ["clictopay", "troisième choix"],
        ],
      );
      assert.ok(rows.every((r) => r.decide_par === m.operateur));
      // Ni l'opérateur ni le rôle d'administration ne réécrivent un choix passé.
      for (const personne of [m.operateur, null]) {
        if (personne) await sous(db, personne);
        for (const sql of [
          "update plateforme.reglages_paiement set prestataire = 'aucun'",
          "delete from plateforme.reglages_paiement",
        ])
          assert.notEqual(
            await refus(db, () => db.query(sql)),
            null,
            `${personne ?? "admin"} : ${sql}`,
          );
        await db.query("reset role");
      }
    });
  });

  it("une bascule refusée ne change rien : le prestataire en vigueur reste celui d'avant", async () => {
    await aBlanc(async (db, m) => {
      await basculer(db, m, "simulateur", null, "point de départ");
      await sous(db, m.operateur);
      const avant = (await enVigueur(db)).reglage;
      const essais: Array<[string, () => Promise<unknown>, string]> = [
        [
          "ClicToPay sans adresse d'API",
          () => tour.reglerPaiement(db, "clictopay", null, RETOUR, "x"),
          "23514",
        ],
        [
          "ClicToPay vers l'API d'un autre prestataire",
          () => tour.reglerPaiement(db, "clictopay", API_FLOUCI, RETOUR, "x"),
          "23514",
        ],
        [
          "Flouci vers un hôte quelconque",
          () => tour.reglerPaiement(db, "flouci", "https://exemple.evil/api/", RETOUR, "x"),
          "23514",
        ],
        [
          "adresse d'API en http",
          () => tour.reglerPaiement(db, "clictopay", "http://test.clictopay.com/", RETOUR, "x"),
          "23514",
        ],
        [
          "sans adresse de retour https",
          () => tour.reglerPaiement(db, "flouci", API_FLOUCI, "http://pilote.exemple.tn", "x"),
          "23514",
        ],
        ["sans motif", () => tour.reglerPaiement(db, "simulateur", null, RETOUR, "   "), "22023"],
        [
          "prestataire inconnu",
          () => tour.reglerPaiement(db, "paypal", null, RETOUR, "x"),
          "23503",
        ],
        [
          "virement, hors ligne",
          () => tour.reglerPaiement(db, "virement", null, RETOUR, "x"),
          "23514",
        ],
      ];
      for (const [nom, appel, code] of essais) {
        const obtenu = await refus(db, appel);
        // Le motif vide est refusé par la porte du dépôt (22023) ou par la table (23514) : un refus, de l'une ou l'autre.
        assert.ok(
          obtenu === code || (nom === "sans motif" && obtenu === "23514"),
          `${nom} : ${obtenu}`,
        );
      }
      assert.deepEqual((await enVigueur(db)).reglage, avant, "rien n'a bougé");
    });
  });

  it("un client ne bascule pas le prestataire de la tour", async () => {
    await aBlanc(async (db, m) => {
      await basculer(db, m, "simulateur", null, "point de départ");
      await sous(db, m.client);
      assert.equal(
        await refus(db, () => tour.reglerPaiement(db, "flouci", API_FLOUCI, RETOUR, "essai")),
        "42501",
      );
      assert.equal(
        (await refus(db, () =>
          db.query(
            "insert into plateforme.reglages_paiement (prestataire, url_retour, motif, decide_par) values ('simulateur', 'https://x.tn', 'x', $1)",
            [m.client],
          ),
        )) !== null,
        true,
        "ni par la table",
      );
      assert.equal((await enVigueur(db, { NODE_ENV: "test" })).reglage.prestataire, "simulateur");
    });
  });

  it("choisi sans ses secrets, un prestataire reste fermé : la bascule ne l'ouvre pas dans le vide", async () => {
    await aBlanc(async (db, m) => {
      await basculer(db, m, "clictopay", API_CLICTOPAY, "sans secrets");
      await sous(db, m.client);
      assert.equal((await enVigueur(db, {})).ouvert, null);
      assert.equal(
        (await enVigueur(db, { CLICTOPAY_UTILISATEUR: SECRETS.CLICTOPAY_UTILISATEUR })).ouvert,
        null,
        "un seul des deux secrets ne suffit pas",
      );
      assert.equal((await enVigueur(db, SECRETS)).ouvert?.prestataire.code, "clictopay");
      await basculer(db, m, "flouci", API_FLOUCI, "Flouci sans ses clés");
      await sous(db, m.client);
      assert.equal(
        (await enVigueur(db, { CLICTOPAY_UTILISATEUR: "u", CLICTOPAY_MOT_DE_PASSE: "m" })).ouvert,
        null,
        "les secrets de ClicToPay n'ouvrent pas Flouci",
      );
    });
  });

  it("la clé ne s'affiche jamais : la tour lit « posée » ou « non posée », jamais la valeur", async () => {
    await aBlanc(async (db, m) => {
      await basculer(db, m, "clictopay", API_CLICTOPAY, "affichage de la clé");
      await sous(db, m.operateur);
      const rempli = JSON.stringify(
        await (async () => {
          const sauvegarde = { ...process.env };
          Object.assign(process.env, SECRETS);
          try {
            return await tour.reglagePaiement(db);
          } finally {
            for (const k of Object.keys(SECRETS)) {
              if (sauvegarde[k] === undefined) delete process.env[k];
              else process.env[k] = sauvegarde[k];
            }
          }
        })(),
      );
      assert.ok(rempli.includes('"secrets_poses":true'), "posée : oui");
      for (const [nom, valeur] of Object.entries(SECRETS))
        assert.ok(!rempli.includes(valeur), `la valeur de ${nom} ne sort pas`);
      const vide = JSON.stringify(await tour.reglagePaiement(db));
      assert.ok(vide.includes('"secrets_poses":false'), "non posée : non");
      // Ce que tout client lit du réglage ne porte aucune clé non plus.
      await sous(db, m.client);
      const lu = JSON.stringify((await db.query("select public.paiement_reglage() as r")).rows[0]);
      for (const valeur of Object.values(SECRETS)) assert.ok(!lu.includes(valeur));
    });
  });
});
