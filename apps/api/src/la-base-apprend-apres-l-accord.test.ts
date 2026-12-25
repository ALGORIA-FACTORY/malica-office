/**
 * La base apprend après l'accord du comptable, et seulement après (9 décembre 2026).
 *
 * « C'est juste » valide la case tout de suite ; la pièce n'enseigne rien à la lecture tant que
 * le cabinet n'a pas validé son écriture. À la validation, elle devient UN exemple du format de
 * son émetteur (`fabrique.exemples`) : des positions dans le plan de jetons, jamais des valeurs
 * (R2). Au seuil réglé en base, la fabrique propose un lecteur pour ce format.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/la-base-apprend-apres-l-accord.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { BASE_CONFIGUREE, monterUneSociete, type SocieteDEssai } from "./circuit-d-essai.ts";
import { fabrique } from "./depots/fabrique.ts";
import { RECETTE_FACTURE_A } from "./fabrique/interprete-recettes-synthetiques.ts";
import { fermerLePool, sousIdentiteDuServeur } from "./db.ts";
import { executerRpc } from "./rpc.ts";
import { ARTICLES_D_ESSAI, lecture as lectureDEssai } from "./scan/lecture-d-essai.ts";

interface Exemple {
  signature_cle: string;
  provenance: string;
  qualification: string;
  usage: string;
  attendu: {
    champs: Record<string, { page: number; ordinal: number; ordinalEnd?: number }>;
    droits: Record<string, { page: number; ordinal: number; ordinalEnd?: number }>;
    codes_de_taux: string[];
  };
}

describe("la base apprend après l'accord du comptable", { skip: !BASE_CONFIGUREE }, () => {
  const marque = `apprend-${Date.now()}`;
  let s: SocieteDEssai;
  let n = 0;
  let mfDuDossier = "";

  before(async () => {
    s = await monterUneSociete(marque);
    mfDuDossier = (
      await s.admin.query<{ legal_id: string }>(
        `select legal_id from identity.organizations where id = $1`,
        [s.pme],
      )
    ).rows[0]!.legal_id;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  /** Une facture d'achat lue, rangée dans la société : pas encore transmise. */
  const lue = async (opts: Parameters<typeof lectureDEssai>[0] = {}, sansTaux = false) => {
    n += 1;
    const l = lectureDEssai({ clientMf: mfDuDossier, numero: `APPREND-${n}`, ...opts });
    const p = (await s.fait("amel", "capture.enregistrer", {
      tenantId: s.pme,
      source: "pdf",
      vis: "entite",
      idempotencyKey: `${marque}-${n}`,
      contentType: "application/pdf",
      pageCount: 1,
    })) as { id: string };
    await sousIdentiteDuServeur(s.gens.amel.id, (db) =>
      executerRpc(
        db,
        {
          depot: "capture",
          methode: "persisterLecture",
          args: [
            {
              pieceId: p.id,
              packId: s.pack,
              tokens: l.tokens,
              contract: "extract.v1",
              extract: sansTaux ? { ...l.extract, lines: [] } : l.extract,
              citations: l.citations,
              flags: [],
              articles: ARTICLES_D_ESSAI,
              documentKind: "facture_achat",
              documentDate: l.extract.document_date,
              mode: "pdf-text",
              confianceParChamp: { "totals.ttc": 0.95 },
            },
          ],
        },
        "serveur",
      ),
    );
    await s.fait("amel", "capture.analyser", p.id);
    return p.id;
  };
  const transmettre = (id: string) => s.fait("amel", "collab.setPieceVis", id, "partage");
  const valider = async (id: string) => {
    const p = (await s.fait("expert", "office.propositionDePiece", id)) as {
      ok: boolean;
      empreinte?: string;
      raison?: string;
    };
    assert.ok(p.ok, JSON.stringify(p));
    return s.fait("expert", "office.valider", id, p.empreinte ?? null);
  };
  const exemples = async (id: string) =>
    (
      await s.admin.query<Exemple>(
        `select signature_cle, provenance::text, qualification::text, usage::text, attendu
           from fabrique.exemples where piece_id = $1`,
        [id],
      )
    ).rows;
  const refus = async (geste: () => Promise<unknown>) => {
    try {
      await geste();
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  };
  const inscrireALaMain = (qui: "amel" | "expert", id: string) =>
    sousIdentiteDuServeur(s.gens[qui].id, (db) =>
      db.query(
        `select fabrique.exemple_de_l_accord($1, $2, 'validation_humaine', $3::jsonb, null)`,
        [
          id,
          "facture_achat:1234567BBM000",
          JSON.stringify({ champs: { "totals.ttc": { page: 1, ordinal: 11, ordinalEnd: 12 } } }),
        ],
      ),
    );

  it("une pièce confirmée puis transmise n'apprend rien avant la validation du cabinet", async () => {
    const id = await lue();
    await s.fait("amel", "capture.corrigerLeChamp", id, "totals.vat", "234.566");
    await transmettre(id);
    assert.deepEqual(await exemples(id), []);
    // Ni la société, ni le cabinet, ne peuvent l'inscrire avant l'accord.
    assert.match(
      (await refus(() => inscrireALaMain("expert", id))) ?? "",
      /refus\.apprentissage\.sans_accord/u,
    );
    assert.match(
      (await refus(() => inscrireALaMain("amel", id))) ?? "",
      /refus\.supervision\.reservee/u,
    );
  });

  it("à la validation, la pièce devient UN exemple de son format : des positions, aucune valeur", async () => {
    const id = await lue();
    await s.fait("amel", "capture.corrigerLeChamp", id, "totals.vat", "234.566");
    await transmettre(id);
    await valider(id);
    const [e, ...autres] = await exemples(id);
    assert.equal(autres.length, 0);
    assert.ok(e);
    assert.equal(e.signature_cle, "facture_achat:1234567BBM000");
    assert.equal(e.usage, "apprentissage");
    assert.equal(e.qualification, "designation_champ");
    assert.equal(e.provenance, "validation_humaine");
    // « C'est juste » sur la TVA : la citation de la lecture.
    assert.deepEqual(e.attendu.champs["totals.vat"], { page: 1, ordinal: 9 });
    const texte = JSON.stringify(e.attendu);
    for (const valeur of ["234", "1470", "FOURNISSEUR", "1234567"])
      assert.ok(!texte.includes(valeur), valeur);
    // Une seconde inscription de la même pièce ne double rien.
    const { rows } = await inscrireALaMain("expert", id);
    assert.equal((rows[0] as { exemple_de_l_accord: string | null }).exemple_de_l_accord, null);
    assert.equal((await exemples(id)).length, 1);
  });

  it("un montant corrigé apprend l'endroit qui imprime la valeur retenue", async () => {
    // Le solveur s'est trompé : l'extraction porte une base et un TTC faux, les jetons imprimés
    // sont justes. La personne retient les montants imprimés ; le moteur retrouve leurs jetons.
    const id = await lue({ solveurFaux: true });
    await s.fait("amel", "capture.corrigerLeChamp", id, "totals.base_ht", "1234.560");
    await s.fait("amel", "capture.corrigerLeChamp", id, "totals.ttc", "1470.126");
    await transmettre(id);
    await valider(id);
    const [e] = await exemples(id);
    assert.ok(e);
    assert.equal(e.provenance, "correction_humaine");
    assert.deepEqual(e.attendu.champs["totals.ttc"], { page: 1, ordinal: 11, ordinalEnd: 12 });
    assert.deepEqual(e.attendu.champs["totals.base_ht"], { page: 1, ordinal: 7, ordinalEnd: 8 });
  });

  it("au seuil réglé en base, la fabrique propose un lecteur pour ce format", async () => {
    const generations = async () =>
      (
        await s.admin.query(
          `select 1 from fabrique.travaux
            where tenant_id = $1 and nature = 'generation_recette' and signature_cle = $2`,
          [s.pme, "facture_achat:1234567BBM000"],
        )
      ).rows.length;
    const seuil = Number(
      (
        await s.admin.query<{ valeur: string }>(
          `select b.valeur::text as valeur from fabrique.bornes_de_generation($1) b
            where b.borne = 'pieces_min'`,
          [s.pme],
        )
      ).rows[0]!.valeur,
    );
    const appris = async () =>
      Number(
        (
          await s.admin.query<{ n: string }>(
            `select count(distinct piece_id)::text as n from fabrique.exemples
              where tenant_id = $1 and signature_cle = $2`,
            [s.pme, "facture_achat:1234567BBM000"],
          )
        ).rows[0]!.n,
      );
    while ((await appris()) < seuil - 1) {
      const id = await lue();
      await transmettre(id);
      await valider(id);
    }
    assert.equal(await generations(), 0);
    const id = await lue();
    await transmettre(id);
    await valider(id);
    assert.equal(await appris(), seuil);
    assert.equal(await generations(), 1);
  });

  it("le timbre, le FODEC et le code de taux s'apprennent de l'écriture validée", async () => {
    const id = await lue();
    await transmettre(id);
    await valider(id);
    const [e] = await exemples(id);
    assert.ok(e);
    assert.deepEqual(e.attendu.droits, { DROIT_TIMBRE: { page: 1, ordinal: 10 } });
    assert.deepEqual(e.attendu.codes_de_taux, ["TVA19"]);

    // Le FODEC d'un achat rejoint la charge par défaut : l'écriture le garde sous son libellé.
    const deux = await lue({
      ht: ["1", "234,600"],
      fodec: "12,346",
      tva: "236,920",
      ttc: ["1", "484,866"],
    });
    await transmettre(deux);
    await valider(deux);
    const [f] = await exemples(deux);
    assert.ok(f);
    assert.deepEqual(f.attendu.droits, {
      DROIT_TIMBRE: { page: 1, ordinal: 10 },
      FODEC: { page: 1, ordinal: 13 },
    });
  });

  it("une facture sans TVA garde le code que le jugement a retenu", async () => {
    // Une TVA nulle n'a pas de ligne : l'écriture ne porte aucun code de taux.
    const id = await lue({ tva: "0,000", ttc: ["1", "235,560"] }, true);
    await s.fait("amel", "capture.corrigerLeChamp", id, "totals.tax_code", "EXO");
    await transmettre(id);
    await valider(id);
    const [e] = await exemples(id);
    assert.deepEqual(e?.attendu.codes_de_taux, ["EXO"]);
  });

  it("une pièce observée puis validée mesure la recette ; ses propres exemples, jamais", async () => {
    const [apprise, observee] = [await lue(), await lue()];
    for (const id of [apprise, observee]) {
      await transmettre(id);
      await valider(id);
    }
    const dEntrainement = (
      await s.admin.query<{ id: string }>(`select id from fabrique.exemples where piece_id = $1`, [
        apprise,
      ])
    ).rows[0]!.id;
    const evaluation = await sousIdentiteDuServeur(s.gens.amel.id, async (db) => {
      const v = await fabrique.inscrireUneCandidate(db, {
        tenantId: s.pme,
        libelle: marque,
        signatureCle: `observee-${marque}`,
        portee: "organisation",
        definition: RECETTE_FACTURE_A,
        empreinte: "d".repeat(64),
        provenance: {},
        exemples: [dEntrainement],
        motif: "épreuve",
      });
      const ombre = (pieceId: string, comparaison?: Record<string, string>) =>
        fabrique.inscrireExecution(db, {
          tenantId: s.pme,
          recetteVersionId: v.versionId,
          pieceId,
          issue: "designation",
          comparaison,
        });
      // Une exécution pour de bon ne nourrit pas l'évaluation ; une ombre sur un exemple
      // d'apprentissage non plus.
      await ombre(observee);
      await ombre(apprise, { "totals.ttc": "accord" });
      const avant = await fabrique.evaluerUneVersion(db, s.pme, v.versionId);
      assert.equal(avant.exemplesComptes, 0);
      await ombre(observee, { "totals.ttc": "accord" });
      return fabrique.evaluerUneVersion(db, s.pme, v.versionId);
    });
    assert.equal(evaluation.exemplesComptes, 1);
    assert.deepEqual(evaluation.absentes, []);
    // Le timbre appris de l'écriture compte parmi les montants attendus.
    assert.ok(evaluation.ecarts.some((x) => x.champ === "other_charges[DROIT_TIMBRE].amount"));
  });

  it("un nom que l'OCR a mal lu d'une lettre apprend l'endroit que la lecture avait cité", async () => {
    const id = await lue();
    await s.fait("amel", "capture.corrigerLeChamp", id, "issuer", "FOURNISSEURS SA");
    await transmettre(id);
    await valider(id);
    const [e] = await exemples(id);
    assert.ok(e);
    assert.equal(e.provenance, "correction_humaine");
    assert.deepEqual(e.attendu.champs["issuer"], { page: 1, ordinal: 1, ordinalEnd: 2 });
    assert.ok(!JSON.stringify(e.attendu).includes("FOURNISSEUR"), "aucune valeur");
  });
});
