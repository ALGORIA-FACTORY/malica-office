/**
 * Une montée se chiffre avant le geste (recette du 13 novembre 2026, B3) — sous la règle simple du
 * 28 novembre 2026 (R2, R5, R9).
 *
 * « Confirmer : passer à Team » doit dire ce qu'il fait régler aujourd'hui : UN cycle de l'offre neuve
 * (au prix de la grille du jour, R9), MOINS la valeur non utilisée de la période payée,
 * floor((2·P·r + n) / (2·n)) sur son prix BRUT P (R2) ; la TVA et le timbre du jour où la période neuve
 * commence (R5). Le devis (`public.montee_devis`) lit la même fonction que la facture que le paiement
 * fera naître ; l'épreuve le prouve CHAQUE JOUR de quatre mois de 28, 29, 30 et 31 jours, contre une
 * arithmétique indépendante — des millimes entiers en BigInt, ni la formule SQL ni son arrondi recopiés
 * — et contre le montant que la demande inscrit ensuite, puis contre la facture réellement émise.
 *
 * Les prix et la TVA se lisent dans la base ; rien n'est écrit ici que le décor.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/une-montee-se-chiffre-avant-le-geste.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";

import { personnesDEssai } from "../personne-d-essai.ts";

import { auJourDeLaPlateforme } from "./decor-d-avance.ts";
import {
  decor,
  enPersonne,
  ouvrirLePerimetrePme,
  passerEtPayer,
  payerEnLigne,
  prix,
  type Decor,
} from "./decor-de-facture.ts";

/** Le jour de la montée de l'épreuve des 31 ancres : une date littérale future (voir l'épreuve). */
const JOUR_DE_LA_MONTEE = "2035-03-31";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Devis {
  offre: string;
  jours_restants: number | null;
  jours_du_mois: number | null;
  prix_cycle_ht: number | null;
  deduction_ht: number | null;
  a_regler_ht: number | null;
  a_regler_tva: number | null;
  timbre: number | null;
  a_regler_ttc: number | null;
  rien_a_regler?: boolean;
  devise: string | null;
  prix_plein_ttc: number | null;
}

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

const devisDu = (db: pg.PoolClient, d: Decor, offre: string, le: string) =>
  enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: Devis | null }>(
      "select public.montee_devis($1, $2, $3::date) as r",
      [offre, d.tenant, le],
    );
    return rows[0]!.r;
  });

/**
 * Un abonné qui a payé sa première période, née le `depuis` : le périmètre « PME » ouvert, le robot
 * passé ce jour-là, l'argent entré (R1). Rend le décor.
 */
async function unAbonne(db: pg.PoolClient, offre: string, depuis: string): Promise<Decor> {
  const d = await decor(db, offre, depuis);
  await ouvrirLePerimetrePme(db, d);
  await passerEtPayer(db, depuis);
  return d;
}

/** Ce que la demande inscrit, jour `le` : la montée vers `offre`, par la porte de la base (le devis gelé). */
async function demandeLe(db: pg.PoolClient, d: Decor, offre: string, le: string) {
  await db.query("reset role");
  const { rows } = await db.query<{
    p: { paiement_id: string; montant_ht: string; montant_tva: string; montant_ttc: string };
  }>(
    `select (facturation.montee_demandee_ouvrir(
              $1, $2,
              facturation.devis_de_periode($1, 'montee', $3::date, jsonb_build_object('offre', $4::text)),
              'Essai', $5, null, 0) -> 'paiement') as p`,
    [d.licence, d.tenant, le, offre, d.titulaire],
  );
  return rows[0]!.p;
}

const prixMillimes = async (db: pg.PoolClient, offre: string, le: string) => {
  const { rows } = await db.query<{ p: string }>(
    "select ((ref.offre_a($1, $2::date)).prix_mensuel_ht * 1000)::bigint::text as p",
    [offre, le],
  );
  return Number(rows[0]!.p);
};

const tauxMillieme = async (db: pg.PoolClient, le: string) => {
  const { rows } = await db.query<{ t: string }>(
    "select (taux * 1000)::int::text as t from facturation.fiscalite_en_vigueur($1::date)",
    [le],
  );
  return Number(rows[0]!.t);
};

/** Un montant lu en nombre (JSON) ou en texte (numeric), en millimes entiers. */
const mm = (v: number | string | null) => Math.round(Number(v) * 1000);

/**
 * Le même calcul, en entiers (BigInt), sans la formule SQL : un cycle de l'offre neuve moins la valeur
 * non utilisée floor((2·P·r + n) / (2·n)) du prix BRUT de la période payée ; la TVA du taux ; le timbre.
 */
function attendu(
  neufMillimes: number,
  ancienMillimes: number,
  restants: number,
  jours: number,
  tauxMillieme: number,
  timbreMillimes: number,
) {
  const vnu = Number(
    (2n * BigInt(ancienMillimes) * BigInt(restants) + BigInt(jours)) / (2n * BigInt(jours)),
  );
  const ht = neufMillimes - vnu;
  const tva = Math.round((ht * tauxMillieme) / 1000);
  return { vnu, ht, tva, ttc: ht + tva + timbreMillimes };
}

const timbreMillimes = async (db: pg.PoolClient, le: string) => {
  const { rows } = await db.query<{ t: string }>(
    "select (timbre * 1000)::int::text as t from facturation.fiscalite_en_vigueur($1::date)",
    [le],
  );
  return Number(rows[0]!.t);
};

const MOIS = [
  { debut: "2027-02-01", jours: 28 },
  { debut: "2028-02-01", jours: 29 },
  { debut: "2026-11-01", jours: 30 },
  { debut: "2026-12-01", jours: 31 },
];

const jourDuMois = (debut: string, n: number) =>
  `${debut.slice(0, 8)}${String(n).padStart(2, "0")}`;

describe("une montée se chiffre avant le geste", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("le cas de la recette : Basic → Team le 13 novembre, un cycle d'Équipe moins 18/30 de Basic", async () => {
    await aBlanc(async (db) => {
      const d = await unAbonne(db, "basic", "2026-11-01");
      const devis = await devisDu(db, d, "team", "2026-11-13");
      assert.ok(devis);
      assert.equal(devis.jours_restants, 18);
      assert.equal(devis.jours_du_mois, 30);
      const a = attendu(
        await prixMillimes(db, "team", "2026-11-13"),
        await prixMillimes(db, "basic", "2026-11-01"),
        18,
        30,
        await tauxMillieme(db, "2026-11-13"),
        await timbreMillimes(db, "2026-11-13"),
      );
      assert.equal(mm(devis.deduction_ht), a.vnu, "la valeur non utilisée : 18/30 de Basic");
      assert.equal(mm(devis.a_regler_ht), a.ht);
      assert.equal(mm(devis.a_regler_ttc), a.ttc);
      const p = await demandeLe(db, d, "team", "2026-11-13");
      assert.equal(mm(p.montant_ttc), a.ttc, "la demande inscrit ce que le devis a dit");
    });
  });

  // Chaque jour d'un cycle de 28, 29, 30, 31 jours : le devis est celui de l'arithmétique et de la demande.
  for (const m of MOIS) {
    it(`${m.jours} jours (${m.debut.slice(0, 7)}) : chaque jour, le devis est celui de l'arithmétique et de la demande`, async () => {
      await aBlanc(async (db) => {
        const d = await unAbonne(db, "solo", m.debut);
        const ancien = await prixMillimes(db, "solo", m.debut);
        for (let jour = 1; jour <= m.jours; jour++) {
          const le = jourDuMois(m.debut, jour);
          await db.query("savepoint un_jour");
          const devis = await devisDu(db, d, "team", le);
          assert.ok(devis, `${le} : un devis`);
          const a = attendu(
            await prixMillimes(db, "team", le),
            ancien,
            m.jours - jour + 1,
            m.jours,
            await tauxMillieme(db, le),
            await timbreMillimes(db, le),
          );
          assert.equal(devis.jours_du_mois, m.jours, `${le} : jours du cycle`);
          assert.equal(devis.jours_restants, m.jours - jour + 1, `${le} : jours restants`);
          assert.equal(mm(devis.deduction_ht), a.vnu, `${le} : valeur non utilisée`);
          assert.equal(mm(devis.a_regler_ht), a.ht, `${le} : HT`);
          assert.equal(mm(devis.a_regler_tva), a.tva, `${le} : TVA`);
          assert.equal(mm(devis.timbre), a.ttc - a.ht - a.tva, `${le} : un seul timbre`);
          assert.equal(mm(devis.a_regler_ttc), a.ttc, `${le} : TTC`);

          const p = await demandeLe(db, d, "team", le);
          assert.equal(mm(p.montant_ht), a.ht, `${le} : même HT que le devis`);
          assert.equal(mm(p.montant_tva), a.tva, `${le} : même TVA que le devis`);
          assert.equal(mm(p.montant_ttc), a.ttc, `${le} : même TTC que le devis`);
          await db.query("rollback to savepoint un_jour");
        }
      });
    });
  }

  // Le devis relit la fonction qui chiffre la facture ; l'épreuve le compare à la facture que le
  // paiement fait VRAIMENT naître, par la porte du produit, pour 31 ancres (une licence née il y a k
  // jours le jour de la montée). Le jour de la montée est une date littérale future, jamais le jour où
  // l'épreuve tourne : la porte du produit est datée par `auJourDeLaPlateforme`, le robot et le devis
  // par leur jour explicite. Le 31 d'un mois de 31 jours : les 31 ancres tombent dans le mois, leur
  // échéance est le mois suivant, jamais le jour de la montée.
  it("le devis est la facture de montée que le paiement fait naître, pour chaque ancre", async () => {
    let chiffres = 0;
    for (let k = 0; k <= 30; k++) {
      await aBlanc(async (db) => {
        const { rows: n } = await db.query<{ naissance: string }>(
          "select ($1::date - $2::int)::text as naissance",
          [JOUR_DE_LA_MONTEE, k],
        );
        const d = await decor(db, "basic", n[0]!.naissance);
        await ouvrirLePerimetrePme(db, d);
        await passerEtPayer(db, n[0]!.naissance);
        const devis = await devisDu(db, d, "team", JOUR_DE_LA_MONTEE);
        assert.ok(devis, `k=${k} : un devis`);
        assert.ok(devis.a_regler_ht !== null, `k=${k} : la période payée est chiffrée`);
        const r = await auJourDeLaPlateforme(db, JOUR_DE_LA_MONTEE, () =>
          enPersonne(db, d.titulaire, async () => {
            const { rows } = await db.query<{ r: { paiement: { paiement_id: string } } }>(
              "select public.forfait_demander('team', $1) as r",
              [d.tenant],
            );
            return rows[0]!.r;
          }),
        );
        await payerEnLigne(db, d.titulaire, r.paiement.paiement_id);
        await db.query("set constraints all immediate");
        const { rows: c } = await db.query<{
          ht: string;
          tva: string;
          timbre: string;
          ttc: string;
        }>(
          `select montant_ht::text as ht, montant_tva::text as tva, timbre::text, montant_ttc::text as ttc
             from facturation.factures
            where licence_id = $1 and nature = 'montee' and avoir_de is null`,
          [d.licence],
        );
        chiffres += 1;
        assert.equal(c.length, 1, `k=${k} : la montée émet UNE facture`);
        assert.equal(mm(devis.a_regler_ht), mm(c[0]!.ht), `k=${k} : HT`);
        assert.equal(mm(devis.a_regler_tva), mm(c[0]!.tva), `k=${k} : TVA`);
        assert.equal(mm(devis.timbre), mm(c[0]!.timbre), `k=${k} : timbre`);
        assert.ok(mm(devis.timbre) > 0, `k=${k} : une facture porte le timbre`);
        assert.equal(mm(devis.a_regler_ttc), mm(c[0]!.ttc), `k=${k} : TTC`);
      });
    }
    assert.ok(chiffres >= 28, `le devis chiffre presque toutes les ancres (${chiffres}/31)`);
  });

  // Les places en plus déjà payées sont dans le prix BRUT de la période payée : la valeur non utilisée
  // est celle de ce prix-là, pas du prix de base. Team + 3 collaborateurs → Premium : devis = facture.
  it("avec des places en plus déjà payées : la valeur non utilisée est celle du prix payé, places comprises", async () => {
    await aBlanc(async (db) => {
      const { rows: n } = await db.query<{ naissance: string }>(
        "select (current_date - 9)::text as naissance",
      );
      const d = await decor(db, "team", n[0]!.naissance);
      const collaborateurs = [randomUUID(), randomUUID(), randomUUID()];
      await personnesDEssai(db, ...collaborateurs);
      for (const c of collaborateurs) {
        await db.query(
          "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'collaborateur')",
          [d.tenant, c],
        );
      }
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, n[0]!.naissance);
      const { rows: payee } = await db.query<{ cycle: string }>(
        `select p.prix_cycle_ht::text as cycle from facturation.periodes_payees p where p.licence_id = $1`,
        [d.licence],
      );
      const prixTeam = await prix(db, "team");
      assert.ok(
        Number(payee[0]!.cycle) > prixTeam,
        `des places en plus sont payées (${payee[0]!.cycle} > ${prixTeam})`,
      );
      const { rows: j } = await db.query<{ aujourdhui: string }>(
        "select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as aujourdhui",
      );
      const devis = await devisDu(db, d, "premium", j[0]!.aujourdhui);
      assert.ok(devis);
      const a = attendu(
        mm(devis.prix_cycle_ht),
        mm(payee[0]!.cycle),
        devis.jours_restants!,
        devis.jours_du_mois!,
        await tauxMillieme(db, j[0]!.aujourdhui),
        await timbreMillimes(db, j[0]!.aujourdhui),
      );
      assert.equal(
        mm(devis.deduction_ht),
        a.vnu,
        "la valeur non utilisée du prix payé, places comprises",
      );
      assert.equal(mm(devis.a_regler_ht), a.ht);
      assert.equal(mm(devis.a_regler_ttc), a.ttc);
    });
  });

  it("sans période payée, il n'y a rien à remplacer : le devis ne chiffre aucune valeur non utilisée", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2026-11-01");
      await ouvrirLePerimetrePme(db, d);
      const devis = await devisDu(db, d, "team", "2026-11-13");
      assert.ok(devis);
      // La première période se paiera, entière, à l'offre demandée (R1) : aucune valeur à déduire.
      assert.equal(devis.rien_a_regler, false);
      assert.equal(mm(devis.deduction_ht ?? 0), 0, "rien n'a été payé, rien n'est déduit");
      assert.equal(mm(devis.a_regler_ht), await prixMillimes(db, "team", "2026-11-13"));
      assert.ok(devis.prix_plein_ttc, "le prix plein reste dit");
    });
  });

  // Le pilote, 16 novembre 2026 : « Le référentiel ne porte pas encore ce qu'il faut ».
  it("sans émetteur désigné, le devis se tait : il n'échoue pas", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "basic", "2026-11-01");
      // L'état du pilote : aucun émetteur désigné. La table est append-only (R7) ; l'épreuve
      // l'efface dans sa transaction, annulée à la fin, triggers suspendus.
      await db.query("set local session_replication_role = replica");
      await db.query("delete from facturation.emetteurs");
      await db.query("set local session_replication_role = origin");
      const devis = await devisDu(db, d, "team", "2026-11-13");
      assert.ok(devis, "un devis, pas une panne");
      assert.equal(devis.a_regler_ttc ?? null, null);
      assert.equal(devis.a_regler_tva ?? null, null);
      assert.equal(devis.devise ?? null, null, "aucune TVA supposée (R4)");
    });
  });

  it("le prix plein des mois suivants est celui que la grille affiche pour l'offre", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "solo", "2026-11-01");
      const devis = await devisDu(db, d, "team", "2026-11-13");
      const { rows } = await enPersonne(db, d.titulaire, () =>
        db.query<{ ttc: string }>(
          "select prix_ttc::text as ttc from public.mes_offres($1, $2::date) where code = 'team'",
          [d.tenant, "2026-11-13"],
        ),
      );
      assert.ok(devis?.prix_plein_ttc);
      assert.equal(mm(devis.prix_plein_ttc), mm(rows[0]!.ttc));
    });
  });

  it("pas de devis pour une descente, pour l'offre en cours, ni pour qui n'est pas titulaire", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, "team", "2026-11-01");
      assert.equal(await devisDu(db, d, "solo", "2026-11-13"), null, "descente");
      assert.equal(await devisDu(db, d, "team", "2026-11-13"), null, "même offre");
      const autre = await decor(db, "solo", "2026-11-01");
      const { rows } = await enPersonne(db, d.titulaire, () =>
        db.query<{ r: Devis | null }>("select public.montee_devis('team', $1) as r", [
          autre.tenant,
        ]),
      );
      assert.equal(rows[0]!.r, null, "la société d'un autre n'est pas chiffrée");
    });
  });
});
