/**
 * Les livres d'une immobilisation restent justes, quel que soit l'écran qui les alimente : une
 * perte ne s'inscrit qu'une fois, un bien sorti ne se déprécie plus, amortissements et
 * dépréciation ne dépassent pas ensemble la valeur du bien, et une sortie refusée dit la vraie
 * raison.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/les-immobilisations-ne-se-comptent-qu-une-fois.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { ecritureDeSortie } from "@malica/socle/engines/immo/ecritures";
import type { ComptesDuBien } from "@malica/socle/ports/repositories";

import {
  BASE_CONFIGUREE,
  monterUneSociete,
  saisirLaClotureDEssai,
  type SocieteDEssai,
} from "./circuit-d-essai.ts";
import { fermerLePool } from "./db.ts";

describe("les livres d'une immobilisation restent justes", { skip: !BASE_CONFIGUREE }, () => {
  let s: SocieteDEssai;
  let categorie: string;

  // 12 000 sur 4 ans, au linéaire : 3 000 par an.
  const creer = (label: string, miseEnService: string) =>
    s.fait("amel", "immo.createAsset", {
      tenantId: s.pme,
      entityId: null,
      categoryId: categorie,
      label,
      miseEnService,
      valeurBrute: "12000.000",
      valeurResiduelle: "0.000",
      method: "lineaire",
      dureeAnnees: 4,
      coefficient: "1.0000",
      devise: "TND",
      packVersionId: s.pack,
    }) as Promise<string>;

  const doter = (assetId: string, exercice: number, dotation: string, cumul: string, vnc: string) =>
    s.fait("expert", "immo.constaterDotation", {
      assetId,
      exercice,
      months: 12,
      dotation,
      cumul,
      vnc,
      packVersionId: s.pack,
    });

  const deprecier = (
    assetId: string,
    at: string,
    v: { vnc: string; recouvrable: string; mouvement: string; cumul: string },
    note: string | null = "Panne du moteur, devis de réparation",
  ) =>
    s.fait("expert", "immo.constaterDepreciation", {
      assetId,
      at,
      vnc: v.vnc,
      valeurRecouvrable: v.recouvrable,
      mouvement: v.mouvement,
      cumul: v.cumul,
      packVersionId: s.pack,
      note,
    });

  const sortir = (
    assetId: string,
    at: string,
    plan: { mois: number; dotation: string; cumul: string },
    motif: "cede" | "rebute" = "rebute",
    prixHt = "0",
  ) =>
    s.fait("expert", "immo.sortir", {
      assetId,
      motif,
      at,
      exercice: Number(at.slice(0, 4)),
      ...plan,
      prixHt,
      tva: "0",
      packVersionId: s.pack,
    });

  /** Le geste est inscrit, ou refusé par une règle nommée : jamais une panne. */
  const inscritOuRefuse = async (geste: Promise<unknown>) => {
    try {
      await geste;
      return null;
    } catch (e) {
      const message = (e as Error).message;
      assert.match(message, /refus\./, "un refus nommé, pas une panne");
      return message;
    }
  };

  /** Ce que le grand livre porte pour un bien : amortissements et dépréciation, en solde créditeur. */
  const auGrandLivre = async (assetId: string) => {
    const { rows } = await s.admin.query<{ amort: string; deprec: string }>(
      `select coalesce(sum(l.credit - l.debit) filter (where l.account_code = c.account_amort), 0)
                as amort,
              coalesce(sum(l.credit - l.debit) filter (where l.account_code = c.account_deprec), 0)
                as deprec
         from immo.assets a
         join ref.immo_categories c on c.id = a.category_id
         join (select asset_id, ecriture_id from immo.dotations
               union select asset_id, ecriture_id from immo.depreciations) f on f.asset_id = a.id
         join socle.ecriture_lignes l on l.ecriture_id = f.ecriture_id
        where a.id = $1`,
      [assetId],
    );
    return { amort: Number(rows[0]!.amort), deprec: Number(rows[0]!.deprec) };
  };

  before(async () => {
    s = await monterUneSociete(`livres-immo-${Date.now()}`);
    await saisirLaClotureDEssai(s.admin, s.pme, s.gens.amel.id, "12-31");
    const { rows } = await s.admin.query<{ id: string }>(
      `select id from ref.immo_categories
        where pack_version_id = $1 and code = 'transport_de_personnes' and valid_to is null`,
      [s.pack],
    );
    categorie = rows[0]!.id;
  });

  after(async () => {
    try {
      await s?.fermer();
    } finally {
      await fermerLePool();
    }
  });

  it("une perte déjà constatée ne s'inscrit pas une seconde fois, même si l'appel ignore le cumul", async () => {
    const bien = await creer("Perte unique", "2025-01-01");
    await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    // Au 31 décembre 2025 : 9 000 nets, 4 000 recouvrables, 5 000 de perte.
    const perte = { vnc: "9000.000", recouvrable: "4000.000", mouvement: "5000.000" };
    await deprecier(bien, "2025-12-31", { ...perte, cumul: "5000.000" });
    assert.equal((await auGrandLivre(bien)).deprec, 5000, "la première est inscrite");

    // Même jour, même valeur recouvrable, un écran qui n'a pas lu la première : rien à ajouter.
    await inscritOuRefuse(deprecier(bien, "2025-12-31", { ...perte, cumul: "5000.000" }));
    assert.equal((await auGrandLivre(bien)).deprec, 5000);
  });

  it("un bien sorti du bilan ne se déprécie plus", async () => {
    const bien = await creer("Déjà sorti", "2025-01-01");
    await doter(bien, 2025, "3000.000", "3000.000", "9000.000");
    await sortir(bien, "2026-03-15", { mois: 3, dotation: "750.000", cumul: "3750.000" });
    await assert.rejects(
      deprecier(bien, "2026-06-30", {
        vnc: "9000.000",
        recouvrable: "4000.000",
        mouvement: "5000.000",
        cumul: "5000.000",
      }),
      /refus\./,
    );
  });

  it("une dotation ne dépasse pas la valeur du bien", async () => {
    const bien = await creer("Dotation démesurée", "2025-01-01");
    await assert.rejects(doter(bien, 2025, "99999.000", "99999.000", "0.000"), /refus\./);
  });

  it("amortissements et dépréciation ne dépassent pas ensemble la valeur du bien", async () => {
    const bien = await creer("Déprécié puis doté", "2023-01-01");
    await doter(bien, 2023, "3000.000", "3000.000", "9000.000");
    await deprecier(bien, "2023-12-31", {
      vnc: "9000.000",
      recouvrable: "4000.000",
      mouvement: "5000.000",
      cumul: "5000.000",
    });
    await inscritOuRefuse(doter(bien, 2024, "3000.000", "6000.000", "6000.000"));
    await inscritOuRefuse(doter(bien, 2025, "3000.000", "9000.000", "3000.000"));
    const { amort, deprec } = await auGrandLivre(bien);
    assert.ok(amort + deprec <= 12000, `${amort} + ${deprec} pour un bien de 12000`);
  });

  it("une sortie ne réclame pas une dotation quand tous les exercices antérieurs sont dotés", async () => {
    const bien = await creer("Déprécié puis vendu", "2023-01-01");
    await doter(bien, 2023, "3000.000", "3000.000", "9000.000");
    await deprecier(bien, "2023-12-31", {
      vnc: "9000.000",
      recouvrable: "4000.000",
      mouvement: "5000.000",
      cumul: "5000.000",
    });
    // Le plan est refait après la dépréciation : 4 000 sur les 36 mois qui restent.
    await doter(bien, 2024, "1333.333", "4333.333", "7666.667");
    await sortir(
      bien,
      "2025-12-15",
      { mois: 12, dotation: "1333.333", cumul: "5666.666" },
      "cede",
      "2000",
    );
    const { rows } = await s.admin.query<{ vnc: string; resultat: string }>(
      `select vnc::text, resultat::text from immo.cessions where asset_id = $1`,
      [bien],
    );
    // 12 000 − 5 666,666 − 5 000 de dépréciation.
    assert.deepEqual(rows, [{ vnc: "1333.334", resultat: "666.666" }]);
  });

  it("un bien sorti ne se dote plus", async () => {
    const bien = await creer("Sorti puis doté", "2025-01-01");
    await sortir(bien, "2025-06-30", { mois: 6, dotation: "1500.000", cumul: "1500.000" });
    await assert.rejects(
      doter(bien, 2026, "3000.000", "6000.000", "6000.000"),
      /refus\.immo\.sortie\.deja_sortie/,
    );
  });

  it("un écran resté ouvert n'inscrit pas ses montants dépassés", async () => {
    const bien = await creer("Écran périmé", "2024-01-01");
    await assert.rejects(
      doter(bien, 2024, "2000.000", "2000.000", "10000.000"),
      /refus\.livres\.calcul_perime/,
    );
    await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    await assert.rejects(
      sortir(bien, "2025-06-30", { mois: 6, dotation: "1000.000", cumul: "4000.000" }),
      /refus\.livres\.calcul_perime/,
    );
  });

  it("une dépréciation dit pourquoi, suit la dernière, et ne coupe pas un exercice doté", async () => {
    const bien = await creer("Dates de perte", "2024-01-01");
    const perte = (vnc: string, mouvement: string) => ({
      vnc,
      recouvrable: "4000.000",
      mouvement,
      cumul: mouvement,
    });
    await assert.rejects(
      deprecier(bien, "2023-12-31", perte("12000.000", "8000.000")),
      /refus\.immo\.depreciation\.avant_mise_en_service/,
    );
    await assert.rejects(
      deprecier(bien, "2024-06-30", perte("10500.000", "6500.000"), " "),
      /refus\.immo\.depreciation\.sans_note/,
    );
    await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    await assert.rejects(
      deprecier(bien, "2024-06-30", perte("10500.000", "6500.000")),
      /refus\.immo\.depreciation\.exercice_dote/,
    );
    await deprecier(bien, "2024-12-31", perte("9000.000", "5000.000"));
    await assert.rejects(
      deprecier(bien, "2024-11-30", perte("9000.000", "5000.000")),
      /refus\.immo\.depreciation\.anterieure/,
    );
  });

  it("une reprise s'arrête à la valeur que le plan d'origine donnerait", async () => {
    const bien = await creer("Reprise", "2023-01-01");
    await doter(bien, 2023, "3000.000", "3000.000", "9000.000");
    await deprecier(bien, "2023-12-31", {
      vnc: "9000.000",
      recouvrable: "4000.000",
      mouvement: "5000.000",
      cumul: "5000.000",
    });
    await doter(bien, 2024, "1333.333", "4333.333", "7666.667");
    // 2 666,667 nets ; 6 000 sans dépréciation : 3 333,333 au plus, même si le bien vaut 20 000.
    await deprecier(bien, "2024-12-31", {
      vnc: "2666.667",
      recouvrable: "20000.000",
      mouvement: "-3333.333",
      cumul: "1666.667",
    });
    assert.equal((await auGrandLivre(bien)).deprec, 1666.667);
  });

  it("une sortie ne se date pas avant un exercice déjà doté", async () => {
    const bien = await creer("Sortie trop tôt", "2024-01-01");
    await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    await doter(bien, 2025, "3000.000", "6000.000", "6000.000");
    await assert.rejects(
      sortir(bien, "2024-06-30", { mois: 6, dotation: "1500.000", cumul: "1500.000" }),
      /refus\.immo\.sortie\.exercice_ulterieur/,
    );
  });

  it("une mise en service se tient entre ses bornes", async () => {
    for (const jour of ["0001-01-01", "2124-01-01", "infinity"])
      await assert.rejects(creer(`Bien du ${jour}`, jour), /refus\.date\./);
  });

  it("la sortie montrée avant de comptabiliser est celle que les livres portent", async () => {
    const bien = await creer("Sortie montrée", "2024-01-01");
    await doter(bien, 2024, "3000.000", "3000.000", "9000.000");
    // Une année dotée en entier, puis une sortie en juin : l'écart se reprend.
    await doter(bien, 2025, "3000.000", "6000.000", "6000.000");
    const comptes = (await s.fait("expert", "immo.comptesDuBien", bien, s.pack)) as ComptesDuBien;
    const montree = ecritureDeSortie({
      decimals: 3,
      valeurBrute: "12000.000",
      dotation: "1500.000",
      dejaDote: "3000.000",
      cumul: "4500.000",
      cumulDepreciation: "0.000",
      vnc: "7500.000",
      prix: "9000.000",
      tva: "0",
    }).map((l) => ({ compte: comptes[l.compte], sens: l.sens, montant: Number(l.montant) }));
    await sortir(
      bien,
      "2025-06-30",
      { mois: 6, dotation: "1500.000", cumul: "4500.000" },
      "cede",
      "9000",
    );
    const { rows } = await s.admin.query<{ compte: string; debit: string; credit: string }>(
      `select l.account_code as compte, l.debit::text, l.credit::text
         from immo.cessions c
         join socle.ecriture_lignes l on l.ecriture_id in (c.ecriture_id, c.ecriture_prix_id)
        where c.asset_id = $1 order by l.ecriture_id = c.ecriture_prix_id, l.ordinal`,
      [bien],
    );
    assert.deepEqual(
      rows.map((l) => ({
        compte: l.compte,
        sens: Number(l.debit) > 0 ? "debit" : "credit",
        montant: Number(l.debit) + Number(l.credit),
      })),
      montree,
    );
  });
});
