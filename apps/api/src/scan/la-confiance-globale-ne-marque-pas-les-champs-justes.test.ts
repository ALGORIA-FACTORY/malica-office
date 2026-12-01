/**
 * Pilote, « Facture achat 2026/142 » — de bout en bout, par la base : une lecture persistée par le
 * vrai chemin, jugée par `capture.analyser`, puis relue comme l'écran la reçoit (`lectureDesChamps`).
 *
 * La désignation à 0,50 (sous la réserve de 0,70) abaissait chaque champ cité. L'émetteur, la date et
 * la TVA, justes, sortaient « à vérifier ». Désormais seul ce que la pièce rend réellement douteux
 * sort — avec sa raison — et la confiance globale se dit à part. AUCUN modèle n'est appelé.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts --test --test-concurrency=1 src/scan/la-confiance-globale-ne-marque-pas-les-champs-justes.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../auth.ts";
import { fermerLePool, sousIdentiteDuServeur } from "../db.ts";
import { matriculeDEssai } from "../matricule-d-essai.ts";
import { executerRpc } from "../rpc.ts";

import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./lecture-d-essai.ts";
import { lectureDesChamps } from "./proposition.ts";

const MF_DOSSIER = matriculeDEssai();
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && process.env["JWT_SECRET"]);

/** Chaque champ cité, à la confiance que la désignation lui donne : la même pour tous. */
const CHAMPS_CITES = [
  "issuer",
  "document_date",
  "references.numero",
  "totals.base_ht",
  "totals.vat",
  "totals.ttc",
  "lines[0].base_ht",
  "other_charges[0].amount",
];
const tousA = (v: number) => Object.fromEntries(CHAMPS_CITES.map((c) => [c, v]));

describe("la confiance globale ne marque pas les champs justes", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `confglob-${Date.now()}`;
  let u: Utilisateur;
  let org = "";
  let packId = "";

  const rpc = (depot: string, methode: string, ...args: unknown[]) =>
    sousIdentiteDuServeur(u.id, (db) => executerRpc(db, { depot, methode, args }, "serveur"));

  const admin = async <T>(f: (p: pg.Pool) => Promise<T>) => {
    const p = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
    try {
      return await f(p);
    } finally {
      await p.end();
    }
  };

  /** Une pièce lue puis jugée : les jetons à leur confiance, les champs à celle de la désignation. */
  async function pieceJugee(
    cle: string,
    confianceParChamp: Record<string, number>,
    confianceDuJeton: (ordinal: number) => number = () => 0.95,
  ) {
    const l = lectureDEssai({ clientMf: MF_DOSSIER, numero: `F-${cle}` });
    const p = (await rpc("capture", "enregistrer", {
      tenantId: org,
      source: "pdf",
      vis: "partage",
      idempotencyKey: `${marque}-${cle}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await rpc("capture", "persisterLecture", {
      pieceId: p.id,
      packId,
      tokens: l.tokens.map((t) => ({ ...t, confidence: confianceDuJeton(t.ordinal) })),
      contract: "extract.v1",
      extract: l.extract,
      citations: l.citations,
      flags: [],
      articles: [],
      documentKind: "facture_achat",
      documentDate: JOUR_D_ESSAI,
      mode: "pdf-text",
      confianceParChamp,
    });
    await rpc("capture", "analyser", p.id);
    return p.id;
  }

  const lue = (piece: string) => sousIdentiteDuServeur(u.id, (db) => lectureDesChamps(db, piece));

  before(async () => {
    const c = await creerCompte(`${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    org = await sousIdentiteDuServeur(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', 'ALGORIA FACTORY SARL', 'autonome',
                                           '${MF_DOSSIER}', 'TN', 'TND') as id`,
      );
      return rows[0]!.id;
    });
    packId = await admin(async (p) => {
      const { rows } = await p.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN' order by effective_from desc limit 1`,
      );
      return rows[0]!.id;
    });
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

  it("une désignation à 0,50 sur des jetons bien lus : aucun champ à vérifier, la confiance globale dite", async () => {
    const piece = await pieceJugee("globale", tousA(0.5));
    const l = await lue(piece);
    assert.deepEqual(l.champsAVerifier, []);
    assert.equal(l.confianceGlobale, 0.5);
  });

  it("le même cas : le contrôle garde sa réserve, la confiance globale ne supprime aucune alerte", async () => {
    const piece = await pieceJugee("garde", tousA(0.5));
    const posee = await admin(async (p) => {
      const { rows } = await p.query<{ controles: Array<{ code: string; statut: string }> }>(
        `select controles from capture.analyses where piece_id = $1 order by created_at desc limit 1`,
        [piece],
      );
      return rows[0]!.controles.find((c) => c.code === "confiance_lecture")!;
    });
    assert.equal(posee.statut, "reserve");
  });

  it("un émetteur dont le jeton est mal lu reste à vérifier, avec sa raison ; la date et la TVA non", async () => {
    // Les jetons 1 et 2 portent l'émetteur : le relevé les a mal lus.
    const piece = await pieceJugee("emetteur", { ...tousA(0.5), issuer: 0.4 }, (ordinal) =>
      ordinal === 1 || ordinal === 2 ? 0.4 : 0.95,
    );
    const l = await lue(piece);
    assert.deepEqual(l.champsAVerifier, ["issuer"]);
    assert.deepEqual(l.raisons, { issuer: "lecture_peu_sure" });
  });
});
