/**
 * Le compte de stock porte la valeur du stock, quel que soit l'ordre des mois constatés et ce que
 * l'écran a pu lire : un mois ancien ou un stock de départ oublié ne comptent rien deux fois, une
 * perte ne s'inscrit qu'une fois, et la variation d'un mois tombe dans son année.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/le-stock-ne-se-compte-qu-une-fois.test.ts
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

describe("le stock ne se compte qu'une fois", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let categorie: { id: string; stock: string; variation: string; provision: string };

  const creer = (reference: string) =>
    s.fait("amel", "stocks.createItem", {
      tenantId: s.pme,
      entityId: null,
      categoryId: categorie.id,
      reference,
      designation: `Article ${reference}`,
      unite: "u",
      methode: "cump",
      accountStock: categorie.stock,
      accountVariation: categorie.variation,
      devise: "TND",
      packVersionId: s.pack,
    }) as Promise<string>;

  const entree = (itemId: string, at: string, quantite: string, coutUnitaire: string) =>
    s.fait("expert", "stocks.addMouvement", {
      tenantId: s.pme,
      itemId,
      sens: "entree",
      at,
      quantite,
      coutUnitaire,
    });

  const constater = (
    itemId: string,
    period: string,
    v: { initial: string; final: string; variation: string },
    date: string,
  ) =>
    s.fait("expert", "stocks.constaterInventaire", {
      itemId,
      period,
      ...v,
      packVersionId: s.pack,
      date,
    });

  /** Le geste est inscrit, ou refusé par une règle nommée : jamais une panne. */
  const inscritOuRefuse = async (geste: Promise<unknown>) => {
    try {
      await geste;
    } catch (e) {
      assert.match((e as Error).message, /refus\./, "un refus nommé, pas une panne");
    }
  };

  /** Le solde d'un compte pour un article, depuis les écritures de ses constats. */
  const solde = async (itemId: string, compte: string) => {
    const { rows } = await s.admin.query<{ solde: string }>(
      `select coalesce(sum(l.debit - l.credit), 0) as solde
         from (select item_id, ecriture_id from stocks.inventaires
               union select item_id, ecriture_id from stocks.depreciations) f
         join socle.ecriture_lignes l on l.ecriture_id = f.ecriture_id
        where f.item_id = $1 and l.account_code = $2`,
      [itemId, compte],
    );
    return Number(rows[0]!.solde);
  };

  before(async () => {
    s = await monterUneSociete(`livres-stock-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows } = await s.admin.query<typeof categorie>(
      `select id, account_stock as stock, account_variation as variation,
              account_provision as provision
         from ref.stock_categories where pack_version_id = $1 and code = 'marchandises' and valid_to is null`,
      [s.pack],
    );
    categorie = rows[0]!;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("deux mois constatés dans l'ordre portent le stock final", async () => {
    const article = await creer("ORDRE");
    await entree(article, "2026-01-10", "4", "100");
    await entree(article, "2026-02-10", "6", "100");
    const janvier = { initial: "0.000", final: "400.000", variation: "400.000" };
    const fevrier = { initial: "400.000", final: "1000.000", variation: "600.000" };
    await constater(article, "2026-01", janvier, "2026-01-31");
    await constater(article, "2026-02", fevrier, "2026-02-28");
    assert.equal(await solde(article, categorie.stock), 1000);
  });

  it("un mois ancien constaté après un mois plus récent ne compte pas le stock deux fois", async () => {
    const article = await creer("ANCIEN");
    await entree(article, "2026-01-10", "4", "100");
    await entree(article, "2026-02-10", "6", "100");
    const fevrier = { initial: "0.000", final: "1000.000", variation: "1000.000" };
    const janvier = { initial: "0.000", final: "400.000", variation: "400.000" };
    await constater(article, "2026-02", fevrier, "2026-02-28");
    await inscritOuRefuse(constater(article, "2026-01", janvier, "2026-01-31"));
    assert.equal(await solde(article, categorie.stock), 1000);
  });

  it("un stock de départ oublié par l'appel ne compte pas le stock deux fois", async () => {
    const article = await creer("DEPART");
    await entree(article, "2026-01-10", "4", "100");
    await entree(article, "2026-02-10", "6", "100");
    const janvier = { initial: "0.000", final: "400.000", variation: "400.000" };
    await constater(article, "2026-01", janvier, "2026-01-31");
    // Un écran qui n'a pas pu lire janvier envoie un départ à zéro.
    const sansJanvier = { initial: "0.000", final: "1000.000", variation: "1000.000" };
    await inscritOuRefuse(constater(article, "2026-02", sansJanvier, "2026-02-28"));
    const porte = await solde(article, categorie.stock);
    assert.ok(porte <= 1000, `le compte de stock porte ${porte} pour un stock de 1000`);
  });

  it("une perte de stock déjà constatée ne s'inscrit pas une seconde fois", async () => {
    const article = await creer("PERTE");
    await entree(article, "2026-01-10", "10", "100");
    // 1 000 au coût, 700 de valeur nette : 300 de perte, rien n'a bougé un mois plus tard.
    const perte = (at: string) =>
      s.fait("expert", "stocks.constaterDepreciation", {
        itemId: article,
        at,
        valeurStock: "1000.000",
        valeurNette: "700.000",
        mouvement: "300.000",
        cumul: "300.000",
        packVersionId: s.pack,
      });
    await perte("2026-01-31");
    assert.equal(await solde(article, categorie.provision), -300, "la première est inscrite");
    await inscritOuRefuse(perte("2026-02-28"));
    assert.equal(await solde(article, categorie.provision), -300);
  });

  it("les règles refusées portent leur nom : mois ancien, écran périmé, date de la perte", async () => {
    const article = await creer("NOMS");
    await entree(article, "2026-01-10", "4", "100");
    const fevrier = { initial: "0.000", final: "400.000", variation: "400.000" };
    await constater(article, "2026-02", fevrier, "2026-02-28");
    await assert.rejects(
      constater(article, "2026-01", fevrier, "2026-01-31"),
      /refus\.stocks\.periode_anterieure/,
    );
    await assert.rejects(
      constater(article, "2026-03", { ...fevrier, final: "900.000" }, "2026-03-31"),
      /refus\.livres\.calcul_perime/,
    );
    await assert.rejects(
      constater(article, "2026-03", fevrier, "2026-04-01"),
      /refus\.stocks\.date_hors_periode/,
    );
    const perte = (at: string, valeurNette: string, mouvement: string, cumul: string) =>
      s.fait("expert", "stocks.constaterDepreciation", {
        itemId: article,
        at,
        valeurStock: "400.000",
        valeurNette,
        mouvement,
        cumul,
        packVersionId: s.pack,
      });
    await perte("2026-02-28", "300.000", "100.000", "100.000");
    await assert.rejects(
      perte("2026-02-28", "250.000", "50.000", "150.000"),
      /refus\.stocks\.depreciation_anterieure/,
    );
    await perte("2026-03-31", "350.000", "-50.000", "50.000");
    assert.equal(await solde(article, categorie.provision), -50);
  });

  it("chaque catégorie déprécie sur ses comptes, ouverts dans le plan livré", async () => {
    const { rows } = await s.admin.query<{ code: string; comptes: string[]; ouverts: number }>(
      `select c.code, array[c.account_provision, c.account_provision_dotation,
                            c.account_provision_reprise] as comptes,
              (select count(*)::int from ref.accounts a where a.pack_version_id = c.pack_version_id
                and a.account_code in (c.account_provision, c.account_provision_dotation,
                                       c.account_provision_reprise)) as ouverts
         from ref.stock_categories c
        where c.pack_version_id = $1 and c.valid_to is null order by c.account_provision`,
      [s.pack],
    );
    assert.deepEqual(
      rows.map((c) => [...c.comptes, c.ouverts]),
      ["391", "392", "393", "395", "397"].map((c) => [c, "68173", "78173", 3]),
    );
  });

  it("un article d'avant la nouvelle version de sa catégorie déprécie sur les comptes du jour", async () => {
    const article = await creer("ANCIENNE");
    await s.admin.query(
      `update stocks.items set category_id = (select id from ref.stock_categories
         where pack_version_id = $2 and code = 'marchandises' and valid_to is not null)
        where id = $1`,
      [article, s.pack],
    );
    await s.fait("expert", "stocks.constaterDepreciation", {
      itemId: article,
      at: "2026-01-31",
      valeurStock: "1000.000",
      valeurNette: "700.000",
      mouvement: "300.000",
      cumul: "300.000",
      packVersionId: s.pack,
    });
    assert.equal(await solde(article, "68173"), 300);
    // La fiche et la liste des catégories parlent de la même version.
    const articles = (await s.fait("expert", "stocks.listItems", s.pme)) as {
      id: string;
      categoryId: string;
    }[];
    const offertes = (await s.fait("expert", "stocks.categories", s.pack)) as { id: string }[];
    assert.equal(articles.find((a) => a.id === article)!.categoryId, categorie.id);
    assert.deepEqual([offertes.length, offertes.some((c) => c.id === categorie.id)], [5, true]);
  });

  it("la variation d'un mois ne s'inscrit pas dans une autre année", async () => {
    const article = await creer("ANNEE");
    await entree(article, "2025-03-10", "4", "100");
    const mars = { initial: "0.000", final: "400.000", variation: "400.000" };
    await assert.rejects(constater(article, "2025-03", mars, "2026-05-01"), /refus\./);
  });

  it("un coût d'achat négatif ne s'inscrit pas", async () => {
    const article = await creer("NEGATIF");
    await assert.rejects(entree(article, "2026-01-10", "10", "-5"), /refus\./);
  });
});
