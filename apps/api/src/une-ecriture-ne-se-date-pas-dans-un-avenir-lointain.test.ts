/**
 * Une écriture ne se date pas dans un avenir lointain : une année mal tapée (2062, 2099) se refuse,
 * au lieu de sortir sans un mot du journal, de la TVA et de l'export du mois. L'épreuve ne dit rien
 * d'une date en avance de quelques jours.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/une-ecriture-ne-se-date-pas-dans-un-avenir-lointain.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("une écriture ne se date pas dans un avenir lointain", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let amorti: string;
  let deprecie: string;
  let article: string;

  before(async () => {
    s = await monterUneSociete(`avenir-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows: immo } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and code = 'vehicules' and valid_to is null`,
      [s.pack],
    );
    // Un an de vie en 2025, doté en entier : seule la date de la sortie est en cause.
    const creer = (label: string) =>
      s.fait("amel", "immo.createAsset", {
        tenantId: s.pme,
        entityId: null,
        categoryId: immo[0]!.id,
        label,
        miseEnService: "2025-01-01",
        valeurBrute: "12000",
        valeurResiduelle: "0",
        method: "lineaire",
        dureeAnnees: 1,
        coefficient: "1",
        devise: "TND",
        packVersionId: s.pack,
      }) as Promise<string>;
    amorti = await creer("Amorti");
    deprecie = await creer("À déprécier");
    await s.fait("expert", "immo.constaterDotation", {
      assetId: amorti,
      exercice: 2025,
      months: 12,
      dotation: "12000",
      cumul: "12000",
      vnc: "0",
      packVersionId: s.pack,
    });
    const { rows: stock } = await s.admin.query<{
      id: string;
      stock: string;
      variation: string;
      provision: string;
    }>(
      `select id, account_stock as stock, account_variation as variation,
              account_provision as provision
         from ref.stock_categories where pack_version_id = $1 and code = 'marchandises'`,
      [s.pack],
    );
    // Le pack ouvre le 39 « à ventiler » : le compte de dépréciation se choisit au cabinet.
    await s.fait("expert", "parametrage.ouvrirCompte", {
      tenantId: s.cabinet,
      code: stock[0]!.provision,
      libelle: "Dépréciation des stocks de marchandises",
      parent: "39",
    });
    article = (await s.fait("amel", "stocks.createItem", {
      tenantId: s.pme,
      entityId: null,
      categoryId: stock[0]!.id,
      reference: "AVENIR",
      designation: "Article d'essai",
      unite: "u",
      methode: "cump",
      accountStock: stock[0]!.stock,
      accountVariation: stock[0]!.variation,
      devise: "TND",
      packVersionId: s.pack,
    })) as string;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  const forcer = async (date: string) => {
    const pieceId = await s.deposer("amel", "entite");
    await s.lire("amel", pieceId);
    await s.fait("amel", "collab.setPieceVis", pieceId, "partage");
    return s.fait("expert", "office.forcer", {
      pieceId,
      journal: "ACH",
      date,
      libelle: "Facture d'essai",
      typeDeDocument: "facture_achat",
      lignes: [
        { account_code: "601", libelle: "Achat", debit: "100.000", credit: "0", tax_code: "EXO" },
        {
          account_code: "401",
          libelle: "Fournisseur",
          debit: "0",
          credit: "100.000",
          tax_code: null,
        },
      ],
    });
  };

  it("l'écriture d'une pièce s'inscrit à une date passée", async () => {
    assert.ok(await forcer("2026-10-02"));
  });

  it("l'écriture d'une pièce se refuse en 2062", () =>
    assert.rejects(forcer("2062-10-02"), /refus\./));

  it("la sortie d'un bien se refuse en 2099", () =>
    assert.rejects(
      s.fait("expert", "immo.sortir", {
        assetId: amorti,
        motif: "cede",
        at: "2099-01-01",
        exercice: 2099,
        mois: 0,
        dotation: "0",
        cumul: "12000",
        prixHt: "1000",
        tva: "0",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("la dépréciation d'un bien se refuse en 2099", () =>
    assert.rejects(
      s.fait("expert", "immo.constaterDepreciation", {
        assetId: deprecie,
        at: "2099-01-01",
        vnc: "12000",
        valeurRecouvrable: "4000",
        mouvement: "8000",
        cumul: "8000",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("la dépréciation d'un stock se refuse en 2099", () =>
    assert.rejects(
      s.fait("expert", "stocks.constaterDepreciation", {
        itemId: article,
        at: "2099-01-01",
        valeurStock: "1000",
        valeurNette: "700",
        mouvement: "300",
        cumul: "300",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("l'inventaire d'un stock se refuse en 2099", () =>
    assert.rejects(
      s.fait("expert", "stocks.constaterInventaire", {
        itemId: article,
        period: "2099-01",
        initial: "0",
        final: "400",
        variation: "400",
        packVersionId: s.pack,
        date: "2099-01-31",
      }),
      /refus\./,
    ));
});
