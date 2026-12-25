/**
 * La lecture garde ses doutes, et une correction garde la lecture qu'elle corrige
 * (audit de la chaîne de lecture, 11 décembre 2026, lot 1). Cette épreuve tient la migration
 * 20261231667510 :
 *
 *   - `faible` et `manque` d'un jeton OCR s'inscrivent au plan de jetons ; une couche de
 *     texte, qui ne les a pas, les laisse nuls ;
 *   - une ligne par page lue (`capture.pages_lues`), avec son homographie, jamais par jeton ;
 *   - une précision nomme la lecture en vigueur (`extraction_id`), quelle que soit la porte ;
 *   - la vue des lectures corrigées retrouve la boîte, le texte et le doute lus ; sa boîte
 *     est dans l'image reçue (portée par l'homographie de la page), pas dans la page lue ;
 *   - une autre organisation ne lit ni les pages lues ni les corrections d'une pièce qui n'est
 *     pas la sienne ;
 *   - le plan rejoué sous un autre type rend les doutes de chaque mot (migration 20261231674500).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-lecture-garde-ses-doutes.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { dansLaVue } from "./malica/lecture/token-plan.ts";
import { executerRpc } from "./rpc.ts";
import { lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

/** Une homographie d'essai : la page lue, légèrement tournée dans la photo. */
const VERS_LA_PHOTO = [0.98, -0.02, 0.01, 0.02, 0.98, 0.0, 0.0, 0.0, 1.0];

describe("la lecture garde ses doutes", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `doutes-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let etranger: Utilisateur;
  let societe = "";
  let autre = "";
  let packId = "";
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const pmeFait = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(dirigeant.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  let n = 0;
  /**
   * Une pièce lue par l'OCR : les jetons portent leurs doutes et l'homographie de leur page.
   * Le jeton du total TTC est le moins sûr (un caractère à 0,41).
   */
  const lueParLOcr = async (avecLesDoutes: boolean) => {
    n += 1;
    const l = lectureDEssai({ clientMf: mf, numero: `DOUTE-${n}` });
    const tokens = l.tokens.map((t: Record<string, unknown>, i: number) =>
      avecLesDoutes
        ? {
            ...t,
            faible: i === 0 ? 0.41234 : 0.97,
            manque: i === 0 ? 0.22 : 0,
            versLaPhoto: VERS_LA_PHOTO,
          }
        : t,
    );
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: societe,
      source: "photo",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "image/jpeg",
      pageCount: 1,
    })) as { id: string };
    await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId: p.id,
              packId,
              tokens,
              contract: "extract.v1",
              extract: l.extract,
              citations: l.citations,
              flags: [],
              articles: [],
              documentKind: "facture_achat",
              documentDate: l.extract.document_date,
              mode: avecLesDoutes ? "paddle" : "pdf-text",
              confianceParChamp: {},
            },
          ],
        },
        "serveur",
      ),
    );
    return { id: p.id, citations: l.citations as Array<{ field: string; ordinal: number }> };
  };

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    etranger = (await creerCompte(`etranger-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant && etranger);
    societe = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME DOUTES ${marque}`, mf],
      );
      return rows[0]!.id;
    });
    autre = await sousIdentite(etranger.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME AUTRE ${marque}`, matriculeDEssai("B", "M")],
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
          where id = any($1::uuid[]) and archived_at is null`,
        [[societe, autre]],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("les doutes d'un jeton OCR s'inscrivent, arrondis au millième", async () => {
    const { id } = await lueParLOcr(true);
    const { rows } = await admin.query<{ ordinal: number; faible: string; manque: string }>(
      `select ordinal, faible::text, manque::text from capture.token_plan
        where piece_id = $1 order by ordinal limit 2`,
      [id],
    );
    assert.equal(rows[0]?.faible, "0.412");
    assert.equal(rows[0]?.manque, "0.220");
    assert.equal(rows[1]?.faible, "0.970");
  });

  it("une couche de texte n'a pas de doute : il reste nul", async () => {
    const { id } = await lueParLOcr(false);
    const { rows } = await admin.query<{ n: number }>(
      `select count(*)::int as n from capture.token_plan
        where piece_id = $1 and (faible is not null or manque is not null)`,
      [id],
    );
    assert.equal(rows[0]?.n, 0);
    const pages = await admin.query<{ vers_la_photo: number[] | null }>(
      `select vers_la_photo from capture.pages_lues where piece_id = $1`,
      [id],
    );
    assert.equal(pages.rows.length, 1, "la page lue est là, même sans homographie");
    assert.equal(pages.rows[0]?.vers_la_photo, null);
  });

  it("une ligne par page lue, avec son homographie, jamais par jeton", async () => {
    const { id } = await lueParLOcr(true);
    const { rows } = await admin.query<{ page: number; vers_la_photo: number[] }>(
      `select page, vers_la_photo from capture.pages_lues where piece_id = $1`,
      [id],
    );
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0]?.vers_la_photo, VERS_LA_PHOTO);
  });

  it("la page lue est immuable (R7)", async () => {
    const { id } = await lueParLOcr(true);
    await assert.rejects(
      admin.query(`update capture.pages_lues set vers_la_photo = null where piece_id = $1`, [id]),
    );
  });

  it("une précision nomme la lecture en vigueur, et la vue retrouve ce qui était lu", async () => {
    const { id } = await lueParLOcr(true);
    await pmeFait("capture.analyser", id);
    await pmeFait("capture.corrigerLeChamp", id, "totals.vat", "2850.000");

    const { rows } = await admin.query<{ extraction_id: string | null; derniere: string }>(
      `select q.extraction_id,
              (select x.id from capture.extractions x where x.piece_id = q.piece_id
                order by x.created_at desc limit 1) as derniere
         from capture.precisions q where q.piece_id = $1 and q.champ = 'totals.vat'`,
      [id],
    );
    assert.ok(rows[0]?.extraction_id, "la précision nomme sa lecture");
    assert.equal(rows[0]?.extraction_id, rows[0]?.derniere);

    const vue = await admin.query<{
      valeur: string;
      texte_lu: string;
      page: number;
      bbox: Record<"x0" | "y0" | "x1" | "y1", number>;
      bbox_page_lue: Record<"x0" | "y0" | "x1" | "y1", number>;
    }>(
      `select valeur, texte_lu, page, bbox, bbox_page_lue from capture.lectures_corrigees_v
        where piece_id = $1 and champ = 'totals.vat'`,
      [id],
    );
    assert.equal(vue.rows.length, 1, "la correction est en face de sa citation");
    assert.equal(vue.rows[0]?.valeur, "2850.000");
    assert.ok(vue.rows[0]?.texte_lu, "le texte que la lecture avait lu");
    assert.equal(vue.rows[0]?.page, 1);
    const { bbox, bbox_page_lue } = vue.rows[0]!;
    assert.ok(bbox_page_lue && "x0" in bbox_page_lue, "le cadre dans la page lue");
    // Le cadre exporté est celui de l'image reçue : la page lue, portée par son homographie.
    const attendu = dansLaVue(bbox_page_lue, VERS_LA_PHOTO);
    for (const k of ["x0", "y0", "x1", "y1"] as const) {
      assert.ok(Math.abs(bbox[k] - attendu[k]) < 1e-9, `${k} : ${bbox[k]} contre ${attendu[k]}`);
    }
    assert.notDeepEqual(bbox, bbox_page_lue, "l'homographie de la page a bien porté le cadre");
  });

  it("une autre organisation ne lit pas les pages lues de la pièce", async () => {
    const { id } = await lueParLOcr(true);
    const vues = await sousIdentite(etranger.id, async (db) => {
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from capture.pages_lues where piece_id = $1`,
        [id],
      );
      return rows[0]!.n;
    });
    assert.equal(vues, 0);
    const siennes = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ n: number }>(
        `select count(*)::int as n from capture.pages_lues where piece_id = $1`,
        [id],
      );
      return rows[0]!.n;
    });
    assert.equal(siennes, 1);
  });

  it("les lectures corrigées ne se lisent que par qui voit la pièce", async () => {
    const { id } = await lueParLOcr(true);
    await pmeFait("capture.analyser", id);
    await pmeFait("capture.corrigerLeChamp", id, "totals.vat", "2850.000");
    const vuesPar = (qui: string) =>
      sousIdentite(qui, async (db) => {
        const { rows } = await db.query<{ n: number }>(
          `select count(*)::int as n from capture.lectures_corrigees_v where piece_id = $1`,
          [id],
        );
        return rows[0]!.n;
      });
    assert.equal(await vuesPar(dirigeant.id), 1);
    assert.equal(await vuesPar(etranger.id), 0);
  });

  it("le plan rejoué sous un autre type garde les doutes de chaque mot", async () => {
    const plan = async (doutes: boolean) => {
      const { id } = await lueParLOcr(doutes);
      return (await sousIdentiteDuServeur(dirigeant.id, (db) =>
        executerRpc(db, { depot: "capture", methode: "planDeLaPiece", args: [id] }, "serveur"),
      )) as Array<{ faible?: number; manque?: number }>;
    };
    const [premier, second] = await plan(true);
    assert.equal(premier?.faible, 0.412);
    assert.equal(premier?.manque, 0.22);
    assert.equal(second?.faible, 0.97);
    // Une couche de texte n'a pas de doute : le jeton n'en porte pas, plutôt qu'un zéro.
    for (const t of await plan(false)) assert.ok(!("faible" in t) && !("manque" in t));
  });
});
