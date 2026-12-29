/**
 * Le relevé que la personne colle depuis le fichier de sa banque : une opération par ligne, « date ;
 * libellé ; montant ; référence », séparés par des points-virgules ou des tabulations.
 *
 * Rien ne se devine et rien ne se perd : une ligne se lit sans ambiguïté, ou elle revient telle
 * quelle avec son motif.
 *
 *   - la DATE : AAAA-MM-JJ, ou JJ/MM/AAAA (aussi avec des points ou des tirets), et elle existe ;
 *   - le MONTANT : la virgule ou le point sépare les décimales, l'autre signe ou l'espace sépare les
 *     milliers. « 1.200 » peut dire mille deux cents, ou un dinar deux cents : il se lit comme les
 *     autres montants du même relevé, et se refuse quand ils se contredisent ;
 *   - la première ligne, quand elle ne porte aucun chiffre, est l'en-tête des colonnes.
 *
 * Module pur : aucune base, aucun réseau. Les montants restent des chaînes décimales.
 */

export interface LigneCollee {
  at: string;
  label: string;
  /** Décimal signé, point décimal. */
  montant: string;
  reference: string | null;
}

export type MotifDeLigneRefusee =
  "colonnes" | "date" | "montant" | "montant_ambigu" | "montant_nul";

export interface LigneRefusee {
  /** La ligne telle que collée. */
  texte: string;
  motif: MotifDeLigneRefusee;
}

const DATE_ISO = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DATE_JOUR_D_ABORD = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/u;

function lireLaDate(texte: string): string | null {
  const iso = DATE_ISO.exec(texte);
  const jourDAbord = DATE_JOUR_D_ABORD.exec(texte);
  const at = iso
    ? texte
    : jourDAbord
      ? `${jourDAbord[4]}-${jourDAbord[3]!.padStart(2, "0")}-${jourDAbord[1]!.padStart(2, "0")}`
      : null;
  if (!at) return null;
  // Le 30 février n'existe pas : le calendrier le rend au 2 mars.
  const d = new Date(`${at}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === at ? at : null;
}

type Separateur = "," | ".";
interface MontantColle {
  signe: "" | "-";
  /** Les chiffres et leurs séparateurs, espaces de milliers retirés. */
  corps: string;
  /** Le séparateur des décimales, quand l'écriture le dit seule. */
  decimal: Separateur | "aucun" | "ambigu";
}

const SEPARATEURS: readonly Separateur[] = [",", "."];
/** Des milliers par groupes de trois, avant les décimales. */
const milliers = (s: Separateur | " ") => new RegExp(`^\\d{1,3}(?:[${s}]\\d{3})+$`, "u");

function decouper(texte: string, decimales: number): MontantColle | null {
  const m = /^([+\-\u2212]?)\s*(\d[\d\s.,]*)$/u.exec(texte);
  if (!m) return null;
  const signe = m[1] === "" || m[1] === "+" ? "" : "-";
  const brut = m[2]!.trim().replace(/\s/gu, " ");
  // Une espace ne sépare que des milliers.
  if (brut.includes(" ") && !milliers(" ").test(brut.replace(/[.,]\d*$/u, ""))) return null;
  const corps = brut.replaceAll(" ", "");
  const vus = SEPARATEURS.filter((s) => corps.includes(s));
  if (vus.length === 0) return { signe, corps, decimal: "aucun" };
  if (vus.length === 2) {
    const decimal = corps.lastIndexOf(",") > corps.lastIndexOf(".") ? "," : ".";
    const [entiers, apres, reste] = corps.split(decimal);
    const autre = decimal === "," ? "." : ",";
    return reste === undefined && apres && milliers(autre).test(entiers!)
      ? { signe, corps, decimal }
      : null;
  }
  const s = vus[0]!;
  const parts = corps.split(s);
  if (parts.length > 2)
    // « 1.200.000 » : un million deux cent mille, ou douze cents dinars. Rien ne le dit.
    return milliers(s).test(corps) ? { signe, corps, decimal: "ambigu" } : null;
  const [entiers, apres] = parts as [string, string];
  if (!apres) return null;
  if (apres.length !== 3 || entiers.length > 3 || entiers.startsWith("0") || brut.includes(" "))
    return { signe, corps, decimal: s };
  // Trois chiffres après l'unique séparateur : des millimes, ou des milliers.
  return { signe, corps, decimal: decimales === 3 ? "ambigu" : "aucun" };
}

/** Le relevé collé, ligne à ligne. `decimales` : la précision de la devise du compte. */
export function lireLeReleveColle(
  texte: string,
  decimales: number,
): { lignes: LigneCollee[]; refusees: LigneRefusee[] } {
  const rangees = texte.split(/\r?\n/u).filter((r) => r.trim().length > 0);
  if (rangees.length > 0 && !/\d/u.test(rangees[0]!)) rangees.shift();
  const lues = rangees.map((rangee) => {
    const cols = rangee
      .trim()
      .split(/[;\t]/u)
      .map((c) => c.trim());
    return { rangee: rangee.trim(), cols, montant: decouper(cols[2] ?? "", decimales) };
  });

  // Ce que les montants sans ambiguïté disent du séparateur, sinon l'unique signe que tous portent.
  const surs = new Set(
    lues.flatMap(({ montant: m }) =>
      m && (m.decimal === "," || m.decimal === ".") ? [m.decimal] : [],
    ),
  );
  const ambigus = new Set(
    lues.flatMap(({ montant: m }) =>
      m?.decimal === "ambigu" ? SEPARATEURS.filter((s) => m.corps.includes(s)) : [],
    ),
  );
  const seul = (e: ReadonlySet<Separateur>) => (e.size === 1 ? [...e][0]! : null);
  const duReleve = surs.size > 0 ? seul(surs) : seul(ambigus);

  const lireLeMontant = (m: MontantColle): string | null => {
    const decimal = m.decimal === "ambigu" ? duReleve : m.decimal;
    if (!decimal) return null;
    if (decimal === "aucun") return m.signe + m.corps.replace(/[.,]/gu, "");
    const [entiers, apres, reste] = m.corps.split(decimal);
    // Un séparateur répété, ou celui des milliers du même relevé : la ligne se relit à l'œil.
    if (reste !== undefined || !apres) return null;
    return `${m.signe}${entiers!.replace(/[.,]/gu, "")}.${apres}`;
  };

  const lignes: LigneCollee[] = [];
  const refusees: LigneRefusee[] = [];
  for (const { rangee, cols, montant: m } of lues) {
    const refuser = (motif: MotifDeLigneRefusee) => refusees.push({ texte: rangee, motif });
    const [date, label, , reference] = cols;
    if (cols.length < 3) {
      refuser("colonnes");
      continue;
    }
    const at = lireLaDate(date ?? "");
    if (!at) {
      refuser("date");
      continue;
    }
    if (!m) {
      refuser("montant");
      continue;
    }
    const montant = lireLeMontant(m);
    if (montant === null) {
      refuser("montant_ambigu");
      continue;
    }
    if ((montant.split(".")[1] ?? "").replace(/0+$/u, "").length > decimales) {
      refuser("montant");
      continue;
    }
    // Une ligne sans argent ne se rapproche ni ne s'écrit : elle resterait à traiter sans fin.
    if (!/[1-9]/u.test(montant)) {
      refuser("montant_nul");
      continue;
    }
    lignes.push({ at, label: label ?? "", montant, reference: reference || null });
  }
  return { lignes, refusees };
}
