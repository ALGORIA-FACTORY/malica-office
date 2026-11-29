/**
 * Le devis d'une période se chiffre sans rien écrire (lot P1, jalon J1, règle simple du 28 novembre 2026).
 *
 * `facturation.devis_de_periode` est PUR : il lit, il chiffre, il n'écrit rien. La valeur non utilisée
 * d'une période remplacée est floor((2·P·r + n) / (2·n)) sur le prix BRUT P du cycle, r jours restants
 * (le jour de la montée compte), n jours du cycle : un seul arrondi, sur la déduction.
 *
 * Chaque figure est calculée à la main (en millimes entiers) ET par une seconde arithmétique
 * indépendante, en BigInt, qui ne recopie ni la formule SQL ni son ordre d'opérations : la valeur non
 * utilisée est le prix du cycle multiplié par r/n, arrondi à l'entier le plus proche (moitié vers le
 * haut) par division euclidienne. Les prix et le taux se lisent dans la base ; rien n'est écrit hors de
 * la transaction d'épreuve, annulée.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/le-devis-d-une-periode-se-chiffre-sans-rien-ecrire.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import pg from "pg";

import { decor, type Decor } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

async function aBlanc(corps: (db: pg.PoolClient) => Promise<void>) {
  const db = await pool!.connect();
  try {
    await db.query("begin");
    await corps(db);
  } finally {
    await db.query("rollback");
    db.release();
  }
}

interface Devis {
  rien?: boolean;
  raison?: string;
  cause: string;
  periode: { du: string; au_exclu: string; ancre: string };
  prix_cycle_ht: number;
  remplace_id: string | null;
  deduction: { vnu: number; jours_restants: number; jours_du_cycle: number } | null;
  ht: number;
  taux: number;
  tva: number;
  timbre: number;
  ttc: number;
  lignes: Array<{ ordinal: number; libelle: string; montant_ht: number }>;
}

const mm = (v: number | string) => Math.round(Number(v) * 1000);

/** Seconde arithmétique : P·r/n arrondi à l'entier le plus proche (0,5 vers le haut), en BigInt. */
const vnuIndependante = (prixMillimes: number, r: number, n: number): number => {
  const num = BigInt(prixMillimes) * BigInt(r);
  const den = BigInt(n);
  const q = num / den;
  const reste = num % den;
  return Number(reste * 2n >= den ? q + 1n : q);
};

/** Pose une période payée « existante » (une facture, une ligne) : l'état d'où part le devis. */
async function unePeriode(
  db: pg.PoolClient,
  d: Decor,
  du: string,
  auExclu: string,
  prixCycle: number,
  offre: string,
  ancre = du,
): Promise<string> {
  const numero = `T-${Math.random().toString(36).slice(2, 10)}`;
  const { rows } = await db.query<{ id: string }>(
    `insert into facturation.factures
       (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
        montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
        destinataire_nom, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht, inclut_la_base,
        client_nom)
     select $1, $2, date_trunc('month', $3::date)::date, $3::date, $3::date, $4, 1, 0,
            $5::numeric / 1000, f.taux, round($5::numeric / 1000 * f.taux, 3), f.timbre,
            $5::numeric / 1000 + round($5::numeric / 1000 * f.taux, 3) + f.timbre, f.devise,
            'titulaire', $6, 'Samia Ben Salah', 'base', $3::date, $7::date, $8::date,
            $5::numeric / 1000, true, 'Atelier d''essai'
       from facturation.fiscalite_en_vigueur($3::date) f
     returning id`,
    [d.licence, numero, du, offre, prixCycle, d.titulaire, auExclu, ancre],
  );
  await db.query(
    `insert into facturation.periodes_payees
       (licence_id, cause, du, au_exclu, ancre, offre_code, prix_cycle_ht, devise, facture_id)
     values ($1, 'existant', $2::date, $3::date, $4::date, $5, $6::numeric / 1000, 'TND', $7)`,
    [d.licence, du, auExclu, ancre, offre, prixCycle, rows[0]!.id],
  );
  return rows[0]!.id;
}

const devisMontee = async (db: pg.PoolClient, d: Decor, offre: string, le: string) => {
  const { rows } = await db.query<{ r: Devis }>(
    "select facturation.devis_de_periode($1, 'montee', $2::date, $3::jsonb) as r",
    [d.licence, le, JSON.stringify({ offre })],
  );
  return rows[0]!.r;
};

const prixDe = async (db: pg.PoolClient, offre: string, le: string) =>
  mm(
    (
      await db.query<{ p: string }>("select (ref.offre_a($1, $2::date)).prix_mensuel_ht as p", [
        offre,
        le,
      ])
    ).rows[0]!.p,
  );

const tauxMillieme = async (db: pg.PoolClient, le: string) =>
  mm(
    (
      await db.query<{ t: string }>(
        "select taux::text as t from facturation.fiscalite_en_vigueur($1::date)",
        [le],
      )
    ).rows[0]!.t,
  );

const timbreDe = async (db: pg.PoolClient, le: string) =>
  mm(
    (
      await db.query<{ t: string }>(
        "select timbre::text as t from facturation.fiscalite_en_vigueur($1::date)",
        [le],
      )
    ).rows[0]!.t,
  );

describe("le devis d'une période se chiffre sans rien écrire", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("une montée à 11 jours restants sur 12 : valeur non utilisée, HT, TVA, timbre, TTC au millime", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2027-03-01");
      const basic = await prixDe(db, "basic", "2027-03-01");
      const team = await prixDe(db, "team", "2027-04-05");
      await unePeriode(db, d, "2027-03-01", "2027-03-13", basic, "basic"); // n = 12 jours
      const le = "2027-03-02"; // r = 11
      const q = await devisMontee(db, d, "team", le);
      assert.ok(!q.rien);
      const taux = await tauxMillieme(db, le);
      const vnu = vnuIndependante(basic, 11, 12);
      assert.equal(mm(q.deduction!.vnu), vnu, "valeur non utilisée");
      assert.equal(q.deduction!.jours_restants, 11);
      assert.equal(q.deduction!.jours_du_cycle, 12);
      // Le prix du cycle de la nouvelle offre est celui de la grille du jour du devis (R9).
      const teamLe = await prixDe(db, "team", le);
      assert.equal(mm(q.prix_cycle_ht), teamLe);
      const ht = teamLe - vnu;
      assert.equal(mm(q.ht), ht, "HT = cycle − déduction");
      const tva = Math.round((ht * taux) / 1000);
      assert.equal(mm(q.tva), tva, "une seule TVA, sur le HT net");
      assert.equal(mm(q.timbre), await timbreDe(db, le), "un seul timbre");
      assert.equal(mm(q.ttc), ht + tva + (await timbreDe(db, le)));
      assert.equal(q.periode.du, le, "la période repart le jour du devis");
      assert.equal(q.periode.ancre, le, "l'ancre est ce jour");
      assert.equal(q.lignes.length, 2, "une ligne de cycle, UNE ligne de déduction");
      assert.equal(mm(q.lignes[1]!.montant_ht), -vnu, "la déduction est une ligne négative");
      void team;
    });
  });

  it("le jour même du début (r = n) déduit le cycle entier ; le dernier jour (r = 1) presque rien", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2027-03-01");
      const basic = await prixDe(db, "basic", "2027-03-01");
      await unePeriode(db, d, "2027-03-01", "2027-04-01", basic, "basic"); // n = 31
      const pleine = await devisMontee(db, d, "team", "2027-03-01");
      assert.equal(mm(pleine.deduction!.vnu), basic, "r = n : le cycle entier est non utilisé");
      assert.equal(pleine.deduction!.jours_restants, 31);
      const derniere = await devisMontee(db, d, "team", "2027-03-31");
      assert.equal(derniere.deduction!.jours_restants, 1);
      assert.equal(mm(derniere.deduction!.vnu), vnuIndependante(basic, 1, 31));
    });
  });

  it("l'arrondi est unique et exact : chaque jour d'un cycle de 28, 29, 30 et 31 jours", async () => {
    for (const [du, au, n] of [
      ["2027-02-01", "2027-03-01", 28],
      ["2028-02-01", "2028-03-01", 29],
      ["2026-11-01", "2026-12-01", 30],
      ["2026-12-01", "2027-01-01", 31],
    ] as const) {
      await aBlanc(async (db) => {
        const d = await decor(db, "basic", du);
        const basic = await prixDe(db, "basic", du);
        await unePeriode(db, d, du, au, basic, "basic");
        for (let k = 0; k < n; k++) {
          const le = new Date(Date.parse(`${du}T00:00:00Z`) + k * 86400000)
            .toISOString()
            .slice(0, 10);
          const q = await devisMontee(db, d, "team", le);
          assert.equal(q.deduction!.jours_restants, n - k, `${le} : r`);
          assert.equal(mm(q.deduction!.vnu), vnuIndependante(basic, n - k, n), `${le} : VNU`);
        }
      });
    }
  });

  it("deux montées le même jour : la somme des HT est le prix cible moins la déduction de la première", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2027-03-01");
      const basic = await prixDe(db, "basic", "2027-03-01");
      await unePeriode(db, d, "2027-03-01", "2027-04-01", basic, "basic");
      const le = "2027-03-10";
      const solo = await devisMontee(db, d, "solo", le);
      // La montée vers Solo est payée : la période de Solo remplace celle de Basic ce jour-là.
      const { rows: pe } = await db.query<{ id: string }>(
        "select id from facturation.periode_effective($1, $2::date)",
        [d.licence, le],
      );
      const f2 = await db.query<{ id: string }>(
        `insert into facturation.factures
           (licence_id, numero, periode, emise_le, echeance_le, offre_code, organisations, sieges_payants,
            montant_ht, taux_tva, montant_tva, timbre, montant_ttc, devise, payeur_type, payeur_personne,
            destinataire_nom, nature, couvre_du, couvre_au, ancre, part_mensuelle_ht, inclut_la_base,
            client_nom)
         select $1, $2, '2027-03-01', $3::date, $3::date, 'solo', 1, 0, $4::numeric / 1000, f.taux,
                round($4::numeric / 1000 * f.taux, 3), f.timbre,
                $4::numeric / 1000 + round($4::numeric / 1000 * f.taux, 3) + f.timbre, f.devise,
                'titulaire', $5, 'Samia Ben Salah', 'montee', $3::date, '2027-04-10', $3::date,
                $6::numeric / 1000, true, 'Atelier d''essai'
           from facturation.fiscalite_en_vigueur($3::date) f returning id`,
        [
          d.licence,
          `T-${Math.random().toString(36).slice(2, 10)}`,
          le,
          mm(solo.ht),
          d.titulaire,
          mm(solo.prix_cycle_ht),
        ],
      );
      await db.query(
        `insert into facturation.periodes_payees
           (licence_id, cause, du, au_exclu, ancre, offre_code, prix_cycle_ht, remplace_id,
            deduction_ht, jours_restants, jours_du_cycle, devise, facture_id)
         values ($1, 'existant', $2::date, '2027-04-10', $2::date, 'solo', $3::numeric / 1000, $4,
                 $5::numeric / 1000, 22, 31, 'TND', $6)`,
        [d.licence, le, mm(solo.prix_cycle_ht), pe[0]!.id, mm(solo.deduction!.vnu), f2.rows[0]!.id],
      );
      const team = await devisMontee(db, d, "team", le);
      const teamPrix = await prixDe(db, "team", le);
      // Basic → Solo → Team le même jour : HT(Solo) + HT(Team) = prix(Team) − déduction(Basic).
      assert.equal(mm(solo.ht) + mm(team.ht), teamPrix - mm(solo.deduction!.vnu));
    });
  });

  it("le devis ne laisse aucune trace : rien n'est écrit", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2027-03-01");
      const basic = await prixDe(db, "basic", "2027-03-01");
      await unePeriode(db, d, "2027-03-01", "2027-04-01", basic, "basic");
      const compte = async () =>
        (
          await db.query<{ n: string }>(
            `select ((select count(*) from facturation.factures)
                   + (select count(*) from facturation.periodes_payees)
                   + (select count(*) from facturation.facture_lignes)
                   + (select count(*) from facturation.montees_demandees)
                   + (select count(*) from facturation.paiements_en_ligne))::text as n`,
          )
        ).rows[0]!.n;
      const avant = await compte();
      await devisMontee(db, d, "team", "2027-03-10");
      assert.equal(await compte(), avant);
    });
  });

  it("une offre sans prix en vigueur ce jour-là est un échec nommé, jamais un zéro (R9)", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2027-03-01");
      const basic = await prixDe(db, "basic", "2027-03-01");
      await unePeriode(db, d, "2027-03-01", "2027-04-01", basic, "basic");
      await assert.rejects(
        () => devisMontee(db, d, "offre-inconnue", "2027-03-10"),
        /refus\.facturation\.licence_sans_tarif/,
      );
    });
  });
});
