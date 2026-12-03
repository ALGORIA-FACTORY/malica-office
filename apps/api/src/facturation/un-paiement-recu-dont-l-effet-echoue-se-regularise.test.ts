/**
 * Un paiement reçu dont l'effet échoue se constate d'abord, se dit, et se reprend par UNE porte
 * (lot S1, audit des silences S01 et S03 ; règle R8 : aucun silence, chaque état bloqué a une sortie).
 *
 * ================================================= POURQUOI ELLE EXISTE
 *
 * Quand le prestataire dit « payé », l'argent est entré. Ce que la base en fait (ouvrir la période,
 * émettre la facture du relevé ou de la recharge) peut échouer : une série de factures absente, un
 * nom de titulaire vide. Avant ce lot, l'échec du relevé ou de la recharge DÉFAISAIT le constat : le
 * client était débité et la base n'en savait rien. L'échec de la période, lui, était attrapé mais
 * n'avait aucune porte de reprise.
 *
 * Éprouvé par exécution : le « payé » est inscrit quoi qu'il arrive ; l'effet qui échoue écrit une
 * ligne à régulariser (clé nommée, audit, tour) ; la porte de la tour (`paiement_reprendre`) produit
 * l'effet une fois la cause réparée, UNE facture, UN encaissement, et refuse de recommencer ; elle
 * exige un motif et un opérateur ; `paiement_rembourser` rend l'argent quand l'effet n'est plus
 * possible, sans jamais rendre deux fois.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/facturation/un-paiement-recu-dont-l-effet-echoue-se-regularise.test.ts
 */
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";

import type pg from "pg";

import { ADMIN, pool, aBlanc, jourDe, socle } from "./decor-d-avance.ts";
import {
  decor,
  enPersonne,
  ouvrirLePerimetrePme,
  passerEtPayer,
  payerEnLigne,
  releveDuCabinet,
  uneComptabilite,
} from "./decor-de-facture.ts";
import { demander } from "./les-gestes-d-une-demande.ts";

interface Ligne {
  effet: string;
  cle: string;
}
interface DeLaTour {
  famille: string;
  objet_id: string;
  porte: string;
  cle_du_refus: string;
}

const lignes = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<Ligne>(
      "select effet, cle from facturation.paiements_a_regulariser where paiement_id = $1 order by constate_le, id",
      [paiement],
    )
  ).rows;

const evenements = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      "select etat from facturation.paiement_evenements where paiement_id = $1 order by etat",
      [paiement],
    )
  ).rows.map((r) => r.etat);

/** Ce que la tour a à traiter pour CE paiement : la base de l'épreuve peut porter celui d'autres épreuves. */
const laTour = (db: pg.PoolClient, operateur: string, paiement: string) =>
  enPersonne(
    db,
    operateur,
    async () =>
      (
        await db.query<DeLaTour>("select * from plateforme.a_traiter() where objet_id = $1", [
          paiement,
        ])
      ).rows,
  );

/** La série des factures disparaît ; rend de quoi la rétablir à l'identique. */
async function sansSerie(db: pg.PoolClient): Promise<() => Promise<void>> {
  const avant = (await db.query("select * from plateforme.reglages_factures order by rang")).rows;
  assert.ok(avant.length > 0, "une série existe au départ");
  await db.query(
    "alter table plateforme.reglages_factures disable trigger reglages_factures_ne_se_reecrivent_pas",
  );
  await db.query("delete from plateforme.reglages_factures");
  await db.query(
    "alter table plateforme.reglages_factures enable trigger reglages_factures_ne_se_reecrivent_pas",
  );
  return async () => {
    for (const r of avant) {
      const { rang: _rang, ...colonnes } = r as Record<string, unknown>;
      const noms = Object.keys(colonnes);
      await db.query(
        `insert into plateforme.reglages_factures (${noms.join(", ")})
         values (${noms.map((_, i) => `$${i + 1}`).join(", ")})`,
        noms.map((n) => colonnes[n]),
      );
    }
  };
}

/** Un relevé de cabinet établi pour novembre 2026, sa comptabilité et son opérateur. */
async function unReleve(db: pg.PoolClient) {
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
  const r = await releveDuCabinet(db, c.cabinet, "2026-11-01", d.operateur);
  return { d, c, releve: r };
}

const reprendre = (db: pg.PoolClient, qui: string, paiement: string, motif: string) =>
  enPersonne(db, qui, async () => {
    const { rows } = await db.query<{ r: Record<string, unknown> }>(
      "select plateforme.paiement_reprendre($1, $2) as r",
      [paiement, motif],
    );
    return rows[0]!.r;
  });

describe("un paiement reçu dont l'effet échoue", { skip: !ADMIN }, () => {
  after(async () => {
    await pool?.end();
  });

  it("relevé : le « payé » se constate malgré la série absente, se dit, puis se reprend en UNE facture", async () => {
    await aBlanc(async (db) => {
      const { d, c, releve } = await unReleve(db);
      const retablir = await sansSerie(db);

      // Le client paie : l'argent est entré, la base ne peut pas encore émettre la facture.
      await payerEnLigne(db, c.expert, releve.paiement_id, "CAB-REPRISE");

      assert.deepEqual(
        await evenements(db, releve.paiement_id),
        ["lien_cree", "paye"],
        "le « payé » est constaté : l'effet qui échoue ne défait jamais l'argent reçu",
      );
      assert.deepEqual(await lignes(db, releve.paiement_id), [
        { effet: "releve", cle: "refus.facturation.serie_absente" },
      ]);
      const audit = await db.query(
        "select 1 from audit.event_log where object_id = $1 and action = 'paiement.a_regulariser'",
        [releve.paiement_id],
      );
      assert.equal(audit.rowCount, 1, "l'échec est écrit à l'audit");
      const tour = await laTour(db, d.operateur, releve.paiement_id);
      assert.equal(tour.length, 1, "la tour le voit");
      assert.equal(tour[0]!.famille, "paiement_a_regulariser");
      assert.equal(tour[0]!.objet_id, releve.paiement_id);
      assert.equal(tour[0]!.porte, "plateforme.paiement_reprendre");
      assert.equal(
        (await db.query("select 1 from facturation.releve_factures")).rowCount,
        0,
        "aucune facture n'est née, aucune n'est inventée",
      );

      // La porte exige un opérateur, un motif, et une cause réparée.
      await assert.rejects(
        () => reprendre(db, c.expert, releve.paiement_id, "je veux"),
        /refus\.reserve\.plateforme/,
      );
      await assert.rejects(
        () => reprendre(db, d.operateur, releve.paiement_id, "   "),
        /refus\.saisie\.incomplete/,
      );
      await assert.rejects(
        () => reprendre(db, d.operateur, releve.paiement_id, "série encore absente"),
        /refus\.facturation\.serie_absente/,
        "tant que la cause demeure, la reprise échoue nommément et ne change rien",
      );
      assert.equal(
        (await laTour(db, d.operateur, releve.paiement_id)).length,
        1,
        "l'état reste à traiter",
      );

      await retablir();
      const r = await reprendre(db, d.operateur, releve.paiement_id, "Série rétablie par la tour");
      assert.equal(r["effet"], "releve");
      const factures = await db.query<{ n: number; ttc: string }>(
        `select count(*)::int as n, coalesce(sum(f.montant_ttc), 0)::text as ttc
           from facturation.factures f where f.payeur_tenant_id = $1`,
        [c.cabinet],
      );
      assert.equal(factures.rows[0]!.n, 1, "UNE facture");
      const enc = await db.query<{ n: number; total: string }>(
        `select count(*)::int as n, coalesce(sum(en.montant), 0)::text as total
           from facturation.paiement_imputations i
           join facturation.encaissements en on en.id = i.encaissement_id
          where i.paiement_id = $1`,
        [releve.paiement_id],
      );
      assert.equal(enc.rows[0]!.n, 1, "UN encaissement imputé au paiement");
      assert.equal(
        Number(enc.rows[0]!.total),
        Number(factures.rows[0]!.ttc),
        "l'argent reçu égale la facture, au millime",
      );
      assert.equal(
        (await laTour(db, d.operateur, releve.paiement_id)).length,
        0,
        "plus rien à traiter",
      );

      await assert.rejects(
        () => reprendre(db, d.operateur, releve.paiement_id, "une seconde fois"),
        /refus\.reprise\.rien_a_reprendre/,
        "rejouée, la porte ne refait rien",
      );
      assert.equal(
        (
          await db.query("select 1 from facturation.factures where payeur_tenant_id = $1", [
            c.cabinet,
          ])
        ).rowCount,
        1,
        "toujours UNE facture",
      );
    });
  });

  it("période : l'échec d'une montée payée se reprend depuis le devis figé, UNE facture", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const ancre = await jourDe(db, -10);
      const d = await decor(db, "basic", ancre);
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, ancre);
      const demande = await demander(db, d, "solo");

      // Le titulaire perd son nom de profil entre la demande et le paiement.
      await db.query("update identity.profiles set display_name = '' where user_id = $1", [
        d.titulaire,
      ]);
      await payerEnLigne(db, d.titulaire, demande.paiement_id);
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");

      assert.deepEqual(await evenements(db, demande.paiement_id), ["lien_cree", "paye"]);
      const l = await lignes(db, demande.paiement_id);
      assert.equal(l.length, 1);
      assert.equal(l[0]!.effet, "periode");
      assert.equal(l[0]!.cle, "refus.facturation.destinataire_sans_nom");
      const avant = await db.query(
        "select 1 from facturation.periodes_payees where paiement_id = $1",
        [demande.paiement_id],
      );
      assert.equal(avant.rowCount, 0, "la période ne s'est pas ouverte");

      await db.query(
        "update identity.profiles set display_name = 'Samia Ben Salah' where user_id = $1",
        [d.titulaire],
      );
      const r = await reprendre(db, s.operateur, demande.paiement_id, "Nom du titulaire rétabli");
      assert.equal(r["effet"], "periode");
      const apres = await db.query(
        "select facture_id from facturation.periodes_payees where paiement_id = $1",
        [demande.paiement_id],
      );
      assert.equal(apres.rowCount, 1, "la période s'ouvre, une seule fois");
      const offre = await db.query<{ offre_code: string }>(
        "select offre_code from facturation.forfait_courant_v where licence_id = $1",
        [d.licence],
      );
      assert.equal(offre.rows[0]!.offre_code, "solo", "l'offre payée est ouverte");
      const imputé = await db.query<{ total: string }>(
        `select coalesce(sum(en.montant), 0)::text as total
           from facturation.paiement_imputations i
           join facturation.encaissements en on en.id = i.encaissement_id
          where i.paiement_id = $1`,
        [demande.paiement_id],
      );
      assert.equal(Number(imputé.rows[0]!.total), Number(demande.ttc), "tout l'argent est imputé");
      assert.equal((await laTour(db, s.operateur, demande.paiement_id)).length, 0);
      await assert.rejects(
        () => reprendre(db, s.operateur, demande.paiement_id, "encore"),
        /refus\.reprise\.rien_a_reprendre/,
      );
    });
  });

  it("une période dont le devis est périmé ne se rouvre pas : l'argent se rend, une seule fois", async () => {
    await aBlanc(async (db) => {
      const s = await socle(db);
      const ancre = await jourDe(db, -10);
      const d = await decor(db, "basic", ancre);
      await ouvrirLePerimetrePme(db, d);
      await passerEtPayer(db, ancre);
      const demande = await demander(db, d, "solo");
      await db.query("update identity.profiles set display_name = '' where user_id = $1", [
        d.titulaire,
      ]);
      await payerEnLigne(db, d.titulaire, demande.paiement_id);
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");
      await db.query(
        "update identity.profiles set display_name = 'Samia Ben Salah' where user_id = $1",
        [d.titulaire],
      );
      // La licence change d'état : une autre offre se demande et se paie, elle remplace la période
      // que le devis du premier paiement comptait remplacer. Ce devis-là est périmé.
      const autre = await demander(db, d, "team");
      await payerEnLigne(db, d.titulaire, autre.paiement_id, "REF-AUTRE");
      await db.query("set constraints all immediate");
      await db.query("set constraints all deferred");

      await assert.rejects(
        () => reprendre(db, s.operateur, demande.paiement_id, "tentative"),
        /refus\.periode\.devis_obsolete/,
        "un devis périmé ne rouvre rien : refus nommé",
      );
      const rembourser = (reference: string) =>
        enPersonne(db, s.operateur, async () => {
          const { rows } = await db.query<{ r: Record<string, unknown> }>(
            "select plateforme.paiement_rembourser($1, $2, $3) as r",
            [demande.paiement_id, reference, "Devis périmé : argent rendu au client"],
          );
          return rows[0]!.r;
        });
      const rendu = await rembourser("VIR-RETOUR-1");
      assert.equal(Number(rendu["montant"]), Number(demande.ttc), "l'argent rendu est celui reçu");
      assert.equal(
        (await laTour(db, s.operateur, demande.paiement_id)).length,
        0,
        "la ligne est close",
      );
      await assert.rejects(
        () => rembourser("VIR-RETOUR-2"),
        /refus\.reprise\.rien_a_reprendre/,
        "jamais deux fois",
      );
      const rembourse = await db.query<{ total: string }>(
        "select coalesce(sum(montant), 0)::text as total from facturation.remboursements where paiement_id = $1",
        [demande.paiement_id],
      );
      assert.equal(Number(rembourse.rows[0]!.total), Number(demande.ttc));
    });
  });
});
