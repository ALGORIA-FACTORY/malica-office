/**
 * Le classeur Excel exporté : les montants y sont des nombres, et aucun texte de pièce n'y devient formule.
 */
import { unzipSync, strFromU8 } from "fflate";
import { describe, expect, it } from "vitest";

import { classeurXlsx, nombreDuMontant } from "./classeur-xlsx";

describe("un classeur Excel du détail de la facture", () => {
  it("écrit les montants en nombres, les textes en ligne, et jamais une formule venue d'une pièce", async () => {
    const blob = await classeurXlsx(
      "Articles",
      [
        { cellules: ["Désignation", "Qté"], gras: true },
        { cellules: ["=SOMME(A1)", 20] },
        { cellules: ["Tôles <2 mm> & co", null] },
      ],
      [40, 10],
    );
    const fichiers = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(fichiers).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
    ]);
    const feuille = strFromU8(fichiers["xl/worksheets/sheet1.xml"]!);
    expect(feuille).toContain('<c r="B2" s="3"><v>20</v></c>');
    expect(feuille).toContain('t="inlineStr"');
    expect(feuille).not.toContain("<f>");
    expect(feuille).toContain("Tôles &lt;2 mm&gt; &amp; co");
    expect(feuille).not.toContain('r="B3"');
  });

  it("lit un montant de pièce, ou rien", () => {
    expect(nombreDuMontant("2958.840")).toBe(2958.84);
    expect(nombreDuMontant("1 727,401")).toBe(1727.401);
    expect(nombreDuMontant("abc")).toBeNull();
    expect(nombreDuMontant(null)).toBeNull();
  });
});
