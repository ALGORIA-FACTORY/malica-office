/**
 * Une montée d'offre se paie en ligne (règle simple du 28 novembre 2026, R1 et R2) : un cycle de
 * l'offre neuve moins la valeur non utilisée, TVA et timbre compris, UN paiement = UNE facture née à
 * l'encaissement — une fois.
 *
 * Les prix et la TVA se lisent dans la base ; rien n'est écrit ici. Tout se
 * passe dans une transaction annulée.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";
import { ADRESSE_D_ESSAI, matriculeDEssai } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";

import { payerEnLigne, uneMonteeAPayer } from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

interface Decor {
  licence: string;
  tenant: string;
  principal: string;
  operateur: string;
}

async function decor(db: pg.PoolClient, emetteur = true): Promise<Decor> {
  const principal = randomUUID();
  const operateur = randomUUID();
  await personnesDEssai(db, operateur);
  await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
  const o = await db.query<{ id: string }>(
    `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
     values ('pme', 'Montée d''essai', 'TN', 'TND', $1, $2) returning id`,
    [matriculeDEssai(), ADRESSE_D_ESSAI],
  );
  const tenant = o.rows[0]!.id;
  await personnesDEssai(db, principal);
  await db.query(
    "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
    [tenant, principal],
  );
  await personnesDEssai(db, principal);
  await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
    principal,
    "Wissem Barouni",
  ]);
  // Le jour de la plateforme, avant que l'émetteur n'existe : celui du calendrier de sa juridiction,
  // que `plateforme.fuseau_de_la_plateforme()` rendra ensuite (`devis_de_periode` y lit son jour).
  const l = await db.query<{ id: string }>(
    `insert into facturation.licences (titulaire, offre_code, offre_depuis)
     values ($1, 'solo', (now() at time zone (select c.fuseau from ref.calendrier_juridiction c where c.jurisdiction = 'TN'))::date) returning id`,
    [principal],
  );
  await db.query(
    "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
    [l.rows[0]!.id, tenant],
  );
  if (emetteur) {
    const e = await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
       values ('pme', 'ALGORIA Factory d''essai', 'TN', 'TND', $1, $2) returning id`,
      [matriculeDEssai(), ADRESSE_D_ESSAI],
    );
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [e.rows[0]!.id, operateur],
    );
  }
  return { licence: l.rows[0]!.id, tenant, principal, operateur };
}

async function sous<T>(db: pg.PoolClient, qui: string, corps: () => Promise<T>): Promise<T> {
  await db.query("savepoint sous_role");
  await db.query("set local role authenticated");
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [qui]);
  try {
    const r = await corps();
    await db.query("reset role");
    await db.query("release savepoint sous_role");
    return r;
  } catch (erreur) {
    await db.query("rollback to savepoint sous_role");
    await db.query("reset role");
    throw erreur;
  }
}

type Paiement = {
  paiement_id: string;
  montant_ht: string;
  montant_tva: string;
  montant_ttc: string;
  etat: string;
  impute: boolean;
};

/**
 * Le lien vers le prestataire, pour un moyen admis : « payé » ne se constate
 * que chez le prestataire qui l'a créé (20261023110000).
 */
const lien = (db: pg.PoolClient, paiement: string, prestataire: string) =>
  db.query(
    "with cgv as (select public.paiement_cgv_accepter($1, (plateforme.cgv_en_vigueur()).id)) select public.paiement_inscrire($1, 'lien_cree', $2, 'REF-0', 'https://test.clictopay.com/pay/REF-0', '{}', 'visa') from cgv",
    [paiement, prestataire],
  );

// Une montée se paie avant de s'ouvrir (règle simple du 28 novembre 2026) : la tour ouvre le périmètre,
// le titulaire demande Team par la porte qui fait payer.
const monter = (db: pg.PoolClient, d: Decor) =>
  uneMonteeAPayer(
    db,
    { operateur: d.operateur, titulaire: d.principal, tenant: d.tenant, licence: d.licence },
    "team",
  );

describe("une montée se paie en ligne", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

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

  it("un cycle de l'offre neuve moins la valeur non utilisée, TVA et timbre compris", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      const p = await monter(db, d);
      assert.ok(p, "une montée prépare un paiement");

      // Le jour est celui de la plateforme, comme dans `devis_de_periode` : `current_date` (UTC en CI)
      // change de jour une heure avant Tunis et ferait apparaître un prorata vers minuit.
      // La période Solo est payée aujourd'hui : r = n, la valeur non utilisée est son prix entier ;
      // la montée vers Team coûte donc l'écart des prix, un cycle plein, sans prorata (R2).
      const attendu = await db.query<{ ht: string; timbre: string }>(
        `select ((ref.offre_a('team', (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).prix_mensuel_ht
                 - (ref.offre_a('solo', (now() at time zone plateforme.fuseau_de_la_plateforme())::date)).prix_mensuel_ht)::text as ht,
                (select f.timbre::text from facturation.fiscalite_en_vigueur((now() at time zone plateforme.fuseau_de_la_plateforme())::date) f) as timbre`,
      );
      assert.equal(Number(p.montant_ht), Number(attendu.rows[0]!.ht));
      assert.ok(Number(p.montant_tva) > 0, "la TVA vient du pack de l'émetteur");
      assert.equal(
        Number(p.montant_ttc),
        // Au millime : la somme de deux flottants n'est pas un montant
        // (le 21 octobre, 6,334 donnait 6,3340000000000005).
        Math.round(
          (Number(p.montant_ht) + Number(p.montant_tva) + Number(attendu.rows[0]!.timbre)) * 1000,
        ) / 1000,
        "R1 : un paiement = une facture = un timbre ; le paiement vaut la facture",
      );
      assert.equal(p.etat, "a_payer");

      const encore = await sous(db, d.principal, async () => {
        const { rows } = await db.query<{ p: Paiement }>(
          "select public.paiement_montee_preparer($1) as p",
          [d.tenant],
        );
        return rows[0]!.p;
      });
      assert.equal(encore.paiement_id, p.paiement_id, "préparer deux fois rend le même paiement");
    });
  });

  it("une montée remplacée par un autre changement ne se paie plus ; la suivante, si", async () => {
    // 2 novembre 2026 : « À régler » empilait Basic → Premium ET Basic → Team.
    await aBlanc(async (db) => {
      const d = await decor(db);
      const premiere = await monter(db, d);
      assert.ok(premiere);
      // R2 : la seconde demande remplace la première, jamais les deux à la fois (T08).
      const seconde = await sous(db, d.principal, async () => {
        const { rows } = await db.query<{ r: { paiement: Paiement | null } }>(
          "select public.forfait_demander('premium', $1) as r",
          [d.tenant],
        );
        return rows[0]!.r.paiement;
      });
      assert.ok(seconde, "la seconde montée prépare son acompte");
      const etats = await sous(db, d.principal, async () => {
        const { rows } = await db.query<{ paiement_id: string; etat: string }>(
          "select paiement_id, etat from facturation.paiements_en_ligne_v where licence_id = $1",
          [d.licence],
        );
        return new Map(rows.map((r) => [r.paiement_id, r.etat]));
      });
      assert.equal(etats.get(premiere.paiement_id), "remplace");
      assert.equal(etats.get(seconde.paiement_id), "a_payer");
    });
  });

  it("sans émetteur désigné, la montée est refusée, nommée : l'offre reste (R8, jamais de montée gratuite)", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db, false);
      await assert.rejects(
        uneMonteeAPayer(
          db,
          { operateur: d.operateur, titulaire: d.principal, tenant: d.tenant },
          "team",
        ),
        /refus\.forfait\.paiement_indisponible/,
      );
      const f = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [d.licence],
      );
      assert.equal(f.rows[0]!.offre_code, "solo");
    });
  });

  it("le simulateur n'est admis que déclaré, et un paiement ne se paie qu'une fois", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      const p = (await monter(db, d))!;
      const inscrire = () =>
        db.query("select public.paiement_inscrire($1, 'paye', 'simulateur', 'REF-0')", [
          p.paiement_id,
        ]);

      await assert.rejects(
        sous(db, d.principal, inscrire),
        (e: { code?: string }) => e.code === "42501",
        "le simulateur non déclaré est refusé par la base",
      );
      await sous(db, d.principal, async () => {
        await db.query("select set_config('malica.paiement_simulateur', 'oui', true)");
        await lien(db, p.paiement_id, "simulateur");
        await inscrire();
        await inscrire();
      });
      const n = await db.query(
        "select 1 from facturation.paiement_evenements where paiement_id = $1 and etat = 'paye'",
        [p.paiement_id],
      );
      assert.equal(n.rows.length, 1, "payé une fois, jamais deux");
    });
  });

  it("un autre que le principal ne prépare ni n'inscrit rien", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      const p = (await monter(db, d))!;
      // Payée, la montée ouvre Team : la société a une place de plus pour un second propriétaire.
      await payerEnLigne(db, d.principal, p.paiement_id);
      const proprietaire = randomUUID();
      await personnesDEssai(db, proprietaire);
      await db.query(
        "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
        [d.tenant, proprietaire],
      );
      await assert.rejects(
        sous(db, proprietaire, () =>
          db.query("select public.paiement_montee_preparer($1)", [d.tenant]),
        ),
        (e: { code?: string }) => e.code === "42501",
      );
      await assert.rejects(
        sous(db, proprietaire, () =>
          db.query("select public.paiement_inscrire($1, 'paye', 'clictopay', 'x')", [
            p.paiement_id,
          ]),
        ),
        (e: { code?: string }) => e.code === "42501",
      );
    });
  });

  it("un « payé » du simulateur ne fait entrer aucun argent : rien ne s'ouvre, rien ne s'impute", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      const p = (await monter(db, d))!;
      await sous(db, d.principal, async () => {
        await db.query("select set_config('malica.paiement_simulateur', 'oui', true)");
        await lien(db, p.paiement_id, "simulateur");
        await db.query("select public.paiement_inscrire($1, 'paye', 'simulateur', 'REF-0')", [
          p.paiement_id,
        ]);
      });
      // R1 : aucune facture ne naît d'un paiement qui n'a fait entrer aucun argent ; l'offre reste.
      const f = await db.query<{ nature: string }>(
        "select nature from facturation.factures where licence_id = $1 and nature = 'montee'",
        [d.licence],
      );
      assert.equal(f.rows.length, 0, "aucune facture de montée");
      const enc = await db.query(
        `select 1 from facturation.encaissements e join facturation.factures x on x.id = e.facture_id
          where x.licence_id = $1 and e.reference like '%REF-0%'`,
        [d.licence],
      );
      assert.equal(enc.rows.length, 0, "rien ne s'impute");
      const o = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [d.licence],
      );
      assert.equal(o.rows[0]!.offre_code, "solo");
    });
  });

  it("payé, il naît la facture de la montée, encaissée par carte, une fois (R1)", async () => {
    await aBlanc(async (db) => {
      const d = await decor(db);
      const p = (await monter(db, d))!;
      await payerEnLigne(db, d.principal, p.paiement_id, "REF-0");
      await db.query("set constraints all immediate");

      const f = await db.query<{ id: string }>(
        "select id from facturation.factures where licence_id = $1 and nature = 'montee' and avoir_de is null",
        [d.licence],
      );
      assert.equal(f.rows.length, 1, "UNE facture, née du paiement");
      const enc = await db.query<{ montant: string; moyen: string; reference: string }>(
        "select montant, moyen, reference from facturation.encaissements where facture_id = $1",
        [f.rows[0]!.id],
      );
      assert.equal(enc.rows.length, 1);
      assert.equal(enc.rows[0]!.moyen, "carte");
      assert.equal(Number(enc.rows[0]!.montant), Number(p.montant_ttc));
      assert.match(enc.rows[0]!.reference, /REF-0/);

      const v = await db.query<{ impute: boolean }>(
        "select impute from facturation.paiements_en_ligne_v where paiement_id = $1",
        [p.paiement_id],
      );
      assert.equal(v.rows[0]!.impute, true);
    });
  });
});
