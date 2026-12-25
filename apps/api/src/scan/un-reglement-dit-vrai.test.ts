/**
 * Un règlement dit vrai — la base refuse le faux, quel que soit l'écran.
 *
 * Relevé sur le staging le 25 octobre 2026 : une facture payée deux fois,
 * un règlement à zéro, « pas encore payé » inscrit deux fois à côté d'un
 * chèque. Maquette validée par Wissem ; règles dans
 * `20261025160000_un_reglement_dit_vrai.sql`.
 *
 *   node --experimental-strip-types --env-file-if-exists=.env \
 *     --env-file-if-exists=.env.test --import ./src/garde-base-de-test.ts \
 *     --test src/scan/un-reglement-dit-vrai.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentite } from "../db.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { refusLisible } from "../refus.ts";
import { executerRpc } from "../rpc.ts";

const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

interface Ligne {
  id: string;
  moyenCode: string;
  montantMineur: number | null;
  devise: string;
  decimales: number;
  payeLe: string | null;
  eteint: boolean;
  justificatifPieceId: string | null;
}

describe("un règlement dit vrai", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `reglement-${Date.now()}`;
  let u: Utilisateur;
  let org = "";
  let packId = "";
  const motifs: Record<string, string> = {};

  const rpc = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentite(u.id, (db) => executerRpc(db, { depot, methode, args }));

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };

  /** Une pièce, lue avec ce TTC (ou sans total lu). */
  async function piece(
    cle: string,
    ttc: string | null,
    ttcDuSolveur: string | null = ttc,
    retenue: string | null = null,
    /** La devise lue et jugée ; absente, la pièce n'en dit aucune : celle du dossier. */
    devise: { code: string; unite: number } | null = null,
  ) {
    const p = (await rpc("capture", "enregistrer", {
      tenantId: org,
      source: "photo",
      vis: "personnel",
      idempotencyKey: `${marque}-${cle}`,
      contentType: "image/jpeg",
      pageCount: 1,
    })) as { id: string };
    await admin(async (a) => {
      const { rows } = await a.query<{ id: string }>(
        `insert into capture.extractions (tenant_id, piece_id, contract, payload)
         values ($1, $2, 'extract.v1', $3::jsonb) returning id`,
        [
          org,
          p.id,
          JSON.stringify({
            ...(devise === null ? {} : { currency: devise.code }),
            totals: ttcDuSolveur === null ? {} : { ttc: ttcDuSolveur },
            lines: [],
          }),
        ],
      );
      // Le TTC qui fait foi est celui de l'ANALYSE, en unités mineures.
      if (ttc !== null)
        await a.query(
          `insert into capture.analyses
             (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
           values ($1, $2, $3, $4, $5::jsonb,
                   '[{"code":"arithmetique","statut":"conforme","motif":"Contrôle de la fixture"}]'::jsonb,
                   'à comptabiliser', '[{"motif":"Contrôle de la fixture"}]'::jsonb)`,
          [
            org,
            p.id,
            rows[0]!.id,
            packId,
            JSON.stringify({
              etat: "tranche",
              ...(devise === null ? {} : { devise: devise.code }),
              montants: {
                bases: [],
                tva: null,
                ttc: Math.round(Number(ttc) * (devise?.unite ?? 1000)),
                ...(retenue === null ? {} : { retenue: Math.round(Number(retenue) * 1000) }),
              },
            }),
          ],
        );
    });
    return p.id;
  }

  const regler = (
    pieceId: string,
    moyenCode: string,
    montantMineur: number | null,
    payeLe: string | null = "2026-10-20",
    devise = "TND",
    reference: string | null = null,
  ) =>
    rpc("capture", "enregistrerPaiement", {
      pieceId,
      packId,
      moyenCode,
      montantMineur,
      devise,
      payeLe,
      reference,
    });

  const lignes = async (pieceId: string) =>
    (await rpc("capture", "paiementsDUnePiece", pieceId)) as Ligne[];
  const vivants = async (pieceId: string) => (await lignes(pieceId)).filter((l) => !l.eteint);

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    org = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'ESSAI REGLEMENT SARL', 'autonome',
                                           '${matriculeDEssai("A", "M")}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    packId = await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      );
      return rows[0]!.id;
    });
    for (const m of (await rpc("capture", "motifsDAnnulation", "fr")) as Array<{
      id: string;
      code: string;
      proposable: boolean;
    }>) {
      if (m.proposable) motifs[m.code] = m.id;
    }
  });

  after(async () => {
    await admin((p) =>
      p.query(
        `update identity.organizations set archived_at = now(),
                archived_reason = 'fixture de test automatisé' where id = $1`,
        [org],
      ),
    );
    await fermerLePool();
  });

  it("payer deux fois la même facture est refusé", async () => {
    const id = await piece("deux-fois", "1969.610");
    await regler(id, "especes", 1_969_610);
    await assert.rejects(() => regler(id, "cheque", 1_969_610), /paiement\.depasse_le_total/);
    assert.equal((await vivants(id)).length, 1);
  });

  it("un acompte puis le solde passent, au millime", async () => {
    const id = await piece("acompte", "613.493");
    await regler(id, "especes", 100_000);
    await regler(id, "cheque", 513_493);
    await assert.rejects(() => regler(id, "especes", 1), /paiement\.depasse_le_total/);
  });

  it("un règlement à zéro est refusé", async () => {
    const id = await piece("zero", "100.000");
    await assert.rejects(() => regler(id, "carte_bancaire", 0), /paiement\.montant_positif/);
  });

  it("un règlement daté dans l'avenir est refusé", async () => {
    const id = await piece("avenir", "100.000");
    await assert.rejects(() => regler(id, "especes", 1000, "2099-01-01"), /paiement\.date_future/);
  });

  it("sans montant, le règlement prend ce qui reste dû ; sans TTC lu, il est refusé", async () => {
    const id = await piece("reste", "613.493");
    await regler(id, "especes", 100_000);
    await regler(id, "cheque", null);
    const v = await vivants(id);
    assert.deepEqual(
      v.map((l) => l.montantMineur),
      [100_000, 513_493],
    );
    const sansTotal = await piece("sans-total", null);
    /*
     * Le refus doit franchir la FRONTIÈRE (`refus.ts`), pas seulement sortir de
     * la base : levé `paiement.montant_requis`, il devenait `refus.inattendu`
     * (« Ce geste n'a pas abouti »), et le règlement groupé, qui le reconnaît,
     * s'arrêtait — pilote, 21 novembre 2026. La seule expression régulière ne
     * le voyait pas : elle trouvait la clé dans les deux formes.
     */
    await assert.rejects(
      () => regler(sansTotal, "especes", null),
      (e: unknown) => refusLisible(e) === "refus.paiement.montant_requis",
    );
  });

  it("la retenue imprimée sur la facture : le règlement complet paie le net", async () => {
    // Note d'honoraires de MAP : 477,000 dus (timbre compris), 14,280 retenus,
    // 462,720 versés. Le reste se qualifie au règlement, par le comptable.
    const id = await piece("retenue", "477.000", "462.720", "14.280");
    await regler(id, "virement", null);
    assert.deepEqual(
      (await vivants(id)).map((l) => l.montantMineur),
      [462_720],
    );
  });

  it("après un acompte, le solde paie encore le net : la retenue reste due (revue Codex de #416)", async () => {
    // 100,000 en espèces d'abord, sans retenue qualifiée : le solde est
    // 477,000 − 100,000 − 14,280 = 362,720, pas 377,000.
    const id = await piece("retenue-acompte", "477.000", "462.720", "14.280");
    await regler(id, "especes", 100_000);
    await regler(id, "virement", null);
    assert.deepEqual(
      (await vivants(id)).map((l) => l.montantMineur),
      [100_000, 362_720],
    );
  });

  it("le TTC qui fait foi est celui de l'analyse, pas le brut du solveur", async () => {
    const id = await piece("solveur", "100.000", "9999.999");
    await regler(id, "especes", null);
    assert.deepEqual(
      (await vivants(id)).map((l) => l.montantMineur),
      [100_000],
    );
  });

  it("une analyse plus récente sans total retire le total : rien ne se règle sur l'ancienne", async () => {
    const id = await piece("relue", "100.000");
    await admin((a) =>
      a.query(
        `insert into capture.analyses
           (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
         select tenant_id, piece_id, extraction_id, pack_version_id,
                '{"etat":"tranche","montants":{}}'::jsonb, controles, verdict, motifs
           from capture.analyses where piece_id = $1`,
        [id],
      ),
    );
    await assert.rejects(() => regler(id, "especes", null), /paiement\.montant_requis/);
  });

  it("une pièce d'un autre dossier ne se règle pas depuis celui-ci", async () => {
    const id = await piece("intrus", "100.000");
    await assert.rejects(() =>
      sousIdentite(u.id, (db) =>
        db.query(
          `insert into capture.paiements
               (tenant_id, vis, piece_id, moyen_code, pack_version_id, devise, montant_mineur, paye_le)
             values (gen_random_uuid(), 'entite', $1, 'especes', $2, 'TND', 1000, date '2026-10-01')`,
          [id, packId],
        ),
      ),
    );
  });

  it("deux appuis donnent un seul règlement, même sans TTC lu", async () => {
    const id = await piece("double-appui", null);
    await regler(id, "especes", 50_000);
    await assert.rejects(() => regler(id, "especes", 50_000), /paiement\.en_double/);
  });

  it("« pas encore payé » : une fois, jamais à côté d'un règlement, éteint par le règlement", async () => {
    const id = await piece("non-paye", "1180.000");
    await regler(id, "non_paye", null, null);
    await assert.rejects(() => regler(id, "non_paye", null, null), /paiement\.deja_non_paye/);
    await regler(id, "virement", 1_180_000);
    const v = await vivants(id);
    assert.deepEqual(
      v.map((l) => l.moyenCode),
      ["virement"],
      "le règlement éteint « pas encore payé », par une annulation motivée",
    );
    await assert.rejects(() => regler(id, "non_paye", null, null), /paiement\.deja_regle/);
  });

  it("corriger d'un geste : l'ancien s'annule, le nouveau s'inscrit, jugé sans l'ancien", async () => {
    const id = await piece("corriger", "1969.610");
    await regler(id, "especes", 1_969_610);
    const [ancien] = await vivants(id);
    await rpc("capture", "corrigerPaiement", {
      paiementId: ancien!.id,
      motifId: motifs["moyen_errone"],
      moyenCode: "cheque",
      montantMineur: 1_969_610,
      payeLe: "2026-10-13",
      reference: "0012345",
    });
    const v = await vivants(id);
    assert.deepEqual(
      v.map((l) => [l.moyenCode, l.montantMineur]),
      [["cheque", 1_969_610]],
    );
  });

  it("corriger garde le justificatif : il suit le nouveau règlement, correction après correction", async () => {
    const id = await piece("corriger-preuve", "179.500");
    await regler(id, "virement", 179_500);
    const preuve = await piece("la-preuve", null);
    const [premier] = await vivants(id);
    await rpc("capture", "rattacherJustificatif", premier!.id, preuve);
    for (const payeLe of ["2026-10-13", "2026-10-14"]) {
      const [ancien] = await vivants(id);
      await rpc("capture", "corrigerPaiement", {
        paiementId: ancien!.id,
        motifId: motifs["date_erronee"],
        moyenCode: "virement",
        montantMineur: 179_500,
        payeLe,
      });
    }
    const toutes = await lignes(id);
    assert.deepEqual(
      toutes.filter((l) => !l.eteint).map((l) => l.justificatifPieceId),
      [preuve],
    );
    assert.ok(
      toutes.filter((l) => l.eteint).every((l) => l.justificatifPieceId === null),
      "une preuve ne prouve qu'un règlement : les annulés ne la portent plus",
    );
  });

  it("une correction refusée ne laisse pas la pièce sans règlement", async () => {
    const id = await piece("corriger-refuse", "100.000");
    await regler(id, "especes", 100_000);
    const [ancien] = await vivants(id);
    await assert.rejects(
      () =>
        rpc("capture", "corrigerPaiement", {
          paiementId: ancien!.id,
          motifId: motifs["montant_errone"],
          moyenCode: "especes",
          montantMineur: 200_000,
          payeLe: "2026-10-13",
        }),
      /paiement\.depasse_le_total/,
    );
    assert.deepEqual(
      (await vivants(id)).map((l) => l.montantMineur),
      [100_000],
      "la transaction entière est défaite : l'ancien règlement vit toujours",
    );
  });

  it("un motif qui retire ne réinscrit rien : la correction est refusée, le retrait passe", async () => {
    const id = await piece("double", "100.000");
    await regler(id, "especes", 100_000);
    const [ancien] = await vivants(id);
    await assert.rejects(
      () =>
        rpc("capture", "corrigerPaiement", {
          paiementId: ancien!.id,
          motifId: motifs["inscrit_en_double"],
          moyenCode: "especes",
          montantMineur: 100_000,
          payeLe: "2026-10-13",
        }),
      /paiement\.motif_qui_retire/,
    );
    await rpc("capture", "annulerPaiement", ancien!.id, motifs["inscrit_en_double"]);
    assert.equal((await vivants(id)).length, 0);
  });

  it("les motifs proposés : ceux de la personne, jamais celui de la base", async () => {
    assert.ok(motifs["inscrit_en_double"] && motifs["date_erronee"] && motifs["pas_exact"]);
    assert.equal(motifs["regle_depuis"], undefined);
    assert.equal(motifs["autre"], undefined, "« Autre raison » n'enregistrait pas sa note");
  });

  /*
   * 25 décembre 2026 : la correction d'un règlement en euros était refusée, et un acompte en
   * euros s'inscrivait dix fois trop grand. L'écran parlait en millimes d'une facture en centimes.
   */
  const EUR = { code: "EUR", unite: 100 };
  const enEuros = (cle: string, ttc: string | null) => piece(cle, ttc, ttc, null, EUR);
  const corriger = (paiementId: string, montantMineur: number, autre: object = {}) =>
    rpc("capture", "corrigerPaiement", {
      paiementId,
      motifId: motifs["montant_errone"],
      moyenCode: "virement",
      montantMineur,
      payeLe: "2026-10-13",
      ...autre,
    });
  /** Un règlement d'avant la règle : inscrit tel quel, dans une autre devise que la pièce. */
  const heriter = (pieceId: string, montant: number, devise: string) =>
    admin(async (a) => {
      const c = await a.connect();
      try {
        await c.query("begin");
        await c.query("set local session_replication_role = replica");
        const { rows } = await c.query<{ id: string }>(
          `insert into capture.paiements
             (tenant_id, vis, piece_id, moyen_code, pack_version_id, devise, montant_mineur, paye_le)
           values ($1, 'personnel', $2, 'virement', $3, $4, $5, date '2026-10-01') returning id`,
          [org, pieceId, packId, devise, montant],
        );
        await c.query("commit");
        return rows[0]!.id;
      } finally {
        c.release();
      }
    });
  /** La même facture, relue avec un autre total. */
  const relire = (pieceId: string, ttcMineur: number) =>
    admin((a) =>
      a.query(
        `insert into capture.analyses
           (tenant_id, piece_id, extraction_id, pack_version_id, normalisation, controles, verdict, motifs)
         select tenant_id, piece_id, extraction_id, pack_version_id,
                jsonb_set(normalisation, '{montants,ttc}', to_jsonb($2::bigint)), controles, verdict, motifs
           from capture.analyses where piece_id = $1 order by created_at desc limit 1`,
        [pieceId, ttcMineur],
      ),
    );

  it("la fiche dit la devise du règlement et ses décimales, et chaque règlement les siennes", async () => {
    const euros = await enEuros("eur-fiche", "250.00");
    const cfa = await piece("xof-fiche", "50000", "50000", null, { code: "XOF", unite: 1 });
    const dinars = await piece("tnd-fiche", "100.000");
    for (const [id, attendu] of [
      [euros, { code: "EUR", decimales: 2 }],
      [cfa, { code: "XOF", decimales: 0 }],
      [dinars, { code: "TND", decimales: 3 }],
    ] as const) {
      const fiche = (await rpc("capture", "dossier", id)) as { deviseDuReglement: unknown };
      assert.deepEqual(fiche.deviseDuReglement, attendu);
      await regler(id, "especes", null, "2026-10-20", attendu.code);
      const [l] = await vivants(id);
      assert.deepEqual([l!.devise, l!.decimales], [attendu.code, attendu.decimales]);
    }
  });

  it("un règlement en euros se corrige, au centime", async () => {
    const id = await enEuros("eur-corriger", "250.00");
    await regler(id, "virement", 25_000, "2026-10-20", "EUR");
    const [ancien] = await vivants(id);
    await corriger(ancien!.id, 12_550, { devise: "EUR" });
    assert.deepEqual(
      (await vivants(id)).map((l) => [l.montantMineur, l.devise]),
      [[12_550, "EUR"]],
    );
  });

  it("sans montant dit, le règlement prend la devise de la pièce", async () => {
    // Le règlement groupé de plusieurs factures envoie la devise de la société à défaut.
    const id = await enEuros("eur-groupe", "250.00");
    await regler(id, "virement", null, "2026-10-20", "TND");
    assert.deepEqual(
      (await vivants(id)).map((l) => [l.montantMineur, l.devise]),
      [[25_000, "EUR"]],
    );
  });

  it("un montant dans une autre devise que la facture est refusé, avec ou sans total lu", async () => {
    for (const id of [await enEuros("eur-tnd", "250.00"), await enEuros("eur-tnd-vide", null)])
      await assert.rejects(
        () => regler(id, "virement", 100_000, "2026-10-20", "TND"),
        (e: unknown) => refusLisible(e)?.startsWith("refus.paiement.autre_devise") === true,
      );
  });

  it("un règlement hérité dans une autre devise se corrige d'abord, puis le reste s'inscrit", async () => {
    const id = await enEuros("eur-herite", "250.00");
    const premier = await heriter(id, 100_000, "TND");
    const second = await heriter(id, 50_000, "TND");
    await assert.rejects(
      () => regler(id, "virement", null, "2026-10-20", "EUR"),
      (e: unknown) =>
        refusLisible(e)?.startsWith("refus.paiement.reglement_en_autre_devise") === true,
    );
    // Sans dire la devise, la correction garderait les dinars : refusée, l'ancien vit toujours.
    await assert.rejects(() => corriger(premier, 10_000), /paiement\.autre_devise/);
    assert.equal((await vivants(id)).length, 2);
    await corriger(premier, 10_000, { devise: "EUR" });
    await corriger(second, 5_000, { devise: "EUR" });
    await regler(id, "virement", null, "2026-10-20", "EUR");
    assert.deepEqual(
      (await vivants(id)).map((l) => [l.montantMineur, l.devise]),
      [
        [10_000, "EUR"],
        [5_000, "EUR"],
        [10_000, "EUR"],
      ],
    );
  });

  it("le total relu plus bas : la date se corrige, le montant ne monte pas", async () => {
    const id = await piece("relu-plus-bas", "1000.000");
    await regler(id, "virement", 1_000_000);
    await relire(id, 800_000);
    const [ancien] = await vivants(id);
    await assert.rejects(() => corriger(ancien!.id, 1_000_001), /paiement\.depasse_le_total/);
    await corriger(ancien!.id, 1_000_000);
    const [date] = await vivants(id);
    assert.equal(date!.payeLe, "2026-10-13");
    await corriger(date!.id, 900_000);
    assert.deepEqual(
      (await vivants(id)).map((l) => l.montantMineur),
      [900_000],
    );
    await assert.rejects(() => regler(id, "especes", 1), /paiement\.depasse_le_total/);
  });

  it("deux virements du même montant se distinguent par leur référence", async () => {
    const id = await piece("deux-virements", "100.000");
    await regler(id, "virement", 50_000, "2026-10-20", "TND", "VIR-1");
    await assert.rejects(
      () => regler(id, "virement", 50_000, "2026-10-20", "TND", " VIR-1 "),
      /paiement\.en_double/,
    );
    await regler(id, "virement", 50_000, "2026-10-20", "TND", "VIR-2");
    assert.equal((await vivants(id)).length, 2);
  });

  type Solde = {
    totalMineur: number | null;
    eteintMineur: number;
    avoirs: Array<{ pieceId: string; montantMineur: number }>;
    retenueMineur: number;
    retenueAVerifier: boolean;
    suivieParLaComptabilite: boolean;
  };
  const solde = async (id: string) => (await rpc("capture", "soldeDUnePiece", id)) as Solde;
  const typer = (id: string, kind: string) =>
    admin((a) =>
      a.query(
        `update capture.pieces
            set document_kind = $2, document_kind_statut = 'confirme', vis = 'entite'
          where id = $1`,
        [id, kind],
      ),
    );
  /** Une facture d'achat et ses avoirs rattachés. */
  async function factureEtAvoirs(cle: string, ttc: string, ...avoirs: string[]) {
    const facture = await piece(cle, ttc);
    await typer(facture, "facture_achat");
    const ids: string[] = [];
    for (const [i, montant] of avoirs.entries()) {
      const id = await piece(`${cle}-avoir-${i}`, montant);
      await typer(id, "avoir");
      await rpc("capture", "rattacher", facture, id);
      ids.push(id);
    }
    return { facture, avoirs: ids };
  }

  it("un avoir rattaché réduit ce qui reste à payer", async () => {
    const { facture, avoirs } = await factureEtAvoirs("avec-avoir", "1000.000", "150.000");
    assert.deepEqual((await solde(facture)).avoirs, [
      { pieceId: avoirs[0], reference: null, montantMineur: 150_000 },
    ]);
    // Payer la facture entière dépasserait ce qui est dû : le trop-payé reste refusé.
    await assert.rejects(
      () => regler(facture, "virement", 1_000_000),
      /paiement\.depasse_le_total/,
    );
    await regler(facture, "virement", null);
    assert.deepEqual(
      (await vivants(facture)).map((l) => l.montantMineur),
      [850_000],
    );
    await assert.rejects(() => regler(facture, "especes", 1), /paiement\.depasse_le_total/);
  });

  it("après un avoir, la retenue porte sur le net, et ne le dépasse pas", async () => {
    const proposer = (paiement: string, baseReglee: string) =>
      rpc("office", "propositionDeReglement", paiement, {
        codes: ["RAS_MARCHES_TAUX_REDUIT_1"],
        baseReglee,
        justification: "Certificat RS-AVOIR",
      }) as Promise<{ ok: boolean; raison?: string; retenue?: { montant?: string } }>;
    // 1 100 moins un avoir de 200 : 900 à régler, dont 9 retenus et 891 versés.
    const juste = await factureEtAvoirs("avoir-retenue", "1100.000", "200.000");
    await regler(juste.facture, "virement", 891_000);
    const r = await proposer((await vivants(juste.facture))[0]!.id, "900.000");
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.retenue?.montant, "9.000");
    // Les 900 versés en entier : une retenue de plus éteindrait davantage que la dette.
    const trop = await factureEtAvoirs("avoir-trop", "1100.000", "200.000");
    await regler(trop.facture, "virement", 900_000);
    const refus = await proposer((await vivants(trop.facture))[0]!.id, "909.091");
    assert.equal(refus.raison, "refus.ecriture.reglement_trop_regle", JSON.stringify(refus));
  });

  it("deux avoirs se cumulent, et un avoir ne réduit qu'une seule facture", async () => {
    const { facture, avoirs } = await factureEtAvoirs(
      "deux-avoirs",
      "500.000",
      "100.000",
      "50.000",
    );
    const autre = await piece("autre-facture", "500.000");
    await typer(autre, "facture_achat");
    await rpc("capture", "rattacher", autre, avoirs[0]);
    assert.deepEqual((await solde(autre)).avoirs, []);
    await regler(facture, "virement", null);
    assert.deepEqual(
      (await vivants(facture)).map((l) => l.montantMineur),
      [350_000],
    );
  });

  it("un avoir qui couvre toute la facture ne laisse rien à régler", async () => {
    const { facture } = await factureEtAvoirs("avoir-total", "200.000", "200.000");
    await assert.rejects(() => regler(facture, "virement", 1), /paiement\.depasse_le_total/);
    await assert.rejects(() => regler(facture, "virement", null));
    assert.deepEqual(await vivants(facture), []);
  });

  it("le total payé malgré une retenue imprimée se voit ; le net, non", async () => {
    const net = await piece("retenue-nette", "477.000", "462.720", "14.280");
    await regler(net, "virement", null);
    const apresLeNet = await solde(net);
    assert.equal(apresLeNet.totalMineur, 477_000);
    assert.equal(apresLeNet.retenueMineur, 14_280);
    assert.equal(apresLeNet.retenueAVerifier, false);

    const total = await piece("retenue-non-gardee", "477.000", "462.720", "14.280");
    await regler(total, "virement", 477_000);
    const apresLeTotal = await solde(total);
    assert.equal(apresLeTotal.retenueAVerifier, true);
    // Une société sans comptabilité : l'écran ne dit pas qu'elle est prévenue.
    assert.equal(apresLeTotal.suivieParLaComptabilite, false);
  });
});
