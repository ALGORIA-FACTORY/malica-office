/**
 * La tour branche les lecteurs de zones — ce que la BASE en tient (10 décembre 2026).
 *
 * Décision du dirigeant : « quel que soit le modèle, géré par la tour, plug and play » —
 * fournisseur, modèle et budget en base. Ce que la base décide :
 *
 *   — la chaîne des zones n'est lue que par le serveur, et se sème À L'IDENTIQUE de ce qui
 *     tournait (Claude Haiku 5.5, puis deepseek-flash) : la migration ne change aucun appel ;
 *   — la tour branche un fournisseur (protocole, URL, accès, délai) : jamais une clé qui n'est
 *     pas une clé d'IA, jamais un jeton Google hors de Google ;
 *   — la tour règle un rang : un fournisseur branché, un modèle tarifé en `vision` chez LUI,
 *     deux fournisseurs distincts, un motif ; Gemini sur Vertex se branche sans code ;
 *   — la chaîne de la désignation, celle de l'assistant, n'en bouge pas ;
 *   — personne d'autre que la plateforme ne règle ni ne voit.
 *
 * Sous les VRAIS rôles, dans une transaction toujours annulée : rien ne reste en base.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types --test src/la-tour-branche-les-lecteurs-de-zones.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

// Le registre d'abord : il charge les dépôts dans l'ordre que leurs imports croisés exigent.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import { tour } from "./depots/tour.ts";
import { lireLaChaineDesZones } from "./malica/lecture/zones-par-ia.ts";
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
       values ('pme', 'PME de la chaîne des zones', 'TN', 'TND') returning id`,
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

const chaine = async (db: pg.PoolClient) => lireLaChaineDesZones(await capture.chaineDesZones(db));
/** Ce que l'écran des réglages dit au dossier : la valeur, et qui l'a arrêtée. */
const affiche = async (db: pg.PoolClient, pme: string, code: string) => {
  const { rows } = await db.query<{ valeur: string; origine: string }>(
    `select r.valeur, r.origine
       from app.reglage_comptable($1, app.pack_du_dossier($1, current_date), current_date) r
      where r.code = $2`,
    [pme, code],
  );
  return rows.map((r) => [r.valeur, r.origine]);
};
const VERTEX =
  "https://aiplatform.eu.rep.googleapis.com/v1/projects/malica-lecture/locations/eu/publishers/google/models/{modele}:generateContent";

describe("la chaîne des zones, en base", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("n'est lue que par le serveur, et se sème à l'identique de ce qui tournait", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      const r = await refus(db, () => capture.chaineDesZones(db));
      assert.equal(r?.code, "42501");
      assert.match(r!.message, /refus\.reserve\.serveur/);

      await sous(db, m.dirigeant, true);
      const c = await chaine(db);
      assert.deepEqual(
        c.map((x) => [x.rang, x.fournisseur, x.modele, x.protocole, x.url, x.acces, x.delaiMs]),
        [
          [
            1,
            "anthropic",
            "claude-haiku-5-5",
            "anthropic",
            "https://api.anthropic.com/v1/messages",
            { acces: "cle", cleEnv: "ANTHROPIC_API_KEY" },
            90000,
          ],
          [
            2,
            "deepseek",
            "deepseek-flash",
            "openai",
            "https://api.deepseek.com/chat/completions",
            { acces: "cle", cleEnv: "DEEPSEEK_API_KEY" },
            300000,
          ],
        ],
      );
    });
  });

  it("reprend les budgets que la tour avait réglés sur la désignation, sans rien rallumer", async () => {
    await aBlanc(async (db) => {
      // La semence des zones vient de la désignation EN VIGUEUR à la séparation : un plafond
      // baissé ou mis à zéro par la tour reste tel quel, jamais remis aux valeurs d'origine.
      const { rows } = await db.query<{ rang: number; ecart: boolean }>(
        `with designation as (
           select distinct on (r.rang) r.rang, r.fournisseur, r.periode, r.plafond_usd
             from plateforme.reglages_designation r
            where r.decide_le <= timestamptz '2026-12-10 00:00:00+00'
            order by r.rang, r.decide_le desc, r.id desc
         ), semence as (
           select distinct on (z.rang) z.rang, z.fournisseur, z.periode, z.plafond_usd
             from plateforme.reglages_zones z
            where z.decide_le = timestamptz '2026-12-10 00:00:00+00'
            order by z.rang, z.id
         )
         select s.rang,
                (s.fournisseur, s.periode, s.plafond_usd)
                  is distinct from (d.fournisseur, d.periode, d.plafond_usd) as ecart
           from semence s
           left join designation d using (rang)
          order by s.rang`,
      );
      assert.deepEqual(rows, [
        { rang: 1, ecart: false },
        { rang: 2, ecart: false },
      ]);
    });
  });

  it("chaque maillon en vigueur a un tarif de lecture d'image chez son fournisseur (R8)", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query(
        `select m->>'modele' as modele from jsonb_array_elements(app.chaine_des_zones()) m
          where not exists (
            select 1 from agents.model_pricing p
             where p.provider = m->>'fournisseur' and p.model = m->>'modele' and p.role = 'vision'
               and p.effective_from <= current_date
               and (p.effective_to is null or p.effective_to >= current_date))`,
      );
      assert.deepEqual(rows, []);
    });
  });

  it("livrées éteintes : le pack les active, un budget de 0 $ les retient, et la tour les allume seule", async () => {
    await aBlanc(async (db, m) => {
      const { rows } = await db.query<{ v: string }>(
        "select value_text as v from ref.socle_params where code = 'lecture.zones_ia'",
      );
      assert.deepEqual([...new Set(rows.map((r) => r.v))], ["active"]);

      await sous(db, m.dirigeant, true);
      const livree = await chaine(db);
      assert.deepEqual(
        livree.map((z) => z.epuise),
        [true, true],
        "aucun maillon n'est appelable",
      );
      assert.deepEqual(await affiche(db, m.pme, "lecture.zones_ia"), [["coupee", "pack"]]);

      await sous(db, m.operateur);
      await tour.reglerZones(db, 1, "anthropic", "claude-haiku-5-5", "mois", "5", "Budget accordé");
      await sous(db, m.dirigeant, true);
      assert.deepEqual(
        (await chaine(db)).map((z) => z.epuise),
        [false, true],
      );
      assert.deepEqual(await affiche(db, m.pme, "lecture.zones_ia"), [["active", "pack"]]);
    });
  });

  it("la relecture de nuit se dit coupée au cabinet tant que la tour ne l'ouvre pas", async () => {
    // Une décision de la tour par transaction : deux décisions du même `now()` n'ont pas d'ordre.
    for (const [actif, dit] of [
      [false, "coupee"],
      [true, "active"],
    ] as const)
      await aBlanc(async (db, m) => {
        await sous(db, m.operateur);
        await tour.reglerRelectureNuit(
          db,
          {
            actif,
            fenetreDebut: "22:00",
            fenetreFin: "06:00",
            plafondUsd24hPlateforme: "20",
            plafondUsd24hDossier: "1",
            relecturesMax24hDossier: 200,
            partMaxPlafondMensuel: "0.5",
            alerteRetardNuits: 2,
          },
          "Essai : la passe de nuit",
        );
        await sous(db, m.dirigeant);
        assert.deepEqual(await affiche(db, m.pme, "lecture.relecture_nuit"), [[dit, "pack"]]);
      });
  });

  it("la tour branche Gemini sur Vertex et le met en repli : sans code, la désignation intacte", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant, true);
      const designationAvant = await capture.chaineDeDesignation(db);

      await sous(db, m.operateur);
      await tour.reglerZones(
        db,
        2,
        "vertex-eu",
        "gemini-3.5-flash-lite",
        "mois",
        "5",
        "Essai : Gemini en repli",
      );
      await tour.reglerZones(db, 1, "anthropic", "claude-haiku-5-5", "mois", "5", "Essai : budget");
      await sous(db, m.dirigeant, true);
      const c = await chaine(db);
      assert.equal(c[1]!.fournisseur, "vertex-eu");
      assert.equal(c[1]!.protocole, "gemini");
      assert.deepEqual(c[1]!.acces, { acces: "gcp" });
      assert.equal(c[1]!.url, VERTEX.replace("{modele}", "gemini-3.5-flash-lite"));
      assert.equal(c[1]!.epuise, false);
      assert.deepEqual(
        await capture.chaineDeDesignation(db),
        designationAvant,
        "la désignation n'a pas bougé",
      );

      // La dépense de Gemini au journal le rapproche de son plafond, et de lui seul.
      await db.query("reset role");
      await db.query(
        `insert into agents.agent_runs (tenant_id, agent, model, sovereign, cost, status, created_by)
         values ($1, 'malica.lecture.zones', 'gemini-3.5-flash-lite', false, 5, 'ok', $2)`,
        [m.pme, m.dirigeant],
      );
      await sous(db, m.dirigeant, true);
      const apres = await chaine(db);
      assert.equal(apres[1]!.epuise, true);
      assert.equal(apres[0]!.epuise, false);
    });
  });

  it("la tour ne règle qu'un fournisseur branché, un modèle tarifé chez lui, deux fournisseurs", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.operateur);
      const cas: Array<[() => Promise<unknown>, RegExp]> = [
        [
          () => tour.reglerZones(db, 2, "inconnu", "gemini-3.5-flash-lite", "mois", "5", "x"),
          /refus\.zones\.fournisseur_inconnu/,
        ],
        [
          () => tour.reglerZones(db, 2, "vertex-eu", "claude-haiku-5-5", "mois", "5", "x"),
          /refus\.zones\.modele_sans_tarif/,
        ],
        [
          () => tour.reglerZones(db, 2, "deepseek", "deepseek-chat", "mois", "5", "x"),
          /refus\.zones\.modele_sans_tarif/,
        ],
        [
          () => tour.reglerZones(db, 2, "anthropic", "claude-haiku-5-5", "mois", "5", "x"),
          /refus\.zones\.meme_fournisseur/,
        ],
        [
          () => tour.reglerZones(db, 3, "vertex-eu", "gemini-3.5-flash-lite", "mois", "5", "x"),
          /refus\.zones\.saisie/,
        ],
        [
          () => tour.reglerZones(db, 2, "vertex-eu", "gemini-3.5-flash-lite", "mois", "5", " "),
          /refus\.zones\.saisie/,
        ],
      ];
      for (const [appel, attendu] of cas) {
        const r = await refus(db, appel);
        assert.match(r?.message ?? "passé", attendu);
      }
    });
  });

  it("la tour branche un fournisseur : jamais une clé hors des clés d'IA, jamais un jeton Google hors de Google", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.operateur);
      const mistral = "https://api.mistral.ai/v1/chat/completions";
      for (const [cle, acces, url] of [
        ["BREVO_API_KEY", "cle", mistral],
        ["JWT_SECRET", "cle", mistral],
        [null, "cle", mistral],
        [null, "gcp", mistral],
        ["IA_MISTRAL_API_KEY", "cle", "http://api.mistral.ai/v1/chat/completions"],
      ] as const) {
        const r = await refus(db, () =>
          tour.reglerFournisseurIa(db, "mistral", "openai", url, acces, cle, 60000, "x"),
        );
        assert.match(
          r?.message ?? "passé",
          /refus\.fournisseur_ia\.acces/,
          `${String(cle)} ${acces} ${url}`,
        );
      }
      const r = await refus(db, () =>
        tour.reglerFournisseurIa(
          db,
          "Mistral AI",
          "openai",
          mistral,
          "cle",
          "IA_MISTRAL_API_KEY",
          60000,
          "x",
        ),
      );
      assert.match(r?.message ?? "passé", /refus\.fournisseur_ia\.saisie/);

      // Bien formé : branché ; il a besoin d'un tarif avant d'entrer dans la chaîne (R8).
      await tour.reglerFournisseurIa(
        db,
        "mistral",
        "openai",
        mistral,
        "cle",
        "IA_MISTRAL_API_KEY",
        60000,
        "Essai : Mistral",
      );
      const etat = (await tour.zones(db)) as {
        fournisseurs: Array<{ fournisseur: string; cle_env: string | null }>;
      };
      assert.deepEqual(
        etat.fournisseurs.find((f) => f.fournisseur === "mistral")?.cle_env,
        "IA_MISTRAL_API_KEY",
      );
      const sansTarif = await refus(db, () =>
        tour.reglerZones(db, 2, "mistral", "mistral-small-4", "mois", "5", "x"),
      );
      assert.match(sansTarif?.message ?? "passé", /refus\.zones\.modele_sans_tarif/);
    });
  });

  it("personne d'autre que la plateforme ne règle ni ne voit", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      for (const appel of [
        () => tour.zones(db),
        () => tour.reglerZones(db, 2, "vertex-eu", "gemini-3.5-flash-lite", "mois", "5", "x"),
        () =>
          tour.reglerFournisseurIa(
            db,
            "x",
            "openai",
            "https://x.example.com/",
            "cle",
            "IA_X_API_KEY",
            60000,
            "x",
          ),
      ]) {
        const r = await refus(db, appel);
        assert.equal(r?.code, "42501");
        assert.match(r!.message, /refus\.reserve\.plateforme/);
      }
      for (const table of [
        "plateforme.reglages_zones",
        "plateforme.reglages_fournisseurs_ia",
        "plateforme.fournisseurs_ia",
      ]) {
        const { rows } = await db.query(`select count(*)::int as n from ${table}`);
        assert.equal((rows[0] as { n: number }).n, 0, `${table} invisible hors plateforme`);
      }
    });
  });

  it("un réglage ne se réécrit pas", async () => {
    await aBlanc(async (db) => {
      for (const sql of [
        "update plateforme.reglages_zones set plafond_usd = 0",
        "delete from plateforme.reglages_fournisseurs_ia",
        "update plateforme.fournisseurs_ia set code = code",
      ]) {
        const r = await refus(db, () => db.query(sql));
        assert.ok(r, sql);
      }
    });
  });
});
