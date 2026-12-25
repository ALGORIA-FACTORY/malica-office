/**
 * Une feuille photographiée de loin garde les pixels que la photo avait (F-02).
 *
 * La photo était réduite à `MAX_SIDE` avant d'être recadrée : une feuille qui en occupait la
 * moitié sortait à la moitié de ce côté, et ses petits chiffres avec elle.
 */
import { describe, expect, it } from "vitest";

import { MAX_SIDE } from "../pdf-d-images";
import { zoomDuRedressement } from "../scanner";

describe("la feuille se redresse depuis la photo, pas depuis sa réduction", () => {
  it("une feuille sur la moitié d'une grande photo atteint le côté d'une page", () => {
    const echelle = MAX_SIDE / 4000;
    expect((MAX_SIDE / 2) * zoomDuRedressement(MAX_SIDE / 2, echelle)).toBeCloseTo(MAX_SIDE);
  });

  it("on ne dépasse jamais les pixels de la photo", () => {
    const echelle = MAX_SIDE / 2000;
    expect(zoomDuRedressement(MAX_SIDE / 3, echelle)).toBeCloseTo(1 / echelle);
  });

  it("une photo déjà petite, ou une feuille qui remplit le cadre, ne change pas", () => {
    expect(zoomDuRedressement(700, 1)).toBe(1);
    expect(zoomDuRedressement(MAX_SIDE, 0.4)).toBe(1);
    // La diagonale d'une feuille de biais peut dépasser le côté : jamais de réduction ici.
    expect(zoomDuRedressement(MAX_SIDE * 1.1, 0.4)).toBe(1);
  });
});
