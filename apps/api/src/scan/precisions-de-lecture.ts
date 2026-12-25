/**
 * Ce que la personne a corrigé sur sa facture, mis à la place de ce que la
 * lecture avait lu — pour JUGER, jamais pour écrire dans la lecture.
 *
 * ================================================================= POURQUOI
 *
 * 10 novembre 2026 : un crayon à côté de chaque composante de la facture. La
 * correction est une précision (R7) : `capture.precisions`, une entrée
 * nouvelle, datée et signée, dont le champ est le CHEMIN DE CITATION du champ
 * corrigé (`totals.vat`, `other_charges[0].amount`). La lecture reste ce
 * qu'elle a été.
 *
 * La saisie est une HYPOTHÈSE (R3). Elle entre dans le jugement exactement là
 * où entrait le texte imprimé de la citation : le moteur déterministe lit la
 * valeur saisie comme il aurait lu un montant imprimé, et la facture ferme ou
 * ne ferme pas. Rien ici ne calcule : on remplace une entrée, le moteur juge.
 *
 * Fonction pure : elle ne connaît ni la base ni la devise du référentiel —
 * l'appelant lui donne le séparateur et l'exposant de `ref.devises` (R4).
 */

/** Une précision de la personne : le chemin du champ, et la valeur retenue. */
export interface PrecisionDeLecture {
  champ: string;
  valeur: string;
}

/** La devise du référentiel, telle que la saisie doit s'y conformer. */
export interface FormeDeLaDevise {
  decimales: number;
  separateur: string;
}

interface Totaux {
  base_ht?: string | null;
  vat?: string | null;
  ttc?: string | null;
  /** La retenue à la source déduite du total (le TTC imprimé est alors le net à payer). */
  withholding?: string | null;
}

/** Une ligne de la facture (un article), telle que la lecture la rend. */
export interface ArticleLu {
  designation?: string | null;
  quantity?: string | null;
  unit_price_ht?: string | null;
  total_ht?: string | null;
  tax_code?: string | null;
}

/** La part du payload que les précisions touchent. */
interface PayloadPrecisable {
  currency?: string | null;
  lines?: Array<{ base_ht?: string | null; vat_amount?: string | null }>;
  articles?: ArticleLu[];
  other_charges?: Array<{ amount?: string | null }>;
  totals?: Totaux;
}

/** La devise de la pièce, dite par une personne (25 décembre 2026) : elle l'emporte sur la lecture. */
export const CHAMP_DE_LA_DEVISE = "currency";
const TOTAL = /^totals\.(base_ht|vat|ttc|withholding)$/;
const DROIT = /^other_charges\[(\d{1,3})\]\.amount$/;
const ARTICLE = /^articles\[(\d{1,3})\]\.(designation|quantity|unit_price_ht|total_ht|tax_code)$/;
/** La base et la TVA d'un taux (une ligne de TVA), au crayon du taux (12 décembre 2026). */
const LIGNE = /^lines\[(\d{1,3})\]\.(base_ht|vat_amount)$/;

/**
 * La valeur saisie, telle qu'un montant imprimé s'écrit pour la devise : le
 * séparateur de la devise, et les décimales de la devise — « 2850.000 » devient
 * « 2850,000 ». Sans décimales, « 2850 » se lirait en dinars ou en millimes ;
 * avec, il n'a qu'une lecture.
 *
 * Des décimales que la devise n'a pas ne se coupent pas : un montant dit en dinars (« 100,555 »),
 * relu en euros après que la devise a changé, ne devient jamais « 100,55 ». Il s'écrit tel quel, et
 * le moteur ne sait pas le lire dans cette devise : il est à redire.
 */
function imprimeLaSaisie(canonique: string, forme: FormeDeLaDevise): string {
  const [entier = "0", fraction = ""] = canonique.split(".");
  const complete = fraction.replace(/0+$/u, "").padEnd(forme.decimales, "0");
  return complete !== "" ? `${entier}${forme.separateur}${complete}` : entier;
}

/**
 * Le payload et le texte imprimé, avec les précisions de la personne : les
 * montants du pied, ceux des droits, et les composantes des lignes. Ce qui
 * n'est pas précisé reste ce que la lecture a rendu.
 */
export function appliquerLesPrecisions<P extends PayloadPrecisable>(
  payload: P,
  imprime: (champ: string) => string | null,
  precisions: readonly PrecisionDeLecture[],
  forme: FormeDeLaDevise,
): { payload: P; imprime: (champ: string) => string | null } {
  const dites = new Map<string, string>();
  for (const p of precisions) {
    const droit = DROIT.exec(p.champ);
    const article = ARTICLE.exec(p.champ);
    const ligne = LIGNE.exec(p.champ);
    if (TOTAL.test(p.champ) || p.champ === CHAMP_DE_LA_DEVISE) dites.set(p.champ, p.valeur);
    // Un taux que la lecture n'a pas relevé ne se précise pas : l'index d'une autre lecture ne
    // désigne pas le même taux.
    else if (ligne && Number(ligne[1]) < (payload.lines?.length ?? 0)) dites.set(p.champ, p.valeur);
    // Une ligne que la lecture n'a pas relevée ne se précise pas : l'index
    // d'une autre lecture ne désigne pas la même ligne.
    else if (article && Number(article[1]) < (payload.articles?.length ?? 0))
      dites.set(p.champ, p.valeur);
    // Un droit que la lecture n'a pas relevé ne se précise pas ici : l'index
    // d'une autre lecture ne désigne pas le même droit.
    else if (droit && Number(droit[1]) < (payload.other_charges?.length ?? 0))
      dites.set(p.champ, p.valeur);
  }
  if (dites.size === 0) return { payload, imprime };

  const totals: Totaux = { ...payload.totals };
  for (const cle of ["base_ht", "vat", "ttc", "withholding"] as const) {
    const v = dites.get(`totals.${cle}`);
    if (v !== undefined) totals[cle] = v;
  }
  const seulHt = (payload.lines?.length ?? 0) <= 1;
  const rendu: P = {
    ...payload,
    ...(dites.has(CHAMP_DE_LA_DEVISE) ? { currency: dites.get(CHAMP_DE_LA_DEVISE) } : {}),
    totals,
    other_charges: payload.other_charges?.map((d, i) => {
      const v = dites.get(`other_charges[${i}].amount`);
      return v === undefined ? d : { ...d, amount: v };
    }),
    articles: payload.articles?.map((a, i) => {
      const corrige: ArticleLu = { ...a };
      for (const cle of [
        "designation",
        "quantity",
        "unit_price_ht",
        "total_ht",
        "tax_code",
      ] as const) {
        const v = dites.get(`articles[${i}].${cle}`);
        if (v !== undefined) corrige[cle] = v;
      }
      return corrige;
    }),
    // Une facture à un seul taux : la base de la ligne est celle du pied. La base ou la TVA dite
    // au crayon d'un taux l'emporte.
    lines: payload.lines?.map((l, i) => {
      const base =
        dites.get(`lines[${i}].base_ht`) ??
        (seulHt && i === 0 ? dites.get("totals.base_ht") : undefined);
      const tva = dites.get(`lines[${i}].vat_amount`);
      return base === undefined && tva === undefined
        ? l
        : {
            ...l,
            ...(base !== undefined ? { base_ht: base } : {}),
            ...(tva !== undefined ? { vat_amount: tva } : {}),
          };
    }),
  };
  return {
    payload: rendu,
    imprime: (champ) => {
      const v =
        dites.get(champ) ??
        (seulHt && champ === "lines[0].base_ht" ? dites.get("totals.base_ht") : undefined);
      return v === undefined ? imprime(champ) : imprimeLaSaisie(v, forme);
    },
  };
}

/** « other_charges[0].amount » devient ["other_charges", 0, "amount"]. */
function segmentsDuChemin(champ: string): Array<string | number> {
  return champ
    .replace(/\[(\d+)\]/g, ".$1")
    .split(".")
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
}

/** La valeur que la lecture porte à ce chemin, ou null. */
export function valeurDuChemin(payload: unknown, champ: string): string | null {
  let courant: unknown = payload;
  for (const segment of segmentsDuChemin(champ)) {
    if (courant === null || typeof courant !== "object") return null;
    courant = (courant as Record<string | number, unknown>)[segment];
  }
  return typeof courant === "string" ? courant : null;
}

/**
 * Pose la valeur retenue à ce chemin, dans le payload RENDU à l'écran (une
 * copie : la lecture, elle, n'est jamais touchée). Un chemin qui n'existe pas
 * dans la lecture n'est pas créé.
 */
export function mettreLaValeur(
  payload: Record<string, unknown>,
  champ: string,
  valeur: string,
): void {
  const segments = segmentsDuChemin(champ);
  const dernier = segments.pop();
  if (dernier === undefined) return;
  let courant: Record<string | number, unknown> = payload;
  for (const segment of segments) {
    const suivant = courant[segment];
    if (suivant === null || typeof suivant !== "object") return;
    const copie = Array.isArray(suivant) ? [...suivant] : { ...(suivant as object) };
    courant[segment] = copie;
    courant = copie as Record<string | number, unknown>;
  }
  if (!(dernier in courant)) return;
  courant[dernier] = valeur;
}
