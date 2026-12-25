/**
 * Le type déclaré à l'import entre dans la proposition d'écriture (recette du 14 novembre 2026, G1).
 *
 * Constat : une facture d'achat déclarée « Facture d'achat » à l'import, et dont la lecture
 * n'a pas relevé le type, répondait `aCompleter: ["type"]` : `propositionDePiece` ne lisait
 * que le sens CONFIRMÉ (`statut = 'confirme'`), alors que la déclaration à l'import pose le
 * type avec le statut « a_confirmer ». Décision : la déclaration est le type de la pièce ;
 * une pièce qui n'en a ni déclaré ni lu reste « à compléter », et la raison le dit.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-type-declare-a-l-import-se-propose.test.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);

describe("le type déclaré à l'import entre dans la proposition", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `type-declare-${Date.now()}`;
  const mdp = "MotDePasseTresLong2026!";
  const mf = matriculeDEssai("A", "M");
  let dirigeant: Utilisateur;
  let pme = "";
  let packId = "";
  let n = 0;
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });

  const pmeFait = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(dirigeant.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };

  /**
   * Une facture enregistrée avec son type déclaré (ou sans), puis lue SANS type : la lecture
   * n'a pas su dire le sens, c'est le cas qui bloquait.
   */
  const lueSansType = async (
    declare: string | null,
    lu: string | null = null,
    cote: string | null = null,
  ) => {
    n += 1;
    const l = lectureDEssai({ clientMf: mf, numero: `TYPE-${n}` });
    const { document_kind: _lu, ...reste } = l.extract as Record<string, unknown>;
    const sansType = lu ? { ...reste, document_kind: lu } : reste;
    const p = (await pmeFait("capture.enregistrer", {
      tenantId: pme,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
      documentKind: declare,
      coteDeclare: cote,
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
              tokens: l.tokens,
              contract: "extract.v1",
              extract: sansType,
              citations: l.citations,
              flags: [],
              articles: [],
              documentKind: lu,
              documentDate: l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    await pmeFait("capture.analyser", p.id);
    return p.id;
  };

  before(async () => {
    dirigeant = (await creerCompte(`dirigeant-${marque}@essai.local`, mdp))!;
    assert.ok(dirigeant);
    pme = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'autonome', $2, 'TN', 'TND') as id`,
        [`PME TYPE ${marque}`, mf],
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
          where id = $1::uuid and archived_at is null`,
        [pme],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("une facture d'achat déclarée à l'import est proposée, même si la lecture n'a pas lu son type", async () => {
    const id = await lueSansType("facture_achat");
    const p = (await pmeFait("office.propositionDePiece", id)) as {
      aCompleter?: string[];
      raison?: string;
    };
    assert.ok(
      !(p.aCompleter ?? []).includes("type"),
      `le type déclaré doit suffire : ${JSON.stringify(p)}`,
    );
  });

  it("une pièce sans type déclaré ni lu reste « à compléter », et la raison le dit", async () => {
    const id = await lueSansType(null);
    const p = (await pmeFait("office.propositionDePiece", id)) as {
      ok: boolean;
      aCompleter?: string[];
      raison?: string;
    };
    assert.equal(p.ok, false);
    assert.deepEqual(p.aCompleter, ["type"]);
    assert.match(p.raison ?? "", /type/);
  });

  /** Le type de la pièce, tel que la base le garde. */
  const typeDeLaPiece = async (id: string) =>
    (
      await admin.query<{
        document_kind: string | null;
        document_kind_statut: string;
        type_declare: string | null;
      }>(
        `select document_kind, document_kind_statut, type_declare from capture.pieces where id = $1`,
        [id],
      )
    ).rows[0]!;

  /*
   * Décision du CEO (23 décembre 2026) : le choix de l'import reste « à confirmer », mais la
   * lecture ne l'écrase plus ; le moteur lit d'abord seul, et le sens déclaré ne lui sert que
   * s'il échoue. La comptabilité garde le dernier mot.
   */
  it("la lecture n'écrase plus le type déclaré à l'import", async () => {
    const id = await lueSansType("facture_vente", "facture_achat");
    assert.deepEqual(await typeDeLaPiece(id), {
      document_kind: "facture_vente",
      document_kind_statut: "a_confirmer",
      type_declare: "facture_vente",
    });
    const contexte = (await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "contexteLecture", args: [id] }, "serveur"),
    )) as { piece: { sens?: string; sensDeclare?: string } };
    assert.equal(contexte.piece.sens, undefined, "une déclaration n'est pas une décision");
    assert.equal(contexte.piece.sensDeclare, "vente");
  });

  /*
   * 24 décembre 2026, le dirigeant : un relevé importé depuis la chemise Banque garde son type
   * même si le moteur ne reconnaît pas le titre. Le type déclaré à l'import, non confirmé, est
   * passé au moteur : sans titre reconnu, il désigne la grille (`grilleDeLaPiece`).
   */
  it("le type choisi à l'import est passé au moteur, même non confirmé", async () => {
    const id = await lueSansType("releve_bancaire");
    assert.equal((await typeDeLaPiece(id)).document_kind_statut, "a_confirmer");
    const contexte = (await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "contexteLecture", args: [id] }, "serveur"),
    )) as { piece: { typeDeclare?: string } };
    assert.equal(contexte.piece.typeDeclare, "releve_bancaire");
  });

  it("un avoir rangé sous Ventes reste un avoir : la lecture précise, jamais ne le retourne en facture", async () => {
    const id = await lueSansType("facture_vente", "avoir");
    assert.deepEqual(await typeDeLaPiece(id), {
      document_kind: "avoir",
      document_kind_statut: "a_confirmer",
      type_declare: "facture_vente",
    });
  });

  it("sans déclaration, le type lu monte sur la pièce comme avant", async () => {
    const id = await lueSansType(null, "facture_achat");
    assert.deepEqual(await typeDeLaPiece(id), {
      document_kind: "facture_achat",
      document_kind_statut: "a_confirmer",
      type_declare: null,
    });
  });

  /*
   * 24 décembre 2026 : l'import propose les types précis sous « Achats » et « Ventes ». Un avoir
   * ou un bon est rangé des deux côtés ; le dossier choisi dit lequel, quand la lecture ne le
   * prouve pas.
   */
  const coteDeclare = async (id: string) =>
    (
      await admin.query<{ cote_declare: string | null }>(
        `select cote_declare from capture.pieces where id = $1`,
        [id],
      )
    ).rows[0]!.cote_declare;

  /** Le côté où la société range la pièce, dans sa liste. */
  const rangee = async (id: string) => {
    const liste = (await pmeFait("capture.listAvecLecture", pme)) as {
      id: string;
      kind: string | null;
    }[];
    return liste.find((l) => l.id === id)?.kind ?? null;
  };

  it("« Ventes → Avoir » non prouvé par la lecture se range aux ventes, et le moteur le sait", async () => {
    const id = await lueSansType("avoir", null, "facture_vente");
    assert.equal(await coteDeclare(id), "facture_vente");
    assert.equal(await rangee(id), "facture_vente");
    const contexte = (await sousIdentiteDuServeur(dirigeant.id, (db) =>
      executerRpc(db, { depot: "capture", methode: "contexteLecture", args: [id] }, "serveur"),
    )) as { piece: { sens?: string; sensDeclare?: string } };
    assert.equal(contexte.piece.sens, undefined, "une déclaration n'est pas une décision");
    assert.equal(contexte.piece.sensDeclare, "vente");
    const p = (await pmeFait("office.propositionDePiece", id)) as { aCompleter?: string[] };
    assert.ok(!(p.aCompleter ?? []).includes("type"), JSON.stringify(p));
  });

  it("la lecture l'emporte sur le côté déclaré, et la déclaration reste écrite", async () => {
    const id = await lueSansType("avoir", "facture_achat", "facture_vente");
    assert.equal(await rangee(id), "facture_achat");
    assert.equal(await coteDeclare(id), "facture_vente");
  });

  it("un avoir déclaré reste un avoir quand la lecture n'en prouve que le côté", async () => {
    const id = await lueSansType("avoir", "facture_vente", "facture_vente");
    assert.deepEqual(await typeDeLaPiece(id), {
      document_kind: "avoir",
      document_kind_statut: "a_confirmer",
      type_declare: "avoir",
    });
    assert.equal(await rangee(id), "facture_vente");
    const { rows } = await admin.query<{ preuves: Record<string, unknown> }>(
      `select c -> 'preuves' as preuves
         from (select controles from capture.analyses where piece_id = $1
                order by created_at desc limit 1) a,
              jsonb_array_elements(a.controles) c
        where c ->> 'code' = 'nature_piece'`,
      [id],
    );
    // C'est cette preuve qui porte le signe de l'écriture (`proposition.ts`).
    assert.equal(rows[0]?.preuves["avoir"], true);
    assert.equal(rows[0]?.preuves["avoirDeclare"], true);
  });

  it("le côté ne s'écrit que pour un type rangé des deux côtés, et une seule fois", async () => {
    assert.equal(
      await coteDeclare(await lueSansType("facture_achat", null, "facture_vente")),
      null,
    );
    const id = await lueSansType("bon_livraison", null, "facture_vente");
    await sousIdentite(dirigeant.id, (db) =>
      db.query(`select public.capture_piece_declarer_le_cote($1, 'facture_achat')`, [id]),
    );
    assert.equal(await coteDeclare(id), "facture_vente");
    await assert.rejects(
      sousIdentite(dirigeant.id, (db) =>
        db.query(`select public.capture_piece_declarer_le_cote($1, 'autre')`, [id]),
      ),
      /refus\.precision\.sens_inconnu/,
    );
  });

  /*
   * 25 décembre 2026 : le rattrapage des pièces déjà importées touchait aussi les versions
   * remplacées, que la base gèle, et arrêtait le déploiement. L'instruction est lue dans la
   * migration et rejouée sur une société qui a une photo remplacée.
   */
  it("le rattrapage du type déclaré passe à côté d'une version remplacée", async () => {
    const migration = readFileSync(
      new URL(
        "../../../db/migrations/20261231673300_le_type_declare_a_l_import_n_est_plus_ecrase.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const rattrapage = /^update capture\.pieces p$[\s\S]*?;$/m.exec(migration)?.[0];
    assert.ok(rattrapage, "l'instruction de rattrapage est dans la migration");

    const ancienne = await lueSansType("facture_achat");
    // Comme avant la migration : le type déclaré n'est que dans la trace de la capture.
    const oublierLeType = (id: string) =>
      admin.query(`update capture.pieces set type_declare = null where id = $1`, [id]);
    await oublierLeType(ancienne);
    const { id: courante } = (await pmeFait("capture.enregistrer", {
      tenantId: pme,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-nouvelle-photo`,
      contentType: "application/pdf",
      pageCount: 1,
      documentKind: "facture_achat",
      remplace: ancienne,
    })) as { id: string };
    await oublierLeType(courante);

    await admin.query(rattrapage);
    assert.equal((await typeDeLaPiece(courante)).type_declare, "facture_achat");
    assert.equal((await typeDeLaPiece(ancienne)).type_declare, null);
  });
});
