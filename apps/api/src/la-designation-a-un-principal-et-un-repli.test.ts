/**
 * La désignation a un principal et un repli — ce que la BASE en tient.
 *
 * Décision du dirigeant du 8 novembre 2026 : Claude désigne, DeepSeek prend la
 * main en cas de panne ou de budget épuisé, les deux budgets épuisés on
 * s'arrête. La logique de la chaîne est éprouvée sans base ni réseau
 * (`malica/lecture/designation.test.ts`) ; ici, ce que la base décide :
 *
 *   — la chaîne n'est lue que par le serveur (la dépense d'un fournisseur est
 *     celle de toute la plateforme) ;
 *   — semée telle que décidée : Claude au rang 1, DeepSeek au rang 2 ;
 *   — un maillon est `epuise` dès que la dépense de SA période atteint son
 *     plafond, et la dépense est celle du FOURNISSEUR, au journal ;
 *   — la tour règle un rang (modèle, période, plafond), daté et motivé ; elle
 *     ne peut nommer qu'un modèle tarifé (R8) et jamais deux fois le même
 *     fournisseur ; personne d'autre ne règle ni ne voit ;
 *   — l'ordre se change en un geste, les trois ensemble (27 décembre 2026) ; une IA arrêtée n'est
 *     plus appelée, et garde son budget.
 *
 * Sous les VRAIS rôles (`authenticated`, la personne en claim), dans une
 * transaction toujours annulée : rien ne reste en base.
 *
 *   DATABASE_URL_ADMIN=… node --experimental-strip-types --test src/la-designation-a-un-principal-et-un-repli.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import type { EtatDesSecours } from "@malica/socle/ports/repositories";
import pg from "pg";

// Le registre d'abord : il charge les dépôts dans l'ordre que leurs imports croisés exigent.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import { conseil } from "./depots/conseil.ts";
import { tour } from "./depots/tour.ts";
import { lireLaChaine } from "./malica/lecture/designation.ts";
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
       values ('pme', 'PME de la chaîne de désignation', 'TN', 'TND') returning id`,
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

interface Modele {
  modele: string;
  plafond?: string;
  en_marche?: boolean;
  role?: string;
}
const modele = ({ modele, plafond = "5", en_marche = true, role = "chat" }: Modele) =>
  ({ lecteur: "modele", modele, role, en_marche, plafond }) as const;
const GOOGLE = { lecteur: "google", en_marche: true, pages_par_mois: 1000 } as const;
/** Régler les trois : Google, puis ces deux modèles. */
const regler = (db: pg.PoolClient, a: Modele, b: Modele, motif = "Essai") =>
  tour.reglerSecours(db, [GOOGLE, modele(a), modele(b)], motif) as Promise<EtatDesSecours>;
const secours = (db: pg.PoolClient) => tour.secours(db) as Promise<EtatDesSecours>;

const repondent = (db: pg.PoolClient, fournisseurs: string[]) =>
  db.query("select plateforme.conversation_regler($1, 'Essai')", [fournisseurs]);

const chaine = async (db: pg.PoolClient) => lireLaChaine(await capture.chaineDeDesignation(db));

describe("la chaîne de désignation, en base", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("n'est lue que par le serveur, et porte la décision : Claude, puis DeepSeek", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      const r = await refus(db, () => capture.chaineDeDesignation(db));
      assert.equal(r?.code, "42501");
      assert.match(r!.message, /refus\.reserve\.serveur/);

      await sous(db, m.dirigeant, true);
      const c = await chaine(db);
      assert.deepEqual(
        c.map((x) => [x.rang, x.fournisseur]),
        [
          [1, "anthropic"],
          [2, "deepseek"],
        ],
      );
      assert.ok(c[0]!.modele.startsWith("claude-"), "le principal est un modèle Claude");
    });
  });

  it("Google se choisit dans la tour, avec son accès ; l'assistant ne l'ajoute que sur un choix à part", async () => {
    await aBlanc(async (db, m) => {
      const assistant = async () =>
        lireLaChaine(await conseil.chaineDeLAssistant(db)).map((x) => [
          x.fournisseur,
          x.modele,
          x.gemini?.url ?? null,
        ]);
      await sous(db, m.dirigeant);
      assert.equal((await refus(db, () => conseil.chaineDeLAssistant(db)))?.code, "42501");
      await sous(db, m.dirigeant, true);
      const avant = await assistant();
      assert.deepEqual(avant.map((x) => x[0]).sort(), ["anthropic", "deepseek"]);

      const gemini = { modele: "gemini-3.5-flash-lite" };
      const autre = { modele: "claude-haiku-5-5" };
      for (const rang of [1, 2]) {
        await db.query("savepoint rang");
        await sous(db, m.operateur);
        const { modeles } = await secours(db);
        assert.ok(modeles.some((x) => x.modele === gemini.modele));
        await (rang === 1 ? regler(db, gemini, autre) : regler(db, autre, gemini));
        await sous(db, m.dirigeant, true);
        const google = (await chaine(db)).find((x) => x.rang === rang)!;
        assert.equal(google.fournisseur, "vertex-eu");
        assert.deepEqual(google.gemini?.acces, { acces: "gcp" });
        assert.match(
          google.gemini!.url,
          /googleapis\.com\/.*gemini-3\.5-flash-lite:generateContent$/,
        );
        assert.deepEqual(await assistant(), avant, "lire une pièce n'est pas répondre");

        await sous(db, m.operateur);
        await repondent(db, ["anthropic", "deepseek", "vertex-eu"]);
        await sous(db, m.dirigeant, true);
        const apres = await assistant();
        assert.deepEqual(
          apres.filter((x) => x[0] !== "vertex-eu"),
          avant,
          "l'assistant garde les deux autres, même quand Google prend leur rang",
        );
        assert.deepEqual(
          apres.filter((x) => x[0] === "vertex-eu"),
          [["vertex-eu", "gemini-3.5-flash-lite", google.gemini!.url]],
        );

        // Un autre réglage du conseil ne défait pas ce choix ; l'arrêt de Google, si.
        await sous(db, m.operateur);
        await db.query("select plateforme.conseil_lecture_regler(4, 60000, 'Essai')");
        await sous(db, m.dirigeant, true);
        assert.deepEqual(await assistant(), apres);
        await sous(db, m.operateur);
        const arrete = { ...gemini, en_marche: false };
        await (rang === 1 ? regler(db, arrete, autre) : regler(db, autre, arrete));
        await sous(db, m.dirigeant, true);
        assert.deepEqual(await assistant(), avant, "arrêté dans la tour, Google ne répond plus");
        await db.query("rollback to savepoint rang");
      }
    });
  });

  it("qui répond dans la conversation : la plateforme seule, et un fournisseur connu", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      assert.equal((await refus(db, () => repondent(db, ["anthropic"])))?.code, "42501");
      await sous(db, m.operateur);
      assert.match(
        (await refus(db, () => repondent(db, ["anthropic", "inconnu"])))!.message,
        /refus\.designation\.modele_sans_tarif/,
      );
      assert.equal((await refus(db, () => repondent(db, [])))?.code, "23514");
    });
  });

  it("chaque maillon en vigueur a un tarif en vigueur (R8) : son coût s'inscrit", async () => {
    await aBlanc(async (db) => {
      const { rows } = await db.query<{ modele: string; role: string }>(
        `select m->>'modele' as modele, m->>'role' as role
           from jsonb_array_elements(app.chaine_de_designation()) m
          where not exists (
            select 1 from agents.model_pricing p
             where p.model = m->>'modele' and p.role = m->>'role'
               and p.effective_from <= current_date
               and (p.effective_to is null or p.effective_to >= current_date))`,
      );
      assert.deepEqual(rows, [], "maillon sans tarif : son appel ne laisserait ni coût ni plafond");
    });
  });

  it("un maillon s'épuise sur la dépense de son fournisseur, et pas de l'autre", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant, true);
      const avant = await chaine(db);
      const depense = (f: string, c: typeof avant) =>
        Number(c.find((x) => x.fournisseur === f)!.depense);

      // Une désignation Claude coûtée au journal : 1,5 $ chez Anthropic.
      await db.query("reset role");
      await db.query(
        `insert into agents.agent_runs (tenant_id, agent, model, sovereign, cost, status, created_by)
         values ($1, 'malica.lecture.designation', $2, false, 1.5, 'ok', $3)`,
        [m.pme, avant[0]!.modele, m.dirigeant],
      );
      await sous(db, m.dirigeant, true);
      const apres = await chaine(db);
      assert.equal(depense("anthropic", apres) - depense("anthropic", avant), 1.5);
      assert.equal(depense("deepseek", apres), depense("deepseek", avant), "l'autre ne bouge pas");

      // La tour coupe Claude (plafond à zéro) : épuisé ; DeepSeek ne l'est pas.
      await sous(db, m.operateur);
      const claude = { modele: avant[0]!.modele, plafond: "0" };
      // Au-dessus de ce que d'autres essais ont déjà dépensé dans la même base ce mois-ci.
      const large = String(Math.ceil(depense("deepseek", apres)) + 5);
      await regler(db, claude, { modele: "deepseek-chat", plafond: large });
      await sous(db, m.dirigeant, true);
      const coupe = await chaine(db);
      assert.equal(coupe[0]!.epuise, true);
      assert.equal(coupe[0]!.periode, "mois");
      assert.equal(coupe[1]!.epuise, false);

      // Les deux coupés : les deux épuisés — le serveur s'arrêtera.
      await sous(db, m.operateur);
      await regler(db, claude, { modele: "deepseek-chat", plafond: "0" });
      await sous(db, m.dirigeant, true);
      assert.deepEqual(
        (await chaine(db)).map((x) => x.epuise),
        [true, true],
      );
    });
  });

  it("la tour règle les trois : modèles tarifés, fournisseurs distincts, un motif", async () => {
    await aBlanc(async (db, m) => {
      const haiku = { modele: "claude-haiku-5-5" };
      const deepseek = { modele: "deepseek-chat" };
      // Personne d'autre que l'opérateur ne règle, ni ne voit.
      await sous(db, m.dirigeant);
      for (const appel of [() => regler(db, haiku, deepseek), () => secours(db)]) {
        const r = await refus(db, appel);
        assert.equal(r?.code, "42501");
        assert.match(r!.message, /refus\.reserve\.plateforme/);
      }

      await sous(db, m.operateur);
      const avant = await secours(db);
      const message = async (appel: () => Promise<unknown>) => (await refus(db, appel))!.message;
      assert.match(
        await message(() => regler(db, { modele: "claude-inexistant" }, deepseek)),
        /refus\.designation\.modele_sans_tarif/,
      );
      assert.match(
        await message(() =>
          regler(db, deepseek, { modele: "deepseek-reasoner", role: "reasoner" }),
        ),
        /refus\.designation\.meme_fournisseur/,
      );
      assert.match(
        await message(() => regler(db, { ...haiku, plafond: "-1" }, deepseek)),
        /refus\.designation\.saisie/,
      );
      for (const ordre of [
        [],
        [GOOGLE, modele(haiku)],
        [GOOGLE, GOOGLE, modele(haiku)],
        [modele(haiku), modele(deepseek), modele({ modele: "gemini-3.5-flash-lite" })],
      ])
        assert.match(
          await message(() => tour.reglerSecours(db, ordre, "Essai")),
          /refus\.secours\.saisie/,
        );
      assert.match(
        await message(() => regler(db, haiku, deepseek, "  ")),
        /refus\.secours\.saisie/,
      );
      assert.deepEqual(await secours(db), avant, "un refus ne règle rien à moitié");

      const etat = await regler(db, { ...haiku, plafond: "12.5" }, deepseek);
      assert.deepEqual(
        etat.ordre.map((x) => (x.lecteur === "google" ? "google" : x.fournisseur)),
        ["google", "anthropic", "deepseek"],
      );
      const claude = etat.ordre[1]!;
      assert.ok(claude.lecteur === "modele" && Number(claude.plafond) === 12.5);
      const choix = etat.modeles.map((x) => x.modele);
      for (const attendu of ["claude-sonnet-5-5", "claude-haiku-5-5", "deepseek-chat"])
        assert.ok(choix.includes(attendu), `${attendu} se choisit dans la tour`);

      // Rien ne se réécrit.
      await db.query("reset role");
      const r = await refus(db, () =>
        db.query("update plateforme.reglages_designation set plafond_usd = 1"),
      );
      assert.ok(r, "une décision ne se réécrit pas");
    });
  });

  it("toutes les places se choisissent, Google compris ; une IA arrêtée n'est plus appelée", async () => {
    await aBlanc(async (db, m) => {
      const claude = modele({ modele: "claude-haiku-5-5" });
      const deepseek = modele({ modele: "deepseek-chat" });
      for (const ordre of [
        [GOOGLE, claude, deepseek],
        [GOOGLE, deepseek, claude],
        [claude, GOOGLE, deepseek],
        [deepseek, claude, GOOGLE],
      ]) {
        await sous(db, m.operateur);
        const nom = (x: { lecteur: string; modele?: string }) =>
          x.lecteur === "google" ? "google" : x.modele;
        const rendu = (await tour.reglerSecours(db, ordre, "Essai")) as EtatDesSecours;
        assert.deepEqual(rendu.ordre.map(nom), ordre.map(nom));
        await sous(db, m.dirigeant, true);
        assert.equal((await capture.lecteurGoogle(db))?.rang, ordre.indexOf(GOOGLE) + 1);
        assert.deepEqual(
          (await chaine(db)).map((x) => x.modele),
          ordre.filter((x) => x.lecteur === "modele").map((x) => x.modele),
        );
      }

      const assistant = async () => lireLaChaine(await conseil.chaineDeLAssistant(db));
      const avant = await assistant();
      await sous(db, m.operateur);
      const arretee = await tour.reglerSecours(
        db,
        [GOOGLE, { ...claude, en_marche: false }, deepseek],
        "Claude arrêté",
      );
      const vu = (arretee as EtatDesSecours).ordre[1]!;
      assert.ok(vu.lecteur === "modele" && !vu.en_marche && Number(vu.plafond) === 5);
      await sous(db, m.dirigeant, true);
      assert.deepEqual(
        (await chaine(db)).map((x) => x.modele),
        ["deepseek-chat"],
      );
      assert.deepEqual(
        (await assistant()).map((x) => x.modele).sort(),
        avant.map((x) => x.modele).sort(),
        "l'assistant n'en dépend pas",
      );
    });
  });
});
