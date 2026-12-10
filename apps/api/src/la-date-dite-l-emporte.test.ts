/**
 * La date dite au crayon l'emporte sur la date lue (10 décembre 2026).
 *
 * Décision du dirigeant : une date « À vérifier » se confirme ou se change au crayon, et après
 * l'intervention la case est validée. Cette épreuve tient la migration 20261231662900 et la règle
 * `dateDeLaPiece` :
 *
 *   - une autre date, dite sur une pièce dont la date a été lue, l'emporte : la fiche, la base
 *     (`app.date_dite`) et les articles (le mois de TVA) la portent ; la lecture reste intacte ;
 *   - c'est une CORRECTION (la valeur lue reste à côté), et la case n'est plus à vérifier ;
 *   - redire la date lue, c'est la CONFIRMER : le cabinet le lit ;
 *   - donnée à une pièce sans date lue, la date comble un manque : ce n'est pas une correction.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-date-dite-l-emporte.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { JOUR_D_ESSAI, jourDEssai, lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/** Un article chiffré : sans lui, rien ne se projette et le mois de TVA ne se vérifie pas. */
const ARTICLE = {
  designation: "Ramettes de papier",
  quantity: "10",
  total_ht: "15000.000",
  tax_code: "TVA19",
};

describe("la date dite au crayon l'emporte sur la date lue", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `date-dite-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let societe = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const pmeFait = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(dirigeant.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  /** La lecture de la machine, posée sur la pièce : la première fois, ou une relecture. */
  const lireLaPiece = async (pieceId: string, l: ReturnType<typeof lectureDEssai>) => {
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId,
              packId,
              tokens: l.tokens,
              contract: "extract.v1",
              extract: { ...l.extract, articles: [ARTICLE] },
              citations: l.citations,
              flags: [],
              articles: [ARTICLE],
              documentKind: "facture_achat",
              documentDate: l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { document_date: 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
  };

  let n = 0;
  const lue = async (opts: { sansDate?: boolean } = {}) => {
    n += 1;
    const l = lectureDEssai({ clientMf: mf, numero: `DATE-${n}`, ...opts });
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: societe,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await lireLaPiece(p.id, l);
    await pmeFait("capture.analyser", p.id);
    return { id: p.id };
  };

  /** Le geste de l'écran : la date s'inscrit, puis la pièce est rejugée. */
  const dater = async (id: string, date: string) => {
    await pmeFait("capture.daterLaPiece", id, date);
    await pmeFait("capture.analyser", id);
  };

  type Fiche = {
    extraction: { payload: { document_date?: string | null } } | null;
    corrections: Array<{ champ: string; valeur: string; lue: string | null; confirme?: boolean }>;
    confirmations: Array<{ champ: string }>;
  };
  const fiche = (id: string) => pmeFait("capture.dossier", id) as Promise<Fiche>;
  type Proposition = {
    champsAVerifier?: string[];
    champsCorriges?: Array<{ champ: string; confirme: boolean }>;
  };
  const proposition = (id: string) =>
    pmeFait("office.propositionDePiece", id) as Promise<Proposition>;
  const dateDesArticles = async (id: string) =>
    (
      await admin.query<{ d: string | null }>(
        `select min(document_date)::text as d from capture.piece_articles where piece_id = $1`,
        [id],
      )
    ).rows[0]?.d ?? null;
  const dateDite = async (id: string) =>
    (await admin.query<{ d: string | null }>(`select app.date_dite($1)::text as d`, [id])).rows[0]
      ?.d ?? null;

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant);
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME DATE ${marque}`, mf],
      );
      return rows[0]!.id;
    });
    packId = (
      await admin.query<{ id: string }>(
        `select id from ref.jurisdiction_packs where jurisdiction = 'TN'
          order by effective_from desc limit 1`,
      )
    ).rows[0]!.id;
  });

  after(async () => {
    try {
      await admin.query(
        `update identity.organizations
            set archived_at = now(), archived_reason = 'fixture de test automatisé'
          where id = $1 and archived_at is null`,
        [societe],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("une autre date l'emporte partout, et la lecture reste à côté", async () => {
    const { id } = await lue();
    assert.equal(await dateDesArticles(id), JOUR_D_ESSAI, "les articles portent la date lue");
    const autre = jourDEssai(-1);

    await dater(id, autre);

    const f = await fiche(id);
    assert.equal(f.extraction?.payload.document_date, autre, "la fiche montre la date dite");
    const correction = f.corrections.find((c) => c.champ === "document_date");
    assert.deepEqual(
      { valeur: correction?.valeur, lue: correction?.lue, confirme: correction?.confirme },
      { valeur: autre, lue: JOUR_D_ESSAI, confirme: false },
    );
    assert.equal(await dateDite(id), autre, "la base lit la même date");
    assert.equal(await dateDesArticles(id), autre, "les articles changent de jour (mois de TVA)");

    const { rows } = await admin.query<{ d: string }>(
      `select payload ->> 'document_date' as d from capture.extractions
        where piece_id = $1 order by created_at desc limit 1`,
      [id],
    );
    assert.equal(rows[0]?.d, JOUR_D_ESSAI, "la lecture n'est pas touchée (R7)");

    const p = await proposition(id);
    assert.ok(!p.champsAVerifier?.includes("document_date"), JSON.stringify(p.champsAVerifier));
    assert.equal(p.champsCorriges?.find((c) => c.champ === "document_date")?.confirme, false);
  });

  it("redire la date lue la confirme, et le cabinet le lit", async () => {
    const { id } = await lue();
    await dater(id, JOUR_D_ESSAI);

    const f = await fiche(id);
    assert.ok(
      f.confirmations.some((c) => c.champ === "document_date"),
      JSON.stringify(f.confirmations),
    );
    const p = await proposition(id);
    assert.ok(!p.champsAVerifier?.includes("document_date"));
    assert.equal(p.champsCorriges?.find((c) => c.champ === "document_date")?.confirme, true);
  });

  it("donnée à une pièce sans date lue, la date n'est pas une correction", async () => {
    const { id } = await lue({ sansDate: true });
    await dater(id, JOUR_D_ESSAI);

    const f = await fiche(id);
    assert.equal(f.extraction?.payload.document_date, JOUR_D_ESSAI);
    assert.equal(
      f.corrections.find((c) => c.champ === "document_date"),
      undefined,
      JSON.stringify(f.corrections),
    );
  });
});
