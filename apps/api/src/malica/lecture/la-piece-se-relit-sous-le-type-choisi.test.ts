/**
 * La pièce se relit sous le type choisi au crayon (10 décembre 2026), éprouvé sur la vraie base.
 *
 * Une pièce ne se lit qu'une fois (`piece_deja_lue`) : le crayon changeait son type, mais
 * l'écran restait celui de la première lecture, ou vide. Le plan gardé se rejoue désormais par
 * le MOTEUR SEUL sous la grille choisie. Ce que ces épreuves tiennent :
 *
 *   relue       la grille choisie s'inscrit, et l'écran devient le sien ;
 *   gratuite    aucun lecteur appelé, aucune lecture décomptée, aucune extraction nouvelle ;
 *   facture     un type de facture ne se rejoue pas ici : la chaîne entière en décide ;
 *   jamais lue  une pièce sans plan n'a rien à relire ;
 *   réservée    un navigateur ne peut ni lire le plan ni inscrire des champs (404).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/la-piece-se-relit-sous-le-type-choisi.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { matriculeDEssai } from "../../matricule-d-essai.ts";
import { executerRpc } from "../../rpc.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { complete, lecteurs } from "./lectures-d-essai.ts";
import { readPieceFlow, relireSousLeTypeChoisi } from "./read-flow.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("la pièce se relit sous le type choisi au crayon", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `sous-le-type-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 2 });
  let u: Utilisateur;
  let pme = "";
  let n = 0;

  /** L'API réelle sous l'identité de la personne ; la pièce n'a pas d'octets. */
  const apiDe = (x: Utilisateur): AppelApi => {
    const reelle = creerAppelLocal((t) => sousIdentite(x.id, t));
    return {
      rpc: (depot, methode, args) => reelle.rpc(depot, methode, args),
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    };
  };
  const rpc = (depot: string, methode: string, args: unknown[]) =>
    sousIdentite(u.id, (db) => executerRpc(db, { depot, methode, args }));

  async function deposer(): Promise<string> {
    n += 1;
    const p = (await sousIdentiteDuServeur(u.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "enregistrer",
          args: [
            {
              tenantId: pme,
              source: "photo",
              vis: "partage",
              idempotencyKey: `${marque}-${n}`,
              contentType: "image/jpeg",
              pageCount: 1,
            },
          ],
        },
        "serveur",
      ),
    )) as { id: string };
    return p.id;
  }

  async function compter(table: string, pieceId: string): Promise<number> {
    const { rows } = await admin.query<{ n: string }>(
      `select count(*) as n from ${table} where piece_id = $1`,
      [pieceId],
    );
    return Number(rows[0]!.n);
  }

  /** La grille de la dernière inscription des champs lus : celle qui fait foi pour l'écran. */
  async function derniereGrille(pieceId: string): Promise<string | null> {
    const { rows } = await admin.query<{ grille_code: string | null }>(
      `select grille_code from capture.champs_lus where piece_id = $1
        order by created_at desc, id desc limit 1`,
      [pieceId],
    );
    return rows[0]?.grille_code ?? null;
  }

  /** Une pièce lue comme une facture, par un faux lecteur. */
  async function pieceLue(): Promise<string> {
    const piece = await deposer();
    await readPieceFlow(apiDe(u), piece, lecteurs([() => complete("PP-OCR")]));
    return piece;
  }

  before(async () => {
    const c = await creerCompte(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    pme = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'mandate', $2, 'TN', 'TND') as id`,
        [`PME SOUS LE TYPE ${marque}`, matriculeDEssai("A", "M")],
      );
      return rows[0]!.id;
    });
  });

  after(async () => {
    await admin.query(
      `update identity.organizations set archived_at = now(),
              archived_reason = 'fixture de test automatisé' where id = $1`,
      [pme],
    );
    await admin.end();
    await fermerLePool();
  });

  it("relue : la grille choisie s'inscrit, l'écran devient le sien, et rien n'est décompté", async () => {
    const piece = await pieceLue();
    const lectures = await compter("facturation.lectures", piece);
    const extractions = await compter("capture.extractions", piece);
    await rpc("capture", "preciser", [piece, "grille", "cheque"]);

    assert.deepEqual(await relireSousLeTypeChoisi(apiDe(u), piece), { issue: "relue" });

    assert.equal(await derniereGrille(piece), "cheque");
    const vue = (await rpc("capture", "vueDeLaLecture", [piece])) as { grille: string } | null;
    assert.equal(vue?.grille, "cheque");
    assert.equal(
      await compter("facturation.lectures", piece),
      lectures,
      "aucune lecture décomptée",
    );
    assert.equal(await compter("capture.extractions", piece), extractions, "aucune extraction");
  });

  it("facture : un type lu par la grille de facture ne se rejoue pas ici", async () => {
    const piece = await pieceLue();
    const avant = await compter("capture.champs_lus", piece);
    await rpc("capture", "preciser", [piece, "document_kind", "facture_achat"]);

    assert.deepEqual(await relireSousLeTypeChoisi(apiDe(u), piece), { issue: "facture" });
    assert.equal(await compter("capture.champs_lus", piece), avant);
  });

  it("un chèque corrigé ensuite en facture d'achat prend l'écran commun (vue nulle)", async () => {
    const piece = await pieceLue();
    await rpc("capture", "preciser", [piece, "grille", "cheque"]);
    await relireSousLeTypeChoisi(apiDe(u), piece);
    assert.equal(
      ((await rpc("capture", "vueDeLaLecture", [piece])) as { grille: string } | null)?.grille,
      "cheque",
    );
    await rpc("capture", "preciser", [piece, "document_kind", "facture_achat"]);
    assert.deepEqual(await relireSousLeTypeChoisi(apiDe(u), piece), { issue: "facture" });
    assert.equal(await rpc("capture", "vueDeLaLecture", [piece]), null);
  });

  it("jamais lue : une pièce sans plan n'a rien à relire", async () => {
    const piece = await deposer();
    assert.deepEqual(await relireSousLeTypeChoisi(apiDe(u), piece), { issue: "jamais_lue" });
  });

  it("réservée : un navigateur ne lit pas le plan d'une pièce", async () => {
    const piece = await pieceLue();
    await assert.rejects(rpc("capture", "planDeLaPiece", [piece]));
  });
});
