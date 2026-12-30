/**
 * LES EXPERTS DE LECTURE DE L'ADAPTATEUR — ce que le moteur ne lit pas lui-même.
 *
 * Le moteur du sudoku ne relit jamais le texte d'un jeton (règle ①). Trois
 * lectures se font donc ici, chacune par le lecteur qui existait déjà, et avec
 * les règles du pack (`lireLesReglesDeLecture`) — rien n'est écrit dans ce
 * fichier (R4) :
 *
 *   - LA DATE sur plusieurs jetons d'une rangée (« 13 | mai | 2026 ») :
 *     `normalizeDate`, avec la convention du pack. Elle est portée par le
 *     premier jeton (`date`) et citée jusqu'au dernier (`date_fin`) ;
 *   - LE MATRICULE tel que l'œil l'a vu (étiquette collée, chiffres arabes,
 *     « l » pour « 1 ») : `normaliserMatricule`, avec la forme du pack
 *     (`identifiants`) ;
 *   - LE MONTANT EN LETTRES qui suit le repère de son champ :
 *     `lireLeMontantEnLettres`, avec le lexique du pack (`lettres`). Le moteur
 *     le compare au total prouvé (preuve `lettres`).
 *
 * Le moteur fait le reste : il ancre, départage, cite, et juge.
 */
import { chiffreDouteuxColle } from "@malica/socle/caractere-douteux";
import { enChiffresLatins } from "@malica/socle/chiffres";
import {
  lireLaDateEnLettres,
  prolongeUnNombre,
  type LexiqueDesDates,
} from "@malica/socle/date-en-lettres";
import { normaliserMatricule } from "@malica/socle/matricule";
import { lireLeMontantEnLettres } from "@malica/socle/montant-en-lettres";
import type { DeviseLue } from "@malica/socle/montant-imprime";
import { comparable } from "@malica/socle/mot-comparable";
import type { Grille } from "@malica/sudoku";

import type { ReglesDeLecture } from "./regles-de-lecture.ts";
import {
  jourMoisSansAnnee,
  lexiqueDesDates,
  normalizeDate,
  ouvreUneDateParLeMois,
  type PageToken,
} from "./token-plan.ts";

/** Une date s'écrit sur trois jetons au plus (« 13 », « mai », « 2026 »). */
const JETONS_D_UNE_DATE = 3;
/**
 * Une date en toutes lettres tient en seize jetons au plus (« الثاني والعشرين من شهر جوان سنة
 * ألفين وستة وعشرين » : dix ; « deux mille vingt-six, le vingt-deux juin » : sept).
 */
const JETONS_D_UNE_DATE_EN_LETTRES = 16;
/**
 * Les jetons d'un matricule écrit groupe par groupe : le noyau, la lettre de contrôle, puis
 * chaque groupe du pack (« 1958330 | V | A | M | 000 » : cinq). Les séparateurs seuls
 * (« / ») ne comptent pas : `fenetres` les saute. La forme vient de la base
 * (`ref.identifiant_formats`), le compte aussi (R4). Banc du 12 décembre 2026 : un matricule
 * imprimé en cinq morceaux ne se lisait pas, la fenêtre s'arrêtait à quatre.
 */
const jetonsDUnMatricule = (format: ReglesDeLecture["matricule"]) => 2 + format.groupes.length;
/** Un repère tient en douze jetons au plus (« Arrêtée la présente facture à la somme de »). */
const JETONS_D_UN_REPERE = 12;
/** Un montant en chiffres, sa devise, puis la parenthèse de ses lettres : six jetons au plus. */
const JETONS_D_UN_MONTANT_CHIFFRE = 6;
/** Un montant en lettres tient en quarante mots au plus. */
const MOTS_D_UN_MONTANT = 40;

/** Une ponctuation seule, sans lettre ni chiffre (« : » glissé entre deux mots). */
const ponctuationSeule = (t: PageToken) => !/[\p{L}\p{N}]/u.test(t.text);

/**
 * Deux jetons de la même rangée, le second juste après le premier dans le sens de lecture :
 * à sa droite, ou à sa gauche sur une rangée de droite à gauche (« 25 | جوان | 2026 » ; jeu
 * des factures tunisiennes du 5 décembre 2026, aucune date arabe en lettres n'était lue).
 */
function memeRangee(a: PageToken, b: PageToken, rtl: boolean): boolean {
  const h = Math.min(a.y1 - a.y0, b.y1 - b.y0);
  return (
    a.page === b.page &&
    Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * h &&
    (rtl ? b.x1 <= a.x1 : b.x0 >= a.x0)
  );
}

/**
 * Les fenêtres de 2 à `n` jetons d'une même rangée qui commencent au jeton `i`, dans le sens de
 * lecture de la rangée ; une ponctuation seule glissée entre deux jetons (« 25 | : | جوان »)
 * en est sautée.
 */
function fenetres(plan: readonly PageToken[], i: number, n: number): PageToken[][] {
  const out: PageToken[][] = [];
  for (const rtl of [false, true]) {
    const f: PageToken[] = [plan[i]!];
    for (let k = i + 1; k < plan.length && f.length < n && k <= i + 2 * n; k++) {
      const t = plan[k]!;
      if (ponctuationSeule(t) && (memeRangee(plan[i]!, t, rtl) || memeRangee(plan[i]!, t, !rtl)))
        continue;
      if (!memeRangee(f[f.length - 1]!, t, rtl)) break;
      f.push(t);
      out.push([...f]);
    }
    // une rangée de gauche à droite n'a pas de lecture de droite à gauche à essayer
    if (!rtl && out.length > 0) break;
  }
  return out;
}

/** La date d'un jeton, ou d'une suite de jetons de sa rangée qu'il commence. */
export function datesDuPlan(
  plan: readonly PageToken[],
  regles: Pick<ReglesDeLecture, "dates">,
): { date: string | null; date_fin?: number; jour_mois?: string }[] {
  // L'OCR colle le mois à l'année (« 04 | février2026 », 100/C-05) : un texte qui ne se
  // lit pas se relit, ses lettres et ses chiffres décollés.
  // Sur une rangée de droite à gauche, l'OCR colle au jour le deux-points de l'étiquette
  // (« التاريخ : 27 جويلية 2026 » relevé « 27: | جويلية | 2026 ») : il se relit sans lui. Un
  // deux-points ne sépare aucune date (ni « / », ni « - », ni « . ») : il n'en fabrique pas.
  // Un glyphe seul qui imite un chiffre ne se décolle pas : « 12/11/20Z6 » n'est pas « 12/11/20 ».
  const douteux = (texte: string, i: number) =>
    chiffreDouteuxColle(texte, i, i, regles.dates.glyphes);
  const decolle = (texte: string) =>
    texte
      .replace(/(\p{L})(\d)/gu, (tout, l: string, d: string, i: number, t: string) =>
        douteux(t, i + l.length).avant ? tout : `${l} ${d}`,
      )
      .replace(/(\d)(\p{L})/gu, (tout, d: string, l: string, i: number, t: string) =>
        douteux(t, i + d.length).apres ? tout : `${d} ${l}`,
      );
  const lire = (texte: string) =>
    normalizeDate(texte, regles.dates) ??
    normalizeDate(decolle(texte), regles.dates) ??
    (texte.includes(":") ? normalizeDate(decolle(texte.replace(/:/gu, " ")), regles.dates) : null);
  const seules = plan.map((t) =>
    /^\d/u.test(t.text.trim()) ? lire(t.text) : normalizeDate(t.text, regles.dates),
  );
  const lexique = lexiqueDesDates(regles.dates);
  // Les jetons couverts par une date en lettres déjà lue : aucune autre n'y commence.
  let couvertJusqua = -1;
  return plan.map((t, i) => {
    if (seules[i] !== null) return { date: seules[i]! };
    // Une date en morceaux commence par le jour et finit par l'année, et aucun de ses
    // morceaux n'est une date à lui seul.
    // Ou par le nom du mois, quand le pack le lit en tête (« Jul | 1, | 2026 »).
    if (/^\d/u.test(t.text.trim()) || ouvreUneDateParLeMois(t.text, regles.dates))
      for (const f of fenetres(plan, i, JETONS_D_UNE_DATE)) {
        const dernier = f[f.length - 1]!;
        if (!/\d$/u.test(dernier.text.trim()) || f.some((x) => seules[plan.indexOf(x)] !== null))
          continue;
        const d = lire(f.map((x) => x.text).join(" "));
        if (d !== null) return { date: d, date_fin: dernier.ordinal };
      }
    // Un jour sans année (« 01-12 », colonne Date d'un relevé) : ni date, ni rien de deviné.
    const jourMois = jourMoisSansAnnee(t.text, regles.dates);
    if (jourMois !== null) return { date: null, jour_mois: jourMois };
    if (!lexique || i <= couvertJusqua) return { date: null };
    const avant = plan[i - 1];
    if (avant && avant.page === t.page && prolongeUnNombre(avant.text, lexique))
      return { date: null };
    const lue = dateEnLettres(plan, i, lexique);
    if (lue.date !== null)
      couvertJusqua = i + plan.slice(i).findIndex((x) => x.ordinal === (lue.date_fin ?? t.ordinal));
    return lue;
  });
}

/** Les mots d'une écriture, comparés sans accent ni casse, la ponctuation retirée. */
function motsComparables(s: string): string[] {
  return comparable(s)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((m) => m !== "");
}

/** `aiguille` est-elle une suite de mots consécutifs de `meule` ? */
function contientLaSuite(meule: readonly string[], aiguille: readonly string[]): boolean {
  if (aiguille.length === 0) return false;
  for (let i = 0; i + aiguille.length <= meule.length; i++)
    if (aiguille.every((m, k) => meule[i + k] === m)) return true;
  return false;
}

/**
 * LES DATES ÉTRANGÈRES À LA PIÈCE (pilote du 8 décembre 2026). Une date de naissance imprimée
 * sur un extrait du RNE ou des statuts n'est la date d'aucune grille qui ne la demande pas : lue
 * sous son libellé « Date de naissance » (au-dessus d'elle), le repère « Date » de la facture la
 * prenait pour la date d'opération (1978-12-31).
 *
 * Rend les indices des jetons dont la date est annoncée par une tournure `formes`
 * (`ref.formes_des_valeurs`, domaine `date_hors_piece`) : le libellé est ce qui la précède sur sa
 * rangée depuis la valeur précédente, ou, quand elle commence sa rangée, la rangée juste
 * au-dessus. Le moteur ne les reçoit pas comme dates : il ne les affirme donc pour aucun champ.
 * Aucune tournure n'est écrite ici (R4).
 */
export function datesHorsPiece(
  plan: readonly PageToken[],
  dates: readonly { readonly date: string | null }[],
  formes: readonly string[],
): ReadonlySet<number> {
  const suites = formes.map(motsComparables).filter((f) => f.length > 0);
  const horsPiece = new Set<number>();
  if (suites.length === 0) return horsPiece;
  const memeLigne = (a: PageToken, b: PageToken) =>
    a.page === b.page &&
    Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0.5 * Math.min(a.y1 - a.y0, b.y1 - b.y0);
  /** Les mots qui précèdent `depuis` sur la rangée de `ancre`, jusqu'à une autre date. */
  const libelleAvant = (depuis: number, ancre: PageToken): string[] => {
    const textes: string[] = [];
    for (let k = depuis; k >= 0; k--) {
      const t = plan[k]!;
      if (!memeLigne(t, ancre) || dates[k]?.date) break;
      textes.unshift(t.text);
    }
    return motsComparables(textes.join(" "));
  };
  plan.forEach((t, i) => {
    if (!dates[i]?.date) return;
    let libelle = libelleAvant(i - 1, t);
    const precedent = plan[i - 1];
    if (
      libelle.length === 0 &&
      precedent &&
      precedent.page === t.page &&
      t.y0 - precedent.y1 < 1.5 * (t.y1 - t.y0)
    )
      libelle = libelleAvant(i - 1, precedent);
    if (suites.some((f) => contientLaSuite(libelle, f))) horsPiece.add(i);
  });
  return horsPiece;
}

/**
 * La date écrite en toutes lettres que le jeton `i` commence (« trente | juin | deux | mille |
 * vingt-six ») : les jetons qui le suivent dans l'ordre de lecture, sur sa rangée ou la suivante
 * (un PV coupe sa phrase en fin de ligne), lus avec le lexique du pack. Portée par le premier
 * jeton, citée jusqu'au dernier (R2).
 */
function dateEnLettres(
  plan: readonly PageToken[],
  i: number,
  lexique: LexiqueDesDates,
): { date: string | null; date_fin?: number } {
  const suite: PageToken[] = [plan[i]!];
  for (let k = i + 1; k < plan.length && suite.length < JETONS_D_UNE_DATE_EN_LETTRES; k++) {
    const avant = plan[k - 1]!;
    const t = plan[k]!;
    if (t.page !== avant.page || t.y0 > avant.y1 + 1.5 * (avant.y1 - avant.y0)) break;
    suite.push(t);
  }
  const lu = lireLaDateEnLettres(
    suite.map((t) => t.text),
    lexique,
  );
  if (!lu) return { date: null };
  const date = `${lu.annee}-${String(lu.mois).padStart(2, "0")}-${String(lu.jour).padStart(2, "0")}`;
  return lu.mots > 1 ? { date, date_fin: suite[lu.mots - 1]!.ordinal } : { date };
}

/** Un identifiant au format du pack tient en huit jetons au plus (un IBAN en sept groupes). */
const JETONS_D_UN_IDENTIFIANT = 8;

/** La forme compacte d'un identifiant imprimé : chiffres latins, majuscules, sans espaces ni séparateurs. */
const compacte = (s: string) =>
  enChiffresLatins(s)
    .toUpperCase()
    .replace(/[\s./\-–—:]/gu, "");

/**
 * Les identifiants qu'un jeton commence, seul ou avec les jetons de sa rangée :
 *
 *   - le MATRICULE, tel que l'œil l'a vu (`normaliserMatricule`, la forme du pack) ;
 *   - tout AUTRE format d'identifiant du pack (`ref.identifiant_formats` : RIB, IBAN…),
 *     lu sur la forme compacte de la suite de jetons — l'imprimé coupe un RIB en groupes
 *     (« 99 340 9403398267119 10 »), l'OCR en jetons : le format ne connaît ni l'un ni
 *     l'autre. Le motif doit couvrir la suite ENTIÈRE ; la plus courte qui le fait est
 *     retenue, et la suite s'arrête au bout de la rangée.
 *
 * Rien n'est écrit ici d'un identifiant particulier : un pack qui déclare un format le
 * fait lire. Banc sans IA du 4 novembre 2026 : 55 RIB coupés au premier groupe.
 */
export function identifiantsDuPlan(
  plan: readonly PageToken[],
  regles: Pick<ReglesDeLecture, "matricule" | "codeDuMatricule">,
  formats: Readonly<Record<string, string>> = {},
): { format: string; valeur: string; fin: number }[][] {
  const texteDe = (f: readonly PageToken[]) => f.map((x) => x.text).join(" ");
  const complet = (texte: string) => {
    const lu = normaliserMatricule(texte, regles.matricule);
    return lu.forme === "complete" ? lu.complet : null;
  };
  const autres = Object.entries(formats)
    .filter(([code]) => code !== regles.codeDuMatricule)
    .map(([code, motif]) => ({ code, re: new RegExp(`^(?:${motif})$`, "u") }));
  return plan.map((t, i) => {
    const lus: { format: string; valeur: string; fin: number }[] = [];
    if (/\d/u.test(enChiffresLatins(t.text))) {
      const seul = complet(t.text);
      if (seul) lus.push({ format: regles.codeDuMatricule, valeur: seul, fin: t.ordinal });
      else
        for (const f of fenetres(plan, i, jetonsDUnMatricule(regles.matricule))) {
          const v = complet(texteDe(f));
          // Le matricule commence dans CE jeton : celui que les jetons suivants portent déjà
          // seuls est le leur, il ne se recolle pas à un nombre voisin de la rangée.
          const sansLui = complet(texteDe(f.slice(1)));
          if (v && sansLui !== v) {
            lus.push({ format: regles.codeDuMatricule, valeur: v, fin: f[f.length - 1]!.ordinal });
            break;
          }
        }
    }
    if (/[\p{L}\p{N}]/u.test(t.text))
      for (const { code, re } of autres) {
        for (const f of [[t], ...fenetres(plan, i, JETONS_D_UN_IDENTIFIANT)]) {
          const v = compacte(f.map((x) => x.text).join(""));
          if (re.test(v)) {
            lus.push({ format: code, valeur: v, fin: f[f.length - 1]!.ordinal });
            break;
          }
        }
      }
    return lus;
  });
}

/** Un texte de repère comparable : sans casse, sans accents, sans espaces ni ponctuation. */
const cleDeRepere = (s: string) => comparable(s).replace(/[^\p{L}\p{N}]/gu, "");

/** La clé d'un jeton dans le plan : les ordinaux repartent de zéro à chaque page. */
export const cleDeJeton = (t: { page: number; ordinal: number }) => `${t.page}:${t.ordinal}`;

/**
 * Les montants écrits en lettres, chacun porté par son premier mot : la phrase qui
 * suit un repère du champ de la preuve `lettres` de la grille, sur la même rangée
 * ou juste dessous, lue avec le lexique du pack, dans la devise de la pièce.
 * La carte est indexée par page ET ordinal (`cleDeJeton`) : sur un PDF de
 * plusieurs pages, deux jetons partagent le même ordinal.
 */
export function lettresDuPlan(
  plan: readonly PageToken[],
  regles: Pick<ReglesDeLecture, "lettres">,
  grille: Grille,
  devise: DeviseLue,
): Map<string, { v: number; fin: number }> {
  const out = new Map<string, { v: number; fin: number }>();
  const champs = new Set(
    grille.preuves.flatMap((p) => {
      const e = p.expression as Record<string, unknown> | null;
      return e?.["op"] === "lettres" && typeof e["champ"] === "string" ? [e["champ"]] : [];
    }),
  );
  const reperes = new Set(
    grille.champs
      .filter((c) => champs.has(c.code))
      .flatMap((c) => [...c.reperes_fr, ...c.reperes_ar])
      .map(cleDeRepere)
      .filter((r) => r.length > 0),
  );
  if (reperes.size === 0) return out;

  for (let i = 0; i < plan.length; i++) {
    // Le repère : une suite de jetons consécutifs de la même page dont le texte l'égale.
    let texte = "";
    let fin = -1;
    for (let k = i; k < plan.length && k < i + JETONS_D_UN_REPERE; k++) {
      if (plan[k]!.page !== plan[i]!.page) break;
      texte += cleDeRepere(plan[k]!.text);
      if (reperes.has(texte)) fin = k;
    }
    if (fin < 0) continue;
    // La phrase : les jetons qui suivent, sur la rangée du repère ou juste dessous.
    let debut = fin + 1;
    while (debut < plan.length && cleDeRepere(plan[debut]!.text) === "") debut++;
    // « la somme de 845,300 DT (huit cent quarante-cinq dinars …) » : le montant en chiffres
    // d'abord, ses lettres entre parenthèses.
    if (/\d/u.test(plan[debut]?.text ?? "")) {
      const ouvre = plan
        .slice(debut, debut + JETONS_D_UN_MONTANT_CHIFFRE)
        .findIndex((t) => t.text.startsWith("("));
      if (ouvre > 0) debut += ouvre;
    }
    const phrase: PageToken[] = [];
    for (let k = debut; k < plan.length && phrase.length < MOTS_D_UN_MONTANT; k++) {
      const avant = plan[k - 1]!;
      const t = plan[k]!;
      const h = avant.y1 - avant.y0;
      if (t.page !== avant.page || t.y0 > avant.y1 + 1.5 * h) break;
      phrase.push(t);
    }
    const lu = lireLeMontantEnLettres(
      phrase.map((t) => t.text),
      regles.lettres,
    );
    if (!lu || lu.devise !== devise.code || lu.mots === 0) continue;
    const unite = 10 ** devise.decimales;
    if (lu.mineures !== null && lu.mineures >= unite) continue;
    out.set(cleDeJeton(phrase[0]!), {
      v: lu.majeures * unite + (lu.mineures ?? 0),
      fin: phrase[lu.mots - 1]!.ordinal,
    });
    i = fin;
  }
  return out;
}
