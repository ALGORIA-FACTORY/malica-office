/**
 * Les libellés des totaux, tels que les pièces les impriment, sont des repères de la grille.
 *
 * ================================================================== POURQUOI
 *
 * Pièce du dirigeant (1er décembre 2026, rejeu avec un OCR de remplacement) : sur la facture dont le
 * total s'imprime « Total en Hors Taxes (HT) », le moteur sans modèle ne lisait rien (« le total HT
 * ne porte pas son libellé »). Ce libellé n'était pas dans les repères du champ `total_ht` de la
 * grille `facture` (« Total HT », « Net HT », « Montant HT », « Total H.T »). Avec « Total HT » à la
 * place, tout se lisait juste : HT 400,000, TVA 76,000, TTC 476,000, timbre 1,000, retenue -14,280,
 * net 462,720.
 *
 * ================================================================ CE QUI SE TIENT
 *
 * - Les variantes imprimées du libellé du total HT se lisent (« Total en Hors Taxes (HT) », « Total
 *   Hors Taxes »), au rang d'une pièce complète : HT, TVA, TTC, timbre, retenue, net.
 * - Un libellé voisin d'un autre champ n'est pas pris pour le total HT : « Total HT avant remise »
 *   ne détrône pas « Net HT » (la remise est déduite), un « Total Hors Taxes avant remise » dont rien
 *   ne ferme la somme n'est pas affirmé.
 * - Les repères sont des données (`ref.grille_champs`) : sans doublon, et aucun repère ajouté ne
 *   contient ou n'est contenu dans le repère d'un autre champ de la grille (la comparaison du moteur
 *   est un « contient » sans accents, sans casse, sans espaces).
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { moteurDisponible } from "@malica/sudoku";

import { ClientEnFile } from "../../client-en-file.ts";
import { porteDEnvoi } from "./envoi-externe.ts";
import { deviseDEssai, devisesDEssai } from "../../scan/devise-d-essai.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import { buildExtractFromTokenPlan } from "./read-piece.ts";
import {
  GRILLE_DE_LA_LECTURE_CITEE,
  creerLeSudoku,
  lireLeContexteDuSudoku,
  type ContexteDuSudoku,
  type ContexteDuSudokuBranche,
} from "./sudoku.ts";
import type { PageToken } from "./token-plan.ts";
import { runVisionRead } from "./vision.ts";

const MOTEUR = moteurDisponible();
const BASE = process.env["DATABASE_URL_ADMIN"];
const JOUR = "2026-11-10";
const devise = deviseDEssai(3);
const MF_DOSSIER = "1876543W/A/M/000";
const MF_FOURNISSEUR = "1234567A/A/M/000";

const mot = (o: number, y: number, x: number, text: string): PageToken => ({
  page: 1,
  ordinal: o,
  text,
  x0: x,
  y0: y,
  x1: x + text.length * 0.008,
  y1: y + 0.015,
  confidence: 0.95,
});

/** L'en-tête d'une facture d'achat fictive, puis une rangée par `[libellé, montant]`, un jeton par libellé. */
function piece(
  rangees: ReadonlyArray<readonly [string, string]>,
  /** `arabe` : la pièce s'écrit de droite à gauche, le montant à gauche de son libellé. */
  sens: "latin" | "arabe" = "latin",
): PageToken[] {
  const entete: Array<[number, number, string]> = [
    [0.05, 0.05, "SOCIETE"],
    [0.05, 0.12, "ALPHA"],
    [0.05, 0.19, "SARL"],
    [0.07, 0.05, "MF"],
    [0.07, 0.09, ":"],
    [0.07, 0.12, MF_FOURNISSEUR],
    [0.12, 0.05, "Facture"],
    [0.12, 0.13, "N°"],
    [0.12, 0.17, "2026-0042"],
    [0.14, 0.05, "Date"],
    [0.14, 0.1, ":"],
    [0.14, 0.13, "10/11/2026"],
    [0.18, 0.55, "Client"],
    [0.18, 0.62, ":"],
    [0.18, 0.65, "ALGORIA"],
    [0.18, 0.72, "FACTORY"],
    [0.2, 0.55, "MF"],
    [0.2, 0.6, ":"],
    [0.2, 0.7, MF_DOSSIER],
  ];
  const jetons: PageToken[] = [];
  let ordinal = 0;
  for (const [y, x, texte] of entete) jetons.push(mot(ordinal++, y, x, texte));
  let y = 0.38;
  for (const [libelle, montant] of rangees) {
    jetons.push(mot(ordinal++, y, sens === "arabe" ? 0.55 : 0.45, libelle));
    jetons.push(mot(ordinal++, y, sens === "arabe" ? 0.12 : 0.84, montant));
    y += 0.025;
  }
  return jetons;
}

interface Totaux {
  base_ht: string | null;
  vat: string | null;
  ttc: string | null;
  withholding?: string;
  /** Le droit de timbre lu (`other_charges`), ou null. */
  timbre: string | null;
}

/** La pièce du dirigeant : 400,000 HT, TVA 19 %, retenue de 3 % imprimée en négatif, timbre, net. */
const PIECE_DU_DIRIGEANT = (libelleHt: string, libelleTtc: string) =>
  [
    [libelleHt, "400,000"],
    ["TVA 19 %", "76,000"],
    [libelleTtc, "476,000"],
    ["Retenue à la source 3 %", "-14,280"],
    ["Timbre", "1,000"],
    ["Net à payer", "462,720"],
  ] as const;

describe("les libellés des totaux se lisent", { skip: !MOTEUR || !BASE }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;

  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    const { rows } = await pool.query<{ id: string }>(
      `select id from ref_packs_v where jurisdiction = 'TN'
        and effective_from <= $1::date order by effective_from desc limit 1`,
      [JOUR],
    );
    const c = await pool.connect();
    try {
      contexte = await lireLeContexteDuSudoku(
        c,
        rows[0]!.id,
        GRILLE_DE_LA_LECTURE_CITEE,
        "TND",
        JOUR,
      );
    } finally {
      c.release();
    }
  });
  after(async () => {
    await pool.end();
  });

  async function lire(tokens: PageToken[]): Promise<Totaux> {
    const sudoku = creerLeSudoku(
      {
        async rpc<T>(_d: string, methode: string): Promise<T> {
          if (methode === "contexteSudoku")
            return {
              ...contexte,
              mode: "observe",
              relectureDesCellules: true,
              zonesParIa: 0,
            } satisfies ContexteDuSudokuBranche as T;
          return undefined as T;
        },
        async contenu(): Promise<never> {
          throw new Error("hors base");
        },
      },
      {
        pieceId: "p",
        dossierId: "d",
        packId: "k",
        recueLe: JOUR,
        dates: REGLES_DE_LECTURE_D_ESSAI.dates,
        devise,
        dossier: { matricule: MF_DOSSIER, raisonSociale: "ALGORIA FACTORY" },
        tiers: [
          { code: "F001", identifiantFiscal: MF_FOURNISSEUR, raisonSociale: "SOCIETE ALPHA SARL" },
        ],
      },
    );
    const releve = await runVisionRead({
      envoi: porteDEnvoi("texte_et_image"),
      dataUrl: "data:,",
      tokens,
      releveur: "paddle",
      taxCodes: [],
      sudokuDAbord: (plan) => sudoku.sansIa(plan),
      designation: {
        chaine: async () => [],
        appeler: async () => {
          throw new Error("aucun modèle ne doit être appelé");
        },
      },
    });
    const lu = await sudoku.lire({ ...releve, lecteur: "paddle" });
    const construite = buildExtractFromTokenPlan({
      tokens,
      selection: lu.selection,
      ...devisesDEssai(3),
      matriculeDossier: MF_DOSSIER,
      lecteur: "paddle",
    });
    const charges = (construite.extract["other_charges"] ?? []) as Array<{
      code: string;
      amount: string;
    }>;
    return {
      ...(construite.extract["totals"] as Omit<Totaux, "timbre">),
      timbre: charges.find((c) => c.code === "DROIT_TIMBRE")?.amount ?? null,
    };
  }

  const LIBELLES_DU_TOTAL_HT = [
    "Total en Hors Taxes (HT)",
    "Total Hors Taxes",
    "Total Hors Taxe",
    "TOTAL EN HORS TAXES",
  ];
  for (const libelle of LIBELLES_DU_TOTAL_HT)
    it(`« ${libelle} » est le total HT : la pièce se lit en entier`, async () => {
      const t = await lire(piece(PIECE_DU_DIRIGEANT(libelle, "Total en Toutes Taxes (TTC)")));
      assert.equal(t.base_ht, "400.000", "le total HT, ancré par son libellé");
      assert.equal(t.vat, "76.000", "la TVA");
      assert.equal(t.ttc, "462.720", "le total au rôle ttc : le net quand une retenue est lue");
      assert.equal(t.withholding ?? null, "-14.280", "la retenue, citée sur son jeton");
    });

  // Les libellés arabes du total HT imprimés par les pièces du banc (50/24, 50/42), sans « اعتبار ».
  const LIBELLES_ARABES_DU_TOTAL_HT = [
    "المبلغ دون اعتبار الأداءات", // le repère d'origine : la mise en page de ce test est lisible
    "المبلغ دون أداءات",
    "المجموع دون أداءات",
  ];
  for (const libelle of LIBELLES_ARABES_DU_TOTAL_HT)
    it(`« ${libelle} » est le total HT d'une pièce arabe`, async () => {
      const t = await lire(
        piece(
          [
            [libelle, "400,000"],
            ["الأداء على القيمة المضافة", "76,000"],
            ["معلوم الطابع", "1,000"],
            ["المبلغ الجملي", "477,000"],
          ],
          "arabe",
        ),
      );
      assert.equal(t.base_ht, "400.000", "le total HT, ancré par son libellé arabe");
      assert.equal(t.vat, "76.000", "la TVA");
    });

  // Les autres libellés arabes des pièces du jeu mensuel (PDF arabes) et du banc (50/25), au rang d'une
  // pièce complète : retenue, TTC « المجموع (د.ت) », net « الصافي للدفع », timbre « الطابع الجبائي ».
  it("une pièce arabe se lit en entier : retenue, TTC, net, timbre imprimés comme les jeux les impriment", async () => {
    const t = await lire(
      piece(
        [
          ["المبلغ دون اعتبار الأداءات", "1966,270"],
          ["الأداء على القيمة المضافة", "137,639"],
          ["الطابع الجبائي", "1,000"],
          ["المجموع (د.ت)", "2104,909"],
          ["الخصم من المورد % 1,5", "31,574"],
          ["الصافي للدفع", "2073,335"],
        ],
        "arabe",
      ),
    );
    assert.equal(t.timbre, "1.000", "le timbre, « الطابع الجبائي »");
    assert.equal(t.ttc, "2073.335", "le net, « الصافي للدفع », quand la retenue est lue");
    assert.equal(t.withholding ?? null, "31.574", "la retenue, « الخصم من المورد »");
  });

  it("une retenue arabe que le net ne ferme pas n'est pas lue (le net n'est pas pris pour elle)", async () => {
    const t = await lire(
      piece(
        [
          ["المبلغ دون اعتبار الأداءات", "1966,270"],
          ["الأداء على القيمة المضافة", "137,639"],
          ["الطابع الجبائي", "1,000"],
          ["المجموع (د.ت)", "2104,909"],
          ["الخصم من المورد % 1,5", "31,574"],
          ["الصافي للدفع", "2000,000"],
        ],
        "arabe",
      ),
    );
    assert.equal(t.withholding ?? null, null, "la retenue n'est lue que si le net la ferme");
    assert.notEqual(t.ttc, "2000.000");
  });

  it("une mention de retenue sans montant n'est pas une retenue lue", async () => {
    const t = await lire(
      piece(
        [
          ["المبلغ دون اعتبار الأداءات", "400,000"],
          ["الأداء على القيمة المضافة", "76,000"],
          ["الطابع الجبائي", "1,000"],
          ["المبلغ الجملي", "477,000"],
          ["الخصم من المورد", ""],
        ],
        "arabe",
      ),
    );
    assert.equal(t.withholding ?? null, null);
    assert.equal(t.ttc, "477.000");
  });

  it("« Total HT avant remise » ne détrône pas « Net HT » : la remise est déduite", async () => {
    const t = await lire(
      piece([
        ["Total HT avant remise", "500,000"],
        ["Remise 10 %", "-50,000"],
        ["Net HT", "450,000"],
        ["TVA 19 %", "85,500"],
        ["Total TTC", "536,500"],
        ["Timbre", "1,000"],
      ]),
    );
    assert.notEqual(t.base_ht, "500.000", "le total avant remise n'est pas le total HT");
  });

  it("un « Total Hors Taxes avant remise » dont la somme ne ferme pas n'est pas affirmé comme total HT", async () => {
    const t = await lire(
      piece([
        ["Total Hors Taxes avant remise", "500,000"],
        ["Remise 10 %", "-50,000"],
        ["Net Hors Taxes", "450,000"],
        ["TVA 19 %", "85,500"],
        ["Total TTC", "536,500"],
        ["Timbre", "1,000"],
      ]),
    );
    assert.notEqual(t.base_ht, "500.000", "le total avant remise n'est pas le total HT");
  });

  it("un libellé voisin (« Total en Toutes Taxes ») n'est pas pris pour le total HT", async () => {
    const t = await lire(
      piece([
        ["TVA 19 %", "76,000"],
        ["Total en Toutes Taxes (TTC)", "476,000"],
        ["Timbre", "1,000"],
        ["Net à payer", "477,000"],
      ]),
    );
    assert.notEqual(t.base_ht, "476.000");
  });

  describe("les repères sont des données, sans doublon ni collision", () => {
    interface Champ {
      grille: string;
      code: string;
      reperes: string[];
    }
    // La comparaison du moteur (`reperes.rs`, `normaliser`) : sans accents, sans casse, sans espaces.
    const norme = (s: string) =>
      s
        .normalize("NFD")
        .replace(/[̀-ًͯ-ٰٟـ]/gu, "")
        .toLowerCase()
        .replace(/[أإآٱ]/gu, "ا")
        .replace(/ى/gu, "ي")
        .replace(/\s+/gu, "");
    let champs: Champ[];
    before(async () => {
      const { rows } = await pool.query<Champ>(
        `select g.code as grille, c.code, coalesce(c.reperes_fr, '{}') || coalesce(c.reperes_ar, '{}') as reperes
           from ref.grille_champs c join ref.grilles g on g.id = c.grille_id
          where g.code = 'facture'`,
      );
      champs = rows;
    });

    it("le total HT de la grille facture porte les variantes de « Hors Taxes »", () => {
      const ht = champs.filter((c) => c.code === "total_ht");
      assert.ok(ht.length > 0);
      for (const c of ht)
        for (const r of [
          "Total en Hors Taxe",
          "Total Hors Taxe",
          "المبلغ دون أداءات",
          "المجموع دون أداءات",
        ])
          assert.ok(c.reperes.includes(r), `${r} manque au total HT`);
    });

    it("la retenue de la grille facture porte « الخصم من المورد »", () => {
      const rs = champs.filter((c) => c.code === "montant_retenue_source");
      assert.ok(rs.length > 0);
      for (const c of rs) assert.ok(c.reperes.includes("الخصم من المورد"));
    });

    it("aucun repère n'est écrit deux fois dans un champ", () => {
      for (const c of champs) {
        const normes = c.reperes.map(norme);
        assert.equal(new Set(normes).size, normes.length, `${c.code} : repère en double`);
      }
    });

    it("« Hors Taxe » ne devient le repère que du total HT, jamais d'un autre champ", () => {
      for (const c of champs.filter((c) => c.code !== "total_ht"))
        for (const r of c.reperes)
          assert.ok(!norme(r).includes("horstaxe"), `${c.code} porte ${r}`);
    });

    it("les repères de « Hors Taxe » ne croisent aucun repère d'un autre champ", () => {
      for (const c of champs.filter((c) => c.code === "total_ht"))
        for (const r of c.reperes.filter((r) => norme(r).includes("horstaxe")))
          for (const autre of champs.filter((a) => a.code !== "total_ht"))
            for (const ra of autre.reperes)
              // Un repère de moins de quatre lettres (« Le », « TTC ») ne se lit que comme un mot
              // entier du jeton (`REPERE_COURT`, reperes.rs) : il ne se cherche pas dans un libellé.
              assert.ok(
                !norme(ra).includes(norme(r)) &&
                  (norme(ra).length < 4 || !norme(r).includes(norme(ra))),
                `${r} croise ${autre.code} : ${ra}`,
              );
    });
  });
});
