/**
 * Le haut d'une pièce se lit ligne par ligne, et le refus ne cite que la ligne de son titre.
 *
 *   node --experimental-strip-types --test src/scan/le-haut-de-la-piece.test.ts
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { lignesCitees, texteDuHaut } from "./le-haut-de-la-piece.ts";

const mot = (text: string, x0: number, y0: number) => ({
  text,
  x0,
  y0,
  x1: x0 + text.length * 0.01,
  y1: y0 + 0.02,
});

describe("le haut de la pièce", () => {
  const JETONS = [
    // une ligne dont les mots n'ont pas tout à fait la même hauteur, dans le désordre
    mot("LIVRAISON", 0.68, 0.05),
    mot("SOCIÉTÉ", 0.05, 0.051),
    mot("ALPHA", 0.13, 0.05),
    mot("BON", 0.6, 0.052),
    mot("DE", 0.64, 0.051),
    mot("Client", 0.05, 0.1),
    mot("BÊTA", 0.12, 0.1),
  ];

  it("un saut entre deux lignes, et à un grand blanc : la raison sociale n'est pas le titre", () => {
    assert.equal(texteDuHaut(JETONS, 2.5), "SOCIÉTÉ ALPHA\nBON DE LIVRAISON\nClient BÊTA");
    assert.equal(texteDuHaut(JETONS), "SOCIÉTÉ ALPHA BON DE LIVRAISON\nClient BÊTA");
    assert.equal(texteDuHaut([]), null);
  });

  it("la citation s'arrête aux lignes que le motif couvre", () => {
    const texte = "SOCIÉTÉ ALPHA\nBON DE\nLIVRAISON N° 12\nClient BÊTA";
    const m = /bon\s+de\s+livraison/iu.exec(texte)!;
    assert.equal(lignesCitees(texte, m.index, m[0].length), "BON DE LIVRAISON N° 12");
    assert.equal(lignesCitees("DEVIS", 0, 5), "DEVIS");
  });
});
