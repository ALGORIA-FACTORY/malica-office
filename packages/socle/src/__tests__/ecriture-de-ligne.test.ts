/**
 * L'écriture d'une sortie du relevé (décision du dirigeant, 24 décembre 2026) : le montant se
 * répartit sur le modèle sans rien deviner, et chaque choix de taxe donne sa variante exacte.
 */
import { describe, expect, it } from "vitest";

import {
  comptesATaxer,
  composerLEcriture,
  type LigneDeModele,
} from "../engines/banque/ecriture-de-ligne.ts";
import { reconnaitre } from "../engines/banque/frais-de-ligne.ts";

const FRAIS: LigneDeModele[] = [
  { compte: "627", libelle: "Services bancaires", grandeur: "commission" },
  { compte: "4366", libelle: "TVA déductible", grandeur: "tva" },
];
const taux = [
  { code: "TVA19", taux: "0.19" },
  { code: "EXO", taux: "0" },
];
const composer = (o: Partial<Parameters<typeof composerLEcriture>[0]>) =>
  composerLEcriture({
    ligneId: "l",
    montant: "15",
    modele: FRAIS,
    mariee: null,
    estUneTva: false,
    taux,
    decimales: 3,
    ...o,
  });
const dit = (lignes: ReturnType<typeof composerLEcriture>["lignes"]) =>
  lignes.map((l) => [l.ligneId, l.account_code, l.debit, l.tax_code]);

describe("l'écriture d'une sortie du relevé", () => {
  it("une seule ligne au modèle prend tout le montant, à l'unité de la devise", () => {
    const r = composer({ modele: [{ compte: "651", libelle: "Intérêts", grandeur: "agios" }] });
    expect(dit(r.lignes)).toEqual([["l", "651", "15.000", null]]);
    expect(r.variantes).toEqual([]);
  });

  it("une échéance ne devine pas sa part d'intérêts : les deux montants restent à saisir", () => {
    const r = composer({
      modele: [
        { compte: "16", libelle: "Emprunts", grandeur: "part_principal" },
        { compte: "651", libelle: "Intérêts", grandeur: "part_interets" },
      ],
    });
    expect(dit(r.lignes)).toEqual([
      ["l", "16", "", null],
      ["l", "651", "", null],
    ]);
  });

  it("une commission et sa TVA au relevé : les deux montants imprimés, chacun pour sa ligne", () => {
    const r = composer({
      montant: "12",
      mariee: { ligneId: "t", montant: "2.280", taxCode: "TVA19" },
    });
    expect(dit(r.lignes)).toEqual([
      ["l", "627", "12.000", "TVA19"],
      ["t", "4366", "2.280", "TVA19"],
    ]);
    expect(r.variantes).toEqual([]);
  });

  it("une commission sans sa TVA attend la taxe : 15,000 TTC donne 12,605 et 2,395, ou exonéré", () => {
    const r = composer({});
    expect(dit(r.lignes)).toEqual([["l", "627", "15.000", null]]);
    expect(r.variantes.map((v) => [v.code, dit(v.lignes)])).toEqual([
      [
        "TVA19",
        [
          ["l", "627", "12.605", "TVA19"],
          ["l", "4366", "2.395", "TVA19"],
        ],
      ],
      ["EXO", [["l", "627", "15.000", "EXO"]]],
    ]);
  });

  it("une devise sans décimale se répartit sans perdre une unité", () => {
    const r = composer({ montant: "5000", decimales: 0, taux: [{ code: "T18", taux: "0.18" }] });
    expect(dit(r.variantes[0]!.lignes)).toEqual([
      ["l", "627", "4237", "T18"],
      ["l", "4366", "763", "T18"],
    ]);
  });

  it("une TVA sans ses frais ne se partage pas : son taux se choisit, jamais « exonéré »", () => {
    const r = composer({ montant: "2.28", estUneTva: true });
    expect(dit(r.lignes)).toEqual([["l", "4366", "2.280", null]]);
    expect(r.variantes.map((v) => [v.code, dit(v.lignes)])).toEqual([
      ["TVA19", [["l", "4366", "2.280", "TVA19"]]],
    ]);
  });

  it("un motif nul ne reconnaît rien ; le premier qui répond l'emporte, sans accents ni casse", () => {
    const ligne = {
      id: "l",
      at: "2026-01-31",
      label: "Échéance prêt 04/36",
      montant: "-1",
      reference: null,
    };
    const motifs = [
      { code: "frais", motif: null },
      { code: "pret", motif: "\\bECHEANCE\\b.*\\bPRET\\b" },
      { code: "autre", motif: "." },
    ];
    expect(reconnaitre(ligne, motifs)?.code).toBe("pret");
    expect(reconnaitre(ligne, motifs.slice(0, 1))).toBeUndefined();
  });

  it("exige un code sur la TVA toujours, et sur les comptes du modèle quand il porte une taxe", () => {
    expect([...comptesATaxer("4366", composer({}))]).toEqual(["4366", "627"]);
    const interets = composer({
      modele: [{ compte: "651", libelle: "Intérêts", grandeur: "agios" }],
    });
    expect([...comptesATaxer("4366", interets)]).toEqual(["4366"]);
    expect([...comptesATaxer(null, interets)]).toEqual([]);
  });
});
