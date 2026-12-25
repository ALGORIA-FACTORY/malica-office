/**
 * Un PDF se lit page par page : rien de la pièce ne se perd à l'entrée, et un texte que l'œil ne
 * voit pas ne passe pas pour exact.
 *
 * Audit du 25 décembre 2026 : une page scannée derrière une page de texte n'était jamais lue
 * (OCR-02), d'un scan en bandes ne restait que la plus grande (OCR-02), l'OCR caché d'un copieur
 * passait pour le texte de la pièce (OCR-01), un scan CCITT ou JPEG 2000 sortait « illisible »
 * (OCR-03), une page tournée partait couchée au lecteur (OCR-04), et un fichier de 55 Ko figeait
 * l'API (E1).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { createCanvas, loadImage } from "@napi-rs/canvas";

import { REGLES_DE_LECTURE_D_ESSAI } from "../../scan/referentiel-d-essai.ts";
import {
  FACTURE,
  HAUTEUR,
  imageCcitt,
  imageGrise,
  imageJbig2,
  imageJpx,
  LARGEUR,
  masqueCcitt,
  pdfDEssai,
  pleinePage,
  texte,
  type ImageDEssai,
  type PageDEssai,
} from "./pdf-d-essai.ts";
import { lireLePdf } from "./pdf-pages.ts";
import { readPdfTextLayer } from "./pdf-text.ts";

const { pdf: REGLAGES, pagesMax } = REGLES_DE_LECTURE_D_ESSAI;
const lire = (pages: PageDEssai[], params: Partial<Parameters<typeof lireLePdf>[1]> = {}) =>
  lireLePdf(pdfDEssai(pages), { reglages: REGLAGES, pagesMax, ...params });

const scan = (image: ImageDEssai = imageGrise(), rotation?: 90 | 180 | 270): PageDEssai => ({
  contenu: pleinePage("Im0"),
  images: { Im0: image },
  ...(rotation ? { rotation } : {}),
});
const numerique: PageDEssai = { contenu: texte(FACTURE) };

/** Le rectangle noir d'une image rendue, en fractions, et la taille de l'image. */
async function pave(dataUrl: string) {
  const image = await loadImage(Buffer.from(dataUrl.split(",")[1]!, "base64"));
  const toile = createCanvas(image.width, image.height);
  const c = toile.getContext("2d");
  c.drawImage(image, 0, 0);
  const { data } = c.getImageData(0, 0, image.width, image.height);
  let [x0, y0, x1, y1] = [Infinity, Infinity, -1, -1];
  for (let y = 0; y < image.height; y += 1)
    for (let x = 0; x < image.width; x += 1)
      if (data[(y * image.width + x) * 4]! < 100) {
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
  const arrondi = (v: number) => Math.round(v * 20) / 20;
  return {
    taille: [image.width, image.height],
    boite: [
      arrondi(x0 / image.width),
      arrondi(y0 / image.height),
      arrondi((x1 + 1) / image.width),
      arrondi((y1 + 1) / image.height),
    ],
  };
}
/** Le pavé de l'image d'essai, posée droite sur toute la page. */
const DROIT = [0.15, 0.1, 0.5, 0.2];

describe("un PDF numérique garde ses mots exacts", () => {
  it("les mêmes jetons qu'avant, au caractère et à la boîte près", async () => {
    const pages = [numerique, numerique];
    const lu = await lire(pages);
    assert.deepEqual(lu.tokens, (await readPdfTextLayer(pdfDEssai(pages))).tokens);
    assert.ok(lu.tokens.length > 40);
    assert.deepEqual([lu.images.length, lu.pagesNonLues], [0, 0]);
  });

  it("avec un logo aussi : une image qui ne couvre pas la page ne le rend pas douteux", async () => {
    const logo = { contenu: `q 80 0 0 60 20 430 cm /Im0 Do Q ${numerique.contenu}` };
    const lu = await lire([{ ...logo, images: { Im0: imageGrise() } }]);
    assert.ok(lu.tokens.some((t) => t.text === "60,500"));
    assert.equal(lu.images.length, 0);
  });
});

describe("rien de la pièce ne se perd à l'entrée", () => {
  it("une page scannée derrière une page de texte se lit en image", async () => {
    const lu = await lire([numerique, scan()]);
    assert.deepEqual(
      lu.images.map((i) => i.page),
      [2],
    );
    assert.ok(lu.tokens.every((t) => t.page === 1) && lu.tokens.length > 20);
    assert.equal(lu.pagesNonLues, 0);
  });

  it("un scan en bandes se lit entier, pas sa plus grande bande", async () => {
    const [haut, bas] = [imageGrise([0, 30]), imageGrise([30, HAUTEUR])];
    const lu = await lire([
      {
        contenu: "q 400 0 0 187.5 0 312.5 cm /Haut Do Q q 400 0 0 312.5 0 0 cm /Bas Do Q",
        images: { Haut: haut, Bas: bas },
      },
    ]);
    assert.equal(lu.images.length, 1);
    // Le pavé est dans la PETITE bande, celle qui se perdait.
    assert.deepEqual((await pave(lu.images[0]!.dataUrl)).boite, DROIT);
  });

  it("une image commune à plusieurs pages se rend sur chacune", async () => {
    const commune = imageGrise();
    const lu = await lire([scan(commune), scan(commune), scan(commune)]);
    assert.equal(lu.images.length, 3);
    for (const i of lu.images) assert.deepEqual((await pave(i.dataUrl)).boite, DROIT);
  });

  it("au-delà de la borne, les pages se COMPTENT", async () => {
    const lu = await lire(
      Array.from({ length: 5 }, () => scan()),
      { pagesMax: 3 },
    );
    assert.deepEqual([lu.images.length, lu.pagesNonLues], [3, 2]);
  });

  it("la borne du pack laisse passer ce que le scanner accepte", () => {
    // `maxPages` du scanner (apps/web) vaut 24 : une borne plus basse tronque toute grosse pièce.
    assert.ok(pagesMax >= 24, `lecture.pages_max = ${pagesMax}`);
  });
});

describe("un texte que l'œil ne voit pas n'est pas « exact »", () => {
  it("l'OCR caché d'un copieur (mode 3) cède la place à l'image", async () => {
    const lu = await lire([{ ...scan(), contenu: `${pleinePage("Im0")} ${texte(FACTURE, 3)}` }]);
    assert.deepEqual([lu.tokens.length, lu.images.length], [0, 1]);
    // Les pixels d'origine, pas une page redessinée : le texte invisible n'y ajoute rien.
    assert.deepEqual((await pave(lu.images[0]!.dataUrl)).taille, [LARGEUR, HAUTEUR]);
  });

  it("un texte peint SOUS une image pleine page aussi", async () => {
    const lu = await lire([{ ...scan(), contenu: `${texte(FACTURE)} ${pleinePage("Im0")}` }]);
    assert.deepEqual([lu.tokens.length, lu.images.length], [0, 1]);
  });
});

describe("les formats d'image des copieurs se lisent", () => {
  for (const [nom, image] of [
    ["CCITT groupe 4", imageCcitt],
    ["JBIG2", imageJbig2],
    ["JPEG 2000", imageJpx],
    ["masque à un bit", masqueCcitt],
  ] as const)
    it(nom, async () => {
      const lu = await lire([scan(image)]);
      assert.deepEqual([lu.images.length, lu.pagesNonLues], [1, 0]);
      assert.deepEqual((await pave(lu.images[0]!.dataUrl)).boite, DROIT);
    });
});

describe("une page tournée part droite au lecteur", () => {
  for (const [rotation, taille, boite] of [
    [90, [HAUTEUR, LARGEUR], [0.8, 0.15, 0.9, 0.5]],
    [180, [LARGEUR, HAUTEUR], [0.5, 0.8, 0.9, 0.9]],
    [270, [HAUTEUR, LARGEUR], [0.1, 0.5, 0.2, 0.9]],
  ] as const)
    it(`/Rotate ${rotation}`, async () => {
      const lu = await lire([scan(imageGrise(), rotation)]);
      assert.deepEqual(await pave(lu.images[0]!.dataUrl), { taille, boite });
    });

  // Pilote du 25 décembre 2026 : l'image rangée à l'envers, que la page redresse elle-même. Prise
  // sans sa matrice, elle partait en miroir au lecteur, et la pièce sortait « lue » et vide.
  for (const [nom, contenu, boite] of [
    ["de haut en bas", "q 1 0 0 -1 0 500 cm 400 0 0 500 0 0 cm /Im0 Do Q", [0.15, 0.8, 0.5, 0.9]],
    [
      "de gauche à droite",
      "q -1 0 0 1 400 0 cm 400 0 0 500 0 0 cm /Im0 Do Q",
      [0.5, 0.1, 0.9, 0.2],
    ],
  ] as const)
    it(`une image posée en miroir ${nom} sort comme la page la montre`, async () => {
      const lu = await lire([{ contenu, images: { Im0: imageJpx } }]);
      assert.deepEqual(await pave(lu.images[0]!.dataUrl), { taille: [LARGEUR, HAUTEUR], boite });
    });
});

describe("un PDF démesuré finit par un code, sans figer l'API", () => {
  const lourd = () => {
    const lignes = Array.from(
      { length: 20_000 },
      (_, i) => `1 0 0 1 10 ${10 + (i % 480)} Tm (a b c d e f g h i j) Tj`,
    );
    return pdfDEssai([{ contenu: `BT /F1 1 Tf ${lignes.join(" ")} ET` }]);
  };

  it("trop de mots", async () => {
    await assert.rejects(
      lireLePdf(lourd(), { reglages: { ...REGLAGES, motsMax: 1_000 }, pagesMax }),
      /^Error: lecture\.pdf_trop_lourd/u,
    );
  });

  it("trop de temps ; et pendant ce temps la boucle d'événements tourne", async () => {
    let battements = 0;
    const pouls = setInterval(() => (battements += 1), 10);
    await assert.rejects(
      lireLePdf(lourd(), { reglages: { ...REGLAGES, delaiMs: 300 }, pagesMax }),
      /^Error: lecture\.pdf_trop_lourd : delai/u,
    );
    clearInterval(pouls);
    assert.ok(battements >= 10, `${battements} battements en 300 ms`);
  });
});
