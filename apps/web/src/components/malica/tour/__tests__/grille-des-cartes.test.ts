/**
 * G-04 (recette du 3 décembre 2026) : à 360 px en arabe, la section Fiscalité débordait de l'écran.
 * La grille des cartes d'une section avait une colonne implicite `auto` : le tableau large (défilant)
 * d'une carte imposait sa largeur à TOUTE la colonne, et en RTL le débordement partait à gauche.
 * La colonne est bornée (`minmax(0, 1fr)`) : le tableau défile dans sa carte, la page tient.
 * Preuve faite dans un vrai navigateur à 360 px en arabe (recette du 3 décembre 2026).
 */
import { describe, expect, it } from "vitest";

import { GRILLE_DES_CARTES } from "../commun";

describe("la grille des cartes d'une section de la tour", () => {
  it("borne sa colonne à la largeur de l'écran", () => {
    expect(GRILLE_DES_CARTES.split(" ")).toContain("grid-cols-[minmax(0,1fr)]");
  });
});
