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
 *   4. une réponse de Flouci pour un autre montant est une anomalie : rien n'est constaté ;
 *   5. l'argent s'inscrit même si l'auteur du paiement ne peut plus payer, ou si un refus l'a précédé.
 */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { after, afterEach, describe, it, mock } from "node:test";

import express from "express";
import type pg from "pg";

import { facturation } from "../depots/facturation.ts";
import { tourDeReconciliation } from "../facturation/demarrer-la-reconciliation.ts";
import { ADMIN, pool, aBlanc } from "../facturation/decor-d-avance.ts";
import { decor, enPersonne, type Decor } from "../facturation/decor-de-facture.ts";

import { personnesDEssai } from "../personne-d-essai.ts";

import { creerLeRecepteur } from "./recevoir-notification.ts";

const CLE = "cle-privee-d-essai";
const REFERENCE = "FLOUCI-REF-1";

type Reponse = { success: boolean; result: Record<string, unknown> } | "muet";

/** Le faux Flouci : jamais d'autre hôte que le sien ou le serveur local de l'épreuve. */
function fauxFlouci(quoi: (chemin: string) => Reponse, corps: string[] = []) {
  const vrai = globalThis.fetch;
  const appels: string[] = [];
  mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(typeof url === "string" ? url : url instanceof URL ? url.href : url.url);
    if (u.hostname === "127.0.0.1") return vrai(url, init);
    if (u.hostname !== "developers.flouci.com") throw new Error(`réseau interdit : ${u.hostname}`);
    appels.push(u.pathname);
    if (init?.body) corps.push(String(init.body));
    const r = quoi(u.pathname);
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

// L'épreuve tient dans une transaction : tout s'y inscrit au même instant, et « payé » est définitif.
const etat = async (db: pg.PoolClient, paiement: string) =>
  (
    await db.query<{ etat: string }>(
      `select etat from facturation.paiement_evenements where paiement_id = $1
        order by etat = 'paye' desc, le desc, id desc limit 1`,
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

/** Ce que l'API lit en son nom, avant de savoir pour qui : sous son rôle et ses seuls droits. */
async function sousLApi<T extends pg.QueryResultRow>(
  db: pg.PoolClient,
  sql: string,
  args: unknown[] = [],
) {
  await db.query("set local role malica_api");
  const { rows } = await db.query<T>(sql, args);
  await db.query("reset role");
  return rows;
}

const deps = (db: pg.PoolClient) => ({
  lister: () =>
    sousLApi<{ paiement_id: string; payeur: string }>(
      db,
      "select paiement_id, payeur from fabrique.liens_a_relire()",
    ),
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
          payeurARelire: async (id, reference) =>
            (
              await sousLApi<{ u: string | null }>(
                db,
                "select public.paiement_payeur_a_relire($1::uuid, 'flouci', $2) as u",
                [id, reference],
              )
            )[0]?.u ?? null,
          verifier: (payeur, id, reference) =>
            enPersonne(db, payeur, () => facturation.verifierPourLeServeur(db, id, reference)),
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

  /** Ce qui, entre la page de paiement et la relecture, retire à l'auteur le droit de payer. */
  const DEPARTS: Array<[string, (db: pg.PoolClient, d: Decor) => Promise<unknown>]> = [
    [
      "il a quitté la société",
      (db, d) =>
        db.query("delete from identity.memberships where tenant_id = $1 and user_id = $2", [
          d.tenant,
          d.titulaire,
        ]),
    ],
    [
      "la licence est à quelqu'un d'autre",
      async (db, d) => {
        const autre = randomUUID();
        await personnesDEssai(db, autre);
        await db.query("insert into identity.profiles (user_id, display_name) values ($1, $2)", [
          autre,
          "Sami Essai",
        ]);
        await db.query(
          "insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')",
          [d.tenant, autre],
        );
        await enPersonne(db, d.titulaire, () =>
          db.query("select public.licence_transmettre($1, $2)", [d.tenant, autre]),
        );
      },
    ],
    [
      "la société est archivée",
      (db, d) =>
        db.query(
          "update identity.organizations set archived_at = now(), archived_reason = 'essai' where id = $1",
          [d.tenant],
        ),
    ],
  ];

  for (const [quoi, partir] of DEPARTS) {
    it(`l'argent reçu s'inscrit et rien ne se perd : ${quoi}`, async () => {
      cles();
      await aBlanc(async (db) => {
        const d = await decor(db, "team");
        const { paiement, unites } = await unLienOuvert(db, d);
        await partir(db, d);
        fauxFlouci(() => ({
          success: true,
          result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
        }));
        const bilan = await tourDeReconciliation(deps(db) as never);
        assert.deepEqual(bilan.echecs, []);
        assert.equal(await etat(db, paiement), "paye");
        assert.ok(!(await laTour(db, d)).includes(paiement), "la ligne de la tour est fermée");
        // L'argent a sa facture, ou la tour le voit : jamais rien des deux.
        const { rows } = await db.query<{ facture: boolean; tour: boolean }>(
          `select exists (select 1 from facturation.paiement_imputations i where i.paiement_id = $1) as facture,
                  exists (select 1 from facturation.paiements_a_regulariser r where r.paiement_id = $1) as tour`,
          [paiement],
        );
        assert.ok(rows[0]!.facture || rows[0]!.tour, JSON.stringify(rows[0]));
      });
    });
  }

  it("hors de la relecture du serveur, qui ne peut plus payer ne lit ni n'inscrit rien", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      await DEPARTS[0]![1](db, d);
      const appels = fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
      }));
      await assert.rejects(
        enPersonne(db, d.titulaire, () => facturation.verifierPaiement(db, paiement)),
        /paiement\.introuvable/,
      );
      assert.deepEqual(appels, []);
      for (const appel of [
        "select public.paiement_constat_ouvrir($1)",
        "select * from public.paiement_du_constat($1)",
      ])
        await assert.rejects(
          enPersonne(db, d.titulaire, () => db.query(appel, [paiement])),
          (e: { code?: string }) => e.code === "42501",
        );
    });
  });

  it("un lien refusé puis payé : la notification du prestataire le fait relire, et l'argent s'inscrit", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      let statut = "FAILURE";
      fauxFlouci(() => ({
        success: true,
        result: { status: statut, amount: unites, developer_tracking_id: paiement },
      }));
      const relire = (reference: string | null) =>
        enPersonne(db, d.titulaire, () =>
          facturation.verifierPourLeServeur(db, paiement, reference),
        );
      await relire(REFERENCE);
      await relire(REFERENCE);
      const { rows } = await db.query(
        "select 1 from facturation.paiement_evenements where paiement_id = $1 and etat = 'refuse'",
        [paiement],
      );
      assert.equal(rows.length, 1, "le même refus ne s'inscrit qu'une fois");
      statut = "SUCCESS";
      await relire("UN-AUTRE-LIEN");
      assert.equal(await etat(db, paiement), "refuse", "seul le lien notifié se relit");
      await relire(REFERENCE);
      assert.equal(await etat(db, paiement), "paye");
    });
  });

  /** Le premier essai du client a été refusé, il y a un jour, sur une page encore ouverte. */
  const refuser = (db: pg.PoolClient, paiement: string) =>
    db.query(
      `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, le)
       values ($1, 'refuse', 'flouci', $2, now() - interval '23 hours')`,
      [paiement, REFERENCE],
    );
  const listes = async (db: pg.PoolClient) => (await deps(db).lister()).map((l) => l.paiement_id);

  it("un lien refusé puis payé sur la même page : la réconciliation l'inscrit et le facture", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      await refuser(db, paiement);
      fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
      }));
      const bilan = await tourDeReconciliation(deps(db) as never);
      assert.deepEqual(bilan.echecs, []);
      assert.equal(await etat(db, paiement), "paye");
      const { rows } = await db.query(
        "select 1 from facturation.paiement_imputations where paiement_id = $1",
        [paiement],
      );
      assert.equal(rows.length, 1, "l'argent a sa facture");
      assert.ok(!(await listes(db)).includes(paiement), "le lien est clos");
    });
  });

  it("un lien refusé puis payé : le retour du client suffit à l'inscrire", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      await refuser(db, paiement);
      fauxFlouci(() => ({
        success: true,
        result: { status: "SUCCESS", amount: unites, developer_tracking_id: paiement },
      }));
      await enPersonne(db, d.titulaire, () => facturation.verifierPaiement(db, paiement));
      assert.equal(await etat(db, paiement), "paye");
    });
  });

  it("un refus confirmé après la fin de la page clôt le lien ; avant, il se relit", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement } = await unLienOuvert(db, d);
      const encours = "FLOUCI-REF-2";
      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, lien)
         values ($1, 'lien_cree', 'flouci', $2, 'https://checkout.flouci.com/pay/y')`,
        [paiement, encours],
      );
      assert.ok((await listes(db)).includes(paiement));
      fauxFlouci(() => ({ success: true, result: { status: "FAILURE" } }));
      await tourDeReconciliation(deps(db) as never);
      assert.ok(!(await listes(db)).includes(paiement), "l'ancien lien est clos");
      assert.ok(!(await laTour(db, d)).includes(paiement), "la tour n'a plus rien à en dire");
      const { rows } = await db.query<{ reference: string }>(
        "select reference from facturation.refus_confirmes where paiement_id = $1",
        [paiement],
      );
      assert.deepEqual(
        rows.map((r) => r.reference),
        [REFERENCE],
        "la page encore ouverte n'est pas close",
      );
    });
  });

  it("un lien refusé dont le prestataire ne dit plus rien n'empêche pas de payer", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement } = await unLienOuvert(db, d);
      await refuser(db, paiement);
      fauxFlouci((chemin) =>
        chemin.includes("verify_payment")
          ? "muet"
          : {
              success: true,
              result: { success: true, payment_id: "NEUF", link: "https://checkout.flouci.com/x" },
            },
      );
      const { rows } = await db.query<{ cgv: string }>(
        "select (plateforme.cgv_en_vigueur()).id as cgv",
      );
      const r = await enPersonne(db, d.titulaire, () =>
        facturation.payerEnLigne(db, paiement, "visa", rows[0]!.cgv),
      );
      assert.equal(r.lien, "https://checkout.flouci.com/x");
    });
  });

  it("un second lien payé sur un paiement déjà réglé devient un solde créditeur, une seule fois", async () => {
    cles();
    await aBlanc(async (db) => {
      const d = await decor(db, "solo");
      const { paiement, unites } = await unLienOuvert(db, d);
      const second = "FLOUCI-REF-2";
      await db.query(
        `insert into facturation.paiement_evenements (paiement_id, etat, prestataire, reference, lien, le)
         values ($1, 'lien_cree', 'flouci', $2, 'https://checkout.flouci.com/pay/y', now() - interval '20 hours')`,
        [paiement, second],
      );
      let premierPaye = false;
      fauxFlouci((chemin) => ({
        success: true,
        result:
          chemin.endsWith(second) || premierPaye
            ? { status: "SUCCESS", amount: unites, developer_tracking_id: paiement }
            : { status: "PENDING" },
      }));
      await tourDeReconciliation(deps(db) as never);
      assert.equal(await etat(db, paiement), "paye");
      premierPaye = true;
      const notifier = () =>
        enPersonne(db, d.titulaire, () =>
          facturation.verifierPourLeServeur(db, paiement, REFERENCE),
        );
      await notifier();
      await notifier();
      const { rows } = await db.query<{ reference: string }>(
        "select reference from facturation.paiements_en_double where paiement_id = $1",
        [paiement],
      );
      assert.deepEqual(
        rows.map((r) => r.reference),
        [REFERENCE],
      );
      assert.ok(!(await listes(db)).includes(paiement), "les deux liens sont clos");
    });
  });
});
