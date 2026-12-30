/**
 * Un prix publié ne se réécrit jamais, et se dit à tous un mois avant (décisions du CEO, 28
 * novembre 2026 ; audit des prix D8 : trous mesurés, prototype `correctif_prototype.sql`).
 *
 *   1. Le préavis : un paramètre daté (`notif.preavis`, `grille.changement`, 30 jours). 29 jours
 *      sont refusés, 30 sont acceptés, un autre réglage change la limite sans toucher au code,
 *      et sans réglage la base refuse (jamais un repli à zéro).
 *   2. Un prix daté ne se réécrit pas : UPDATE des colonnes de prix et DELETE refusés, pour le
 *      propriétaire aussi ; deux prix pour la même date : un refus NOMMÉ ; une offre sans prix :
 *      un échec nommé.
 *   3. L'annonce naît avec la publication ; la porte de reprise est idempotente (une clé de sujet
 *      par personne, par `notif.emettre`) et n'envoie rien hors de l'application.
 *
 *   cd apps/api && node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-prix-publie-ne-se-reecrit-jamais.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, aBlanc, enPersonne, jourDe, pool, unePme } from "./decor-d-avance.ts";
import { enTour, refus, uneFactureEmise } from "./decor-d-un-avoir.ts";

type Ligne = Record<string, unknown> & { code: string; rang: number };
interface Grille {
  offres: Ligne[];
  recharges: Ligne[];
}

async function jours(db: pg.PoolClient) {
  await db.query("reset role");
  const { rows } = await db.query<{ jour: string; preavis: number }>(
    `select facturation.jour_de_la_plateforme()::text as jour,
            notif.preavis_en_vigueur('grille.changement', facturation.jour_de_la_plateforme()) as preavis`,
  );
  return rows[0]!;
}

/** Une date, `n` jours après le jour de la plateforme. */
async function dans(db: pg.PoolClient, n: number): Promise<string> {
  await db.query("reset role");
  const { rows } = await db.query<{ d: string }>(
    "select (facturation.jour_de_la_plateforme() + $1::int)::text as d",
    [n],
  );
  return rows[0]!.d;
}

async function grilleEnVigueur(db: pg.PoolClient, operateur: string): Promise<Grille> {
  return enTour(db, operateur, async () => {
    const { rows } = await db.query<{ g: Grille }>("select plateforme.grille_en_vigueur() as g");
    return rows[0]!.g;
  });
}

async function trous(db: pg.PoolClient, operateur: string, date: string, g: Grille) {
  return enTour(db, operateur, async () => {
    const { rows } = await db.query<{ code: string; detail: string }>(
      "select code, detail from plateforme.grille_trous($1, $2, $3)",
      [date, JSON.stringify(g.offres), JSON.stringify(g.recharges)],
    );
    return rows;
  });
}

async function publier(db: pg.PoolClient, operateur: string, date: string, g: Grille) {
  await enPersonne(db, operateur);
  try {
    const { rows } = await db.query<{ r: { grille_id: string } }>(
      "select plateforme.grille_publier($1, $2, $3, 'reconduction à l''identique') as r",
      [date, JSON.stringify(g.offres), JSON.stringify(g.recharges)],
    );
    return rows[0]!.r.grille_id;
  } finally {
    await db.query("reset role");
  }
}

describe("un prix publié ne se réécrit jamais", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  describe("le préavis est un paramètre", () => {
    it("le délai est en base : 30 jours, daté, et la tour en lit la première date permise", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const { preavis } = await jours(db);
        assert.equal(preavis, 30);
        const g = await grilleEnVigueur(db, s.operateur);
        const t = await trous(db, s.operateur, await dans(db, 1), g);
        const p = t.find((x) => x.code === "preavis_insuffisant");
        assert.ok(p, "demain n'est plus une date permise");
        assert.equal(p.detail, await dans(db, preavis), "une date, sans phrase : l'écran la dit");
      });
    });

    it("29 jours : refusé (`preavis_insuffisant`) ; 30 jours : accepté", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        for (const n of [1, 10, 29]) {
          const codes = (await trous(db, s.operateur, await dans(db, n), g)).map((x) => x.code);
          assert.ok(codes.includes("preavis_insuffisant"), `+${n} jours : ${codes}`);
        }
        for (const n of [30, 31, 400]) {
          assert.deepEqual(await trous(db, s.operateur, await dans(db, n), g), [], `+${n} jours`);
        }
        // La porte refuse comme les trous : un message qui nomme le trou.
        await enPersonne(db, s.operateur);
        const r = await refus(db, "select plateforme.grille_publier($1, $2, $3, 'essai')", [
          await dans(db, 29),
          JSON.stringify(g.offres),
          JSON.stringify(g.recharges),
        ]);
        assert.match(r!.message, /^refus\.grille\.trous\?trous=.*preavis_insuffisant/);
        await db.query("reset role");
        const { rows } = await db.query<{ n: string }>(
          "select count(*)::text as n from ref.offres where effective_from = $1",
          [await dans(db, 29)],
        );
        assert.equal(rows[0]!.n, "0", "rien n'a été publié");
      });
    });

    it("un autre réglage daté change la limite sans toucher au code ; sans réglage : `preavis_non_regle`", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        await db.query("reset role");
        await db.query(
          `insert into notif.preavis (code, jours, valid_from)
           values ('grille.changement', 45, facturation.jour_de_la_plateforme())`,
        );
        assert.ok(
          (await trous(db, s.operateur, await dans(db, 44), g)).some(
            (x) => x.code === "preavis_insuffisant",
          ),
        );
        assert.deepEqual(await trous(db, s.operateur, await dans(db, 45), g), []);

        await db.query("reset role");
        await db.query("delete from notif.preavis where code = 'grille.changement'");
        const codes = (await trous(db, s.operateur, await dans(db, 400), g)).map((x) => x.code);
        assert.deepEqual(codes, ["preavis_non_regle"], "jamais un préavis de repli à zéro");
      });
    });
  });

  describe("un prix daté ne se réécrit pas", () => {
    it("UPDATE des colonnes de prix et DELETE : refusés, propriétaire compris", async () => {
      await aBlanc(async (db) => {
        const cas = [
          "update ref.offres set prix_mensuel_ht = prix_mensuel_ht + 1",
          "update ref.offres set prix_siege_sup = prix_siege_sup + 1",
          "update ref.offres set prix_organisation_sup = prix_organisation_sup + 1",
          "update ref.offres set lectures_par_organisation = lectures_par_organisation + 1",
          "update ref.offres set effective_from = effective_from + 1",
          "update ref.offres set code = code",
          "delete from ref.offres",
          "update ref.recharges set prix_ht = prix_ht + 1",
          "update ref.recharges set lectures = lectures + 1",
          "update ref.recharges set effective_from = effective_from + 1",
          "delete from ref.recharges",
        ];
        for (const sql of cas) {
          const r = await refus(db, sql);
          assert.equal(r?.code, "23001", sql);
          assert.match(r!.message, /^R7 : /);
        }
        // Ce qui n'est pas un prix reste modifiable : les migrations d'avant se rejouent.
        assert.equal(await refus(db, "update ref.offres set rang = rang"), null);
      });
    });

    it("une période déjà payée ne change pas de prix : la facture émise reste, aucun complément n'apparaît", async () => {
      await aBlanc(async (db) => {
        const { s, pme, facture } = await uneFactureEmise(db);
        const avant = await db.query<{ ht: string }>(
          "select montant_ht::text as ht from facturation.factures where id = $1",
          [facture.id],
        );
        const g = structuredClone(await grilleEnVigueur(db, s.operateur));
        const solo = g.offres.find((o) => o.code === "solo")!;
        solo["prix_mensuel_ht"] = Number(solo["prix_mensuel_ht"]) + 1;
        const { preavis } = await jours(db);
        await publier(db, s.operateur, await dans(db, preavis), g);
        const { rows } = await db.query<{ ht: string }>(
          "select montant_ht::text as ht from facturation.factures where licence_id = $1 order by created_at",
          [pme.licence],
        );
        assert.deepEqual(rows, avant.rows);
      });
    });

    it("deux prix pour la même date : un refus NOMMÉ (`date_deja_publiee`), jamais un message brut de la base", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        const { preavis } = await jours(db);
        const date = await dans(db, preavis + 5);
        await publier(db, s.operateur, date, g);

        const codes = (await trous(db, s.operateur, date, g)).map((x) => x.code);
        assert.deepEqual(codes, ["date_deja_publiee"]);
        await enPersonne(db, s.operateur);
        const r = await refus(db, "select plateforme.grille_publier($1, $2, $3, 'doublon')", [
          date,
          JSON.stringify(g.offres),
          JSON.stringify(g.recharges),
        ]);
        assert.match(r!.message, /^refus\.grille\.trous\?trous=.*date_deja_publiee/);
        assert.doesNotMatch(r!.message, /duplicate key|unique/i);
      });
    });

    it("une offre sans prix, une recharge sans prix : échec nommé, rien de publié", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const { preavis } = await jours(db);
        const date = await dans(db, preavis);

        const sansPrix = structuredClone(await grilleEnVigueur(db, s.operateur));
        delete sansPrix.offres.find((o) => o.code === "team")!["prix_mensuel_ht"];
        const t = await trous(db, s.operateur, date, sansPrix);
        assert.ok(
          t.some((x) => x.code === "offre_incomplete" && x.detail === "team"),
          JSON.stringify(t),
        );
        await enPersonne(db, s.operateur);
        const r = await refus(db, "select plateforme.grille_publier($1, $2, $3, 'sans prix')", [
          date,
          JSON.stringify(sansPrix.offres),
          JSON.stringify(sansPrix.recharges),
        ]);
        assert.match(r!.message, /^refus\.grille\.trous\?trous=.*offre_incomplete/);

        const rechargeSansPrix = structuredClone(await grilleEnVigueur(db, s.operateur));
        delete rechargeSansPrix.recharges[0]!["prix_ht"];
        assert.ok(
          (await trous(db, s.operateur, date, rechargeSansPrix)).some(
            (x) => x.code === "recharge_incomplete",
          ),
        );
        await db.query("reset role");
        const { rows } = await db.query<{ n: string }>(
          "select count(*)::text as n from ref.offres where effective_from = $1",
          [date],
        );
        assert.equal(rows[0]!.n, "0");
      });
    });

    it("la trace est nominative : qui a publié, quand, pourquoi", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        const { preavis } = await jours(db);
        const id = await publier(db, s.operateur, await dans(db, preavis), g);
        const { rows } = await db.query<{ publie_par: string; motif: string }>(
          "select publie_par, motif from plateforme.grilles_publiees where id = $1",
          [id],
        );
        assert.equal(rows[0]!.publie_par, s.operateur);
        assert.ok(rows[0]!.motif.length > 0);
        assert.equal(
          (await refus(db, "update plateforme.grilles_publiees set motif = 'x'"))?.code,
          "23001",
        );
      });
    });
  });

  describe("l'annonce", () => {
    it("naît avec la publication, dans la même transaction, datée par le préavis", async () => {
      await aBlanc(async (db) => {
        const { s } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        const { preavis } = await jours(db);
        const date = await dans(db, preavis + 3);
        const id = await publier(db, s.operateur, date, g);
        const { rows } = await db.query<{
          effective_from: string;
          preavis_jours: number;
          a_annoncer_avant: string;
          annoncee_le: string | null;
        }>(
          `select effective_from::text, preavis_jours, a_annoncer_avant::text, annoncee_le::text
             from plateforme.annonces_de_prix where grille_id = $1`,
          [id],
        );
        assert.equal(rows.length, 1);
        assert.equal(rows[0]!.effective_from, date);
        assert.equal(rows[0]!.preavis_jours, preavis);
        assert.equal(rows[0]!.a_annoncer_avant, await dans(db, 3));
        assert.equal(rows[0]!.annoncee_le, null);
        // Elle ne se réécrit pas (hors compteurs de la reprise) et ne s'efface pas.
        assert.equal(
          (
            await refus(
              db,
              "update plateforme.annonces_de_prix set effective_from = effective_from + 1",
            )
          )?.code,
          "23001",
        );
        assert.equal((await refus(db, "delete from plateforme.annonces_de_prix"))?.code, "23001");
      });
    });

    it("la reprise : une alerte par personne, une seule fois, rien hors de l'application", async () => {
      await aBlanc(async (db) => {
        const { s, pme } = await uneFactureEmise(db);
        const g = await grilleEnVigueur(db, s.operateur);
        const { preavis } = await jours(db);
        const date = await dans(db, preavis);
        const id = await publier(db, s.operateur, date, g);

        const reprendre = (qui: string) =>
          enTour(db, qui, async () => {
            const { rows } = await db.query<{
              r: { emis: number; erreurs: number; annoncee: boolean };
            }>("select plateforme.annonce_de_prix_reprendre($1) as r", [id]);
            return rows[0]!.r;
          });

        const r1 = await reprendre(s.operateur);
        assert.ok(r1.emis >= 1, "au moins le titulaire de la licence d'essai");
        assert.equal(r1.erreurs, 0);
        assert.equal(r1.annoncee, true);

        const { rows: envois } = await db.query<{
          canal: string;
          sujet_cle: string;
          titre_rendu: string | null;
          donnees: Record<string, string>;
        }>(
          `select canal, sujet_cle, titre_rendu, donnees from notif.envois
            where destinataire = $1 and code = 'grille.changement'`,
          [pme.titulaire],
        );
        assert.equal(envois.length, 1, "une alerte pour le titulaire");
        assert.equal(envois[0]!.canal, "app");
        assert.equal(
          envois[0]!.sujet_cle,
          `grille:${id}:${pme.titulaire}`,
          "une clé de sujet par personne",
        );
        assert.match(
          envois[0]!.donnees["titre"] ?? "",
          /^Changement de tarif au \d{2}\/\d{2}\/\d{4}$/,
        );
        const { rows: mails } = await db.query<{ n: string }>(
          "select count(*)::text as n from notif.envois where code = 'grille.changement' and canal <> 'app'",
        );
        assert.equal(mails[0]!.n, "0", "aucun courriel, aucun SMS, aucun push");
        const { rows: dif } = await db.query<{ n: string }>(
          "select count(*)::text as n from notif.diffusions where code = 'grille.changement'",
        );
        assert.equal(dif[0]!.n, "0", "aucune diffusion n'ouvre le courriel");

        // Idempotente : une seconde reprise n'ajoute rien.
        const r2 = await reprendre(s.operateur);
        assert.equal(r2.emis, 0);
        const { rows: encore } = await db.query<{ n: string }>(
          "select count(*)::text as n from notif.envois where destinataire = $1 and code = 'grille.changement'",
          [pme.titulaire],
        );
        assert.equal(encore[0]!.n, "1");

        // Quelqu'un qui arrive ensuite (une autre société, son titulaire) est prévenu à la reprise
        // suivante, lui seul.
        const autre = await unePme(db, await jourDe(db, -1));
        const arrivant = autre.titulaire;
        const r3 = await reprendre(s.operateur);
        assert.equal(r3.emis, 1);
        const { rows: lui } = await db.query<{ n: string }>(
          "select count(*)::text as n from notif.envois where destinataire = $1 and code = 'grille.changement'",
          [arrivant],
        );
        assert.equal(lui[0]!.n, "1");

        // L'annonce est soldée, et chaque reprise a son auteur.
        const { rows: a } = await db.query<{ annoncee_le: string | null; destinataires: number }>(
          "select annoncee_le::text, destinataires from plateforme.annonces_de_prix where grille_id = $1",
          [id],
        );
        assert.ok(a[0]!.annoncee_le);
        assert.equal(a[0]!.destinataires, r1.emis + 1);
        const { rows: t } = await db.query<{ repris_par: string }>(
          "select repris_par from plateforme.annonces_de_prix_reprises where grille_id = $1",
          [id],
        );
        assert.equal(t.length, 3);
        assert.ok(t.every((x) => x.repris_par === s.operateur));

        // Et la tour la lit : plus rien à dire.
        const lue = await enTour(db, s.operateur, async () => {
          const { rows } = await db.query<{ restants: number; en_retard: boolean }>(
            "select restants, en_retard from plateforme.annonces_de_prix_lire() where grille_id = $1",
            [id],
          );
          return rows[0]!;
        });
        assert.deepEqual(lue, { restants: 0, en_retard: false });
      });
    });

    it("la reprise est réservée à la tour ; une annonce inconnue est un refus nommé", async () => {
      await aBlanc(async (db) => {
        const { s, pme } = await uneFactureEmise(db);
        await enPersonne(db, pme.titulaire);
        const client = await refus(db, "select plateforme.annonce_de_prix_reprendre($1)", [
          randomUUID(),
        ]);
        assert.match(client!.message, /^refus\.reserve\.plateforme$/);
        await enPersonne(db, s.operateur);
        const inconnue = await refus(db, "select plateforme.annonce_de_prix_reprendre($1)", [
          randomUUID(),
        ]);
        assert.match(inconnue!.message, /^refus\.annonce\.introuvable$/);
        const lire = await refus(db, "select * from plateforme.annonces_de_prix_lire()");
        assert.equal(lire, null);
        await enPersonne(db, pme.titulaire);
        const lireClient = await refus(db, "select * from plateforme.annonces_de_prix_lire()");
        assert.match(lireClient!.message, /^refus\.reserve\.plateforme$/);
      });
    });

    it("le gabarit existe en fr, en et ar, pour l'application et pour le courriel", async () => {
      await aBlanc(async (db) => {
        const { rows } = await db.query<{
          canal: string;
          locale: string;
          titre: string;
          corps: string;
        }>(
          `select canal, locale, titre, corps from notif.gabarits
            where code = 'grille.changement' order by canal, locale`,
        );
        assert.deepEqual(
          rows.map((r) => `${r.canal}:${r.locale}`),
          ["app:ar", "app:en", "app:fr", "email:ar", "email:en", "email:fr"],
        );
        for (const r of rows)
          assert.ok(r.titre.includes("{{date}}") && r.corps.length > 20, r.locale);
      });
    });
  });
});
