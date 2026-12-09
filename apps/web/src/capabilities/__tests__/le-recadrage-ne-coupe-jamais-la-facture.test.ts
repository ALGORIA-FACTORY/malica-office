import { describe, expect, it } from "vitest";

import { bordsDejaPapier, coinsARedresser, quadPlausible, type Point } from "../scanner";

/**
 * Le recadrage ne coupe jamais la facture (recette du 20 octobre 2026).
 *
 * Une facture A4 envoyée en image avait été recadrée sur sa moitié haute : le
 * détecteur avait pris un cadre du tableau pour les bords de la feuille, et
 * les totaux étaient perdus.
 */

function image(w: number, h: number, remplir: (x: number, y: number) => number): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = remplir(x, y);
      const i = (y * w + x) * 4;
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
      data[i + 3] = 255;
    }
  }
  return { width: w, height: h, data, colorSpace: "srgb" } as ImageData;
}

const rectangle = (x0: number, y0: number, x1: number, y1: number): Point[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

describe("le recadrage ne coupe jamais la facture", () => {
  it("un cadre de tableau dans la moitié haute n'est pas une feuille", () => {
    // 1240×1754 réduit à 452×640 : un cadre de 400×180 couvre 25 % de l'image.
    expect(quadPlausible(rectangle(26, 40, 426, 220), 452, 640)).toBe(false);
  });

  it("une feuille photographiée qui occupe l'essentiel du cadre l'est", () => {
    expect(quadPlausible(rectangle(30, 25, 420, 610), 452, 640)).toBe(true);
  });

  it("un scan dont les bords sont blancs est déjà la page", () => {
    const scan = image(200, 280, (x, y) => (x > 20 && x < 180 && y > 20 && y < 260 ? 60 : 250));
    expect(bordsDejaPapier(scan)).toBe(true);
  });

  it("une photo sur un bureau sombre n'est pas déjà la page", () => {
    const photo = image(200, 280, (x, y) => (x > 30 && x < 170 && y > 30 && y < 250 ? 240 : 70));
    expect(bordsDejaPapier(photo)).toBe(false);
  });

  /*
   * Pilote du 8 décembre 2026, images importées : les coins rendus par le modèle de la cascade
   * et ceux du détecteur de la maison, relevés sur la réduction 451×639 des pièces fictives 150
   * (carte posée sur une feuille, sur un bureau) et 145 (CNSS scannée, une bande d'ombre à
   * droite), par le vrai code dans Chromium.
   */
  const CARTE_MODELE: Point[] = [
    { x: 35.5, y: 29.1 },
    { x: 418.1, y: 99.2 },
    { x: 382.3, y: 500 },
    { x: 20.6, y: 464 },
  ];
  const CARTE_MAISON: Point[] = [
    { x: 35, y: 28 },
    { x: 436, y: 48 },
    { x: 391, y: 599 },
    { x: 16, y: 572 },
  ];

  it("des coins du modèle qui coupent la feuille cèdent à ceux qui l'englobent", () => {
    expect(coinsARedresser(CARTE_MODELE, CARTE_MAISON, 451, 639)).toEqual(CARTE_MAISON);
  });

  it("des coins du modèle qui ne sont pas englobés restent ceux du modèle", () => {
    // La maison a pris autre chose (un cadre décalé) : rien ne dit que le modèle a coupé.
    const ailleurs: Point[] = [
      { x: 120, y: 28 },
      { x: 450, y: 28 },
      { x: 450, y: 638 },
      { x: 120, y: 638 },
    ];
    expect(coinsARedresser(CARTE_MODELE, ailleurs, 451, 639)).toEqual(CARTE_MODELE);
  });

  it("une image qui est déjà la page n'est pas redressée, même quand le modèle la rogne", () => {
    const cnssModele: Point[] = [
      { x: 15, y: 27.8 },
      { x: 438.5, y: 25.1 },
      { x: 429.4, y: 631.8 },
      { x: 49.8, y: 629.7 },
    ];
    const cadreEntier = rectangle(0, 0, 444, 639);
    expect(coinsARedresser(cnssModele, cadreEntier, 445, 640)).toBeNull();
  });

  it("des coins que personne d'autre ne conteste sont gardés ; aucun coin, aucun redressement", () => {
    expect(coinsARedresser(CARTE_MAISON, null, 451, 639)).toEqual(CARTE_MAISON);
    expect(coinsARedresser(null, CARTE_MAISON, 451, 639)).toBeNull();
    // Un cadre de tableau n'est pas une feuille, d'où qu'il vienne.
    expect(coinsARedresser(rectangle(26, 40, 426, 220), null, 452, 640)).toBeNull();
  });
});
