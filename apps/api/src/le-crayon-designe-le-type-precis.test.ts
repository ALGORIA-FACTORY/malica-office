/**
 * Le crayon désigne le type PRÉCIS (dirigeant, 9 décembre 2026, 23 h 35).
 *
 * Un chèque, une déclaration en douane, une vignette n'impriment pas de titre qui les distingue :
 * la personne les choisit au crayon. La porte inscrit la grille, le type de la pièce suit (mêmes
 * refus que le type), et l'écran de la pièce devient celui de la grille choisie. Un type choisi
 * ensuite défait la grille.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-crayon-designe-le-type-precis.test.ts
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { fermerLePool, sousIdentite } from "./db.ts";
import { executerRpc } from "./rpc.ts";
import { personnesDEssai } from "./personne-d-essai.ts";

const ADMIN = process.env["DATABASE_URL_ADMIN"];
const BASE_CONFIGUREE = Boolean(process.env["DATABASE_URL"] && ADMIN);

describe("le crayon désigne le type précis", { skip: !BASE_CONFIGUREE }, () => {
  const admin = new pg.Pool({ connectionString: ADMIN, max: 2 });
  const marque = `precis-${Date.now()}`;
  const dirigeant = randomUUID();
  let tenant = "";
  let piece = "";

  const rpc = (depot: string, methode: string, args: unknown[]) =>
    sousIdentite(dirigeant, (db) => executerRpc(db, { depot, methode, args }));
  const preciser = (champ: string, valeur: string) =>
    rpc("capture", "preciser", [piece, champ, valeur]) as Promise<{ valeur: string }>;
  const typeDeLaPiece = async () =>
    (
      await admin.query<{ document_kind: string | null }>(
        `select document_kind from capture.pieces where id = $1`,
        [piece],
      )
    ).rows[0]?.document_kind;
  const grilleDeLEcran = async () =>
    ((await rpc("capture", "vueDeLaLecture", [piece])) as { grille: string } | null)?.grille ??
    null;

  before(async () => {
    const org = await admin.query<{ id: string }>(
      `insert into identity.organizations (kind, name, jurisdiction, currency)
       values ('pme', $1, 'TN', 'TND') returning id`,
      [`Précis ${marque}`],
    );
    tenant = org.rows[0]!.id;
    await personnesDEssai(admin, dirigeant);
    await admin.query(
      `insert into identity.memberships (tenant_id, user_id, role) values ($1, $2, 'dirigeant')`,
      [tenant, dirigeant],
    );
    const r = await admin.query<{ id: string }>(
      `insert into capture.pieces (tenant_id, vis, source, storage_path, idempotency_key, created_by)
       values ($1, 'entite', 'photo', 'essai/rien', $2, $3) returning id`,
      [tenant, `${marque}-${randomUUID()}`, dirigeant],
    );
    piece = r.rows[0]!.id;
  });

  after(async () => {
    await admin.query(
      `update identity.organizations
          set archived_at = now(), archived_reason = 'fixture de test automatisé'
        where id = $1`,
      [tenant],
    );
    await admin.end();
    await fermerLePool();
  });

  it("le référentiel propose chaque grille qui a son écran, sous un type que la porte accepte", async () => {
    const grilles = (await rpc("referentiel", "grillesAuCrayon", [])) as {
      grille: string;
      type: string;
    }[];
    const codes = grilles.map((g) => g.grille);
    for (const g of [
      "cheque",
      "ticket_tpe",
      "declaration_douane_import",
      "declaration_douane_export",
      "document_dedouanement",
      "quittance_paiement",
      "recepisse_quittance_cnss",
      "vignette",
      "contrat_acquisition_immobilisation",
    ])
      assert.ok(codes.includes(g), `${g} se choisit au crayon`);
    assert.ok(!codes.includes("sans_grille"), "la grille réservée ne se choisit pas");
    assert.equal(new Set(codes).size, codes.length, "une grille, une seule fois");
  });

  it("choisir « Chèque » inscrit la grille, et le type de la pièce suit", async () => {
    const r = await preciser("grille", "cheque");
    assert.equal(r.valeur, "cheque");
    assert.equal(await typeDeLaPiece(), "justificatif_paiement");
    assert.equal(await grilleDeLEcran(), "cheque");
  });

  it("un autre type précis du même type remplace le premier", async () => {
    await preciser("grille", "declaration_douane_export");
    assert.equal(await typeDeLaPiece(), "document_fiscal_social");
    assert.equal(await grilleDeLEcran(), "declaration_douane_export");
    await preciser("grille", "declaration_douane_import");
    assert.equal(await grilleDeLEcran(), "declaration_douane_import");
  });

  it("un type choisi ensuite défait la grille", async () => {
    await preciser("document_kind", "releve_bancaire");
    assert.equal(await typeDeLaPiece(), "releve_bancaire");
    assert.notEqual(await grilleDeLEcran(), "declaration_douane_import");
  });

  it("une grille inconnue ou réservée est refusée", async () => {
    for (const g of ["n_existe_pas", "sans_grille"])
      await assert.rejects(preciser("grille", g), /grille_non_proposee/);
  });
});
