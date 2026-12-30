/**
 * La réconciliation des paiements, de bout en bout, avec un FAUX Flouci (lot S1b, tâche de couverture a).
 *
 * Aucun appel réseau réel : `fetch` est remplacé par un faux Flouci qui ne répond que pour
 * `developers.flouci.com` (et laisse passer le serveur local de l'épreuve) ; tout autre hôte lève.
 * La base est celle de l'épreuve, en transaction annulée : un seul `aBlanc`, le même client pour le tour
 * de réconciliation et pour le webhook.
 *
 *   1. un lien payé que personne n'a constaté est une ligne de la tour ; le tour de réconciliation
 *      interroge Flouci, constate le paiement, et la ligne se ferme ;
 *   2. un Flouci muet donne un échec nommé, la ligne reste dans la tour (jamais un silence) ;
 *   3. le webhook signé constate le paiement ; mal signé, il répond 401 et le rejet est compté ;
 *   4. une réponse de Flouci pour un autre montant est une anomalie : rien n'est constaté.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, afterEach, describe, it, mock } from "node:test";

import express from "express";
import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tourDeReconciliation } from "../facturation/demarrer-la-reconciliation.ts";
import { ADMIN, pool, aBlanc } from "../facturation/decor-d-avance.ts";
import { decor, enPersonne, type Decor } from "../facturation/decor-de-facture.ts";

import { creerLeRecepteur } from "./recevoir-notification.ts";

const CLE = "cle-privee-d-essai";
const REFERENCE = "FLOUCI-REF-1";

type Reponse = { success: boolean; result: Record<string, unknown> } | "muet";

/** Le faux Flouci : jamais d'autre hôte que le sien ou le serveur local de l'épreuve. */
function fauxFlouci(quoi: () => Reponse, corps: string[] = []) {
  const vrai = globalThis.fetch;
  const appels: string[] = [];
  mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
    if (u.hostname === "127.0.0.1") return vrai(url, init);
    if (u.hostname !== "developers.flouci.com") throw new Error(`réseau interdit : ${u.hostname}`);
    appels.push(u.pathname);
    if (init?.body) corps.push(String(init.body));
    const r = quoi();
    if (r === "muet") throw new Error("Flouci ne répond pas");
    return new Response(JSON.stringify(r), { status: 200 });
  });
  return appels;
}

async function unLienOuvert(db: pg.PoolClient, d: Decor) {
  const { rows: p } = await db.query<{ code: string }>(
    `select code from ref.recharges where effective_from <= current_date and prix_ht > 0
      order by rang, effective_from desc limit 1`,
  );
  const recharge = await enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ r: { recharge_id: string } }>(
      "select public.recharge_acheter($1, $2) as r",
      [p[0]!.code, d.tenant],
    );
    return rows[0]!.r.recharge_id;
  });
  const paiement = await enPersonne(db, d.titulaire, async () => {
    const { rows } = await db.query<{ p: { paiement_id: string } }>(
      "select public.paiement_recharge_preparer($1) as p",
      [recharge],
    );
    return rows[0]!.p.paiement_id;
  });
  await enPersonne(db, d.titulaire, async () => {
    await db.query(
      "select public.paiement_cgv_accepter($1::uuid, (plateforme.cgv_en_vigueur()).id)",
      [paiement],
    );
  });
  // Flouci est le prestataire qui fait entrer l'argent, son API est celle de la table des hôtes.
  await db.query(
    `insert into plateforme.reglages_paiement (prestataire, url_api, url_retour, motif, decide_par)
     values ('flouci', 'https://developers.flouci.com', 'https://app.malica.tn/paiement/retour', 'essai', $1)`,
    [d.operateur],
  );
  // Le lien a été ouvert il y a un jour, bien au-delà de sa validité.
  await db.query(
    `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, lien, le)
     values ($1, 'lien_cree', 'flouci', $2, 'https://checkout.flouci.com/pay/x', now() - interval '1 day')`,
    [paiement, REFERENCE],
  );
  const { rows: m } = await db.query<{ unites: string }>(
    "select (montant_ttc::numeric * 1000)::bigint::text as unites from facturation.paiements_en_ligne where id = $1",
    [paiement],
  );
  return { paiement, unites: Number(m[0]!.unites) };
}

const etat = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      `select etat from facturation.paiement_evenements where paiement_id = $1
        order by le desc, id desc limit 1`,
      [paiement],
    )
  ).rows[0]!.etat;

const laTour = (db: pg.PoolClient, d: Decor) =>
  enPersonne(db, d.operateur, async () =>
    (
      await db.query<{ objet_id: string }>(
        "select objet_id from plateforme.a_traiter() where famille = 'lien_non_constate'",
      )
    ).rows.map((l) => l.objet_id),
  );

const deps = (db: pg.PoolClient) => ({
  lister: async () =>
    (
      await db.query<{ paiement_id: string; payeur: string }>(
        "select paiement_id, payeur from fabrique.paiements_a_reconcilier()",
      )
    ).rows,
  sousIdentite: <T>(payeur: string, travail: (c: never) => Promise<T>) =>
    enPersonne(db, payeur, () => travail(db as never)),
});

describe("la réconciliation, de bout en bout, avec un faux Flouci", { skip: !ADMIN }, () => {
  const cleAvant = {
    pub: process.env["FLOUCI_CLE_PUBLIQUE"],
    prive: process.env["FLOUCI_CLE_PRIVEE"],
  };
  afterEach(() => {
    mock.restoreAll();
    for (const [nom, v] of [
      ["FLOUCI_CLE_PUBLIQUE", cleAvant.pub],
      ["FLOUCI_CLE_PRIVEE", cleAvant.prive],
    ] as const) {
      if (v === undefined) delete process.env[nom];
      else process.env[nom] = v;
    }
  });
  after(async () => {
    await pool?.end();
  });

  const cles = () => {
    process.env["FLOUCI_CLE_PUBLIQUE"] = "cle-publique-d-essai";
    process.env["FLOUCI_CLE_PRIVEE"] = CLE;
  };

  it("un lien réglé pour plus longtemps que Flouci ne l'admet : sa page garde la durée la plus longue admise", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement } = await unLienOuvert(db, d);
      await db.query(
        `insert into plateforme.reglages_abonnement (report_mois, motif, lien_valide_minutes)
         select 0, 'essai', session_max_minutes * 3
           from facturation.prestataires_paiement where code = 'flouci'`,
      );
      const { rows } = await db.query<{ secondes: number; cgv: string }>(
        `select session_max_minutes * 60 as secondes, (plateforme.cgv_en_vigueur()).id as cgv
           from facturation.prestataires_paiement where code = 'flouci'`,
      );
      const corps: string[] = [];
      let n = 0;
      fauxFlouci(() => {
        n += 1;
        return n === 1
          ? { success: true, result: { status: "EXPIRED" } }
          : {
              success: true,
              result: { success: true, payment_id: "NEUF", link: "https://checkout.flouci.com/x" },
            };
      }, corps);
      await enPersonne(db, d.titulaire, () =>
        facturation.payerEnLigne(db, paiement, "visa", rows[0]!.cgv),
      );
      assert.equal(JSON.parse(corps[0]!).session_timeout_secs, rows[0]!.secondes);
    });
  });

  it("un lien payé, non constaté : la tour le liste, la réconciliation le constate, la ligne se ferme", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      assert.ok((await laTour(db, d)).includes(paiement), "avant : la tour le dit");
      const appels = fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
      }));
      const bilan = await tourDeReconciliation(deps(db) as never);
      assert.equal(bilan.echecs.length, 0);
      assert.ok(bilan.regardes >= 1);
      assert.ok(appels.some((a) => a.endsWith(`/verify_payment/${REFERENCE}`)));
      assert.equal(await etat(db, paiement), "paye");
      assert.ok(!(await laTour(db, d)).includes(paiement), "après : la ligne est fermée");
    });
  });

  it("le moyen inscrit est celui que Flouci a encaissé, pas celui choisi avant sa page", async () => {
    cles();
    for (const [type, inscrit] of [
      ["wallet", "portefeuille"],
      ["mpayment", "portefeuille"],
      ["card", "carte"],
      ["NA", "carte"],
    ] as const)
      await aBlanc(async (db) => {
        const d = await decor(db, "solo");
        const { paiement, unites } = await unLienOuvert(db, d);
        await db.query(
          `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, lien, moyen, le)
           values ($1, 'lien_cree', 'flouci', $2, 'https://checkout.flouci.com/pay/x', 'visa', now() - interval '20 hours')`,
          [paiement, REFERENCE],
        );
        fauxFlouci(() => ({
          success: true,
          result: { type, status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
        }));
        await tourDeReconciliation(deps(db) as never);
        mock.restoreAll();
        assert.equal(await etat(db, paiement), "paye");
        const { rows } = await db.query<{ m: string }>(
          "select facturation.moyen_encaissement_du_paiement($1) as m",
          [paiement],
        );
        assert.equal(rows[0]!.m, inscrit, type);
      });
  });

  it("un Flouci muet : un échec nommé, et la ligne reste dans la tour", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement } = await unLienOuvert(db, d);
      fauxFlouci(() => "muet");
      const bilan = await tourDeReconciliation(deps(db) as never);
      assert.equal(bilan.echecs.length, 1);
      assert.equal(bilan.echecs[0]!.paiement, paiement);
      assert.match(bilan.echecs[0]!.cause, /prestataire_indisponible/);
      assert.equal(await etat(db, paiement), "lien_cree", "rien n'est inventé");
      assert.ok((await laTour(db, d)).includes(paiement), "toujours dit par la tour");
    });
  });

  it("une réponse pour un autre montant est une anomalie : rien n'est constaté", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites + 1, developer_tracking_id: paiement },
      }));
      await tourDeReconciliation(deps(db) as never);
      assert.notEqual(await etat(db, paiement), "paye");
    });
  });

  it("le webhook signé constate le paiement ; mal signé, il répond 401 et le rejet est compté", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
      }));
      const rejets: string[] = [];
      const app = express();
      app.post(
        "/notification",
        express.raw({ type: "*/*" }),
        creerLeRecepteur({
          noter: async (r) => void rejets.push(r),
          payeurARelire: async () => d.titulaire,
          verifier: (payeur, id) =>
            enPersonne(db, payeur, async () => {
              const { facturation } = await import("../depots/facturation.ts");
              return facturation.verifierPaiement(db as never, id);
            }),
        }),
      );
      const serveur = app.listen(0);
      try {
        const { port } = serveur.address() as AddressInfo;
        const corps = JSON.stringify({ developer_tracking_id: paiement, payment_id: REFERENCE });
        const t = String(Math.floor(Date.now() / 1000));
        const v1 = createHmac("sha256", CLE).update(`${t}.`).update(corps).digest("hex");
        const url = `http://127.0.0.1:${port}/notification`;

        const mal = await fetch(url, {
          method: "POST",
          headers: { "x-flouci-signature": `t=${t},v1=${"0".repeat(64)}` },
          body: corps,
        });
        assert.equal(mal.status, 401);
        assert.deepEqual(rejets, ["signature_invalide"]);
        assert.notEqual(await etat(db, paiement), "paye");

        const bien = await fetch(url, {
          method: "POST",
          headers: { "x-flouci-signature": `t=${t},v1=${v1}` },
          body: corps,
        });
        assert.equal(bien.status, 200);
        assert.equal(await etat(db, paiement), "paye");
      } finally {
        await new Promise((r) => serveur.close(r));
      }
    });
  });
});
