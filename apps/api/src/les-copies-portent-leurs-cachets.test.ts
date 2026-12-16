/**
 * Les copies sorties portent leurs cachets (16 décembre 2026) : le cachet rouge de la sortie
 * (IMPRIMÉE, DUPLICATA ou EXPORTÉE, avec son numéro), et le cachet vert de la validation de
 * l'écriture, avec sa référence et son jour, sur les seules pièces validées. La page de tête
 * (la société et son index) n'en porte aucun.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PDFDocument } from "@napi-rs/canvas";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

import { composerLImpression, type Tampon } from "./impression-pdf.ts";

function unPdf(): Uint8Array {
  const doc = new PDFDocument();
  const ctx = doc.beginPage(595, 842);
  ctx.fillRect(40, 40, 100, 100);
  doc.endPage();
  return new Uint8Array(doc.close());
}

const MENTIONS = {
  titre: "Dossier",
  index: "Index des pièces",
  tampon_imprimee: "IMPRIMÉE",
  tampon_duplicata: "DUPLICATA",
  tampon_exportee: "EXPORTÉE",
  tampon_piece: "Pièce",
  tampon_validee: "ÉCRITURE VALIDÉE",
  tampon_ecriture: "Écriture",
  tampon_comptabilisee: "COMPTABILISÉE",
  tampon_non_comptabilisee: "Non comptabilisée",
};

async function textes(nature: Tampon["nature"]): Promise<string[]> {
  const pieces = ["a", "b"].map((id) => ({
    id,
    reference: `FA-${id}`,
    type: null,
    tiers: null,
    date: "12/12/2026",
    montant: null,
    pages: 1,
  }));
  const { pdf } = await composerLImpression({
    societes: [{ nom: "Atelier", matricule: null, periode: "12/2026", pieces }],
    mentions: MENTIONS,
    sens: "ltr",
    composeLe: "16/12/2026 15:40",
    pagesMax: 10,
    charger: async () => unPdf(),
    tampon: {
      nature,
      reference: "S-0042",
      par: "Leïla",
      le: "16/12/2026 15:40",
      duplicatas: new Set(["b"]),
      validations: new Map([["a", { reference: "E-3F9A2C1B7D04", le: "12/12/2026" }]]),
      comptabilisees: new Set(["a"]),
    },
  });
  const tache = getDocument({ data: new Uint8Array(pdf), verbosity: 0 });
  const doc = await tache.promise;
  const pages: string[] = [];
  for (let n = 1; n <= doc.numPages; n += 1) {
    const contenu = await (await doc.getPage(n)).getTextContent();
    pages.push(contenu.items.map((i) => ("str" in i ? i.str : "")).join(""));
  }
  await tache.destroy();
  return pages;
}

describe("les copies portent leurs cachets", () => {
  it("une impression : IMPRIMÉE ou DUPLICATA, et la validation sur la seule pièce validée", async () => {
    const [tete, a, b] = await textes("impression");
    assert.doesNotMatch(tete!, /IMPRIMÉE|DUPLICATA|S-0042|VALIDÉE/);
    assert.match(a!, /IMPRIMÉE/);
    assert.match(a!, /S-0042/);
    assert.match(a!, /ÉCRITURE VALIDÉE/);
    assert.match(a!, /E-3F9A2C1B7D04/);
    assert.match(a!, /COMPTABILISÉE/);
    assert.match(b!, /DUPLICATA/);
    assert.doesNotMatch(b!, /VALIDÉE|E-3F9A2C1B7D04/);
  });

  it("un téléchargement : EXPORTÉE sur chaque copie, jamais DUPLICATA", async () => {
    const [, a, b] = await textes("telechargement");
    for (const page of [a!, b!]) {
      assert.match(page, /EXPORTÉE/);
      assert.doesNotMatch(page, /IMPRIMÉE|DUPLICATA/);
    }
  });
});
