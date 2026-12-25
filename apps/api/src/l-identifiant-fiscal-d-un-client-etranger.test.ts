/**
 * L'identifiant fiscal d'un client étranger (migration 20261231685000), de bout en bout, en base,
 * sous de vrais comptes : lu, il montre son pays selon sa forme ; dit au crayon (« PAYS:ID »), il
 * l'emporte ; un matricule tunisien n'entre jamais par cette porte ; un pays sans forme connue
 * garde l'identifiant tel qu'il est écrit. Identifiants FICTIFS.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/l-identifiant-fiscal-d-un-client-etranger.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { IdentifiantEtranger } from "@malica/socle/ports/repositories";
import pg from "pg";

import { creerCompte, type Utilisateur } from "./auth.ts";
import { fermerLePool, sousIdentite, sousIdentiteDuServeur } from "./db.ts";
import { matriculeDEssai } from "./matricule-d-essai.ts";
import { executerRpc } from "./rpc.ts";
import { JOUR_D_ESSAI, lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

const BASE_CONFIGUREE = Boolean(
  process.env["DATABASE_URL"] && process.env["JWT_SECRET"] && process.env["DATABASE_URL_ADMIN"],
);
const CHAMP = "references.identifiant_fiscal_client";

describe("l'identifiant fiscal d'un client étranger", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `id-etranger-${Date.now()}`;
  const mfDossier = matriculeDEssai("A", "M");
  const admin = new pg.Pool({ connectionString: process.env["DATABASE_URL_ADMIN"] });
  let dirigeant: Utilisateur;
  let pme = "";
  let packId = "";
  let n = 0;

  const rpc = (methode: string, ...args: unknown[]) => {
    const [depot, nom] = methode.split(".") as [string, string];
    return sousIdentite(dirigeant.id, (db) => executerRpc(db, { depot, methode: nom, args }));
  };
  const identifiant = async (id: string) =>
    ((await rpc("capture.dossier", id)) as { identifiantEtranger: IdentifiantEtranger | null })
      .identifiantEtranger;
  const dire = (id: string, valeur: string) => rpc("capture.corrigerLeChamp", id, CHAMP, valeur);

  /** Une vente lue ; `lu` : l'identifiant étranger que la lecture a rendu. */
  const lue = async (lu?: string) => {
    n += 1;
    const l = lectureDEssai({ ht: ["1", "000,00"], tva: "0,00", ttc: ["1", "000,00"] });
    const p = (await rpc("capture.enregistrer", {
      tenantId: pme,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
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
              tokens: l.tokens,
              contract: "extract.v1",
              extract: {
                ...l.extract,
                references: {
                  ...(l.extract as { references?: Record<string, string> }).references,
                  matricule_fiscal: mfDossier,
                  matricule_fiscal_client: undefined,
                  ...(lu ? { identifiant_fiscal_client: lu } : {}),
                },
              },
              citations: l.citations,
              flags: [],
              articles: [],
              documentKind: "facture_vente",
              documentDate: JOUR_D_ESSAI,
              mode: "pdf-text",
              confianceParChamp: {},
            },
          ],
        },
        "serveur",
      ),
    );
    return p.id;
  };

  before(async () => {
    const d = await creerCompte(`dirigeant-${marque}@essai.local`, "MotDePasseTresLong2026!");
    assert.ok(d);
    dirigeant = d;
    pme = await sousIdentite(dirigeant.id, async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `select public.create_organization('pme', $1, 'mandate', $2, 'TN', 'TND') as id`,
        [`PME D'ESSAI ${marque}`, mfDossier],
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
        [pme],
      );
    } finally {
      await admin.end();
      await fermerLePool();
    }
  });

  it("lu : le pays vient de la forme, et rien ne le dit saisi", async () => {
    const id = await lue("FR00123456789");
    assert.deepEqual(await identifiant(id), {
      pays: "FR",
      valeur: "FR00123456789",
      champ: CHAMP,
      dit: false,
    });
  });

  it("lu avec son libellé : seul l'identifiant se rend, sans pays s'il n'a pas de forme connue", async () => {
    const id = await lue("VAT:FR 00 123 456 789");
    assert.deepEqual(await identifiant(id), {
      pays: "FR",
      valeur: "FR00123456789",
      champ: CHAMP,
      dit: false,
    });
    const autre = await lue("NINEA 0012345");
    assert.deepEqual(await identifiant(autre), {
      pays: null,
      valeur: "NINEA 0012345",
      champ: CHAMP,
      dit: false,
    });
  });

  it("dit au crayon, il l'emporte sur la lecture ; sa forme dit son pays", async () => {
    const id = await lue("FR00123456789");
    await dire(id, "DE 123456789");
    assert.deepEqual(await identifiant(id), {
      pays: "DE",
      valeur: "DE 123456789",
      champ: CHAMP,
      dit: true,
    });
  });

  it("un pays sans forme connue, ou une forme non reconnue pour le pays dit : gardé tel quel", async () => {
    const id = await lue();
    assert.equal(await identifiant(id), null);
    await dire(id, "sn: 0012345 2G3");
    assert.deepEqual(await identifiant(id), {
      pays: "SN",
      valeur: "0012345 2G3",
      champ: CHAMP,
      dit: true,
    });
    await dire(id, "FR:AB12");
    assert.equal((await identifiant(id))?.valeur, "AB12");
  });

  it("refusé : un matricule tunisien, le pays du dossier, un identifiant sans pays lisible", async () => {
    const id = await lue();
    await assert.rejects(dire(id, mfDossier), /identifiant_du_dossier/u);
    await assert.rejects(dire(id, "TN:123"), /identifiant_du_dossier/u);
    await assert.rejects(dire(id, "AB-778812"), /identifiant_pays_requis/u);
    await assert.rejects(dire(id, "FR:  "), /identifiant_vide/u);
    assert.equal(await identifiant(id), null);
  });

  it("les pays proposés : ceux dont la forme est connue, et ceux des indicatifs", async () => {
    const pays = (await rpc("referentiel.paysDesIdentifiantsFiscaux")) as Array<{
      pays: string;
      formeConnue: boolean;
    }>;
    assert.deepEqual(
      pays.filter((p) => ["FR", "SN"].includes(p.pays)),
      [
        { pays: "FR", formeConnue: true },
        { pays: "SN", formeConnue: false },
      ],
    );
  });
});
