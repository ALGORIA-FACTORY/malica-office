/**
 * La seconde lecture d'une pièce hors facture ne reprend rien de sûr (27 décembre 2026).
 *
 *   node --experimental-strip-types --import ./src/garde-base-de-test.ts \
 *     --test src/malica/lecture/hors-facture/seconde-lecture.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import type { PieceTypee } from "./lecture-typee.ts";
import { nomSelonLaFiche, secondeTypeeRetenue, type LectureTypee } from "./seconde-lecture.ts";

type Statut = PieceTypee["champs"][string]["statut"];

const lecture = (champs: Record<string, string>, statut: Statut = "conforme"): LectureTypee => ({
  grille: "essai",
  attendus: ["nom", "numero"],
  textes: new Set(["nom"]),
  piece: {
    champs: Object.fromEntries(
      Object.entries(champs).map(([code, valeur]) => [code, { valeur, refs: [], statut }]),
    ),
    rangees: [],
    releve: null,
  } as unknown as PieceTypee,
});

describe("la seconde lecture trouve le champ manquant", () => {
  const gardee = (avant: string, apres: string, statut?: Statut) =>
    secondeTypeeRetenue(
      lecture({ nom: avant }, statut),
      lecture({ nom: apres, numero: "1" }),
      false,
    );

  it("le même nom, à un accent, une marque ou un mot mal lu près : gardée", () => {
    assert.ok(gardee("SOCIETE ALPHA", "Société Alpha."));
    assert.ok(gardee("9 RUE DU JASM1N", "9 RUE DU JASMIN"));
    assert.ok(gardee("ALPHABETA", "ALPHA BETA"));
  });

  it("un autre nom, ou un nom prouvé qui change : la première reste", () => {
    assert.equal(gardee("SOCIETE ALPHA", "SOCIETE BETA"), false);
    assert.equal(gardee("9 RUE DU JASM1N", "9 RUE DU JASMIN", "prouve"), false);
  });

  it("un numéro lu ne change jamais", () => {
    const avant = { ...lecture({ numero: "1" }), attendus: ["nom", "numero"] };
    assert.equal(secondeTypeeRetenue(avant, lecture({ nom: "ALPHA", numero: "2" }), false), false);
    assert.ok(secondeTypeeRetenue(avant, lecture({ nom: "ALPHA", numero: "1" }), false));
  });
});

describe("un nom lu avec des points imprimés se compare à la fiche", () => {
  it("les mêmes lettres : celles de la pièce, les séparateurs de la fiche", () => {
    assert.equal(nomSelonLaFiche("SOC.I.ETE ALPHA", "Societe Alpha"), "SOCIETE ALPHA");
    assert.equal(nomSelonLaFiche("SOCIETEALPHA", "Société Alpha"), "SOCIETE ALPHA");
    assert.equal(nomSelonLaFiche("ALPHA SARL", "Alpha S.A.R.L"), "ALPHA S.A.R.L");
  });

  it("une lettre de plus, de moins ou d'autre : rien ne se corrige", () => {
    assert.equal(nomSelonLaFiche("SOC.I.ETE ALPHB", "Societe Alpha"), null);
    assert.equal(nomSelonLaFiche("SOCIETE ALPH", "Societe Alpha"), null);
    assert.equal(nomSelonLaFiche("...", "Societe Alpha"), null);
    assert.equal(nomSelonLaFiche("ALPHA", ""), null);
  });
});
