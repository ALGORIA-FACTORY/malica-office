/**
 * Des PDF d'essai et un lecteur de PDF simulé, partagés par les épreuves qui montrent un
 * document : une facture sortie d'un logiciel (du texte, avec ou sans logo), et des pages que
 * jsdom ne sait pas dessiner.
 */
import { vi } from "vitest";

/** Le logo d'une facture : une image JPEG bien plus petite que la page. */
export const LOGO = Uint8Array.from({ length: 904 }, (_, i) => (i * 7) % 251);

/** Une page A4 de texte, avec `logo` posé en petit en haut à gauche s'il est donné. */
export function factureEnPdf(logo?: Uint8Array): ArrayBuffer {
  const encodeur = new TextEncoder();
  const contenu =
    "BT /F1 12 Tf 60 700 Td (Facture d'essai) Tj ET" +
    (logo ? "\nq 60 0 0 40 60 760 cm /Logo Do Q" : "");
  const morceaux: Array<string | Uint8Array> = [
    "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources " +
      `<< /Font << /F1 5 0 R >>${logo ? " /XObject << /Logo 6 0 R >>" : ""} >> >>\nendobj\n`,
    `4 0 obj\n<< /Length ${contenu.length} >>\nstream\n${contenu}\nendstream\nendobj\n`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  if (logo)
    morceaux.push(
      "6 0 obj\n<< /Type /XObject /Subtype /Image /Width 60 /Height 40 /ColorSpace /DeviceRGB " +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n`,
      logo,
      "\nendstream\nendobj\n",
    );
  morceaux.push("trailer\n<< /Root 1 0 R >>\n%%EOF\n");
  const octets = morceaux.map((m) => (typeof m === "string" ? encodeur.encode(m) : m));
  const pdf = new Uint8Array(octets.reduce((n, o) => n + o.length, 0));
  let place = 0;
  for (const o of octets) {
    pdf.set(o, place);
    place += o.length;
  }
  return pdf.buffer;
}

/** Un document ouvert de `pages` pages : chacune se « dessine » aussitôt, sans rien peindre. */
export const documentOuvert = (pages: number) => ({
  promise: Promise.resolve({
    numPages: pages,
    getPage: async () => ({
      getViewport: ({ scale = 1, rotation = 0 }: { scale?: number; rotation?: number }) => ({
        width: 595 * scale,
        height: 842 * scale,
        rotation,
      }),
      render: () => ({ promise: Promise.resolve(), cancel: () => undefined }),
      cleanup: () => undefined,
    }),
    destroy: async () => undefined,
  }),
  destroy: async () => undefined,
});

/** jsdom n'a pas de canevas : on lui en donne un qui accepte tout et rend une image. */
export function simulerLeCanevas() {
  const contexte = new Proxy({} as Record<string, unknown>, {
    get: (cible, nom: string) => cible[nom] ?? (() => undefined),
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(contexte as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((rendre) =>
    rendre(new Blob(["page dessinée"], { type: "image/png" })),
  );
}

/** Garde le contenu derrière chaque URL locale : ce que l'écran affiche se relit par son `src`. */
export function suivreLesUrls(): Map<string, Blob> {
  const contenus = new Map<string, Blob>();
  URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
    const url = `blob:essai/${contenus.size + 1}`;
    contenus.set(url, b as Blob);
    return url;
  });
  URL.revokeObjectURL = vi.fn();
  return contenus;
}
