/**
 * Le plan d'un logiciel comptable, lu dans le fichier qu'il exporte : un classeur Excel
 * (.xlsx) ou un CSV.
 *
 * ============================================================== POURQUOI
 *
 * Le comptable exporte de son logiciel la liste de ses comptes (ou de ses journaux) et la
 * dépose dans Malica : c'est elle qui dit en quels codes un lot doit sortir (14 décembre
 * 2026). Odoo l'exporte en classeur ou en CSV, avec une ligne d'en-tête dans la langue de
 * l'utilisateur (« Code », « Nom », « Type »). On ne lit que la première feuille, et on ne
 * garde que trois colonnes, reconnues à leur en-tête ; à défaut d'en-tête reconnu, la
 * première colonne est le code et la deuxième le libellé.
 *
 * Un classeur n'est qu'une archive zip de fichiers XML (voir `xlsx.ts`) : `fflate` la
 * décompresse, et on lit les cellules à la main. Rien n'est exécuté du fichier.
 */
import { strFromU8, unzipSync } from "fflate";

/** Un compte ou un journal du logiciel, tel que le fichier le donne. */
export interface ElementLu {
  code: string;
  libelle: string;
  type: string;
}

/** Le fichier ne se lit pas : la route le rend en 400 avec sa phrase. */
class FichierIlisible extends Error {
  readonly code = "22023";
  constructor() {
    super("refus.referentiel.fichier");
  }
}

const ENTITES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decoderXml(v: string): string {
  return v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (tout, e: string) => {
    if (e.startsWith("#x") || e.startsWith("#X"))
      return String.fromCodePoint(parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
    return ENTITES[e] ?? tout;
  });
}

/** Le texte d'un nœud : tous ses `<t>`, mis bout à bout (texte enrichi compris). */
function texteDe(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
    .map((m) => decoderXml(m[1] ?? ""))
    .join("");
}

/** « AB12 » → 27 : l'indice de colonne d'une référence de cellule. */
function colonneDe(ref: string): number {
  let n = 0;
  for (const c of ref.replace(/\d+$/, "").toUpperCase()) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** Les lignes de la première feuille d'un classeur, en texte. */
function lignesDuClasseur(octets: Uint8Array): string[][] {
  let fichiers: Record<string, Uint8Array>;
  try {
    fichiers = unzipSync(octets);
  } catch {
    throw new FichierIlisible();
  }
  const feuille =
    fichiers["xl/worksheets/sheet1.xml"] ??
    Object.entries(fichiers)
      .filter(([nom]) => /^xl\/worksheets\/sheet\d+\.xml$/.test(nom))
      .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))[0]?.[1];
  if (!feuille) throw new FichierIlisible();
  const partages = fichiers["xl/sharedStrings.xml"];
  const chaines = partages
    ? [...strFromU8(partages).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texteDe(m[1] ?? ""))
    : [];
  const lignes: string[][] = [];
  for (const l of strFromU8(feuille).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const ligne: string[] = [];
    for (const c of (l[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attributs = c[1] ?? "";
      const corps = c[2] ?? "";
      const ref = /\br="([A-Z]+\d+)"/.exec(attributs)?.[1];
      const type = /\bt="([^"]+)"/.exec(attributs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(corps)?.[1];
      const valeur =
        type === "s"
          ? (chaines[Number(v)] ?? "")
          : type === "inlineStr"
            ? texteDe(corps)
            : decoderXml(v ?? "");
      ligne[ref ? colonneDe(ref) : ligne.length] = valeur;
    }
    lignes.push(Array.from(ligne, (x) => x ?? ""));
  }
  return lignes;
}

/** Les lignes d'un CSV : séparateur deviné sur l'en-tête (`;`, `,` ou tabulation), guillemets RFC 4180. */
function lignesDuCsv(texte: string): string[][] {
  const propre = texte.replace(/^\uFEFF/, "");
  const premiere = propre.split(/\r?\n/, 1)[0] ?? "";
  const sep = ["\t", ";", ","]
    .map((s) => [s, premiere.split(s).length] as const)
    .sort((a, b) => b[1] - a[1])[0]![0];
  const lignes: string[][] = [];
  let ligne: string[] = [];
  let champ = "";
  let entre = false;
  for (let i = 0; i < propre.length; i += 1) {
    const c = propre[i]!;
    if (entre) {
      if (c === '"' && propre[i + 1] === '"') {
        champ += '"';
        i += 1;
      } else if (c === '"') entre = false;
      else champ += c;
    } else if (c === '"') entre = true;
    else if (c === sep) {
      ligne.push(champ);
      champ = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && propre[i + 1] === "\n") i += 1;
      ligne.push(champ);
      lignes.push(ligne);
      ligne = [];
      champ = "";
    } else champ += c;
  }
  if (champ !== "" || ligne.length > 0) {
    ligne.push(champ);
    lignes.push(ligne);
  }
  return lignes;
}

const sansAccent = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

/** Les colonnes reconnues à leur en-tête, ou `null` quand la ligne n'est pas un en-tête. */
function colonnesDeLEntete(entete: readonly string[]) {
  const h = entete.map(sansAccent);
  const code = h.findIndex((x) => /^(code( court)?|short code|n°|no|numero|account code)$/.test(x));
  const libelle = h.findIndex(
    (x, i) => i !== code && /(^|\b)(nom|name|libelle|intitule|label|designation)(\b|$)/.test(x),
  );
  const type = h.findIndex((x, i) => i !== code && i !== libelle && /(^|\b)type(\b|$)/.test(x));
  return code < 0 ? null : { code, libelle, type };
}

/**
 * Les comptes ou les journaux d'un fichier : un élément par code, le premier l'emporte. Une
 * ligne sans code (suite d'une ligne d'Odoo, ligne vide) ne compte pas.
 */
export function lirePlan(nomDeFichier: string, octets: Uint8Array): ElementLu[] {
  const classeur = octets[0] === 0x50 && octets[1] === 0x4b; // « PK » : une archive zip
  if (!classeur && /\.xlsx?$/i.test(nomDeFichier)) throw new FichierIlisible();
  const lignes = classeur ? lignesDuClasseur(octets) : lignesDuCsv(strFromU8(octets));
  const premiere = lignes[0] ?? [];
  const reconnues = colonnesDeLEntete(premiere);
  const cols = reconnues ?? { code: 0, libelle: 1, type: -1 };
  const vus = new Set<string>();
  const elements: ElementLu[] = [];
  for (const l of reconnues ? lignes.slice(1) : lignes) {
    const code = (l[cols.code] ?? "").trim().replace(/\.0+$/, "");
    if (!code || vus.has(code)) continue;
    vus.add(code);
    elements.push({
      code,
      libelle: cols.libelle >= 0 ? (l[cols.libelle] ?? "").trim() : "",
      type: cols.type >= 0 ? (l[cols.type] ?? "").trim() : "",
    });
  }
  if (elements.length === 0) throw new FichierIlisible();
  return elements;
}

/**
 * Comptes ou journaux ? Un plan comptable se numérote en chiffres (601000, 4366) ; un journal
 * porte un code court en lettres (BILL, BNK1, MISC). Le fichier déposé seul le dit donc : tout
 * en chiffres, ce sont des comptes. L'écran montre ce qu'il a reçu, et le dépôt se refait.
 */
export function natureDuPlan(elements: readonly ElementLu[]): "compte" | "journal" {
  return elements.every((e) => /^\d+$/.test(e.code)) ? "compte" : "journal";
}
