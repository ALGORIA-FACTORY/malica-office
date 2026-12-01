/**
 * La TVA et le droit de timbre sont ceux du JOUR OÙ LA PÉRIODE PAYÉE COMMENCE (règle du CEO,
 * 28 novembre 2026), lus en un seul point (`facturation.date_fiscale`), datés en base, jamais en
 * dur. La loi de finances entre en vigueur le 1er janvier de chaque année, s'il y a un changement.
 *
 * ================================================= LA RÈGLE JUGÉE (à valider par l'expert-comptable)
 *
 *   Le fait générateur est le premier de {facture, service} : un abonnement payé d'avance est
 *   taxé au jour du paiement, qui est le début de la période payée. Une période commençant le
 *   31/12 payée le 02/01 reste au taux de décembre ; une période commençant le 01/01 prend le
 *   nouveau taux ; un annuel du 15 octobre est ENTIÈREMENT au taux du 15 octobre. Exception : le
 *   cabinet, facturé après coup pour son mois de service, est taxé au taux du MOIS DE SERVICE.
 *   Un taux ou un timbre introuvable fait ÉCHOUER, nommé ; deux lignes qui se chevauchent aussi ;
 *   une loi ne s'applique jamais à rebours ; une facture émise n'est jamais touchée.
 *
 * La loi de l'épreuve est FICTIVE (taux et timbre inventés, marqués « TEST FICTIF » dans la base
 * d'essai) ; le cas par défaut, AUCUN changement voté, est jugé aussi.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts --test-concurrency=1 \
 *     --test src/facturation/la-fiscalite-se-lit-au-debut-de-la-periode.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import type pg from "pg";

import {
  ADMIN,
  aBlanc,
  enPersonne,
  jourDe,
  passer,
  pool,
  regler,
  socle,
  unePme,
} from "./decor-d-avance.ts";
import {
  decor,
  payerLesDus,
  releveDuCabinet,
  uneComptabilite,
  virementDuReleve,
} from "./decor-de-facture.ts";
import {
  LF_FICTIVE,
  empreinte,
  factureDirecte,
  fiscalite,
  joursAutour,
  poserUneLoiFictive,
  refus,
  type Fiscalite,
} from "./decor-de-fiscalite.ts";

/** Le dernier jour de décembre 2026 et le premier de la loi : les dates dites par la règle. */
const D31 = "2026-12-31";
const J01 = "2027-01-01";
const J02 = "2027-01-02";

/**
 * Le pivot des épreuves qui passent par la porte de la tour (une loi ne se saisit que pour une
 * date FUTURE, et la base ne remonte pas le temps) : le 1er janvier 2027 tant qu'il est assez
 * loin devant, sinon un jour fictif 40 jours devant aujourd'hui.
 */
let PIVOT = J01;

const millimes = (n: number) => Math.round(n * 1000) / 1000;

async function jourPlus(db: pg.PoolClient, depuis: string, n: number): Promise<string> {
  const { rows } = await db.query<{ j: string }>("select (($1::date) + $2::int)::text as j", [
    depuis,
    n,
  ]);
  return rows[0]!.j;
}

/** `depuis` + `n` mois civils (le jour de l'ancre, ramené au dernier jour d'un mois plus court). */
async function jourPlusMois(db: pg.PoolClient, depuis: string, n: number): Promise<string> {
  const { rows } = await db.query<{ j: string }>(
    "select (($1::date) + make_interval(months => $2::int))::date::text as j",
    [depuis, n],
  );
  return rows[0]!.j;
}

/** Un émetteur, une PME et sa licence ; le périmètre « PME » de la facturation d'avance ouvert. */
async function soclePme(db: pg.PoolClient, ancre: string, offre = "basic") {
  const s = await socle(db);
  await regler(db, s, "pme", true);
  const p = await unePme(db, ancre, offre);
  await db.query("set constraints all immediate");
  await db.query("set constraints all deferred");
  return { s, p };
}

/** La fiscalité en vigueur, ou l'erreur nommée que la lecture lève. */
async function lire(db: pg.PoolClient, jour: string) {
  return refus(db, () => fiscalite(db, jour));
}

/** L'erreur levée porte la clé de refus et, au besoin, ce que la ligne manquante est. */
function dit(e: Error & { detail?: string }, cle: RegExp, detail?: RegExp) {
  assert.match(e.message, cle);
  if (detail) assert.match(e.detail ?? "", detail);
}

describe("la fiscalité se lit au début de la période", { skip: !ADMIN }, () => {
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
  });

  describe("date_fiscale : l'unique endroit où la règle s'écrit", () => {
    async function dateFiscale(
      db: pg.PoolClient,
      nature: string,
      payeur: string,
      couvreDu: string,
      periode: string,
      emiseLe: string,
    ) {
      const { rows } = await db.query<{ d: string }>(
        "select facturation.date_fiscale($1, $2, $3::date, $4::date, $5::date)::text as d",
        [nature, payeur, couvreDu, periode, emiseLe],
      );
      return rows[0]!.d;
    }

    it("un abonnement payé d'avance : le début de la période payée, jamais le jour du paiement ni la fin", async () => {
      await aBlanc(async (db) => {
        // Période du 31/12 payée le 02/01 : décembre.
        assert.equal(await dateFiscale(db, "base", "titulaire", D31, "2026-12-01", J02), D31);
        // Période du 01/01 payée le 01/01 : janvier.
        assert.equal(await dateFiscale(db, "base", "titulaire", J01, J01, J01), J01);
        // Un annuel du 15 octobre, payé le 15 octobre, tout entier au 15 octobre.
        assert.equal(
          await dateFiscale(db, "base", "titulaire", "2026-10-15", "2026-10-01", "2026-10-15"),
          "2026-10-15",
        );
        // Un complément (nature historique) suit la même règle.
        assert.equal(
          await dateFiscale(db, "complement", "titulaire", "2026-12-20", "2026-12-01", J02),
          "2026-12-20",
        );
      });
    });

    it("le cabinet, facturé après coup : le premier jour du MOIS DE SERVICE, même établi en janvier", async () => {
      await aBlanc(async (db) => {
        assert.equal(
          await dateFiscale(db, "base", "cabinet", "2026-12-01", "2026-12-01", "2027-01-05"),
          "2026-12-01",
        );
        assert.equal(await dateFiscale(db, "base", "cabinet", J01, J01, "2027-01-05"), J01);
      });
    });

    it("une recharge n'a pas de période : le jour de sa facture", async () => {
      await aBlanc(async (db) => {
        assert.equal(
          await dateFiscale(db, "recharge", "titulaire", "2026-12-30", "2026-12-01", J02),
          J02,
        );
      });
    });

    it("la forme d'une facture née dit la même chose, et un avoir reprend la date de son origine", async () => {
      await aBlanc(async (db) => {
        const { p } = await soclePme(db, "2026-12-01");
        const f = await fiscalite(db, D31);
        const origine = await factureDirecte(db, p, {
          couvreDu: D31,
          couvreAu: "2027-01-31",
          emiseLe: J02,
          ...f,
        });
        const avoir = await factureDirecte(db, p, {
          couvreDu: J02,
          couvreAu: "2027-02-02",
          emiseLe: "2027-01-20",
          ...f,
          avoirDe: origine,
        });
        const { rows } = await db.query<{ id: string; d: string }>(
          `select f.id, facturation.date_fiscale(f)::text as d
             from facturation.factures f where f.id = any ($1::uuid[])`,
          [[origine, avoir]],
        );
        const par = new Map(rows.map((r) => [r.id, r.d]));
        assert.equal(par.get(origine), D31, "la période commence le 31/12, payée le 02/01");
        assert.equal(par.get(avoir), D31, "l'avoir reprend la date fiscale de son origine");
      });
    });
  });

  describe("fiscalite_en_vigueur : une lecture datée, sans jour par défaut", () => {
    for (const vote of [true, false]) {
      it(`±35 jours autour du 1er janvier : le taux et le timbre du jour lu — ${vote ? "loi votée au 01/01 (valeurs fictives)" : "aucun changement voté"}`, async () => {
        await aBlanc(async (db) => {
          await socle(db);
          const avant = await fiscalite(db, D31);
          if (vote) await poserUneLoiFictive(db, J01);
          const echecs: string[] = [];
          for (const j of await joursAutour(db, J01, 35)) {
            const lu = await fiscalite(db, j);
            const attendu: Fiscalite = vote && j >= J01 ? LF_FICTIVE : avant;
            if (lu.taux !== attendu.taux || lu.timbre !== attendu.timbre)
              echecs.push(`${j} : lu ${JSON.stringify(lu)}, attendu ${JSON.stringify(attendu)}`);
          }
          assert.deepEqual(echecs, []);
        });
      });
    }

    it("pas de jour par défaut : « la fiscalité d'aujourd'hui » ne se lit plus par habitude", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const e = await refus(db, () =>
          db.query("select * from facturation.fiscalite_en_vigueur()"),
        );
        assert.equal(e.code, "42883", "la fonction sans argument n'existe plus");
        const n = await refus(db, () =>
          db.query("select * from facturation.fiscalite_en_vigueur(null)"),
        );
        dit(n, /referentiel\.manquant/, /date fiscale est absente/);
      });
    });

    it("le code du taux normal se lit dans un paramètre daté du pack, il ne s'écrit pas dans le code", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const { rows } = await db.query<{ code: string; valeur: string }>(
          `select sp.code, sp.value_text as valeur from ref.socle_params sp
            where sp.code = 'facture.code_tva_standard'`,
        );
        assert.equal(rows.length, 1, "une ligne datée sur le pack tunisien");
        const { rows: lu } = await db.query<{ code_tva: string }>(
          "select code_tva from facturation.fiscalite_en_vigueur($1::date)",
          [D31],
        );
        assert.equal(lu[0]!.code_tva, rows[0]!.valeur);
        // Renommer le code d'un jour à l'autre : la lecture suit, sans toucher au code.
        const { rows: pk } = await db.query<{ pack_id: string }>(
          "select pack_id from facturation.pack_fiscal_en_vigueur($1::date)",
          [D31],
        );
        await db.query(
          `update ref.socle_params set valid_to = $2::date - 1
            where pack_version_id = $1 and code = 'facture.code_tva_standard' and valid_to is null`,
          [pk[0]!.pack_id, J01],
        );
        await db.query(
          `insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from)
           values ($1, 'facture.code_tva_standard', 'TVA-ESSAI', 'TEST FICTIF', $2::date)`,
          [pk[0]!.pack_id, J01],
        );
        await db.query(
          `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
           values ($1, 'TVA-ESSAI', 'TEST FICTIF', 0.2, $2::date, 'TEST FICTIF')`,
          [pk[0]!.pack_id, J01],
        );
        const { rows: apres } = await db.query<{ code_tva: string; taux: string }>(
          "select code_tva, taux::text from facturation.fiscalite_en_vigueur($1::date)",
          [J01],
        );
        assert.deepEqual([apres[0]!.code_tva, Number(apres[0]!.taux)], ["TVA-ESSAI", 0.2]);
        const veille = await fiscalite(db, D31);
        assert.notEqual(veille.taux, 0.2, "la veille garde son taux");
      });
    });
  });

  describe("une facture ne naît qu'à la fiscalité du premier jour de sa période", () => {
    /** La loi fictive entre en vigueur le 01/01/2027 ; `avant` est la fiscalité de décembre. */
    async function decembreEtJanvier(db: pg.PoolClient, vote = true) {
      const s = await socle(db);
      const avant = await fiscalite(db, D31);
      if (vote) await poserUneLoiFictive(db, J01);
      const apres = await fiscalite(db, J01);
      const p = await unePme(db, "2026-12-01", "basic");
      return { s, p, avant, apres };
    }

    it("période commençant le 31/12, payée le 02/01 : le taux de DÉCEMBRE ; le nouveau est refusé", async () => {
      await aBlanc(async (db) => {
        const { p, avant, apres } = await decembreEtJanvier(db);
        assert.notDeepEqual(avant, apres, "la loi change quelque chose au 1er janvier");
        const periode = { couvreDu: D31, couvreAu: "2027-01-31", emiseLe: J02 };
        const e = await refus(db, () => factureDirecte(db, p, { ...periode, ...apres }));
        assert.equal(e.code, "MLM05");
        dit(e, /fiscalite_perimee/, /dont la date fiscale est le 2026-12-31/);
        const id = await factureDirecte(db, p, { ...periode, ...avant });
        const { rows } = await db.query<{ t: string; e: string }>(
          "select taux_tva::text as t, emise_le::text as e from facturation.factures where id = $1",
          [id],
        );
        assert.deepEqual([Number(rows[0]!.t), rows[0]!.e], [avant.taux, J02]);
      });
    });

    it("période commençant le 01/01 : le NOUVEAU taux ; celui de décembre est refusé", async () => {
      await aBlanc(async (db) => {
        const { p, avant, apres } = await decembreEtJanvier(db);
        const periode = { couvreDu: J01, couvreAu: "2027-02-01", emiseLe: J01 };
        const e = await refus(db, () => factureDirecte(db, p, { ...periode, ...avant }));
        assert.equal(e.code, "MLM05");
        dit(e, /fiscalite_perimee/, /dont la date fiscale est le 2027-01-01/);
        await factureDirecte(db, p, { ...periode, ...apres });
      });
    });

    it("une période à cheval (18/12 → 18/01) : UNE facture, au taux du 18/12 sur le HT entier ; la suivante au nouveau", async () => {
      await aBlanc(async (db) => {
        const { p, avant, apres } = await decembreEtJanvier(db);
        const premiere = { couvreDu: "2026-12-18", couvreAu: "2027-01-18", emiseLe: "2026-12-18" };
        const e = await refus(db, () => factureDirecte(db, p, { ...premiere, ...apres }));
        assert.equal(
          e.code,
          "MLM05",
          "pas de taux de janvier sur une période qui commence en décembre",
        );
        await factureDirecte(db, p, { ...premiere, ...avant });
        await factureDirecte(db, p, {
          couvreDu: "2027-01-18",
          couvreAu: "2027-02-18",
          emiseLe: "2027-01-18",
          ...apres,
        });
      });
    });

    it("un annuel du 15 octobre, payé le 15 octobre : ENTIÈREMENT au taux du 15 octobre, malgré le 1er janvier qui le coupe", async () => {
      await aBlanc(async (db) => {
        const { p, apres } = await decembreEtJanvier(db);
        const octobre = await fiscalite(db, "2026-10-15");
        const annee = { couvreDu: "2026-10-15", couvreAu: "2027-10-15", emiseLe: "2026-10-15" };
        const e = await refus(db, () => factureDirecte(db, p, { ...annee, ...apres }));
        assert.equal(e.code, "MLM05");
        const id = await factureDirecte(db, p, { ...annee, ...octobre, ht: 340 });
        const { rows } = await db.query<{ t: string }>(
          "select taux_tva::text as t from facturation.factures where id = $1",
          [id],
        );
        assert.equal(Number(rows[0]!.t), octobre.taux);
      });
    });

    it("une recharge n'a pas de période : taxée au jour de sa facture", async () => {
      await aBlanc(async (db) => {
        const { p, avant, apres } = await decembreEtJanvier(db);
        const recharge = {
          nature: "recharge" as const,
          couvreDu: D31,
          couvreAu: J01,
          emiseLe: J02,
        };
        const e = await refus(db, () => factureDirecte(db, p, { ...recharge, ...avant }));
        assert.equal(e.code, "MLM05", "une recharge du 02/01 n'est pas au taux de décembre");
        await factureDirecte(db, p, { ...recharge, ...apres });
      });
    });

    it("la TVA d'une facture est toujours HT × taux : une autre TVA est refusée", async () => {
      await aBlanc(async (db) => {
        const { p, avant } = await decembreEtJanvier(db);
        const e = await refus(db, () =>
          db.query(
            `insert into facturation.factures
               (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations,
                sieges_payants, montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise,
                payeur_type, payeur_personne, destinataire_nom, couvre_du, couvre_au)
             values ($1, $2, date '2026-12-01', date '2026-12-31', date '2027-01-15', 'solo', 1, 0,
                     100, $3, 1, $4, $6::numeric, 'TND', 'titulaire', $5, 'Selim Ben Amor',
                     date '2026-12-31', date '2027-01-31')`,
            [
              p.licence,
              `FISC-${randomUUID()}`,
              avant.taux,
              avant.timbre,
              p.titulaire,
              101 + avant.timbre,
            ],
          ),
        );
        assert.equal(e.code, "MLM05");
        dit(e, /fiscalite_perimee/, /TVA 1\.000 differente/);
      });
    });

    it("aucun changement voté : une période du 31/12 payée le 02/01 et une du 01/01 portent la même fiscalité", async () => {
      await aBlanc(async (db) => {
        const { p, avant, apres } = await decembreEtJanvier(db, false);
        assert.deepEqual(avant, apres);
        await factureDirecte(db, p, {
          couvreDu: D31,
          couvreAu: "2027-01-31",
          emiseLe: J02,
          ...avant,
        });
        await factureDirecte(db, p, {
          couvreDu: "2027-01-31",
          couvreAu: "2027-02-28",
          emiseLe: J02,
          ...apres,
        });
      });
    });
  });

  describe("un taux manquant ou ambigu fait échouer bruyamment, jamais un repli", () => {
    it("aucun pack au jour J : la lecture nomme ce qui manque", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        await db.query(
          `update ref.jurisdiction_packs set effective_to = $1::date - 1
            where jurisdiction = 'TN' and effective_to is null`,
          [J01],
        );
        const e = await lire(db, J01);
        dit(e, /referentiel\.manquant/, /aucun pack de la juridiction TN en vigueur au 2027-01-01/);
        assert.equal(e.code, "P0002");
      });
    });

    it("aucun émetteur désigné : la lecture nomme l'émetteur", async () => {
      await aBlanc(async (db) => {
        await db.query("delete from facturation.emetteurs");
        dit(await lire(db, D31), /referentiel\.manquant/, /aucun emetteur designe au 2026-12-31/);
      });
    });

    it("pack présent, mais sans la ligne du timbre, puis sans celle de la TVA, puis sans le code de la TVA : l'échec nomme la ligne", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        await db.query(
          `update ref.socle_params set valid_to = $1::date - 1
            where code = 'facture.droit_de_timbre' and valid_to is null`,
          [J01],
        );
        dit(await lire(db, J01), /referentiel\.manquant/, /facture\.droit_de_timbre/);
        const { code_tva: code } = (
          await db.query<{ code_tva: string }>(
            "select code_tva from facturation.fiscalite_en_vigueur($1::date)",
            [D31],
          )
        ).rows[0]!;
        await db.query(
          `update ref.tva_rates set valid_to = $2::date - 1 where code = $1 and valid_to is null`,
          [code, J01],
        );
        dit(
          await lire(db, J01),
          /referentiel\.manquant/,
          new RegExp(`aucune ligne ${code} au 2027-01-01`),
        );
        await db.query(
          `update ref.socle_params set valid_to = $1::date - 1
            where code = 'facture.code_tva_standard' and valid_to is null`,
          [J01],
        );
        dit(await lire(db, J01), /referentiel\.manquant/, /facture\.code_tva_standard/);
        // La veille se lit toujours : rien n'a changé pour ce qui est en vigueur.
        await fiscalite(db, D31);
      });
    });

    it("deux taux le même jour : refus nommé « ambigu », jamais le plus récent au hasard", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const { rows } = await db.query<{ pack_id: string; code_tva: string }>(
          `select k.pack_id, e.code_tva
             from facturation.pack_fiscal_en_vigueur($1::date) k,
                  facturation.fiscalite_en_vigueur($1::date) e`,
          [J01],
        );
        const { pack_id: pack, code_tva: code } = rows[0]!;
        await db.query(
          `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
           values ($1, $2, 'TEST FICTIF', 0.2, date '2026-12-15', 'TEST FICTIF')`,
          [pack, code],
        );
        const e = await lire(db, J01);
        dit(e, /referentiel\.ambigu/, new RegExp(`2 lignes ${code} se chevauchent au 2027-01-01`));
        assert.equal(e.code, "P0003");
        // Avant le chevauchement, la lecture est sans équivoque.
        await fiscalite(db, "2026-12-14");
      });
    });

    it("deux timbres, ou deux codes de TVA, le même jour : refus « ambigu » nommé", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const { rows } = await db.query<{ pack_id: string }>(
          "select pack_id from facturation.pack_fiscal_en_vigueur($1::date)",
          [J01],
        );
        const pack = rows[0]!.pack_id;
        await db.query(
          `insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
           values ($1, 'facture.droit_de_timbre', 2, 'TEST FICTIF', date '2026-12-15')`,
          [pack],
        );
        dit(await lire(db, J01), /referentiel\.ambigu/, /facture\.droit_de_timbre se chevauchent/);
        await db.query(
          `delete from ref.socle_params where code = 'facture.droit_de_timbre' and value_num = 2`,
        );
        await db.query(
          `insert into ref.socle_params (pack_version_id, code, value_text, legal_reference, valid_from)
           values ($1, 'facture.code_tva_standard', 'AUTRE', 'TEST FICTIF', date '2026-12-15')`,
          [pack],
        );
        dit(
          await lire(db, J01),
          /referentiel\.ambigu/,
          /facture\.code_tva_standard se chevauchent/,
        );
      });
    });

    it("une facture ne naît pas quand sa date fiscale n'a pas de taux : refus nommé, rien d'inscrit", async () => {
      await aBlanc(async (db) => {
        await socle(db);
        const avant = await fiscalite(db, D31);
        const p = await unePme(db, "2026-12-01", "basic");
        await db.query(`update ref.tva_rates set valid_to = $1::date - 1 where valid_to is null`, [
          J01,
        ]);
        const e = await refus(db, () =>
          factureDirecte(db, p, { couvreDu: J01, couvreAu: "2027-02-01", emiseLe: J01, ...avant }),
        );
        dit(e, /referentiel\.manquant/, /aucune ligne \S+ au 2027-01-01/);
        const { rows: n } = await db.query<{ n: string }>(
          "select count(*)::text as n from facturation.factures where licence_id = $1",
          [p.licence],
        );
        assert.equal(n[0]!.n, "0");
      });
    });
  });

  describe("la tour publie, contrôle et comble la fiscalité", () => {
    async function engager(db: pg.PoolClient, qui: "operateur" | "intrus" = "operateur") {
      const s = await socle(db);
      await enPersonne(db, qui === "operateur" ? s.operateur : s.intrus);
      return s;
    }

    const publier = (
      db: pg.PoolClient,
      jour: string,
      taux: number | null,
      timbre: number | null,
      source: string | null = "Loi de finances d'essai (TEST FICTIF)",
      code: string | null = null,
    ) =>
      db.query<{ r: Record<string, unknown> }>(
        "select plateforme.fiscalite_publier($1::date, $2, $3, $4, $5) as r",
        [jour, taux, timbre, source, code],
      );

    it("une loi se saisit AVANT sa date : la veille garde son taux, le jour prend le nouveau, rien d'autre ne bouge", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await db.query("reset role");
        const avant = await fiscalite(db, PIVOT);
        const { rows: l0 } = await db.query<{ label: string }>(
          `select label from ref.tva_rates where valid_to is null and code in
             (select code_tva from facturation.fiscalite_en_vigueur($1::date))`,
          [PIVOT],
        );
        await enPersonne(db, s.operateur);
        const { rows } = await publier(db, PIVOT, LF_FICTIVE.taux, LF_FICTIVE.timbre);
        await db.query("reset role");
        assert.equal(rows[0]!.r["a_partir_du"], PIVOT);
        const veille = await jourPlus(db, PIVOT, -1);
        assert.deepEqual(await fiscalite(db, veille), avant, "la veille garde ses valeurs");
        assert.deepEqual(await fiscalite(db, PIVOT), LF_FICTIVE);
        assert.deepEqual(await fiscalite(db, await jourPlus(db, PIVOT, 300)), LF_FICTIVE);
        const { rows: l1 } = await db.query<{ label: string }>(
          "select label from ref.tva_rates where valid_to is null and valid_from = $1::date",
          [PIVOT],
        );
        assert.equal(
          l1[0]!.label,
          l0[0]!.label,
          "le libellé de la ligne est repris, pas écrit en dur",
        );
        // La trace est nominative : qui a saisi quoi, d'après quelle source.
        const { rows: j } = await db.query<{ actor: string; payload: Record<string, unknown> }>(
          "select actor, payload from audit.event_log where action = 'fiscalite.publiee'",
        );
        assert.equal(j.length, 1);
        assert.equal(j[0]!.actor, s.operateur);
        assert.equal(j[0]!.payload["source"], "Loi de finances d'essai (TEST FICTIF)");
        // Le contrôle ne trouve rien à dire sur la plage.
        await enPersonne(db, s.operateur);
        const { rows: c } = await db.query(
          "select * from plateforme.fiscalite_controler($1::date - 5, $1::date + 5)",
          [PIVOT],
        );
        assert.deepEqual(c, []);
      });
    });

    it("rien n'est voté : rien ne se saisit, rien ne change", async () => {
      await aBlanc(async (db) => {
        await engager(db);
        await db.query("reset role");
        const avant = await fiscalite(db, PIVOT);
        assert.deepEqual(await fiscalite(db, await jourPlus(db, PIVOT, -1)), avant);
        assert.deepEqual(await fiscalite(db, await jourPlus(db, PIVOT, 400)), avant);
      });
    });

    it("un changement de taux publié avec effet RÉTROACTIF est refusé : aujourd'hui, hier, et toute période déjà facturée", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await db.query("reset role");
        const aujourdhui = await jourDe(db, 0);
        const hier = await jourDe(db, -1);
        const f = await fiscalite(db, aujourdhui);
        const p = await unePme(db, "2026-12-01", "basic");
        // Une facture dont la période commence bien après aujourd'hui : on ne saisit pas en deçà.
        const futur = await jourPlus(db, PIVOT, 3);
        await factureDirecte(db, p, {
          couvreDu: futur,
          couvreAu: await jourPlus(db, futur, 31),
          emiseLe: futur,
          ...f,
        });
        const avant = await empreinte(db);
        const { rows: lignes0 } = await db.query<{ n: string }>(
          "select count(*)::text as n from ref.tva_rates",
        );
        for (const jour of [aujourdhui, hier, await jourPlus(db, PIVOT, 1)]) {
          await enPersonne(db, s.operateur);
          const e = await refus(db, () => publier(db, jour, LF_FICTIVE.taux, LF_FICTIVE.timbre));
          assert.equal(e.code, "MLM05", jour);
          dit(e, /fiscalite\.retroactive/);
        }
        await db.query("reset role");
        assert.deepEqual(await empreinte(db), avant, "aucune facture touchée");
        const { rows: lignes1 } = await db.query<{ n: string }>(
          "select count(*)::text as n from ref.tva_rates",
        );
        assert.equal(lignes1[0]!.n, lignes0[0]!.n, "aucune ligne écrite");
        assert.deepEqual(await fiscalite(db, aujourdhui), f, "la fiscalité du jour n'a pas bougé");
      });
    });

    it("une saisie incomplète, hors bornes ou déjà datée est refusée, nommée", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        const cas: Array<[string, () => Promise<unknown>, RegExp]> = [
          ["rien à saisir", () => publier(db, PIVOT, null, null), /saisie\.incomplete/],
          ["source vide", () => publier(db, PIVOT, 0.2, null, "  "), /saisie\.incomplete/],
          ["source absente", () => publier(db, PIVOT, 0.2, null, null), /saisie\.incomplete/],
          ["taux hors bornes", () => publier(db, PIVOT, 1.5, null), /saisie\.incomplete/],
          ["timbre négatif", () => publier(db, PIVOT, null, -1), /saisie\.incomplete/],
          [
            "date absente",
            () => publier(db, null as unknown as string, 0.2, null),
            /saisie\.incomplete/,
          ],
          [
            "code sans taux",
            () => publier(db, PIVOT, null, 1, "source", "TVA-X"),
            /saisie\.incomplete/,
          ],
        ];
        for (const [nom, geste, cle] of cas) {
          await enPersonne(db, s.operateur);
          dit(await refus(db, geste as () => Promise<unknown>), cle);
          void nom;
        }
        await enPersonne(db, s.operateur);
        await publier(db, PIVOT, LF_FICTIVE.taux, LF_FICTIVE.timbre);
        for (const jour of [PIVOT, await jourPlus(db, PIVOT, -3)]) {
          await enPersonne(db, s.operateur);
          const e = await refus(db, () => publier(db, jour, 0.25, 2));
          dit(e, /fiscalite\.deja_datee/);
          assert.equal(e.code, "MLM05");
        }
      });
    });

    it("une loi qui renomme le code du taux normal : la lecture suit, la veille garde l'ancien code", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await db.query("reset role");
        const { rows: avant } = await db.query<{ code_tva: string }>(
          "select code_tva from facturation.fiscalite_en_vigueur($1::date)",
          [PIVOT],
        );
        await enPersonne(db, s.operateur);
        await publier(
          db,
          PIVOT,
          LF_FICTIVE.taux,
          null,
          "Loi de finances d'essai (TEST FICTIF)",
          "TVA-LF",
        );
        await db.query("reset role");
        const { rows: apres } = await db.query<{ code_tva: string; taux: string }>(
          "select code_tva, taux::text from facturation.fiscalite_en_vigueur($1::date)",
          [PIVOT],
        );
        assert.deepEqual([apres[0]!.code_tva, Number(apres[0]!.taux)], ["TVA-LF", LF_FICTIVE.taux]);
        const { rows: veille } = await db.query<{ code_tva: string }>(
          "select code_tva from facturation.fiscalite_en_vigueur($1::date - 1)",
          [PIVOT],
        );
        assert.equal(veille[0]!.code_tva, avant[0]!.code_tva);
        // Le timbre n'a pas été dit : il ne change pas.
        assert.equal(
          (await fiscalite(db, PIVOT)).timbre,
          (await fiscalite(db, await jourPlus(db, PIVOT, -1))).timbre,
        );
      });
    });

    it("les portes de la tour sont réservées aux opérateurs de la plateforme", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db, "intrus");
        const gestes: Array<() => Promise<unknown>> = [
          () => publier(db, PIVOT, LF_FICTIVE.taux, LF_FICTIVE.timbre),
          () =>
            db.query("select * from plateforme.fiscalite_controler($1::date, $1::date + 3)", [
              PIVOT,
            ]),
          () =>
            db.query(
              "select plateforme.fiscalite_combler($1::date, $1::date + 3, 0.1, 1, null, 'source')",
              ["2026-01-01"],
            ),
        ];
        for (const g of gestes) {
          const e = await refus(db, g);
          assert.equal(e.code, "42501");
          dit(e, /reserve\.plateforme/);
          await enPersonne(db, s.intrus);
        }
      });
    });

    it("une facture émise reste ce qu'elle est après qu'une loi nouvelle est publiée, puis entrée en vigueur", async () => {
      await aBlanc(async (db) => {
        const s = await engager(db);
        await db.query("reset role");
        // Une période payée avant la loi, qui finit le jour où la loi commence.
        const veille = await jourPlus(db, PIVOT, -31);
        const ancienne = await fiscalite(db, veille);
        const p = await unePme(db, "2026-12-01", "basic");
        const id = await factureDirecte(db, p, {
          couvreDu: veille,
          couvreAu: PIVOT,
          emiseLe: veille,
          ...ancienne,
        });
        const avant = await empreinte(db);
        await enPersonne(db, s.operateur);
        await publier(db, PIVOT, LF_FICTIVE.taux, LF_FICTIVE.timbre);
        await db.query("reset role");
        assert.deepEqual(
          await empreinte(db),
          avant,
          "la publication ne touche aucune facture émise",
        );
        const { rows } = await db.query<{ d: string; t: string; k: string }>(
          `select facturation.date_fiscale(f)::text as d, f.taux_tva::text as t, f.timbre::text as k
             from facturation.factures f where f.id = $1`,
          [id],
        );
        assert.equal(rows[0]!.d, veille, "sa date fiscale ne bouge pas");
        assert.deepEqual(
          [Number(rows[0]!.t), Number(rows[0]!.k)],
          [ancienne.taux, ancienne.timbre],
        );
        // Une période qui commence au pivot prend le nouveau taux ; celle de la veille, jamais.
        const periode = {
          couvreDu: PIVOT,
          couvreAu: await jourPlus(db, PIVOT, 31),
          emiseLe: PIVOT,
        };
        dit(
          await refus(db, () => factureDirecte(db, p, { ...periode, ...ancienne })),
          /fiscalite_perimee/,
        );
        await factureDirecte(db, p, { ...periode, ...LF_FICTIVE });
      });
    });

    describe("combler un trou passé", () => {
      /** Un trou en avril 2026 : la ligne de TVA et celle du timbre sont coupées autour. */
      async function unTrou(db: pg.PoolClient, tva = true, timbre = true) {
        const s = await socle(db);
        const f = await fiscalite(db, "2026-03-31");
        const { rows } = await db.query<{ pack_id: string; code_tva: string }>(
          `select k.pack_id, e.code_tva
             from facturation.pack_fiscal_en_vigueur('2026-03-31') k,
                  facturation.fiscalite_en_vigueur('2026-03-31') e`,
        );
        const { pack_id: pack, code_tva: code } = rows[0]!;
        if (tva) {
          await db.query(
            `update ref.tva_rates set valid_to = date '2026-03-31' where pack_version_id = $1 and code = $2`,
            [pack, code],
          );
          await db.query(
            `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
             values ($1, $2, 'TEST FICTIF', $3, date '2026-05-01', 'TEST FICTIF')`,
            [pack, code, f.taux],
          );
        }
        if (timbre) {
          await db.query(
            `update ref.socle_params set valid_to = date '2026-03-31'
              where pack_version_id = $1 and code = 'facture.droit_de_timbre'`,
            [pack],
          );
          await db.query(
            `insert into ref.socle_params (pack_version_id, code, value_num, legal_reference, valid_from)
             values ($1, 'facture.droit_de_timbre', $2, 'TEST FICTIF', date '2026-05-01')`,
            [pack, f.timbre],
          );
        }
        return { s, f };
      }

      const combler = (
        db: pg.PoolClient,
        du: string,
        au: string,
        taux: number | null,
        timbre: number | null,
      ) =>
        db.query<{ r: Record<string, unknown> }>(
          "select plateforme.fiscalite_combler($1::date, $2::date, $3, $4, null, $5) as r",
          [du, au, taux, timbre, "Régularisation d'essai (TEST FICTIF)"],
        );

      it("un jour sans taux ni timbre fait échouer, nommé ; combler le lit sans modifier une ligne existante", async () => {
        await aBlanc(async (db) => {
          const { s, f } = await unTrou(db);
          dit(
            await lire(db, "2026-04-10"),
            /referentiel\.manquant/,
            /aucune ligne \S+ au 2026-04-10/,
          );
          const existantes = (
            await db.query<{ k: string; h: string }>(
              `select id::text as k, md5(to_jsonb(x)::text) as h from ref.tva_rates x
               union all select id::text, md5(to_jsonb(y)::text) from ref.socle_params y`,
            )
          ).rows;
          await enPersonne(db, s.operateur);
          const { rows } = await combler(db, "2026-04-01", "2026-04-30", f.taux, f.timbre);
          await db.query("reset role");
          assert.equal(rows[0]!.r["du"], "2026-04-01");
          for (const j of await joursAutour(db, "2026-04-15", 14))
            assert.deepEqual(await fiscalite(db, j), f);
          const apres = new Map(
            (
              await db.query<{ k: string; h: string }>(
                `select id::text as k, md5(to_jsonb(x)::text) as h from ref.tva_rates x
                 union all select id::text, md5(to_jsonb(y)::text) from ref.socle_params y`,
              )
            ).rows.map((r) => [r.k, r.h]),
          );
          for (const r of existantes)
            assert.equal(apres.get(r.k), r.h, "une ligne existante n'est jamais modifiée");
          const { rows: j } = await db.query<{ actor: string }>(
            "select actor from audit.event_log where action = 'fiscalite.comblee'",
          );
          assert.deepEqual(
            j.map((x) => x.actor),
            [s.operateur],
            "trace nominative",
          );
          await enPersonne(db, s.operateur);
          const { rows: c } = await db.query(
            "select * from plateforme.fiscalite_controler(date '2026-03-25', date '2026-05-05')",
          );
          assert.deepEqual(c, [], "plus aucun jour sans taux ni timbre");
        });
      });

      it("ce n'est pas un trou : un jour déjà couvert par une ligne, un jour futur, un jour déjà facturé sont refusés", async () => {
        await aBlanc(async (db) => {
          const { s, f } = await unTrou(db);
          await enPersonne(db, s.operateur);
          const chevauche = await refus(db, () =>
            combler(db, "2026-04-15", "2026-05-15", f.taux, f.timbre),
          );
          assert.equal(chevauche.code, "MLM05");
          dit(chevauche, /fiscalite\.pas_un_trou/);
          await enPersonne(db, s.operateur);
          const futur = await refus(db, () => combler(db, PIVOT, PIVOT, f.taux, f.timbre));
          dit(futur, /fiscalite\.retroactive/);
          // Un jour où une facture est déjà émise : sa fiscalité est celle qu'elle porte. La facture
          // d'avril date d'avant le trou (la base n'aurait pas laissé naître celle-ci dedans).
        });
      });

      it("un jour déjà facturé ne se comble pas, même si la ligne manque aujourd'hui", async () => {
        await aBlanc(async (db) => {
          const s = await socle(db);
          const f = await fiscalite(db, "2026-04-10");
          const p = await unePme(db, "2026-03-01", "basic");
          await factureDirecte(db, p, {
            couvreDu: "2026-04-10",
            couvreAu: "2026-05-10",
            emiseLe: "2026-04-10",
            ...f,
          });
          await unTrou(db);
          await enPersonne(db, s.operateur);
          const e = await refus(db, () =>
            combler(db, "2026-04-01", "2026-04-30", f.taux, f.timbre),
          );
          assert.equal(e.code, "MLM05");
          dit(e, /fiscalite\.retroactive/, /aucune facture n'est emise/);
        });
      });

      it("tout ou rien : un trou de timbre ET de taux comblé à moitié échoue, nommé, et n'écrit rien", async () => {
        await aBlanc(async (db) => {
          const { s, f } = await unTrou(db);
          const avant = (
            await db.query<{ n: string }>(
              "select ((select count(*) from ref.tva_rates) + (select count(*) from ref.socle_params))::text as n",
            )
          ).rows[0]!.n;
          await enPersonne(db, s.operateur);
          const e = await refus(db, () => combler(db, "2026-04-01", "2026-04-30", f.taux, null));
          dit(e, /referentiel\.manquant/, /facture\.droit_de_timbre/);
          await db.query("reset role");
          const apres = (
            await db.query<{ n: string }>(
              "select ((select count(*) from ref.tva_rates) + (select count(*) from ref.socle_params))::text as n",
            )
          ).rows[0]!.n;
          assert.equal(apres, avant, "rien n'est resté");
          assert.equal((await lire(db, "2026-04-10")).code, "P0002");
        });
      });
    });

    describe("le contrôle d'une plage de jours", () => {
      it("zéro ligne quand tout se lit ; sinon le jour, la clé du refus et la ligne manquante ou ambiguë", async () => {
        await aBlanc(async (db) => {
          const s = await socle(db);
          await enPersonne(db, s.operateur);
          const sain = await db.query(
            "select * from plateforme.fiscalite_controler($1::date, $2::date)",
            [D31, J02],
          );
          assert.deepEqual(sain.rows, []);
          await db.query("reset role");
          const { rows } = await db.query<{ pack_id: string; code_tva: string }>(
            `select k.pack_id, e.code_tva from facturation.pack_fiscal_en_vigueur($1::date) k,
                    facturation.fiscalite_en_vigueur($1::date) e`,
            [D31],
          );
          // Le timbre manque à partir du 01/01 ; deux TVA se chevauchent le 02/01 seulement.
          await db.query(
            `update ref.socle_params set valid_to = $1::date - 1
              where code = 'facture.droit_de_timbre' and valid_to is null`,
            [J01],
          );
          await db.query(
            `insert into ref.tva_rates (pack_version_id, code, label, rate, valid_from, legal_reference)
             values ($1, $2, 'TEST FICTIF', 0.2, $3::date, 'TEST FICTIF')`,
            [rows[0]!.pack_id, rows[0]!.code_tva, J02],
          );
          await enPersonne(db, s.operateur);
          const { rows: c } = await db.query<{ jour: string; refus: string; probleme: string }>(
            "select jour::text, refus, probleme from plateforme.fiscalite_controler($1::date, $2::date) order by 1",
            [D31, "2027-01-03"],
          );
          assert.deepEqual(
            c.map((x) => [x.jour, x.refus]),
            [
              [J01, "refus.referentiel.manquant"],
              [J02, "refus.referentiel.ambigu"],
              ["2027-01-03", "refus.referentiel.ambigu"],
            ],
          );
          assert.match(c[0]!.probleme, /facture\.droit_de_timbre/);
        });
      });
    });
  });

  describe("le cabinet, facturé après coup : le taux du MOIS DE SERVICE", () => {
    async function relevePret(db: pg.PoolClient) {
      const d = await decor(db, "solo", "2026-11-01");
      const c = await uneComptabilite(db, d);
      await db.query(
        `insert into facturation.acces
           (tenant_id, licence_id, canal, cabinet_tenant_id, offre_code, offre_depuis, statut,
            propose_le, propose_par, repondu_le, repondu_par, effet_du)
         values ($1, $2, 'cabinet', $3, 'solo', (ref.offre_a('solo', '2026-11-01'::date)).effective_from,
                 'actif', '2026-11-01', $4, '2026-11-01', $5, '2026-11-01')`,
        [d.tenant, d.licence, c.cabinet, c.expert, d.titulaire],
      );
      return { d, c };
    }

    async function lesTaux(db: pg.PoolClient, releve: string) {
      const { rows } = await db.query<{ taux: string; timbre: string; devise: string }>(
        `select taux_tva::text as taux, timbre::text, devise from facturation.releves_cabinet where id = $1`,
        [releve],
      );
      return {
        taux: Number(rows[0]!.taux),
        timbre: Number(rows[0]!.timbre),
        devise: rows[0]!.devise,
      };
    }

    async function factureDuReleve(db: pg.PoolClient, releve: string): Promise<Fiscalite> {
      const { rows } = await db.query<{ taux: string; timbre: string }>(
        `select f.taux_tva::text as taux, f.timbre::text
           from facturation.releve_factures rf join facturation.factures f on f.id = rf.facture_id
          where rf.releve_id = $1`,
        [releve],
      );
      return { taux: Number(rows[0]!.taux), timbre: Number(rows[0]!.timbre) };
    }

    it("novembre établi APRÈS l'entrée en vigueur d'une loi : le relevé et sa facture gardent le taux de novembre", async () => {
      await aBlanc(async (db) => {
        const { d, c } = await relevePret(db);
        const novembre = await fiscalite(db, "2026-11-01");
        // La loi entre en vigueur AUJOURD'HUI (au plus tôt le 02/11) : le relevé est établi après.
        const loi = await jourDe(db, 0);
        await poserUneLoiFictive(db, loi > "2026-11-02" ? loi : "2026-11-02");
        const r = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
        assert.deepEqual(
          {
            taux: (await lesTaux(db, r.releve_id)).taux,
            timbre: (await lesTaux(db, r.releve_id)).timbre,
          },
          novembre,
          "le relevé est taxé au mois de service, pas au jour où il est établi",
        );
        await virementDuReleve(db, d.operateur, r.releve_id);
        assert.deepEqual(await factureDuReleve(db, r.releve_id), novembre);
      });
    });

    it("décembre établi avant le 1er janvier : le taux de décembre ; janvier : le nouveau taux", async () => {
      await aBlanc(async (db) => {
        const { d, c } = await relevePret(db);
        const decembre = await fiscalite(db, "2026-12-01");
        await poserUneLoiFictive(db, J01);
        const rd = await releveDuCabinet(db, c.cabinet, "2026-12-01", d.operateur);
        const rj = await releveDuCabinet(db, c.cabinet, J01, d.operateur);
        const [td, tj] = [await lesTaux(db, rd.releve_id), await lesTaux(db, rj.releve_id)];
        assert.deepEqual([td.taux, td.timbre], [decembre.taux, decembre.timbre]);
        assert.deepEqual([tj.taux, tj.timbre], [LF_FICTIVE.taux, LF_FICTIVE.timbre]);
        // Un mois qui n'est pas échu ne se paie pas encore (refus.virement.date) : le relevé de
        // novembre, plus haut, juge la facture qui naît du virement.
      });
    });

    it("aucun changement voté : le relevé se paie et se facture comme avant", async () => {
      await aBlanc(async (db) => {
        const { d, c } = await relevePret(db);
        const attendu = await fiscalite(db, "2026-11-01");
        const r = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
        await virementDuReleve(db, d.operateur, r.releve_id);
        assert.deepEqual(await factureDuReleve(db, r.releve_id), attendu);
      });
    });

    it("l'arrondi suit l'exposant de la devise lue en base", async () => {
      await aBlanc(async (db) => {
        const { d, c } = await relevePret(db);
        const r = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
        const { rows } = await db.query<{
          ht: string;
          tva: string;
          taux: string;
          exposant: number;
        }>(
          `select r.montant_ht::text as ht, r.montant_tva::text as tva, r.taux_tva::text as taux,
                  v.exposant
             from facturation.releves_cabinet r join ref.devises v on v.code = r.devise
            where r.id = $1`,
          [r.releve_id],
        );
        const x = rows[0]!;
        const facteur = 10 ** x.exposant;
        assert.equal(Number(x.tva), Math.round(Number(x.ht) * Number(x.taux) * facteur) / facteur);
      });
    });

    it("le taux du mois de service manque : le relevé échoue, nommé, et rien ne naît", async () => {
      await aBlanc(async (db) => {
        const { d, c } = await relevePret(db);
        // Novembre n'a pas de taux, mais aujourd'hui en a un : c'est bien le mois servi qui est lu.
        await db.query(
          `update ref.tva_rates set valid_from = date '2026-11-15'
            where code in (select code_tva from facturation.fiscalite_en_vigueur(date '2026-12-31'))`,
        );
        const e = await refus(db, () => releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur));
        dit(e, /referentiel\.manquant/, /aucune ligne \S+ au 2026-11-01/);
        const { rows } = await db.query<{ n: string }>(
          "select count(*)::text as n from facturation.releves_cabinet where cabinet_id = $1",
          [c.cabinet],
        );
        assert.equal(rows[0]!.n, "0");
      });
    });
  });

  describe("ce que le cœur émet aujourd'hui, un jour de période égal à un jour de paiement", () => {
    interface Emise {
      nature: string;
      emise_le: string;
      couvre_du: string;
      couvre_au: string;
      taux_tva: number;
      timbre: number;
      montant_ht: number;
      montant_tva: number;
      montant_ttc: number;
      reste_du: number;
    }

    async function emises(db: pg.PoolClient, licence: string): Promise<Emise[]> {
      await db.query("reset role");
      const { rows } = await db.query<Record<keyof Emise, string>>(
        `select f.nature, f.emise_le::text, f.couvre_du::text, f.couvre_au::text, f.taux_tva::text,
                f.timbre::text, f.montant_ht::text, f.montant_tva::text, f.montant_ttc::text,
                e.reste_du::text
           from facturation.factures f join facturation.encours_v e on e.facture_id = f.id
          where f.licence_id = $1 and f.payeur_type = 'titulaire' and f.avoir_de is null
          order by f.couvre_du, f.nature`,
        [licence],
      );
      return rows.map((r) => ({
        nature: r.nature,
        emise_le: r.emise_le,
        couvre_du: r.couvre_du,
        couvre_au: r.couvre_au,
        taux_tva: Number(r.taux_tva),
        timbre: Number(r.timbre),
        montant_ht: Number(r.montant_ht),
        montant_tva: Number(r.montant_tva),
        montant_ttc: Number(r.montant_ttc),
        reste_du: Number(r.reste_du),
      }));
    }

    for (const vote of [true, false]) {
      it(`base et renouvellement : taux et timbre du premier jour de la période, ±35 jours autour du 1er janvier — ${vote ? "loi votée (valeurs fictives)" : "aucun changement voté"}`, async () => {
        const jours = await aBlanc((db) => joursAutour(db, PIVOT, 35));
        const echecs: string[] = [];
        for (const j of jours) {
          await aBlanc(async (db) => {
            try {
              const { p } = await soclePme(db, j);
              if (vote) await poserUneLoiFictive(db, PIVOT);
              await passer(db, j);
              await payerLesDus(db);
              const suivant = await jourPlus(db, j, 31);
              await passer(db, suivant);
              await payerLesDus(db);
              const fs = await emises(db, p.licence);
              assert.ok(fs.length >= 2, "l'échéance et son renouvellement");
              for (const f of fs) {
                const attendu = await fiscalite(db, f.couvre_du);
                const dit = `${f.nature} du ${f.couvre_du}, émise le ${f.emise_le}`;
                assert.equal(f.taux_tva, attendu.taux, `${dit} : le taux du premier jour`);
                assert.equal(f.timbre, attendu.timbre, `${dit} : le timbre du premier jour`);
                assert.equal(f.montant_tva, millimes(f.montant_ht * attendu.taux));
                assert.equal(f.montant_ttc, millimes(f.montant_ht + f.montant_tva + f.timbre));
                assert.equal(f.reste_du, 0, `${dit} : jamais née non réglée`);
              }
            } catch (e) {
              echecs.push(`${j} : ${(e as Error).message.split("\n")[0]}`);
            }
          });
        }
        assert.deepEqual(echecs, [], `${echecs.length} jour(s) en défaut sur ${jours.length}`);
      });
    }

    it("une période à cheval (18/12 → 18/01) : UNE facture, au taux du 18/12 ; la suivante, au taux du 18/01", async () => {
      await aBlanc(async (db) => {
        const d18 = await jourPlus(db, PIVOT, -14);
        // Les cycles sont des mois civils d'ancre d18 : la période à cheval finit un mois plus tard (et non
        // 31 jours : le mois d'un jour réel n'a pas toujours 31 jours).
        const j18 = await jourPlusMois(db, d18, 1);
        const { p } = await soclePme(db, d18);
        await poserUneLoiFictive(db, PIVOT);
        await passer(db, d18);
        await payerLesDus(db);
        await passer(db, j18);
        await payerLesDus(db);
        const fs = await emises(db, p.licence);
        assert.deepEqual(
          fs.map((f) => [f.couvre_du, f.couvre_au]),
          [
            [d18, j18],
            [j18, await jourPlusMois(db, j18, 1)],
          ],
        );
        const [avant, apres] = [await fiscalite(db, d18), await fiscalite(db, j18)];
        assert.notDeepEqual(avant, apres);
        assert.equal(fs[0]!.taux_tva, avant.taux, "toute la période à cheval au taux du 18/12");
        assert.equal(fs[1]!.taux_tva, apres.taux);
      });
    });
  });
});
