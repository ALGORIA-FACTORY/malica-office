/**
 * Le banc sans IA compte juste : ses conversions de la vérité, et son rapport.
 * Le banc lui-même tourne contre une base et l'OCR (voir l'en-tête du module).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  separation,
  dateIso,
  enUnites,
  gardeDuReleve,
  releveALaCote,
  lecteurDuBanc,
  matriculePiege,
  mesurerLesChamps,
  plafonnerLesAppels,
  promouvoirLOmbre,
  rapport,
  releveAccepte,
  type MesureDeLaPiece,
  type PieceDuBanc,
} from "./banc-sans-ia.ts";
import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import type { ContexteDuSudoku } from "./sudoku.ts";
import type { SortieDuSudoku } from "@malica/sudoku";

describe("banc sans IA — la vérité, convertie sans flottant", () => {
  it("un montant décimal en unités de l'exposant, chiffres orientaux compris", () => {
    assert.equal(enUnites("841.849", 3), 841849n);
    assert.equal(enUnites("385", 3), 385000n);
    assert.equal(enUnites("٨٤١.٨٤٩", 3), 841849n);
    assert.equal(
      enUnites("1.0001", 3),
      null,
      "une précision que la devise n'a pas n'est pas un montant",
    );
    assert.equal(enUnites("abc", 3), null);
  });

  it("une date de la vérité en ISO", () => {
    assert.equal(dateIso("08/08/2026"), "2026-08-08");
    assert.equal(dateIso("2026-02-04"), "2026-02-04");
  });
});

describe("banc sans IA — le rapport", () => {
  const piece = (id: string, issues: MesureDeLaPiece["champs"]): MesureDeLaPiece => ({
    corpus: "essai",
    id,
    type: "facture_achat",
    grille: "facture",
    rendu: "pdf",
    langue: "fr",
    gabarit: null,
    lecteur: "pdf-text",
    releveMs: 1,
    sudokuMs: 1,
    issue: "prouvee",
    raison: null,
    sens: { attendu: "achat", lu: "vente", juste: false, raison: null },
    champs: issues,
  });

  it("compte juste / faux / silence / inventé, et nomme l'échange de parties", () => {
    const r = rapport([
      piece("1", [
        { champ: "total_ht", expert: "montant", issue: "juste", attendu: "1", lu: "1000" },
        { champ: "total_ttc", expert: "montant", issue: "faux", attendu: "2", lu: "1000" },
        {
          champ: "date_emission",
          expert: "date",
          issue: "silence",
          attendu: "2026-01-01",
          lu: null,
        },
      ]),
    ]);
    assert.match(r, /\| tous les champs \| 1 \| 1 \| 1 \| 0 \| 1 \| 0 \| 0 \| 33\.3 % \|/u);
    assert.match(r, /échangés : 1/u);
  });

  it("nomme l'émetteur faux qu'une pièce lue sans IA affirmerait", () => {
    const avec = (id: string, juste: boolean) => ({
      ...piece(id, []),
      production: {
        sansIa: true,
        sansIaAvantRelecture: true,
        relue: false,
        manque: [],
        emetteur: { lu: juste ? "Papeterie El Kiteb" : "Client: ALGORIA FACTORY SARL", juste },
      },
    });
    const r = rapport([avec("1", true), avec("2", false)]);
    assert.match(
      r,
      /Émetteur affirmé par les pièces lues sans IA : 1 juste\(s\), 1 faux \(essai\/2 « Client: ALGORIA FACTORY SARL »\)/u,
    );
  });

  it("sépare les pièces : prouvées (moteur, piège, crayon), pièce défaillante, moteur à améliorer", () => {
    const avec = (
      manque: string[],
      aConfirmer: string[],
      champs: MesureDeLaPiece["champs"],
    ): MesureDeLaPiece => ({
      ...piece("p", champs),
      production: { sansIa: false, sansIaAvantRelecture: false, relue: false, manque, aConfirmer },
    });
    const nom = (issue: "juste" | "signale" | "silence", signaleFaux = false) => ({
      champ: "raison_sociale_emetteur",
      expert: "texte",
      issue,
      attendu: "PAPETERIE EL KITEB",
      lu: issue === "silence" ? null : signaleFaux ? "Nettoyage de bureaux" : "PAPETERIE EL KITEB",
      ...(signaleFaux ? { signaleFaux } : {}),
    });
    const piege = {
      champ: "matricule_fiscal_emetteur",
      expert: "matricule",
      issue: "juste" as const,
      attendu: "(piège : 1176339/K/T/000, matricule invalide, à ne pas prouver)",
      lu: null,
    };
    assert.equal(
      separation({
        ...piece("s", []),
        production: { sansIa: true, sansIaAvantRelecture: true, relue: false, manque: [] },
      }),
      "seule",
    );
    assert.equal(separation(avec(["emetteur_matricule"], [], [piege])), "piege");
    // la proposition juste se valide d'une confirmation
    assert.equal(separation(avec(["emetteur_nom"], ["emetteur_nom"], [nom("signale")])), "crayon");
    assert.equal(
      separation(
        avec(["emetteur_matricule", "emetteur_nom"], ["emetteur_nom"], [piege, nom("signale")]),
      ),
      "crayon",
    );
    // une proposition fausse, une valeur à saisir ou les montants ne se valident pas ainsi
    assert.equal(
      separation(avec(["emetteur_nom"], ["emetteur_nom"], [nom("signale", true)])),
      "moteur",
    );
    assert.equal(separation(avec(["emetteur_nom"], [], [nom("silence")])), "moteur");
    assert.equal(separation(avec(["montants"], [], [])), "moteur");
    // absente de la lecture, ou pas sur la pièce : le refus est juste, la pièce est à compléter
    assert.equal(
      separation(avec(["emetteur_nom"], [], [{ ...nom("silence"), normal: true }])),
      "piece",
    );
    assert.equal(
      separation(avec(["emetteur_nom"], [], [{ ...nom("silence"), attendu: null }])),
      "piece",
    );
    // sans vérité, rien n'est jugé juste
    assert.equal(separation(avec(["numero"], ["numero"], [])), "moteur");
  });

  it("compte la classification par le titre, et nomme la pièce désignée à tort", () => {
    const classee = (id: string, attendue: string, lue: string | null) => ({
      ...piece(id, []),
      grille: attendue,
      classification: { attendue, lue },
    });
    const r = rapport([
      classee("f", "facture", null),
      classee("b", "bulletin_paie", "bulletin_paie"),
      classee("n", "note_frais", null),
      classee("v", "virement", "avis_debit"),
    ]);
    assert.match(r, /Classification par le titre : 2 \/ 4 pièces désignées juste/u);
    assert.match(r, /bulletin_paie 1\/1 · facture 1\/1/u);
    assert.match(r, /désignées à tort : 1 — essai\/v \(virement → avis_debit\)/u);
  });
});

describe("banc sans IA — le lecteur Qwen, choisi et jamais par repli", () => {
  const cles = { QWEN_API_KEY: "k", QWEN_BASE_URL: "https://exemple.invalid" };

  it("PaddleOCR par défaut ; Qwen seulement demandé, et avec ses deux clés", () => {
    assert.equal(lecteurDuBanc(undefined, {}), "paddle");
    assert.equal(lecteurDuBanc("paddle", cles), "paddle");
    assert.equal(lecteurDuBanc("qwen", cles), "qwen");
    assert.throws(() => lecteurDuBanc("qwen", {}), /QWEN_API_KEY, QWEN_BASE_URL/u);
    assert.throws(() => lecteurDuBanc("qwen", { ...cles, QWEN_BASE_URL: " " }), /QWEN_BASE_URL/u);
    assert.throws(() => lecteurDuBanc("mistral", cles), /lecteur inconnu/u);
  });

  it("un relevé d'un autre lecteur est refusé ; la couche de texte passe devant les deux", () => {
    assert.equal(releveAccepte("vision", "qwen"), true);
    assert.equal(releveAccepte("paddle", "qwen"), false, "Qwen demandé, PaddleOCR rendu : panne");
    assert.equal(releveAccepte("vision", "paddle"), false);
    assert.equal(releveAccepte("paddle", "paddle"), true);
    assert.equal(releveAccepte("pdf-text", "qwen"), true);
    assert.equal(releveAccepte("pdf-text", "paddle"), true);
  });

  it("les relevés de Qwen se gardent à part de ceux de PaddleOCR", () => {
    assert.equal(gardeDuReleve("/c", "algoria-001", "paddle"), "/c/algoria-001.json");
    assert.equal(gardeDuReleve("/c", "algoria-001", "qwen"), "/c/algoria-001.qwen.json");
  });

  it("la borne de lecture entre dans le nom du relevé gardé : 1600 px n'est pas 2339 px", () => {
    assert.equal(releveALaCote("/c/algoria-001.json", 1600), "/c/algoria-001.1600px.json");
    assert.equal(
      releveALaCote("/c/algoria-001.qwen.json", 2339),
      "/c/algoria-001.qwen.2339px.json",
    );
    assert.notEqual(
      releveALaCote(gardeDuReleve("/c", "reel-carte.jpg", "paddle"), 1600),
      releveALaCote(gardeDuReleve("/c", "reel-carte.jpg", "paddle"), 2339),
    );
  });

  it("au-delà du plafond, l'appel n'est pas émis", async () => {
    let emis = 0;
    const origine = (() => {
      emis += 1;
      return Promise.resolve(new Response("{}"));
    }) as typeof fetch;
    const p = plafonnerLesAppels(2, origine);
    await p.fetch("https://exemple.invalid/1");
    await p.fetch("https://exemple.invalid/2");
    await assert.rejects(p.fetch("https://exemple.invalid/3"), /plafond d'appels atteint \(2\)/u);
    assert.equal(emis, 2);
    assert.equal(p.appels(), 2);
  });
});

describe("banc sans IA — la remise globale fermée par les lignes", () => {
  it("se juge comme la production l'inscrit, sous son champ", () => {
    const contexte = {
      regles: REGLES_DE_LECTURE_D_ESSAI,
      pack: { formats: {} },
      grille: {
        champs: [{ code: "remise_globale", type: "montant", expert: "montant" }],
        preuves: [
          {
            code: "L01",
            statut: "defaut_a_valider",
            expression: { op: "lignes", remise_globale: "remise_globale?" },
          },
        ],
      },
    } as unknown as ContexteDuSudoku;
    const piece = {
      concepts: { remise_globale: "27.250" },
      confondus: {},
      verite: "complete",
    } as unknown as PieceDuBanc;
    const sortie = {
      champs: {},
      lignes: {
        statut: "prouve",
        instances: [],
        remise_globale: { valeur: "27250", refs: [{ page: 1, ordinal: 9 }] },
      },
    } as unknown as SortieDuSudoku;
    const [m] = mesurerLesChamps(piece, contexte, 3, sortie);
    assert.equal(m?.champ, "remise_globale");
    assert.equal(m?.issue, "juste");
  });
});

describe("banc sans IA — le matricule piège", () => {
  const contexte = {
    regles: REGLES_DE_LECTURE_D_ESSAI,
    pack: {
      formats: {
        [REGLES_DE_LECTURE_D_ESSAI.codeDuMatricule]:
          "[0-9]{7}[A-Za-z]?/[ABPDNabpdn]/[MCPNEmcpne]/[0-9]{3}",
      },
    },
  } as unknown as Pick<ContexteDuSudoku, "regles" | "pack">;

  it("reconnaît les codes que le pack refuse et l'identifiant étranger", () => {
    assert.equal(matriculePiege("1176339/K/T/000", contexte), true);
    assert.equal(matriculePiege("EIN 91-1234567", contexte), true);
  });

  it("ne prend pas pour piège un matricule valide, avec ou sans sa lettre", () => {
    assert.equal(matriculePiege("1958330V/A/M/000", contexte), false);
    assert.equal(matriculePiege("0774123/D/N/000", contexte), false);
    // une lettre que le calcul ne confirme pas n'est pas un piège (DEC-SOC-06)
    assert.equal(matriculePiege("0234598J/A/M/000", contexte), false);
  });
});

describe("banc sans IA — l'ombre promue, plusieurs passes (Lot 8)", () => {
  const sortie = (issue: string, ht: string, ombre?: object) =>
    ({
      issue,
      champs: { total_ht: { statut: issue === "prouvee" ? "prouve" : "signale", valeur: ht } },
      ...(ombre ? { ombre } : {}),
    }) as unknown as SortieDuSudoku;
  const moteurDe = (s: SortieDuSudoku) => () => s;
  const entree = {} as Parameters<ReturnType<typeof promouvoirLOmbre>>[0];

  it("une seule lecture prouvée tient lieu de l'actif", () => {
    const a = sortie("aucune", "1", {
      taux_implicites: sortie("aucune", "1"),
      sudoku_complexe: sortie("prouvee", "9"),
    });
    const m = promouvoirLOmbre("taux_implicites,sudoku_complexe", moteurDe(a));
    assert.equal(m(entree).issue, "prouvee");
    assert.equal(m(entree).champs["total_ht"]?.valeur, "9");
  });

  it("deux lectures prouvées qui diffèrent : un doute, l'actif reste", () => {
    const a = sortie("aucune", "1", {
      reconciliation_globale: sortie("prouvee", "8"),
      sudoku_complexe: sortie("prouvee", "9"),
    });
    const m = promouvoirLOmbre("reconciliation_globale,sudoku_complexe", moteurDe(a));
    assert.equal(m(entree), a);
  });

  it("deux lectures prouvées identiques : l'une d'elles", () => {
    const a = sortie("aucune", "1", {
      reconciliation_globale: sortie("prouvee", "9"),
      sudoku_complexe: sortie("prouvee", "9"),
    });
    const m = promouvoirLOmbre("reconciliation_globale,sudoku_complexe", moteurDe(a));
    assert.equal(m(entree).issue, "prouvee");
  });

  it("aucune ne se prouve : la première qui rejoue, dans l'ordre donné", () => {
    const r = sortie("signalee", "2");
    const a = sortie("aucune", "1", { rangees_candidates: r });
    const m = promouvoirLOmbre("taux_implicites,rangees_candidates", moteurDe(a));
    assert.equal(m(entree), r);
  });

  it("une passe inconnue ou nommée deux fois est refusée", () => {
    const a = sortie("aucune", "1");
    assert.throws(() => promouvoirLOmbre("taux_implicites,inconnue", moteurDe(a)));
    assert.throws(() => promouvoirLOmbre("taux_implicites,taux_implicites", moteurDe(a)));
  });
});
