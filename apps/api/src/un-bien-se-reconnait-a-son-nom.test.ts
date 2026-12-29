/**
 * Un bien se reconnaît à son nom, jamais son usage.
 *
 * Le même fauteuil se garde, se revend, se loue ou se répare. Sous le seuil de la loi, il s'inscrit
 * à l'actif ; au-dessus, en lot, ou quand le dossier en revend, la comptabilité dit sa nature.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/un-bien-se-reconnait-a-son-nom.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import type { BienDeLAchat, NaturesDeLAchat } from "@malica/socle/ports/repositories";

import {
  AVANT,
  BASE_CONFIGUREE,
  type Montants,
  ouvrirLesDossiersATva,
} from "./dossier-a-tva-d-essai.ts";

const DE_480: Montants = ["480.000", "91.200", "571.200"];
const DE_3600: Montants = ["3600.000", "684.000", "4284.000"];

describe("un bien se reconnaît à son nom, jamais son usage", { skip: !BASE_CONFIGUREE }, () => {
  let essais: Awaited<ReturnType<typeof ouvrirLesDossiersATva>>;
  before(async () => {
    essais = await ouvrirLesDossiersATva("bien-nomme");
  });
  after(() => essais.fermer());

  const monter = async () => {
    const s = await essais.monter();
    const cabinet = <T>(methode: string, ...args: unknown[]) =>
      essais.rpc(s.expert, methode, ...args) as Promise<T>;
    let n = 0;
    /** L'achat d'un article, au prix unitaire dit. */
    const achat = (designation: string, montants: Montants, quantite = "1", prix = montants[0]) =>
      s.lue({
        numero: `BIEN-${(n += 1)}`,
        montants,
        articles: [{ designation, quantite, prix, total: montants[0] }],
      });
    const lignes = async (piece: string) => {
      const p = await s.proposition(piece);
      assert.ok(p.ok, "raison" in p ? p.raison : "");
      return p.proposition.lignes.map((l) => [l.account_code, l.debit, l.credit]);
    };
    const nature = async (piece: string) =>
      (await cabinet<NaturesDeLAchat>("charges.naturesDeLAchat", piece, "fr")).lignes[0]!;
    const choisir = (piece: string, famille: string, options: object = {}) =>
      cabinet("charges.classer", piece, 1, famille, options);
    return { ...s, cabinetFait: cabinet, achat, lignes, nature, choisir };
  };

  it("une imprimante de 480,000 : à l'actif, TVA 43662, fournisseur 4041, et elle se valide", async () => {
    const s = await monter();
    const piece = await s.achat("Imprimante laser", DE_480);
    assert.deepEqual(await s.lignes(piece), [
      ["2282", "480.000", "0"],
      ["43662", "91.200", "0"],
      ["4041", "0", "571.200"],
    ]);
    assert.deepEqual([(await s.nature(piece)).source], ["regle"]);
    await s.valider(piece);
  });

  it("si la comptabilité passe ces biens en charge : 605, et la condition de l'administration est dite", async () => {
    const s = await monter();
    await s.cabinetFait("parametrage.arreterReglagesComptables", {
      cabinetId: s.cabinet,
      portee: "dossier",
      porteeId: s.pme,
      packId: essais.packId,
      depuis: "2026-01-01",
      valeurs: [{ code: "immobilisation.traitement", valeur: "charge" }],
    });
    const piece = await s.achat("Imprimante laser", DE_480);
    assert.deepEqual(
      (await s.lignes(piece)).map(([compte]) => compte),
      ["605", "43666", "401"],
    );
    const { rows } = await essais.admin.query<{ controles: string }>(
      `select controles::text as controles from capture.analyses
        where piece_id = $1 order by created_at desc limit 1`,
      [piece],
    );
    assert.match(rows[0]!.controles, /à condition que le bien soit inscrit à l'actif/);
  });

  it("vingt chaises à 180,000 : aucun compte, les quatre natures se proposent", async () => {
    const s = await monter();
    const piece = await s.achat("Chaise visiteur", DE_3600, "20", "180.000");
    assert.deepEqual((await s.lignes(piece))[0], ["", "3600.000", "0"]);
    await assert.rejects(s.valider(piece), /refus\.ecriture\.nature_a_choisir/);
    const l = await s.nature(piece);
    assert.deepEqual(l.bien, { auDessus: false, lot: true });
    assert.deepEqual(l.proposees.map((p) => p.famille).sort(), [
      "ENTRETIEN",
      "IMMO_MOBILIER",
      "MARCHANDISES",
      "PETIT_EQUIPEMENT",
    ]);
    assert.equal(l.proposees[0]!.famille, "IMMO_MOBILIER", "le défaut d'abord");
    await s.choisir(piece, "IMMO_MOBILIER");
    assert.deepEqual(
      (await s.lignes(piece)).map(([compte]) => compte),
      ["2282", "43662", "4041"],
    );
  });

  it("au-dessus du seuil, la charge exige un motif écrit, chaque fois", async () => {
    const s = await monter();
    const piece = await s.achat("Fauteuil de direction", DE_3600);
    assert.deepEqual((await s.nature(piece)).bien, { auDessus: true, lot: false });
    await assert.rejects(s.choisir(piece, "PETIT_EQUIPEMENT"), /refus\.charge\.motif_exige/);
    await assert.rejects(
      s.choisir(piece, "PETIT_EQUIPEMENT", { motif: "bon" }),
      /refus\.charge\.motif_illisible/,
    );
    const motif = "Décor d'un salon de trois jours, jeté ensuite";
    await s.choisir(piece, "PETIT_EQUIPEMENT", { motif, pourLeFournisseur: true });
    assert.equal((await s.nature(piece)).motif, motif);
    assert.equal((await s.lignes(piece))[0]![0], "605");
    // Retenue pour le fournisseur, elle ne dispense pas la facture suivante de son motif.
    const suivante = await s.achat("Fauteuil de direction", DE_3600);
    assert.equal((await s.nature(suivante)).source, "repli");
  });

  it("revendu, une fois retenu pour ce fournisseur, le même bien reste une marchandise", async () => {
    const s = await monter();
    const premiere = await s.achat("Fauteuil de direction", DE_3600);
    await s.choisir(premiere, "MARCHANDISES", { pourLeFournisseur: true });
    assert.deepEqual(
      (await s.lignes(premiere)).map(([compte]) => compte),
      ["607", "43666", "401"],
    );
    // Même sous le seuil, le choix d'une personne passe avant la valeur.
    const suivante = await s.achat("Fauteuil de direction", DE_480);
    assert.deepEqual((await s.nature(suivante)).source, "habitude");
    assert.equal((await s.lignes(suivante))[0]![0], "607");
  });

  it("un dossier qui vend ce genre de bien : même sous le seuil, la question se pose", async () => {
    const s = await monter();
    await s.lue({
      sens: "facture_vente",
      numero: "VENTE-1",
      montants: DE_480,
      articles: [{ designation: "Chaise en bois", total: "480.000" }],
    });
    const piece = await s.achat("Armoire basse", DE_480);
    assert.equal((await s.nature(piece)).source, "repli");
    // Un autre genre de bien n'est pas concerné.
    assert.equal((await s.nature(await s.achat("Imprimante laser", DE_480))).source, "regle");
  });

  it("« Réparation de fauteuil » est un entretien, « Location de chaises » une location", async () => {
    const s = await monter();
    for (const [designation, compte] of [
      ["Réparation de fauteuil", "615"],
      ["Location de chaises", "613"],
    ] as const)
      assert.equal((await s.lignes(await s.achat(designation, DE_3600)))[0]![0], compte);
  });

  it("la TVA du mois et les charges disent la même nature que l'écriture, avant l'inscription", async () => {
    const s = await monter();
    const piece = await s.achat("Imprimante laser", DE_480);
    const { rows } = await essais.admin.query<{ famille: string }>(
      `select famille_code as famille from public.piece_articles_v where piece_id = $1`,
      [piece],
    );
    assert.deepEqual(rows, [{ famille: "IMMO_INFORMATIQUE" }]);
    const extraits = (await s.transmis(AVANT)) as unknown as Array<{ pieceId: string }>;
    const sien = JSON.stringify(extraits.find((x) => x.pieceId === piece));
    assert.match(sien, /"nature":"IMMOBILISATIONS"/, sien);
  });

  it("le seuil : celui de la loi, un plus bas se choisit, un plus haut se refuse", async () => {
    const s = await monter();
    const arreter = (valeur: string) =>
      s.cabinetFait("parametrage.arreterReglagesComptables", {
        cabinetId: s.cabinet,
        portee: "dossier",
        porteeId: s.pme,
        packId: essais.packId,
        depuis: "2026-01-01",
        valeurs: [{ code: "immobilisation.seuil", valeur }],
      });
    await assert.rejects(arreter("500.001"), /refus\.reglage_comptable\.plafond\?plafond=500/);
    await arreter("300");
    const piece = await s.achat("Imprimante laser", DE_480);
    assert.deepEqual((await s.nature(piece)).bien, { auDessus: true, lot: false });
  });

  /** Les biens de l'achat inscrit, et les fiches créées : libellé, valeur, durée. */
  const fiches = async (s: Awaited<ReturnType<typeof monter>>, piece: string) =>
    (
      await essais.admin.query<{ valeur: string; duree: number; compte: string }>(
        `select a.valeur_brute::numeric(18, 3)::text as valeur, a.duree_annees::int as duree,
                c.account_immo as compte
           from immo.assets a join ref.immo_categories c on c.id = a.category_id
          where a.tenant_id = $1 and a.piece_id = $2 order by a.label`,
        [s.pme, piece],
      )
    ).rows;
  const biens = (s: Awaited<ReturnType<typeof monter>>, piece: string) =>
    s.cabinetFait<BienDeLAchat[]>("charges.biensDeLAchat", piece, "fr");
  const immobiliser = (s: Awaited<ReturnType<typeof monter>>, piece: string, jour: string | null) =>
    s.cabinetFait<number>("charges.immobiliserLAchat", piece, 1, jour);

  it("un lot sous le seuil par bien : une fiche par bien, dont la somme est l'écriture", async () => {
    const s = await monter();
    // 1 000,000 en trois : le partage ne perd ni n'ajoute un millime.
    const piece = await s.achat(
      "Chaise visiteur",
      ["1000.000", "190.000", "1190.000"],
      "3",
      "333.333",
    );
    await s.choisir(piece, "IMMO_MOBILIER");
    assert.deepEqual(await biens(s, piece), [], "rien n'est encore inscrit");
    await assert.rejects(immobiliser(s, piece, AVANT.le), /refus\.immo\.achat_sans_valeur/);
    await s.valider(piece);
    const [bien] = await biens(s, piece);
    assert.deepEqual(
      [bien!.nombre, bien!.valeur, bien!.enLot, bien!.fiches],
      [3, "1000.000", false, 0],
    );
    await assert.rejects(immobiliser(s, piece, null), /refus\.immo\.mise_en_service/);
    assert.equal(await immobiliser(s, piece, AVANT.le), 3);
    assert.deepEqual(
      (await fiches(s, piece)).map((f) => f.valeur),
      ["333.333", "333.334", "333.333"],
    );
    await assert.rejects(immobiliser(s, piece, AVANT.le), /refus\.immo\.fiches_deja_creees/);
    assert.equal((await biens(s, piece))[0]!.fiches, 3);
  });

  it("le même lot en une seule fiche : toute sa valeur, sur la durée de sa catégorie", async () => {
    const s = await monter();
    const piece = await s.achat("Chaise visiteur", DE_3600, "20", "180.000");
    await s.choisir(piece, "IMMO_MOBILIER", { enLot: true });
    assert.equal((await s.nature(piece)).enLot, true);
    await s.valider(piece);
    assert.equal(await immobiliser(s, piece, AVANT.le), 1);
    const { rows } = await essais.admin.query<{ duree: number }>(
      `select duree_annees::int as duree from ref.immo_categories
        where pack_version_id = $1 and code = 'mobilier' and valid_to is null`,
      [essais.packId],
    );
    assert.deepEqual(await fiches(s, piece), [
      { valeur: "3600.000", duree: rows[0]!.duree, compte: "2282" },
    ]);
    // Passé en charge, un lot n'a pas de fiche : le choix ne se garde pas.
    const enCharge = await s.achat("Chaise visiteur", DE_3600, "20", "180.000");
    await s.choisir(enCharge, "PETIT_EQUIPEMENT", { enLot: true });
    assert.equal((await s.nature(enCharge)).enLot, false);
  });

  it("un ensemble indissociable ne se fractionne pas : l'unité centrale et ses deux écrans font un bien", async () => {
    const s = await monter();
    const piece = await s.lue({
      numero: "BIEN-E",
      montants: ["900.000", "171.000", "1071.000"],
      articles: [
        { designation: "Unité centrale", quantite: "1", prix: "400.000", total: "400.000" },
        { designation: "Écran 24 pouces", quantite: "2", prix: "250.000", total: "500.000" },
      ],
    });
    const { lignes } = await s.cabinetFait<NaturesDeLAchat>("charges.naturesDeLAchat", piece, "fr");
    assert.deepEqual(
      lignes.map((l) => l.bien),
      [
        { auDessus: true, lot: false },
        { auDessus: true, lot: false },
      ],
    );
    for (const l of lignes)
      await s.cabinetFait("charges.classer", piece, l.ordinal, "IMMO_INFORMATIQUE");
    await s.valider(piece);
    assert.equal(await immobiliser(s, piece, AVANT.le), 1);
    assert.deepEqual(
      (await fiches(s, piece)).map((f) => f.valeur),
      ["900.000"],
    );
  });

  it("un camion prend le compte du transport de biens, sans question", async () => {
    const s = await monter();
    const piece = await s.achat("Camion benne", DE_3600);
    await s.choisir(piece, "IMMO_VEHICULE");
    const p = await s.proposition(piece);
    assert.ok(p.ok);
    assert.deepEqual(
      (p.reserves ?? []).map((r) => r.code),
      [],
    );
    assert.deepEqual(
      (await s.lignes(piece)).map(([compte]) => compte),
      ["2241", "43662", "4041"],
    );
  });

  it("une voiture : la même réponse donne son compte et sa TVA, une seule fois", async () => {
    const s = await monter();
    const piece = await s.achat("Voiture Clio", DE_3600);
    await s.choisir(piece, "IMMO_VEHICULE");
    const p = await s.proposition(piece);
    assert.ok(p.ok);
    assert.equal((p.reserves ?? []).filter((r) => r.code === "vehicule_a_dire").length, 1);
    for (const [usage, lignes] of [
      [
        "utilitaire",
        [
          ["2241", "3600.000"],
          ["43662", "684.000"],
          ["4041", "0"],
        ],
      ],
      [
        "objet_de_l_exploitation",
        [
          ["2244", "3600.000"],
          ["43662", "684.000"],
          ["4041", "0"],
        ],
      ],
      // La TVA d'une voiture de tourisme fait le coût du bien.
      [
        "tourisme",
        [
          ["2244", "3600.000"],
          ["2244", "684.000"],
          ["4041", "0"],
        ],
      ],
    ] as const) {
      const dite = await s.cabinetFait<{ ok: boolean; reserves?: Array<{ code: string }> }>(
        "office.direLUsageDuVehicule",
        piece,
        usage,
      );
      assert.ok(!(dite.reserves ?? []).some((r) => r.code === "vehicule_a_dire"), usage);
      assert.deepEqual(
        (await s.lignes(piece)).map(([compte, debit]) => [compte, debit]),
        lignes,
        usage,
      );
    }
    const { natures } = await s.cabinetFait<NaturesDeLAchat>(
      "charges.naturesDeLAchat",
      piece,
      "fr",
    );
    assert.equal(natures.find((n) => n.code === "IMMO_VEHICULE")!.compte, "2244");
    await s.valider(piece);
    assert.equal(await immobiliser(s, piece, AVANT.le), 1);
    const [fiche] = await fiches(s, piece);
    assert.deepEqual([fiche!.compte, fiche!.valeur], ["2244", "4284.000"]);
  });
});
