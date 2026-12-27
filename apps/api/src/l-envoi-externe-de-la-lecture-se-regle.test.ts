/**
 * Ce que la lecture peut envoyer à un fournisseur extérieur se règle en base : un défaut de
 * plateforme, une décision par organisation. Sous les VRAIS rôles, dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

// Le registre d'abord : il charge les dépôts dans l'ordre que leurs imports croisés exigent.
import "./rpc.ts";
import { capture } from "./depots/capture.ts";
import { tour } from "./depots/tour.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];

describe("l'envoi externe de la lecture se règle", { skip: !ADMIN }, () => {
  const pool = new pg.Pool({ connectionString: ADMIN, max: 1 });
  after(() => pool.end());

  async function aBlanc(
    corps: (
      db: pg.PoolClient,
      m: { operateur: string; dirigeant: string; a: string; b: string },
    ) => Promise<void>,
  ) {
    const db = await pool.connect();
    try {
      await db.query("begin");
      const [operateur, dirigeant] = [randomUUID(), randomUUID()];
      await personnesDEssai(db, operateur, dirigeant);
      await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
      const societe = async () => {
        const { rows } = await db.query<{ id: string }>(
          `insert into identity.organizations (kind, name, jurisdiction, currency)
           values ('pme', 'PME de l''envoi externe', 'TN', 'TND') returning id`,
        );
        return rows[0]!.id;
      };
      const [a, b] = [await societe(), await societe()];
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [a, dirigeant],
      );
      await corps(db, { operateur, dirigeant, a, b });
    } finally {
      await db.query("rollback");
      db.release();
    }
  }

  async function sous(db: pg.PoolClient, personne: string, serveur = false) {
    await db.query("reset role");
    await db.query("select set_config('malica.origine', $1, true)", [serveur ? "serveur" : ""]);
    await db.query("set local role authenticated");
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [personne]);
  }

  async function refuse(db: pg.PoolClient, appel: () => Promise<unknown>, motif: RegExp) {
    await db.query("savepoint essai");
    await assert.rejects(appel(), motif);
    await db.query("rollback to savepoint essai");
  }

  /** Un réglage, défait ensuite : deux décisions d'une même transaction ont le même instant. */
  async function leTemps(db: pg.PoolClient, corps: () => Promise<void>) {
    await db.query("reset role");
    await db.query("savepoint leTemps");
    await corps();
    await db.query("rollback to savepoint leTemps");
  }

  it("livré à l'identique : texte et image, pour tout le monde ; seul le serveur le lit", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      await refuse(db, () => capture.envoiDeLaLecture(db, m.a), /refus\.reserve\.serveur/);
      await sous(db, m.dirigeant, true);
      assert.equal(await capture.envoiDeLaLecture(db, m.a), "texte_et_image");
      assert.equal(await capture.envoiDeLaLecture(db, null), "texte_et_image");
    });
  });

  it("la décision d'une organisation ne touche qu'elle, l'emporte sur le défaut, et se retire", async () => {
    await aBlanc(async (db, m) => {
      const lire = async (t: string | null) => {
        await sous(db, m.dirigeant, true);
        return capture.envoiDeLaLecture(db, t);
      };
      const regler = async (t: string | null, n: string | null) => {
        await sous(db, m.operateur);
        return tour.reglerEnvoiDeLaLecture(db, t, n, "épreuve");
      };
      assert.equal(await regler(m.a, "aucun"), "aucun");
      assert.equal(await lire(m.a), "aucun");
      assert.equal(await lire(m.b), "texte_et_image");
      // Sans dossier nommé, le plus strict des réglages de l'appelant.
      assert.equal(await lire(null), "aucun");

      await regler(null, "texte");
      assert.equal(await lire(m.a), "aucun");
      assert.equal(await lire(m.b), "texte");

      assert.equal(await regler(m.a, null), "texte", "sans niveau, elle suit de nouveau le défaut");
      assert.equal(await lire(m.a), "texte");

      // La tour lit le réglage commun, et ceux qui en ont un propre : la dernière décision vaut.
      await sous(db, m.operateur);
      await tour.reglerEnvoiDeLaLecture(db, m.b, "aucun", "épreuve");
      const envois = await tour.envois(db);
      assert.equal(envois.defaut.niveau, "texte");
      const propres = envois.propres.filter((e) => [m.a, m.b].includes(e.organisation_id));
      assert.deepEqual(
        propres.map((e) => [e.organisation_id, e.nom, e.niveau]),
        [[m.b, "PME de l'envoi externe", "aucun"]],
        "la société rendue au défaut n'y est plus",
      );

      await db.query("reset role");
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from audit.event_log
          where tenant_id = $1 and action = 'lecture.envoi_externe_regle'`,
        [m.a],
      );
      assert.equal(rows[0]!.n, 2, "chaque décision propre à une organisation est à son audit");
    });
  });

  it("un plafond arrêté à zéro n'envoie rien, photo comprise ; absent ou livré, il ne coupe rien", async () => {
    await aBlanc(async (db, m) => {
      const lire = async (t: string | null) => {
        await sous(db, m.dirigeant, true);
        return capture.envoiDeLaLecture(db, t);
      };
      const secours = async (claude: string, deepseek: string, googleEnMarche: boolean) => {
        await sous(db, m.operateur);
        const modele = (nom: string, plafond: string) =>
          ({ lecteur: "modele", modele: nom, role: "chat", en_marche: true, plafond }) as const;
        await tour.reglerSecours(
          db,
          [
            { lecteur: "google", en_marche: googleEnMarche, pages_par_mois: 1000 },
            modele("claude-haiku-5-5", claude),
            modele("deepseek-chat", deepseek),
          ],
          "épreuve",
        );
      };

      // Le plafond PROPRE d'une organisation naît à zéro, qui y veut dire « non réglé ».
      await db.query("reset role");
      await db.query("insert into agents.budgets (tenant_id) values ($1)", [m.a]);
      assert.equal(await lire(m.a), "texte_et_image", "un zéro par défaut n'interdit rien");

      await leTemps(db, async () => {
        // Un seul modèle à zéro : l'autre a encore son budget.
        await secours("0", "5", false);
        assert.equal(await lire(m.a), "texte_et_image");
        await secours("0", "0", true);
        assert.equal(await lire(m.a), "texte_et_image", "Google a encore ses pages");
        await secours("0", "0", false);
        assert.equal(await lire(m.a), "aucun", "les trois arrêtées ou à zéro");
        assert.equal(await lire(null), "aucun", "la carte fiscale d'une personne aussi");
      });
      assert.equal(await lire(m.a), "texte_et_image");

      await leTemps(db, async () => {
        await sous(db, m.operateur);
        await tour.reglerIa(db, "0", "épreuve");
        assert.equal(await lire(m.a), "aucun", "ce qu'une organisation peut dépenser : rien");
      });
      assert.equal(await lire(m.a), "texte_et_image");
    });
  });

  it("un plafond atteint n'envoie plus d'image ; la dépense de la photo est celle qu'il compte", async () => {
    await aBlanc(async (db, m) => {
      const lire = async (t: string) => {
        await sous(db, m.dirigeant, true);
        return capture.envoiDeLaLecture(db, t);
      };
      // Une photo lue par le modèle de vision, au tarif livré : ce que la lecture journalise.
      const payerDesPhotos = async (
        personne: string,
        t: string,
        entree: number,
        sortie: number,
      ) => {
        await sous(db, personne, true);
        await capture.journaliserAgent(db, {
          tenantId: t,
          agent: "malica.lecture.releve",
          model: "qwen-vl-ocr-2025-11-20",
          role: "vision",
          status: "ok",
          latencyMs: 1,
          tokensIn: entree,
          tokensOut: sortie,
          pieceId: null,
          erreur: null,
        });
      };
      const depense = async () => {
        await db.query("reset role");
        const { rows } = await db.query<{ d: string }>("select app.depense_ia_du_mois($1) as d", [
          m.a,
        ]);
        return Number(rows[0]!.d);
      };
      const atteints = async () => {
        await sous(db, m.operateur);
        return ((await tour.reglageIa(db)) as { atteints: string[] }).atteints;
      };

      await payerDesPhotos(m.dirigeant, m.a, 2180, 473);
      assert.equal(await depense(), 0.00022828, "une photo au tarif livré");
      assert.equal(await lire(m.a), "texte_et_image");
      assert.ok(!(await atteints()).includes("PME de l'envoi externe"));

      await leTemps(db, async () => {
        await sous(db, m.operateur);
        await tour.reglerIa(db, "0.0002", "épreuve");
        assert.equal(await lire(m.a), "texte", "atteint : plus d'image");
        assert.equal(await lire(m.b), "texte_et_image", "l'autre organisation n'a rien dépensé");
        assert.ok((await atteints()).includes("PME de l'envoi externe"), "la tour le voit");
      });
      await sous(db, m.dirigeant);
      await refuse(
        db,
        () => db.query("select plateforme.plafonds_ia_atteints()"),
        /refus\.reserve\.plateforme/,
      );

      // Le plafond propre d'une organisation, réglé, abaisse celui de la plateforme (10 $).
      await db.query("reset role");
      await db.query(
        "insert into agents.budgets (tenant_id, monthly_cost_cap) values ($1, 0.001)",
        [m.a],
      );
      assert.equal(await lire(m.a), "texte_et_image");
      await payerDesPhotos(m.dirigeant, m.a, 21800, 4730);
      assert.equal(await lire(m.a), "texte");
    });
  });

  it("la lecture lancée par l'expert engagé se compte chez son client, et rien d'autre ne s'y écrit", async () => {
    await aBlanc(async (db, m) => {
      const expert = randomUUID();
      await db.query("reset role");
      await personnesDEssai(db, expert);
      const { rows: cabinets } = await db.query<{ id: string }>(
        `insert into identity.organizations (kind, name, jurisdiction, currency)
         values ('cabinet', 'Cabinet engagé', 'TN', 'TND') returning id`,
      );
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'expert')",
        [cabinets[0]!.id, expert],
      );
      const journaliser = async (t: string, agent: string, serveur = true) => {
        await sous(db, expert, serveur);
        return db.query(
          `select public.agents_run_log($1, $2, 'qwen-vl-ocr-2025-11-20', 'vision', 'ok', 1, 2180, 473)`,
          [t, agent],
        );
      };
      const REFUS = /refus\.geste\.non_permis/;
      await refuse(db, () => journaliser(m.a, "malica.lecture.releve"), REFUS);
      await db.query("reset role");
      await db.query(
        `insert into identity.engagements (cabinet_org_id, pme_org_id, status, starts_on)
         values ($1, $2, 'actif', date '2026-01-01')`,
        [cabinets[0]!.id, m.a],
      );
      await journaliser(m.a, "malica.lecture.releve");
      await journaliser(m.a, "malica.carte");
      await journaliser(m.a, "malica.conseil");
      await refuse(db, () => journaliser(m.a, "malica.assistant"), REFUS);
      await refuse(db, () => journaliser(m.a, "fabrique.generateur"), REFUS);
      await refuse(db, () => journaliser(m.b, "malica.lecture.releve"), REFUS);
      await refuse(db, () => journaliser(m.a, "malica.lecture.releve", false), /reserve\.serveur/);
      await db.query("reset role");
      const { rows } = await db.query<{ d: string }>("select app.depense_ia_du_mois($1) as d", [
        m.a,
      ]);
      assert.equal(Number(rows[0]!.d), 0.00068484);
    });
  });

  it("personne d'autre que la plateforme ne règle ni ne voit ; une décision ne se réécrit pas", async () => {
    await aBlanc(async (db, m) => {
      await sous(db, m.dirigeant);
      await refuse(
        db,
        () => tour.reglerEnvoiDeLaLecture(db, m.a, "aucun", "x"),
        /refus\.reserve\.plateforme/,
      );
      const { rows } = await db.query("select 1 from plateforme.reglages_envoi_lecture");
      assert.equal(rows.length, 0);
      await refuse(db, () => tour.envois(db), /refus\.reserve\.plateforme/);

      await sous(db, m.operateur);
      const cas: Array<[string | null, string | null, string, RegExp]> = [
        [m.a, "aucun", "  ", /refus\.saisie\.incomplete/],
        [null, null, "x", /refus\.saisie\.incomplete/],
        [m.a, "tout", "x", /refus\.saisie\.mal_formee/],
        [randomUUID(), "aucun", "x", /refus\.introuvable\.organisation/],
      ];
      for (const [t, n, motif, refus] of cas)
        await refuse(db, () => tour.reglerEnvoiDeLaLecture(db, t, n, motif), refus);

      await db.query("reset role");
      await refuse(
        db,
        () => db.query("update plateforme.reglages_envoi_lecture set niveau = 'aucun'"),
        /./,
      );
    });
  });
});
