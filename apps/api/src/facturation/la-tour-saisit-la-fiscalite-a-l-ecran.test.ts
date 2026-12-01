/**
 * L'écran « Fiscalité » de la tour : sa porte, ses refus nommés, son contrôle, son comblement, son
 * audit, et le trajet complet dépôt -> base (décision du CEO du 1er décembre 2026).
 *
 * Les portes `plateforme.fiscalite_publier`, `fiscalite_controler` et `fiscalite_combler` existaient
 * (lot P2), mais aucune entrée du contrat RPC, aucun port, aucun dépôt ni écran ne les appelait : la
 * loi de finances se saisissait en SQL à la main. Ce fichier juge les quatre portes de l'écran
 * (`fiscalite_lire`, `fiscalite_controle`, `fiscalite_saisir`, `fiscalite_completer`) qui enveloppent
 * les trois fonctions existantes sans les redéfinir, et le dépôt de la tour qui les relaie.
 *
 * Aucune valeur d'ici n'est celle d'une loi réelle : la loi de l'épreuve est FICTIVE (LF_FICTIVE,
 * marquée « TEST FICTIF » dans la base d'essai, transaction annulée).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts --test-concurrency=1 \
 *     --test src/facturation/la-tour-saisit-la-fiscalite-a-l-ecran.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { MESSAGES } from "@malica/socle/messages";
import type pg from "pg";

import { fermerLePool } from "../db.ts";
import { refusLisible } from "../refus.ts";
import { executerRpc } from "../rpc.ts";

import { ADMIN, aBlanc, enPersonne, jourDe, pool, socle, unePme } from "./decor-d-avance.ts";
import { LF_FICTIVE, fiscalite, joursAutour } from "./decor-de-fiscalite.ts";

const REFERENCE = "Source d'essai (TEST FICTIF)";
const MOTIF = "Motif d'essai (TEST FICTIF)";

/** Un jour assez loin devant pour qu'une loi s'y saisisse (la base ne remonte pas le temps). */
let PIVOT = "2027-01-01";

async function plus(db: pg.PoolClient, depuis: string, n: number): Promise<string> {
  const { rows } = await db.query<{ j: string }>("select (($1::date) + $2::int)::text as j", [
    depuis,
    n,
  ]);
  return rows[0]!.j;
}

/** Le jour de la plateforme décalé de `d` jours, sans changer la personne qui parle. */
async function lejour(db: pg.PoolClient, d: number): Promise<string> {
  const { rows } = await db.query<{ u: string; sub: string }>(
    "select current_user as u, current_setting('request.jwt.claim.sub', true) as sub",
  );
  await db.query("reset role");
  const j = await jourDe(db, d);
  if (rows[0]!.u === "authenticated") await enPersonne(db, rows[0]!.sub);
  return j;
}

async function engager(db: pg.PoolClient, qui: "operateur" | "intrus" = "operateur") {
  const s = await socle(db);
  await enPersonne(db, qui === "operateur" ? s.operateur : s.intrus);
  return s;
}

/** Appelle une porte SQL et rend le résultat ou l'erreur (le point de reprise garde la transaction). */
async function porte<T = Record<string, unknown>>(
  db: pg.PoolClient,
  sql: string,
  args: unknown[],
): Promise<T> {
  const { rows } = await db.query<{ r: T }>(`select ${sql} as r`, args);
  return rows[0]!.r;
}

/** Rejoue `corps` dans un point de reprise : un refus n'abandonne pas la transaction de l'épreuve. */
async function refusDe(
  db: pg.PoolClient,
  corps: () => Promise<unknown>,
): Promise<Error & { code?: string }> {
  await db.query("savepoint essai");
  try {
    await corps();
  } catch (e) {
    await db.query("rollback to savepoint essai");
    return e as Error & { code?: string };
  }
  await db.query("rollback to savepoint essai");
  throw new Error("le refus attendu n'a pas eu lieu");
}

const refuse = (db: pg.PoolClient, sql: string, args: unknown[]) =>
  refusDe(db, () => db.query(`select ${sql}`, args));

/**
 * Un trou : la ligne du taux normal s'arrête à `de - 1` et la suivante ne s'ouvre qu'à `a + 1`.
 * Le code du taux normal se LIT (il ne s'écrit pas). Écrit comme le ferait une saisie manuelle fautive.
 */
async function percerUnTrou(db: pg.PoolClient, de: string, a: string) {
  await db.query("reset role");
  const { rows } = await db.query<{ pack_id: string; code_tva: string; taux: string }>(
    `select k.pack_id, e.code_tva, e.taux::text
       from facturation.pack_fiscal_en_vigueur($1::date) k,
            facturation.fiscalite_en_vigueur($1::date) e`,
    [de],
  );
  const { pack_id: pack, code_tva: code, taux } = rows[0]!;
  await db.query(
    `update ref.tva_rates set valid_to = $3::date - 1
      where pack_version_id = $1 and code = $2 and (valid_to is null or valid_to >= $3::date)`,
    [pack, code, de],
  );
  await db.query(
    `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
     values ($1, $2, 'TEST FICTIF - reprise apres un trou', $4, ($3::date + 1), 'TEST FICTIF')`,
    [pack, code, a, taux],
  );
}

/** Un chevauchement : une seconde ligne du taux normal s'ouvre à `le`, sans fermer la première. */
async function chevaucher(db: pg.PoolClient, le: string) {
  await db.query("reset role");
  const { rows } = await db.query<{ pack_id: string; code_tva: string }>(
    `select k.pack_id, e.code_tva
       from facturation.pack_fiscal_en_vigueur($1::date) k,
            facturation.fiscalite_en_vigueur($1::date) e`,
    [le],
  );
  await db.query(
    `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
     values ($1, $2, 'TEST FICTIF - doublon', $4, $3::date, 'TEST FICTIF')`,
    [rows[0]!.pack_id, rows[0]!.code_tva, le, LF_FICTIVE.taux],
  );
}

interface Plage {
  du: string;
  au: string;
  jours: number;
  refus: string;
  detail: string;
}
interface Controle {
  du: string;
  au: string;
  plages: Plage[];
  echeance: { jour: string; ok: boolean; refus: string | null } | null;
}

describe("la tour saisit la fiscalité à l'écran", { skip: !ADMIN }, () => {
  before(async () => {
    PIVOT = await aBlanc(async (db) => {
      const { rows } = await db.query<{ j: string }>(
        "select greatest(date '2027-01-01', current_date + 40)::text as j",
      );
      return rows[0]!.j;
    });
  });
  after(async () => {
    await pool?.end();
    await fermerLePool();
  });

  describe("(a) la porte : la plateforme entre, une société non", () => {
    const PORTES: Array<[string, string, unknown[]]> = [
      ["fiscalite_lire", "plateforme.fiscalite_lire()", []],
      [
        "fiscalite_controle",
        "plateforme.fiscalite_controle($1::date, $1::date)",
        ["2027-01-01"],
      ],
      [
        "fiscalite_saisir",
        "plateforme.fiscalite_saisir($1::date, 0.2, null, 'r', 'm')",
        ["2099-01-01"],
      ],
      [
        "fiscalite_completer",
        "plateforme.fiscalite_completer($1::date, $1::date, 0.2, null, null, 'r', 'm')",
        ["2026-01-02"],
      ],
    ];

    for (const [nom, sql, args] of PORTES) {
      it(`${nom} refuse un utilisateur de société : refus.reserve.plateforme`, async () => {
        await aBlanc(async (db) => {
          await engager(db, "intrus");
          const e = await refuse(db, sql, args);
          assert.equal(e.message, "refus.reserve.plateforme");
          assert.equal(e.code, "42501");
        });
      });
    }

    it("la plateforme lit : le jour, la fiscalité en vigueur, ses lignes datées", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const r = await porte<Record<string, unknown>>(db, "plateforme.fiscalite_lire()", []);
        assert.match(String(r["jour"]), /^\d{4}-\d{2}-\d{2}$/);
        const ev = r["en_vigueur"] as Record<string, string>;
        await db.query("reset role");
        const vrai = await fiscalite(db, String(r["jour"]));
        assert.equal(Number(ev["taux"]), vrai.taux, "l'écran lit ce que la facture lira");
        assert.equal(Number(ev["timbre"]), vrai.timbre);
        const lignes = r["lignes"] as Array<Record<string, unknown>>;
        assert.ok(lignes.length >= 3, "les lignes datées du pack : TVA et paramètres");
        assert.ok(lignes.some((l) => l["nature"] === "tva"));
        assert.ok(lignes.some((l) => l["nature"] === "parametre"));
      });
    });

    it("le dépôt refuse un utilisateur de société AVANT la base, par la clé", async () => {
      await aBlanc(async (db) => {
        await engager(db, "intrus");
        for (const [methode, args] of [
          ["fiscaliteLire", []],
          ["fiscaliteControler", ["2027-01-01", "2027-01-02"]],
          ["fiscalitePublier", [PIVOT, "0.21", null, null, REFERENCE, MOTIF]],
          ["fiscaliteCombler", ["2026-01-02", "2026-01-02", "0.2", null, null, REFERENCE, MOTIF]],
        ] as Array<[string, unknown[]]>) {
          const e = await refusDe(db, () => executerRpc(db, { depot: "tour", methode, args }));
          assert.equal(e.message, "refus.reserve.plateforme", methode);
          assert.equal(e.code, "42501", methode);
        }
      });
    });
  });

  describe("(b) publier sans motif ou sans référence : un refus nommé, dit en fr, en et ar", () => {
    const CAS: Array<[string, string, string | null, string | null]> = [
      ["motif absent", "refus.fiscalite.motif_manquant", REFERENCE, null],
      ["motif blanc", "refus.fiscalite.motif_manquant", REFERENCE, "   "],
      ["référence absente", "refus.fiscalite.reference_manquante", null, MOTIF],
      ["référence blanche", "refus.fiscalite.reference_manquante", "   ", MOTIF],
    ];
    for (const [nom, cle, reference, motif] of CAS) {
      it(`${nom} : ${cle}, rien n'est écrit`, async () => {
        await aBlanc(async (db) => {
          const s = await engager(db);
          await db.query("reset role");
          const { rows: avant } = await db.query("select count(*)::int as n from ref.tva_rates");
          await enPersonne(db, s.operateur);
          const e = await refuse(db, "plateforme.fiscalite_saisir($1::date, 0.2, null, $2, $3)", [
            PIVOT,
            reference,
            motif,
          ]);
          assert.equal(e.message, cle);
          assert.equal(refusLisible(e), cle, "l'API le laisse passer jusqu'à l'écran, par sa clé");
          for (const langue of ["fr", "en", "ar"] as const) {
            const phrase = (MESSAGES[langue] as Record<string, string>)[cle];
            assert.ok(phrase && phrase.trim() !== "" && phrase !== cle, `${cle} en ${langue}`);
          }
          await db.query("reset role");
          const { rows: apres } = await db.query("select count(*)::int as n from ref.tva_rates");
          assert.deepEqual(apres, avant);
        });
      });
    }

    it("combler sans motif : la même clé nommée", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const e = await refuse(
          db,
          "plateforme.fiscalite_completer($1::date, $1::date, 0.2, null, null, 'r', '  ')",
          ["2026-01-02"],
        );
        assert.equal(e.message, "refus.fiscalite.motif_manquant");
      });
    });

    it("un refus de la loi (rétroactive) se dit aussi par sa clé jusqu'à l'écran (MLM05 ne se perd plus)", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const hier = await lejour(db, -1);
        const e = await refuse(
          db,
          "plateforme.fiscalite_saisir($1::date, 0.2, null, 'r', 'm')",
          [hier],
        );
        assert.equal(e.message, "refus.fiscalite.retroactive");
        assert.equal(refusLisible(e), "refus.fiscalite.retroactive");
      });
    });
  });

  describe("(c) un trou ou un chevauchement est détecté par le contrôle", () => {
    it("rien n'est cassé : le contrôle ne dit rien d'une plage saine", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const c = await porte<Controle>(db, "plateforme.fiscalite_controle($1::date, $2::date)", [
          PIVOT,
          await plus(db, PIVOT, 20),
        ]);
        assert.deepEqual(c.plages, []);
      });
    });

    it("un trou est une plage nommée, du premier au dernier jour sans taux", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const de = await plus(db, PIVOT, 3);
        const a = await plus(db, PIVOT, 6);
        await percerUnTrou(db, de, a);
        await enPersonne(db, (await socle(db)).operateur);
        const c = await porte<Controle>(db, "plateforme.fiscalite_controle($1::date, $2::date)", [
          PIVOT,
          await plus(db, PIVOT, 12),
        ]);
        assert.equal(c.plages.length, 1);
        assert.equal(c.plages[0]!.refus, "refus.referentiel.manquant");
        assert.equal(c.plages[0]!.du, de);
        assert.equal(c.plages[0]!.au, a);
        assert.equal(c.plages[0]!.jours, 4);
      });
    });

    it("un chevauchement est une plage nommée, distincte du trou", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const le = await plus(db, PIVOT, 8);
        await chevaucher(db, le);
        await enPersonne(db, (await socle(db)).operateur);
        const c = await porte<Controle>(db, "plateforme.fiscalite_controle($1::date, $2::date)", [
          PIVOT,
          await plus(db, PIVOT, 12),
        ]);
        assert.equal(c.plages.length, 1);
        assert.equal(c.plages[0]!.refus, "refus.referentiel.ambigu");
        assert.equal(c.plages[0]!.du, le);
        assert.equal(c.plages[0]!.au, await plus(db, PIVOT, 12));
      });
    });

    it("la prochaine échéance de la plateforme est lue par le moteur, et sa couverture est dite", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await db.query("reset role");
        await unePme(db, await lejour(db, -3), "solo");
        const { rows } = await db.query<{ j: string }>(
          `select min(facturation.echeance_suivante(l.id, facturation.jour_de_la_plateforme()))::text as j
             from facturation.licences l where l.statut = 'active'`,
        );
        const echeance = rows[0]!.j;
        await percerUnTrou(db, await plus(db, echeance, -1), await plus(db, echeance, 1));
        await enPersonne(db, s.operateur);
        const l = await porte<Record<string, unknown>>(db, "plateforme.fiscalite_lire()", []);
        assert.equal(l["prochaine_echeance"], echeance);
        const c = await porte<Controle>(db, "plateforme.fiscalite_controle($1::date, $1::date)", [
          await lejour(db, 0),
        ]);
        assert.equal(c.echeance?.jour, echeance);
        assert.equal(c.echeance?.ok, false, "l'échéance prochaine tombe dans un trou");
        assert.equal(c.echeance?.refus, "refus.referentiel.manquant");
      });
    });
  });

  describe("(d) combler un trou passé est audité", () => {
    it("le trou se comble, tout ou rien, et la trace dit qui, quoi, d'après quelle source et pourquoi", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        const debut = await lejour(db, -6);
        const fin = await lejour(db, -4);
        await percerUnTrou(db, await plus(db, debut, -1), fin);
        await enPersonne(db, s.operateur);
        const avant = await porte<Controle>(
          db,
          "plateforme.fiscalite_controle($1::date, $2::date)",
          [debut, fin],
        );
        assert.equal(avant.plages[0]?.du, debut);
        const r = await porte<Record<string, unknown>>(
          db,
          "plateforme.fiscalite_completer($1::date, $2::date, $3, null, null, $4, $5)",
          [debut, fin, LF_FICTIVE.taux, REFERENCE, MOTIF],
        );
        assert.equal(r["du"], debut);
        const apres = await porte<Controle>(
          db,
          "plateforme.fiscalite_controle($1::date, $2::date)",
          [debut, fin],
        );
        assert.deepEqual(apres.plages, [], "plus aucun jour sans taux");
        await db.query("reset role");
        const { rows } = await db.query<{
          action: string;
          actor: string;
          payload: Record<string, unknown>;
        }>(
          `select action, actor, payload from audit.event_log
            where action in ('fiscalite.comblee', 'fiscalite.motivee') order by action`,
        );
        assert.deepEqual(
          rows.map((x) => x.action),
          ["fiscalite.comblee", "fiscalite.motivee"],
        );
        for (const x of rows) assert.equal(x.actor, s.operateur);
        assert.equal(rows[0]!.payload["source"], REFERENCE);
        assert.equal(rows[1]!.payload["motif"], MOTIF);
        assert.equal(rows[1]!.payload["geste"], "comblee");
        assert.equal(rows[1]!.payload["du"], debut);
      });
    });

    it("un jour déjà couvert n'est pas un trou : refus nommé, rien n'est audité", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        const hier = await lejour(db, -1);
        const e = await refuse(
          db,
          "plateforme.fiscalite_completer($1::date, $1::date, 0.2, null, null, 'r', 'm')",
          [hier],
        );
        assert.equal(e.message, "refus.fiscalite.pas_un_trou");
        assert.equal(refusLisible(e), "refus.fiscalite.pas_un_trou");
        await db.query("reset role");
        const { rows } = await db.query(
          "select 1 from audit.event_log where action like 'fiscalite.%'",
        );
        assert.deepEqual(rows, []);
      });
    });

    it("publier est audité aussi, avec son motif, et le contrôle laisse sa trace", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await porte(db, "plateforme.fiscalite_saisir($1::date, $2, $3, $4, $5)", [
          PIVOT,
          LF_FICTIVE.taux,
          LF_FICTIVE.timbre,
          REFERENCE,
          MOTIF,
        ]);
        await porte(db, "plateforme.fiscalite_controle($1::date, $2::date)", [
          PIVOT,
          await plus(db, PIVOT, 2),
        ]);
        await db.query("reset role");
        const { rows } = await db.query<{ action: string; actor: string }>(
          "select action, actor from audit.event_log where action like 'fiscalite.%' order by action",
        );
        assert.deepEqual(
          rows.map((x) => x.action),
          ["fiscalite.controlee", "fiscalite.motivee", "fiscalite.publiee"],
        );
        for (const x of rows) assert.equal(x.actor, s.operateur);
        await enPersonne(db, s.operateur);
        const l = await porte<{ journal: Array<Record<string, unknown>> }>(
          db,
          "plateforme.fiscalite_lire()",
          [],
        );
        const publie = l.journal.find((j) => j["geste"] === "publiee");
        assert.equal(publie?.["motif"], MOTIF);
        assert.equal(publie?.["source"], REFERENCE);
      });
    });
  });

  describe("(e) de bout en bout par le dépôt de la tour", () => {
    it("lire, publier, relire, contrôler, combler : ce que l'écran fera, par le même chemin", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        const rpc = (methode: string, ...args: unknown[]) =>
          executerRpc(db, { depot: "tour", methode, args });
        const avant = (await rpc("fiscaliteLire")) as {
          lignes: unknown[];
          en_vigueur: { taux: string };
        };
        assert.ok(avant.en_vigueur);

        // Publier : la loi fictive, à une date future ; le refus rétroactif se dit par sa clé.
        const hier = await lejour(db, -1);
        const retro = await refusDe(db, () =>
          rpc("fiscalitePublier", hier, "0.21", null, null, REFERENCE, MOTIF),
        );
        assert.equal(refusLisible(retro), "refus.fiscalite.retroactive");
        const publiee = (await rpc(
          "fiscalitePublier",
          PIVOT,
          String(LF_FICTIVE.taux),
          String(LF_FICTIVE.timbre),
          null,
          REFERENCE,
          MOTIF,
        )) as Record<string, unknown>;
        assert.equal(publiee["a_partir_du"], PIVOT);

        // Relire : la ligne datée est là, avec sa référence ; la veille garde son taux.
        const apres = (await rpc("fiscaliteLire")) as {
          lignes: Array<{ nature: string; valide_du: string; reference: string | null }>;
          journal: Array<{ geste: string; motif: string }>;
        };
        assert.ok(
          apres.lignes.some((l) => l.valide_du === PIVOT && l.reference === REFERENCE),
          "la ligne publiée figure à l'historique",
        );
        assert.ok(apres.journal.some((j) => j.geste === "publiee" && j.motif === MOTIF));
        await db.query("reset role");
        assert.deepEqual(await fiscalite(db, PIVOT), LF_FICTIVE);
        await enPersonne(db, s.operateur);

        // Contrôler : la plage du changement est saine ; une saisie fautive est une plage nommée.
        const jours = await joursAutour(db, PIVOT, 3);
        const sain = (await rpc("fiscaliteControler", jours[0], jours[6])) as Controle;
        assert.deepEqual(sain.plages, []);
        await chevaucher(db, await plus(db, PIVOT, 1));
        await enPersonne(db, s.operateur);
        const faute = (await rpc("fiscaliteControler", jours[0], jours[6])) as Controle;
        assert.equal(faute.plages[0]?.refus, "refus.referentiel.ambigu");

        // Combler : un trou passé, par le dépôt.
        const debut = await lejour(db, -9);
        await percerUnTrou(db, await plus(db, debut, -1), debut);
        await enPersonne(db, s.operateur);
        const comble = (await rpc(
          "fiscaliteCombler",
          debut,
          debut,
          "0.2",
          null,
          null,
          REFERENCE,
          MOTIF,
        )) as Record<string, unknown>;
        assert.equal(comble["du"], debut);
        const controle = (await rpc("fiscaliteControler", debut, debut)) as Controle;
        assert.deepEqual(controle.plages, []);
      });
    });

    it("la saisie du dépôt est bornée avant la base : un taux mal formé est refusé par sa clé", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        for (const mauvais of ["abc", "1.5", "-0.1", "0,21", ""]) {
          const e = await refusDe(db, () =>
            executerRpc(db, {
              depot: "tour",
              methode: "fiscalitePublier",
              args: [PIVOT, mauvais, null, null, REFERENCE, MOTIF],
            }),
          );
          assert.equal(refusLisible(e), "refus.saisie.mal_formee", mauvais);
        }
      });
    });
  });
});
