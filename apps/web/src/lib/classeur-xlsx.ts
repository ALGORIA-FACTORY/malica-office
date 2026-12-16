/**
 * Un classeur Excel (.xlsx) d'une feuille, écrit sans bibliothèque de tableur : le format est un
 * ZIP de quelques fichiers XML (Office Open XML, ECMA-376), que `fflate` sait déjà emballer.
 *
 * Une cellule est un texte, un nombre, ou vide. Un texte s'écrit en ligne (`inlineStr`) : pas de
 * table de chaînes partagées à tenir. Un texte qui commencerait par `=`, `+`, `-` ou `@` reste un
 * texte (une cellule `inlineStr` n'est jamais évaluée), jamais une formule venue d'une pièce.
 */
type Cellule = string | number | null;

/** Une ligne du classeur ; `gras` : la ligne d'en-tête ou de total. */
export interface Ligne {
  cellules: readonly Cellule[];
  gras?: boolean;
}

const echapper = (texte: string) =>
  texte
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    // Les caractères de contrôle sont interdits dans un XML 1.0.
    // eslint-disable-next-line no-control-regex -- on retire justement ces caractères.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");

/** « A », « B », … « AA » : la colonne d'une cellule. */
function colonne(i: number): string {
  let n = i + 1;
  let nom = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    nom = String.fromCharCode(65 + r) + nom;
    n = Math.floor((n - 1) / 26);
  }
  return nom;
}

function feuille(lignes: readonly Ligne[], largeurs: readonly number[]): string {
  const cols = largeurs
    .map((l, i) => `<col min="${i + 1}" max="${i + 1}" width="${l}" customWidth="1"/>`)
    .join("");
  const rangs = lignes
    .map((ligne, r) => {
      const style = ligne.gras ? ' s="1"' : "";
      const cellules = ligne.cellules
        .map((c, i) => {
          const ref = `${colonne(i)}${r + 1}`;
          if (c === null || c === "") return "";
          if (typeof c === "number" && Number.isFinite(c))
            return `<c r="${ref}"${ligne.gras ? ' s="2"' : ' s="3"'}><v>${c}</v></c>`;
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${echapper(String(c))}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cellules}</row>`;
    })
    .join("");
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<cols>${cols}</cols><sheetData>${rangs}</sheetData></worksheet>`
  );
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.000"/></numFmts>' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

/** Le classeur, prêt à être enregistré. `nom` : le nom de la feuille (31 caractères au plus). */
export async function classeurXlsx(
  nom: string,
  lignes: readonly Ligne[],
  largeurs: readonly number[],
): Promise<Blob> {
  const { zipSync, strToU8 } = await import("fflate");
  const onglet = echapper(nom.replace(/[\\/?*[\]:]/g, " ").slice(0, 31) || "Feuille1");
  const fichiers = {
    "[Content_Types].xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        "</Types>",
    ),
    "_rels/.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        "</Relationships>",
    ),
    "xl/workbook.xml": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${onglet}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        "</Relationships>",
    ),
    "xl/styles.xml": strToU8(STYLES),
    "xl/worksheets/sheet1.xml": strToU8(feuille(lignes, largeurs)),
  };
  return new Blob([zipSync(fichiers)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/** Un montant de pièce (« 2958.840 ») en nombre ; `null` s'il ne se lit pas. */
export function nombreDuMontant(texte: string | null): number | null {
  if (texte === null) return null;
  const n = Number(texte.replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
