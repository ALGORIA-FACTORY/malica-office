/**
 * Une lecture vide se relit (25 décembre 2026), éprouvé sur la vraie base.
 *
 * Une lecture peut aboutir sans trouver ni émetteur, ni date, ni total. L'écran dit « Pas lue » et
 * propose « Relire » ; le bouton retombait sur le travail terminé et ne lançait rien. Ce que ces
 * épreuves tiennent :
 *
 *   relue       la demande ouvre un NOUVEAU travail, et la relecture devient la dernière lecture ;
 *   gratuite    une seule lecture décomptée, quel que soit le nombre de relectures ;
 *   gardée (R7) la première lecture reste inscrite ;
 *   la personne ce qu'elle a précisé l'emporte sur la relecture ;
 *   protégée    une lecture qui a trouvé quelque chose ne se relit toujours pas ;
 *   bornée      au-delà du nombre admis par jour, la demande est refusée et dit pourquoi ;
 *   ratée       un échec compte aussi, sans jamais refuser une première lecture ;
 *   transmise   une pièce chez la comptabilité ne se relit plus.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/une-lecture-vide-se-relit.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "../../auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "../../db.ts";
import { fabrique } from "../../depots/fabrique.ts";
import { inscrireIssue, prendreUnTravail } from "../../fabrique/travaux.ts";
import { matriculeDEssai } from "../../matricule-d-essai.ts";
import { refusLisible } from "../../refus.ts";
import { executerRpc } from "../../rpc.ts";
import { creerAppelLocal, type AppelApi } from "../appel-local.ts";

import { complete, lecteurs, lecture } from "./lectures-d-essai.ts";
import { LectureRefusee, readPieceFlow } from "./read-flow.ts";
import type { VisionRead } from "./vision.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/** La page relevée sans qu'aucune valeur n'y soit désignée : une page illisible pour le lecteur. */
function vide(): VisionRead {
  const c = complete("PP-OCR");
  const illisible = [{ page: 1, ordinal: 0, text: "eBo'd", x0: 0.1, y0: 0.1, x1: 0.3, y1: 0.12 }];
  return lecture(
    "PP-OCR",
    {
      ...c.selection,
      issuer: null,
      document_date: null,
      document_kind: null,
      lines: [],
      totals: { base_ht: null, vat: null, ttc: null },
    } as unknown as VisionRead["selection"],
    illisible,
  );
}

describe("une lecture vide se relit", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `vide-${Date.now()}`;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"], max: 2 });
  let u: Utilisateur;
  let pme = "";
  let n = 0;

  const api = (): AppelApi => {
    const reelle = creerAppelLocal((t) => sousIdentite(u.id, t));
    return {
      rpc: (depot, methode, args) => reelle.rpc(depot, methode, args),
      contenu: async () => ({ octets: new Uint8Array([1, 2, 3]), type: "image/jpeg" }),
    };
  };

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
              vis: "entite",
              idempotencyKey: `${marque}-${n}`,
              contentType: "image/jpeg",
              pageCount: 1,
              documentKind: "facture_achat",
            },
          ],
        },
        "serveur",
      ),
    )) as { id: string };
    return p.id;
  }

  const demander = (piece: string) =>
    sousIdentiteDuServeur(u.id, (db) => fabrique.enregistrerLecture(db, piece));

  /** Un passage de la file : le travail se prend, la pièce se lit, l'issue s'inscrit. */
  async function lireParLaFile(piece: string, rendre: () => VisionRead): Promise<void> {
    const pris = await sousIdentiteDuServeur(u.id, (db) =>
      prendreUnTravail(db, pme, ["lecture_piece"]),
    );
    assert.equal(pris?.pieceId, piece, "le travail pris est celui de la pièce");
    // Le rattrapage par l'autre lecteur ne trouve pas mieux : il rend la même chose.
    await readPieceFlow(api(), piece, lecteurs([rendre, rendre]));
    await sousIdentiteDuServeur(u.id, (db) =>
      inscrireIssue(db, {
        tenantId: pme,
        travailId: pris!.travailId,
        tentative: pris!.tentative,
        nature: "termine",
      }),
    );
  }

  const dansLaListe = async (piece: string) => {
    const liste = (await sousIdentite(u.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "listAvecLecture", args: [pme] }),
    )) as Array<{
      id: string;
      total: string | null;
      dateDocument: string | null;
      alerte: { code: string } | null;
      lecture: { etat: string } | null;
    }>;
    return liste.find((p) => p.id === piece)!;
  };

  async function compter(table: string, piece: string): Promise<number> {
    const { rows } = await admin.query<{ n: string }>(
      `select count(*) as n from ${table} where piece_id = $1`,
      [piece],
    );
    return Number(rows[0]!.n);
  }

  async function pieceLueVide(): Promise<string> {
    const piece = await deposer();
    await demander(piece);
    await lireParLaFile(piece, vide);
    return piece;
  }

  before(async () => {
    const c = await creerCompte(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(c);
    u = c;
    pme = await sousIdentite(u.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'mandate', $2, 'TN', 'TND') as id`,
        [`PME ${marque}`, matriculeDEssai("A", "M")],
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

  it("« Relire » ouvre un nouveau travail, et la relecture remplit la pièce", async () => {
    const piece = await pieceLueVide();
    assert.equal((await dansLaListe(piece)).alerte?.code, "non_lue");

    const relue = await demander(piece);
    assert.equal(relue.deja, false, "la demande ne retombe pas sur le travail terminé");
    assert.equal(
      (await demander(piece)).travailId,
      relue.travailId,
      "un second clic ne double rien",
    );
    assert.equal(
      (await dansLaListe(piece)).lecture?.etat,
      "a_faire",
      "l'écran peut dire « je lis »",
    );

    await lireParLaFile(piece, () => complete("PP-OCR"));
    const apres = await dansLaListe(piece);
    assert.notEqual(apres.alerte?.code, "non_lue");
    assert.equal(Number(apres.total), 1190);
    assert.equal(apres.dateDocument, "2026-09-02");
    assert.equal(await compter("capture.extractions", piece), 2, "la première reste (R7)");
    assert.equal(await compter("facturation.lectures", piece), 1, "une seule lecture décomptée");
  });

  it("restée vide, la pièce peut se relire encore", async () => {
    const piece = await pieceLueVide();
    await demander(piece);
    await lireParLaFile(piece, vide);
    const encore = await demander(piece);
    assert.equal(encore.deja, false);
    await lireParLaFile(piece, vide);
    assert.equal(await compter("facturation.lectures", piece), 1);
  });

  it("au-delà du nombre admis par jour, « Relire » est refusé et dit pourquoi", async () => {
    const { rows } = await admin.query<{ max: number }>(
      `select value_num::int as max from ref.socle_params
        where code = 'lecture.relectures_par_jour_max'`,
    );
    const max = rows[0]!.max;
    const piece = await pieceLueVide();
    for (let i = 1; i < max; i += 1) {
      await demander(piece);
      await lireParLaFile(piece, vide);
    }
    // Un refus que l'écran sait dire, pas une panne : il porte sa clé jusqu'à la personne.
    await assert.rejects(
      demander(piece),
      (e: unknown) => refusLisible(e) === "refus.lecture.relectures_du_jour",
    );
    // La porte directe refuse aussi, avant tout lecteur.
    await assert.rejects(
      readPieceFlow(api(), piece, lecteurs([])),
      (e: unknown) => e instanceof LectureRefusee && e.motif === "relectures_du_jour",
    );
    assert.equal(await compter("capture.extractions", piece), max);

    // Le lendemain, la pièce se relit : la borne est celle d'une journée, pas de la pièce.
    await admin.query("alter table capture.extractions disable trigger user");
    try {
      await admin.query(
        "update capture.extractions set created_at = created_at - interval '25 hours' where piece_id = $1",
        [piece],
      );
    } finally {
      await admin.query("alter table capture.extractions enable trigger user");
    }
    assert.equal((await demander(piece)).deja, false);
    await lireParLaFile(piece, vide);
  });

  it("une lecture qui échoue compte dans la même borne ; un refus, non", async () => {
    const { rows } = await admin.query<{ max: number }>(
      `select value_num::int as max from ref.socle_params
        where code = 'lecture.relectures_par_jour_max'`,
    );
    const max = rows[0]!.max;
    const finir = async (piece: string, nature: "erreur_technique" | "refus_metier") => {
      const pris = await sousIdentiteDuServeur(u.id, (db) =>
        prendreUnTravail(db, pme, ["lecture_piece"]),
      );
      assert.equal(pris?.pieceId, piece);
      await sousIdentiteDuServeur(u.id, (db) =>
        inscrireIssue(db, {
          tenantId: pme,
          travailId: pris!.travailId,
          tentative: pris!.tentative,
          nature,
          motif: "épreuve",
        }),
      );
    };

    // Refusée avant tout modèle, la lecture n'a rien coûté : elle ne compte pas.
    const refusee = await deposer();
    for (let i = 0; i <= max; i += 1) {
      await demander(refusee);
      await finir(refusee, "refus_metier");
    }

    const piece = await deposer();
    for (let i = 0; i < max; i += 1) {
      assert.equal((await demander(piece)).deja, false, `essai ${i + 1}`);
      await finir(piece, "erreur_technique");
    }
    await assert.rejects(
      demander(piece),
      (e) => refusLisible(e) === "refus.lecture.relectures_du_jour",
    );
    await assert.rejects(
      readPieceFlow(api(), piece, lecteurs([])),
      (e: unknown) => e instanceof LectureRefusee && e.motif === "relectures_du_jour",
    );
    assert.equal(await compter("capture.extractions", piece), 0, "rien n'a été inscrit");
  });

  it("ce que la personne a précisé l'emporte sur la relecture", async () => {
    const piece = await pieceLueVide();
    await sousIdentite(u.id, (db) =>
      executerRpc(db, {
        depot: "capture",
        methode: "preciser",
        args: [piece, "document_date", "2026-08-15"],
      }),
    );
    await demander(piece);
    await lireParLaFile(piece, () => complete("PP-OCR"));
    assert.equal((await dansLaListe(piece)).dateDocument, "2026-08-15");
  });

  it("une lecture qui a trouvé quelque chose ne se relit pas", async () => {
    const piece = await deposer();
    const premiere = await demander(piece);
    await lireParLaFile(piece, () => complete("PP-OCR"));
    assert.deepEqual(await demander(piece), { ...premiere, deja: true });
    await assert.rejects(
      readPieceFlow(api(), piece, lecteurs([])),
      (e: unknown) => e instanceof LectureRefusee && e.motif === "piece_deja_lue",
    );
  });

  it("une pièce transmise à la comptabilité ne se relit plus", async () => {
    const piece = await pieceLueVide();
    await admin.query("update capture.pieces set transmise_le = now() where id = $1", [piece]);
    assert.equal((await demander(piece)).deja, true);
  });
});
