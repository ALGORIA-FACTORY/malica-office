import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { plageAmputee, recollerLesMilliers } from "./recoller-les-milliers.ts";
import type { PageToken } from "./token-plan.ts";

/**
 * Les milliers d'un montant arabe ne se perdent pas — OCR-39 et OCR-42.
 *
 * ================================================================= POURQUOI
 *
 * Recette du 27 novembre 2026, ligne OCR-42 : la vente arabe « HT 25 107,734,
 * TVA 4 770,469, TTC 29 879,203 » est sortie HT 107,734, TVA 770,469,
 * TTC 879,203 — les milliers (25 000, 4 000, 29 000) perdus sur les trois
 * montants, sans aucun drapeau ; la fiche a refusé de conclure, mais l'écran de
 * lecture annonçait « Lue ». OCR-39 (même famille) : « 5 079,844 » lu
 * « 8 079,844 » sur le millier.
 *
 * La pièce du pilote n'est pas dans le dépôt. Ces plans sont des fixtures
 * SYNTHÉTIQUES, construites des seuls montants du constat. Elles reproduisent
 * les deux formes que le recollage et le garde de l'amputation ne savaient pas
 * voir, et qui sont celles d'une facture arabe :
 *
 *   ① l'ORDRE de lecture. Une ligne arabe se lit de droite à gauche : le
 *      lecteur relève « 107,734 » AVANT « 25 », alors que « 25 » est imprimé à
 *      gauche. Le recollage suivait l'ordinal, jamais la géométrie : il ne
 *      voyait jamais « 25 » après « 107,734 », et le montant restait coupé.
 *   ② les CHIFFRES. Les chiffres arabes-indiens (« ٢٥ », « ١٠٧٫٧٣٤ ») n'étaient
 *      pas des chiffres pour les expressions du recollage (`\d` ne couvre que
 *      0-9) : ni recollés, ni gardés par le garde de l'amputation — la plage
 *      « ١٠٧٫٧٣٤ » passait entière.
 */

const jeton = (
  ordinal: number,
  text: string,
  x0: number,
  y0 = 0.5,
  largeurDeCaractere = 0.01,
): PageToken => ({
  page: 1,
  ordinal,
  text,
  x0,
  y0,
  x1: x0 + largeurDeCaractere * [...text].length,
  y1: y0 + 0.014,
});

const texteDe = (plan: readonly PageToken[], ordinal: number) =>
  plan.find((t) => t.ordinal === ordinal)?.text;

describe("① une ligne arabe se lit de droite à gauche : le millier suit le montant", () => {
  // « 25 » est imprimé à gauche (x0 = 0.20), « 107,734 » à droite (x0 = 0.24) :
  // le lecteur arabe rend le montant d'abord, le millier ensuite.
  const plan = [jeton(10, "107,734", 0.24), jeton(11, "25", 0.2)];

  it("recolle « 25 » à « 107,734 » d'après la position, pas l'ordinal", () => {
    const recolle = recollerLesMilliers(plan);
    assert.equal(recolle.length, 1);
    assert.equal(recolle[0]?.text, "25 107,734");
  });

  it("le montant recollé couvre les deux boîtes, et garde un ordinal du plan", () => {
    const [t] = recollerLesMilliers(plan);
    assert.equal(t!.x0, 0.2);
    assert.equal(t!.x1, plan[0]!.x1);
    assert.ok([10, 11].includes(t!.ordinal));
  });

  it("la plage qui ne cite que « 107,734 » est dite amputée du côté gauche", () => {
    const a = plageAmputee(plan, [plan[0]!]);
    assert.equal(a?.cote, "gauche");
    assert.equal(a?.voisin.text, "25");
  });

  it("trois groupes, dans le désordre : « 4 » « 770,469 » ne font pas 4 000 d'une autre ligne", () => {
    // Deux lignes imprimées, lues à l'envers : chaque millier reste à SA ligne.
    const deux = [
      jeton(1, "770,469", 0.24, 0.5),
      jeton(2, "4", 0.225, 0.5),
      jeton(3, "879,203", 0.24, 0.6),
      jeton(4, "29", 0.215, 0.6),
    ];
    const r = recollerLesMilliers(deux);
    assert.deepEqual(r.map((t) => t.text).sort(), ["29 879,203", "4 770,469"]);
  });
});

describe("② les chiffres arabes-indiens se recollent comme les autres", () => {
  const plan = [jeton(20, "٢٥", 0.2), jeton(21, "١٠٧٫٧٣٤", 0.23)];

  it("« ٢٥ » + « ١٠٧٫٧٣٤ » deviennent « ٢٥ ١٠٧٫٧٣٤ »", () => {
    const recolle = recollerLesMilliers(plan);
    assert.equal(recolle.length, 1);
    assert.equal(recolle[0]?.text, "٢٥ ١٠٧٫٧٣٤");
  });

  it("la plage « ١٠٧٫٧٣٤ » seule est dite amputée : le millier est collé à gauche", () => {
    const a = plageAmputee(plan, [plan[1]!]);
    assert.equal(a?.cote, "gauche");
    assert.equal(a?.voisin.text, "٢٥");
  });

  it("des chiffres persans, avec leur virgule arabe, aussi", () => {
    const persan = [jeton(30, "۲۵", 0.2), jeton(31, "۱۰۷٫۷۳۴", 0.23)];
    assert.equal(recollerLesMilliers(persan)[0]?.text, "۲۵ ۱۰۷٫۷۳۴");
  });

  it("l'ordre arabe ET les chiffres arabes ensemble", () => {
    const les2 = [jeton(40, "١٠٧٫٧٣٤", 0.23), jeton(41, "٢٥", 0.2)];
    assert.equal(recollerLesMilliers(les2)[0]?.text, "٢٥ ١٠٧٫٧٣٤");
  });
});

describe("rien de ce qui n'est pas un groupe de milliers ne se recolle", () => {
  it("un numéro de téléphone en chiffres arabes-indiens : sans décimales, jamais recollé", () => {
    const tel = [jeton(1, "٩٨", 0.2), jeton(2, "٤٥٦", 0.23), jeton(3, "١٢٣", 0.27)];
    assert.deepEqual(
      recollerLesMilliers(tel).map((t) => t.text),
      ["٩٨", "٤٥٦", "١٢٣"],
    );
  });

  it("la gouttière de colonne n'est pas franchie, même lue à l'envers", () => {
    // Deux colonnes : 0,10 d'écart, dix largeurs de caractère.
    const colonnes = [jeton(1, "220,000", 0.5), jeton(2, "220", 0.3)];
    assert.deepEqual(
      recollerLesMilliers(colonnes)
        .map((t) => t.text)
        .sort(),
      ["220", "220,000"],
    );
  });

  it("deux lignes différentes ne se recollent pas, quel que soit l'ordre", () => {
    const lignes = [jeton(1, "107,734", 0.24, 0.5), jeton(2, "25", 0.2, 0.62)];
    assert.equal(recollerLesMilliers(lignes).length, 2);
    assert.equal(plageAmputee(lignes, [lignes[0]!]), null);
  });

  it("un montant déjà entier n'est pas touché", () => {
    const plan = [jeton(1, "25 107,734", 0.2)];
    assert.equal(texteDe(recollerLesMilliers(plan), 1), "25 107,734");
  });
});

describe("une colonne de quantités n'est pas un millier (banc de factures fictives, 1er décembre 2026)", () => {
  /*
   * Forme mesurée sur une pièce du banc : une colonne « quantité » de petits
   * nombres, puis une colonne de prix alignée à droite. Le prix le plus long
   * est le plus proche de la quantité : « 3 » à 0,03 de « 289,000 ». Montants
   * synthétiques.
   */
  const colonnes = (): PageToken[] => [
    jeton(0, "3", 0.623, 0.38, 0.017),
    jeton(1, "289,000", 0.669, 0.38, 0.0077),
    jeton(2, "3", 0.623, 0.36, 0.017),
    jeton(3, "210,000", 0.69, 0.36, 0.0077),
    jeton(4, "3", 0.623, 0.34, 0.017),
    jeton(5, "150,000", 0.69, 0.34, 0.0077),
  ];

  it("la quantité 3 n'est pas recollée au prix 289,000", () => {
    const plan = recollerLesMilliers(colonnes());
    assert.equal(
      plan.some((t) => t.text === "3 289,000"),
      false,
    );
    assert.equal(plan.length, 6);
  });

  it("un vrai millier isolé se recolle toujours", () => {
    const plan = recollerLesMilliers([
      jeton(0, "3", 0.623, 0.38, 0.017),
      jeton(1, "289,000", 0.669, 0.38, 0.0077),
    ]);
    assert.equal(
      plan.some((t) => t.text === "3 289,000"),
      true,
    );
  });
});
