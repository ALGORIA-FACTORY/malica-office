/**
 * Une panne survenue sur un téléphone laisse une trace, et elle est en base.
 *
 * ================================================= LE DÉFAUT QUI L'A FAIT NAÎTRE
 *
 * 13 octobre 2026. « Générer le reçu » ne faisait rien. La base ne contenait
 * aucun reçu et le dossier portait bien son matricule : l'échec était réel.
 *
 * Sa raison a été perdue deux fois — le message s'affichait à deux cent vingt
 * pixels sous le bouton, donc hors écran, et le journal qui l'aurait gardée ne
 * tourne qu'en développement. La seule façon de savoir ce qui avait échoué
 * était de demander une photo de l'écran.
 *
 * Une panne qu'on ne peut pas relire n'existe pas.
 *
 *   node --experimental-strip-types --test src/scan/une-panne-laisse-une-trace.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite } from "../db.ts";
import { executerRpc } from "../rpc.ts";

import { matriculeDEssai } from "../matricule-d-essai.ts";
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

type Panne = {
  source: string;
  id: string;
  tenant_id: string | null;
  ou: string;
  message: string;
  version: string | null;
};

describe("une panne laisse une trace en base", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `panne-${Date.now()}`;
  let u: Utilisateur;
  /** L'opérateur de la tour : c'est lui, et lui seul, qui relit le journal (23 novembre 2026). */
  let operateur: Utilisateur;
  let org = "";

  const rpc = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentite(u.id, (db) => executerRpc(db, { depot, methode, args }));
  const tour = (methode: string, ...args: unknown[]) =>
    sousIdentite(operateur.id, (db) => executerRpc(db, { depot: "tour", methode, args }));
  /** Les pannes de NOTRE dossier, telles que la tour les montre. */
  const dernieres = async () =>
    ((await tour("pannes")) as Panne[]).filter((p) => p.tenant_id === org);

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    const o = await creerCompte(`${marque}-tour@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(o);
    operateur = o;
    await admin((p) =>
      p.query(`insert into app.platform_operators (user_id, note) values ($1, 'essai')`, [o.id]),
    );
    org = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'ALGORIA FACTORY SUARL', 'autonome',
                                           '${matriculeDEssai("A", "M")}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await admin((p) =>
      p.query(`delete from app.platform_operators where user_id = $1`, [operateur.id]),
    );
    await admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé' where id = $1`,
        [org],
      ),
    );
    await fermerLePool();
  });

  it("ce qui a échoué se consigne, et se relit", async () => {
    await rpc("journal", "consigner", {
      tenantId: org,
      ou: "components/malica/comment-c-est-paye",
      message: "le canevas du reçu n'a pas pu être créé",
      pile: "at rendreRecuEnPdf (recu-pdf.ts:52)",
      version: "0.2.13",
      plateforme: "Android 14 / WebView 131",
    });
    const pannes = await dernieres();
    assert.equal(pannes.length, 1);
    assert.equal(pannes[0]!.ou, "components/malica/comment-c-est-paye");
    assert.match(pannes[0]!.message, /canevas/);
    assert.equal(pannes[0]!.version, "0.2.13");
  });

  it("une trace trop longue se tronque — elle ne se refuse pas", async () => {
    /*
     * Signaler une panne ne doit pas en créer une seconde. Refuser une pile
     * de dix mille caractères ferait disparaître la seule trace de l'incident
     * le plus intéressant : celui qui a beaucoup à dire.
     */
    const id = (await rpc("journal", "consigner", {
      tenantId: org,
      ou: "x".repeat(400),
      message: "y".repeat(5_000),
      pile: "z".repeat(20_000),
    })) as string;
    assert.ok(id);
    const { ou, message } = await admin(async (p) => {
      const { rows } = await p.query<{ ou: string; message: string }>(
        `select ou, message from audit.journal_client where id = $1`,
        [id],
      );
      return rows[0]!;
    });
    assert.equal(ou.length, 200);
    assert.equal(message.length, 2_000);
  });

  it("une trace vide ne passe pas pour une trace muette", async () => {
    // Un message absent dirait « quelque chose a échoué » sans rien de plus,
    // et serait indistinguable d'un journal qui ne marche pas.
    const id = (await rpc("journal", "consigner", {
      tenantId: org,
      ou: "",
      message: "",
    })) as string;
    const { ou, message } = await admin(async (p) => {
      const { rows } = await p.query<{ ou: string; message: string }>(
        `select ou, message from audit.journal_client where id = $1`,
        [id],
      );
      return rows[0]!;
    });
    assert.equal(ou, "inconnu");
    assert.equal(message, "sans message");
  });

  it("on n'écrit pas dans le dossier d'un autre", async () => {
    // Sans ce refus, le journal deviendrait un moyen d'écrire chez autrui.
    const autre = await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `select id from identity.organizations where id <> $1 and archived_at is null limit 1`,
        [org],
      );
      return rows[0]?.id ?? null;
    });
    if (autre === null) return; // Base neuve : rien à usurper.
    await assert.rejects(() =>
      rpc("journal", "consigner", { tenantId: autre, ou: "essai", message: "intrusion" }),
    );
  });

  it("une trace ne se réécrit pas, et ne s'efface pas (R7)", async () => {
    await assert.rejects(
      () =>
        admin(async (p) => {
          await p.query(`set role malica_api`);
          return p.query(
            `update audit.journal_client set message = 'rature' where tenant_id = $1`,
            [org],
          );
        }),
      /mutation|interdit|denied|refus/i,
    );
  });

  it("la tour règle le journal sans rien effacer, et la suite s'y montre", async () => {
    /*
     * 1er novembre 2026, Wissem : « Journal vide ». Le journal est en ajout
     * seul : la marque borne ce que l'écran montre, la base garde tout.
     */
    const avant = await dernieres();
    assert.ok(avant.length > 0);
    await tour("reglerLesPannes", org);
    assert.deepEqual(await dernieres(), []);
    const enBase = await admin(async (p) => {
      const { rows } = await p.query<{ n: string }>(
        `select count(*)::text as n from audit.journal_client where tenant_id = $1`,
        [org],
      );
      return Number(rows[0]!.n);
    });
    assert.ok(enBase >= avant.length, "rien n'est effacé");
    await rpc("journal", "consigner", { tenantId: org, ou: "apres", message: "nouvelle panne" });
    const apres = await dernieres();
    assert.deepEqual(
      apres.map((x) => x.ou),
      ["apres"],
    );
  });

  it("un signalement se clôt depuis la tour sans s'effacer, et une seule fois", async () => {
    const [signale] = await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `insert into app.signalements (user_id, version_client, message, origine)
         values ($1, '0', $2, 'personne') returning id`,
        [u.id, `${marque}-signalement`],
      );
      return rows;
    });
    const vus = async () => ((await tour("pannes")) as Panne[]).map((p) => p.id);
    assert.ok((await vus()).includes(signale!.id));

    // À l'opérateur seul, par la tour comme par la porte de la base.
    await assert.rejects(() => rpc("tour", "cloreLeSignalement", signale!.id));
    await assert.rejects(
      () =>
        sousIdentite(u.id, (db) =>
          db.query(`select plateforme.signalement_clore($1)`, [signale!.id]),
        ),
      /refus\.reserve\.plateforme/,
    );

    const premiere = await tour("cloreLeSignalement", signale!.id);
    assert.ok(!(await vus()).includes(signale!.id), "clos, il quitte la liste");
    assert.deepEqual(await tour("cloreLeSignalement", signale!.id), premiere);
    await assert.rejects(() => tour("cloreLeSignalement", org), /refus\.introuvable/);

    const marques = await admin(async (p) => {
      const { rows } = await p.query<{ acteur: string; present: boolean }>(
        `select r.acteur, true as present from app.signalements_reglements r
           join app.signalements s on s.id = r.signalement_id where s.id = $1`,
        [signale!.id],
      );
      await assert.rejects(
        () =>
          p.query(`delete from app.signalements_reglements where signalement_id = $1`, [
            signale!.id,
          ]),
        "la marque ne s'efface pas",
      );
      return rows;
    });
    assert.deepEqual(marques, [{ acteur: operateur.id, present: true }]);
  });

  it("le journal des pannes se lit page après page, sans rien cacher", async () => {
    await admin((p) =>
      p.query(
        `insert into app.signalements (user_id, version_client, message, origine, cree_le)
         select $1, '0', $2, 'panne', timestamptz '2020-01-01 00:00:00Z' from generate_series(1, 205)`,
        [u.id, `${marque}-page`],
      ),
    );
    type Ligne = Panne & { at: string };
    const lus: Ligne[] = [];
    let page = (await tour("pannes")) as Ligne[];
    while (page.length > 0) {
      const deja = new Set(lus.map((p) => p.id));
      assert.ok(!page.some((p) => deja.has(p.id)), "aucune ligne ne revient");
      lus.push(...page);
      const { at: le, id } = page.at(-1)!;
      page = (await tour("pannes", { le, id }, 50)) as Ligne[];
    }
    assert.equal(lus.filter((p) => p.message === `${marque}-page`).length, 205);
  });

  it("on ne règle pas le journal d'un autre dossier", async () => {
    const autre = await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `select id from identity.organizations where id <> $1 and archived_at is null limit 1`,
        [org],
      );
      return rows[0]?.id ?? null;
    });
    if (autre === null) return;
    // Ni par la tour, qui n'est pas la sienne, ni par la porte de la base.
    await assert.rejects(() => rpc("tour", "reglerLesPannes", autre));
    await assert.rejects(
      () =>
        sousIdentite(u.id, (db) => db.query(`select public.journal_client_regler($1)`, [autre])),
      /refus\.journal\.droits/,
    );
  });

  // Le dirigeant, 23 novembre 2026 : « sur la tour uniquement », pour tous les utilisateurs.
  it("le journal ne se relit que dans la tour, et il montre tous les dossiers", async () => {
    await rpc("journal", "consigner", { tenantId: org, ou: "tour", message: "vue par la tour" });
    assert.ok((await dernieres()).some((p) => p.ou === "tour" && p.source === "dossier"));
    await assert.rejects(() => rpc("tour", "pannes"));
  });
});
