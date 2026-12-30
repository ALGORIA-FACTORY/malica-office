/**
 * Le relevé bancaire se lit par son solveur Rust (`packages/sudoku/src/releve.rs`), branché sur la
 * lecture typée (`lecture-typee.ts`) : l'en-tête (soldes, sens, dates), les lignes (sens, nature,
 * chèque, pièce liée), la fermeture, et ce qu'une lecture tronquée ne prouve pas. Plans FICTIFS
 * NORVALINE (texte exact d'un PDF).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/le-releve-se-lit-par-son-solveur.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { moteurDisponible } from "@malica/sudoku";
import pg from "pg";

import { ClientEnFile } from "../../../client-en-file.ts";
import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import type { PageToken } from "../token-plan.ts";
import { chargerLePlan, contexteDeLaGrille, lireAvecLaGrille, type NomDePlan } from "./jeu.ts";
import { lireLaPieceTypee } from "./lecture-typee.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("le relevé se lit par son solveur", { skip: !BASE || !moteurDisponible() }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ Client: ClientEnFile, connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "releve_bancaire")).contexte;
  });
  after(async () => {
    await pool.end();
  });
  const lire = (
    nom: NomDePlan,
    modifier: (p: PageToken[]) => PageToken[] = (p) => p,
    options: { tronque?: boolean } = {},
  ) => {
    const plan = modifier(chargerLePlan(nom));
    return lireLaPieceTypee(
      lireAvecLaGrille(plan, contexte),
      jetonsDuSudoku(plan, deviseDEssai(3), contexte, false),
      contexte,
      3,
      options,
    );
  };
  const valeurs = (r: Readonly<Record<string, { valeur: string }>>, code: string) =>
    r[code]?.valeur ?? null;

  it("la base donne au relevé ses bornes et son lexique", () => {
    assert.equal(contexte.pagesMax, 20);
    assert.equal(contexte.coteDeLecture, 2400);
    assert.equal(contexte.cadrerLaFeuille, true);
    assert.ok(
      (contexte.releve?.natures ?? []).some((n) => n.code === "commission" && n.soumise_a_tva),
    );
    assert.ok((contexte.releve?.banques ?? []).length > 0);
    assert.ok((contexte.releve?.mots_de_banque ?? []).includes("Banque"));
    assert.equal(contexte.regles.dates.joursMoisSansAnnee, true);
  });

  it("débits : cinq mouvements prouvés, leur sens, leur chèque, leur facture", () => {
    const t = lire("releve-debits");
    assert.equal(t.releve?.statut, "prouve", JSON.stringify(t.releve));
    assert.equal(t.rangees.length, 5);
    assert.deepEqual(
      t.rangees.map((l) => [
        valeurs(l, "ligne_date_operation"),
        valeurs(l, "ligne_debit"),
        valeurs(l, "ligne_credit"),
        l["ligne_debit"]?.statut,
      ]),
      [
        ["2026-01-13", "467800", null, "prouve"],
        ["2026-01-22", "1760847", null, "prouve"],
        ["2026-01-25", "15100000", null, "prouve"],
        ["2026-01-31", "22000", null, "prouve"],
        ["2026-01-31", "4180", null, "prouve"],
      ],
    );
    assert.deepEqual(
      t.rangees.map((l) => valeurs(l, "ligne_lien_piece")),
      ["FAC-26M12LIV-266322", "F-2026-2061", null, null, null],
    );
    assert.equal(valeurs(t.rangees[1]!, "ligne_numero_cheque"), "4490345");
    assert.equal(valeurs(t.rangees[1]!, "ligne_nature"), "cheque");
    assert.equal(valeurs(t.rangees[0]!, "ligne_libelle"), "VIR EMIS SIRVANE STORE SARL");
    assert.equal(valeurs(t.rangees[0]!, "ligne_solde_apres"), "45861172");
    assert.equal(valeurs(t.rangees[3]!, "ligne_nature"), "frais_tenue_compte");
    assert.equal(valeurs(t.rangees[4]!, "ligne_nature"), "tva");
    // Un libellé n'est jamais « prouvé » : il est lu.
    assert.equal(t.rangees[0]!["ligne_libelle"]?.statut, "conforme");
    // La TVA des frais tient au taux du barème, sur la ligne voisine (P14).
    assert.equal(t.releve?.preuves["P14"], "ferme");
  });

  it("un chèque annoncé « CHQ N° » se lit aussi", () => {
    const t = lire("releve-debits", (p) =>
      p.map((x) => (x.text === "CHEQUE" ? { ...x, text: "CHQ" } : x)),
    );
    assert.equal(valeurs(t.rangees[1]!, "ligne_numero_cheque"), "4490345");
  });

  it("crédits : le sens par la colonne, la date de valeur, la facture sans lettre", () => {
    const t = lire("releve-credits");
    assert.equal(t.rangees.length, 7);
    const cr = t.rangees[3]!;
    assert.equal(valeurs(cr, "ligne_credit"), "29879203");
    assert.equal(valeurs(cr, "ligne_debit"), null);
    assert.equal(valeurs(cr, "ligne_sens"), "credit");
    assert.equal(valeurs(cr, "ligne_date_valeur"), "2026-03-24");
    assert.equal(valeurs(cr, "ligne_lien_piece"), "0711");
  });

  it("le relevé se ferme : l'en-tête est prouvé, soldes et sens", () => {
    const t = lire("releve-credits");
    assert.equal(t.releve?.statut, "prouve");
    assert.equal(t.releve?.preuves["P01"], "ferme");
    assert.equal(t.champs["solde_initial"]?.valeur, "60991172");
    assert.equal(t.champs["solde_initial"]?.statut, "prouve");
    assert.equal(t.champs["solde_final"]?.valeur, "67187367");
    assert.equal(t.champs["solde_final"]?.statut, "prouve");
    assert.equal(t.champs["solde_final_sens"]?.valeur, "credit");
  });

  it("l'en-tête daté : la période, le numéro, les soldes à la date que leur étiquette imprime", () => {
    // « 01/01/2026 SOLDE AU 31/12/2025 (C) » : le solde est daté du 31/12/2025, la rangée du 01/01.
    const t = lire("releve-debits");
    assert.equal(valeurs(t.champs, "releve_numero"), "01/2026");
    assert.equal(valeurs(t.champs, "periode_debut"), "2026-01-01");
    assert.equal(valeurs(t.champs, "periode_fin"), "2026-01-31");
    assert.equal(valeurs(t.champs, "solde_initial_date"), "2025-12-31");
    assert.equal(valeurs(t.champs, "solde_final_date"), "2026-01-31");
    // « Nombre d'opérations : 5. » compte les cinq lignes lues : il se prouve, sans son point.
    assert.equal(t.champs["nombre_operations"]?.valeur, "5");
    assert.equal(t.champs["nombre_operations"]?.statut, "prouve");
  });

  it("des milliers pointés (« 29.879,203 ») : le relevé se ferme encore", () => {
    const t = lire("releve-credits", (p) =>
      p.map((x) => (x.text === "29 879,203" ? { ...x, text: "29.879,203" } : x)),
    );
    assert.equal(t.releve?.statut, "prouve");
    assert.equal(valeurs(t.champs, "solde_final_date"), "2026-03-31");
    assert.equal(valeurs(t.champs, "solde_final_sens"), "credit");
  });

  it("un montant lu de travers : sa ligne est signalée, le relevé n'est pas prouvé", () => {
    const t = lire("releve-debits", (p) =>
      p.map((x) => (x.text === "467,800" ? { ...x, text: "467,900" } : x)),
    );
    assert.equal(t.releve?.statut, "signale");
    assert.deepEqual(t.releve?.ecarts, [0]);
    assert.equal(t.rangees[0]!["ligne_debit"]?.statut, "signale");
    // La ligne suivante se déduit encore de son solde lu : elle reste prouvée.
    assert.equal(t.rangees[1]!["ligne_debit"]?.statut, "prouve");
    assert.notEqual(t.champs["solde_final"]?.statut, "prouve");
  });

  it("une lecture tronquée ne prouve rien, et montre tout ce qu'elle a lu", () => {
    const t = lire("releve-credits", undefined, { tronque: true });
    assert.equal(t.tronque, true);
    assert.equal(t.rangees.length, 7);
    const statuts = [...Object.values(t.champs), ...t.rangees.flatMap((r) => Object.values(r))].map(
      (c) => c.statut,
    );
    assert.ok(!statuts.includes("prouve"), statuts.join(","));
  });

  it("un jour sans année se lit en jour et mois, jamais en date", () => {
    const plan: PageToken[] = [
      { page: 1, ordinal: 0, text: "01-12", x0: 0.05, y0: 0.2, x1: 0.1, y1: 0.21 },
      { page: 1, ordinal: 1, text: "2026-12-01", x0: 0.4, y0: 0.2, x1: 0.5, y1: 0.21 },
    ];
    const [jour, valeur] = jetonsDuSudoku(plan, deviseDEssai(3), contexte, false);
    assert.equal(jour!.date, null);
    assert.equal(jour!.jour_mois, "12-01");
    assert.equal(valeur!.date, "2026-12-01");
  });
  /*
   * 24 décembre 2026, un relevé réel (gardé hors du dépôt) : un code d'opération imprimé avant la
   * date, sous aucun en-tête, passait pour le libellé ; le titulaire lisait la ligne du RIB, écrite
   * juste après lui dans la couche de texte ; « Du … au … », la devise et le numéro de compte
   * n'étaient pas lus ; le pied de page finissait dans le complément de la dernière ligne. Plan
   * FICTIF NORVALINE, mots écrits dans le désordre de la couche de texte.
   */
  it("un relevé à code d'opération : chaque ligne garde son code, son libellé, et l'en-tête se lit", () => {
    const L = 0.0075;
    const H = 0.012;
    const lignes: [string, number, "g" | "d"][][] = [
      [["RELEVÉ DE COMPTE", 0.52, "g"]],
      [["N° de compte : 100 200 300", 0.52, "g"]],
      [["DU 01/03/2026 au 31/03/2026", 0.52, "g"]],
      [["Devise : TND", 0.52, "g"]],
      [
        ["DATE", 0.1, "g"],
        ["LIBELLÉ", 0.26, "g"],
        ["VALEUR", 0.52, "g"],
        ["DÉBIT", 0.7, "d"],
        ["CRÉDIT", 0.9, "d"],
      ],
      [
        ["Solde au 28/02/2026", 0.17, "g"],
        ["1 000,000", 0.9, "d"],
      ],
      [
        ["71", 0.05, "g"],
        ["05/03/2026", 0.09, "g"],
        ["CION VIRT INTERNET", 0.17, "g"],
        ["04/03/2026", 0.52, "g"],
        ["2,000", 0.7, "d"],
      ],
      [
        ["12", 0.05, "g"],
        ["10/03/2026", 0.09, "g"],
        ["FRAIS TENUE AU 31/03/2026", 0.17, "g"],
        ["09/03/2026", 0.52, "g"],
        ["10,000", 0.7, "d"],
      ],
      [
        ["TOTAUX", 0.48, "g"],
        ["12,000", 0.7, "d"],
        ["1 000,000", 0.9, "d"],
      ],
      [
        ["NOUVEAU SOLDE", 0.46, "g"],
        ["988,000", 0.9, "d"],
      ],
      [["TITULAIRE : NORVALINE SARL", 0.06, "g"]],
      [["BANQUE AGENCE CLÉ RIB", 0.06, "g"]],
      [["99 001 12345678901 22", 0.08, "g"]],
    ];
    const plan: PageToken[] = [];
    lignes.forEach((ligne, n) => {
      const y0 = 0.05 + n * (H + 0.008);
      for (const [texte, x, cote] of ligne) {
        const mots = texte.split(" ");
        const large = mots.reduce((s, m) => s + m.length * L, 0) + (mots.length - 1) * L;
        let x0 = cote === "d" ? x - large : x;
        for (const m of mots) {
          plan.push({ page: 1, ordinal: 0, text: m, x0, y0, x1: x0 + m.length * L, y1: y0 + H });
          x0 += (m.length + 1) * L;
        }
      }
    });
    // La couche de texte d'un PDF : ligne à ligne, mais le nom du titulaire écrit avant son
    // libellé, et la ligne du RIB juste après « TITULAIRE : ».
    const rang = (j: PageToken) =>
      j.text === "NORVALINE" || j.text === "SARL"
        ? 0
        : j.text === "TITULAIRE" || j.text === ":"
          ? 1
          : /^\d+$/u.test(j.text) && j.y0 > 0.25
            ? 2
            : 3;
    const pied = plan.filter((j) => j.y0 >= 0.25);
    const ecrit = [
      ...plan.filter((j) => j.y0 < 0.25),
      ...[...pied].sort((a, b) => rang(a) - rang(b) || a.y0 - b.y0 || a.x0 - b.x0),
    ];
    const t = lire("releve-debits", () => ecrit.map((j, ordinal) => ({ ...j, ordinal })));
    assert.deepEqual(
      t.rangees.map((l) => [
        valeurs(l, "ligne_code_operation"),
        valeurs(l, "ligne_libelle"),
        valeurs(l, "ligne_libelle_complementaire"),
        valeurs(l, "ligne_date_valeur"),
      ]),
      [
        ["71", "CION VIRT INTERNET", null, "2026-03-04"],
        ["12", "FRAIS TENUE AU 31/03/2026", null, "2026-03-09"],
      ],
    );
    assert.equal(valeurs(t.champs, "compte_titulaire_nom"), "NORVALINE SARL");
    assert.equal(valeurs(t.champs, "periode_debut"), "2026-03-01");
    assert.equal(valeurs(t.champs, "periode_fin"), "2026-03-31");
    assert.equal(valeurs(t.champs, "compte_devise"), "TND");
    assert.equal(valeurs(t.champs, "compte_numero"), "100 200 300");
  });
});
