import { describe, expect, it } from "vitest";

import { pagesJpegDuPdf } from "../pages-du-pdf";
import { buildImagesPdf } from "../scanner";
import { factureEnPdf, LOGO } from "@/components/malica/__tests__/pdf-d-essai";

/** Une « image » : n'importe quels octets, le découpage ne décode pas. */
function image(remplissage: number, taille: number): Uint8Array {
  const o = new Uint8Array(taille);
  for (let i = 0; i < taille; i += 1) o[i] = (remplissage + i) & 0xff;
  // Des octets qui ressemblent à des marqueurs JPEG au milieu : ils ne
  // doivent pas tromper le découpage, qui suit la structure du PDF.
  o[7] = 0xff;
  o[8] = 0xd9;
  return o;
}

describe("pagesJpegDuPdf", () => {
  it("rend chaque page, octet pour octet, dans l'ordre du fichier", async () => {
    const une = image(1, 1500);
    const deux = image(90, 777);
    const pdf = buildImagesPdf(
      [
        { jpeg: une, widthPx: 800, heightPx: 1100 },
        { jpeg: deux, widthPx: 600, heightPx: 900 },
      ],
      "épreuve",
    );
    const pages = pagesJpegDuPdf(await pdf.arrayBuffer());
    expect(pages).toHaveLength(2);
    expect(pages[0]!.type).toBe("image/jpeg");
    expect(new Uint8Array(await pages[0]!.arrayBuffer())).toEqual(une);
    expect(new Uint8Array(await pages[1]!.arrayBuffer())).toEqual(deux);
  });

  it("ne rend rien pour un PDF sans image de page", () => {
    const vide = new TextEncoder().encode(
      "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
        "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
        "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
    );
    expect(pagesJpegDuPdf(vide)).toEqual([]);
  });

  it("ne se laisse pas tromper par une longueur qui dépasse le fichier", () => {
    const tronque = new TextEncoder().encode(
      "%PDF-1.7\n4 0 obj\n<< /Type /XObject /Subtype /Image /Filter /DCTDecode /Length 99999 >>\nstream\nabc",
    );
    expect(pagesJpegDuPdf(tronque)).toEqual([]);
  });

  it("lit la longueur donnée par renvoi (« /Length 5 0 R »), comme l'écrivent les scanners", async () => {
    // La forme d'un PDF 1.3 de scanner (relevée le 11 décembre 2026) : la longueur du flux
    // est un objet à part, écrit APRÈS le flux.
    const jpeg = image(40, 900);
    const avant = new TextEncoder().encode(
      "%PDF-1.3\n4 0 obj\n<<\n/Length 5 0 R\n/Type /XObject\n/Subtype /Image\n" +
        "/Filter [ /DCTDecode ]\n>>\nstream\n",
    );
    const apres = new TextEncoder().encode(
      `\nendstream\nendobj\n5 0 obj\n${jpeg.length}\nendobj\ntrailer<<>>\n%%EOF\n`,
    );
    const pdf = new Uint8Array(avant.length + jpeg.length + apres.length);
    pdf.set(avant, 0);
    pdf.set(jpeg, avant.length);
    pdf.set(apres, avant.length + jpeg.length);
    const pages = pagesJpegDuPdf(pdf);
    expect(pages).toHaveLength(1);
    expect(new Uint8Array(await pages[0]!.arrayBuffer())).toEqual(jpeg);
  });

  it("ne prend pas le logo d'une facture de logiciel pour sa page", () => {
    expect(pagesJpegDuPdf(factureEnPdf(LOGO))).toEqual([]);
  });

  /** Un scan de nos pages, réécrit comme un autre logiciel l'aurait fait. */
  const scanModifie = async (de: string, vers: string) => {
    const pdf = buildImagesPdf([{ jpeg: image(3, 600), widthPx: 800, heightPx: 1100 }], "scan");
    const texte = new TextDecoder("latin1").decode(await pdf.arrayBuffer());
    expect(texte).toContain(de);
    // Un caractère rend un octet : les longueurs du fichier restent justes.
    return Uint8Array.from(texte.replace(de, vers), (c) => c.charCodeAt(0) & 0xff);
  };

  it.each([
    ["une image qui n'a pas les proportions de la page", "/Height 1100", "/Height 300"],
    ["une page de plus que d'images", "/Type /Catalog", "/Type /Page"],
    ["des objets compressés, qu'on ne sait pas lire", "/Producer", "/ObjStm /Producer"],
  ])("laisse dessiner %s", async (_cas, de, vers) => {
    expect(pagesJpegDuPdf(await scanModifie(de, vers))).toEqual([]);
  });

  it("garde un scan dont les proportions sont celles de la page à un pixel près", async () => {
    expect(pagesJpegDuPdf(await scanModifie("/Height 1100", "/Height 1104"))).toHaveLength(1);
  });
});
