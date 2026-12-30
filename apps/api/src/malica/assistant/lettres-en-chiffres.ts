/**
 * Un montant écrit en lettres engage autant qu'en chiffres : « quatre mille deux cents dinars »,
 * « vingt-cinq pour cent », « خمسة آلاف دينار ». La garde récrit ici la phrase en chiffres, pour la
 * juger seulement ; la personne lit toujours la phrase telle qu'elle a été écrite.
 *
 * Un mot de nombre n'est pas toujours un nombre (« une facture », « un logement neuf ») : ne se
 * récrit que ce qu'une devise ou un pourcentage suit, ou un nombre composé à partir de cent. Une
 * tournure vague (« des millions de dinars ») n'affirme aucun montant.
 *
 * Les mots des nombres et des devises viennent de la base (R4) ; sans eux, la phrase ne change pas.
 */
import { comparable } from "@malica/socle/mot-comparable";
import {
  lireLeMontantEnLettres,
  lireLeNombreEnLettres,
  type LexiqueDesLettres,
} from "@malica/socle/montant-en-lettres";

import { decimalesIso } from "./outils-commun.ts";

/** Le plus long montant en lettres tient en moins de jetons que cela. */
export const JETONS_D_UN_NOMBRE = 32;
/** En dessous, un nombre sans unité est un compte ou une tournure. */
const NOMBRE_COMPOSE_DES = 100;

/** Les multiples au pluriel : seuls, ils ne disent pas combien. */
const MULTIPLE_VAGUE = /^(?:millions|milliards|الاف|ملايين)$/u;
/** « ألفا دينار », « مليونا دينار » : seul devant l'unité, ce mot est un duel, deux mille. */
const DUEL_D_UN_MULTIPLE = /^و?(?:الف|مليون|مليار)ا$/u;
/** Une préposition ou un article arabe collé au nombre : « بخمسة », « والخمسة ». */
const COLLE = /^[وف]?(?:بال|ال|لل|[بلك])(?=\p{L}{2})/u;
const DE = /^(?:de|d|of)$/u;
/** « dix-neuf virgule cinq » : le nombre a commencé avant. */
const VIRGULE = /^(?:virgule|point|فاصلة)$/u;
const ZERO = /^(?:zero|صفر)$/u;
const MOITIE = /^(?:demie?|half|و?نصف)$/u;
const ET = /^(?:et|and|و)$/u;
const UN = /^(?:une?|an?)$/u;
const SIGNE_DE_DEVISE = /^[€$£]/u;
const POUR_CENT = /^(?:[%٪]|pour-?cents?$|percent$|بالماية$|بالمية$)/u;
const POUR_CENT_EN_DEUX: ReadonlyArray<readonly [RegExp, RegExp]> = [
  [/^(?:pour|per)$/u, /^cent$/u],
  [/^في$/u, /^(?:الماية|المية)$/u],
];
const DEVISES: ReadonlySet<string> = new Set([...Intl.supportedValuesOf("currency"), "DT"]);

interface Jeton {
  texte: string;
  /** Le mot seul, comparable : sans ponctuation, sans accent, sans casse. */
  mot: string;
  debut: number;
  fin: number;
  /** Une ponctuation le suit : le nombre ne la traverse pas. */
  clos: boolean;
}

const jetonsDe = (texte: string): Jeton[] =>
  [...texte.matchAll(/[^\s'’]+/gu)].map((m) => ({
    texte: m[0],
    mot: comparable(m[0]).replace(/^[^\p{L}\p{N}%٪€$£]+|[^\p{L}\p{N}%٪€$£]+$/gu, ""),
    debut: m.index,
    fin: m.index + m[0].length,
    clos: /[,،;؛:.!?؟)»"][*_]*$/u.test(m[0]),
  }));

const ecrit = (valeur: number, decimales = 3): string =>
  valeur
    .toFixed(decimales)
    .replace(/(\.\d*?)0+$/, "$1")
    .replace(/\.$/, "");

/** « مائتي دينار », « ألفي دينار » : devant son nom, le duel arabe perd le noun que la base écrit. */
function avecSonNoun(mot: string, lexique: LexiqueDesLettres): string {
  if (!/[اي]$/u.test(mot)) return mot;
  const nu = mot.replace(/^و/u, "");
  const connus = lexique.mots.map((m) => comparable(m.mot));
  return !connus.includes(nu) && !connus.includes(mot) && connus.includes(`${nu}ن`)
    ? `${mot}ن`
    : mot;
}

/** « dix-neuf virgule cinq », « sept virgule zéro cinq » : l'entier, puis ses décimales. */
function lireLeNombre(mots: readonly string[], lexique: LexiqueDesLettres): Nombre | null {
  const entier = lireLeNombreEnLettres(mots, lexique);
  if (!entier || !VIRGULE.test(comparable(mots[entier.mots] ?? ""))) return entier;
  let ici = entier.mots + 1;
  let decimales = "";
  for (; ZERO.test(comparable(mots[ici] ?? "")); ici++) decimales += "0";
  const suite = lireLeNombreEnLettres(mots.slice(ici), lexique);
  if (suite) decimales += suite.valeur;
  if (decimales === "") return entier;
  return { valeur: Number(`${entier.valeur}.${decimales}`), mots: ici + (suite?.mots ?? 0) };
}

interface Nombre {
  valeur: number;
  /** Le nombre de mots lus. */
  mots: number;
}

/** La moitié d'un multiple ou d'un nombre : « un demi-million », « deux millions et demi », « half a million ». */
function lireAvecSaMoitie(jetons: readonly string[], lexique: LexiqueDesLettres): Nombre | null {
  // Un mot composé (« demi-million ») se lit en deux ; `rangs` rend le jeton de chaque mot.
  const morceaux = jetons.flatMap((j, rang) => {
    const compose = /^(demi|half)-(.+)$/u.exec(j);
    return (compose ? [compose[1]!, compose[2]!] : [j]).map((mot) => ({ mot, rang }));
  });
  const mots = morceaux.map((m) => m.mot);
  const multiple = (rang: number): number => {
    const mot = (mots[rang] ?? "").replace(/^و?(?:ال)?/u, "");
    return (
      lexique.mots.find((m) => m.nature === "multiplicateur" && comparable(m.mot) === mot)
        ?.valeur ?? 0
    );
  };
  const jusqua = (n: number) => (n === 0 ? 0 : morceaux[n - 1]!.rang + 1);
  const sauter = (rang: number, motif: RegExp) => (motif.test(mots[rang] ?? "") ? rang + 1 : rang);

  const tete = sauter(0, UN);
  if (MOITIE.test(mots[tete] ?? "")) {
    const m = sauter(sauter(tete + 1, UN), DE);
    return multiple(m) > 0 ? { valeur: multiple(m) / 2, mots: jusqua(m + 1) } : null;
  }

  // « 2 millions et demi » : le chiffre, puis son multiple en lettres.
  const chiffre = /^\d{1,3}(?:[.,]\d+)?$/u.test(mots[0] ?? "") && multiple(1) > 0;
  const nombre = chiffre
    ? { valeur: Number(mots[0]!.replace(",", ".")) * multiple(1), mots: 2 }
    : lireLeNombre(mots, lexique);
  if (!nombre) return null;
  const moitie = sauter(sauter(nombre.mots, ET), UN);
  if (!MOITIE.test(mots[moitie] ?? "")) {
    return chiffre ? null : { valeur: nombre.valeur, mots: jusqua(nombre.mots) };
  }
  const suivant = multiple(moitie + 1);
  if (suivant > nombre.valeur) {
    return { valeur: (nombre.valeur + 0.5) * suivant, mots: jusqua(moitie + 2) };
  }
  // « un million et demi » : la moitié du dernier multiple dit ; un duel en vaut deux.
  const duel = lexique.mots.find(
    (m) => m.nature === "nombre" && m.valeur >= 1000 && comparable(m.mot) === mots[nombre.mots - 1],
  );
  const base = suivant || multiple(nombre.mots - 1) || (duel ? duel.valeur / 2 : 1);
  return { valeur: nombre.valeur + base / 2, mots: jusqua(moitie + (suivant ? 2 : 1)) };
}

interface Lu {
  ecriture: string;
  /** Le nombre de jetons remplacés. */
  jetons: number;
}

/** L'unité d'un taux au rang donné : le nombre de jetons qu'elle prend, ou zéro. */
function pourCentA(suite: readonly Jeton[], rang: number): number {
  const mot = suite[rang]?.mot;
  if (mot === undefined) return 0;
  if (POUR_CENT.test(mot)) return 1;
  const suivant = suite[rang + 1]?.mot ?? "";
  return POUR_CENT_EN_DEUX.some(([a, b]) => a.test(mot) && b.test(suivant)) ? 2 : 0;
}

function lireAu(suite: readonly Jeton[], lexique: LexiqueDesLettres): Lu | null {
  const colle = COLLE.exec(suite[0]!.mot)?.[0];
  const formes = colle ? [suite[0]!.mot, suite[0]!.mot.slice(colle.length)] : [suite[0]!.mot];
  for (const tete of formes) {
    const mots = [tete, ...suite.slice(1).map((j) => j.mot)].map((m) => avecSonNoun(m, lexique));
    const nombre = lireAvecSaMoitie(mots, lexique);
    if (!nombre) continue;
    const dernier = nombre.mots;
    if (dernier === 1 && MULTIPLE_VAGUE.test(tete)) return null;
    const taux = pourCentA(suite, dernier);
    if (taux > 0) return { ecriture: `${ecrit(nombre.valeur)} %`, jetons: dernier + taux };
    // « millions de dinars », « thousand Tunisian dinars » : l'unité suit à un mot près.
    const entre = suite[dernier]?.mot ?? "";
    const qualifie = lexique.unites.some(
      (u) => u.unite === "qualificatif" && comparable(u.mot) === entre,
    );
    const ici = DE.test(entre) || qualifie ? dernier + 1 : dernier;
    const unite = suite[ici];
    const connue = lexique.unites.find(
      (u) => u.unite !== "qualificatif" && comparable(u.mot) === unite?.mot,
    );
    const lettres = unite?.texte.replace(/[^\p{L}]/gu, "") ?? "";
    if (unite && (connue || DEVISES.has(lettres) || SIGNE_DE_DEVISE.test(unite.mot))) {
      if (dernier === 1 && DUEL_D_UN_MULTIPLE.test(tete))
        return { ecriture: ecrit(2 * nombre.valeur), jetons: dernier };
      // « deux millions de dinars » : le lecteur de montants ne connaît pas la préposition.
      const montant = lireLeMontantEnLettres(
        mots.filter((_, i) => i !== dernier || ici === dernier),
        lexique,
      );
      if (!montant || montant.mineures === null)
        return nombre.valeur < 2 ? null : { ecriture: ecrit(nombre.valeur), jetons: dernier };
      const decimales = decimalesIso(montant.devise);
      return {
        ecriture: `${ecrit(montant.majeures + montant.mineures / 10 ** decimales, decimales)} ${montant.devise}`,
        jetons: montant.mots + (ici - dernier),
      };
    }
    return dernier > 1 && nombre.valeur >= NOMBRE_COMPOSE_DES
      ? { ecriture: ecrit(nombre.valeur), jetons: dernier }
      : { ecriture: "", jetons: dernier };
  }
  return null;
}

/** « 20 millions » se lit avec son chiffre ; « virgule cinq » avec l'entier qui le précède. */
const commenceAvant = (avant: Jeton | undefined, ici: Jeton, lexique: LexiqueDesLettres): boolean =>
  avant !== undefined &&
  !avant.clos &&
  (VIRGULE.test(avant.mot) ||
    (/\d$/u.test(avant.mot) &&
      lexique.mots.some((m) => m.nature === "multiplicateur" && comparable(m.mot) === ici.mot)));

/** La phrase, ses montants et ses taux en lettres récrits en chiffres. */
export function enChiffres(phrase: string, lexique: LexiqueDesLettres): string {
  // Les chiffres pleine chasse (« １９ ％ ») se lisent comme les autres.
  const texte = phrase.replace(/[０-９％]/g, (c) => c.normalize("NFKC"));
  if (lexique.mots.length === 0) return texte;
  const jetons = jetonsDe(texte);
  let rendu = "";
  let fin = 0;
  for (let i = 0; i < jetons.length;) {
    const clos = jetons.findIndex((j, k) => k >= i && j.clos);
    const suite = jetons.slice(
      i,
      Math.min(i + JETONS_D_UN_NOMBRE, clos < 0 ? jetons.length : clos + 1),
    );
    const lu = lireAu(suite, lexique);
    if (lu?.ecriture && !commenceAvant(jetons[i - 1], jetons[i]!, lexique)) {
      const dernier = jetons[i + lu.jetons - 1]!;
      const avant = /^[^\p{L}\p{N}]*/u.exec(jetons[i]!.texte)![0];
      const apres = /[^\p{L}\p{N}%٪€$£]*$/u.exec(dernier.texte)![0];
      rendu += texte.slice(fin, jetons[i]!.debut) + avant + lu.ecriture + apres;
      fin = dernier.fin;
    }
    i += lu?.jetons ?? 1;
  }
  return rendu + texte.slice(fin);
}
