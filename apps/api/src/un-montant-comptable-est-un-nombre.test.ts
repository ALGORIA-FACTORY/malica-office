/**
 * Un montant comptable est un nombre : « NaN » se refuse à l'entrée, pour une immobilisation
 * comme pour un stock, et le journal comme l'export de la société restent lisibles.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-montant-comptable-est-un-nombre.test.ts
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

describe("un montant comptable est un nombre", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let bien: { sorti: string; dote: string; deprecie: string };
  let article: string;
  let creerUnBien: (label: string, valeurBrute: string) => Promise<string>;

  before(async () => {
    s = await monterUneSociete(`nombre-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows: immo } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and code = 'transport_de_personnes' and valid_to is null`,
      [s.pack],
    );
    creerUnBien = (label, valeurBrute) =>
      s.fait("amel", "immo.createAsset", {
        tenantId: s.pme,
        entityId: null,
        categoryId: immo[0]!.id,
        label,
        miseEnService: "2025-01-01",
        valeurBrute,
        valeurResiduelle: "0",
        method: "lineaire",
        dureeAnnees: 4,
        coefficient: "1",
        devise: "TND",
        packVersionId: s.pack,
      }) as Promise<string>;
    bien = {
      sorti: await creerUnBien("À céder", "12000"),
      dote: await creerUnBien("À doter", "12000"),
      deprecie: await creerUnBien("À déprécier", "12000"),
    };
    await s.fait("expert", "immo.constaterDotation", {
      assetId: bien.sorti,
      exercice: 2025,
      months: 12,
      dotation: "3000",
      cumul: "3000",
      vnc: "9000",
      packVersionId: s.pack,
    });
    const { rows: stock } = await s.admin.query<{
      id: string;
      stock: string;
      variation: string;
    }>(
      `select id, account_stock as stock, account_variation as variation
         from ref.stock_categories where pack_version_id = $1 and code = 'marchandises' and valid_to is null`,
      [s.pack],
    );
    article = (await s.fait("amel", "stocks.createItem", {
      tenantId: s.pme,
      entityId: null,
      categoryId: stock[0]!.id,
      reference: "NOMBRE",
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

  const journal = () => s.fait("expert", "office.periodeLignes", s.pme, "2025-01-01", "2026-12-31");
  const exporter = () =>
    s.fait("expert", "exports.generer", s.cabinet, s.pme, "2025-01-01", "2026-12-31", "fec");

  it("le journal et l'export se lisent avant toute saisie douteuse", async () => {
    assert.equal(((await journal()) as unknown[]).length, 2);
    await exporter();
  });

  it("une dotation se refuse", () =>
    assert.rejects(
      s.fait("expert", "immo.constaterDotation", {
        assetId: bien.dote,
        exercice: 2025,
        months: 12,
        dotation: "NaN",
        cumul: "3000",
        vnc: "9000",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("une dépréciation se refuse", () =>
    assert.rejects(
      s.fait("expert", "immo.constaterDepreciation", {
        assetId: bien.deprecie,
        at: "2025-12-31",
        vnc: "9000",
        valeurRecouvrable: "4000",
        mouvement: "NaN",
        cumul: "5000",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("la TVA d'une cession se refuse", () =>
    assert.rejects(
      s.fait("expert", "immo.sortir", {
        assetId: bien.sorti,
        motif: "cede",
        at: "2026-03-15",
        exercice: 2026,
        mois: 3,
        dotation: "750",
        cumul: "3750",
        prixHt: "9000",
        tva: "NaN",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("la variation d'un inventaire se refuse", () =>
    assert.rejects(
      s.fait("expert", "stocks.constaterInventaire", {
        itemId: article,
        period: "2026-01",
        initial: "0",
        final: "400",
        variation: "NaN",
        packVersionId: s.pack,
        date: "2026-01-31",
      }),
      /refus\./,
    ));

  it("une dépréciation de stock se refuse", () =>
    assert.rejects(
      s.fait("expert", "stocks.constaterDepreciation", {
        itemId: article,
        at: "2026-01-31",
        valeurStock: "1000",
        valeurNette: "700",
        mouvement: "NaN",
        cumul: "300",
        packVersionId: s.pack,
      }),
      /refus\./,
    ));

  it("la valeur d'un bien se refuse", () =>
    assert.rejects(creerUnBien("Sans valeur lisible", "NaN"), /refus\./));

  it("la quantité et le coût d'un mouvement se refusent", async () => {
    const entree = (at: string, quantite: string, coutUnitaire: string) =>
      s.fait("expert", "stocks.addMouvement", {
        tenantId: s.pme,
        itemId: article,
        sens: "entree",
        at,
        quantite,
        coutUnitaire,
      });
    const [quantite, cout] = await Promise.allSettled([
      entree("2026-01-10", "NaN", "5"),
      entree("2026-01-11", "10", "NaN"),
    ]);
    assert.deepEqual([quantite.status, cout.status], ["rejected", "rejected"]);
  });

  it("le journal, l'export et les listes se lisent toujours après ces saisies", async () => {
    const lectures = {
      journal,
      export: exporter,
      biens: () => s.fait("expert", "immo.listAssets", s.pme),
      dotations: () => s.fait("expert", "immo.dotations", s.pme),
      mouvements: () => s.fait("expert", "stocks.mouvements", s.pme),
    };
    const pannes: string[] = [];
    for (const [nom, lire] of Object.entries(lectures))
      await lire().catch((e: Error) => pannes.push(`${nom} : ${e.message}`));
    assert.deepEqual(pannes, []);
  });

  it("la règle vaut aussi pour ce qui était déjà écrit", async () => {
    const { rows } = await s.admin.query<{ conname: string; convalidated: boolean }>(
      `select conname, convalidated from pg_constraint
        where conname in ('money_t_est_un_nombre', 'ecriture_lignes_origine_est_un_nombre',
                          'assets_coefficient_est_un_nombre', 'mouvements_quantite_est_un_nombre',
                          'mouvements_cout_unitaire_positif', 'fiches_cloture_existe')`,
    );
    assert.equal(rows.length, 6);
    assert.deepEqual(
      rows.filter((r) => !r.convalidated).map((r) => r.conname),
      [],
    );
  });
});
