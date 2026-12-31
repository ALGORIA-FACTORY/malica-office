import { describe, expect, it } from "vitest";

import { arretLisible, sansCoupure, texteSansMiseEnForme } from "../ecriture-de-la-reponse";

const montre = (texte: string, place: number) => texte.slice(0, arretLisible(texte, place));

describe("une réponse qui s'écrit", () => {
  it("s'arrête à la fin d'un mot", () => {
    expect(montre("La retenue est due.", 5)).toBe("La retenue");
    expect(montre("La retenue est due.", 99)).toBe("La retenue est due.");
  });

  it("ne coupe pas un gras", () => {
    expect(montre("Vous payez **8 215 dinars** au total.", 14)).toBe("Vous payez **8 215 dinars**");
  });

  it("montre un tableau d'un seul coup", () => {
    const tableau = "| A | B |\n|---|---|\n| 1 | 2 |";
    expect(montre(`${tableau}\nLa suite vient.`, 3)).toBe(tableau);
  });
});

describe("une réponse copiée ou lue à voix haute", () => {
  it("perd ses astérisques, ses dièses et ses barres, jamais un mot", () => {
    expect(
      texteSansMiseEnForme(
        "## Le calcul\nVous versez **8 215 dinars**.\n| Poste | Montant |\n|---|--:|\n| Retenue | **1 785** |\nFAC_2026-001 - 3 * 4",
      ),
    ).toBe(
      "Le calcul\nVous versez 8 215 dinars.\nPoste\tMontant\nRetenue\t1 785\nFAC_2026-001 - 3 * 4",
    );
  });
});

it("un montant et un pourcentage ne se coupent pas, un numéro et une date restent tels quels", () => {
  expect(sansCoupure("10 000 000 DT à 19 %, le 28 janvier 2027, article 15 2026")).toBe(
    "10\u00a0000\u00a0000 DT à 19\u00a0%, le 28 janvier 2027, article 15 2026",
  );
});
