/**
 * Les lignes d'un relevé : chaque mouvement, son sens, son numéro de facture, et le relevé qui
 * se ferme (ancien solde + crédits − débits = nouveau solde). Plans FICTIFS NORVALINE.
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/lignes-de-releve.test.ts
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import pg from "pg";

import { deviseDEssai } from "../../../scan/devise-d-essai.ts";
import { jetonsDuSudoku, type ContexteDuSudoku } from "../sudoku.ts";
import { chargerLePlan, contexteDeLaGrille, type NomDePlan } from "./jeu.ts";
import { lireLesLignesDuReleve } from "./lignes-de-releve.ts";
import { planDesLignes } from "./pieces-juridiques.ts";

const BASE = process.env["DATABASE_URL_ADMIN"];

describe("les lignes d'un relevé", { skip: !BASE }, () => {
  let pool: pg.Pool;
  let contexte: ContexteDuSudoku;
  before(async () => {
    pool = new pg.Pool({ connectionString: BASE });
    contexte = (await contexteDeLaGrille(pool, "releve_bancaire")).contexte;
  });
  after(async () => {
    await pool.end();
  });
  const lire = (
    plan: NomDePlan,
    plansModifies?: (p: ReturnType<typeof chargerLePlan>) => ReturnType<typeof chargerLePlan>,
  ) => {
    const p = chargerLePlan(plan);
    return lireLesLignesDuReleve(
      jetonsDuSudoku(plansModifies ? plansModifies(p) : p, deviseDEssai(3), contexte, false),
      contexte.grille,
      3,
    );
  };

  it("débits : cinq mouvements, leur sens, leur facture", () => {
    const r = lire("releve-debits");
    assert.equal(r.lignes.length, 5);
    assert.deepEqual(
      r.lignes.map((l) => [l.ligne_date_operation, l.ligne_debit, l.ligne_credit ?? null]),
      [
        ["2026-01-13", "467800", null],
        ["2026-01-22", "1760847", null],
        ["2026-01-25", "15100000", null],
        ["2026-01-31", "22000", null],
        ["2026-01-31", "4180", null],
      ],
    );
    assert.deepEqual(
      r.lignes.map((l) => l.ligne_lien_piece ?? null),
      ["FAC-26M12LIV-266322", "F-2026-2061", null, null, null],
    );
    assert.equal(r.lignes[1]!.ligne_numero_cheque, "4490345");
    assert.equal(r.lignes[0]!.ligne_libelle, "VIR EMIS SIRVANE STORE SARL");
    assert.equal(r.lignes[0]!.ligne_solde_apres, "45861172");
  });

  it("un chèque annoncé « CHQ N° » se lit aussi (le repère « Chq », puis « N° » sauté)", () => {
    const r = lire("releve-debits", (p) =>
      p.map((t) => (t.text === "CHEQUE" ? { ...t, text: "CHQ" } : t)),
    );
    assert.equal(r.lignes[1]!.ligne_numero_cheque, "4490345");
  });

  it("crédits : le sens se lit au solde, la facture sans lettre se lit aussi", () => {
    const r = lire("releve-credits");
    assert.equal(r.lignes.length, 7);
    const cr = r.lignes[3]!;
    assert.equal(cr.ligne_credit, "29879203");
    assert.equal(cr.ligne_debit ?? null, null);
    assert.equal(cr.ligne_sens, "credit");
    assert.equal(cr.ligne_date_valeur, "2026-03-24");
    assert.equal(cr.ligne_lien_piece, "0711");
  });

  it("le relevé se ferme : ancien solde + crédits − débits = nouveau solde", () => {
    const r = lire("releve-credits");
    assert.equal(r.ouverture?.valeur, "60991172");
    assert.equal(r.fermeture.statut, "prouve");
    assert.equal(r.fermeture.attendu, "67187367");
    assert.equal(r.fermeture.calcule, "67187367");
    assert.equal(r.fermeture.totalDebits, "23683008");
    assert.equal(r.fermeture.totalCredits, "29879203");
  });

  it("un montant lu de travers casse la fermeture : la ligne en écart est signalée, le relevé n'est pas prouvé", () => {
    const r = lire("releve-debits", (p) =>
      p.map((t) => (t.text === "467,800" ? { ...t, text: "467,900" } : t)),
    );
    assert.equal(r.fermeture.statut, "signale");
    assert.deepEqual(r.fermeture.ecarts, [0]);
    assert.equal(r.lignes[0]!.statut, "signale");
    assert.equal(r.lignes[1]!.statut, "prouve");
  });

  describe("l'extrait sans colonne de solde (« Date Libellé Débit Crédit »)", () => {
    const extrait = (mouvements: string[], ancien: string, nouveau: string, apres: string[] = []) =>
      lireLesLignesDuReleve(
        jetonsDuSudoku(
          planDesLignes([
            { texte: "EXTRAIT DE COMPTE", taille: 1.6 },
            { texte: "Date Libellé Débit Crédit" },
            { texte: `01/10/2026 Ancien solde ${ancien}` },
            ...mouvements.map((texte) => ({ texte })),
            { texte: `31/10/2026 Nouveau solde ${nouveau}` },
            ...apres.map((texte) => ({ texte })),
          ]),
          deviseDEssai(3),
          contexte,
          false,
        ),
        contexte.grille,
        3,
      );

    it("le sens de chaque mouvement se prouve par la fermeture de l'extrait", () => {
      const r = extrait(
        ["05/10/2026 Virement reçu client 2 000,000", "12/10/2026 Prélèvement loyer 1 200,000"],
        "5 000,000",
        "5 800,000",
      );
      assert.equal(r.fermeture.statut, "prouve");
      assert.deepEqual(
        r.lignes.map((l) => [
          l.ligne_date_operation,
          l.ligne_libelle,
          l.ligne_credit ?? null,
          l.ligne_debit ?? null,
          l.statut,
        ]),
        [
          ["2026-10-05", "Virement reçu client", "2000000", null, "prouve"],
          ["2026-10-12", "Prélèvement loyer", null, "1200000", "prouve"],
        ],
      );
      // Chaque montant cite ses deux jetons (« 2 » et « 000,000 »).
      assert.equal(r.lignes[0]!.refs["ligne_credit"]!.length, 2);
    });

    it("deux suites de sens ferment l'extrait : aucune ligne, jamais un sens deviné", () => {
      const r = extrait(
        ["05/10/2026 Virement 1 000,000", "12/10/2026 Retrait 1 000,000"],
        "5 000,000",
        "5 000,000",
      );
      assert.deepEqual(r.lignes, []);
      assert.equal(r.fermeture.statut, "absent");
    });

    it("l'extrait qui ne se ferme pas ne rend aucune ligne", () => {
      const r = extrait(["05/10/2026 Virement 2 000,000"], "5 000,000", "5 900,000");
      assert.deepEqual(r.lignes, []);
    });

    it("un mouvement au montant illisible : l'extrait est incomplet, aucune ligne", () => {
      // « 1600,000 » sans espace des milliers ne se lit pas : sans lui, le retrait de 800
      // deviendrait un crédit « prouvé ».
      const r = extrait(
        ["05/10/2026 Retrait 800,000", "12/10/2026 Virement 1600,000"],
        "5 000,000",
        "5 800,000",
      );
      assert.deepEqual(r.lignes, []);
      assert.equal(r.fermeture.statut, "absent");
    });

    it("les totaux imprimés après le nouveau solde contraignent encore la fermeture", () => {
      const repere = (code: string) =>
        contexte.grille.champs.find((c) => c.code === code)!.reperes_fr![0]!;
      const mouvements = [
        "05/10/2026 Virement reçu client 2 000,000",
        "12/10/2026 Prélèvement loyer 1 200,000",
      ];
      const totaux = (debits: string, credits: string) => [
        `${repere("total_debits")} ${debits}`,
        `${repere("total_credits")} ${credits}`,
      ];
      // Débits et crédits inversés : la preuve imprimée contredit le seul sens qui ferme.
      const contraire = extrait(
        mouvements,
        "5 000,000",
        "5 800,000",
        totaux("2 000,000", "1 200,000"),
      );
      assert.deepEqual(contraire.lignes, []);
      assert.equal(contraire.fermeture.statut, "absent");
      // Les mêmes totaux dans le bon sens : prouvé, et les deux totaux sont rendus.
      const juste = extrait(mouvements, "5 000,000", "5 800,000", totaux("1 200,000", "2 000,000"));
      assert.equal(juste.fermeture.statut, "prouve");
      assert.equal(juste.lignes.length, 2);
      assert.equal(juste.fermeture.totalDebits, "1200000");
      assert.equal(juste.fermeture.totalCredits, "2000000");
    });

    it("un solde au sens écrit en toutes lettres ne se suppose pas créditeur", () => {
      const r = extrait(["05/10/2026 Virement 2 000,000"], "5 000,000", "Débiteur 7 000,000");
      assert.deepEqual(r.lignes, []);
    });

    it("un montant posé sous sa colonne garde son sens, et la fermeture le confirme", () => {
      const plan = planDesLignes([
        { texte: "Date Libellé Débit Crédit" },
        { texte: "01/10/2026 Ancien solde 5 000,000" },
        { texte: "05/10/2026 Virement 2 000,000" },
        { texte: "31/10/2026 Nouveau solde 3 000,000" },
      ]);
      const yVirement = plan.find((x) => x.text === "Virement")!.y0;
      // Les colonnes à droite de la page, et les deux jetons du montant (« 2 », « 000,000 »)
      // posés sous l'en-tête de l'une d'elles.
      const X = { Débit: 0.6, Crédit: 0.75 } as const;
      const sous = (colonne: keyof typeof X) =>
        plan.map((t) =>
          t.text in X
            ? { ...t, x0: X[t.text as keyof typeof X], x1: X[t.text as keyof typeof X] + 0.05 }
            : t.y0 === yVirement && t.text === "2"
              ? { ...t, x0: X[colonne] - 0.012, x1: X[colonne] - 0.004 }
              : t.y0 === yVirement && t.text === "000,000"
                ? { ...t, x0: X[colonne], x1: X[colonne] + 0.05 }
                : t,
        );
      const lire = (p: typeof plan) =>
        lireLesLignesDuReleve(
          jetonsDuSudoku(p, deviseDEssai(3), contexte, false),
          contexte.grille,
          3,
        );
      // « 2 000,000 » sous « Débit » : le plan le dit, la fermeture (5 000 − 2 000) le confirme.
      assert.deepEqual(
        lire(sous("Débit")).lignes.map((l) => [l.ligne_debit ?? null, l.ligne_credit ?? null]),
        [["2000000", null]],
      );
      // Le même montant sous « Crédit » contredit la fermeture : aucune ligne.
      assert.deepEqual(lire(sous("Crédit")).lignes, []);
    });
  });
});
