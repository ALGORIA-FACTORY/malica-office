/**
 * L'abonnement annuel (décidé le 19 octobre 2026, réglable par la tour ; règle simple du 28 novembre
 * 2026, D5).
 *
 * Douze mois à partir du jour où l'année se paie ; (12 − offerts) × le prix de l'offre, moins la valeur
 * non utilisée de la période en cours, payé en ligne ; passer à l'annuel en cours de période est une
 * MONTÉE : la période repart ce jour-là, une seule facture, un seul timbre ; un jour couvert par l'année
 * ne produit aucune facture ; l'offre ne descend pas pendant l'année (elle monte :
 * `la-montee-pendant-l-annee.test.ts`). Les prix et les mois offerts se lisent dans la base, jamais ici.
 * Tout se passe dans une transaction annulée.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, describe, it } from "node:test";

import pg from "pg";
import { matriculeDEssai, ADRESSE_D_ESSAI } from "../matricule-d-essai.ts";
import { personnesDEssai } from "../personne-d-essai.ts";
import { auJourDeLaPlateforme } from "./decor-d-avance.ts";
import { due, passerLe, plus } from "./decor-des-avantages.ts";
import { laTour } from "./decor-des-silences.ts";
import {
  decor,
  ouvrirLePerimetrePme,
  passerEtPayer,
  payerEnLigne,
  souscrireLAnnee,
} from "./decor-de-facture.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const pool = ADMIN ? new pg.Pool({ connectionString: ADMIN, max: 1 }) : null;

describe("l'abonnement annuel", { skip: !ADMIN }, () => {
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

  async function societeSolo(db: pg.PoolClient) {
    const principal = randomUUID();
    const o = await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
       values ('pme', 'Annuel d''essai', 'TN', 'TND', $1, $2) returning id`,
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
    const l = await db.query<{ id: string }>(
      `insert into facturation.licences (titulaire, offre_code, offre_depuis)
       values ($1, 'solo', current_date) returning id`,
      [principal],
    );
    await db.query(
      "insert into facturation.licence_organisations (licence_id, tenant_id) values ($1, $2)",
      [l.rows[0]!.id, tenant],
    );
    return { principal, tenant, licence: l.rows[0]!.id };
  }

  async function emetteur(db: pg.PoolClient) {
    const operateur = randomUUID();
    await personnesDEssai(db, operateur);
    await db.query("insert into app.platform_operators (user_id) values ($1)", [operateur]);
    const em = await db.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency, legal_id, adresse)
       values ('pme', 'Emetteur d''essai', 'TN', 'TND', $1, $2) returning id`,
      [matriculeDEssai(), ADRESSE_D_ESSAI],
    );
    await db.query(
      `insert into facturation.emetteurs (organisation_id, valide_des, designe_par)
       values ($1, date '2026-01-01', $2)`,
      [em.rows[0]!.id, operateur],
    );
    return operateur;
  }

  /** La tour ouvre le périmètre « PME » : sans lui, aucun paiement de période n'est possible. */
  const ouvrir = (db: pg.PoolClient, operateur: string) =>
    sous(db, operateur, () =>
      db.query("select plateforme.facturation_auto_regler('pme', true, 1, 'Essai : année')"),
    );

  it("l'année se propose, se souscrit comme une montée payée, et la descente attend sa fin", async () => {
    await aBlanc(async (db) => {
      const s = await societeSolo(db);
      const operateur = await emetteur(db);
      await ouvrir(db, operateur);
      const prix = Number(
        (
          await db.query<{ p: string }>(
            "select prix_mensuel_ht as p from ref.offre_a('solo', current_date)",
          )
        ).rows[0]!.p,
      );
      const offerts = Number(
        (
          await db.query<{ r: { annuel_mois_offerts: number } }>(
            "select public.abonnement_reglage() as r",
          )
        ).rows[0]!.r.annuel_mois_offerts,
      );
      const { rows: j } = await db.query<{ jour: string }>(
        "select (now() at time zone plateforme.fuseau_de_la_plateforme())::date::text as jour",
      );
      const jour = j[0]!.jour;

      const avant = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{
          r: {
            ferme: string | null;
            proposition: { du: string; montant_ht: string; ttc: string | null };
          };
        }>("select public.mon_annuel($1) as r", [s.tenant]);
        return rows[0]!.r;
      });
      assert.equal(avant.ferme, null);
      assert.equal(avant.proposition.du, jour, "D5 : l'année repart le jour où elle se paie");
      // Aucune période n'est payée : rien à déduire, l'année entière au prix du jour.
      assert.equal(Number(avant.proposition.montant_ht), prix * (12 - offerts));
      assert.ok(avant.proposition.ttc !== null, "le TTC vient de la fiscalité de la facture");

      const r = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{ r: { paiement: string; du: string } }>(
          "select public.annuel_souscrire($1) as r",
          [s.tenant],
        );
        return rows[0]!.r;
      });
      assert.equal(r.du, avant.proposition.du, "l'année commence où elle était proposée");
      // R1 : rien n'est facturé avant le paiement ; la demande attend son argent.
      const { rows: avantPaiement } = await db.query(
        "select 1 from facturation.factures where licence_id = $1",
        [s.licence],
      );
      assert.equal(avantPaiement.length, 0, "aucune facture avant le paiement");

      await payerEnLigne(db, s.principal, r.paiement);
      await db.query("set constraints all immediate");
      const enCours = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{ r: { en_cours: { ttc: string } } }>(
          "select public.mon_annuel($1) as r",
          [s.tenant],
        );
        return rows[0]!.r.en_cours;
      });
      assert.equal(Number(enCours.ttc), Number(avant.proposition.ttc), "la même vérité, engagée");

      await assert.rejects(
        sous(db, s.principal, () => db.query("select public.annuel_souscrire($1)", [s.tenant])),
        /refus\.annuel\.ferme\?motif=deja_engage$/,
      );
      // La descente n'est plus refusée : elle est programmée à la fin de l'année payée (règle 3), l'offre
      // de l'année ne bouge pas et rien ne se facture.
      const descente = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{ r: { change: boolean; descente?: { le: string } } }>(
          "select public.forfait_demander('basic', $1) as r",
          [s.tenant],
        );
        return rows[0]!.r;
      });
      assert.equal(descente.change, false);
      const { rows: fin } = await db.query<{ fin: string }>(
        "select max(au_exclu)::text as fin from facturation.periodes_payees where licence_id = $1",
        [s.licence],
      );
      assert.equal(descente.descente?.le, fin[0]!.fin, "elle prend effet à la fin de l'année");
      const basic = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{ e: string | null }>(
          "select empechement as e from public.mes_offres($1) where code = 'basic'",
          [s.tenant],
        );
        return rows[0]!.e;
      });
      assert.equal(basic, null, "l'écran propose la descente : elle attend la fin de l'année");

      // Une facture, une ligne : l'année, au TTC annoncé ; rien de plus à régler.
      const { rows: f } = await db.query<{ id: string; ttc: string; nature: string }>(
        "select id, montant_ttc::text as ttc, nature from facturation.factures where licence_id = $1",
        [s.licence],
      );
      assert.equal(f.length, 1, "une seule facture, un seul timbre");
      const { rows: l1 } = await db.query<{ libelle: string; montant_ht: string }>(
        "select libelle, montant_ht from facturation.facture_lignes where facture_id = $1 order by ordinal",
        [f[0]!.id],
      );
      assert.equal(l1.length, 1);
      assert.match(l1[0]!.libelle, /^Abonnement annuel solo/i);
      assert.equal(Number(l1[0]!.montant_ht), prix * (12 - offerts));
      assert.equal(Number(f[0]!.ttc), Number(avant.proposition.ttc));

      // Un jour couvert par l'année, sans rien d'autre : rien n'est dû, aucune facture.
      const { rows: due } = await db.query<{ d: unknown }>(
        "select facturation.periode_due($1, ($2::date + 45)) as d",
        [s.licence, jour],
      );
      assert.equal(due[0]!.d, null, "l'année couvre ce jour-là");
    });
  });

  /** Le premier mois payé, puis l'année par-dessus, le même jour : le mois payé se déduit. */
  async function uneAnneePayee(db: pg.PoolClient) {
    const d = await decor(db, "solo");
    await ouvrirLePerimetrePme(db, d);
    await passerEtPayer(db, d.jour);
    const paiement = await souscrireLAnnee(db, d);
    const { rows: f } = await db.query<{ id: string }>(
      `select facture_id as id from facturation.periodes_payees
        where licence_id = $1 and annuelle order by cree_le desc limit 1`,
      [d.licence],
    );
    return { d, paiement, facture: f[0]!.id };
  }

  const lAnneeEnCours = (db: pg.PoolClient, d: { titulaire: string; tenant: string }) =>
    sous(db, d.titulaire, async () => {
      const { rows } = await db.query<{
        r: { en_cours: { ttc: string; du: string; au: string } | null } | null;
      }>("select public.mon_annuel($1) as r", [d.tenant]);
      return rows[0]!.r?.en_cours ?? null;
    });

  it("souscrite en cours de mois payé, l'année en cours dit le TTC payé, déduction faite", async () => {
    await aBlanc(async (db) => {
      const { d, paiement } = await uneAnneePayee(db);
      const { rows } = await db.query<{ paye: string; deduit: string }>(
        `select p.montant_ttc::text as paye,
                (select pp.deduction_ht::text from facturation.periodes_payees pp
                  where pp.licence_id = p.licence_id and pp.annuelle) as deduit
           from facturation.paiements_en_ligne p where p.id = $1`,
        [paiement],
      );
      assert.ok(Number(rows[0]!.deduit) > 0, "le mois déjà payé s'est déduit");
      const enCours = await lAnneeEnCours(db, d);
      assert.ok(enCours, "l'année court");
      assert.equal(Number(enCours.ttc), Number(rows[0]!.paye), "ce que le client a payé");
    });
  });

  it("un avoir de toute la facture annuelle arrête l'année, ou se signale à la tour", async () => {
    await aBlanc(async (db) => {
      const { d, facture } = await uneAnneePayee(db);
      const lignes = async () =>
        (await laTour(db, d.operateur)).map((l) => `${l.famille}:${l.objet_id}`);
      const avant = new Set(await lignes());
      await sous(db, d.operateur, () =>
        db.query(
          "select plateforme.avoir_emettre($1, 'Année facturée par erreur au client', null, true, 'arret', plateforme.jour_de_la_plateforme())",
          [facture],
        ),
      );
      const { rows } = await db.query<{ etat: string }>(
        "select etat from facturation.encours_v where facture_id = $1",
        [facture],
      );
      assert.equal(rows[0]!.etat, "annulee", "la facture annuelle est créditée en entier");
      const signalees = (await lignes()).filter((l) => !avant.has(l));
      const enCours = await lAnneeEnCours(db, d);
      assert.ok(
        enCours === null || signalees.length > 0,
        `l'année court toujours jusqu'au ${enCours?.au}, et rien n'attend la tour`,
      );
    });
  });

  it("avant la fin de l'année payée, son titulaire est prévenu", async () => {
    await aBlanc(async (db) => {
      const { d } = await uneAnneePayee(db);
      const { rows } = await db.query<{ terme: string }>(
        `select max(au_exclu)::text as terme from facturation.periodes_payees
          where licence_id = $1 and annuelle`,
        [d.licence],
      );
      const terme = rows[0]!.terme;
      const avis = async () =>
        (
          await db.query<{ code: string }>(
            "select code from notif.envois where destinataire = $1 order by cree_le, id",
            [d.titulaire],
          )
        ).rows.map((r) => r.code);
      const dejaLus = (await avis()).length;
      // Les deux passages de l'API qui préviennent, chaque jour du dernier trimestre.
      for (let j = 90; j > 0; j--) {
        const jour = await plus(db, terme, `-${j} days`);
        await passerLe(db, jour);
        await auJourDeLaPlateforme(db, jour, () =>
          db.query("select notif.prevenir_les_abonnements()"),
        );
      }
      assert.equal(await due(db, d.licence), null, "rien n'est dû avant le terme");
      const avantLeTerme = (await avis()).slice(dejaLus);
      await passerLe(db, terme);
      assert.equal((await due(db, d.licence))?.du, terme, "au terme, le mois se demande");
      assert.notDeepEqual(avantLeTerme, [], "aucun avis dans les 90 jours avant le terme");
    });
  });

  it("la tour ferme l'année : elle ne se propose plus", async () => {
    await aBlanc(async (db) => {
      const s = await societeSolo(db);
      await db.query(
        `insert into plateforme.reglages_abonnement (report_mois, annuel_ouvert, annuel_mois_offerts, motif, decide_le)
         values (1, false, 2, 'essai : année fermée', now() + interval '1 second')`,
      );
      const etat = await sous(db, s.principal, async () => {
        const { rows } = await db.query<{ r: Record<string, unknown> }>(
          "select public.mon_annuel($1) as r",
          [s.tenant],
        );
        return rows[0]!.r;
      });
      assert.equal(etat["ferme"], "annuel_ferme");
      await assert.rejects(
        sous(db, s.principal, () => db.query("select public.annuel_souscrire($1)", [s.tenant])),
        /refus\.annuel\.ferme\?motif=annuel_ferme$/,
      );
    });
  });

  it("qui n'est pas propriétaire principal ne voit pas l'année, et ne la souscrit pas", async () => {
    await aBlanc(async (db) => {
      const s = await societeSolo(db);
      // Le Solo ne porte aucune place : l'autre personne n'est que de passage.
      const autre = randomUUID();
      await assert.rejects(
        sous(db, autre, () => db.query("select public.annuel_souscrire($1)", [s.tenant])),
        /refus\.reserve\.proprietaire_principal$/,
      );
      const etat = await sous(db, autre, async () => {
        const { rows } = await db.query<{ r: unknown }>("select public.mon_annuel($1) as r", [
          s.tenant,
        ]);
        return rows[0]!.r;
      });
      assert.equal(etat, null);
    });
  });
});
